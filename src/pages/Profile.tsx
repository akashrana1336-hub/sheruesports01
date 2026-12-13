import { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Bell,
  User as UserIcon,
  Wallet,
  Gamepad2,
  ShoppingCart,
  BarChart2,
  Gift,
  Headphones,
  ShieldCheck,
  ShieldAlert,
  LogOut,
  ChevronRight,
  Ticket,
  Camera,
  Globe,
  ExternalLink,
  Instagram,
  Youtube,
  Send,
  MessageCircle,
  Facebook,
  Smartphone,
  Download,
  CheckCircle2,
  X,
  Copy,
} from 'lucide-react';
import { Page, User } from '../types';
import SupportModal from '../components/SupportModal';
import MyOrdersModal from '../components/MyOrdersModal';
import SafeImage from '../components/SafeImage';
import AppCurrencyBadge from '../components/AppCurrencyBadge';
import { formatBalanceNumber } from '../utils/formatBalance';
import { useBranding } from '../context/BrandingContext';
import {
  getInstalledApkVersionCode,
  isRunningInsideApk,
  openExternalSafely,
  requestMobileNotificationPermission,
  resolvePublicApkUrl,
  triggerApkInstall,
} from '../utils/mobileNotificationHelper';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { PWAInstallButton } from '../components/PWAInstallButton';

interface ProfilePageProps {
  user: User;
  onPageChange: (page: Page, param?: string) => void;
  onLogout: () => void;
}

