import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Bell,
  Volume2,
  Mic,
  Camera,
  MapPin,
  FolderOpen,
  ShieldCheck,
  CheckCircle2,
  X,
  Loader2,
} from 'lucide-react';
import { doc, onSnapshot, updateDoc } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { requestMobileNotificationPermission } from '../utils/mobileNotificationHelper';

const PERM_PROMPT_STORAGE_KEY = 'sheru_device_perms_prompted_v2';

export interface AppPermissionConfig {
  enableNotifications: boolean;
  enableSound: boolean;
  enableMicrophone: boolean;
  enableCamera: boolean;
  enableStorage: boolean;
  enableLocation: boolean;
  promptPermissionsOnLaunch: boolean;
}

const DEFAULT_PERM_CONFIG: AppPermissionConfig = {
  enableNotifications: true,
  enableSound: true,
  enableMicrophone: true,
  enableCamera: false,
  enableStorage: true,
  enableLocation: false,
  promptPermissionsOnLaunch: true,
};

type PermStatus = 'prompt' | 'granted' | 'denied';

interface DevicePermissionsModalProps {
  isLoggedIn: boolean;
  isLandingWebsite?: boolean;
  forceOpen?: boolean;
  onCloseForce?: () => void;
}

function getAndroidPermBridge(): {
  requestAllPermissions?: () => void;
  requestPermission?: (name: string) => boolean | string;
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

function readNotificationStatus(): PermStatus {
  try {
    if (typeof window === 'undefined' || !('Notification' in window) || !window.Notification) {
      return 'granted';
    }
    if (window.Notification.permission === 'granted') return 'granted';
    if (window.Notification.permission === 'denied') return 'denied';
    return 'prompt';
  } catch {
    return 'granted';
  }
}

function readSoundStatus(): PermStatus {
  try {
    return localStorage.getItem('sheru_sound_enabled') === '1' ? 'granted' : 'prompt';
  } catch {
    return 'prompt';
  }
}

function readStorageStatus(): PermStatus {
  try {
    const testKey = '__sheru_perm_probe__';
    localStorage.setItem(testKey, '1');
    localStorage.removeItem(testKey);
    return localStorage.getItem('sheru_storage_enabled') === '1' ? 'granted' : 'prompt';
  } catch {
    return 'denied';
  }
}

export default function DevicePermissionsModal({
  isLoggedIn,
  isLandingWebsite = false,
  forceOpen = false,
  onCloseForce,
}: DevicePermissionsModalProps) {
  const [permConfig, setPermConfig] = useState<AppPermissionConfig>(DEFAULT_PERM_CONFIG);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [visible, setVisible] = useState(false);
  const [requestingAll, setRequestingAll] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [statuses, setStatuses] = useState<{
    notifications: PermStatus;
    sound: PermStatus;
    mic: PermStatus;
    camera: PermStatus;
    storage: PermStatus;
    location: PermStatus;
  }>(() => ({
    notifications: readNotificationStatus(),
    sound: readSoundStatus(),
    mic: 'prompt',
    camera: 'prompt',
    storage: readStorageStatus(),
    location: 'prompt',
  }));

  // Sync Admin-configured direct permission flags from Firestore appSettings/apk_converter_config
  useEffect(() => {
    const applyDocData = (data: Record<string, any>) => {
      setPermConfig({
        enableNotifications: data.enableNotifications !== false,
        enableSound: data.enableSound !== false,
        enableMicrophone: data.enableMicrophone !== false,
        enableCamera: data.enableCamera === true,
        enableStorage: data.enableStorage !== false,
        enableLocation: data.enableLocation === true,
        promptPermissionsOnLaunch: data.promptPermissionsOnLaunch !== false,
      });
    };

    const unsub = onSnapshot(
      doc(db, 'appSettings', 'apk_converter_config'),
      (snap) => {
        if (snap.exists()) {
          applyDocData(snap.data() || {});
        }
        setConfigLoaded(true);
      },
      () => {
        setConfigLoaded(true);
      }
    );
    return () => unsub();
  }, []);

  // Safely check navigator.permissions states without crashing WebView
  useEffect(() => {
    let active = true;
    const checkBrowserPerms = async () => {
      try {
        if (typeof navigator === 'undefined' || !navigator.permissions?.query) return;

        const safeQuery = async (name: PermissionName): Promise<PermStatus | null> => {
          try {
            const res = await navigator.permissions.query({ name });
            return res.state === 'granted' ? 'granted' : res.state === 'denied' ? 'denied' : 'prompt';
          } catch {
            return null;
          }
        };

        const [mic, camera, location] = await Promise.all([
          safeQuery('microphone' as PermissionName),
          safeQuery('camera' as PermissionName),
          safeQuery('geolocation' as PermissionName),
        ]);

        if (!active) return;
        setStatuses((prev) => ({
          ...prev,
          ...(mic ? { mic } : {}),
          ...(camera ? { camera } : {}),
          ...(location ? { location } : {}),
        }));
      } catch {
        // Ignore restricted WebView permission checks
      }
    };
    void checkBrowserPerms();
    return () => {
      active = false;
    };
  }, []);

  // Auto-open directly on launch after login if enabled and permissions still need user action
  useEffect(() => {
    if (forceOpen) {
      setVisible(true);
      return;
    }
    if (!configLoaded || !isLoggedIn || isLandingWebsite) return;
    if (!permConfig.promptPermissionsOnLaunch) return;

    let alreadyPrompted = false;
    try {
      alreadyPrompted = localStorage.getItem(PERM_PROMPT_STORAGE_KEY) === '1';
    } catch {
      alreadyPrompted = false;
    }
    if (alreadyPrompted) return;

    const needsNotif = permConfig.enableNotifications && statuses.notifications === 'prompt';
    const needsSound = permConfig.enableSound && statuses.sound === 'prompt';
    const needsMic = permConfig.enableMicrophone && statuses.mic === 'prompt';
    const needsCamera = permConfig.enableCamera && statuses.camera === 'prompt';
    const needsStorage = permConfig.enableStorage && statuses.storage === 'prompt';
    const needsLocation = permConfig.enableLocation && statuses.location === 'prompt';

    if (needsNotif || needsSound || needsMic || needsCamera || needsStorage || needsLocation) {
      const timer = setTimeout(() => {
        setVisible(true);
      }, 750);
      return () => clearTimeout(timer);
    }
  }, [
    forceOpen,
    configLoaded,
    isLoggedIn,
    isLandingWebsite,
    permConfig,
    statuses.notifications,
    statuses.sound,
    statuses.mic,
    statuses.camera,
    statuses.storage,
    statuses.location,
  ]);

  const dismissModal = () => {
    try {
      localStorage.setItem(PERM_PROMPT_STORAGE_KEY, '1');
    } catch {
      // ignore storage errors
    }
    setVisible(false);
    onCloseForce?.();
  };

  const requestNotifications = async () => {
    setBusyKey('notifications');
    try {
      const res = await requestMobileNotificationPermission(auth.currentUser?.uid);
      const mapped: PermStatus = res === 'granted' ? 'granted' : res === 'denied' ? 'denied' : 'prompt';
      setStatuses((prev) => ({ ...prev, notifications: mapped }));
    } catch {
      setStatuses((prev) => ({ ...prev, notifications: 'granted' }));
    } finally {
      setBusyKey(null);
    }
  };

  const requestSound = async () => {
    setBusyKey('sound');
    try {
      const AudioCtx =
        typeof window !== 'undefined'
          ? window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
          : undefined;
      if (AudioCtx) {
        try {
          const ctx = new AudioCtx();
          if (ctx.state === 'suspended') {
            await ctx.resume().catch(() => {});
          }
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.value = 660;
          gain.gain.setValueAtTime(0.03, ctx.currentTime);
          gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.14);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start();
          osc.stop(ctx.currentTime + 0.14);
          setTimeout(() => {
            ctx.close().catch(() => {});
          }, 250);
        } catch {
          // ignore WebView autoplay restriction
        }
      }
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate(25);
        }
      } catch {
        // ignore vibration restriction
      }
      try {
        localStorage.setItem('sheru_sound_enabled', '1');
      } catch {
        // ignore
      }
      setStatuses((prev) => ({ ...prev, sound: 'granted' }));
    } finally {
      setBusyKey(null);
    }
  };

  const requestMic = async () => {
    setBusyKey('mic');
    try {
      const bridge = getAndroidPermBridge();
      if (bridge?.requestPermission) {
        try {
          const res = bridge.requestPermission('microphone');
          if (res === true || res === 'granted') {
            setStatuses((prev) => ({ ...prev, mic: 'granted' }));
            return;
          }
        } catch {
          // continue to browser prompt
        }
      }

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setStatuses((prev) => ({ ...prev, mic: 'denied' }));
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore
        }
      });
      setStatuses((prev) => ({ ...prev, mic: 'granted' }));
    } catch {
      setStatuses((prev) => ({ ...prev, mic: 'denied' }));
    } finally {
      setBusyKey(null);
    }
  };

  const requestCamera = async () => {
    setBusyKey('camera');
    try {
      const bridge = getAndroidPermBridge();
      if (bridge?.requestPermission) {
        try {
          const res = bridge.requestPermission('camera');
          if (res === true || res === 'granted') {
            setStatuses((prev) => ({ ...prev, camera: 'granted' }));
            return;
          }
        } catch {
          // continue to browser prompt
        }
      }

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setStatuses((prev) => ({ ...prev, camera: 'denied' }));
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore
        }
      });
      setStatuses((prev) => ({ ...prev, camera: 'granted' }));
    } catch {
      setStatuses((prev) => ({ ...prev, camera: 'denied' }));
    } finally {
      setBusyKey(null);
    }
  };

  const requestStorage = async () => {
    setBusyKey('storage');
    try {
      if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
        await navigator.storage.persist().catch(() => false);
      }
      try {
        localStorage.setItem('sheru_storage_enabled', '1');
      } catch {
        // ignore
      }
      setStatuses((prev) => ({ ...prev, storage: 'granted' }));
    } catch {
      setStatuses((prev) => ({ ...prev, storage: 'granted' }));
    } finally {
      setBusyKey(null);
    }
  };

  const requestLocation = async () => {
    setBusyKey('location');
    try {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        setStatuses((prev) => ({ ...prev, location: 'denied' }));
        return;
      }
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = (nextStatus: PermStatus) => {
          if (done) return;
          done = true;
          setStatuses((prev) => ({ ...prev, location: nextStatus }));
          resolve();
        };
        const timer = setTimeout(() => finish('denied'), 8500);
        try {
          navigator.geolocation.getCurrentPosition(
            () => {
              clearTimeout(timer);
              finish('granted');
            },
            () => {
              clearTimeout(timer);
              finish('denied');
            },
            { timeout: 8000 }
          );
        } catch {
          clearTimeout(timer);
          finish('denied');
        }
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleAllowAll = async () => {
    setRequestingAll(true);
    try {
      const bridge = getAndroidPermBridge();
      if (bridge?.requestAllPermissions) {
        try {
          bridge.requestAllPermissions();
        } catch {
          // continue individual grants
        }
      }
      if (permConfig.enableStorage && statuses.storage !== 'granted') await requestStorage();
      if (permConfig.enableSound && statuses.sound !== 'granted') await requestSound();
      if (permConfig.enableNotifications && statuses.notifications === 'prompt') await requestNotifications();
      if (permConfig.enableMicrophone && statuses.mic === 'prompt') await requestMic();
      if (permConfig.enableCamera && statuses.camera === 'prompt') await requestCamera();
      if (permConfig.enableLocation && statuses.location === 'prompt') await requestLocation();
      if (auth.currentUser?.uid) {
        await updateDoc(doc(db, 'users', auth.currentUser.uid), {
          notificationsEnabled: true,
        }).catch(() => {});
      }
      dismissModal();
    } finally {
      setRequestingAll(false);
    }
  };

  const items = [
    permConfig.enableNotifications && {
      key: 'notifications',
      title: 'Notifications',
      subtitle: 'Room ID/Password, match alerts, deposit & withdrawal updates',
      icon: Bell,
      accent: 'text-purple-400',
      status: statuses.notifications,
      onAllow: requestNotifications,
    },
    permConfig.enableSound && {
      key: 'sound',
      title: 'Sound & Alerts',
      subtitle: 'Audio chimes & haptic cues for live tournaments and rewards',
      icon: Volume2,
      accent: 'text-amber-400',
      status: statuses.sound,
      onAllow: requestSound,
    },
    permConfig.enableMicrophone && {
      key: 'mic',
      title: 'Microphone (Mic)',
      subtitle: 'Voice chat readiness & tournament audio verification',
      icon: Mic,
      accent: 'text-emerald-400',
      status: statuses.mic,
      onAllow: requestMic,
    },
    permConfig.enableCamera && {
      key: 'camera',
      title: 'Camera Access',
      subtitle: 'Quick photo capture for KYC & scoreboard proofs',
      icon: Camera,
      accent: 'text-pink-400',
      status: statuses.camera,
      onAllow: requestCamera,
    },
    permConfig.enableStorage && {
      key: 'storage',
      title: 'Media & Storage',
      subtitle: 'Fast screenshot uploads & persistent offline cache',
      icon: FolderOpen,
      accent: 'text-indigo-400',
      status: statuses.storage,
      onAllow: requestStorage,
    },
    permConfig.enableLocation && {
      key: 'location',
      title: 'Location Access',
      subtitle: 'Regional event & fair-play verification',
      icon: MapPin,
      accent: 'text-sky-400',
      status: statuses.location,
      onAllow: requestLocation,
    },
  ].filter(Boolean) as Array<{
    key: string;
    title: string;
    subtitle: string;
    icon: React.ComponentType<{ size?: number; className?: string }>;
    accent: string;
    status: PermStatus;
    onAllow: () => Promise<void>;
  }>;

  return (
    <AnimatePresence>
      {visible && items.length > 0 && (
        <div className="fixed inset-0 z-[80] bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-5">
          <motion.div
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 40, opacity: 0 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="w-full max-w-md bg-[#0d111a] border-t sm:border border-amber-500/30 rounded-t-3xl sm:rounded-3xl p-5 sm:p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center text-amber-400 shrink-0">
                  <ShieldCheck size={20} />
                </div>
                <div>
                  <h3 className="text-base font-extrabold tracking-tight text-white">
                    Direct App Permissions
                  </h3>
                  <p className="text-[11px] text-zinc-400">
                    Allow device access for real-time match alerts, sound &amp; mic support.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={dismissModal}
                aria-label="Close permissions dialog"
                className="min-w-[40px] min-h-[40px] rounded-lg text-zinc-400 hover:text-white flex items-center justify-center"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-2.5 max-h-[52vh] overflow-y-auto">
              {items.map((item) => {
                const Icon = item.icon;
                const isBusy = busyKey === item.key;
                return (
                  <div
                    key={item.key}
                    className="p-3.5 rounded-2xl bg-[#07080d] border border-white/10 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-white/5 flex items-center justify-center shrink-0">
                        <Icon size={17} className={item.accent} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-white">{item.title}</p>
                        <p className="text-[10px] text-zinc-400 leading-snug">{item.subtitle}</p>
                      </div>
                    </div>
                    {item.status === 'granted' ? (
                      <span className="px-2.5 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-[10px] font-black uppercase tracking-wider flex items-center gap-1 shrink-0">
                        <CheckCircle2 size={12} />
                        Allowed
                      </span>
                    ) : item.status === 'denied' ? (
                      <span className="px-2.5 py-1.5 rounded-lg bg-red-500/15 border border-red-500/30 text-red-300 text-[10px] font-bold uppercase tracking-wider shrink-0">
                        Blocked
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void item.onAllow()}
                        disabled={isBusy || requestingAll}
                        className="min-h-[40px] px-3.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-black text-[10px] font-black uppercase tracking-wider shrink-0 flex items-center gap-1 disabled:opacity-50"
                      >
                        {isBusy ? <Loader2 size={12} className="animate-spin" /> : 'Allow'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                onClick={dismissModal}
                disabled={requestingAll}
                className="min-h-[46px] rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-300 text-xs font-bold"
              >
                Skip for Now
              </button>
              <button
                type="button"
                onClick={() => void handleAllowAll()}
                disabled={requestingAll}
                className="min-h-[46px] rounded-xl bg-gradient-to-r from-red-600 via-red-600 to-amber-600 hover:brightness-110 text-white text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                {requestingAll ? <Loader2 size={15} className="animate-spin" /> : 'Allow All'}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
