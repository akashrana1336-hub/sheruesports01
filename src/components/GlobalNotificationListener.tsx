import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Bell, X, Key, Trophy, Gift, ShieldCheck, Wallet, ChevronRight, Smartphone, Download } from 'lucide-react';
import { db } from '../lib/firebase';
import { collection, onSnapshot, query, orderBy, limit, doc, updateDoc, arrayUnion, getDoc } from 'firebase/firestore';
import { Page, AppNotification, User } from '../types';
import { useBranding } from '../context/BrandingContext';
import SafeImage from './SafeImage';
import { 
  registerNotificationServiceWorker, 
  requestMobileNotificationPermission, 
  triggerMobileStatusBarNotification,
  getAndroidBridge,
  getInstalledApkVersionCode,
  isRunningInsideApk,
  isPushNotificationEnabledByUser,
  triggerApkInstall
} from '../utils/mobileNotificationHelper';

interface GlobalNotificationListenerProps {
  user?: User | null;
  joinedMatchIds?: string[];
  onPageChange: (page: Page, id?: string) => void;
  onOpenNotificationsModal?: () => void;
}

const getSeenStorageKey = (uid: string) => `sheru_seen_notif_ids_${uid}`;

const loadSeenNotifIds = (uid: string): Set<string> => {
  try {
    const raw = localStorage.getItem(getSeenStorageKey(uid));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((id): id is string => typeof id === 'string'));
    }
  } catch {
    // ignore storage read error
  }
  return new Set();
};

const persistSeenNotifIds = (uid: string, set: Set<string>) => {
  try {
    const list = Array.from(set).slice(-200);
    localStorage.setItem(getSeenStorageKey(uid), JSON.stringify(list));
  } catch {
    // ignore storage write error
  }
};

const getNotificationTimestampMs = (data: AppNotification): number => {
  if (typeof data.createdAtMs === 'number' && data.createdAtMs > 0) {
    return data.createdAtMs;
  }
  const ts = data.createdAt;
  if (!ts) return 0;
  if (typeof ts.toMillis === 'function') return ts.toMillis();
  if (typeof ts.seconds === 'number') return ts.seconds * 1000;
  if (typeof ts === 'number') return ts;
  const parsed = Date.parse(String(ts));
  return Number.isNaN(parsed) ? 0 : parsed;
};

