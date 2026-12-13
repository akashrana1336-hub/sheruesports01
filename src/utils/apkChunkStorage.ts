import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';

export const APK_CHUNK_RAW_BYTES = 450_000; // ~600 KB base64 (safely under Firestore 1 MB doc limit)
export const MAX_VERCEL_DIRECT_APK_BYTES = 4_100_000; // Safe margin under Vercel 4.5 MB sync response limit
export const MAX_SUPPORTED_APK_BYTES = 24_000_000;

export interface HostedApkReleaseMeta {
  releaseId: string;
  fileName: string;
  packageName: string;
  versionName: string;
  versionCode: number;
  sha256Fingerprint: string;
  sizeBytes: number;
  chunkCount: number;
  chunkSize: number;
}

export interface ChunkUploadResult {
  releaseId: string;
  fileName: string;
  sizeBytes: number;
  chunkCount: number;
  directDownloadPath: string;
  installerPagePath: string;
  prefersInstallerPage: boolean;
}

function uint8SliceToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  const step = 0x2000; // 8 KB segments prevent call-stack overflow on mobile engines
  for (let i = 0; i < bytes.length; i += step) {
    const sub = bytes.subarray(i, Math.min(i + step, bytes.length));
    parts.push(String.fromCharCode.apply(null, Array.from(sub)));
  }
  return btoa(parts.join(''));
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function sanitizeApkFileName(rawName: string, fallback = 'sheru-esports.apk'): string {
  const base = String(rawName || fallback)
    .replace(/[^a-zA-Z0-9._-]/g, '-')
    .replace(/^-+/, '')
    .slice(0, 96);
  const clean = base || fallback;
  return clean.toLowerCase().endsWith('.apk') ? clean : `${clean}.apk`;
}