export default function ProfilePage({ user, onPageChange, onLogout }: ProfilePageProps) {
  const { appName, logoUrl, socialMedia, apkRelease } = useBranding();
  const [isSupportOpen, setIsSupportOpen] = useState(false);
  const [isOrdersOpen, setIsOrdersOpen] = useState(false);
  const [isGetAppOpen, setIsGetAppOpen] = useState(false);
  const [apkInstallStarted, setApkInstallStarted] = useState(false);
  const [copiedApkLink, setCopiedApkLink] = useState(false);
  const [isLogoutDialogOpen, setIsLogoutDialogOpen] = useState(false);
  const [pushEnabled, setPushEnabled] = useState(() => {
    try {
      return localStorage.getItem('sheru_esports_push_notifications') !== 'false';
    } catch {
      return true;
    }
  });

  const { isInstallable, isInstalled: isPwaInstalled, install: installPwa } = usePWAInstall();
  const installedApkCode = getInstalledApkVersionCode();
  const hasLiveApk = Boolean(apkRelease?.hostedApkUrl?.trim());
  const hasNewUpdate = Boolean(
    hasLiveApk &&
      apkRelease?.pushUpdateEnabled &&
      (installedApkCode === 0 || installedApkCode < (apkRelease?.versionCode || 1))
  );
  const isUpToDateApk = Boolean(
    hasLiveApk &&
      isRunningInsideApk() &&
      installedApkCode > 0 &&
      installedApkCode >= (apkRelease?.versionCode || 1)
  );
  const apkSizeLabel =
    apkRelease?.apkSizeBytes > 0
      ? `${(apkRelease.apkSizeBytes / (1024 * 1024)).toFixed(1)} MB`
      : 'Android APK';

  const handleGetAppTap = async () => {
    if (!isRunningInsideApk() && isInstallable) {
      const installed = await installPwa();
      if (installed) return;
    }
    setIsGetAppOpen(true);
    if (hasLiveApk && isRunningInsideApk()) {
      const triggered = triggerApkInstall(
        apkRelease.hostedApkUrl.trim(),
        apkRelease.apkFileName || 'sheru-esports.apk'
      );
      setApkInstallStarted(triggered);
    } else {
      setApkInstallStarted(false);
    }
  };

  const handleTogglePush = () => {
    setPushEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('sheru_esports_push_notifications', String(next));
      } catch {
        // ignore storage errors
      }
      if (next) {
        requestMobileNotificationPermission(user?.id).catch(() => {});
      }
      return next;
    });
  };

  const isAdminUser =
    user?.isAdmin ||
    user?.id === 'GPKoi6Urg4gAHDsqyH4ohwrtgCn1' ||
    ['akashrana1736@gmail.com'].includes((user?.email || '').toLowerCase());

  const totalBalance =
    (user?.wallet?.deposit || 0) + (user?.wallet?.winnings || 0) + (user?.wallet?.bonus || 0);

  const displayName = user?.username || 'Player';
  const avatarSrc = user?.photoURL || logoUrl;
  const matchesPlayed = user?.stats?.matchesPlayed || 0;
  const totalKills = user?.stats?.totalKills || 0;
  const amountWon = user?.stats?.totalWinnings || 0;

  return (
    <div className="min-h-[100dvh] bg-[#eaeff5] text-slate-900 pb-24 select-none">
      {/* 1. Dark Navy Top Header */}
      <header className="bg-[#162238] px-4 pt-3 pb-3 border-b border-[#223963]">
        <div className="flex items-center justify-between">
          {/* Left: App Logo Badge */}
          <button
            type="button"
            onClick={() => onPageChange(Page.HOME)}
            className="flex items-center cursor-pointer active:scale-95 transition-transform"
          >
            <div className="w-10 h-10 rounded-full bg-[#070e1c] p-0.5 border border-amber-500/40 shadow-md flex items-center justify-center overflow-hidden">
              <SafeImage
                src={logoUrl}
                alt={appName}
                className="w-full h-full object-contain rounded-full"
              />
            </div>
          </button>

          {/* Center: Welcome Back & User Name */}
          <div className="text-center flex-1 px-2 min-w-0">
            <p className="text-[11px] font-medium text-slate-300 leading-tight">Welcome Back,</p>
            <h1 className="text-sm sm:text-base font-black text-white tracking-wide leading-tight truncate max-w-[180px] mx-auto">
              {displayName}
            </h1>
          </div>

          {/* Right: White Balance Pill with App Logo Currency Badge */}
          <button
            type="button"
            onClick={() => onPageChange(Page.WALLET)}
            className="bg-white hover:bg-slate-50 text-slate-900 border border-slate-200 px-3 py-1.5 rounded-xl flex items-center gap-1.5 shadow-sm active:scale-95 transition-all shrink-0"
          >
            <AppCurrencyBadge size={18} />
            <span className="text-xs sm:text-sm font-black text-[#0f172a] tracking-tight tabular-nums">
              {formatBalanceNumber(totalBalance)}
            </span>
          </button>
        </div>
      </header>

      {/* Main Content Area — Classic Centered Profile Layout */}
      <div className="px-4 pt-5 pb-4 space-y-4">
        {/* 2. Centered Circular Avatar + Player Name */}
        <div className="flex flex-col items-center text-center">
          <button
            type="button"
            onClick={() => onPageChange(Page.PROFILE_DETAILS)}
            className="relative w-24 h-24 rounded-full bg-[#0c162b] p-1 border-2 border-[#1e3154] shadow-xl group active:scale-95 transition-transform"
            aria-label="Change Profile Picture"
          >
            <div className="w-full h-full rounded-full overflow-hidden bg-[#070e1c]">
              <SafeImage
                src={avatarSrc}
                alt={displayName}
                className="w-full h-full object-cover rounded-full"
              />
            </div>
            <span className="absolute bottom-0 right-0 w-7 h-7 rounded-full bg-[#162238] text-amber-400 border-2 border-white flex items-center justify-center shadow-md">
              <Camera size={13} />
            </span>
          </button>
          <h2 className="mt-3 text-lg font-extrabold text-[#0f172a] tracking-tight">
            {displayName}
          </h2>
        </div>

        {/* 3. Classic Dark Navy 3-Column Stats Card */}
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2 }}
          className="bg-[#162238] rounded-2xl py-4 px-2 shadow-lg shadow-slate-900/15 text-white grid grid-cols-3 divide-x divide-slate-600/50 text-center"
        >
          <div className="px-2 flex flex-col justify-center">
            <p className="text-lg font-black text-white leading-none mb-1.5 tabular-nums">
              {matchesPlayed}
            </p>
            <p className="text-[11px] font-semibold text-slate-300 leading-tight">
              Matches<br />Played
            </p>
          </div>
          <div className="px-2 flex flex-col justify-center">
            <p className="text-lg font-black text-white leading-none mb-1.5 tabular-nums">
              {totalKills}
            </p>
            <p className="text-[11px] font-semibold text-slate-300 leading-tight">
              Total<br />Killed
            </p>
          </div>
          <div className="px-2 flex flex-col justify-center">
            <div className="flex items-center justify-center gap-1.5 leading-none mb-1.5">
              <AppCurrencyBadge size={16} />
              <p className="text-lg font-black text-white leading-none tabular-nums">
                {formatBalanceNumber(amountWon)}
              </p>
            </div>
            <p className="text-[11px] font-semibold text-slate-300 leading-tight">
              Amount<br />Won
            </p>
          </div>
        </motion.div>

        {/* 4. Classic Single-Column Clean White Menu Rows */}
        <div className="space-y-2.5">
          {/* Push Notification */}
          <div className="bg-white rounded-xl px-4 py-3.5 flex items-center justify-between border border-slate-200/80 shadow-xs">
            <div className="flex items-center gap-3.5">
              <Bell size={20} className="text-[#0f172a]" />
              <span className="text-sm font-bold text-[#0f172a]">Push Notification</span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={pushEnabled}
              onClick={handleTogglePush}
              className={`w-12 h-6 flex items-center rounded-full p-0.5 transition-colors duration-200 cursor-pointer ${
                pushEnabled ? 'bg-[#162238]' : 'bg-slate-300'
              }`}
            >
              <div
                className={`bg-white w-5 h-5 rounded-full shadow transform transition-transform duration-200 ${
                  pushEnabled ? 'translate-x-6' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {/* My Profile (Opens DP & Personal Details) */}
          <button
            type="button"
            onClick={() => onPageChange(Page.PROFILE_DETAILS)}
            className="w-full bg-white hover:bg-slate-50 active:scale-[0.99] rounded-xl px-4 py-3.5 flex items-center justify-between border border-slate-200/80 shadow-xs transition-all text-left"
          >
            <div className="flex items-center gap-3.5">
              <UserIcon size={20} className="text-[#0f172a]" />
              <span className="text-sm font-bold text-[#0f172a]">My Profile</span>
            </div>
            <ChevronRight size={18} className="text-slate-500" />
          </button>

          {/* My Wallet */}
          <button
            type="button"
            onClick={() => onPageChange(Page.WALLET)}
            className="w-full bg-white hover:bg-slate-50 active:scale-[0.99] rounded-xl px-4 py-3.5 flex items-center justify-between border border-slate-200/80 shadow-xs transition-all text-left"
          >
            <div className="flex items-center gap-3.5">
              <Wallet size={20} className="text-[#0f172a]" />
              <span className="text-sm font-bold text-[#0f172a]">My Wallet</span>
            </div>
            <ChevronRight size={18} className="text-slate-500" />
          </button>

          {/* My Matches */}
          <button
            type="button"
            onClick={() => onPageChange(Page.TOURNAMENTS)}
            className="w-full bg-white hover:bg-slate-50 active:scale-[0.99] rounded-xl px-4 py-3.5 flex items-center justify-between border border-slate-200/80 shadow-xs transition-all text-left"
          >
            <div className="flex items-center gap-3.5">
              <Gamepad2 size={20} className="text-[#0f172a]" />
              <span className="text-sm font-bold text-[#0f172a]">My Matches</span>
            </div>
            <ChevronRight size={18} className="text-slate-500" />
          </button>

          {/* My Order */}
          <button
            type="button"
            onClick={() => setIsOrdersOpen(true)}
            className="w-full bg-white hover:bg-slate-50 active:scale-[0.99] rounded-xl px-4 py-3.5 flex items-center justify-between border border-slate-200/80 shadow-xs transition-all text-left"
          >
            <div className="flex items-center gap-3.5">
              <ShoppingCart size={20} className="text-[#0f172a]" />
              <span className="text-sm font-bold text-[#0f172a]">My Order</span>
            </div>
            <ChevronRight size={18} className="text-slate-500" />
          </button>

          {/* My Statistics */}
          <button
            type="button"
            onClick={() => onPageChange(Page.GAME_STATS)}
            className="w-full bg-white hover:bg-slate-50 active:scale-[0.99] rounded-xl px-4 py-3.5 flex items-center justify-between border border-slate-200/80 shadow-xs transition-all text-left"
          >
            <div className="flex items-center gap-3.5">
              <BarChart2 size={20} className="text-[#0f172a]" />
              <span className="text-sm font-bold text-[#0f172a]">My Statistics</span>
            </div>
            <ChevronRight size={18} className="text-slate-500" />
          </button>

          {/* My Rewards */}
          <button
            type="button"
            onClick={() => onPageChange(Page.REFERRAL)}
            className="w-full bg-white hover:bg-slate-50 active:scale-[0.99] rounded-xl px-4 py-3.5 flex items-center justify-between border border-slate-200/80 shadow-xs transition-all text-left"
          >
            <div className="flex items-center gap-3.5">
              <Gift size={20} className="text-[#0f172a]" />
              <span className="text-sm font-bold text-[#0f172a]">My Rewards</span>
            </div>
            <ChevronRight size={18} className="text-slate-500" />
          </button>

          {/* Redeem Gift Card */}
          <button
            type="button"
            onClick={() => onPageChange(Page.GIFT_CARD)}
            className="w-full bg-white hover:bg-amber-50/60 active:scale-[0.99] rounded-xl px-4 py-3.5 flex items-center justify-between border border-slate-200/80 shadow-xs transition-all text-left"
          >
            <div className="flex items-center gap-3.5">
              <Ticket size={20} className="text-amber-600" />
              <span className="text-sm font-bold text-[#0f172a]">Redeem Gift Card</span>
            </div>
            <ChevronRight size={18} className="text-slate-500" />
          </button>

          {/* Customer Support */}
          <button
            type="button"
            onClick={() => setIsSupportOpen(true)}
            className="w-full bg-white hover:bg-slate-50 active:scale-[0.99] rounded-xl px-4 py-3.5 flex items-center justify-between border border-slate-200/80 shadow-xs transition-all text-left"
          >
            <div className="flex items-center gap-3.5">
              <Headphones size={20} className="text-[#0f172a]" />
              <span className="text-sm font-bold text-[#0f172a]">Customer Support</span>
            </div>
            <ChevronRight size={18} className="text-slate-500" />
          </button>

          {/* Rules & Fair Play */}
          <button
            type="button"
            onClick={() => onPageChange(Page.RULES)}
            className="w-full bg-white hover:bg-slate-50 active:scale-[0.99] rounded-xl px-4 py-3.5 flex items-center justify-between border border-slate-200/80 shadow-xs transition-all text-left"
          >
            <div className="flex items-center gap-3.5">
              <ShieldCheck size={20} className="text-[#0f172a]" />
              <span className="text-sm font-bold text-[#0f172a]">Rules &amp; Fair Play</span>
            </div>
            <ChevronRight size={18} className="text-slate-500" />
          </button>

          {/* Get App (Instant Web App + Android APK) */}
          <button
            type="button"
            onClick={handleGetAppTap}
            className="w-full bg-gradient-to-r from-[#162238] via-[#1c2d4a] to-[#162238] hover:brightness-110 active:scale-[0.99] rounded-xl px-4 py-3.5 flex items-center justify-between border border-amber-500/40 shadow-md transition-all text-left"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-400/40 flex items-center justify-center shrink-0">
                <Smartphone size={19} className="text-amber-400" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-extrabold text-white">
                    {isPwaInstalled ? 'App Installed' : 'Install App'}
                  </span>
                  {hasNewUpdate && (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500 text-black text-[9px] font-black uppercase tracking-wider">
                      Update v{apkRelease.versionName}
                    </span>
                  )}
                  {!hasNewUpdate && isInstallable && (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500 text-black text-[9px] font-black uppercase tracking-wider">
                      1-Tap Web App
                    </span>
                  )}
                  {!hasNewUpdate && !isInstallable && hasLiveApk && (
                    <span className="px-2 py-0.5 rounded-full bg-amber-400/20 text-amber-300 text-[9px] font-black uppercase tracking-wider">
                      v{apkRelease.versionName}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-300 truncate mt-0.5">
                  {isPwaInstalled
                    ? 'Running as standalone Web App (No errors, Google Login active)'
                    : isInstallable
                      ? `Convert ${appName} Web App to standalone mobile app`
                      : hasLiveApk
                        ? isUpToDateApk
                          ? `Latest version installed (${apkSizeLabel})`
                          : `Install Web App or Android APK (${apkSizeLabel})`
                        : `Add ${appName} to Home Screen as standalone app`}
                </p>
              </div>
            </div>
            <div className="w-8 h-8 rounded-lg bg-amber-400 text-[#0f172a] flex items-center justify-center shrink-0 shadow-xs">
              <Download size={16} />
            </div>
          </button>

          {/* Admin Panel (if admin) */}
          {isAdminUser && (
            <button
              type="button"
              onClick={() => onPageChange(Page.ADMIN)}
              className="w-full bg-blue-50 hover:bg-blue-100 active:scale-[0.99] rounded-xl px-4 py-3.5 flex items-center justify-between border border-blue-200 shadow-xs transition-all text-left"
            >
              <div className="flex items-center gap-3.5">
                <ShieldAlert size={20} className="text-blue-600" />
                <span className="text-sm font-extrabold text-blue-900">Admin Control Panel</span>
              </div>
              <ChevronRight size={18} className="text-blue-600" />
            </button>
          )}

          {/* Log Out */}
          <button
            type="button"
            onClick={() => setIsLogoutDialogOpen(true)}
            className="w-full bg-white hover:bg-red-50/70 active:scale-[0.99] rounded-xl px-4 py-3.5 flex items-center justify-between border border-slate-200/80 shadow-xs transition-all text-left"
          >
            <div className="flex items-center gap-3.5">
              <LogOut size={20} className="text-red-500" />
              <span className="text-sm font-bold text-red-600">Log Out</span>
            </div>
            <ChevronRight size={18} className="text-red-400" />
          </button>
        </div>

        {/* 5. Social Media Community Links (Managed by Admin) */}
        {(() => {
          if (socialMedia?.enabled === false) return null;
          const socialLinks = [
            {
              key: 'instagram',
              label: 'Instagram',
              url: (socialMedia?.instagram || '').trim(),
              enabled: socialMedia?.instagramEnabled !== false,
              bg: 'bg-gradient-to-br from-pink-500 via-rose-500 to-amber-500 text-white',
              icon: <Instagram size={18} />,
            },
            {
              key: 'youtube',
              label: 'YouTube',
              url: (socialMedia?.youtube || '').trim(),
              enabled: socialMedia?.youtubeEnabled !== false,
              bg: 'bg-red-600 text-white',
              icon: <Youtube size={18} />,
            },
            {
              key: 'telegram',
              label: 'Telegram',
              url: (socialMedia?.telegram || '').trim(),
              enabled: socialMedia?.telegramEnabled !== false,
              bg: 'bg-sky-500 text-white',
              icon: <Send size={17} />,
            },
            {
              key: 'whatsappChannel',
              label: 'WhatsApp',
              url: (socialMedia?.whatsappChannel || '').trim(),
              enabled: socialMedia?.whatsappChannelEnabled !== false,
              bg: 'bg-emerald-500 text-white',
              icon: <MessageCircle size={18} />,
            },
            {
              key: 'discord',
              label: 'Discord',
              url: (socialMedia?.discord || '').trim(),
              enabled: socialMedia?.discordEnabled !== false,
              bg: 'bg-indigo-600 text-white',
              icon: <Gamepad2 size={18} />,
            },
            {
              key: 'facebook',
              label: 'Facebook',
              url: (socialMedia?.facebook || '').trim(),
              enabled: socialMedia?.facebookEnabled !== false,
              bg: 'bg-blue-600 text-white',
              icon: <Facebook size={18} />,
            },
            {
              key: 'x',
              label: 'X / Twitter',
              url: (socialMedia?.x || '').trim(),
              enabled: socialMedia?.xEnabled !== false,
              bg: 'bg-slate-900 text-white',
              icon: <Globe size={17} />,
            },
          ].filter((item) => item.enabled && item.url.length > 0);

          if (socialLinks.length === 0) return null;

          return (
            <section className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Globe size={16} className="text-[#162238]" />
                  <h3 className="text-xs font-black uppercase tracking-wider text-[#0f172a]">
                    Follow {appName}
                  </h3>
                </div>
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wide">
                  Official Community
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {socialLinks.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => openExternalSafely(item.url)}
                    className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200/80 active:scale-[0.98] transition-all text-left"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 shadow-xs ${item.bg}`}>
                        {item.icon}
                      </span>
                      <span className="text-xs font-bold text-slate-800 truncate">
                        {item.label}
                      </span>
                    </div>
                    <ExternalLink size={13} className="text-slate-400 shrink-0" />
                  </button>
                ))}
              </div>
            </section>
          );
        })()}
      </div>

      {/* Modals */}
      <SupportModal isOpen={isSupportOpen} onClose={() => setIsSupportOpen(false)} />
      <MyOrdersModal
        isOpen={isOrdersOpen}
        onClose={() => setIsOrdersOpen(false)}
        user={user}
        onPageChange={onPageChange}
      />

      {/* Logout Confirmation Dialog */}
      <AnimatePresence>
        {isLogoutDialogOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsLogoutDialogOpen(false)}
              className="absolute inset-0 bg-black/60 backdrop-blur-xs"
            />
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="relative w-full max-w-sm bg-white rounded-2xl p-6 shadow-2xl z-10 text-center"
            >
              <div className="w-12 h-12 rounded-full bg-red-100 text-red-600 flex items-center justify-center mx-auto mb-3">
                <LogOut size={22} />
              </div>
              <h3 className="text-base font-bold text-slate-900 mb-1">Log Out of {appName}?</h3>
              <p className="text-xs text-slate-500 mb-5">
                Are you sure you want to log out of your gaming account?
              </p>
              <div className="flex gap-2">
                <button
                  onClick={() => setIsLogoutDialogOpen(false)}
                  className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={() => {
                    setIsLogoutDialogOpen(false);
                    onLogout();
                  }}
                  className="flex-1 py-2.5 bg-red-600 hover:bg-red-700 text-white font-bold text-xs rounded-xl transition-colors shadow-sm"
                >
                  Yes, Log Out
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Get App APK Installer Sheet */}
      <AnimatePresence>
        {isGetAppOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsGetAppOpen(false)}
              className="absolute inset-0 bg-black/65 backdrop-blur-xs"
            />
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="relative w-full max-w-sm bg-[#0c1324] border border-slate-700/80 rounded-3xl p-5 shadow-2xl z-10 text-white space-y-4"
            >
              <button
                type="button"
                onClick={() => setIsGetAppOpen(false)}
                className="absolute top-3.5 right-3.5 w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-slate-300"
                aria-label="Close"
              >
                <X size={16} />
              </button>

              <div className="flex items-center gap-3.5">
                <div className="w-14 h-14 rounded-2xl overflow-hidden bg-[#07080d] border border-amber-500/40 shrink-0">
                  <SafeImage src={logoUrl} alt={appName} className="w-full h-full object-cover" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-black text-white truncate">
                    {apkRelease?.appName || appName} App
                  </h3>
                  <p className="text-xs font-mono text-amber-400 font-bold">
                    v{apkRelease?.versionName || '1.0.0'} • {apkSizeLabel}
                  </p>
                </div>
              </div>

              {!isRunningInsideApk() && (
                <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-2.5">
                  <div className="text-xs text-amber-100 leading-relaxed">
                    <p className="font-bold text-amber-300">
                      {isPwaInstalled ? 'Web App Installed!' : 'Instant Web App (Recommended)'}
                    </p>
                    <p className="text-[11px] text-slate-300 mt-0.5">
                      {isPwaInstalled
                        ? 'You are already running the standalone Web App with native Google Login and instant notifications.'
                        : 'Install directly as a standalone app with Google Login, live status-bar alerts, and zero APK errors.'}
                    </p>
                  </div>
                  <PWAInstallButton />
                </div>
              )}

              {hasLiveApk ? (
                <>
                  <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-start gap-2.5">
                    <CheckCircle2 size={18} className="text-emerald-400 shrink-0 mt-0.5" />
                    <div className="text-xs text-emerald-100 leading-relaxed">
                      <p className="font-bold">
                        {apkInstallStarted
                          ? 'APK Download & Installer Started!'
                          : 'Android APK Package'}
                      </p>
                      <p className="text-[11px] text-emerald-200/80 mt-0.5">
                        Tap <span className="font-bold text-white">Install / Update</span> when Android asks to confirm. If prompted, allow &ldquo;Install unknown apps&rdquo; for your browser.
                      </p>
                    </div>
                  </div>

                  {apkRelease.releaseNotes && (
                    <div className="p-3 rounded-2xl bg-black/40 border border-slate-800 space-y-1">
                      <p className="text-[10px] font-black uppercase tracking-wider text-amber-400">
                        What&apos;s New in v{apkRelease.versionName}
                      </p>
                      <p className="text-xs text-slate-200 leading-relaxed whitespace-pre-line">
                        {apkRelease.releaseNotes}
                      </p>
                    </div>
                  )}

                  <div className="flex gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => setIsGetAppOpen(false)}
                      className="px-4 py-3 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-slate-200"
                    >
                      Close
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const ok = triggerApkInstall(
                          apkRelease.hostedApkUrl.trim(),
                          apkRelease.apkFileName || 'sheru-esports.apk'
                        );
                        setApkInstallStarted(ok);
                      }}
                      className="flex-1 py-3 px-4 rounded-xl bg-white/15 hover:bg-white/20 text-white text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 border border-white/15"
                    >
                      <Download size={15} />
                      <span>Download APK</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const url = resolvePublicApkUrl(apkRelease.hostedApkUrl.trim());
                        if (!url) return;
                        try {
                          navigator.clipboard?.writeText(url)?.catch(() => {});
                        } catch {
                          // ignore clipboard errors
                        }
                        setCopiedApkLink(true);
                        setTimeout(() => setCopiedApkLink(false), 2000);
                      }}
                      className="py-2.5 px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-bold text-slate-200 flex items-center justify-center gap-1.5"
                    >
                      <Copy size={13} />
                      <span>{copiedApkLink ? 'Link Copied!' : 'Copy Link'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const url = resolvePublicApkUrl(apkRelease.hostedApkUrl.trim());
                        if (url) openExternalSafely(url);
                      }}
                      className="py-2.5 px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-bold text-slate-200 flex items-center justify-center gap-1.5"
                    >
                      <ExternalLink size={13} />
                      <span>Open in Browser</span>
                    </button>
                  </div>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setIsGetAppOpen(false)}
                  className="w-full py-3 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white"
                >
                  Close
                </button>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
