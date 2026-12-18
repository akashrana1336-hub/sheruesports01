import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileArchive,
  FolderOpen,
  Globe,
  Key,
  Layers,
  Loader2,
  MapPin,
  Mic,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import SafeImage from './SafeImage';

type ApkEngineMode = 'twa_customtabs' | 'webview';
type ApkDisplayMode = 'standalone' | 'fullscreen';
type ApkOrientationMode = 'portrait' | 'default';
type SigningMode = 'auto' | 'reuse' | 'unsigned';
type ApkSourceType = 'url' | 'uploaded_zip';

interface UploadedZipInfo {
  zipId: string;
  fileName: string;
  projectKind: 'web_build' | 'web_source_unbuilt' | 'android_project';
  fileCount: number;
  totalBytes: number;
  previewPath: string;
  liveUrl: string;
  detectedAppName?: string;
  detectedPackageId?: string;
  uploadedAt: number;
}

interface ApkBuildArtifactInfo {
  buildId: string;
  apkFileName: string;
  aabFileName?: string;
  apkSizeBytes: number;
  builtAt: number;
  appVersion: string;
  versionCode: number;
  packageId: string;
  engine: ApkEngineMode;
  sha256Fingerprint?: string;
  appUrl: string;
  apkDownloadUrl?: string;
  aabDownloadUrl?: string | null;
}

interface ApkPublishedRelease {
  isPublished: boolean;
  appName: string;
  packageId: string;
  versionName: string;
  versionCode: number;
  apkFileName: string;
  apkSizeBytes: number;
  downloadUrl: string;
  externalApkUrl?: string;
  releaseNotes?: string;
  iconUrl?: string;
  engine: ApkEngineMode;
  publishedAt: number;
}

interface ApkConverterConfig {
  appName: string;
  shortName: string;
  description: string;
  packageId: string;
  versionName: string;
  versionCode: number;
  sourceType: ApkSourceType;
  uploadedZip: UploadedZipInfo | null;
  appUrl: string;
  engine: ApkEngineMode;
  display: ApkDisplayMode;
  orientation: ApkOrientationMode;
  themeColor: string;
  backgroundColor: string;
  iconUrl: string;
  maskableIconUrl: string;
  enableNotifications: boolean;
  enableSound: boolean;
  enableMicrophone: boolean;
  enableCamera: boolean;
  enableStorage: boolean;
  enableLocation: boolean;
  promptPermissionsOnLaunch: boolean;
  splashFadeMs: number;
  signingMode: SigningMode;
  sha256Fingerprint: string;
  autoPublishToUsers: boolean;
  externalApkUrl: string;
  releaseNotes: string;
  updatedAt: number;
  lastBuild: ApkBuildArtifactInfo | null;
  publishedRelease: ApkPublishedRelease | null;
}

const SHARED_LIVE_FALLBACK_URL =
  'https://ais-pre-47fdilbywajjegjbge2vnl-147859268228.asia-northeast1.run.app';

const DEFAULT_CONFIG: ApkConverterConfig = {
  appName: 'Sheru Esports',
  shortName: 'SheruEsports',
  description:
    'Official Sheru Esports tournament arena. Join daily BR, Clash Squad, and Lone Wolf custom rooms.',
  packageId: 'com.sheruesports.app',
  versionName: '1.0.0',
  versionCode: 1,
  sourceType: 'url',
  uploadedZip: null,
  appUrl: SHARED_LIVE_FALLBACK_URL,
  engine: 'webview',
  display: 'standalone',
  orientation: 'default',
  themeColor: '#07080d',
  backgroundColor: '#07080d',
  iconUrl: '/app-icon-512.png',
  maskableIconUrl: '/app-icon-maskable.png',
  enableNotifications: true,
  enableSound: true,
  enableMicrophone: true,
  enableCamera: false,
  enableStorage: true,
  enableLocation: false,
  promptPermissionsOnLaunch: true,
  splashFadeMs: 250,
  signingMode: 'auto',
  sha256Fingerprint: '',
  autoPublishToUsers: true,
  externalApkUrl: '',
  releaseNotes:
    'Official native Android release with instant room updates and secure wallet access.',
  updatedAt: Date.now(),
  lastBuild: null,
  publishedRelease: null,
};

function formatMb(bytes: number): string {
  if (!bytes || bytes <= 0) return '0.00 MB';
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function detectLiveHttpsOrigin(): string {
  if (typeof window !== 'undefined') {
    const origin = window.location.origin.replace(/\/+$/, '');
    if (origin.startsWith('https://') && !origin.includes('localhost')) {
      return origin;
    }
  }
  return SHARED_LIVE_FALLBACK_URL;
}

class TransientHttpError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function parseSafeJsonResponse<T = any>(res: Response, fallbackError: string): Promise<T> {
  const rawText = await res.text();
  if (!rawText || !rawText.trim()) {
    if (res.status === 502 || res.status === 503 || res.status === 504 || res.status === 0) {
      throw new TransientHttpError(`Server busy (HTTP ${res.status}). Reconnecting...`, res.status);
    }
    throw new Error(`${fallbackError} (Empty HTTP ${res.status} response)`);
  }
  try {
    return JSON.parse(rawText) as T;
  } catch {
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      throw new TransientHttpError(`Server temporarily busy (HTTP ${res.status}).`, res.status);
    }
    const cleanText = rawText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
    throw new Error(
      res.ok ? `${fallbackError}: Invalid server response.` : `HTTP ${res.status}: ${cleanText || fallbackError}`
    );
  }
}