export async function uploadApkToFirestoreChunks(
  apkBlob: Blob,
  meta: {
    fileName: string;
    packageName: string;
    versionName: string;
    versionCode: number;
    sha256Fingerprint: string;
  },
  onProgress?: (msg: string) => void
): Promise<ChunkUploadResult> {
  if (!apkBlob || apkBlob.size < 1000) {
    throw new Error('Invalid APK file (too small).');
  }
  if (apkBlob.size > MAX_SUPPORTED_APK_BYTES) {
    throw new Error('APK exceeds 24 MB cloud host limit. Use GitHub Releases or an external HTTPS APK URL.');
  }

  const cleanFileName = sanitizeApkFileName(meta.fileName);
  const releaseId = `apk_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const chunkCount = Math.ceil(apkBlob.size / APK_CHUNK_RAW_BYTES);

  for (let index = 0; index < chunkCount; index++) {
    const start = index * APK_CHUNK_RAW_BYTES;
    const end = Math.min(apkBlob.size, start + APK_CHUNK_RAW_BYTES);
    const sliceBuf = await apkBlob.slice(start, end).arrayBuffer();
    const base64Data = uint8SliceToBase64(new Uint8Array(sliceBuf));

    onProgress?.(`Hosting APK on cloud (${index + 1}/${chunkCount} parts)...`);

    await setDoc(doc(db, 'apkChunks', `${releaseId}_${index}`), {
      releaseId,
      index,
      data: base64Data,
    });
  }

  const releasePayload = {
    releaseId,
    fileName: cleanFileName,
    packageName: (meta.packageName || 'com.sheruesports.app').trim().toLowerCase(),
    versionName: (meta.versionName || '1.0.0').trim(),
    versionCode: Math.max(1, Math.floor(Number(meta.versionCode) || 1)),
    sha256Fingerprint: (meta.sha256Fingerprint || '').trim().toUpperCase(),
    sizeBytes: apkBlob.size,
    chunkCount,
    chunkSize: APK_CHUNK_RAW_BYTES,
    createdAt: serverTimestamp(),
  };

  onProgress?.('Finalizing APK release link...');
  await setDoc(doc(db, 'apkReleases', releaseId), releasePayload);
  await setDoc(doc(db, 'apkReleases', 'latest'), releasePayload);

  return {
    releaseId,
    fileName: cleanFileName,
    sizeBytes: apkBlob.size,
    chunkCount,
    directDownloadPath: `/api/download-apk?id=${encodeURIComponent(releaseId)}`,
    installerPagePath: `/install-app?id=${encodeURIComponent(releaseId)}`,
    prefersInstallerPage: apkBlob.size > MAX_VERCEL_DIRECT_APK_BYTES,
  };
}

export async function fetchHostedApkReleaseMeta(releaseId = 'latest'): Promise<HostedApkReleaseMeta> {
  const cleanId = (releaseId || 'latest').trim();
  if (!/^[a-zA-Z0-9_-]{3,128}$/.test(cleanId)) {
    throw new Error('Invalid APK release ID.');
  }
  const snap = await getDoc(doc(db, 'apkReleases', cleanId));
  if (!snap.exists()) {
    throw new Error('APK release not found. Ask Admin to build & push the latest APK.');
  }
  const data = snap.data();
  const actualId = typeof data.releaseId === 'string' && data.releaseId.trim() ? data.releaseId.trim() : cleanId;
  const chunkCount = Math.max(1, Math.floor(Number(data.chunkCount) || 0));
  if (!chunkCount) {
    throw new Error('APK release metadata is incomplete.');
  }
  return {
    releaseId: actualId,
    fileName: sanitizeApkFileName(String(data.fileName || 'sheru-esports.apk')),
    packageName: String(data.packageName || 'com.sheruesports.app'),
    versionName: String(data.versionName || '1.0.0'),
    versionCode: Math.max(1, Math.floor(Number(data.versionCode) || 1)),
    sha256Fingerprint: String(data.sha256Fingerprint || ''),
    sizeBytes: Math.max(0, Number(data.sizeBytes) || 0),
    chunkCount,
    chunkSize: Math.max(1, Number(data.chunkSize) || APK_CHUNK_RAW_BYTES),
  };
}

export async function downloadApkFromFirestoreChunks(
  releaseId = 'latest',
  onProgress?: (percent: number, message: string) => void
): Promise<{ blob: Blob; meta: HostedApkReleaseMeta }> {
  onProgress?.(2, 'Fetching APK package info...');
  const meta = await fetchHostedApkReleaseMeta(releaseId);
  const parts: Uint8Array[] = new Array(meta.chunkCount);

  const batchSize = 4;
  let completed = 0;

  for (let start = 0; start < meta.chunkCount; start += batchSize) {
    const end = Math.min(meta.chunkCount, start + batchSize);
    const indices = Array.from({ length: end - start }, (_, k) => start + k);

    await Promise.all(
      indices.map(async (idx) => {
        const chunkSnap = await getDoc(doc(db, 'apkChunks', `${meta.releaseId}_${idx}`));
        if (!chunkSnap.exists()) {
          throw new Error(`Missing APK chunk ${idx + 1}/${meta.chunkCount}`);
        }
        const chunkData = chunkSnap.data()?.data;
        if (typeof chunkData !== 'string' || !chunkData) {
          throw new Error(`Corrupted APK chunk ${idx + 1}/${meta.chunkCount}`);
        }
        parts[idx] = base64ToUint8Array(chunkData);
        completed += 1;
        const pct = Math.min(98, Math.round((completed / meta.chunkCount) * 95) + 3);
        onProgress?.(pct, `Downloading APK (${completed}/${meta.chunkCount} parts)...`);
      })
    );
  }

  onProgress?.(100, 'APK ready to install!');
  const blobParts = parts.map((p) => {
    const copy = new Uint8Array(p.byteLength);
    copy.set(p);
    return copy.buffer;
  });
  return {
    blob: new Blob(blobParts, { type: 'application/vnd.android.package-archive' }),
    meta,
  };
}
