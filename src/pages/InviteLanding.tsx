import { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { doc, getDoc } from 'firebase/firestore';
import {
  Download,
  CheckCircle2,
  Loader2,
  AlertCircle,
  ArrowRight,
  ShieldCheck,
  Ticket,
  Smartphone,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { useBranding } from '../context/BrandingContext';
import SafeImage from '../components/SafeImage';
import {
  downloadApkFromFirestoreChunks,
  fetchHostedApkReleaseMeta,
  HostedApkReleaseMeta,
} from '../utils/apkChunkStorage';
import { isRunningInsideApk } from '../utils/mobileNotificationHelper';

const SPLASH_ARTWORK_PATH = '/assets/aistudio/Sheru_Esports__White_Lion_Battle_Royale_c906d3ba.png';

interface InviteLandingProps {
  isLoggedIn: boolean;
}

export default function InviteLanding({ isLoggedIn }: InviteLandingProps) {
  const { refCode } = useParams<{ refCode: string }>();
  const navigate = useNavigate();
  const { appName, logoUrl, apkRelease } = useBranding();

  const cleanRef = refCode ? decodeURIComponent(refCode).trim() : '';
  const insideApk = isRunningInsideApk();

  const [loadingInfo, setLoadingInfo] = useState(true);
  const [hostedUrl, setHostedUrl] = useState('');
  const [releaseFileName, setReleaseFileName] = useState('sheru-esports.apk');
  const [releaseVersion, setReleaseVersion] = useState('');
  const [releaseNotes, setReleaseNotes] = useState('');
  const [chunkMeta, setChunkMeta] = useState<HostedApkReleaseMeta | null>(null);

  const [downloading, setDownloading] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [statusText, setStatusText] = useState('Preparing your app download...');
  const [downloadDone, setDownloadDone] = useState(false);
  const [errorText, setErrorText] = useState('');

  const autoTriggeredRef = useRef(false);
  const blobUrlRef = useRef<string | null>(null);

  useEffect(() => {
    if (!cleanRef) return;
    try {
      localStorage.setItem('sheru_esports_ref', cleanRef);
    } catch {
      // ignore storage errors
    }
    try {
      document.cookie = `sheru_ref=${encodeURIComponent(cleanRef)}; max-age=604800; path=/; SameSite=Lax`;
    } catch {
      // ignore cookie errors
    }
  }, [cleanRef]);

  useEffect(() => {
    return () => {
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
    };
  }, []);

  const triggerBrowserFileDownload = (url: string, fileName: string) => {
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      try {
        a.remove();
      } catch {
        // ignore DOM cleanup errors
      }
    }, 300);
  };

  const isInternalChunkOrInstallerUrl = (url: string) => {
    const lower = url.toLowerCase();
    return lower.includes('/api/download-apk') || lower.includes('/install-app');
  };

  const startApkDownload = async (resolvedHostedUrl: string, resolvedFileName: string, hasChunks: boolean) => {
    setErrorText('');

    const hasExternalCdnUrl =
      Boolean(resolvedHostedUrl) &&
      (resolvedHostedUrl.startsWith('https://') || resolvedHostedUrl.startsWith('http://')) &&
      !isInternalChunkOrInstallerUrl(resolvedHostedUrl);

    if (hasExternalCdnUrl) {
      setDownloading(false);
      setProgressPct(100);
      setDownloadDone(true);
      setStatusText(`Download started for ${resolvedFileName}! Open the downloaded APK to install and sign up.`);
      triggerBrowserFileDownload(resolvedHostedUrl, resolvedFileName);
      return;
    }

    if (blobUrlRef.current) {
      setDownloadDone(true);
      setStatusText(`APK ready! Tap Install or check your browser Downloads folder.`);
      triggerBrowserFileDownload(blobUrlRef.current, resolvedFileName);
      return;
    }

    if (!hasChunks && !resolvedHostedUrl) {
      setDownloading(false);
      setStatusText('');
      setErrorText('Official APK is not published yet. Tap "Continue in Browser" below to create your account with the invite code!');
      return;
    }

    if (hasChunks) {
      setDownloading(true);
      setProgressPct(5);
      setStatusText('Starting automatic APK download...');
      try {
        const { blob, meta } = await downloadApkFromFirestoreChunks('latest', (pct, msg) => {
          setProgressPct(pct);
          setStatusText(msg);
        });
        setChunkMeta(meta);
        const url = URL.createObjectURL(blob);
        blobUrlRef.current = url;
        triggerBrowserFileDownload(url, meta.fileName || resolvedFileName);
        setProgressPct(100);
        setDownloadDone(true);
        setStatusText(`Downloaded ${meta.fileName}! Tap the file notification to install ${appName}.`);
      } catch (err: any) {
        if (resolvedHostedUrl) {
          triggerBrowserFileDownload(resolvedHostedUrl, resolvedFileName);
          setDownloadDone(true);
          setStatusText('Download started in browser! Open Chrome Downloads to install.');
        } else {
          setErrorText(err?.message || 'Could not download APK automatically. Use the button below to retry or sign up on web.');
        }
      } finally {
        setDownloading(false);
      }
      return;
    }

    if (resolvedHostedUrl) {
      setDownloadDone(true);
      setStatusText('Download started in browser!');
      triggerBrowserFileDownload(resolvedHostedUrl, resolvedFileName);
    }
  };

  useEffect(() => {
    if (isLoggedIn || insideApk) return;
    let active = true;

    (async () => {
      let url = (apkRelease?.hostedApkUrl || '').trim();
      let fName = (apkRelease?.apkFileName || 'sheru-esports.apk').trim();
      let ver = (apkRelease?.versionName || '').trim();
      let notes = (apkRelease?.releaseNotes || '').trim();
      let loadedChunkMeta: HostedApkReleaseMeta | null = null;

      try {
        const [relSnap, chunkRes] = await Promise.all([
          getDoc(doc(db, 'appSettings', 'apk_release')).catch(() => null),
          fetchHostedApkReleaseMeta('latest').catch(() => null),
        ]);
        if (!active) return;

        if (relSnap && relSnap.exists()) {
          const d = relSnap.data();
          if (typeof d.hostedApkUrl === 'string' && d.hostedApkUrl.trim()) url = d.hostedApkUrl.trim();
          if (typeof d.apkFileName === 'string' && d.apkFileName.trim()) fName = d.apkFileName.trim();
          if (typeof d.versionName === 'string' && d.versionName.trim()) ver = d.versionName.trim();
          if (typeof d.releaseNotes === 'string' && d.releaseNotes.trim()) notes = d.releaseNotes.trim();
        }
        if (chunkRes) {
          loadedChunkMeta = chunkRes;
          setChunkMeta(chunkRes);
          if (!ver) ver = chunkRes.versionName;
          if (!fName || fName === 'sheru-esports.apk') fName = chunkRes.fileName;
        }
      } catch {
        // Fallback cleanly to BrandingContext defaults
      }

      if (!active) return;
      setHostedUrl(url);
      setReleaseFileName(fName || 'sheru-esports.apk');
      setReleaseVersion(ver);
      setReleaseNotes(notes);
      setLoadingInfo(false);

      if (!autoTriggeredRef.current) {
        autoTriggeredRef.current = true;
        void startApkDownload(url, fName || 'sheru-esports.apk', Boolean(loadedChunkMeta));
      }
    })();

    return () => {
      active = false;
    };
  }, [isLoggedIn, insideApk]);

  if (isLoggedIn) {
    return <Navigate to="/home" replace />;
  }

  if (insideApk) {
    return <Navigate to={cleanRef ? `/signup?ref=${encodeURIComponent(cleanRef)}` : '/signup'} replace />;
  }

  const signupPath = cleanRef ? `/signup?ref=${encodeURIComponent(cleanRef)}` : '/signup';
  const sizeBytes = chunkMeta?.sizeBytes || apkRelease?.apkSizeBytes || 0;
  const sizeLabel = sizeBytes > 0 ? `${(sizeBytes / (1024 * 1024)).toFixed(2)} MB` : 'Android APK';

  return (
    <div className="min-h-[100dvh] bg-[#07080d] text-white relative overflow-hidden flex flex-col items-center justify-center px-4 py-8">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[320px] bg-[radial-gradient(ellipse_at_top,rgba(245,158,11,0.2),rgba(220,38,38,0.1)_48%,transparent_78%)]"
      />

      <div className="relative z-10 w-full max-w-md bg-[#0f131d] border border-amber-500/35 rounded-3xl overflow-hidden shadow-2xl">
        {/* White Lion Banner Preview */}
        <div className="relative h-44 w-full overflow-hidden bg-black">
          <img
            src={SPLASH_ARTWORK_PATH}
            alt={appName}
            className="w-full h-full object-cover object-top"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0f131d] via-[#0f131d]/40 to-transparent" />
          <div className="absolute bottom-3 left-5 right-5 flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl overflow-hidden bg-[#07080d] border border-amber-400/50 shrink-0 shadow-lg">
              <SafeImage src={logoUrl} alt={appName} className="w-full h-full object-cover" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg font-black uppercase tracking-tight text-white truncate">
                {appName}
              </h1>
              <p className="text-[11px] font-bold text-amber-400 flex items-center gap-1">
                <ShieldCheck size={13} className="shrink-0" />
                <span>
                  Official Android App {releaseVersion ? `v${releaseVersion}` : ''} • {sizeLabel}
                </span>
              </p>
            </div>
          </div>
        </div>

        <div className="p-5 sm:p-6 space-y-4">
          {cleanRef && (
            <div className="p-3 rounded-2xl bg-purple-600/15 border border-purple-500/35 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <Ticket size={17} className="text-amber-400 shrink-0" />
                <div className="min-w-0">
                  <p className="text-[10px] font-black uppercase tracking-wider text-purple-300">
                    Friend Invite Code Saved
                  </p>
                  <p className="text-xs font-mono font-bold text-white truncate">{cleanRef}</p>
                </div>
              </div>
              <CheckCircle2 size={17} className="text-emerald-400 shrink-0" />
            </div>
          )}

          {loadingInfo ? (
            <div className="py-5 flex flex-col items-center gap-2 text-zinc-400">
              <Loader2 size={24} className="animate-spin text-amber-400" />
              <span className="text-xs font-semibold">Fetching latest {appName} APK...</span>
            </div>
          ) : (
            <>
              {downloading && (
                <div className="p-3.5 rounded-2xl bg-black/50 border border-amber-500/30 space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold text-amber-300">
                    <span>Downloading App...</span>
                    <span className="font-mono tabular-nums">{progressPct}%</span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-amber-500 to-emerald-400 transition-all duration-200"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-zinc-300">{statusText}</p>
                </div>
              )}

              {!downloading && statusText && !errorText && (
                <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-start gap-2.5 text-xs text-emerald-200">
                  <CheckCircle2 size={17} className="text-emerald-400 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{statusText}</span>
                </div>
              )}

              {errorText && (
                <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-2.5 text-xs text-amber-200">
                  <AlertCircle size={17} className="text-amber-400 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{errorText}</span>
                </div>
              )}

              {releaseNotes && (
                <div className="p-3 rounded-2xl bg-black/45 border border-white/10 text-[11px] text-zinc-300 leading-relaxed">
                  <span className="block text-[10px] font-black uppercase tracking-wider text-amber-400 mb-0.5">
                    App Highlights
                  </span>
                  {releaseNotes}
                </div>
              )}

              <button
                type="button"
                onClick={() => void startApkDownload(hostedUrl, releaseFileName, Boolean(chunkMeta))}
                disabled={downloading}
                className="w-full min-h-[50px] px-4 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-500 hover:brightness-110 text-black text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg shadow-amber-500/20 disabled:opacity-60"
              >
                {downloading ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
                <span>
                  {downloading
                    ? 'Downloading APK...'
                    : downloadDone
                      ? 'Download APK Again'
                      : 'Download Official APK'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => navigate(signupPath, { replace: true })}
                className="w-full min-h-[46px] px-4 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/15 text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors"
              >
                <Smartphone size={15} className="text-purple-400" />
                <span>Continue in Browser (Sign Up Now)</span>
                <ArrowRight size={14} />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
