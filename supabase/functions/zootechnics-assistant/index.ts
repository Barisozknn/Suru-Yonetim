// @ts-nocheck
import "https://deno.land/x/xhr@0.3.0/mod.ts";
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const MAX_TOOL_ROUNDS = 3;
const TURN_TTL_MS = 10 * 60 * 1000; // 10 dakika (kullanıcı onay penceresi dahil)

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

const normalizeQuota = (raw: any) => ({
  used: Number(raw?.used_count ?? 0),
  limit: Number(raw?.daily_limit ?? 20),
  remaining: Number(raw?.remaining ?? 0),
  usageDate: raw?.usage_date ?? null,
  resetsAt: raw?.resets_at ?? null,
});

const getIstanbulTodayStr = (): string => {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(new Date()); // YYYY-MM-DD
};

async function readUserQuota(supabaseAdmin: any, userId: string) {
  const usageDate = getIstanbulTodayStr();
  const [{ data: access }, { data: usage }] = await Promise.all([
    supabaseAdmin
      .from('user_ai_access')
      .select('is_active, daily_limit')
      .eq('user_id', userId)
      .maybeSingle(),
    supabaseAdmin
      .from('ai_daily_usage')
      .select('used_count')
      .eq('user_id', userId)
      .eq('usage_date', usageDate)
      .maybeSingle(),
  ]);

  const limit = Number(access?.daily_limit ?? 20);
  const used = Number(usage?.used_count ?? 0);

  return {
    isActive: Boolean(access?.is_active),
    used,
    limit,
    remaining: Math.max(limit - used, 0),
    usageDate,
    resetsAt: null,
  };
}

function validateTrailingToolMessages(messages: any[], expectedIds: string[]): boolean {
  if (!Array.isArray(messages) || messages.length === 0) return false;
  if (!Array.isArray(expectedIds) || expectedIds.length === 0) return false;

  // Son mesaj mutlaka role: 'tool' olmalı (yeni user sorusu enjekte edilemez)
  if (messages[messages.length - 1]?.role !== 'tool') return false;

  // Sondaki ardışık tool mesajlarını topla
  const trailingToolIds = new Set<string>();
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg?.role === 'tool') {
      if (typeof msg.tool_call_id === 'string' && msg.tool_call_id.length > 0) {
        trailingToolIds.add(msg.tool_call_id);
      }
    } else {
      break;
    }
  }

  return expectedIds.every((id) => trailingToolIds.has(id));
}

