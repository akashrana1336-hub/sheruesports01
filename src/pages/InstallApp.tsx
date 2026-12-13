import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Smartphone,
  Download,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ArrowLeft,
  ShieldCheck,
} from 'lucide-react';
import SafeImage from '../components/SafeImage';
import { useBranding } from '../context/BrandingContext';
import {
  downloadApkFromFirestoreChunks,
  fetchHostedApkReleaseMeta,
  HostedApkReleaseMeta,
} from '../utils/apkChunkStorage';
import { isRunningInsideApk, openExternalSafely, triggerApkInstall } from '../utils/mobileNotificationHelper';
import { PWAInstallButton } from '../components/PWAInstallButton';

export default function InstallAppPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { appName, logoUrl, apkRelease } = useBranding();

  const queryId = searchParams.get('id')?.trim() || '';
  const releaseId = queryId || 'latest';

  const [meta, setMeta] = useState<HostedApkReleaseMeta | null>(null);
  const [loadingMeta, setLoadingMeta] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [readyBlobUrl, setReadyBlobUrl] = useState<string | null>(null);
  const blobUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const fetched = await fetchHostedApkReleaseMeta(releaseId);
        if (active) setMeta(fetched);
      } catch (err: any) {
        if (active) {
          setErrorMsg(err?.message || 'Could not load APK release details.');
        }
      } finally {
        if (active) setLoadingMeta(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [releaseId]);

  const publicOrigin =
    typeof window !== 'undefined' && window.location.origin && !window.location.origin.includes('.run.app')
      ? window.location.origin.replace(/\/+$/, '')
      : 'https://sheru-e-sports.vercel.app';
  const encodedReleaseId = encodeURIComponent(meta?.releaseId || releaseId);
  const directApiUrl = `${publicOrigin}/api/download-apk?id=${encodedReleaseId}`;
  const externalInstallerUrl = `${publicOrigin}/install-app?id=${encodedReleaseId}`;

  const handleDownloadAndInstall = async () => {
    setErrorMsg('');

    // Inside Android APK WebView, blob downloads cannot launch Android Package Installer directly.
    if (isRunningInsideApk()) {
      if (!meta || meta.sizeBytes <= 4_100_000) {
        triggerApkInstall(directApiUrl, meta?.fileName || 'sheru-esports.apk');
        setStatusMsg('Download started in Android system downloader. Tap Install when prompted!');
      } else {
        openExternalSafely(externalInstallerUrl);
        setStatusMsg('Opening installer in Chrome so you can download & install this large APK cleanly.');
      }
      return;
    }

    if (readyBlobUrl && meta) {
      const a = document.createElement('a');
      a.href = readyBlobUrl;
      a.download = meta.fileName;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => a.remove(), 250);
      return;
    }

    setDownloading(true);
    setProgressPct(5);
    setStatusMsg('Preparing Android APK download...');
    try {
      const { blob, meta: loadedMeta } = await downloadApkFromFirestoreChunks(
        releaseId,
        (pct, msg) => {
          setProgressPct(pct);
          setStatusMsg(msg);
        }
      );
      setMeta(loadedMeta);

      if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
      const url = URL.createObjectURL(blob);
      blobUrlRef.current = url;
      setReadyBlobUrl(url);

      const a = document.createElement('a');
      a.href = url;
      a.download = loadedMeta.fileName;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => a.remove(), 250);

      setStatusMsg('APK downloaded! Tap the downloaded file or check Chrome Downloads to install.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to download APK package.');
    } finally {
      setDownloading(false);
    }
  };

  const displayTitle = apkRelease?.appName || appName || 'Sheru Esports';
  const displayVersion = meta?.versionName || apkRelease?.versionName || '1.0.0';
  const sizeBytes = meta?.sizeBytes || apkRelease?.apkSizeBytes || 0;
  const sizeLabel = sizeBytes > 0 ? `${(sizeBytes / (1024 * 1024)).toFixed(2)} MB` : 'Android APK';

  return (
    <div className="min-h-[100dvh] bg-[#07080d] text-white flex flex-col items-center justify-center p-5">
      <div className="w-full max-w-md bg-[#0d1322] border border-amber-500/35 rounded-3xl p-6 shadow-2xl space-y-5">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => navigate('/profile')}
            className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-neutral-300"
            aria-label="Back"
          >
            <ArrowLeft size={16} />
          </button>
          <span className="text-[10px] font-black uppercase tracking-widest text-amber-400">
            Official Android APK
          </span>
        </div>

        <div className="flex items-center gap-4">
          <div className="w-16 h-16 rounded-2xl overflow-hidden bg-black border border-amber-500/40 shrink-0">
            <SafeImage src={logoUrl} alt={displayTitle} className="w-full h-full object-cover" />
          </div>
          <div className="min-w-0">
            <h1 className="text-lg font-black text-white truncate">{displayTitle}</h1>
            <p className="text-xs font-mono text-amber-400 font-bold mt-0.5">
              v{displayVersion} • {sizeLabel}
            </p>
            <p className="text-[11px] text-slate-400 flex items-center gap-1 mt-1">
              <ShieldCheck size={13} className="text-emerald-400 shrink-0" />
              <span>Verified Signed Build</span>
            </p>
          </div>
        </div>

        {!isRunningInsideApk() && (
          <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-2.5">
            <p className="text-[11px] font-bold text-amber-200 leading-relaxed">
              Install Official Web App (recommended — Google Login &amp; Push Notifications work natively):
            </p>
            <PWAInstallButton />
          </div>
        )}

        {loadingMeta ? (
          <div className="py-6 flex flex-col items-center gap-2 text-slate-400">
            <Loader2 size={24} className="animate-spin text-amber-400" />
            <span className="text-xs font-semibold">Loading app package info...</span>
          </div>
        ) : errorMsg ? (
          <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/30 flex items-start gap-2.5 text-xs text-red-200">
            <AlertCircle size={17} className="text-red-400 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        ) : (
          <>
            {apkRelease?.releaseNotes && (
              <div className="p-3.5 rounded-2xl bg-black/45 border border-slate-800 space-y-1">
                <p className="text-[10px] font-black uppercase tracking-wider text-amber-400">
                  What&apos;s New
                </p>
                <p className="text-xs text-slate-200 leading-relaxed whitespace-pre-line">
                  {apkRelease.releaseNotes}
                </p>
              </div>
            )}

            {downloading && (
              <div className="space-y-2">
                <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-amber-500 to-emerald-400 transition-all duration-200"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <p className="text-[11px] text-amber-300 font-semibold text-center">{statusMsg}</p>
              </div>
            )}

            {!downloading && statusMsg && (
              <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-start gap-2.5 text-xs text-emerald-200">
                <CheckCircle2 size={17} className="text-emerald-400 shrink-0 mt-0.5" />
                <span>{statusMsg}</span>
              </div>
            )}

            <button
              type="button"
              onClick={handleDownloadAndInstall}
              disabled={downloading}
              className="w-full min-h-[50px] px-4 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-500 hover:brightness-110 text-black text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg shadow-amber-500/20 disabled:opacity-60"
            >
              {downloading ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
              <span>{downloading ? 'Downloading APK...' : readyBlobUrl ? 'Tap to Install APK' : 'Download & Install APK'}</span>
            </button>

            <a
              href={directApiUrl}
              target="_blank"
              rel="noreferrer"
              className="w-full min-h-[42px] px-4 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 text-[11px] font-bold flex items-center justify-center gap-1.5"
            >
              <Smartphone size={14} />
              <span>Direct Browser Download Link</span>
            </a>
          </>
        )}
      </div>
    </div>
  );
}
