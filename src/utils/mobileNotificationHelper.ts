import { db } from '../lib/firebase';
import { doc, updateDoc } from 'firebase/firestore';

export interface SheruAndroidBridgeApi {
  showNotification?: (title: string, body: string, actionPage?: string, targetMatchId?: string) => void;
  requestNotificationPermission?: () => void;
  hasNotificationPermission?: () => boolean;
  openExternalUrl?: (url: string) => void;
  installApk?: (url: string) => void;
  saveBase64File?: (base64Data: string, fileName: string, mimeType: string) => void;
  getAppVersion?: () => string;
  getVersionCode?: () => number;
}

export function getAndroidBridge(): SheruAndroidBridgeApi | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as unknown as { SheruAndroidBridge?: SheruAndroidBridgeApi }).SheruAndroidBridge;
  return bridge && typeof bridge === 'object' ? bridge : null;
}

export function getInstalledApkVersionCode(): number {
  const bridge = getAndroidBridge();
  if (!bridge) return 0;
  try {
    if (typeof bridge.getVersionCode === 'function') {
      const code = Number(bridge.getVersionCode());
      if (Number.isFinite(code) && code > 0) return code;
    }
    if (typeof bridge.getAppVersion === 'function') {
      const raw = String(bridge.getAppVersion() || '');
      const match = raw.match(/\((\d+)\)/);
      if (match?.[1]) {
        const parsed = parseInt(match[1], 10);
        if (Number.isFinite(parsed) && parsed > 0) return parsed;
      }
    }
  } catch {
    // ignore bridge read error
  }
  return 0;
}

export function isRunningInsideApk(): boolean {
  if (typeof window === 'undefined') return false;
  if (getAndroidBridge()) return true;
  if (typeof document !== 'undefined' && document.referrer?.startsWith('android-app://')) return true;
  try {
    if (window.matchMedia?.('(display-mode: standalone)')?.matches) return true;
    if (window.matchMedia?.('(display-mode: fullscreen)')?.matches) return true;
  } catch {
    // ignore matchMedia error
  }
  if ((window.navigator as any)?.standalone === true) return true;
  if (/SheruEsportsAPK/i.test(navigator?.userAgent || '')) return true;
  return false;
}

export function isPushNotificationEnabledByUser(): boolean {
  try {
    return localStorage.getItem('sheru_esports_push_notifications') !== 'false';
  } catch {
    return true;
  }
}

export function openExternalSafely(url: string): void {
  const cleanUrl = (url || '').trim();
  if (!cleanUrl) return;
  const bridge = getAndroidBridge();
  if (bridge?.openExternalUrl) {
    try {
      bridge.openExternalUrl(cleanUrl);
      return;
    } catch {
      // Fallback to window navigation
    }
  }
  if (
    cleanUrl.startsWith('http://') ||
    cleanUrl.startsWith('https://') ||
    cleanUrl.startsWith('mailto:') ||
    cleanUrl.startsWith('tel:') ||
    cleanUrl.startsWith('upi://')
  ) {
    const popup = window.open(cleanUrl, '_blank', 'noopener,noreferrer');
    if (!popup) {
      window.location.href = cleanUrl;
    }
  }
}

export function resolvePublicApkUrl(url: string): string {
  const clean = (url || '').trim();
  if (!clean) return '';
  if (clean.startsWith('http://') || clean.startsWith('https://')) {
    return clean;
  }
  if (clean.startsWith('/')) {
    const origin =
      typeof window !== 'undefined' && window.location.origin && !window.location.origin.includes('.run.app')
        ? window.location.origin.replace(/\/+$/, '')
        : 'https://sheru-e-sports.vercel.app';
    return `${origin}${clean}`;
  }
  return clean;
}