async function callDeepSeek(deepseekApiKey: string, payload: Record<string, unknown>) {
  const response = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${deepseekApiKey}`,
    },
    body: JSON.stringify(payload),
  });

  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.choices || data.choices.length === 0) {
    const msg = data?.error?.message || `DeepSeek API Hatası (${response.status})`;
    const err: any = new Error(msg);
    err.status = response.status;
    throw err;
  }

  return data.choices[0].message;
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ code: 'METHOD_NOT_ALLOWED', error: 'Sadece POST desteklenir.' }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    const deepseekApiKey = Deno.env.get('DEEPSEEK_API_KEY');

    if (!supabaseUrl || !serviceRoleKey) {
      throw new Error('Supabase ortam değişkenleri eksik.');
    }
    if (!deepseekApiKey) {
      throw new Error('DEEPSEEK_API_KEY tanımlı değil.');
    }

    // 1. JWT ile kullanıcı kimlik doğrulaması
    const authHeader = req.headers.get('Authorization') || '';
    const jwt = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!jwt) {
      return jsonResponse(
        { code: 'UNAUTHORIZED', error: 'AI asistanı kullanmak için giriş yapmalısınız.' },
        401
      );
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: authData, error: authError } = await supabaseAdmin.auth.getUser(jwt);
    if (authError || !authData?.user) {
      return jsonResponse(
        { code: 'UNAUTHORIZED', error: 'Oturum doğrulanamadı. Lütfen tekrar giriş yapın.' },
        401
      );
    }
    const userId = authData.user.id;

    const body = await req.json();
    const mode = body?.mode === 'diary_analysis' ? 'diary_analysis' : 'chat';

    // 2. MOD A: Çiftlik Günlüğü Not Analizi (Aktivasyon gerekir, GÜNLÜK KOTADAN DÜŞMEZ)
    if (mode === 'diary_analysis') {
      const { isActive } = await readUserQuota(supabaseAdmin, userId);
      if (!isActive) {
        return jsonResponse(
          {
            code: 'AI_NOT_ACTIVATED',
            error: 'Bu özelliği kullanmak için Ayarlar sayfasından aktivasyon kodunu girmelisiniz.',
          },
          403
        );
      }

      const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
      if (!prompt) {
        return jsonResponse({ code: 'INVALID_REQUEST', error: 'Analiz edilecek metin boş olamaz.' }, 400);
      }

      const responseMessage = await callDeepSeek(deepseekApiKey, {
        model: 'deepseek-chat',
        messages: [
          {
            role: 'system',
            content:
              'Sen uzman bir sürü yöneticisi ve veteriner hekimsin. Raporlarını her zaman markdown formatında ver ve anlaşılır, uygulanabilir tavsiyeler sun.',
          },
          { role: 'user', content: prompt },
        ],
        temperature: 0.7,
      });

      return jsonResponse({
        reply: responseMessage?.content || '',
        message: responseMessage,
      });
    }

    // 3. MOD B: AI Sohbet Asistanı (Günlük 20 soru kotası + soru başına max 3 tool turu)
    const messages = body?.messages;
    const tools = Array.isArray(body?.tools) && body.tools.length > 0 ? body.tools : undefined;
    const turnId = typeof body?.turnId === 'string' && body.turnId.trim() ? body.turnId.trim() : null;
    const temperature = typeof body?.temperature === 'number' ? body.temperature : 0.3;

    if (!Array.isArray(messages) || messages.length === 0) {
      return jsonResponse({ code: 'INVALID_REQUEST', error: 'Mesaj listesi boş olamaz.' }, 400);
    }

    // --- DURUM 1: YENİ SORU (turnId yok -> Atomik olarak 1 hak düşülür) ---
    if (!turnId) {
      const { data: quotaRaw, error: quotaErr } = await supabaseAdmin.rpc('consume_ai_quota', {
        p_user_id: userId,
      });

      if (quotaErr || !quotaRaw) {
        console.error('consume_ai_quota error:', quotaErr);
        return jsonResponse(
          { code: 'QUOTA_CHECK_FAILED', error: 'Kota kontrolü sırasında sunucu hatası oluştu.' },
          500
        );
      }

      const quota = normalizeQuota(quotaRaw);

      if (!quotaRaw.allowed) {
        if (quotaRaw.reason === 'NOT_ACTIVE') {
          return jsonResponse(
            {
              code: 'AI_NOT_ACTIVATED',
              error: 'AI Asistan aktif değil. Lütfen Ayarlar sayfasından aktivasyon kodunu girin.',
              quota,
            },
            403
          );
        }

        return jsonResponse(
          {
            code: 'DAILY_QUOTA_EXCEEDED',
            error: `Günlük ${quota.limit} soru hakkınız doldu. Haklarınız gece 00:00'da (TSİ) yenilenecektir.`,
            quota,
          },
          429
        );
      }

      // DeepSeek çağrısı (hata olursa düşülen 1 hak iade edilir)
      let responseMessage: any;
      try {
        responseMessage = await callDeepSeek(deepseekApiKey, {
          model: 'deepseek-chat',
          messages,
          temperature,
          ...(tools ? { tools, tool_choice: 'auto' } : {}),
        });
      } catch (upstreamErr: any) {
        if (quota.usageDate) {
          await supabaseAdmin.rpc('refund_ai_quota', {
            p_user_id: userId,
            p_usage_date: quota.usageDate,
          });
        }
        return jsonResponse(
          {
            code: 'UPSTREAM_AI_ERROR',
            error: upstreamErr?.message || 'Yapay zeka servisiyle iletişim kurulamadı.',
          },
          502
        );
      }

      // Model tool çağrısı istiyorsa sunucu taraflı devam bileti (ai_turns) oluştur
      if (Array.isArray(responseMessage?.tool_calls) && responseMessage.tool_calls.length > 0) {
        const expectedIds = responseMessage.tool_calls
          .map((tc: any) => tc?.id)
          .filter((id: unknown): id is string => typeof id === 'string' && id.length > 0);

        const expiresAt = new Date(Date.now() + TURN_TTL_MS).toISOString();

        const { data: turnRow, error: turnErr } = await supabaseAdmin
          .from('ai_turns')
          .insert({
            user_id: userId,
            status: 'awaiting_tool_result',
            expected_tool_call_ids: expectedIds,
            tool_round: 1,
            max_tool_rounds: MAX_TOOL_ROUNDS,
            expires_at: expiresAt,
          })
          .select('id, tool_round, max_tool_rounds')
          .single();

        if (turnErr || !turnRow) {
          console.error('ai_turns insert error:', turnErr);
          return jsonResponse(
            { code: 'TURN_CREATE_FAILED', error: 'Araç devam oturumu oluşturulamadı.' },
            500
          );
        }

        return jsonResponse({
          message: responseMessage,
          turnId: turnRow.id,
          toolRound: turnRow.tool_round,
          maxToolRounds: turnRow.max_tool_rounds,
          quota,
        });
      }

      return jsonResponse({
        message: responseMessage,
        reply: responseMessage?.content || '',
        quota,
      });
    }

    // --- DURUM 2: TOOL DEVAM İSTEĞİ (turnId var -> KOTA DÜŞÜLMEZ) ---
    // Atomik olarak bileti 'completed' yapıp sahiplen (eşzamanlı replay saldırılarını önler)
    const nowIso = new Date().toISOString();
    const { data: claimedTurn, error: claimErr } = await supabaseAdmin
      .from('ai_turns')
      .update({ status: 'completed', updated_at: nowIso })
      .eq('id', turnId)
      .eq('user_id', userId)
      .eq('status', 'awaiting_tool_result')
      .gt('expires_at', nowIso)
      .select('id, expected_tool_call_ids, tool_round, max_tool_rounds')
      .maybeSingle();

    if (claimErr || !claimedTurn) {
      return jsonResponse(
        {
          code: 'INVALID_TURN_TOKEN',
          error: 'Araç devam oturumu geçersiz, zaten kullanılmış veya süresi dolmuş. Lütfen sorunuzu tekrar gönderin.',
        },
        403
      );
    }

    const expectedIds = Array.isArray(claimedTurn.expected_tool_call_ids)
      ? claimedTurn.expected_tool_call_ids
      : [];

    if (!validateTrailingToolMessages(messages, expectedIds)) {
      return jsonResponse(
        {
          code: 'INVALID_TOOL_RESULTS',
          error: 'Gönderilen araç sonuçları beklenen işlem kimlikleriyle eşleşmiyor.',
        },
        400
      );
    }

    const currentRound = Number(claimedTurn.tool_round || 1);
    const maxRounds = Number(claimedTurn.max_tool_rounds || MAX_TOOL_ROUNDS);
    const canCallMoreTools = currentRound < maxRounds;

    let responseMessage: any;
    try {
      responseMessage = await callDeepSeek(deepseekApiKey, {
        model: 'deepseek-chat',
        messages,
        temperature,
        ...(canCallMoreTools && tools ? { tools, tool_choice: 'auto' } : {}),
      });
    } catch (upstreamErr: any) {
      return jsonResponse(
        {
          code: 'UPSTREAM_AI_ERROR',
          error: upstreamErr?.message || 'Yapay zeka servisiyle iletişim kurulamadı.',
        },
        502
      );
    }

    const quotaSnapshot = await readUserQuota(supabaseAdmin, userId);
    const quota = {
      used: quotaSnapshot.used,
      limit: quotaSnapshot.limit,
      remaining: quotaSnapshot.remaining,
      usageDate: quotaSnapshot.usageDate,
      resetsAt: quotaSnapshot.resetsAt,
    };

    // Zincirleme yeni bir tool turu gerekiyorsa (tur 2 veya 3) bileti bir sonraki tur için yeniden aç
    if (
      canCallMoreTools &&
      Array.isArray(responseMessage?.tool_calls) &&
      responseMessage.tool_calls.length > 0
    ) {
      const nextRound = currentRound + 1;
      const nextExpectedIds = responseMessage.tool_calls
        .map((tc: any) => tc?.id)
        .filter((id: unknown): id is string => typeof id === 'string' && id.length > 0);
      const nextExpiresAt = new Date(Date.now() + TURN_TTL_MS).toISOString();

      const { error: reopenErr } = await supabaseAdmin
        .from('ai_turns')
        .update({
          status: 'awaiting_tool_result',
          tool_round: nextRound,
          expected_tool_call_ids: nextExpectedIds,
          expires_at: nextExpiresAt,
          updated_at: new Date().toISOString(),
        })
        .eq('id', claimedTurn.id)
        .eq('user_id', userId);

      if (reopenErr) {
        console.error('ai_turns reopen error:', reopenErr);
        return jsonResponse(
          { code: 'TURN_UPDATE_FAILED', error: 'Araç devam oturumu güncellenemedi.' },
          500
        );
      }

      return jsonResponse({
        message: responseMessage,
        turnId: claimedTurn.id,
        toolRound: nextRound,
        maxToolRounds: maxRounds,
        quota,
      });
    }

    // Final yanıt geldi: ai_turns zaten 'completed' olarak kapatılmış durumda
    return jsonResponse({
      message: responseMessage,
      reply: responseMessage?.content || '',
      quota,
    });
  } catch (error: any) {
    console.error('zootechnics-assistant unexpected error:', error);
    return jsonResponse(
      { code: 'INTERNAL_ERROR', error: error?.message || 'Beklenmeyen sunucu hatası.' },
      500
    );
  }
});
