// @ts-nocheck
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import webpush from "https://esm.sh/web-push@3.6.4";

// VAPID keys must be set in Supabase Secrets:
// supabase secrets set VAPID_PUBLIC_KEY=...
// supabase secrets set VAPID_PRIVATE_KEY=...
// supabase secrets set VAPID_SUBJECT=mailto:info@surumetri.com
// (Opsiyonel) Cron tetikleme için: supabase secrets set CRON_SECRET=...

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
    status,
  });

const getIstanbulTodayStr = (): string => {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Istanbul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(new Date()); // YYYY-MM-DD
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    // 1. Initialize Supabase Client
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const cronSecret = Deno.env.get("CRON_SECRET") ?? "";
    const supabase = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // 2. Configure Web Push
    const vapidPublic = Deno.env.get("VAPID_PUBLIC_KEY") ?? "";
    const vapidPrivate = Deno.env.get("VAPID_PRIVATE_KEY") ?? "";
    const vapidSubject = Deno.env.get("VAPID_SUBJECT") ?? "mailto:info@surumetri.com";

    if (!vapidPublic || !vapidPrivate) {
      throw new Error("VAPID anahtarları Supabase Secrets içinde tanımlı değil.");
    }
    webpush.setVapidDetails(vapidSubject, vapidPublic, vapidPrivate);

    const body = await req.json().catch(() => ({}));
    const authHeader = req.headers.get("Authorization") ?? "";
    const bearerToken = authHeader.replace(/^Bearer\s+/i, "").trim();

    // 3A. TEST MODU: Oturumdaki kullanıcının kendi cihazlarına anlık test bildirimi gönder
    if (body?.mode === "test") {
      if (!bearerToken) {
        return jsonResponse({ error: "Test bildirimi için oturum gerekli." }, 401);
      }

      const { data: authData, error: authError } = await supabase.auth.getUser(bearerToken);
      if (authError || !authData?.user) {
        return jsonResponse({ error: "Oturum doğrulanamadı." }, 401);
      }

      const { data: subs, error: subsErr } = await supabase
        .from("push_subscriptions")
        .select("*")
        .eq("user_id", authData.user.id);

      if (subsErr) throw subsErr;
      if (!subs || subs.length === 0) {
        return jsonResponse({ error: "Kayıtlı bildirim aboneliği bulunamadı. Lütfen bildirimleri açın." }, 404);
      }

      const testPayload = JSON.stringify({
        title: "🔔 Test Bildirimi (SürüMetri)",
        body: "Anlık bildirimler cihazınızda sorunsuz çalışıyor!",
        icon: "/icons/pwa-192.png",
        url: "/ayarlar",
      });

      let sentCount = 0;
      for (const sub of subs) {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: { auth: sub.auth, p256dh: sub.p256dh },
            },
            testPayload
          );
          sentCount += 1;
        } catch (error: any) {
          console.error(`Test push error (${sub.endpoint}):`, error);
          if (error?.statusCode === 410 || error?.statusCode === 404) {
            await supabase.from("push_subscriptions").delete().eq("id", sub.id);
          }
        }
      }

      if (sentCount === 0) {
        return jsonResponse({ error: "Abonelik süresi dolmuş veya bildirim iletilemedi. Bildirimleri kapatıp tekrar açın." }, 410);
      }

      return jsonResponse({
        success: true,
        message: `Test bildirimi ${sentCount} cihaza başarıyla gönderildi.`,
      });
    }

    // 3B. GÜNLÜK CRON MODU: Yetkisiz tetiklemeleri engelle
    const headerCronSecret = req.headers.get("x-cron-secret") ?? "";
    const isAuthorizedService = bearerToken !== "" && bearerToken === supabaseServiceKey;
    const isAuthorizedCron =
      cronSecret !== "" && (headerCronSecret === cronSecret || bearerToken === cronSecret);

    if (!isAuthorizedService && !isAuthorizedCron) {
      return jsonResponse({ error: "Yetkisiz erişim." }, 401);
    }

    // Türkiye saatine (Europe/Istanbul) göre bugünün tarihi
    const todayStr = getIstanbulTodayStr();

    // Get incomplete tasks that are due today or earlier
    const { data: todos, error: todosError } = await supabase
      .from("todos")
      .select("id, user_id, metin, priority, kategori, hedefTarih, ciftlikId")
      .eq("yapildiMi", false)
      .in("priority", ["Kritik", "Önemli"])
      .lte("hedefTarih", todayStr);

    if (todosError) throw todosError;
    if (!todos || todos.length === 0) {
      return jsonResponse({ message: "Bugün için acil görev yok." });
    }

    // Group tasks by user_id
    const tasksByUser = todos.reduce((acc: any, task: any) => {
      if (!acc[task.user_id]) acc[task.user_id] = [];
      acc[task.user_id].push(task);
      return acc;
    }, {});

    const userIds = Object.keys(tasksByUser);

    // 4. Get push subscriptions
    const { data: subscriptions, error: subsError } = await supabase
      .from("push_subscriptions")
      .select("*")
      .in("user_id", userIds);

    if (subsError) throw subsError;
    if (!subscriptions || subscriptions.length === 0) {
      return jsonResponse({ message: "Bildirim izni vermiş kullanıcı bulunamadı." });
    }

    // 5. Send Notifications
    const sendPromises = [];
    for (const sub of subscriptions) {
      const userTasks = tasksByUser[sub.user_id];
      if (!userTasks || userTasks.length === 0) continue;

      const pushSubscription = {
        endpoint: sub.endpoint,
        keys: {
          auth: sub.auth,
          p256dh: sub.p256dh,
        },
      };

      const kritikSayisi = userTasks.filter((t: any) => t.priority === "Kritik").length;
      let title = "Günün Görevleri (SürüMetri)";
      let bodyText = `Bugün yapmanız gereken ${userTasks.length} adet görev var.`;

      if (kritikSayisi > 0) {
        title = `🚨 ${kritikSayisi} Kritik Görev Sizi Bekliyor`;
        const kritikTask = userTasks.find((t: any) => t.priority === "Kritik");
        bodyText =
          kritikTask.metin +
          (userTasks.length > 1 ? ` ve ${userTasks.length - 1} görev daha...` : "");
      }

      const payload = JSON.stringify({
        title,
        body: bodyText,
        icon: "/icons/pwa-192.png",
        url: "/?utm_source=push",
      });

      const promise = webpush
        .sendNotification(pushSubscription, payload)
        .catch(async (error: any) => {
          console.error(`Error sending push to ${sub.endpoint}:`, error);
          if (error.statusCode === 410 || error.statusCode === 404) {
            await supabase.from("push_subscriptions").delete().eq("id", sub.id);
          }
        });
      sendPromises.push(promise);
    }

    await Promise.all(sendPromises);

    return jsonResponse({
      success: true,
      message: `Bildirimler gönderildi (${sendPromises.length})`,
    });
  } catch (err: any) {
    console.error(err);
    return jsonResponse({ error: err.message }, 500);
  }
});