export default function AdminApkConverterTab() {
  const [config, setConfig] = useState<ApkConverterConfig>(DEFAULT_CONFIG);
  const [hasSavedKeystore, setHasSavedKeystore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingIcon, setUploadingIcon] = useState(false);
  const [uploadingZip, setUploadingZip] = useState(false);
  const [zipUploadPct, setZipUploadPct] = useState(0);
  const [zipStageLabel, setZipStageLabel] = useState('');
  const [zipBuildLogs, setZipBuildLogs] = useState<string[]>([]);
  const [removingZip, setRemovingZip] = useState(false);
  const [converting, setConverting] = useState(false);
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [progress, setProgress] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [buildStatusLabel, setBuildStatusLabel] = useState<string>('');
  const [logs, setLogs] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [copiedSha, setCopiedSha] = useState(false);
  const [publishingApk, setPublishingApk] = useState(false);
  const [uploadingReleaseApk, setUploadingReleaseApk] = useState(false);
  const [releaseApkUploadPct, setReleaseApkUploadPct] = useState(0);
  const [copiedDownloadSite, setCopiedDownloadSite] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const releaseApkInputRef = useRef<HTMLInputElement | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const zipPollTimerRef = useRef<number | null>(null);
  const elapsedTimerRef = useRef<number | null>(null);

  const clearTimers = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (zipPollTimerRef.current !== null) {
      window.clearInterval(zipPollTimerRef.current);
      zipPollTimerRef.current = null;
    }
    if (elapsedTimerRef.current !== null) {
      window.clearInterval(elapsedTimerRef.current);
      elapsedTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => clearTimers();
  }, []);

  const getAuthToken = async (): Promise<string> => {
    const currentUser = auth.currentUser;
    if (!currentUser) {
      throw new Error('Admin login session expired. Please sign in again.');
    }
    return currentUser.getIdToken();
  };

  const syncPermissionsToFirestore = async (cfg: ApkConverterConfig) => {
    try {
      await setDoc(
        doc(db, 'appSettings', 'apk_converter_config'),
        {
          appName: cfg.appName,
          shortName: cfg.shortName,
          packageId: cfg.packageId,
          versionName: cfg.versionName,
          versionCode: cfg.versionCode,
          sourceType: cfg.sourceType,
          appUrl: cfg.appUrl,
          engine: cfg.engine,
          display: cfg.display,
          orientation: cfg.orientation,
          themeColor: cfg.themeColor,
          backgroundColor: cfg.backgroundColor,
          iconUrl: cfg.iconUrl,
          sha256Fingerprint: cfg.sha256Fingerprint || cfg.lastBuild?.sha256Fingerprint || '',
          enableNotifications: cfg.enableNotifications,
          enableSound: cfg.enableSound,
          enableMicrophone: cfg.enableMicrophone,
          enableCamera: cfg.enableCamera,
          enableStorage: cfg.enableStorage,
          enableLocation: cfg.enableLocation,
          promptPermissionsOnLaunch: cfg.promptPermissionsOnLaunch,
          autoPublishToUsers: cfg.autoPublishToUsers !== false,
          externalApkUrl: cfg.externalApkUrl || '',
          releaseNotes: cfg.releaseNotes || '',
          publishedRelease: cfg.publishedRelease || null,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    } catch (err) {
      console.warn('[ApkConverter] Firestore permission sync skipped:', err);
    }
  };

  const loadConfig = async (attempt = 0) => {
    setLoading(true);
    if (attempt === 0) setErrorMsg(null);
    try {
      const token = await getAuthToken();
      const res = await fetch('/api/apk-converter/config', {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      const data = await parseSafeJsonResponse(res, 'Failed to load APK converter settings.');
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to load APK converter settings.');
      }
      setConfig(data.config);
      setHasSavedKeystore(Boolean(data.hasSavedKeystore));
      setErrorMsg(null);
    } catch (err: any) {
      const isTransient =
        err instanceof TransientHttpError ||
        /Empty HTTP 50[234]|Failed to fetch|NetworkError/i.test(String(err?.message || ''));
      if (isTransient && attempt < 1) {
        await new Promise((r) => window.setTimeout(r, 550));
        return loadConfig(attempt + 1);
      }
      setErrorMsg(err?.message || 'Unable to load APK converter settings.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadConfig();
  }, []);

  const handleSaveConfig = async (silent = false): Promise<ApkConverterConfig | null> => {
    setSaving(true);
    if (!silent) {
      setErrorMsg(null);
      setSuccessMsg(null);
    }
    try {
      const token = await getAuthToken();
      const res = await fetch('/api/apk-converter/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(config),
      });
      const data = await parseSafeJsonResponse(res, 'Failed to save converter settings.');
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to save converter settings.');
      }
      setConfig(data.config);
      setHasSavedKeystore(Boolean(data.hasSavedKeystore));
      await syncPermissionsToFirestore(data.config);
      if (!silent) {
        setSuccessMsg('APK converter settings and direct permissions saved.');
      }
      return data.config as ApkConverterConfig;
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not save APK converter settings.');
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handleIconUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (!/^image\/(png|jpeg|jpg|webp)$/i.test(file.type)) {
      setErrorMsg('Please select a PNG, JPG, or WEBP icon image.');
      return;
    }

    setUploadingIcon(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read selected image file.'));
        reader.readAsDataURL(file);
      });

      const token = await getAuthToken();
      const res = await fetch('/api/apk-converter/upload-icon', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ imageBase64: base64 }),
      });
      const data = await parseSafeJsonResponse(res, 'Icon upload failed.');
      if (!res.ok || !data?.success || !data?.url) {
        throw new Error(data?.error || 'Icon upload failed.');
      }

      setConfig((prev) => ({
        ...prev,
        iconUrl: data.url,
        maskableIconUrl: data.url,
      }));
      setSuccessMsg('App icon uploaded. Save or convert to apply it to your APK.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Icon upload failed.');
    } finally {
      setUploadingIcon(false);
    }
  };

  const handleProjectZipUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (!file.name.toLowerCase().endsWith('.zip')) {
      setErrorMsg('Please select a valid .zip project file.');
      return;
    }
    if (file.size > 85 * 1024 * 1024) {
      setErrorMsg('ZIP file size must be 85 MB or smaller.');
      return;
    }

    if (zipPollTimerRef.current !== null) {
      window.clearInterval(zipPollTimerRef.current);
      zipPollTimerRef.current = null;
    }

    setUploadingZip(true);
    setZipUploadPct(5);
    setZipStageLabel('Uploading project ZIP...');
    setZipBuildLogs(['Uploading archive to build server...']);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const token = await getAuthToken();
      const data = await new Promise<any>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/apk-converter/upload-zip', true);
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);
        xhr.setRequestHeader('Content-Type', 'application/zip');
        xhr.setRequestHeader('x-zip-filename', encodeURIComponent(file.name));

        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && ev.total > 0) {
            setZipUploadPct(Math.min(20, Math.max(5, Math.round((ev.loaded / ev.total) * 20))));
          }
        };

        xhr.onload = () => {
          const text = xhr.responseText || '';
          if (!text.trim()) {
            reject(new Error(`Server returned empty response (HTTP ${xhr.status}). Please try again.`));
            return;
          }
          try {
            const parsed = JSON.parse(text);
            if (xhr.status >= 200 && xhr.status < 300 && parsed?.success) {
              resolve(parsed);
            } else {
              reject(new Error(parsed?.error || `Upload failed (HTTP ${xhr.status}).`));
            }
          } catch {
            const snippet = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
            reject(new Error(snippet || `Upload failed (HTTP ${xhr.status}).`));
          }
        };
        xhr.onerror = () => reject(new Error('Network error while uploading ZIP file.'));
        xhr.send(file);
      });

      if (data.status === 'completed' && data.config) {
        setZipUploadPct(100);
        setZipStageLabel('Hosted live');
        setZipBuildLogs(Array.isArray(data.logs) ? data.logs : ['ZIP ready.']);
        setConfig(data.config);
        setHasSavedKeystore(Boolean(data.hasSavedKeystore));
        await syncPermissionsToFirestore(data.config);
        setSuccessMsg(
          `Project ZIP "${data.uploadInfo?.fileName}" hosted live (${data.uploadInfo?.fileCount} files). Ready to convert to APK!`
        );
        setUploadingZip(false);
        return;
      }

      const zipJobId = String(data.zipJobId || '');
      if (!zipJobId) {
        throw new Error('Server did not return a valid ZIP build job ID.');
      }

      setZipUploadPct(Math.max(22, Number(data.progress || 22)));
      setZipStageLabel('Compiling source ZIP into live bundle...');
      if (Array.isArray(data.logs)) setZipBuildLogs(data.logs);

      await new Promise<void>((resolveJob, rejectJob) => {
        let pollingZipNow = false;
        let transientErrors = 0;

        const pollZip = async () => {
          if (pollingZipNow) return;
          pollingZipNow = true;
          try {
            const freshToken = await getAuthToken();
            const stRes = await fetch(`/api/apk-converter/zip-status/${encodeURIComponent(zipJobId)}`, {
              headers: { Authorization: `Bearer ${freshToken}` },
            });
            const stData = await parseSafeJsonResponse(stRes, 'Failed to check ZIP compile status.');
            if (!stRes.ok || !stData?.success) {
              throw new Error(stData?.error || 'Failed to check ZIP compile status.');
            }

            transientErrors = 0;
            setZipUploadPct((prev) => Math.max(prev, Number(stData.progress || prev)));
            if (Array.isArray(stData.logs)) {
              setZipBuildLogs(stData.logs);
            }

            if (stData.status === 'completed' && stData.config) {
              if (zipPollTimerRef.current !== null) {
                window.clearInterval(zipPollTimerRef.current);
                zipPollTimerRef.current = null;
              }
              setZipUploadPct(100);
              setZipStageLabel('Compiled & hosted live');
              setConfig(stData.config);
              setHasSavedKeystore(Boolean(stData.hasSavedKeystore));
              await syncPermissionsToFirestore(stData.config);
              setSuccessMsg(
                `Project ZIP "${stData.uploadInfo?.fileName}" compiled & hosted live (${stData.uploadInfo?.fileCount} files). Ready to convert to APK!`
              );
              resolveJob();
            } else if (stData.status === 'failed') {
              if (zipPollTimerRef.current !== null) {
                window.clearInterval(zipPollTimerRef.current);
                zipPollTimerRef.current = null;
              }
              rejectJob(new Error(stData.error || 'Failed to compile uploaded source ZIP.'));
            }
          } catch (err: any) {
            const isTransient =
              err instanceof TransientHttpError ||
              /Failed to fetch|NetworkError|timeout/i.test(String(err?.message || ''));
            if (isTransient && transientErrors < 4) {
              transientErrors += 1;
              setZipStageLabel(`Reconnecting (${transientErrors}/4)...`);
              return;
            }
            if (zipPollTimerRef.current !== null) {
              window.clearInterval(zipPollTimerRef.current);
              zipPollTimerRef.current = null;
            }
            rejectJob(err);
          } finally {
            pollingZipNow = false;
          }
        };

        zipPollTimerRef.current = window.setInterval(() => {
          void pollZip();
        }, 650);
        window.setTimeout(() => {
          void pollZip();
        }, 300);
      });
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to process uploaded project ZIP.');
    } finally {
      setUploadingZip(false);
    }
  };

  const handleRemoveUploadedZip = async () => {
    setRemovingZip(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const token = await getAuthToken();
      const res = await fetch('/api/apk-converter/uploaded-zip', {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      const data = await parseSafeJsonResponse(res, 'Failed to remove uploaded ZIP.');
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to remove uploaded ZIP.');
      }
      setConfig(data.config);
      setSuccessMsg('Uploaded project ZIP cleared. Switched back to Live Website URL.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not remove uploaded ZIP.');
    } finally {
      setRemovingZip(false);
    }
  };

  const handleStartConvert = async () => {
    if (config.sourceType === 'uploaded_zip' && !config.uploadedZip) {
      setErrorMsg('Please upload a project .zip file first before converting to APK.');
      return;
    }

    clearTimers();
    setConverting(true);
    setProgress(10);
    setElapsedSec(0);
    setBuildStatusLabel('Verifying target & queueing fast build...');
    setLogs(['Checking target URL, manifest.json, and direct Android permissions...']);
    setErrorMsg(null);
    setSuccessMsg(null);

    const startedMs = Date.now();
    elapsedTimerRef.current = window.setInterval(() => {
      setElapsedSec(Math.round((Date.now() - startedMs) / 1000));
    }, 1000);

    try {
      const token = await getAuthToken();
      const res = await fetch('/api/apk-converter/convert', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(config),
      });
      const data = await parseSafeJsonResponse(res, 'Failed to start APK conversion.');
      if (!res.ok || !data?.success || !data?.buildId) {
        throw new Error(data?.error || 'Failed to start APK conversion.');
      }

      await syncPermissionsToFirestore(config);

      const buildId = String(data.buildId);
      setProgress(Math.max(18, Number(data.progress || 18)));
      setLogs(Array.isArray(data.logs) ? data.logs : ['Conversion job queued...']);
      setBuildStatusLabel('Queued on APK compiler...');

      let pollingApkNow = false;
      let transientErrors = 0;

      const pollOnce = async () => {
        if (pollingApkNow) return;
        pollingApkNow = true;
        try {
          const freshToken = await getAuthToken();
          const statusRes = await fetch(`/api/apk-converter/status/${encodeURIComponent(buildId)}`, {
            headers: {
              Authorization: `Bearer ${freshToken}`,
            },
          });
          const statusData = await parseSafeJsonResponse(statusRes, 'Failed to check conversion status.');
          if (!statusRes.ok || !statusData?.success) {
            throw new Error(statusData?.error || 'Failed to check conversion status.');
          }

          transientErrors = 0;
          setProgress((prev) => Math.max(prev, Number(statusData.progress || 0)));
          if (Array.isArray(statusData.logs)) {
            setLogs(statusData.logs);
          }

          if (statusData.status === 'completed' && statusData.result) {
            clearTimers();
            setProgress(100);
            setConverting(false);
            setBuildStatusLabel('APK ready');
            const updatedCfg: ApkConverterConfig = statusData.config
              ? statusData.config
              : {
                  ...config,
                  sha256Fingerprint: statusData.result.sha256Fingerprint || config.sha256Fingerprint,
                  lastBuild: statusData.result,
                };
            setConfig(updatedCfg);
            void syncPermissionsToFirestore(updatedCfg);
            setSuccessMsg(
              updatedCfg.autoPublishToUsers !== false
                ? 'Official APK built and pushed LIVE to user Login & Download Site!'
                : 'APK converted cleanly and ready for download.'
            );
            void loadConfig();
          } else if (statusData.status === 'failed') {
            clearTimers();
            setConverting(false);
            setBuildStatusLabel('Conversion failed');
            setErrorMsg(
              statusData.error ||
                'APK conversion failed. You can still export the crash-free Android Studio Project (.zip) below.'
            );
          } else if (statusData.status === 'processing') {
            setBuildStatusLabel('Downloading & verifying APK signature...');
          } else if (statusData.status === 'building') {
            setBuildStatusLabel('Compiling Android package & manifest...');
          } else {
            setBuildStatusLabel('Queued on APK compiler...');
          }
        } catch (pollErr: any) {
          const isTransient =
            pollErr instanceof TransientHttpError ||
            /Failed to fetch|NetworkError|timeout/i.test(String(pollErr?.message || ''));
          if (isTransient && transientErrors < 4) {
            transientErrors += 1;
            setBuildStatusLabel(`Reconnecting to compiler (${transientErrors}/4)...`);
            return;
          }
          clearTimers();
          setConverting(false);
          setBuildStatusLabel('Status check interrupted');
          setErrorMsg(pollErr?.message || 'Lost connection while checking APK build progress.');
        } finally {
          pollingApkNow = false;
        }
      };

      pollTimerRef.current = window.setInterval(() => {
        void pollOnce();
      }, 850);
      window.setTimeout(() => {
        void pollOnce();
      }, 400);
    } catch (err: any) {
      clearTimers();
      setConverting(false);
      setBuildStatusLabel('');
      setErrorMsg(err?.message || 'Could not start APK conversion.');
    }
  };

  const handleDownloadAndroidZip = async () => {
    setDownloadingZip(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const token = await getAuthToken();
      const res = await fetch('/api/apk-converter/android-project', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(config),
      });

      if (!res.ok) {
        const text = await res.text();
        let message = 'Failed to generate Android Studio project.';
        try {
          const parsed = JSON.parse(text);
          if (parsed?.error) message = parsed.error;
        } catch {
          if (text) message = text;
        }
        throw new Error(message);
      }

      await syncPermissionsToFirestore(config);

      const blob = await res.blob();
      const disposition = res.headers.get('Content-Disposition') || '';
      const match = disposition.match(/filename="([^"]+)"/i);
      const fallbackName = `${config.shortName.replace(/[^a-zA-Z0-9_-]/g, '') || 'SheruEsports'}-v${config.versionName}-android-studio.zip`;
      const downloadName = match?.[1] || fallbackName;

      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = downloadName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);

      setSuccessMsg(
        config.sourceType === 'uploaded_zip' && config.uploadedZip
          ? 'Android Studio project (.zip) downloaded with your uploaded project bundled inside assets/www/!'
          : 'Crash-free Android Studio Kotlin WebView project (.zip) downloaded.'
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not export Android Studio project.');
    } finally {
      setDownloadingZip(false);
    }
  };

  const copySha256 = (value: string) => {
    if (!value) return;
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedSha(true);
    window.setTimeout(() => setCopiedSha(false), 1800);
  };

  const handlePublishApk = async (isPublished: boolean) => {
    setPublishingApk(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const token = await getAuthToken();
      const res = await fetch('/api/apk-converter/publish', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          isPublished,
          externalApkUrl: config.externalApkUrl,
          releaseNotes: config.releaseNotes,
          appName: config.appName,
          packageId: config.packageId,
          versionName: config.versionName,
          versionCode: config.versionCode,
        }),
      });
      const data = await parseSafeJsonResponse(res, 'Failed to update Official APK live status.');
      if (!res.ok || !data?.success || !data?.config) {
        throw new Error(data?.error || 'Failed to update Official APK live status.');
      }
      setConfig(data.config);
      await syncPermissionsToFirestore(data.config);
      setSuccessMsg(
        isPublished
          ? `Official APK v${data.config.versionName} pushed LIVE to user Login, Profile & Download Site!`
          : 'Official APK download paused for users.'
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not publish Official APK release.');
    } finally {
      setPublishingApk(false);
    }
  };

  const handleReleaseApkUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (!file.name.toLowerCase().endsWith('.apk')) {
      setErrorMsg('Please select a valid Android .apk file.');
      return;
    }
    if (file.size > 85 * 1024 * 1024) {
      setErrorMsg('APK file size must be 85 MB or smaller.');
      return;
    }

    setUploadingReleaseApk(true);
    setReleaseApkUploadPct(5);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const token = await getAuthToken();
      const data = await new Promise<any>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/apk-converter/upload-apk', true);
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);
        xhr.setRequestHeader('Content-Type', 'application/vnd.android.package-archive');
        xhr.setRequestHeader('x-apk-filename', encodeURIComponent(file.name));

        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && ev.total > 0) {
            setReleaseApkUploadPct(Math.min(95, Math.max(8, Math.round((ev.loaded / ev.total) * 95))));
          }
        };

        xhr.onload = () => {
          const text = xhr.responseText || '';
          try {
            const parsed = JSON.parse(text);
            if (xhr.status >= 200 && xhr.status < 300 && parsed?.success) {
              resolve(parsed);
            } else {
              reject(new Error(parsed?.error || `APK upload failed (HTTP ${xhr.status}).`));
            }
          } catch {
            reject(new Error(`APK upload failed (HTTP ${xhr.status}).`));
          }
        };
        xhr.onerror = () => reject(new Error('Network error while uploading APK file.'));
        xhr.send(file);
      });

      setReleaseApkUploadPct(100);
      if (data.config) {
        setConfig(data.config);
        await syncPermissionsToFirestore(data.config);
      }
      setSuccessMsg(`Official APK "${file.name}" uploaded & pushed LIVE to Login and Download Site!`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to upload APK release.');
    } finally {
      setUploadingReleaseApk(false);
    }
  };

  const copyDownloadSiteLink = () => {
    const url = `${detectLiveHttpsOrigin()}/download`;
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopiedDownloadSite(true);
    window.setTimeout(() => setCopiedDownloadSite(false), 1800);
  };

  if (loading) {
    return (
      <div className="p-8 bg-neutral-900 border border-neutral-800 rounded-3xl flex flex-col items-center justify-center gap-3">
        <Loader2 size={24} className="animate-spin text-purple-400" />
        <p className="text-xs font-semibold text-neutral-400">Loading APK converter settings...</p>
      </div>
    );
  }

  const lastBuild = config.lastBuild;
  const apkDownloadHref = lastBuild
    ? lastBuild.apkDownloadUrl || `/api/apk-converter/download/${encodeURIComponent(lastBuild.apkFileName)}`
    : null;
  const aabDownloadHref =
    lastBuild && lastBuild.aabFileName
      ? lastBuild.aabDownloadUrl || `/api/apk-converter/download/${encodeURIComponent(lastBuild.aabFileName)}`
      : null;

  const permissionRows: Array<{
    key: keyof Pick<
      ApkConverterConfig,
      | 'enableNotifications'
      | 'enableSound'
      | 'enableMicrophone'
      | 'enableCamera'
      | 'enableStorage'
      | 'enableLocation'
      | 'promptPermissionsOnLaunch'
    >;
    title: string;
    detail: string;
    icon: React.ReactNode;
  }> = [
    {
      key: 'enableNotifications',
      title: 'Push Notifications',
      detail: 'Android POST_NOTIFICATIONS + custom room ID alerts',
      icon: <Bell size={16} className="text-purple-400" />,
    },
    {
      key: 'enableSound',
      title: 'Sound & Match Alerts',
      detail: 'Tournament countdown chimes & lobby chime audio',
      icon: <Volume2 size={16} className="text-amber-400" />,
    },
    {
      key: 'enableMicrophone',
      title: 'Microphone Access',
      detail: 'Android RECORD_AUDIO + team voice support',
      icon: <Mic size={16} className="text-sky-400" />,
    },
    {
      key: 'enableCamera',
      title: 'Camera Capture',
      detail: 'Android CAMERA for KYC & result screenshots',
      icon: <Camera size={16} className="text-pink-400" />,
    },
    {
      key: 'enableStorage',
      title: 'Media & File Upload',
      detail: 'Android READ_MEDIA_IMAGES for payment slips & avatars',
      icon: <FolderOpen size={16} className="text-emerald-400" />,
    },
    {
      key: 'enableLocation',
      title: 'Approximate Location',
      detail: 'Android ACCESS_COARSE_LOCATION for regional servers',
      icon: <MapPin size={16} className="text-orange-400" />,
    },
    {
      key: 'promptPermissionsOnLaunch',
      title: 'Direct Prompt on Launch',
      detail: 'Ask enabled device permissions right when the app opens',
      icon: <ShieldCheck size={16} className="text-violet-400" />,
    },
  ];

  return (
    <div className="space-y-5">
      <div className="p-5 bg-neutral-900 border border-neutral-800 rounded-3xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-white tracking-tight flex items-center gap-2">
              <Smartphone size={18} className="text-purple-400 shrink-0" />
              Website & ZIP to APK Converter
            </h3>
            <p className="text-xs text-neutral-400 mt-1">
              Build from a live HTTPS URL or upload a project ZIP directly with crash-free Android permissions.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadConfig()}
            disabled={loading || converting || uploadingZip}
            className="min-h-[44px] px-3.5 rounded-xl bg-neutral-950 border border-neutral-800 text-neutral-300 hover:text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <RefreshCw size={14} />
            Reload
          </button>
        </div>

        {errorMsg && (
          <div className="p-3.5 rounded-2xl bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex items-center justify-between gap-2.5">
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertCircle size={16} className="text-red-400 shrink-0 mt-0.5" />
              <span className="break-words">{errorMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => void loadConfig()}
              disabled={loading || converting || uploadingZip}
              className="px-2.5 py-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-[11px] font-bold text-red-200 shrink-0"
            >
              Retry
            </button>
          </div>
        )}

        {successMsg && (
          <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 flex items-start gap-2.5">
            <CheckCircle2 size={16} className="text-emerald-400 shrink-0 mt-0.5" />
            <span>{successMsg}</span>
          </div>
        )}

        {/* Source Switcher: Live URL vs Project ZIP Upload */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() =>
              setConfig((prev) => ({
                ...prev,
                sourceType: 'url',
                appUrl:
                  prev.uploadedZip && prev.appUrl.includes(prev.uploadedZip.previewPath.replace(/\/+$/, ''))
                    ? detectLiveHttpsOrigin()
                    : prev.appUrl,
              }))
            }
            className={`min-h-[48px] px-3.5 py-2.5 rounded-2xl border text-left transition-all ${
              config.sourceType === 'url'
                ? 'bg-purple-600/15 border-purple-500 text-white'
                : 'bg-black border-neutral-800 text-neutral-400 hover:border-neutral-700'
            }`}
          >
            <div className="flex items-center gap-2 text-xs font-bold">
              <Globe size={14} className="text-purple-400 shrink-0" />
              Live Website URL
            </div>
            <p className="text-[11px] text-neutral-400 mt-0.5 truncate">Convert active HTTPS site</p>
          </button>

          <button
            type="button"
            onClick={() =>
              setConfig((prev) => ({
                ...prev,
                sourceType: 'uploaded_zip',
                appUrl: prev.uploadedZip ? prev.uploadedZip.liveUrl.replace(/\/+$/, '') : prev.appUrl,
              }))
            }
            className={`min-h-[48px] px-3.5 py-2.5 rounded-2xl border text-left transition-all ${
              config.sourceType === 'uploaded_zip'
                ? 'bg-emerald-600/15 border-emerald-500 text-white'
                : 'bg-black border-neutral-800 text-neutral-400 hover:border-neutral-700'
            }`}
          >
            <div className="flex items-center gap-2 text-xs font-bold">
              <FileArchive size={14} className="text-emerald-400 shrink-0" />
              Upload Project ZIP
            </div>
            <p className="text-[11px] text-neutral-400 mt-0.5 truncate">Host ZIP & build APK live</p>
          </button>
        </div>

        {/* Project ZIP Uploader Section */}
        {config.sourceType === 'uploaded_zip' && (
          <div className="p-4 rounded-2xl bg-black border border-neutral-800 space-y-3">
            <input
              ref={zipInputRef}
              type="file"
              accept=".zip,application/zip,application/x-zip-compressed"
              className="hidden"
              onChange={(e) => void handleProjectZipUpload(e)}
            />

            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-bold text-white">Direct Project ZIP Upload (.zip)</p>
                <p className="text-[11px] text-neutral-400 mt-0.5">
                  Upload any web project ZIP (raw React/Vite source OR built dist/html) up to 85 MB. Automatically compiled, hosted live & APK-ready.
                </p>
              </div>
              <button
                type="button"
                onClick={() => zipInputRef.current?.click()}
                disabled={uploadingZip || converting}
                className="min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-xs font-bold text-white flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                {uploadingZip ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                {uploadingZip ? 'Building...' : config.uploadedZip ? 'Replace ZIP' : 'Choose ZIP'}
              </button>
            </div>

            {uploadingZip && (
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between text-[11px] text-neutral-300 gap-2">
                  <span className="truncate">{zipStageLabel || 'Uploading & building project ZIP...'}</span>
                  <span className="font-bold text-emerald-400 tabular-nums shrink-0">{zipUploadPct}%</span>
                </div>
                <div className="w-full h-2 rounded-full bg-neutral-800 overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 transition-all duration-200"
                    style={{ width: `${zipUploadPct}%` }}
                  />
                </div>
                {zipBuildLogs.length > 0 && (
                  <div className="max-h-24 overflow-y-auto space-y-1">
                    {zipBuildLogs.map((line, idx) => (
                      <p key={`${idx}_${line.slice(0, 12)}`} className="text-[11px] text-neutral-400 leading-relaxed">
                        {line}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            )}

            {config.uploadedZip && (
              <div className="p-3.5 rounded-xl bg-neutral-900 border border-neutral-800 space-y-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-white truncate">{config.uploadedZip.fileName}</p>
                    <p className="text-[11px] text-neutral-400 mt-0.5 tabular-nums">
                      {config.uploadedZip.fileCount} files · {formatMb(config.uploadedZip.totalBytes)} · Live at{' '}
                      {config.uploadedZip.previewPath}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRemoveUploadedZip()}
                    disabled={removingZip || converting}
                    title="Remove uploaded ZIP"
                    className="min-h-[38px] px-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-red-300 hover:bg-red-500/20 text-xs font-semibold flex items-center gap-1 shrink-0"
                  >
                    {removingZip ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
                    Clear
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <a
                    href={config.uploadedZip.previewPath}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400 hover:text-emerald-300"
                  >
                    <ExternalLink size={13} />
                    Open Live ZIP Preview
                  </a>
                  <span className="text-[11px] text-neutral-400">Ready for APK Build</span>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="space-y-3 pt-1">
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="text-xs font-semibold text-neutral-300 flex items-center gap-1.5">
                <Globe size={13} className="text-purple-400" />
                {config.sourceType === 'uploaded_zip' ? 'Hosted ZIP Live URL (HTTPS)' : 'Live Website URL (HTTPS)'}
              </label>
              <button
                type="button"
                onClick={() =>
                  setConfig((prev) => ({
                    ...prev,
                    appUrl:
                      prev.sourceType === 'uploaded_zip' && prev.uploadedZip
                        ? `${detectLiveHttpsOrigin()}${prev.uploadedZip.previewPath.replace(/\/+$/, '')}`
                        : detectLiveHttpsOrigin(),
                  }))
                }
                className="text-xs font-semibold text-purple-400 hover:text-purple-300 whitespace-nowrap"
              >
                Use Current Origin
              </button>
            </div>
            <input
              type="url"
              value={config.appUrl}
              onChange={(e) => setConfig((prev) => ({ ...prev, appUrl: e.target.value }))}
              placeholder={SHARED_LIVE_FALLBACK_URL}
              className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-black border border-neutral-800 text-xs text-white focus:outline-none focus:border-purple-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-neutral-300 mb-1.5">App Name</label>
              <input
                type="text"
                value={config.appName}
                onChange={(e) => setConfig((prev) => ({ ...prev, appName: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-black border border-neutral-800 text-xs text-white focus:outline-none focus:border-purple-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-neutral-300 mb-1.5">Short Name</label>
              <input
                type="text"
                value={config.shortName}
                onChange={(e) => setConfig((prev) => ({ ...prev, shortName: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-black border border-neutral-800 text-xs text-white focus:outline-none focus:border-purple-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-3 sm:col-span-1">
              <label className="block text-xs font-semibold text-neutral-300 mb-1.5">Package ID</label>
              <input
                type="text"
                value={config.packageId}
                onChange={(e) => setConfig((prev) => ({ ...prev, packageId: e.target.value }))}
                placeholder="com.sheruesports.app"
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-black border border-neutral-800 text-xs text-white focus:outline-none focus:border-purple-500"
              />
            </div>
            <div className="col-span-1">
              <label className="block text-xs font-semibold text-neutral-300 mb-1.5">Version</label>
              <input
                type="text"
                value={config.versionName}
                onChange={(e) => setConfig((prev) => ({ ...prev, versionName: e.target.value }))}
                placeholder="1.0.0"
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-black border border-neutral-800 text-xs text-white tabular-nums focus:outline-none focus:border-purple-500"
              />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className="block text-xs font-semibold text-neutral-300 mb-1.5">Build Code</label>
              <input
                type="number"
                min={1}
                value={config.versionCode}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    versionCode: Math.max(1, parseInt(e.target.value || '1', 10) || 1),
                  }))
                }
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-black border border-neutral-800 text-xs text-white tabular-nums focus:outline-none focus:border-purple-500"
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-black border border-neutral-800">
            <div className="flex items-center gap-3 min-w-0">
              <SafeImage
                src={config.iconUrl}
                fallbackSrc="/app-icon-512.png"
                alt="APK Icon"
                className="w-12 h-12 rounded-2xl object-cover border border-neutral-700 shrink-0"
              />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-white truncate">Launcher App Icon</p>
                <p className="text-[11px] text-neutral-400 truncate">512x512 square PNG recommended</p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => void handleIconUpload(e)}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploadingIcon}
                className="min-h-[44px] px-3 rounded-xl bg-neutral-900 border border-neutral-700 text-xs font-semibold text-white hover:border-purple-500 flex items-center gap-1.5 whitespace-nowrap"
              >
                {uploadingIcon ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                Upload
              </button>
              <button
                type="button"
                onClick={() =>
                  setConfig((prev) => ({
                    ...prev,
                    iconUrl: '/app-icon-512.png',
                    maskableIconUrl: '/app-icon-maskable.png',
                  }))
                }
                title="Reset default icon"
                className="min-h-[44px] px-3 rounded-xl bg-neutral-900 border border-neutral-800 text-xs font-semibold text-neutral-400 hover:text-white flex items-center gap-1 whitespace-nowrap"
              >
                <RotateCcw size={13} />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-neutral-300 mb-1.5">Theme Color</label>
              <div className="flex items-center gap-2 min-h-[44px] px-3 rounded-xl bg-black border border-neutral-800">
                <input
                  type="color"
                  value={config.themeColor}
                  onChange={(e) => setConfig((prev) => ({ ...prev, themeColor: e.target.value }))}
                  className="w-7 h-7 rounded bg-transparent border-0 cursor-pointer"
                />
                <input
                  type="text"
                  value={config.themeColor}
                  onChange={(e) => setConfig((prev) => ({ ...prev, themeColor: e.target.value }))}
                  className="w-full bg-transparent text-xs text-white focus:outline-none uppercase"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-neutral-300 mb-1.5">Splash Color</label>
              <div className="flex items-center gap-2 min-h-[44px] px-3 rounded-xl bg-black border border-neutral-800">
                <input
                  type="color"
                  value={config.backgroundColor}
                  onChange={(e) => setConfig((prev) => ({ ...prev, backgroundColor: e.target.value }))}
                  className="w-7 h-7 rounded bg-transparent border-0 cursor-pointer"
                />
                <input
                  type="text"
                  value={config.backgroundColor}
                  onChange={(e) => setConfig((prev) => ({ ...prev, backgroundColor: e.target.value }))}
                  className="w-full bg-transparent text-xs text-white focus:outline-none uppercase"
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Engine & Signing Configuration */}
      <div className="p-5 bg-neutral-900 border border-neutral-800 rounded-3xl space-y-4">
        <div>
          <h4 className="text-sm font-bold text-white flex items-center gap-2">
            <Layers size={16} className="text-purple-400" />
            App Packaging Mode &amp; Signing
          </h4>
          <p className="text-xs text-neutral-400 mt-1 leading-relaxed">
            Honest note: Instant cloud builds run on Chrome TWA, so Android Chrome always displays the <span className="text-amber-300 font-semibold">&ldquo;Running in Chrome&rdquo;</span> notification on launch. For a <span className="text-emerald-400 font-semibold">true No-Chrome app</span> (no Chrome popup, no Chrome icon, no website data notice), export the <span className="text-white font-semibold">No-Chrome Native Android (.zip)</span> below — it includes a free 1-click GitHub Actions APK builder — then upload the resulting <span className="text-white font-semibold">.apk</span> under Push Official APK Live.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setConfig((prev) => ({ ...prev, engine: 'webview' }))}
            className={`p-3.5 rounded-2xl border text-left transition-all ${
              config.engine === 'webview'
                ? 'bg-emerald-600/15 border-emerald-500 text-white'
                : 'bg-black border-neutral-800 text-neutral-400 hover:border-neutral-700'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold">No-Chrome Native WebView (Recommended)</span>
              {config.engine === 'webview' && <Check size={14} className="text-emerald-400" />}
            </div>
            <p className="text-[11px] text-neutral-400 mt-1">
              ZERO &ldquo;Running in Chrome&rdquo; banner or Chrome status icon. Exported in the Android Project ZIP with 1-click GitHub Cloud APK build.
            </p>
          </button>

          <button
            type="button"
            onClick={() => setConfig((prev) => ({ ...prev, engine: 'twa_customtabs' }))}
            className={`p-3.5 rounded-2xl border text-left transition-all ${
              config.engine === 'twa_customtabs'
                ? 'bg-purple-600/15 border-purple-500 text-white'
                : 'bg-black border-neutral-800 text-neutral-400 hover:border-neutral-700'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold">Instant Cloud Chrome TWA</span>
              {config.engine === 'twa_customtabs' && <Check size={14} className="text-purple-400" />}
            </div>
            <p className="text-[11px] text-neutral-400 mt-1">
              Quick online APK build &amp; Google Login support, but Android Chrome shows the &ldquo;Running in Chrome&rdquo; banner.
            </p>
          </button>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-semibold text-neutral-300 mb-1.5">Display</label>
            <select
              value={config.display}
              onChange={(e) =>
                setConfig((prev) => ({ ...prev, display: e.target.value as ApkDisplayMode }))
              }
              className="w-full min-h-[44px] px-3 rounded-xl bg-black border border-neutral-800 text-xs text-white focus:outline-none focus:border-purple-500"
            >
              <option value="standalone">Standalone</option>
              <option value="fullscreen">Fullscreen</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-neutral-300 mb-1.5">Orientation</label>
            <select
              value={config.orientation}
              onChange={(e) =>
                setConfig((prev) => ({ ...prev, orientation: e.target.value as ApkOrientationMode }))
              }
              className="w-full min-h-[44px] px-3 rounded-xl bg-black border border-neutral-800 text-xs text-white focus:outline-none focus:border-purple-500"
            >
              <option value="portrait">Portrait</option>
              <option value="default">Auto</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-neutral-300 mb-1.5">Signing</label>
            <select
              value={config.signingMode}
              onChange={(e) =>
                setConfig((prev) => ({ ...prev, signingMode: e.target.value as SigningMode }))
              }
              className="w-full min-h-[44px] px-3 rounded-xl bg-black border border-neutral-800 text-xs text-white focus:outline-none focus:border-purple-500"
            >
              <option value="auto">Auto Sign</option>
              {hasSavedKeystore && <option value="reuse">Reuse Key</option>}
              <option value="unsigned">Unsigned</option>
            </select>
          </div>
        </div>

        <div>
          <label className="text-xs font-semibold text-neutral-300 mb-1.5 flex items-center gap-1.5">
            <Key size={13} className="text-amber-400" />
            AssetLinks SHA-256 Fingerprint (Optional)
          </label>
          <input
            type="text"
            value={config.sha256Fingerprint}
            onChange={(e) => setConfig((prev) => ({ ...prev, sha256Fingerprint: e.target.value }))}
            placeholder="AA:BB:CC:... (auto-filled after signed build)"
            className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-black border border-neutral-800 text-xs text-white focus:outline-none focus:border-purple-500"
          />
        </div>
      </div>

      {/* Direct App Permissions */}
      <div className="p-5 bg-neutral-900 border border-neutral-800 rounded-3xl space-y-4">
        <div>
          <h4 className="text-sm font-bold text-white flex items-center gap-2">
            <ShieldCheck size={16} className="text-emerald-400" />
            Direct App Permissions
          </h4>
          <p className="text-xs text-neutral-400 mt-1">
            Synced directly to both the converted APK AndroidManifest and in-app runtime permission prompts.
          </p>
        </div>

        <div className="divide-y divide-neutral-800 rounded-2xl bg-black border border-neutral-800 overflow-hidden">
          {permissionRows.map((item) => {
            const enabled = Boolean(config[item.key]);
            return (
              <button
                key={item.key}
                type="button"
                onClick={() =>
                  setConfig((prev) => ({
                    ...prev,
                    [item.key]: !prev[item.key],
                  }))
                }
                className="w-full min-h-[56px] px-3.5 py-3 flex items-center justify-between gap-3 text-left hover:bg-neutral-900/60 transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="shrink-0">{item.icon}</span>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white">{item.title}</p>
                    <p className="text-[11px] text-neutral-400 truncate">{item.detail}</p>
                  </div>
                </div>
                <span
                  className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
                    enabled ? 'bg-emerald-500 justify-end' : 'bg-neutral-700 justify-start'
                  }`}
                >
                  <span className="w-5 h-5 rounded-full bg-white shadow" />
                </span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => void handleSaveConfig(false)}
          disabled={saving || converting || uploadingZip}
          className="w-full min-h-[46px] px-4 rounded-2xl bg-neutral-950 border border-neutral-700 hover:border-purple-500 text-xs font-bold text-white flex items-center justify-center gap-2 transition-colors"
        >
          {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} className="text-purple-400" />}
          Save Settings & Direct Permissions
        </button>
      </div>

      {/* Convert & Download Actions */}
      <div className="p-5 bg-neutral-900 border border-neutral-800 rounded-3xl space-y-4">
        <div>
          <h4 className="text-sm font-bold text-white flex items-center gap-2">
            <Sparkles size={16} className="text-purple-400" />
            Convert & Export APK
          </h4>
          <p className="text-xs text-neutral-400 mt-1">
            {config.sourceType === 'uploaded_zip'
              ? 'Compile your uploaded project ZIP into a quick Cloud Chrome TWA APK, or export the true No-Chrome Native Android ZIP (with 1-click GitHub APK build).'
              : 'Quick Cloud build uses Chrome TWA (shows "Running in Chrome"). For zero Chrome popup/web feel, export the No-Chrome Native Android ZIP (free 2-min GitHub Actions build) and upload the signed .apk below.'}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => void handleDownloadAndroidZip()}
            disabled={downloadingZip || converting || uploadingZip}
            className="min-h-[48px] px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-xs font-bold text-white flex items-center justify-center gap-2 transition-colors shadow-lg shadow-emerald-600/20"
          >
            {downloadingZip ? (
              <Loader2 size={16} className="animate-spin text-white" />
            ) : (
              <FileArchive size={16} className="text-white" />
            )}
            {downloadingZip ? 'Packaging ZIP...' : 'No-Chrome Native Project (.zip)'}
          </button>

          <button
            type="button"
            onClick={() => void handleStartConvert()}
            disabled={converting || downloadingZip || uploadingZip}
            className="min-h-[48px] px-4 rounded-2xl bg-neutral-950 border border-neutral-700 hover:border-purple-500 disabled:opacity-60 text-xs font-bold text-white flex items-center justify-center gap-2 transition-colors"
          >
            {converting ? <Loader2 size={16} className="animate-spin text-purple-400" /> : <Smartphone size={16} className="text-purple-400" />}
            {converting
              ? 'Converting APK...'
              : config.sourceType === 'uploaded_zip'
                ? 'Quick Cloud APK (Chrome TWA)'
                : 'Quick Cloud APK (Chrome TWA)'}
          </button>
        </div>

        {(converting || logs.length > 0) && (
          <div className="p-3.5 rounded-2xl bg-black border border-neutral-800 space-y-2.5">
            <div className="flex items-center justify-between text-xs gap-2">
              <span className="font-semibold text-neutral-300 truncate">
                {buildStatusLabel || 'Conversion Progress'}
              </span>
              <span className="font-bold text-purple-400 tabular-nums shrink-0">
                {converting ? `${elapsedSec}s · ` : ''}
                {progress}%
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-neutral-800 overflow-hidden">
              <div
                className="h-full bg-purple-500 transition-all duration-300"
                style={{ width: `${Math.min(100, Math.max(0, progress))}%` }}
              />
            </div>
            {logs.length > 0 && (
              <div className="max-h-28 overflow-y-auto space-y-1 pt-1">
                {logs.map((line, idx) => (
                  <p key={`${idx}_${line.slice(0, 16)}`} className="text-[11px] text-neutral-400 leading-relaxed">
                    {line}
                  </p>
                ))}
              </div>
            )}
          </div>
        )}

        {lastBuild && apkDownloadHref && (
          <div className="p-4 rounded-2xl bg-black border border-neutral-800 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-white">Latest Converted APK Ready</p>
                <p className="text-[11px] text-neutral-400 mt-0.5 tabular-nums">
                  {lastBuild.packageId} · v{lastBuild.appVersion} (Build {lastBuild.versionCode}) ·{' '}
                  {formatMb(lastBuild.apkSizeBytes)}
                </p>
              </div>
              <span className="text-[11px] font-semibold text-emerald-400 whitespace-nowrap">
                {lastBuild.engine === 'twa_customtabs' ? 'Chrome TWA' : 'Native WebView'}
              </span>
            </div>

            {lastBuild.sha256Fingerprint && (
              <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-neutral-900 border border-neutral-800">
                <p className="text-[11px] text-neutral-300 truncate font-mono">
                  SHA-256: {lastBuild.sha256Fingerprint}
                </p>
                <button
                  type="button"
                  onClick={() => copySha256(lastBuild.sha256Fingerprint || '')}
                  className="px-2.5 py-1.5 rounded-lg bg-neutral-800 text-[11px] font-semibold text-white flex items-center gap-1 shrink-0"
                >
                  {copiedSha ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                  {copiedSha ? 'Copied' : 'Copy'}
                </button>
              </div>
            )}

            <div className="flex flex-wrap gap-2.5">
              <a
                href={apkDownloadHref}
                download={lastBuild.apkFileName}
                className="flex-1 min-w-[160px] min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white flex items-center justify-center gap-2 transition-colors"
              >
                <Download size={15} />
                Download APK
              </a>
              {aabDownloadHref && lastBuild.aabFileName && (
                <a
                  href={aabDownloadHref}
                  download={lastBuild.aabFileName}
                  className="min-h-[44px] px-4 rounded-xl bg-neutral-900 border border-neutral-700 hover:border-neutral-500 text-xs font-semibold text-neutral-200 flex items-center justify-center gap-2 transition-colors"
                >
                  <Download size={14} />
                  Download AAB
                </a>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Push Official APK Live to Users & Download Website */}
      <div className="p-5 bg-neutral-900 border border-neutral-800 rounded-3xl space-y-4">
        <input
          ref={releaseApkInputRef}
          type="file"
          accept=".apk,application/vnd.android.package-archive"
          className="hidden"
          onChange={(e) => void handleReleaseApkUpload(e)}
        />

        <div className="flex items-start justify-between gap-3">
          <div>
            <h4 className="text-sm font-bold text-white flex items-center gap-2">
              <Send size={16} className="text-amber-400" />
              Push Official APK Live to Users
            </h4>
            <p className="text-xs text-neutral-400 mt-1">
              Updates the Official APK Download button on Login/Signup, user Profiles, and the public Download Website ({detectLiveHttpsOrigin()}/download).
            </p>
          </div>
          <span
            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap shrink-0 ${
              config.publishedRelease?.isPublished
                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                : 'bg-neutral-800 text-neutral-400 border border-neutral-700'
            }`}
          >
            {config.publishedRelease?.isPublished ? 'Live to Users' : 'Not Pushed'}
          </span>
        </div>

        {/* Shareable Official Download Site URL */}
        <div className="p-3.5 rounded-2xl bg-black border border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold text-amber-400">Public Official APK Download Portal</p>
            <p className="text-xs text-neutral-200 truncate font-mono mt-0.5">
              {detectLiveHttpsOrigin()}/download
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={copyDownloadSiteLink}
              className="min-h-[40px] px-3 rounded-xl bg-neutral-900 border border-neutral-700 text-xs font-semibold text-white hover:border-amber-500 flex items-center gap-1.5 whitespace-nowrap"
            >
              {copiedDownloadSite ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
              {copiedDownloadSite ? 'Copied' : 'Copy Site URL'}
            </button>
            <a
              href="/download"
              target="_blank"
              rel="noreferrer"
              className="min-h-[40px] px-3 rounded-xl bg-amber-500 text-black text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
            >
              <ExternalLink size={13} />
              Preview
            </a>
          </div>
        </div>

        {config.publishedRelease?.isPublished && (
          <div className="p-3.5 rounded-2xl bg-emerald-500/5 border border-emerald-500/25 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-bold text-emerald-300 truncate">
                Live Build: {config.publishedRelease.apkFileName}
              </p>
              <p className="text-[11px] text-neutral-400 tabular-nums mt-0.5">
                v{config.publishedRelease.versionName} (Code {config.publishedRelease.versionCode})
                {config.publishedRelease.apkSizeBytes > 0
                  ? ` · ${formatMb(config.publishedRelease.apkSizeBytes)}`
                  : ''}
              </p>
            </div>
            <a
              href="/api/public/download-apk"
              className="min-h-[38px] px-3 rounded-xl bg-emerald-600/20 border border-emerald-500/30 text-emerald-300 text-xs font-bold flex items-center gap-1.5 shrink-0 whitespace-nowrap"
            >
              <Download size={13} />
              Test APK
            </a>
          </div>
        )}

        {/* Auto-Publish Toggle */}
        <button
          type="button"
          onClick={() =>
            setConfig((prev) => ({
              ...prev,
              autoPublishToUsers: !prev.autoPublishToUsers,
            }))
          }
          className="w-full min-h-[52px] px-3.5 py-2.5 rounded-2xl bg-black border border-neutral-800 flex items-center justify-between gap-3 text-left"
        >
          <div className="min-w-0">
            <p className="text-xs font-semibold text-white">Auto-Push APK Live After Build</p>
            <p className="text-[11px] text-neutral-400 truncate">
              Immediately updates Login, Profile & Download Website when APK build finishes
            </p>
          </div>
          <span
            className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
              config.autoPublishToUsers !== false ? 'bg-emerald-500 justify-end' : 'bg-neutral-700 justify-start'
            }`}
          >
            <span className="w-5 h-5 rounded-full bg-white shadow" />
          </span>
        </button>

        {/* Direct .APK Upload */}
        <div className="p-3.5 rounded-2xl bg-black border border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-white">Upload Custom Signed APK (.apk)</p>
            <p className="text-[11px] text-neutral-400 mt-0.5">
              Upload any Play-signed .apk file (up to 85 MB) to serve directly to all users.
            </p>
          </div>
          <button
            type="button"
            onClick={() => releaseApkInputRef.current?.click()}
            disabled={uploadingReleaseApk || converting}
            className="min-h-[44px] px-4 rounded-xl bg-neutral-900 border border-neutral-700 hover:border-amber-500 text-xs font-bold text-white flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
          >
            {uploadingReleaseApk ? <Loader2 size={14} className="animate-spin text-amber-400" /> : <Upload size={14} className="text-amber-400" />}
            {uploadingReleaseApk ? `Uploading ${releaseApkUploadPct}%` : 'Upload .APK'}
          </button>
        </div>

        {/* External Permanent Mirror URL + Release Notes */}
        <div className="space-y-3">
          <div>
            <label className="block text-xs font-semibold text-neutral-300 mb-1.5">
              External Direct APK URL (Optional Permanent Mirror)
            </label>
            <input
              type="url"
              value={config.externalApkUrl || ''}
              onChange={(e) => setConfig((prev) => ({ ...prev, externalApkUrl: e.target.value }))}
              placeholder="https://example.com/SheruEsports-Official.apk"
              className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-black border border-neutral-800 text-xs text-white focus:outline-none focus:border-amber-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-neutral-300 mb-1.5">
              Release Notes (Shown on Download Website)
            </label>
            <textarea
              rows={2}
              value={config.releaseNotes || ''}
              onChange={(e) => setConfig((prev) => ({ ...prev, releaseNotes: e.target.value }))}
              placeholder="Full-screen native Android shell, instant custom room notifications, and faster wallet sync."
              className="w-full px-3.5 py-2.5 rounded-xl bg-black border border-neutral-800 text-xs text-white focus:outline-none focus:border-amber-500"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-2.5 pt-1">
          <button
            type="button"
            onClick={() => void handlePublishApk(true)}
            disabled={publishingApk || converting || uploadingReleaseApk}
            className="flex-1 min-w-[200px] min-h-[48px] px-4 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-500 hover:brightness-110 disabled:opacity-60 text-black text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 transition-all"
          >
            {publishingApk ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
            {publishingApk ? 'Pushing Live...' : 'Push / Update APK Live Now'}
          </button>

          {config.publishedRelease?.isPublished && (
            <button
              type="button"
              onClick={() => void handlePublishApk(false)}
              disabled={publishingApk || converting}
              className="min-h-[48px] px-4 rounded-2xl bg-neutral-950 border border-neutral-700 hover:border-red-500 text-xs font-bold text-neutral-300 hover:text-red-300 flex items-center justify-center gap-2 transition-colors"
            >
              Pause Download
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
