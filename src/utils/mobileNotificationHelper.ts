import { db } from '../lib/firebase';
import { doc, updateDoc } from 'firebase/firestore';

function getAndroidBridge(): {
  showNotification?: (title: string, body: string) => void;
  requestNotificationPermission?: () => boolean | string;
} | null {
  try {
    if (typeof window !== 'undefined' && (window as any).Android) {
      return (window as any).Android;
    }
  } catch {
    // ignore restricted bridge access
  }
  return null;
}

export function isPushNotificationEnabledByUser(): boolean {
  try {
    return localStorage.getItem('sheru_esports_push_notifications') !== 'false';
  } catch {
    return true;
  }
}

export function getMobileNotificationPermissionStatus(): NotificationPermission | 'unsupported' {
  try {
    if (typeof window === 'undefined' || !('Notification' in window) || !window.Notification) {
      return 'unsupported';
    }
    return window.Notification.permission || 'default';
  } catch {
    return 'unsupported';
  }
}

export function openExternalSafely(url: string): void {
  const cleanUrl = (url || '').trim();
  if (!cleanUrl) return;
  if (
    cleanUrl.startsWith('http://') ||
    cleanUrl.startsWith('https://') ||
    cleanUrl.startsWith('mailto:') ||
    cleanUrl.startsWith('tel:') ||
    cleanUrl.startsWith('upi://')
  ) {
    try {
      const popup = window.open(cleanUrl, '_blank', 'noopener,noreferrer');
      if (!popup) {
        window.location.href = cleanUrl;
      }
    } catch {
      try {
        window.location.href = cleanUrl;
      } catch {
        // ignore navigation restriction in sandboxed frames
      }
    }
  }
}

// Register or retrieve Service Worker for Mobile & Desktop Push Notifications
export async function registerNotificationServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  if (import.meta.env.DEV) {
    return null;
  }

  try {
    const existing = await navigator.serviceWorker.getRegistration('/');
    if (existing) {
      return existing;
    }
    const readyReg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
    ]);
    if (readyReg) {
      return readyReg;
    }
    const registration = await navigator.serviceWorker.register('/sw.js', {
      scope: '/',
    });
    return registration;
  } catch (err) {
    console.warn('Service Worker registration skipped:', err);
    return null;
  }
}

async function safeRequestWebNotificationPermission(): Promise<NotificationPermission> {
  if (typeof window === 'undefined' || !('Notification' in window) || !window.Notification) {
    return 'default';
  }
  try {
    if (typeof window.Notification.requestPermission !== 'function') {
      return window.Notification.permission || 'default';
    }
    return await new Promise<NotificationPermission>((resolve) => {
      let settled = false;
      const done = (val: NotificationPermission) => {
        if (settled) return;
        settled = true;
        resolve(val || 'default');
      };
      const timer = setTimeout(() => done('default'), 5000);
      try {
        const maybePromise = window.Notification.requestPermission((cbResult) => {
          clearTimeout(timer);
          done(cbResult);
        });
        if (maybePromise && typeof (maybePromise as Promise<NotificationPermission>).then === 'function') {
          (maybePromise as Promise<NotificationPermission>)
            .then((res) => {
              clearTimeout(timer);
              done(res);
            })
            .catch(() => {
              clearTimeout(timer);
              done('denied');
            });
        }
      } catch {
        clearTimeout(timer);
        done('denied');
      }
    });
  } catch {
    return 'denied';
  }
}

// Request Web / PWA / Native WebView Notification Permission & Sync Flag with Firestore
export async function requestMobileNotificationPermission(userId?: string): Promise<NotificationPermission> {
  const androidBridge = getAndroidBridge();
  if (androidBridge?.requestNotificationPermission) {
    try {
      const bridgeResult = androidBridge.requestNotificationPermission();
      const granted = bridgeResult === true || bridgeResult === 'granted';
      if (userId && granted) {
        await updateDoc(doc(db, 'users', userId), {
          fcmEnabled: true,
          notificationsEnabled: true,
        }).catch(() => {});
      }
      if (granted) {
        return 'granted';
      }
    } catch {
      // continue to standard notification flow
    }
  }

  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'denied';
  }

  try {
    const permission = await safeRequestWebNotificationPermission();

    if (permission === 'granted') {
      await registerNotificationServiceWorker();

      if (userId) {
        await updateDoc(doc(db, 'users', userId), {
          fcmEnabled: true,
          notificationsEnabled: true,
        }).catch(() => {});
      }

      void triggerMobileStatusBarNotification(
        'Notifications Enabled!',
        'You will now receive instant deposit, withdrawal, Room ID, match result & reward alerts.',
        { tag: 'welcome-notification' }
      );
    } else if (userId && permission === 'denied') {
      await updateDoc(doc(db, 'users', userId), {
        notificationsEnabled: false,
      }).catch(() => {});
    }

    return permission;
  } catch (err) {
    console.warn('Notification permission skipped:', err);
    return 'denied';
  }
}

export interface MobileNotificationOptions {
  tag?: string;
  targetMatchId?: string;
  actionPage?: string;
  icon?: string;
  badge?: string;
  data?: Record<string, unknown>;
}

// Trigger Browser / PWA / Native WebView Status Bar Notification
export async function triggerMobileStatusBarNotification(
  title: string,
  body: string,
  options: MobileNotificationOptions = {}
) {
  if (typeof window === 'undefined' || !isPushNotificationEnabledByUser()) {
    return;
  }

  const androidBridge = getAndroidBridge();
  if (androidBridge?.showNotification) {
    try {
      androidBridge.showNotification(title, body);
      return;
    } catch {
      // fallback to web notification
    }
  }

  if (getMobileNotificationPermissionStatus() !== 'granted') {
    return;
  }

  const notifData = {
    url: window.location.origin,
    targetMatchId: options.targetMatchId,
    actionPage: options.actionPage,
    ...(options.data || {}),
  };

  try {
    if ('serviceWorker' in navigator && import.meta.env.PROD) {
      const reg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
      ]);
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, {
          body,
          icon: options.icon || '/app-icon-512.png',
          badge: options.badge || '/app-icon-512.png',
          vibrate: [250, 100, 250, 100, 250],
          tag: options.tag || `sheru-esports-${Date.now()}`,
          renotify: true,
          data: notifData,
        } as NotificationOptions);
        return;
      }
    }

    if (typeof window.Notification === 'function') {
      new window.Notification(title, {
        body,
        icon: options.icon || '/app-icon-512.png',
        tag: options.tag || `sheru-esports-${Date.now()}`,
      });
    }
  } catch (err) {
    console.warn('Web status bar notification skipped:', err);
  }
}