export default function GlobalNotificationListener({
  user,
  joinedMatchIds = [],
  onPageChange,
  onOpenNotificationsModal
}: GlobalNotificationListenerProps) {
  const { apkRelease } = useBranding();
  const [activePopup, setActivePopup] = useState<AppNotification | null>(null);
  const [showPermissionBanner, setShowPermissionBanner] = useState(false);
  const [isRequestingPermission, setIsRequestingPermission] = useState(false);
  const [dismissedUpdateStamp, setDismissedUpdateStamp] = useState<string>(() => {
    try {
      return localStorage.getItem('sheru_dismissed_apk_push_stamp') || '';
    } catch {
      return '';
    }
  });

  const seenNotifIds = useRef<Set<string>>(new Set());
  const initialLoadDone = useRef<boolean>(false);
  const listenerStartMsRef = useRef<number>(Date.now());
  const joinedMatchIdsRef = useRef<string[]>(joinedMatchIds);
  const audioContextRef = useRef<AudioContext | null>(null);
  const popupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Keep joinedMatchIdsRef in sync without restarting the Firestore snapshot listener
  useEffect(() => {
    joinedMatchIdsRef.current = joinedMatchIds;
  }, [joinedMatchIds]);

  // Initialize Service Worker & check permission (Native APK or Browser/PWA) on mount
  useEffect(() => {
    registerNotificationServiceWorker();

    if (typeof window === 'undefined') return;
    let dismissed: string | null = null;
    try {
      dismissed = sessionStorage.getItem('kg_notif_banner_dismissed');
    } catch {
      dismissed = null;
    }
    if (dismissed) return;

    const bridge = getAndroidBridge();
    if (bridge) {
      const alreadyGranted = bridge.hasNotificationPermission ? bridge.hasNotificationPermission() : true;
      if (!alreadyGranted) {
        const timer = setTimeout(() => setShowPermissionBanner(true), 2500);
        return () => clearTimeout(timer);
      }
      return;
    }

    if ('Notification' in window && Notification.permission === 'default') {
      const timer = setTimeout(() => {
        setShowPermissionBanner(true);
      }, 2500);
      return () => clearTimeout(timer);
    }
  }, []);

  // Listen for navigation requests coming from Service Worker OR Android APK Notification taps
  useEffect(() => {
    const handleServiceWorkerMessage = (event: MessageEvent) => {
      if (event.data && event.data.type === 'NAVIGATE_FROM_NOTIFICATION') {
        if (event.data.actionPage) {
          onPageChange(event.data.actionPage as Page, event.data.targetMatchId);
        } else if (onOpenNotificationsModal) {
          onOpenNotificationsModal();
        }
      }
    };

    const handleApkNavigate = (event: Event) => {
      const customEvent = event as CustomEvent<{ actionPage?: string; targetMatchId?: string }>;
      const detail = customEvent.detail;
      if (detail?.actionPage) {
        onPageChange(detail.actionPage as Page, detail.targetMatchId);
      } else if (onOpenNotificationsModal) {
        onOpenNotificationsModal();
      }
    };

    window.addEventListener('sheru_apk_navigate', handleApkNavigate);

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleServiceWorkerMessage);
      return () => {
        window.removeEventListener('sheru_apk_navigate', handleApkNavigate);
        navigator.serviceWorker.removeEventListener('message', handleServiceWorkerMessage);
      };
    }

    return () => {
      window.removeEventListener('sheru_apk_navigate', handleApkNavigate);
    };
  }, [onPageChange, onOpenNotificationsModal]);

  // Gentle audio chime
  const playAlertSound = () => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      if (!audioContextRef.current) {
        audioContextRef.current = new AudioCtx();
      }
      const ctx = audioContextRef.current;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, now); // D5
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.15); // A5
      
      gain.gain.setValueAtTime(0.15, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
      
      osc.connect(gain);
      gain.connect(ctx.destination);
      
      osc.start(now);
      osc.stop(now + 0.35);
    } catch {
      // Ignore audio restriction
    }
  };

  // Sync browser/APK notification permission status to Firestore user document
  useEffect(() => {
    if (!user?.id) return;

    const bridge = getAndroidBridge();
    const grantedInsideApk = bridge?.hasNotificationPermission ? bridge.hasNotificationPermission() : false;
    const grantedInBrowser = 'Notification' in window && Notification.permission === 'granted';

    if (grantedInsideApk || grantedInBrowser) {
      if (!user.fcmEnabled || !user.notificationsEnabled) {
        updateDoc(doc(db, 'users', user.id), {
          fcmEnabled: true,
          notificationsEnabled: true
        }).catch(() => {});
      }
    }
  }, [user?.id, user?.fcmEnabled, user?.notificationsEnabled]);

  // Listen to Firestore notifications in real-time (strictly scoped by user.id, persistent dedupe & age filter)
  useEffect(() => {
    if (!user?.id) return;
    const currentUserId = user.id;

    // Reset per-session baseline for this user and hydrate seen IDs from localStorage
    seenNotifIds.current = loadSeenNotifIds(currentUserId);
    initialLoadDone.current = false;
    listenerStartMsRef.current = Date.now();

    const checkAudienceForUser = async (data: AppNotification): Promise<boolean> => {
      if (!data.audience || data.audience === 'all') {
        return true;
      }
      if (data.audience === 'user') {
        return Boolean(data.targetUserId && data.targetUserId === currentUserId);
      }
      if (data.audience === 'match') {
        if (!data.targetMatchId) return false;
        if (joinedMatchIdsRef.current.includes(data.targetMatchId)) {
          return true;
        }
        // Fallback check directly against registrations doc in case local joinedMatchIds is still syncing
        try {
          const regSnap = await getDoc(doc(db, 'registrations', `${data.targetMatchId}_${currentUserId}`));
          if (regSnap.exists() && regSnap.data()?.status !== 'cancelled') {
            return true;
          }
        } catch {
          // ignore lookup failure
        }
        return false;
      }
      return false;
    };

    const q = query(
      collection(db, 'notifications'),
      orderBy('createdAt', 'desc'),
      limit(15)
    );

    const unsub = onSnapshot(q, (snapshot) => {
      if (!initialLoadDone.current) {
        snapshot.docs.forEach((d) => seenNotifIds.current.add(d.id));
        persistSeenNotifIds(currentUserId, seenNotifIds.current);
        initialLoadDone.current = true;
        return;
      }

      snapshot.docChanges().forEach((change) => {
        if (change.type !== 'added') return;

        const notifId = change.doc.id;
        if (seenNotifIds.current.has(notifId)) return;

        // Immediately record and persist so future query shifts or refreshes never replay this ID
        seenNotifIds.current.add(notifId);
        persistSeenNotifIds(currentUserId, seenNotifIds.current);

        const data = { id: notifId, ...change.doc.data() } as AppNotification;

        // Skip notifications already marked read by this user
        if (data.readBy?.includes(currentUserId)) return;

        // Reject historical/old notifications (older than 30s before this listener attached)
        const notifTsMs = getNotificationTimestampMs(data);
        if (notifTsMs > 0 && notifTsMs < listenerStartMsRef.current - 30_000) {
          return;
        }
        if (notifTsMs === 0 && snapshot.metadata.fromCache) {
          return;
        }

        void (async () => {
          const isForUser = await checkAudienceForUser(data);
          if (!isForUser || !isPushNotificationEnabledByUser()) return;

          // 1. In-app floating popup
          setActivePopup(data);
          playAlertSound();

          // 2. Native mobile status bar / PWA notification
          triggerMobileStatusBarNotification(data.title, data.message, {
            tag: data.id || 'sheru-esports-alert',
            targetMatchId: data.targetMatchId,
            actionPage: data.actionPage,
            icon: '/pwa-192x192.png',
            badge: '/pwa-192x192.png'
          });

          // Auto dismiss in-app popup after 6.5s
          if (popupTimerRef.current) clearTimeout(popupTimerRef.current);
          popupTimerRef.current = setTimeout(() => {
            setActivePopup((curr) => (curr?.id === notifId ? null : curr));
          }, 6500);
        })();
      });
    }, (err) => {
      console.warn('Realtime notifications listener notice:', err);
    });

    return () => {
      unsub();
      if (popupTimerRef.current) {
        clearTimeout(popupTimerRef.current);
        popupTimerRef.current = null;
      }
    };
  }, [user?.id]);

  const handleEnablePermission = async () => {
    setIsRequestingPermission(true);
    try {
      const res = await requestMobileNotificationPermission(user?.id);
      if (res === 'granted') {
        setShowPermissionBanner(false);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setIsRequestingPermission(false);
    }
  };

  const handleDismissPermissionBanner = () => {
    setShowPermissionBanner(false);
    try {
      sessionStorage.setItem('kg_notif_banner_dismissed', 'true');
    } catch {
      // ignore storage errors
    }
  };

  const handleDismiss = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (user?.id && activePopup?.id) {
      updateDoc(doc(db, 'notifications', activePopup.id), {
        readBy: arrayUnion(user.id)
      }).catch(() => {});
    }
    setActivePopup(null);
  };

  const handleTap = () => {
    if (!activePopup) return;
    
    // Mark as read in Firestore
    if (user?.id && activePopup.id) {
      updateDoc(doc(db, 'notifications', activePopup.id), {
        readBy: arrayUnion(user.id)
      }).catch(() => {});
    }

    if (activePopup.actionPage) {
      onPageChange(activePopup.actionPage as Page, activePopup.targetMatchId);
    } else if (onOpenNotificationsModal) {
      onOpenNotificationsModal();
    }
    setActivePopup(null);
  };

  const getIcon = (type?: string) => {
    switch (type) {
      case 'room_creds': return <Key size={18} className="text-purple-400" />;
      case 'tournament': return <Trophy size={18} className="text-amber-400" />;
      case 'offer': return <Gift size={18} className="text-pink-400" />;
      case 'wallet': return <Wallet size={18} className="text-emerald-400" />;
      case 'fairplay': return <ShieldCheck size={18} className="text-teal-400" />;
      default: return <Bell size={18} className="text-purple-400" />;
    }
  };

  return (
    <>
      {/* 1. Mobile Status Bar Permission Prompt Banner */}
      <AnimatePresence>
        {showPermissionBanner && (
          <div className="fixed bottom-20 left-0 right-0 z-50 px-3 sm:px-4 pointer-events-none flex justify-center">
            <motion.div
              initial={{ opacity: 0, y: 50, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 40, scale: 0.95 }}
              className="w-full max-w-md bg-[#0a0f24]/95 border border-purple-500/50 backdrop-blur-xl p-4 rounded-3xl shadow-2xl shadow-purple-950 pointer-events-auto flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-purple-600 to-indigo-600 flex items-center justify-center text-white shrink-0 shadow-lg shadow-purple-900/50">
                  <Smartphone size={20} className="animate-pulse" />
                </div>
                <div className="min-w-0">
                  <h4 className="text-xs font-black text-white uppercase tracking-tight truncate">
                    Enable Mobile Status Bar Alerts
                  </h4>
                  <p className="text-[10px] text-neutral-300 font-medium truncate mt-0.5">
                    Get instant Room ID & Password in your phone notification bar!
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleEnablePermission}
                  disabled={isRequestingPermission}
                  className="px-3.5 py-2 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 active:scale-95 text-white rounded-xl text-[10px] font-black uppercase tracking-wider shadow-md transition-all flex items-center gap-1"
                >
                  <Bell size={12} />
                  <span>{isRequestingPermission ? 'Enabling...' : 'Allow'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDismissPermissionBanner}
                  className="p-1.5 text-neutral-400 hover:text-white transition-colors"
                >
                  <X size={14} />
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* 2. Floating Live In-App Notification Banner */}
      <AnimatePresence>
        {activePopup && (
          <div className="fixed top-3 left-0 right-0 z-50 px-3 sm:px-4 pointer-events-none flex justify-center">
            <motion.div
              initial={{ opacity: 0, y: -40, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -30, scale: 0.95 }}
              transition={{ type: 'spring', damping: 20, stiffness: 300 }}
              onClick={handleTap}
              className="w-full max-w-md bg-[#0a0a10]/95 backdrop-blur-xl border border-purple-500/40 p-3.5 rounded-2xl shadow-2xl shadow-purple-950/80 pointer-events-auto cursor-pointer flex flex-col gap-2.5 group active:scale-[0.98] transition-transform"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-purple-600/20 border border-purple-500/30 flex items-center justify-center shrink-0 shadow-inner">
                    {getIcon(activePopup.type)}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[9px] font-black uppercase tracking-wider text-purple-400">
                        {activePopup.type === 'room_creds' ? 'Match Room Credentials' : 'Live Mobile Notification'}
                      </span>
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    </div>
                    <h4 className="text-xs font-black text-white truncate leading-tight mt-0.5">
                      {activePopup.title}
                    </h4>
                    <p className="text-[11px] text-neutral-300 truncate leading-tight mt-0.5 font-medium">
                      {activePopup.message}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <div className="w-7 h-7 rounded-lg bg-white/5 group-hover:bg-purple-600/30 flex items-center justify-center text-neutral-400 group-hover:text-white transition-colors">
                    <ChevronRight size={15} />
                  </div>
                  <button
                    type="button"
                    onClick={handleDismiss}
                    className="w-7 h-7 rounded-lg hover:bg-white/10 flex items-center justify-center text-neutral-500 hover:text-white transition-colors"
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>

              {activePopup.imageUrl && (
                <div className="w-full aspect-video rounded-xl overflow-hidden border border-white/10 bg-black">
                  <SafeImage
                    src={activePopup.imageUrl}
                    alt={activePopup.title}
                    className="w-full h-full object-cover"
                  />
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* 3. Live APK Update Prompt (Only shown inside native APK when older than hosted APK release) */}
      {(() => {
        if (!user?.id || showPermissionBanner) return null;
        if (!apkRelease?.pushUpdateEnabled || !apkRelease?.hostedApkUrl?.trim()) return null;
        if (!isRunningInsideApk()) return null;
        const stamp = String(apkRelease.pushedAt || apkRelease.versionCode || '');
        if (dismissedUpdateStamp === stamp) return null;

        const installedCode = getInstalledApkVersionCode();
        const needsUpdate = installedCode > 0 && installedCode < (apkRelease.versionCode || 1);

        if (!needsUpdate) return null;

        return (
          <div className="fixed bottom-20 left-0 right-0 z-40 px-3 sm:px-4 pointer-events-none flex justify-center">
            <motion.div
              initial={{ opacity: 0, y: 40, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 30, scale: 0.96 }}
              className="w-full max-w-md bg-[#0c1324]/95 border border-amber-500/45 backdrop-blur-xl p-3.5 rounded-2xl shadow-2xl shadow-black/70 pointer-events-auto flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-400/40 flex items-center justify-center text-amber-400 shrink-0">
                  <Smartphone size={19} />
                </div>
                <div className="min-w-0">
                  <h4 className="text-xs font-black text-white truncate">
                    App Update v{apkRelease.versionName} Available
                  </h4>
                  <p className="text-[11px] text-slate-300 truncate mt-0.5">
                    {apkRelease.releaseNotes || 'Tap Install to update directly or via Profile -> Get App'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    triggerApkInstall(
                      apkRelease.hostedApkUrl.trim(),
                      apkRelease.apkFileName || 'sheru-esports.apk'
                    );
                  }}
                  className="px-3 py-2 bg-gradient-to-r from-amber-500 to-orange-500 hover:brightness-110 active:scale-95 text-black rounded-xl text-[10px] font-black uppercase tracking-wider flex items-center gap-1 shadow-md"
                >
                  <Download size={12} />
                  <span>Install</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDismissedUpdateStamp(stamp);
                    try {
                      localStorage.setItem('sheru_dismissed_apk_push_stamp', stamp);
                    } catch {
                      // ignore
                    }
                  }}
                  className="p-1.5 text-slate-400 hover:text-white transition-colors"
                  aria-label="Dismiss update banner"
                >
                  <X size={14} />
                </button>
              </div>
            </motion.div>
          </div>
        );
      })()}
    </>
  );
}
