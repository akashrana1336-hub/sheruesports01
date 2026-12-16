import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Bell,
  Volume2,
  Mic,
  Camera,
  MapPin,
  ShieldCheck,
  CheckCircle2,
  X,
  Loader2,
} from 'lucide-react';
import { doc, onSnapshot, updateDoc } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';

const PERM_PROMPT_STORAGE_KEY = 'sheru_device_perms_prompted_v1';

export interface AppPermissionConfig {
  enableNotifications: boolean;
  enableSound: boolean;
  enableMicrophone: boolean;
  enableCamera: boolean;
  enableLocation: boolean;
  promptPermissionsOnLaunch: boolean;
}

const DEFAULT_PERM_CONFIG: AppPermissionConfig = {
  enableNotifications: true,
  enableSound: true,
  enableMicrophone: true,
  enableCamera: false,
  enableLocation: false,
  promptPermissionsOnLaunch: true,
};

type PermStatus = 'prompt' | 'granted' | 'denied';

interface DevicePermissionsModalProps {
  isLoggedIn: boolean;
  isLandingWebsite: boolean;
  forceOpen?: boolean;
  onCloseForce?: () => void;
}

function readNotificationStatus(): PermStatus {
  if (typeof Notification === 'undefined') return 'granted';
  if (Notification.permission === 'granted') return 'granted';
  if (Notification.permission === 'denied') return 'denied';
  return 'prompt';
}

function readSoundStatus(): PermStatus {
  try {
    return localStorage.getItem('sheru_sound_enabled') === '1' ? 'granted' : 'prompt';
  } catch {
    return 'prompt';
  }
}

export default function DevicePermissionsModal({
  isLoggedIn,
  isLandingWebsite,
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
    location: PermStatus;
  }>({
    notifications: readNotificationStatus(),
    sound: readSoundStatus(),
    mic: 'prompt',
    camera: 'prompt',
    location: 'prompt',
  });

  // Sync Admin-configured permission flags from Firestore appSettings/webapp_config
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'appSettings', 'webapp_config'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() || {};
          setPermConfig({
            enableNotifications: data.enableNotifications !== false,
            enableSound: data.enableSound !== false,
            enableMicrophone: data.enableMicrophone !== false,
            enableCamera: data.enableCamera === true,
            enableLocation: data.enableLocation === true,
            promptPermissionsOnLaunch: data.promptPermissionsOnLaunch !== false,
          });
        }
        setConfigLoaded(true);
      },
      () => {
        setConfigLoaded(true);
      }
    );
    return () => unsub();
  }, []);

  // Check navigator.permissions states if supported
  useEffect(() => {
    const checkBrowserPerms = async () => {
      if (typeof navigator === 'undefined' || !navigator.permissions?.query) return;
      try {
        const micRes = await navigator.permissions.query({ name: 'microphone' as PermissionName });
        setStatuses((prev) => ({
          ...prev,
          mic: micRes.state === 'granted' ? 'granted' : micRes.state === 'denied' ? 'denied' : 'prompt',
        }));
      } catch {
        // Ignore unsupported browser query
      }
      try {
        const camRes = await navigator.permissions.query({ name: 'camera' as PermissionName });
        setStatuses((prev) => ({
          ...prev,
          camera: camRes.state === 'granted' ? 'granted' : camRes.state === 'denied' ? 'denied' : 'prompt',
        }));
      } catch {
        // Ignore
      }
      try {
        const geoRes = await navigator.permissions.query({ name: 'geolocation' as PermissionName });
        setStatuses((prev) => ({
          ...prev,
          location: geoRes.state === 'granted' ? 'granted' : geoRes.state === 'denied' ? 'denied' : 'prompt',
        }));
      } catch {
        // Ignore
      }
    };
    void checkBrowserPerms();
  }, []);

  // Open automatically once after login if enabled and permissions still needed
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
    const needsLocation = permConfig.enableLocation && statuses.location === 'prompt';

    if (needsNotif || needsSound || needsMic || needsCamera || needsLocation) {
      const timer = setTimeout(() => {
        setVisible(true);
      }, 900);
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
      if (typeof Notification !== 'undefined' && Notification.requestPermission) {
        const res = await Notification.requestPermission();
        const mapped: PermStatus = res === 'granted' ? 'granted' : res === 'denied' ? 'denied' : 'prompt';
        setStatuses((prev) => ({ ...prev, notifications: mapped }));
        if (auth.currentUser?.uid && res === 'granted') {
          await updateDoc(doc(db, 'users', auth.currentUser.uid), {
            notificationsEnabled: true,
          }).catch(() => {});
        }
      } else {
        setStatuses((prev) => ({ ...prev, notifications: 'granted' }));
      }
    } finally {
      setBusyKey(null);
    }
  };

  const requestSound = async () => {
    setBusyKey('sound');
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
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
      }
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate(25);
      }
      try {
        localStorage.setItem('sheru_sound_enabled', '1');
      } catch {
        // ignore
      }
      setStatuses((prev) => ({ ...prev, sound: 'granted' }));
    } catch {
      setStatuses((prev) => ({ ...prev, sound: 'granted' }));
    } finally {
      setBusyKey(null);
    }
  };

  const requestMic = async () => {
    setBusyKey('mic');
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        setStatuses((prev) => ({ ...prev, mic: 'denied' }));
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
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
      if (!navigator.mediaDevices?.getUserMedia) {
        setStatuses((prev) => ({ ...prev, camera: 'denied' }));
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      stream.getTracks().forEach((track) => track.stop());
      setStatuses((prev) => ({ ...prev, camera: 'granted' }));
    } catch {
      setStatuses((prev) => ({ ...prev, camera: 'denied' }));
    } finally {
      setBusyKey(null);
    }
  };

  const requestLocation = async () => {
    setBusyKey('location');
    try {
      if (!navigator.geolocation) {
        setStatuses((prev) => ({ ...prev, location: 'denied' }));
        return;
      }
      await new Promise<void>((resolve) => {
        navigator.geolocation.getCurrentPosition(
          () => {
            setStatuses((prev) => ({ ...prev, location: 'granted' }));
            resolve();
          },
          () => {
            setStatuses((prev) => ({ ...prev, location: 'denied' }));
            resolve();
          },
          { timeout: 8000 }
        );
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleAllowAll = async () => {
    setRequestingAll(true);
    try {
      if (permConfig.enableSound && statuses.sound !== 'granted') await requestSound();
      if (permConfig.enableNotifications && statuses.notifications === 'prompt') await requestNotifications();
      if (permConfig.enableMicrophone && statuses.mic === 'prompt') await requestMic();
      if (permConfig.enableCamera && statuses.camera === 'prompt') await requestCamera();
      if (permConfig.enableLocation && statuses.location === 'prompt') await requestLocation();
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

  if (!visible || items.length === 0) return null;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-[80] bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-5">
        <motion.div
          initial={{ y: 40, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 40, opacity: 0 }}
          className="w-full max-w-md bg-[#0d111a] border-t sm:border border-amber-500/30 rounded-t-3xl sm:rounded-3xl p-5 sm:p-6 shadow-2xl space-y-4"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center text-amber-400 shrink-0">
                <ShieldCheck size={20} />
              </div>
              <div>
                <h3 className="text-base font-extrabold tracking-tight text-white">
                  Enable App Permissions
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
              className="min-w-[36px] min-h-[36px] rounded-lg text-zinc-400 hover:text-white flex items-center justify-center"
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
                      className="min-h-[36px] px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-black text-[10px] font-black uppercase tracking-wider shrink-0 flex items-center gap-1 disabled:opacity-50"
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
    </AnimatePresence>
  );
}
