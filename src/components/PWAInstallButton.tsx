import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, Smartphone, X, Share, CheckCircle2, ExternalLink } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useOfficialApkRelease, formatApkSizeMb } from '../hooks/useOfficialApkRelease';

interface PWAInstallButtonProps {
  variant?: 'pill' | 'full';
  className?: string;
}

function getActiveReferralCode(): string {
  if (typeof window === 'undefined') return '';
  try {
    const search = new URLSearchParams(window.location.search);
    const fromUrl = (search.get('ref') || search.get('invite') || '').trim();
    if (fromUrl) return fromUrl;
    const fromStorage = localStorage.getItem('sheru_esports_ref')?.trim();
    if (fromStorage) return fromStorage;
    const fromCookie = document.cookie
      .split('; ')
      .find((row) => row.startsWith('sheru_ref='))
      ?.split('=')[1];
    return fromCookie ? decodeURIComponent(fromCookie).trim() : '';
  } catch {
    return '';
  }
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'full',
  className = '',
}) => {
  const { isInstalled, isAppMode, isIOS } = usePWAInstall();
  const { release, triggerApkDownload } = useOfficialApkRelease();
  const [showGuide, setShowGuide] = useState(false);
  const [downloadStarted, setDownloadStarted] = useState(false);

  // Completely hide install banner whenever running inside the installed Android APK or standalone app
  if (isInstalled || isAppMode) {
    return null;
  }

  const activeRef = getActiveReferralCode();
  const downloadPagePath = activeRef
    ? `/download/${encodeURIComponent(activeRef)}`
    : '/download';
  const sizeLabel = formatApkSizeMb(release.apkSizeBytes);

  const handleClick = () => {
    if (isIOS) {
      setShowGuide(true);
      return;
    }

    if (release.available) {
      const ok = triggerApkDownload();
      setDownloadStarted(ok);
      setShowGuide(true);
      return;
    }

    setDownloadStarted(false);
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={
          variant === 'pill'
            ? `inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 px-3 py-1.5 text-[11px] font-black uppercase tracking-wider text-black shadow-md active:scale-95 transition-all whitespace-nowrap shrink-0 ${className}`
            : `w-full min-h-[48px] px-4 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:brightness-110 text-black text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg shadow-amber-500/20 active:scale-[0.98] transition-all ${className}`
        }
      >
        {isIOS ? <Smartphone size={15} /> : <Download size={15} />}
        <span>
          {isIOS
            ? 'Install on iPhone / iPad'
            : release.available
            ? `Download Official APK · v${release.versionName}${sizeLabel ? ` (${sizeLabel})` : ''}`
            : 'Download Official App (.APK)'}
        </span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-[#0d1322] border border-amber-500/35 p-5 shadow-2xl space-y-4 text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-black uppercase tracking-wider text-amber-400">
                  {isIOS
                    ? 'Install on iPhone / iPad'
                    : downloadStarted
                    ? 'Official APK Downloading'
                    : `Official ${release.appName} APK`}
                </h3>
                {!isIOS && (
                  <p className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                    Version {release.versionName}
                    {sizeLabel ? ` · ${sizeLabel}` : ''} · Android Native App
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center text-slate-300 shrink-0"
                aria-label="Close download modal"
              >
                <X size={16} />
              </button>
            </div>

            {isIOS ? (
              <ol className="space-y-2 text-xs text-slate-300 leading-relaxed list-decimal list-inside">
                <li>
                  Tap the{' '}
                  <span className="inline-flex items-center gap-1 font-bold text-white">
                    <Share size={13} /> Share
                  </span>{' '}
                  button in Safari&apos;s toolbar.
                </li>
                <li>
                  Scroll down and tap <span className="font-bold text-white">Add to Home Screen</span>.
                </li>
                <li>
                  Tap <span className="font-bold text-amber-400">Add</span> for full-screen launch.
                </li>
              </ol>
            ) : release.available ? (
              <>
                {downloadStarted && (
                  <div className="flex items-start gap-2.5 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-200">
                    <CheckCircle2 size={16} className="text-emerald-400 shrink-0 mt-0.5" />
                    <span>
                      Official Android APK download has started. Open the downloaded{' '}
                      <span className="font-bold text-white">.apk</span> file to install.
                    </span>
                  </div>
                )}

                <ol className="space-y-2 text-xs text-slate-300 leading-relaxed list-decimal list-inside">
                  <li>
                    Open your notification bar or <span className="font-bold text-white">Downloads</span> folder and tap{' '}
                    <span className="font-bold text-white">{release.apkFileName}</span>.
                  </li>
                  <li>
                    If Android prompts, allow{' '}
                    <span className="font-bold text-amber-400">Install unknown apps</span> for your browser once.
                  </li>
                  <li>
                    Tap <span className="font-bold text-white">Install</span> &amp; launch {release.appName} directly from your home screen.
                  </li>
                </ol>

                <div className="grid grid-cols-1 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      const ok = triggerApkDownload();
                      setDownloadStarted(ok);
                    }}
                    className="w-full min-h-[44px] rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 text-black text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2"
                  >
                    <Download size={15} />
                    <span>Download APK Again</span>
                  </button>
                  <Link
                    to={downloadPagePath}
                    onClick={() => setShowGuide(false)}
                    className="w-full min-h-[44px] rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white flex items-center justify-center gap-1.5"
                  >
                    <span>Open Official Download Page</span>
                    <ExternalLink size={13} />
                  </Link>
                </div>
              </>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-slate-300 leading-relaxed">
                  The latest Android APK build is being prepared by Admin. Visit the official download portal for release updates or continue using your account on the web.
                </p>
                <Link
                  to={downloadPagePath}
                  onClick={() => setShowGuide(false)}
                  className="w-full min-h-[44px] rounded-xl bg-amber-500 text-black text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2"
                >
                  <span>Visit Download Portal</span>
                  <ExternalLink size={14} />
                </Link>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-bold text-zinc-300"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export function OfflineIndicator() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (isOnline) return null;

  return (
    <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-[70] flex items-center gap-2 rounded-xl bg-amber-500 px-3.5 py-1.5 text-[11px] font-black uppercase tracking-wider text-black shadow-lg">
      <span>Offline Mode — Reconnecting</span>
    </div>
  );
}
