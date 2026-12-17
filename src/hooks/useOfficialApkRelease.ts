import { useEffect, useState, useCallback } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';

export interface OfficialApkReleaseState {
  loading: boolean;
  available: boolean;
  isPublished: boolean;
  hasDiskFile: boolean;
  appName: string;
  packageId: string;
  versionName: string;
  versionCode: number;
  apkSizeBytes: number;
  apkFileName: string;
  downloadUrl: string;
  externalApkUrl: string;
  releaseNotes: string;
  iconUrl: string;
  engine: 'twa_customtabs' | 'webview';
  publishedAt: number;
}

const DEFAULT_RELEASE: OfficialApkReleaseState = {
  loading: true,
  available: false,
  isPublished: false,
  hasDiskFile: false,
  appName: 'Sheru Esports',
  packageId: 'com.sheruesports.app',
  versionName: '1.0.0',
  versionCode: 1,
  apkSizeBytes: 0,
  apkFileName: 'SheruEsports-Official.apk',
  downloadUrl: '/api/public/download-apk',
  externalApkUrl: '',
  releaseNotes: 'Official native Android release with instant room updates and secure wallet access.',
  iconUrl: '/app-icon-512.png',
  engine: 'twa_customtabs',
  publishedAt: 0,
};

export function formatApkSizeMb(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function useOfficialApkRelease() {
  const [release, setRelease] = useState<OfficialApkReleaseState>(DEFAULT_RELEASE);

  const fetchPublicStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/public/apk-release', {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return;
      const data = await res.json();
      setRelease((prev) => {
        const externalApkUrl =
          typeof data.externalApkUrl === 'string' && data.externalApkUrl.trim().startsWith('https://')
            ? data.externalApkUrl.trim()
            : prev.externalApkUrl;
        const hasDiskFile = Boolean(data.hasDiskFile);
        const isPublished = data.isPublished !== false && Boolean(data.isPublished || hasDiskFile || externalApkUrl);
        const available = Boolean(data.available || (isPublished && (hasDiskFile || externalApkUrl)));
        const downloadUrl =
          hasDiskFile
            ? '/api/public/download-apk'
            : externalApkUrl || data.downloadUrl || prev.downloadUrl;

        return {
          ...prev,
          loading: false,
          available,
          isPublished,
          hasDiskFile,
          appName: data.appName || prev.appName,
          packageId: data.packageId || prev.packageId,
          versionName: data.versionName || prev.versionName,
          versionCode: Number(data.versionCode || prev.versionCode || 1),
          apkSizeBytes: Number(data.apkSizeBytes || prev.apkSizeBytes || 0),
          apkFileName: data.apkFileName || prev.apkFileName,
          downloadUrl,
          externalApkUrl,
          releaseNotes: data.releaseNotes || prev.releaseNotes,
          iconUrl: data.iconUrl || prev.iconUrl,
          engine: data.engine === 'webview' ? 'webview' : 'twa_customtabs',
          publishedAt: Number(data.publishedAt || prev.publishedAt || 0),
        };
      });
    } catch {
      setRelease((prev) => ({ ...prev, loading: false }));
    }
  }, []);

  useEffect(() => {
    void fetchPublicStatus();

    const unsub = onSnapshot(
      doc(db, 'appSettings', 'apk_converter_config'),
      (snap) => {
        if (!snap.exists()) {
          setRelease((prev) => ({ ...prev, loading: false }));
          return;
        }
        const data = snap.data() as Record<string, any>;
        const pub =
          data.publishedRelease && typeof data.publishedRelease === 'object'
            ? (data.publishedRelease as Record<string, any>)
            : null;
        const extUrl =
          typeof pub?.externalApkUrl === 'string' && pub.externalApkUrl.trim().startsWith('https://')
            ? pub.externalApkUrl.trim()
            : typeof data.externalApkUrl === 'string' && data.externalApkUrl.trim().startsWith('https://')
            ? data.externalApkUrl.trim()
            : '';

        setRelease((prev) => {
          const isPublished = pub ? pub.isPublished !== false : prev.isPublished;
          const available = Boolean(isPublished && (prev.hasDiskFile || extUrl));
          const downloadUrl =
            prev.hasDiskFile
              ? '/api/public/download-apk'
              : extUrl || prev.downloadUrl;

          return {
            ...prev,
            loading: false,
            isPublished,
            available,
            appName: String(pub?.appName || data.appName || prev.appName),
            packageId: String(pub?.packageId || data.packageId || prev.packageId),
            versionName: String(pub?.versionName || data.versionName || prev.versionName),
            versionCode: Number(pub?.versionCode || data.versionCode || prev.versionCode || 1),
            apkSizeBytes: Number(pub?.apkSizeBytes || prev.apkSizeBytes || 0),
            apkFileName: String(pub?.apkFileName || prev.apkFileName),
            downloadUrl,
            externalApkUrl: extUrl,
            releaseNotes: String(pub?.releaseNotes || data.releaseNotes || prev.releaseNotes),
            iconUrl: String(pub?.iconUrl || data.iconUrl || prev.iconUrl),
            engine: (pub?.engine || data.engine) === 'webview' ? 'webview' : 'twa_customtabs',
            publishedAt: Number(pub?.publishedAt || prev.publishedAt || 0),
          };
        });

        // Re-verify server disk availability whenever Admin pushes a release update
        void fetchPublicStatus();
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, 'appSettings/apk_converter_config');
      }
    );

    return () => unsub();
  }, [fetchPublicStatus]);

  const triggerApkDownload = useCallback(() => {
    if (typeof document === 'undefined') return false;
    const href = release.hasDiskFile
      ? '/api/public/download-apk'
      : release.externalApkUrl || '';
    if (!href) return false;

    const a = document.createElement('a');
    a.href = href;
    a.download = release.apkFileName || 'SheruEsports-Official.apk';
    if (!href.startsWith('/')) {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    }
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return true;
  }, [release.apkFileName, release.externalApkUrl, release.hasDiskFile]);

  return {
    release,
    refresh: fetchPublicStatus,
    triggerApkDownload,
  };
}
