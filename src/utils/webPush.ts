import { csrfHeaders } from './csrf';

export type WebPushStatus =
  | 'loading'
  | 'unsupported'
  | 'ios_install_required'
  | 'unconfigured'
  | 'denied'
  | 'subscribed'
  | 'unsubscribed';

export const isIOSDevice = (): boolean => {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent.toLowerCase();
  const isIOSUA = /iphone|ipad|ipod/.test(ua);
  const isIPadOS = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  return isIOSUA || isIPadOS;
};

export const isStandalonePWA = (): boolean => {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    Boolean((window.navigator as unknown as { standalone?: boolean }).standalone)
  );
};

export const isWebPushSupported = (): boolean => {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
};

const urlBase64ToUint8Array = (base64String: string): Uint8Array => {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
};

const fetchVapidPublicKey = async (): Promise<{ configured: boolean; publicKey: string | null }> => {
  const res = await fetch('/api/push/public-key', {
    method: 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (!res.ok) {
    return { configured: false, publicKey: null };
  }
  const data = await res.json();
  return {
    configured: Boolean(data?.configured && data?.publicKey),
    publicKey: typeof data?.publicKey === 'string' ? data.publicKey : null,
  };
};

const getOrRegisterServiceWorker = async (): Promise<ServiceWorkerRegistration> => {
  const existing = await navigator.serviceWorker.getRegistration('/');
  if (existing) {
    return navigator.serviceWorker.ready;
  }
  await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  return navigator.serviceWorker.ready;
};

export const getWebPushStatus = async (): Promise<WebPushStatus> => {
  if (isIOSDevice() && !isStandalonePWA()) {
    return 'ios_install_required';
  }
  if (!isWebPushSupported()) {
    return 'unsupported';
  }
  if (Notification.permission === 'denied') {
    return 'denied';
  }
  try {
    const keyInfo = await fetchVapidPublicKey();
    if (!keyInfo.configured) {
      return 'unconfigured';
    }
    const existingReg = await navigator.serviceWorker.getRegistration('/');
    if (!existingReg) {
      return 'unsubscribed';
    }
    const sub = await existingReg.pushManager.getSubscription();
    return sub ? 'subscribed' : 'unsubscribed';
  } catch {
    return 'unsubscribed';
  }
};

export interface PushActionResult {
  ok: boolean;
  status: WebPushStatus;
  message: string;
}

export const subscribeToWebPush = async (): Promise<PushActionResult> => {
  if (isIOSDevice() && !isStandalonePWA()) {
    return {
      ok: false,
      status: 'ios_install_required',
      message: 'على آيفون: اضغط مشاركة ثم «إضافة إلى الشاشة الرئيسية»، وافتح التطبيق من الأيقونة لتفعيل إشعارات الهاتف.',
    };
  }
  if (!isWebPushSupported()) {
    return {
      ok: false,
      status: 'unsupported',
      message: 'هذا المتصفح لا يدعم إشعارات الهاتف في الخلفية.',
    };
  }

  try {
    const keyInfo = await fetchVapidPublicKey();
    if (!keyInfo.configured || !keyInfo.publicKey) {
      return {
        ok: false,
        status: 'unconfigured',
        message: 'إشعارات الخلفية غير مهيأة على السيرفر بعد (يلزم إضافة مفاتيح VAPID).',
      };
    }

    let permission: NotificationPermission = Notification.permission;
    if (permission !== 'granted') {
      permission = await Notification.requestPermission();
    }
    if (permission === 'denied') {
      return {
        ok: false,
        status: 'denied',
        message: 'تم رفض إذن الإشعارات من المتصفح. يمكنك السماح بها من إعدادات الموقع في المتصفح.',
      };
    }
    if (permission !== 'granted') {
      return {
        ok: false,
        status: 'unsubscribed',
        message: 'لم تتم الموافقة على إذن الإشعارات.',
      };
    }

    const registration = await getOrRegisterServiceWorker();
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keyInfo.publicKey) as BufferSource,
      });
    }

    const subJson = subscription.toJSON();
    const res = await fetch('/api/push/subscribe', {
      method: 'POST',
      credentials: 'same-origin',
      headers: await csrfHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ subscription: subJson }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) {
      return {
        ok: false,
        status: 'unsubscribed',
        message: data?.error || 'تعذر حفظ اشتراك الجهاز على السيرفر.',
      };
    }

    return {
      ok: true,
      status: 'subscribed',
      message: 'تم تفعيل إشعارات الهاتف بنجاح! ستصلك الإشعارات حتى لو كان التطبيق مغلقاً.',
    };
  } catch (err) {
    console.error('Web Push subscribe error:', err);
    return {
      ok: false,
      status: 'unsubscribed',
      message: 'حدث خطأ أثناء تفعيل إشعارات الهاتف. يرجى المحاولة مرة أخرى.',
    };
  }
};

export const unsubscribeFromWebPush = async (): Promise<PushActionResult> => {
  try {
    const existingReg = await navigator.serviceWorker?.getRegistration?.('/');
    const sub = existingReg ? await existingReg.pushManager.getSubscription() : null;
    if (sub) {
      const endpoint = sub.endpoint;
      await fetch('/api/push/unsubscribe', {
        method: 'POST',
        credentials: 'same-origin',
        headers: await csrfHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ endpoint }),
      }).catch(() => {});
      await sub.unsubscribe().catch(() => {});
    }
    return {
      ok: true,
      status: 'unsubscribed',
      message: 'تم إيقاف إشعارات الهاتف على هذا الجهاز.',
    };
  } catch {
    return {
      ok: false,
      status: 'subscribed',
      message: 'تعذر إلغاء اشتراك الإشعارات حالياً.',
    };
  }
};

export interface SendWebPushParams {
  title?: string;
  body: string;
  url?: string;
  tag?: string;
  targetDelegateName?: string;
  targetDelegateCode?: string;
  targetUsername?: string;
}

export interface SendWebPushResult {
  ok: boolean;
  unconfigured?: boolean;
  totalTargets?: number;
  sent?: number;
  failed?: number;
  cleaned?: number;
  error?: string;
}

export const sendAdminWebPush = async (params: SendWebPushParams): Promise<SendWebPushResult> => {
  try {
    const res = await fetch('/api/push/send', {
      method: 'POST',
      credentials: 'same-origin',
      headers: await csrfHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(params),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) {
      return {
        ok: false,
        unconfigured: data?.configured === false,
        error: data?.error || 'تعذر إرسال إشعارات الهاتف.',
      };
    }
    return {
      ok: true,
      totalTargets: Number(data.totalTargets || 0),
      sent: Number(data.sent || 0),
      failed: Number(data.failed || 0),
      cleaned: Number(data.cleaned || 0),
    };
  } catch {
    return {
      ok: false,
      error: 'تعذر الاتصال بالسيرفر لإرسال إشعارات الهاتف.',
    };
  }
};
