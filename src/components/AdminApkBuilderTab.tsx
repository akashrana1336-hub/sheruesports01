import React, { useEffect, useRef, useState } from 'react';
import {
  Smartphone,
  Download,
  Save,
  Bell,
  Upload,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Github,
  ExternalLink,
  Plus,
  RotateCcw,
  FileArchive,
  Copy,
  Rocket,
  Lock,
  Cpu,
} from 'lucide-react';
import { addDoc, collection, doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { useBranding } from '../context/BrandingContext';
import SafeImage from './SafeImage';
import {
  ApkBuilderConfig,
  buildCompactPermissions,
  createZipBlob,
  DEFAULT_APK_SIGNING_SHA256,
  generateAndroidProjectFiles,
  GitHubApkBuildTriggerResult,
  isValidPackageName,
  normalizeWebViewEngine,
  pushAndTriggerGitHubApkBuild,
  sanitizeAppSlug,
  WEBVIEW_ENGINE_OPTIONS,
} from '../utils/apkProjectGenerator';
import {
  downloadApkFromFirestoreChunks,
  fetchHostedApkReleaseMeta,
  HostedApkReleaseMeta,
  uploadApkToFirestoreChunks,
} from '../utils/apkChunkStorage';
import { uploadOriginalImage } from '../utils/imageCompressor';
import {
  isRunningInsideApk,
  requestMobileNotificationPermission,
  triggerApkInstall,
  triggerMobileStatusBarNotification,
} from '../utils/mobileNotificationHelper';

const GH_REPO_STORAGE_KEY = 'sheru_admin_apk_gh_repo';
const GH_TOKEN_STORAGE_KEY = 'sheru_admin_apk_gh_token';
const OWNER_ADMIN_UID = 'GPKoi6Urg4gAHDsqyH4ohwrtgCn1';
const OWNER_ADMIN_EMAIL = 'akashrana1736@gmail.com';

const safeGetStorage = (key: string): string => {
  try {
    return localStorage.getItem(key) || '';
  } catch {
    return '';
  }
};

const safeSetStorage = (key: string, val: string) => {
  try {
    localStorage.setItem(key, val);
  } catch {
    // ignore storage errors
  }
};

export default function AdminApkBuilderTab() {
  const {
    appName: brandAppName,
    logoUrl: brandLogoUrl,
    apkRelease,
    updateLocalApkRelease,
  } = useBranding();

  const [isAdminVerified, setIsAdminVerified] = useState<boolean | null>(null);
  const [config, setConfig] = useState<ApkBuilderConfig>(() => {
    const origin =
      typeof window !== 'undefined' && window.location.origin
        ? window.location.origin
        : 'https://sheru-e-sports.vercel.app';
    const defaultUrl = origin.includes('.run.app')
      ? 'https://sheru-e-sports.vercel.app'
      : origin;
    return {
      appName: brandAppName || 'Sheru Esports',
      appUrl: defaultUrl,
      packageName: 'com.sheruesports.app',
      versionName: '1.0.0',
      versionCode: 1,
      webViewEngine: 'chromium_hardware',
      enableNotifications: true,
      iconUrl: brandLogoUrl || '',
      themeColor: '#07080d',
      accentColor: '#f59e0b',
      hostedApkUrl: '',
      releaseNotes: '',
    };
  });

  const [loadingConfig, setLoadingConfig] = useState(true);
  const [saving, setSaving] = useState(false);
  const [buildingZip, setBuildingZip] = useState(false);
  const [publishingApk, setPublishingApk] = useState(false);
  const [publishProgress, setPublishProgress] = useState('');
  const [pushUpdateEnabled, setPushUpdateEnabled] = useState(false);
  const [apkFileNameMeta, setApkFileNameMeta] = useState('');
  const [apkSizeBytesMeta, setApkSizeBytesMeta] = useState(0);
  const [chunkMeta, setChunkMeta] = useState<HostedApkReleaseMeta | null>(null);
  const [downloadingApk, setDownloadingApk] = useState(false);
  const [copiedApkLink, setCopiedApkLink] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [ghRepo, setGhRepo] = useState(() => safeGetStorage(GH_REPO_STORAGE_KEY));
  const [ghToken, setGhToken] = useState(() => safeGetStorage(GH_TOKEN_STORAGE_KEY));
  const [ghBuilding, setGhBuilding] = useState(false);
  const [ghProgress, setGhProgress] = useState('');
  const [ghResult, setGhResult] = useState<{
    runUrl: string;
    releasesUrl: string;
    actionsApiUrl: string;
    releaseApiUrl: string;
    apkFileName: string;
    status?: string;
    conclusion?: string | null;
    downloadedApkUrl?: string;
  } | null>(null);

  const iconInputRef = useRef<HTMLInputElement>(null);
  const apkUploadInputRef = useRef<HTMLInputElement>(null);
  const isMountedRef = useRef(true);
  const ghPollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (ghPollTimerRef.current) {
        clearTimeout(ghPollTimerRef.current);
        ghPollTimerRef.current = null;
      }
    };
  }, []);

  // Strict Admin-only verification + initial config load
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const currentUser = auth.currentUser;
        if (!currentUser) {
          if (active) setIsAdminVerified(false);
          return;
        }
        const isOwner =
          currentUser.uid === OWNER_ADMIN_UID ||
          (currentUser.email || '').toLowerCase() === OWNER_ADMIN_EMAIL;
        let hasAdminDocFlag = false;
        if (!isOwner) {
          const userSnap = await getDoc(doc(db, 'users', currentUser.uid)).catch(() => null);
          hasAdminDocFlag = Boolean(userSnap?.exists() && userSnap.data()?.isAdmin === true);
        }
        if (!isOwner && !hasAdminDocFlag) {
          if (active) setIsAdminVerified(false);
          return;
        }
        if (active) setIsAdminVerified(true);

        const [builderSnap, releaseSnap, hostedChunkMeta] = await Promise.all([
          getDoc(doc(db, 'appSettings', 'apk_builder')),
          getDoc(doc(db, 'appSettings', 'apk_release')),
          fetchHostedApkReleaseMeta('latest').catch(() => null),
        ]);
        if (!active) return;
        if (hostedChunkMeta) setChunkMeta(hostedChunkMeta);
        const releaseData = releaseSnap.exists() ? releaseSnap.data() : null;
        if (builderSnap.exists()) {
          const data = builderSnap.data();
          setConfig((prev) => ({
            ...prev,
            appName: typeof data.appName === 'string' && data.appName.trim() ? data.appName : prev.appName,
            appUrl: typeof data.appUrl === 'string' && data.appUrl.trim() ? data.appUrl : prev.appUrl,
            packageName:
              typeof data.packageName === 'string' && data.packageName.trim()
                ? data.packageName
                : prev.packageName,
            versionName:
              typeof data.versionName === 'string' && data.versionName.trim()
                ? data.versionName
                : prev.versionName,
            versionCode: Number.isFinite(Number(data.versionCode))
              ? Math.max(1, Math.floor(Number(data.versionCode)))
              : prev.versionCode,
            webViewEngine: normalizeWebViewEngine(data.webViewEngine),
            enableNotifications: data.enableNotifications !== false,
            iconUrl:
              typeof data.iconUrl === 'string' && data.iconUrl.trim()
                ? data.iconUrl
                : brandLogoUrl || prev.iconUrl,
            hostedApkUrl:
              typeof releaseData?.hostedApkUrl === 'string' && releaseData.hostedApkUrl.trim()
                ? releaseData.hostedApkUrl
                : typeof data.hostedApkUrl === 'string'
                  ? data.hostedApkUrl
                  : '',
            releaseNotes:
              typeof releaseData?.releaseNotes === 'string' && releaseData.releaseNotes.trim()
                ? releaseData.releaseNotes
                : typeof data.releaseNotes === 'string'
                  ? data.releaseNotes
                  : '',
          }));
          if (typeof data.apkFileName === 'string') setApkFileNameMeta(data.apkFileName);
          if (Number.isFinite(Number(data.apkSizeBytes))) setApkSizeBytesMeta(Number(data.apkSizeBytes));
        }
        if (releaseData) {
          setPushUpdateEnabled(releaseData.pushUpdateEnabled === true);
          if (typeof releaseData.apkFileName === 'string' && releaseData.apkFileName.trim()) {
            setApkFileNameMeta(releaseData.apkFileName);
          }
          if (Number.isFinite(Number(releaseData.apkSizeBytes)) && Number(releaseData.apkSizeBytes) > 0) {
            setApkSizeBytesMeta(Number(releaseData.apkSizeBytes));
          }
        }
      } catch (err) {
        console.warn('Could not load APK converter settings:', err);
      } finally {
        if (active) setLoadingConfig(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [brandLogoUrl]);

  const validateConfig = (): string | null => {
    if (!isAdminVerified) return 'Admin authorization required to convert APK.';
    if (!config.appName.trim()) return 'App Name is required.';
    if (!config.appUrl.trim() || (!config.appUrl.startsWith('http://') && !config.appUrl.startsWith('https://'))) {
      return 'Website URL must start with https:// or http://';
    }
    if (!isValidPackageName(config.packageName)) {
      return 'Enter a valid Android Package Name (e.g. com.sheruesports.app), avoiding reserved words.';
    }
    if (!config.versionName.trim()) return 'Version Name is required (e.g. 1.0.0).';
    if (!Number.isFinite(Number(config.versionCode)) || Number(config.versionCode) < 1) {
      return 'Version Code must be 1 or greater.';
    }
    return null;
  };

  const resolvePublicAppOrigin = (): string => {
    try {
      const parsed = new URL(config.appUrl.trim());
      if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && !parsed.hostname.includes('.run.app')) {
        return parsed.origin.replace(/\/+$/, '');
      }
    } catch {
      // fallback below
    }
    if (typeof window !== 'undefined' && window.location.origin && !window.location.origin.includes('.run.app')) {
      return window.location.origin.replace(/\/+$/, '');
    }
    return 'https://sheru-e-sports.vercel.app';
  };

  const syncApkReleaseSettings = async (
    overrides: Partial<{
      hostedApkUrl: string;
      apkFileName: string;
      apkSizeBytes: number;
      pushUpdateEnabled: boolean;
      pushedAt: number;
    }> = {}
  ) => {
    const nowMs = Date.now();
    const perms = buildCompactPermissions(config.enableNotifications);
    const resolvedHostedUrl = (overrides.hostedApkUrl ?? config.hostedApkUrl ?? '').trim();
    const resolvedFileName =
      overrides.apkFileName ??
      (apkFileNameMeta || `${sanitizeAppSlug(config.appName)}-v${config.versionName.trim()}.apk`);
    const resolvedSizeBytes =
      typeof overrides.apkSizeBytes === 'number' ? overrides.apkSizeBytes : apkSizeBytesMeta;
    const resolvedPushEnabled =
      typeof overrides.pushUpdateEnabled === 'boolean'
        ? overrides.pushUpdateEnabled
        : pushUpdateEnabled;
    const resolvedPushedAt =
      typeof overrides.pushedAt === 'number'
        ? overrides.pushedAt
        : resolvedPushEnabled
          ? apkRelease?.pushedAt || nowMs
          : apkRelease?.pushedAt || 0;

    const releasePayload = {
      appName: config.appName.trim() || 'Sheru Esports',
      packageName: config.packageName.trim().toLowerCase(),
      versionName: config.versionName.trim() || '1.0.0',
      versionCode: Math.max(1, Math.floor(Number(config.versionCode) || 1)),
      hostedApkUrl: resolvedHostedUrl,
      apkFileName: resolvedFileName,
      apkSizeBytes: resolvedSizeBytes,
      sha256Fingerprint: DEFAULT_APK_SIGNING_SHA256,
      releaseNotes: (config.releaseNotes || '').trim(),
      permissions: perms,
      pushUpdateEnabled: resolvedPushEnabled,
      pushedAt: resolvedPushedAt,
    };

    await setDoc(
      doc(db, 'appSettings', 'apk_release'),
      {
        ...releasePayload,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );

    updateLocalApkRelease({
      ...releasePayload,
      updatedAt: nowMs,
    });
  };

  const handleSaveConfig = async (silent = false): Promise<boolean> => {
    const err = validateConfig();
    if (err) {
      setFeedback({ type: 'error', text: err });
      return false;
    }

    setSaving(true);
    if (!silent) setFeedback(null);
    try {
      const perms = buildCompactPermissions(config.enableNotifications);
      const payload = {
        appName: config.appName.trim(),
        appUrl: config.appUrl.trim(),
        packageName: config.packageName.trim().toLowerCase(),
        versionName: config.versionName.trim(),
        versionCode: Math.max(1, Math.floor(Number(config.versionCode) || 1)),
        webViewEngine: normalizeWebViewEngine(config.webViewEngine),
        enableNotifications: Boolean(config.enableNotifications),
        iconUrl: config.iconUrl.trim(),
        permissions: perms,
        hostedApkUrl: (config.hostedApkUrl || '').trim(),
        releaseNotes: (config.releaseNotes || '').trim(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'appSettings', 'apk_builder'), payload, { merge: true });
      await syncApkReleaseSettings().catch(() => {});
      if (!silent) {
        setFeedback({ type: 'success', text: 'APK converter configuration saved.' });
      }
      return true;
    } catch (e: any) {
      setFeedback({ type: 'error', text: e?.message || 'Failed to save settings.' });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleIconFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (iconInputRef.current) iconInputRef.current.value = '';
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      setFeedback({ type: 'error', text: 'Icon image must be under 10 MB.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = async () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = 512;
          canvas.height = 512;
          const ctx = canvas.getContext('2d');
          if (!ctx) return;
          ctx.fillStyle = '#07080d';
          ctx.fillRect(0, 0, 512, 512);
          const ratio = Math.min(512 / img.width, 512 / img.height);
          const w = img.width * ratio;
          const h = img.height * ratio;
          ctx.drawImage(img, (512 - w) / 2, (512 - h) / 2, w, h);
          const compressed = canvas.toDataURL('image/png');
          let finalIconUrl = compressed;
          try {
            const uploaded = await uploadOriginalImage(compressed);
            if (uploaded.startsWith('https://')) finalIconUrl = uploaded;
          } catch {
            // keep local data URL fallback
          }
          if (!isMountedRef.current) return;
          setConfig((prev) => ({ ...prev, iconUrl: finalIconUrl }));
          setFeedback({ type: 'success', text: 'App icon updated.' });
        } catch {
          if (isMountedRef.current) {
            setFeedback({ type: 'error', text: 'Could not process icon file.' });
          }
        }
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  };

  const handleBumpVersion = () => {
    setConfig((prev) => {
      const nextCode = Math.max(1, Math.floor(Number(prev.versionCode) || 1) + 1);
      const parts = (prev.versionName || '1.0.0').split('.').map((p) => parseInt(p, 10));
      let nextName = prev.versionName;
      if (parts.length === 3 && parts.every((n) => !Number.isNaN(n))) {
        nextName = `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
      }
      return { ...prev, versionCode: nextCode, versionName: nextName };
    });
  };

  const triggerDownloadUrl = (url: string, fileName: string) => {
    try {
      if (isRunningInsideApk() && (url.startsWith('http://') || url.startsWith('https://'))) {
        triggerApkInstall(url, fileName);
        return;
      }
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => a.remove(), 300);
    } catch {
      // ignore download errors
    }
  };

  const handleDownloadProjectZip = async () => {
    const ok = await handleSaveConfig(true);
    if (!ok) return;

    setBuildingZip(true);
    setFeedback(null);
    try {
      const files = await generateAndroidProjectFiles(config);
      const zipBlob = createZipBlob(files);
      const fileName = `${sanitizeAppSlug(config.appName)}-v${config.versionName.trim()}-android-project.zip`;
      const url = URL.createObjectURL(zipBlob);
      triggerDownloadUrl(url, fileName);
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      setFeedback({
        type: 'success',
        text: `Downloaded ${fileName} (${files.length} crash-hardened Android files).`,
      });
    } catch (e: any) {
      setFeedback({ type: 'error', text: e?.message || 'Failed to package Android project ZIP.' });
    } finally {
      setBuildingZip(false);
    }
  };

  const publishGithubReleaseAsset = async (
    triggerRes: GitHubApkBuildTriggerResult,
    token: string
  ): Promise<string | null> => {
    try {
      const headers = {
        Authorization: `Bearer ${token.trim()}`,
        Accept: 'application/vnd.github+json',
      };
      const relRes = await fetch(triggerRes.releaseApiUrl, { headers });
      if (!relRes.ok) return null;
      const relJson = await relRes.json();
      const assets = Array.isArray(relJson?.assets) ? relJson.assets : [];
      const apkAsset =
        assets.find((a: any) => String(a?.name || '').toLowerCase().endsWith('.apk')) || assets[0];
      const downloadUrl = apkAsset?.browser_download_url;
      if (!downloadUrl) return null;

      const sizeBytes = Number(apkAsset?.size || 0);
      const fileName = String(apkAsset?.name || triggerRes.apkFileName);

      if (isMountedRef.current) {
        setConfig((prev) => ({ ...prev, hostedApkUrl: downloadUrl }));
        setApkFileNameMeta(fileName);
        if (sizeBytes > 0) setApkSizeBytesMeta(sizeBytes);
        setPushUpdateEnabled(true);
      }

      await setDoc(
        doc(db, 'appSettings', 'apk_builder'),
        {
          hostedApkUrl: downloadUrl,
          apkFileName: fileName,
          apkSizeBytes: sizeBytes,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      await syncApkReleaseSettings({
        hostedApkUrl: downloadUrl,
        apkFileName: fileName,
        apkSizeBytes: sizeBytes,
        pushUpdateEnabled: true,
        pushedAt: Date.now(),
      });

      return downloadUrl;
    } catch {
      return null;
    }
  };

  const handleGitHubCloudBuild = async () => {
    const ok = await handleSaveConfig(true);
    if (!ok) return;

    safeSetStorage(GH_REPO_STORAGE_KEY, ghRepo.trim());
    safeSetStorage(GH_TOKEN_STORAGE_KEY, ghToken.trim());

    if (ghPollTimerRef.current) {
      clearTimeout(ghPollTimerRef.current);
      ghPollTimerRef.current = null;
    }

    setGhBuilding(true);
    setGhProgress('Pushing crash-proof Android project to GitHub...');
    setFeedback(null);

    try {
      const triggerResult = await pushAndTriggerGitHubApkBuild({
        repoFullName: ghRepo,
        githubToken: ghToken,
        config,
        onProgress: (msg) => {
          if (isMountedRef.current) setGhProgress(msg);
        },
      });

      if (!isMountedRef.current) return;
      setGhResult({
        runUrl: triggerResult.runUrl,
        releasesUrl: triggerResult.releasesUrl,
        actionsApiUrl: triggerResult.actionsApiUrl,
        releaseApiUrl: triggerResult.releaseApiUrl,
        apkFileName: triggerResult.apkFileName,
        status: 'queued',
        conclusion: null,
      });
      setGhProgress('Compiling APK on GitHub Actions (~2 min)...');

      let attempts = 0;
      const maxAttempts = 45;
      const poll = async () => {
        if (!isMountedRef.current || attempts >= maxAttempts) {
          if (isMountedRef.current && attempts >= maxAttempts) {
            setGhProgress('Still building on GitHub. Check Build Logs link below.');
          }
          return;
        }
        attempts += 1;
        try {
          const res = await fetch(triggerResult.actionsApiUrl, {
            headers: {
              Authorization: `Bearer ${ghToken.trim()}`,
              Accept: 'application/vnd.github+json',
            },
          });
          if (!isMountedRef.current) return;
          if (res.ok) {
            const json = await res.json();
            if (!isMountedRef.current) return;
            const run = json?.workflow_runs?.[0];
            if (run) {
              if (run.status === 'completed') {
                if (run.conclusion === 'success') {
                  setGhProgress('APK ready! Linking binary to Profile -> Get App...');
                  const liveUrl = await publishGithubReleaseAsset(triggerResult, ghToken);
                  if (!isMountedRef.current) return;
                  setGhResult((prev) =>
                    prev
                      ? {
                          ...prev,
                          runUrl: run.html_url || prev.runUrl,
                          status: 'completed',
                          conclusion: 'success',
                          downloadedApkUrl: liveUrl || undefined,
                        }
                      : null
                  );
                  if (liveUrl) {
                    triggerDownloadUrl(liveUrl, triggerResult.apkFileName);
                    setGhProgress('APK built, published live & downloading now.');
                    setFeedback({
                      type: 'success',
                      text: `APK v${config.versionName} built and published cleanly.`,
                    });
                  } else {
                    setGhProgress('Build succeeded! Open Releases below to grab the .apk.');
                  }
                } else {
                  setGhResult((prev) =>
                    prev
                      ? {
                          ...prev,
                          runUrl: run.html_url || prev.runUrl,
                          status: 'completed',
                          conclusion: run.conclusion,
                        }
                      : null
                  );
                  setGhProgress(`Build ended with status: ${run.conclusion || 'failed'}.`);
                }
                return;
              }
              setGhResult((prev) =>
                prev
                  ? {
                      ...prev,
                      runUrl: run.html_url || prev.runUrl,
                      status: run.status,
                      conclusion: run.conclusion,
                    }
                  : null
              );
              setGhProgress(`Building Android APK (${run.status})...`);
            }
          }
        } catch {
          // ignore transient poll errors
        }
        if (isMountedRef.current) {
          ghPollTimerRef.current = setTimeout(poll, 5000);
        }
      };
      ghPollTimerRef.current = setTimeout(poll, 6000);
    } catch (e: any) {
      if (isMountedRef.current) {
        setFeedback({ type: 'error', text: e?.message || 'GitHub cloud build failed.' });
        setGhProgress('');
      }
    } finally {
      if (isMountedRef.current) setGhBuilding(false);
    }
  };

  const handleManualApkFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (apkUploadInputRef.current) apkUploadInputRef.current.value = '';
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.apk')) {
      setFeedback({ type: 'error', text: 'Select a valid .apk file.' });
      return;
    }

    const ok = await handleSaveConfig(true);
    if (!ok) return;

    setPublishingApk(true);
    setPublishProgress('Uploading APK binary...');
    setFeedback(null);
    const cleanFileName = file.name.replace(/[^a-zA-Z0-9._-]/g, '-');

    try {
      const chunkRes = await uploadApkToFirestoreChunks(
        file,
        {
          fileName: cleanFileName,
          packageName: config.packageName.trim().toLowerCase(),
          versionName: config.versionName.trim() || '1.0.0',
          versionCode: Math.max(1, Math.floor(Number(config.versionCode) || 1)),
          sha256Fingerprint: DEFAULT_APK_SIGNING_SHA256,
        },
        (msg) => {
          if (isMountedRef.current) setPublishProgress(msg);
        }
      );
      const publicOrigin = resolvePublicAppOrigin();
      const publishedUrl = chunkRes.prefersInstallerPage
        ? `${publicOrigin}${chunkRes.installerPagePath}`
        : `${publicOrigin}${chunkRes.directDownloadPath}`;

      if (!isMountedRef.current) return;
      setConfig((prev) => ({ ...prev, hostedApkUrl: publishedUrl }));
      setApkFileNameMeta(cleanFileName);
      setApkSizeBytesMeta(file.size);
      setPushUpdateEnabled(true);

      await setDoc(
        doc(db, 'appSettings', 'apk_builder'),
        {
          hostedApkUrl: publishedUrl,
          apkFileName: cleanFileName,
          apkSizeBytes: file.size,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      await syncApkReleaseSettings({
        hostedApkUrl: publishedUrl,
        apkFileName: cleanFileName,
        apkSizeBytes: file.size,
        pushUpdateEnabled: true,
        pushedAt: Date.now(),
      });

      setFeedback({
        type: 'success',
        text: `${cleanFileName} uploaded & live for Profile -> Get App.`,
      });
    } catch (err: any) {
      if (isMountedRef.current) {
        setFeedback({ type: 'error', text: err?.message || 'Failed to upload APK binary.' });
      }
    } finally {
      if (isMountedRef.current) {
        setPublishingApk(false);
        setPublishProgress('');
      }
    }
  };

  const handlePublishUrlLive = async () => {
    const ok = await handleSaveConfig(true);
    if (!ok) return;
    const finalUrl = (config.hostedApkUrl || '').trim();
    if (!finalUrl || (!finalUrl.startsWith('http://') && !finalUrl.startsWith('https://'))) {
      setFeedback({ type: 'error', text: 'Paste a direct https:// .apk URL or upload an .apk file first.' });
      return;
    }

    setPublishingApk(true);
    setPublishProgress('Publishing live APK...');
    try {
      setPushUpdateEnabled(true);
      await syncApkReleaseSettings({
        hostedApkUrl: finalUrl,
        pushUpdateEnabled: true,
        pushedAt: Date.now(),
      });
      await addDoc(collection(db, 'notifications'), {
        title: `${config.appName.trim() || 'Sheru Esports'} v${config.versionName.trim()} Live`,
        message: 'Latest Android APK is ready to download from Profile -> Get App.',
        type: 'offer',
        audience: 'all',
        actionPage: 'profile',
        readBy: [],
        createdAt: serverTimestamp(),
      }).catch(() => {});
      setFeedback({ type: 'success', text: `v${config.versionName.trim()} is now live.` });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Could not publish APK URL.' });
    } finally {
      setPublishingApk(false);
      setPublishProgress('');
    }
  };

  const handleDownloadLiveApk = async () => {
    const liveUrl = (
      ghResult?.downloadedApkUrl ||
      apkRelease.hostedApkUrl ||
      config.hostedApkUrl ||
      ''
    ).trim();
    const resolvedFileName =
      apkRelease.apkFileName ||
      apkFileNameMeta ||
      chunkMeta?.fileName ||
      `${sanitizeAppSlug(config.appName)}-v${config.versionName.trim() || '1.0.0'}.apk`;

    if (liveUrl && !liveUrl.includes('/install-app') && !liveUrl.includes('/api/download-apk')) {
      triggerApkInstall(liveUrl, resolvedFileName);
      return;
    }

    setDownloadingApk(true);
    try {
      const latestMeta = chunkMeta || (await fetchHostedApkReleaseMeta('latest').catch(() => null));
      if (!latestMeta) {
        if (liveUrl) {
          triggerApkInstall(liveUrl, resolvedFileName);
          return;
        }
        setFeedback({ type: 'error', text: 'No compiled .apk found yet. Run GitHub Cloud Build or upload an .apk file.' });
        return;
      }
      const { blob, meta } = await downloadApkFromFirestoreChunks('latest');
      if (!isMountedRef.current) return;
      const blobUrl = URL.createObjectURL(blob);
      triggerDownloadUrl(blobUrl, meta.fileName || resolvedFileName);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 6000);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Download failed.' });
    } finally {
      if (isMountedRef.current) setDownloadingApk(false);
    }
  };

  const handleTestNotification = async () => {
    await requestMobileNotificationPermission();
    await triggerMobileStatusBarNotification(
      `${config.appName} — Test Alert`,
      'Android notification channel & status bar alerts are active.',
      { actionPage: 'home', tag: 'admin-apk-test' }
    );
    setFeedback({ type: 'success', text: 'Test notification sent.' });
  };

  if (loadingConfig || isAdminVerified === null) {
    return (
      <div className="p-10 flex flex-col items-center justify-center gap-3 text-neutral-400">
        <Loader2 className="animate-spin text-amber-400" size={24} />
        <p className="text-xs font-bold uppercase tracking-widest">Loading Website-to-APK...</p>
      </div>
    );
  }

  if (!isAdminVerified) {
    return (
      <div className="p-6 bg-neutral-900 border border-red-500/30 rounded-2xl text-center space-y-2">
        <Lock size={24} className="text-red-400 mx-auto" />
        <h3 className="text-sm font-black uppercase text-white">Admin Access Only</h3>
        <p className="text-xs text-neutral-400">
          Only verified Administrators can configure and convert the website into an Android APK.
        </p>
      </div>
    );
  }

  const validPackage = isValidPackageName(config.packageName);

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="p-4 bg-neutral-900 border border-neutral-800 rounded-2xl flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
            <Smartphone size={18} />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-black uppercase tracking-tight text-white">
              Admin Website-to-APK Converter
            </h3>
            <p className="text-[11px] text-neutral-400 truncate">
              Crash-proof Android wrapper • Admin only
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleBumpVersion}
          className="px-3 min-h-[40px] rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 text-[10px] font-black uppercase tracking-wider shrink-0 flex items-center gap-1 whitespace-nowrap"
        >
          <Plus size={12} />
          Bump Ver
        </button>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-2xl border flex items-start gap-2.5 text-xs font-semibold ${
            feedback.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : 'bg-red-500/10 border-red-500/30 text-red-300'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 size={16} className="shrink-0 mt-0.5 text-emerald-400" />
          ) : (
            <AlertCircle size={16} className="shrink-0 mt-0.5 text-red-400" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* 1. App Identity, Package Name & Version */}
      <div className="p-5 bg-neutral-900 border border-neutral-800 rounded-2xl space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-12 h-12 rounded-xl overflow-hidden bg-black border border-neutral-700 shrink-0">
              <SafeImage
                src={config.iconUrl || brandLogoUrl}
                alt={config.appName}
                className="w-full h-full object-cover"
              />
            </div>
            <div className="min-w-0 space-y-1">
              <p className="text-xs font-bold text-white truncate">App Launcher Icon (512x512 PNG)</p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => iconInputRef.current?.click()}
                  className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-white text-[10px] font-bold flex items-center gap-1"
                >
                  <Upload size={11} />
                  Upload
                </button>
                <button
                  type="button"
                  onClick={() => setConfig((p) => ({ ...p, iconUrl: brandLogoUrl }))}
                  className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-neutral-300 text-[10px] font-bold flex items-center gap-1"
                >
                  <RotateCcw size={11} />
                  Reset
                </button>
              </div>
              <input
                ref={iconInputRef}
                type="file"
                accept="image/*"
                onChange={handleIconFileChange}
                className="hidden"
              />
            </div>
          </div>
          <span className="text-xs font-mono tabular-nums text-amber-400 font-bold shrink-0">
            v{config.versionName} ({config.versionCode})
          </span>
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-[10px] font-black uppercase tracking-widest text-neutral-400 mb-1.5">
              App Name
            </label>
            <input
              type="text"
              value={config.appName}
              onChange={(e) => setConfig((p) => ({ ...p, appName: e.target.value }))}
              placeholder="Sheru Esports"
              className="w-full bg-black border border-neutral-800 focus:border-amber-500 rounded-xl px-4 py-3 text-sm text-white outline-none"
            />
          </div>

          <div>
            <label className="block text-[10px] font-black uppercase tracking-widest text-neutral-400 mb-1.5">
              Website URL
            </label>
            <input
              type="url"
              value={config.appUrl}
              onChange={(e) => setConfig((p) => ({ ...p, appUrl: e.target.value }))}
              placeholder="https://sheru-e-sports.vercel.app"
              className="w-full bg-black border border-neutral-800 focus:border-amber-500 rounded-xl px-4 py-3 text-xs font-mono text-white outline-none"
            />
          </div>

          <div>
            <label className="block text-[10px] font-black uppercase tracking-widest text-neutral-400 mb-1.5">
              Package Name
            </label>
            <input
              type="text"
              value={config.packageName}
              onChange={(e) =>
                setConfig((p) => ({
                  ...p,
                  packageName: e.target.value.toLowerCase().replace(/[^a-z0-9_.]/g, ''),
                }))
              }
              placeholder="com.sheruesports.app"
              className={`w-full bg-black border rounded-xl px-4 py-3 text-xs font-mono text-white outline-none ${
                validPackage ? 'border-neutral-800 focus:border-amber-500' : 'border-red-500/70'
              }`}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[10px] font-black uppercase tracking-widest text-neutral-400 mb-1.5">
                Version Name
              </label>
              <input
                type="text"
                value={config.versionName}
                onChange={(e) => setConfig((p) => ({ ...p, versionName: e.target.value }))}
                placeholder="1.0.0"
                className="w-full bg-black border border-neutral-800 focus:border-amber-500 rounded-xl px-4 py-3 text-sm font-mono tabular-nums text-white outline-none"
              />
            </div>
            <div>
              <label className="block text-[10px] font-black uppercase tracking-widest text-neutral-400 mb-1.5">
                Version Code
              </label>
              <input
                type="number"
                min={1}
                step={1}
                value={config.versionCode}
                onChange={(e) =>
                  setConfig((p) => ({
                    ...p,
                    versionCode: Math.max(1, parseInt(e.target.value || '1', 10) || 1),
                  }))
                }
                className="w-full bg-black border border-neutral-800 focus:border-amber-500 rounded-xl px-4 py-3 text-sm font-mono tabular-nums text-white outline-none"
              />
            </div>
          </div>
        </div>
      </div>

      {/* 2. WebView App Engine Option */}
      <div className="p-5 bg-neutral-900 border border-neutral-800 rounded-2xl space-y-3">
        <div className="flex items-center gap-2">
          <Cpu size={15} className="text-amber-400" />
          <h4 className="text-xs font-black uppercase tracking-widest text-white">
            WebView App Engine
          </h4>
        </div>

        <div className="space-y-2">
          {WEBVIEW_ENGINE_OPTIONS.map((option) => {
            const selected = config.webViewEngine === option.id;
            return (
              <button
                key={option.id}
                type="button"
                onClick={() => setConfig((p) => ({ ...p, webViewEngine: option.id }))}
                className={`w-full text-left p-3.5 rounded-xl border transition-colors flex items-start justify-between gap-3 ${
                  selected
                    ? 'bg-amber-500/10 border-amber-500/50'
                    : 'bg-black/50 border-neutral-800 hover:border-neutral-700'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-bold text-white">{option.label}</span>
                    <span className="text-[10px] font-mono text-amber-400">{option.badge}</span>
                  </div>
                  <p className="text-[11px] text-neutral-400 leading-snug mt-1">
                    {option.description}
                  </p>
                </div>
                <div
                  className={`w-4 h-4 rounded-full border-2 shrink-0 mt-0.5 flex items-center justify-center ${
                    selected ? 'border-amber-400' : 'border-neutral-600'
                  }`}
                >
                  {selected && <div className="w-2 h-2 rounded-full bg-amber-400" />}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. Notification Permission & Crash-Proof Hardening */}
      <div className="p-5 bg-neutral-900 border border-neutral-800 rounded-2xl space-y-3.5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
              <Bell size={16} />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-white">Notification Permission</p>
              <p className="text-[11px] text-neutral-400 leading-snug mt-0.5">
                Android 13+ POST_NOTIFICATIONS runtime prompt, alert channel, and status bar bridge.
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={config.enableNotifications}
            onClick={() => setConfig((p) => ({ ...p, enableNotifications: !p.enableNotifications }))}
            className={`w-12 h-7 rounded-full p-1 transition-colors shrink-0 ${
              config.enableNotifications ? 'bg-emerald-500' : 'bg-neutral-700'
            }`}
          >
            <div
              className={`w-5 h-5 rounded-full bg-white shadow transition-transform ${
                config.enableNotifications ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        <div className="pt-3 border-t border-neutral-800 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2 text-[11px] text-neutral-400 min-w-0">
            <ShieldCheck size={15} className="text-emerald-400 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              <span className="text-neutral-200 font-semibold">Built-in Crash Protection:</span>{' '}
              Missing WebView fallback screen, boot cache watchdog, render-crash auto-recovery, Autofill &amp; Android 14/15 intent guards, and safe notification vector icon.
            </p>
          </div>
          <button
            type="button"
            onClick={handleTestNotification}
            className="px-3 min-h-[36px] rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-neutral-200 text-[10px] font-bold shrink-0 whitespace-nowrap"
          >
            Test Alert
          </button>
        </div>
      </div>

      {/* 4. Save, Build & Publish APK */}
      <div className="p-5 bg-neutral-900 border border-neutral-800 rounded-2xl space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => handleSaveConfig(false)}
            disabled={saving}
            className="min-h-[46px] px-4 rounded-xl bg-black hover:bg-neutral-800 border border-neutral-700 text-white text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} className="text-amber-400" />}
            <span>Save Settings</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadProjectZip}
            disabled={saving || buildingZip}
            className="min-h-[46px] px-4 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-white text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {buildingZip ? <Loader2 size={15} className="animate-spin" /> : <FileArchive size={15} className="text-amber-400" />}
            <span>{buildingZip ? 'Packaging...' : 'Export Android ZIP'}</span>
          </button>
        </div>

        {/* GitHub 1-Click Cloud Compiler */}
        <div className="pt-3 border-t border-neutral-800 space-y-3">
          <div className="flex items-center gap-2">
            <Github size={15} className="text-amber-400" />
            <h4 className="text-xs font-black uppercase tracking-widest text-white">
              Cloud APK Build (GitHub Actions)
            </h4>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <input
              type="text"
              value={ghRepo}
              onChange={(e) => setGhRepo(e.target.value)}
              placeholder="username/repo-name"
              className="w-full bg-black border border-neutral-800 focus:border-amber-500 rounded-xl px-3.5 py-2.5 text-xs font-mono text-white outline-none"
            />
            <input
              type="password"
              value={ghToken}
              onChange={(e) => setGhToken(e.target.value)}
              placeholder="GitHub PAT (repo + workflow)"
              className="w-full bg-black border border-neutral-800 focus:border-amber-500 rounded-xl px-3.5 py-2.5 text-xs font-mono text-white outline-none"
            />
          </div>

          <button
            type="button"
            onClick={handleGitHubCloudBuild}
            disabled={ghBuilding || !ghRepo.trim() || !ghToken.trim()}
            className="w-full min-h-[48px] px-4 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:brightness-110 text-black text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 disabled:opacity-45"
          >
            {ghBuilding ? <Loader2 size={16} className="animate-spin" /> : <Smartphone size={16} />}
            <span>{ghBuilding ? 'Building APK...' : 'Convert & Build .APK'}</span>
          </button>

          {ghProgress && (
            <p className="text-xs text-amber-300 font-medium">{ghProgress}</p>
          )}

          {ghResult && (
            <div className="grid grid-cols-2 gap-2.5">
              <a
                href={ghResult.runUrl}
                target="_blank"
                rel="noreferrer"
                className="min-h-[42px] px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white text-[11px] font-bold flex items-center justify-center gap-1.5"
              >
                <span>Build Logs</span>
                <ExternalLink size={13} />
              </a>
              <a
                href={ghResult.downloadedApkUrl || ghResult.releasesUrl}
                target="_blank"
                rel="noreferrer"
                className="min-h-[42px] px-3 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/30 text-emerald-300 text-[11px] font-bold flex items-center justify-center gap-1.5"
              >
                <Download size={13} />
                <span>{ghResult.downloadedApkUrl ? 'Download APK' : 'Releases'}</span>
              </a>
            </div>
          )}
        </div>

        {/* Upload / Publish APK to Get App */}
        <div className="pt-3 border-t border-neutral-800 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-black uppercase tracking-widest text-white">
              Publish APK to Get App
            </h4>
            <span className="text-[11px] font-mono tabular-nums text-emerald-400 font-bold">
              {apkRelease.hostedApkUrl && pushUpdateEnabled
                ? `Live v${apkRelease.versionName}`
                : apkRelease.hostedApkUrl
                  ? 'Saved'
                  : 'Not Live'}
            </span>
          </div>

          <input
            ref={apkUploadInputRef}
            type="file"
            accept=".apk,application/vnd.android.package-archive"
            onChange={handleManualApkFileUpload}
            className="hidden"
          />

          <div className="flex gap-2">
            <input
              type="url"
              value={config.hostedApkUrl || ''}
              onChange={(e) => setConfig((p) => ({ ...p, hostedApkUrl: e.target.value }))}
              placeholder="Direct https://.../app.apk URL"
              className="flex-1 min-w-0 bg-black border border-neutral-800 focus:border-amber-500 rounded-xl px-3.5 py-2.5 text-xs font-mono text-white outline-none"
            />
            {config.hostedApkUrl && (
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(config.hostedApkUrl || '');
                  setCopiedApkLink(true);
                  setTimeout(() => setCopiedApkLink(false), 2000);
                }}
                className="px-3 min-h-[42px] rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-neutral-300 text-[11px] font-bold flex items-center gap-1 shrink-0"
              >
                <Copy size={12} />
                <span>{copiedApkLink ? 'Copied' : 'Copy'}</span>
              </button>
            )}
          </div>

          {publishingApk && publishProgress && (
            <p className="text-xs text-amber-300 font-medium">{publishProgress}</p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <button
              type="button"
              onClick={() => apkUploadInputRef.current?.click()}
              disabled={publishingApk}
              className="min-h-[44px] px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              {publishingApk ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
              <span>Upload .APK</span>
            </button>

            <button
              type="button"
              onClick={handlePublishUrlLive}
              disabled={saving || publishingApk}
              className="min-h-[44px] px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <Rocket size={14} />
              <span>Publish Live</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadLiveApk}
              disabled={downloadingApk || publishingApk}
              className="min-h-[44px] px-3 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              {downloadingApk ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
              <span>Download APK</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
