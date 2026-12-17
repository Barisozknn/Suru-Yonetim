import { supabase } from '../lib/supabase';

// Convert base64 public key to Uint8Array for Web Push
function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding)
    .replace(/\-/g, '+')
    .replace(/_/g, '/');

  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);

  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function subscribeToPushNotifications() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    throw new Error('Tarayıcınız bildirimleri desteklemiyor.');
  }

  // 1. Check and request permission
  let permission = Notification.permission;
  if (permission === 'default') {
    permission = await Notification.requestPermission();
  }
  
  if (permission !== 'granted') {
    throw new Error('Bildirim izni reddedildi.');
  }

  // 2. Wait for Service Worker to be ready
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) {
    throw new Error('Servis çalışanı (PWA) aktif değil. Lütfen sayfayı yenileyin veya uygulamayı yükleyin.');
  }
  const registration = await navigator.serviceWorker.ready;

  // 3. Get Public Key from Environment Variables (Assuming you add it to .env)
  // For safety, fallback to the one we just generated if available, but it should be in Vite env.
  const publicVapidKey = import.meta.env.VITE_VAPID_PUBLIC_KEY;
  if (!publicVapidKey) {
    throw new Error('VAPID_PUBLIC_KEY ayarlanmamış.');
  }

  // 4. Subscribe the user
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(publicVapidKey)
  });

  const subData = JSON.parse(JSON.stringify(subscription));

  // 5. Save to Supabase (önce aynı endpoint varsa temizle -> çift bildirimi önle)
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Oturum açık değil.');

  await supabase
    .from('push_subscriptions')
    .delete()
    .match({ user_id: user.id, endpoint: subData.endpoint });

  const { error } = await supabase.from('push_subscriptions').insert({
    user_id: user.id,
    endpoint: subData.endpoint,
    auth: subData.keys.auth,
    p256dh: subData.keys.p256dh
  });

  if (error) {
    throw new Error('Abonelik veritabanına kaydedilemedi: ' + error.message);
  }

  return true;
}

export async function sendTestPushNotification(): Promise<string> {
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
  const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error('Supabase bağlantı ayarları eksik.');
  }

  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData?.session?.access_token;
  if (!accessToken) {
    throw new Error('Test bildirimi için giriş yapmalısınız.');
  }

  const response = await fetch(`${supabaseUrl}/functions/v1/daily-push`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
      apikey: supabaseAnonKey,
    },
    body: JSON.stringify({ mode: 'test' }),
  });

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(data?.error || `Test bildirimi gönderilemedi (${response.status})`);
  }

  return data?.message || 'Test bildirimi gönderildi.';
}

export async function checkPushSubscription() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    return false;
  }
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return false;
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    return !!subscription;
  } catch (e) {
    return false;
  }
}

export async function unsubscribeFromPushNotifications() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    return false;
  }
  
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return false;
    
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    
    if (subscription) {
      const subData = JSON.parse(JSON.stringify(subscription));
      await subscription.unsubscribe();
      
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        await supabase.from('push_subscriptions').delete().match({ endpoint: subData.endpoint, user_id: user.id });
      }
    }
    return true;
  } catch (e) {
    console.error(e);
    return false;
  }
}
