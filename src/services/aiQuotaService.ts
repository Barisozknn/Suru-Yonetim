import { supabase } from '../lib/supabase';

export const MAX_AI_TOOL_ROUNDS = 3;

export interface AiQuotaInfo {
  isActive?: boolean;
  used: number;
  limit: number;
  remaining: number;
  usageDate?: string | null;
  resetsAt?: string | null;
}

export type AiErrorCode =
  | 'UNAUTHORIZED'
  | 'AI_NOT_ACTIVATED'
  | 'DAILY_QUOTA_EXCEEDED'
  | 'INVALID_TURN_TOKEN'
  | 'INVALID_TOOL_RESULTS'
  | 'UPSTREAM_AI_ERROR'
  | 'UNKNOWN';

export class AiAssistantError extends Error {
  code: AiErrorCode;
  status: number;
  quota?: AiQuotaInfo;

  constructor(message: string, code: AiErrorCode = 'UNKNOWN', status = 500, quota?: AiQuotaInfo) {
    super(message);
    this.name = 'AiAssistantError';
    this.code = code;
    this.status = status;
    this.quota = quota;
  }
}

export interface AssistantEdgeResponse {
  message?: {
    role: 'assistant';
    content: string | null;
    tool_calls?: Array<{
      id: string;
      type: string;
      function: {
        name: string;
        arguments: string;
      };
    }>;
  };
  reply?: string;
  turnId?: string;
  toolRound?: number;
  maxToolRounds?: number;
  quota?: AiQuotaInfo;
}

export async function fetchAiQuotaStatus(): Promise<AiQuotaInfo | null> {
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData?.session) return null;

  const { data, error } = await supabase.rpc('get_ai_quota_status');
  if (error || !data) {
    return null;
  }

  return {
    isActive: Boolean(data.is_active),
    used: Number(data.used_count ?? 0),
    limit: Number(data.daily_limit ?? 20),
    remaining: Number(data.remaining ?? 0),
    usageDate: data.usage_date ?? null,
    resetsAt: data.resets_at ?? null,
  };
}

export async function invokeAiAssistant(
  body: Record<string, unknown>,
  signal?: AbortSignal
): Promise<AssistantEdgeResponse> {
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
  const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    throw new AiAssistantError(
      'Supabase bağlantı ayarları eksik. Lütfen ortam değişkenlerini kontrol edin.',
      'UNKNOWN',
      500
    );
  }

  const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
  const accessToken = sessionData?.session?.access_token;

  if (sessionErr || !accessToken) {
    throw new AiAssistantError(
      'AI asistanı kullanmak için hesabınıza giriş yapmanız gerekir.',
      'UNAUTHORIZED',
      401
    );
  }

  const response = await fetch(`${supabaseUrl}/functions/v1/zootechnics-assistant`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
      apikey: supabaseAnonKey,
    },
    signal,
    body: JSON.stringify(body),
  });

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    const code = (data?.code as AiErrorCode) || 'UNKNOWN';
    const message =
      data?.error ||
      (response.status === 429
        ? 'Günlük soru hakkınız doldu. Haklarınız gece 00:00\'da (TSİ) yenilenecektir.'
        : response.status === 403
        ? 'AI asistan erişiminiz aktif değil.'
        : `Sunucu hatası (${response.status})`);

    throw new AiAssistantError(message, code, response.status, data?.quota);
  }

  return data as AssistantEdgeResponse;
}

export interface ToolLoopParams {
  initialMessages: any[];
  tools: any[];
  maxToolRounds?: number;
  invokeFn: (payload: {
    mode: 'chat';
    messages: any[];
    tools?: any[];
    turnId?: string;
    temperature?: number;
  }) => Promise<AssistantEdgeResponse>;
  executeToolCall: (toolCall: {
    id: string;
    function: { name: string; arguments: string };
  }) => Promise<string>;
  onQuotaUpdate?: (quota: AiQuotaInfo) => void;
}

/**
 * Tek bir kullanıcı sorusu için en fazla `maxToolRounds` (varsayılan 3) ardışık tool turunu
 * aynı `turnId` ile yönetir. Backend bu zincirin tamamı için yalnızca 1 hak düşer.
 */
export async function runAssistantToolLoop({
  initialMessages,
  tools,
  maxToolRounds = MAX_AI_TOOL_ROUNDS,
  invokeFn,
  executeToolCall,
  onQuotaUpdate,
}: ToolLoopParams): Promise<{
  finalMessage: NonNullable<AssistantEdgeResponse['message']>;
  quota?: AiQuotaInfo;
  toolRoundsExecuted: number;
}> {
  const apiMessages = [...initialMessages];

  // Tur 1: Yeni soru (turnId yok -> backend 1 hak düşer)
  let res = await invokeFn({
    mode: 'chat',
    messages: apiMessages,
    tools,
    temperature: 0.3,
  });

  if (res.quota) {
    onQuotaUpdate?.(res.quota);
  }

  let responseMessage = res.message ?? { role: 'assistant' as const, content: res.reply || '' };
  let activeTurnId = res.turnId;
  let toolRoundsExecuted = 0;

  while (
    responseMessage.tool_calls &&
    responseMessage.tool_calls.length > 0 &&
    activeTurnId &&
    toolRoundsExecuted < maxToolRounds
  ) {
    apiMessages.push(responseMessage);

    for (const toolCall of responseMessage.tool_calls) {
      const functionResult = await executeToolCall(toolCall);
      apiMessages.push({
        tool_call_id: toolCall.id,
        role: 'tool',
        name: toolCall.function.name,
        content: functionResult,
      });
    }

    toolRoundsExecuted += 1;
    const allowMoreTools = toolRoundsExecuted < maxToolRounds;

    // Devam turu: aynı turnId gönderilir -> backend KOTA DÜŞMEZ
    res = await invokeFn({
      mode: 'chat',
      messages: apiMessages,
      ...(allowMoreTools ? { tools } : {}),
      turnId: activeTurnId,
      temperature: 0.3,
    });

    if (res.quota) {
      onQuotaUpdate?.(res.quota);
    }

    responseMessage = res.message ?? { role: 'assistant' as const, content: res.reply || '' };
    activeTurnId = res.turnId;
  }

  return {
    finalMessage: responseMessage,
    quota: res.quota,
    toolRoundsExecuted,
  };
}