export function triggerApkInstall(url: string, fileName = 'sheru-esports.apk'): boolean {
  const resolvedUrl = resolvePublicApkUrl(url);
  if (!resolvedUrl) return false;
  if (resolvedUrl.startsWith('blob:') || resolvedUrl.startsWith('data:')) {
    return false;
  }

  const bridge = getAndroidBridge();
  if (bridge?.installApk) {
    try {
      bridge.installApk(resolvedUrl);
      return true;
    } catch {
      // fall through
    }
  }
  if (bridge?.openExternalUrl) {
    try {
      bridge.openExternalUrl(resolvedUrl);
      return true;
    } catch {
      // fall through
    }
  }

  try {
    const a = document.createElement('a');
    a.href = resolvedUrl;
    a.setAttribute('download', fileName);
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return true;
  } catch {
    openExternalSafely(resolvedUrl);
    return true;
  }
}

// Register or retrieve Service Worker for Mobile Notifications
export async function registerNotificationServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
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
    const swUrl = import.meta.env.DEV ? '/dev-sw.js?dev-sw' : '/sw.js';
    const registration = await navigator.serviceWorker.register(swUrl, {
      scope: '/'
    });
    return registration;
  } catch (err) {
    console.warn('Service Worker registration failed:', err);
    return null;
  }
}

// Request Notification Permission from User (Native APK Bridge or Web API) & Sync with Firestore
export async function requestMobileNotificationPermission(userId?: string): Promise<NotificationPermission> {
  if (typeof window === 'undefined') {
    return 'denied';
  }

  const bridge = getAndroidBridge();
  if (bridge?.requestNotificationPermission) {
    try {
      bridge.requestNotificationPermission();
      if (userId) {
        await updateDoc(doc(db, 'users', userId), {
          fcmEnabled: true,
          notificationsEnabled: true
        }).catch(() => {});
      }
      triggerMobileStatusBarNotification(
        'Mobile Notifications Enabled!',
        'You will now receive instant Room ID, Password, and Notice alerts in your phone notification bar.',
        { tag: 'welcome-notification' }
      );
      return 'granted';
    } catch (err) {
      console.warn('Android bridge permission request failed:', err);
    }
  }

  if (!('Notification' in window)) {
    return 'denied';
  }

  try {
    const permission = await Notification.requestPermission();

    if (permission === 'granted') {
      await registerNotificationServiceWorker();

      if (userId) {
        await updateDoc(doc(db, 'users', userId), {
          fcmEnabled: true,
          notificationsEnabled: true
        }).catch(() => {});
      }

      triggerMobileStatusBarNotification(
        'Mobile Notifications Enabled!',
        'You will now receive instant Room ID, Password, and Match alerts directly in your phone status bar.',
        { tag: 'welcome-notification' }
      );
    }

    return permission;
  } catch (err) {
    console.error('Error requesting notification permission:', err);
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

// Trigger Native Mobile Status Bar & Lock Screen Notification (APK Bridge + Browser/PWA)
export async function triggerMobileStatusBarNotification(
  title: string,
  body: string,
  options: MobileNotificationOptions = {}
) {
  if (typeof window === 'undefined' || !isPushNotificationEnabledByUser()) {
    return;
  }

  // 1. Prefer Native Android APK Bridge when running inside generated APK
  const bridge = getAndroidBridge();
  if (bridge?.showNotification) {
    try {
      bridge.showNotification(
        title,
        body,
        options.actionPage || '',
        options.targetMatchId || ''
      );
      return;
    } catch (err) {
      console.warn('Android bridge notification failed, falling back to Web API:', err);
    }
  }

  // 2. Web / PWA Notification fallback
  if (!('Notification' in window) || Notification.permission !== 'granted') {
    return;
  }

  const notifData = {
    url: window.location.origin,
    targetMatchId: options.targetMatchId,
    actionPage: options.actionPage,
    ...(options.data || {})
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready;
      if (reg && reg.showNotification) {
        await reg.showNotification(title, {
          body,
          icon: options.icon || '/app-icon-512.png',
          badge: options.badge || '/app-icon-512.png',
          vibrate: [250, 100, 250, 100, 250],
          tag: options.tag || `sheru-esports-${Date.now()}`,
          renotify: true,
          data: notifData
        } as NotificationOptions);
        return;
      }
    }

    new Notification(title, {
      body,
      icon: options.icon || '/app-icon-512.png',
      tag: options.tag || `sheru-esports-${Date.now()}`
    });
  } catch (err) {
    console.warn('Native mobile notification trigger failed:', err);
  }
}
