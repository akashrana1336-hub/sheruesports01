import fs from "fs";
import path from "path";
import crypto from "crypto";
import zlib from "zlib";
import net from "net";
import dns from "dns/promises";
import { execFile as execFileCb } from "child_process";
import { promisify } from "util";
import axios from "axios";
import { getAuth } from "firebase-admin/auth";
import { fetchAdminAccessConfigViaRest, loadFirebaseClientConfig } from "./firestoreRest.js";

const execFile = promisify(execFileCb);

export type ApkEngineMode = "twa_customtabs" | "webview";
export type ApkDisplayMode = "standalone" | "fullscreen";
export type ApkOrientationMode = "portrait" | "default";
export type ApkSourceType = "url" | "uploaded_zip";
export type UploadedProjectKind = "web_build" | "web_source_unbuilt" | "android_project";

export interface UploadedZipInfo {
  zipId: string;
  fileName: string;
  projectKind: UploadedProjectKind;
  fileCount: number;
  totalBytes: number;
  previewPath: string;
  liveUrl: string;
  detectedAppName?: string;
  detectedPackageId?: string;
  uploadedAt: number;
}

export interface ApkBuildArtifactInfo {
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
}

export interface ApkPublishedRelease {
  isPublished: boolean;
  appName: string;
  shortName: string;
  packageId: string;
  versionName: string;
  versionCode: number;
  apkFileName?: string;
  apkDownloadUrl: string;
  externalApkUrl?: string;
  apkSizeBytes?: number;
  iconUrl: string;
  releaseNotes?: string;
  sha256Fingerprint?: string;
  publishedAt: number;
}

export interface ApkConverterConfig {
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
  signingMode: "auto" | "reuse" | "unsigned";
  sha256Fingerprint: string;
  autoPublishToUsers: boolean;
  externalApkUrl: string;
  releaseNotes: string;
  publishedRelease: ApkPublishedRelease | null;
  updatedAt: number;
  lastBuild: ApkBuildArtifactInfo | null;
}

export interface ApkConvertJobState {
  buildId: string;
  cloudJobId: string;
  status: "enqueued" | "building" | "processing" | "completed" | "failed";
  progress: number;
  logs: string[];
  error?: string;
  startedAt: number;
  finishedAt?: number;
  configSnapshot: ApkConverterConfig;
  result?: ApkBuildArtifactInfo;
}

export interface ZipUploadBuildJobState {
  zipJobId: string;
  zipId: string;
  fileName: string;
  status: "building" | "completed" | "failed";
  progress: number;
  logs: string[];
  error?: string;
  startedAt: number;
  finishedAt?: number;
  config?: ApkConverterConfig;
  uploadInfo?: UploadedZipInfo;
}

export const ADMIN_PRIMARY_UID = "7vyhXWfm6yel1Xw9Iw3xBYC2lM62";
export const ADMIN_PRIMARY_EMAIL = "sheruesports@outlook.com";

const CLOUDAPK_BASE = "https://pwabuilder-cloudapk.azurewebsites.net";
const FALLBACK_SHARED_URL = "https://ais-pre-47fdilbywajjegjbge2vnl-147859268228.asia-northeast1.run.app";

const DATA_DIR = path.resolve(process.cwd(), ".apk-converter-data");
const HOSTED_ZIPS_DIR = path.join(DATA_DIR, "hosted-zips");
const KEYSTORE_DIR = path.resolve(process.cwd(), ".apk-converter-signing");
const BUILDS_DIR = path.resolve(process.cwd(), "public", "uploads", "converted-apks");
const CONFIG_PATH = path.join(DATA_DIR, "config.json");
const KEYSTORE_PATH = path.join(KEYSTORE_DIR, "release.keystore");
const KEYSTORE_META_PATH = path.join(KEYSTORE_DIR, "keystore-meta.json");

const activeConvertJobs = new Map<string, ApkConvertJobState>();
const activeZipJobs = new Map<string, ZipUploadBuildJobState>();
const cloudAccessTokens = new Map<string, string>();
const backgroundPollTimers = new Map<string, NodeJS.Timeout>();
const finalizingJobs = new Set<string>();
const verifiedAdminCache = new Map<
  string,
  { value: { uid: string; email: string; emailVerified: boolean }; expiresAt: number }
>();

export function invalidateVerifiedAdminCache() {
  verifiedAdminCache.clear();
}

function ensureDirectories() {
  for (const dir of [DATA_DIR, HOSTED_ZIPS_DIR, KEYSTORE_DIR, BUILDS_DIR]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

export function getConvertedApksDir(): string {
  ensureDirectories();
  return BUILDS_DIR;
}

function resolveDefaultLiveUrl(detectedOrigin?: string): string {
  const candidate = String(
    detectedOrigin || process.env.RENDER_EXTERNAL_URL || process.env.APP_URL || ""
  )
    .trim()
    .replace(/\/+$/, "");
  if (candidate.startsWith("https://") && !candidate.includes("localhost")) {
    return candidate;
  }
  return FALLBACK_SHARED_URL;
}

export function getDefaultApkConverterConfig(detectedOrigin?: string): ApkConverterConfig {
  return {
    appName: "Sheru Esports",
    shortName: "SheruEsports",
    description: "Official Sheru Esports tournament arena. Join daily BR, Clash Squad, and Lone Wolf custom rooms.",
    packageId: "com.sheruesports.app",
    versionName: "1.0.0",
    versionCode: 1,
    sourceType: "url",
    uploadedZip: null,
    appUrl: resolveDefaultLiveUrl(detectedOrigin),
    engine: "webview",
    display: "standalone",
    orientation: "default",
    themeColor: "#07080d",
    backgroundColor: "#07080d",
    iconUrl: "/app-icon-512.png",
    maskableIconUrl: "/app-icon-maskable.png",
    enableNotifications: true,
    enableSound: true,
    enableMicrophone: true,
    enableCamera: false,
    enableStorage: true,
    enableLocation: false,
    promptPermissionsOnLaunch: true,
    splashFadeMs: 250,
    signingMode: "auto",
    sha256Fingerprint: "",
    autoPublishToUsers: true,
    externalApkUrl: "",
    releaseNotes: "Full-screen native Android tournament experience with instant notifications and direct UPI rewards.",
    publishedRelease: null,
    updatedAt: Date.now(),
    lastBuild: null,
  };
}

export function loadApkConverterConfig(detectedOrigin?: string): ApkConverterConfig {
  ensureDirectories();
  const defaults = getDefaultApkConverterConfig(detectedOrigin);
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
      if (parsed && typeof parsed === "object") {
        const merged: ApkConverterConfig = {
          ...defaults,
          ...parsed,
        };
        if (merged.uploadedZip?.zipId) {
          const webDir = getHostedZipWebDir(merged.uploadedZip.zipId);
          if (!webDir || !fs.existsSync(webDir)) {
            merged.uploadedZip = null;
            merged.sourceType = "url";
          }
        }
        if (
          !merged.appUrl ||
          merged.appUrl.includes("ais-pre-jl63n2waao2hfppbmjfwbh") ||
          merged.appUrl.includes("localhost")
        ) {
          merged.appUrl = defaults.appUrl;
        }
        if (merged.lastBuild?.apkFileName) {
          const safeApkPath = resolveConvertedArtifactPath(merged.lastBuild.apkFileName);
          if (!safeApkPath || !fs.existsSync(safeApkPath)) {
            merged.lastBuild = null;
          }
        }
        if (!merged.lastBuild) {
          const discovered = discoverLatestConvertedApk(merged);
          if (discovered) {
            merged.lastBuild = discovered;
          }
        }
        return merged;
      }
    }
  } catch (err) {
    console.warn("[ApkConverter] Failed to read config, using defaults:", err);
  }
  const fallbackApk = discoverLatestConvertedApk(defaults);
  if (fallbackApk) {
    defaults.lastBuild = fallbackApk;
  }
  return defaults;
}

export function saveApkConverterConfig(cfg: ApkConverterConfig): ApkConverterConfig {
  ensureDirectories();
  const sanitized = { ...cfg, updatedAt: Date.now() };
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(sanitized, null, 2), "utf8");
  return sanitized;
}

export function hasSavedApkKeystore(): boolean {
  return fs.existsSync(KEYSTORE_PATH) && fs.existsSync(KEYSTORE_META_PATH);
}

export function resolveConvertedArtifactPath(fileName: string): string | null {
  if (!fileName || typeof fileName !== "string") return null;
  if (!/^[a-zA-Z0-9._-]+\.(apk|aab)$/.test(fileName)) return null;
  const buildsRoot = getConvertedApksDir();
  const resolved = path.resolve(buildsRoot, fileName);
  if (!resolved.startsWith(buildsRoot + path.sep)) return null;
  return resolved;
}

export function discoverLatestConvertedApk(cfg: ApkConverterConfig): ApkBuildArtifactInfo | null {
  try {
    const buildsRoot = getConvertedApksDir();
    const files = fs
      .readdirSync(buildsRoot, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.apk$/i.test(entry.name))
      .map((entry) => {
        const full = path.join(buildsRoot, entry.name);
        const st = fs.statSync(full);
        return { name: entry.name, size: st.size, mtimeMs: st.mtimeMs };
      })
      .filter((item) => item.size > 1024)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    if (files.length === 0) return null;
    const newest = files[0];
    const baseAab = newest.name.replace(/\.apk$/i, ".aab");
    const hasAab = fs.existsSync(path.join(buildsRoot, baseAab));
    return {
      buildId: `disk_${Math.round(newest.mtimeMs)}`,
      apkFileName: newest.name,
      aabFileName: hasAab ? baseAab : undefined,
      apkSizeBytes: newest.size,
      builtAt: Math.round(newest.mtimeMs),
      appVersion: cfg.versionName,
      versionCode: cfg.versionCode,
      packageId: cfg.packageId,
      engine: cfg.engine,
      sha256Fingerprint: cfg.sha256Fingerprint || undefined,
      appUrl: cfg.appUrl,
    };
  } catch {
    return null;
  }
}

export function buildPublishedReleaseFromConfig(
  cfg: ApkConverterConfig,
  overrides?: Partial<ApkPublishedRelease>
): ApkPublishedRelease | null {
  const extUrl = String(overrides?.externalApkUrl ?? cfg.externalApkUrl ?? "").trim();
  const buildFile = overrides?.apkFileName || cfg.lastBuild?.apkFileName;
  const resolvedDiskFile = buildFile ? resolveConvertedArtifactPath(buildFile) : null;
  const hasDiskFile = Boolean(resolvedDiskFile && fs.existsSync(resolvedDiskFile));

  if (!hasDiskFile && !extUrl) {
    return null;
  }

  return {
    isPublished: overrides?.isPublished ?? true,
    appName: String(overrides?.appName || cfg.appName),
    shortName: String(overrides?.shortName || cfg.shortName),
    packageId: String(overrides?.packageId || cfg.packageId),
    versionName: String(overrides?.versionName || cfg.lastBuild?.appVersion || cfg.versionName),
    versionCode: Number(overrides?.versionCode || cfg.lastBuild?.versionCode || cfg.versionCode || 1),
    apkFileName: hasDiskFile ? buildFile : undefined,
    apkDownloadUrl: extUrl || "/api/public/download-apk",
    externalApkUrl: extUrl || undefined,
    apkSizeBytes: overrides?.apkSizeBytes ?? (hasDiskFile && resolvedDiskFile ? fs.statSync(resolvedDiskFile).size : cfg.lastBuild?.apkSizeBytes),
    iconUrl: String(overrides?.iconUrl || cfg.iconUrl || "/app-icon-512.png"),
    releaseNotes: String(overrides?.releaseNotes ?? cfg.releaseNotes ?? "").trim().slice(0, 400),
    sha256Fingerprint: overrides?.sha256Fingerprint || cfg.sha256Fingerprint || cfg.lastBuild?.sha256Fingerprint || undefined,
    publishedAt: Date.now(),
  };
}

export async function publishOfficialApkRelease(
  detectedOrigin?: string,
  options?: {
    publish?: boolean;
    externalApkUrl?: string;
    releaseNotes?: string;
    versionName?: string;
    versionCode?: number;
  }
): Promise<{ ok: true; config: ApkConverterConfig } | { ok: false; error: string }> {
  const existing = loadApkConverterConfig(detectedOrigin);
  const extUrl =
    options?.externalApkUrl !== undefined
      ? String(options.externalApkUrl).trim()
      : String(existing.externalApkUrl || "").trim();

  if (extUrl) {
    const check = await validatePublicHttpsUrl(extUrl);
    if ("error" in check) {
      return { ok: false, error: `External APK URL invalid: ${check.error}` };
    }
  }

  const nextNotes =
    options?.releaseNotes !== undefined
      ? String(options.releaseNotes).trim().slice(0, 400)
      : existing.releaseNotes;

  const nextVersionName =
    options?.versionName && /^\d{1,4}\.\d{1,4}(\.\d{1,4})?(\.\d{1,4})?$/.test(options.versionName.trim())
      ? options.versionName.trim()
      : existing.versionName;
  const nextVersionCode =
    options?.versionCode && Number.isInteger(options.versionCode) && options.versionCode >= 1
      ? options.versionCode
      : existing.versionCode;

  const shouldPublish = options?.publish !== false;
  let updated: ApkConverterConfig = {
    ...existing,
    versionName: nextVersionName,
    versionCode: nextVersionCode,
    externalApkUrl: extUrl,
    releaseNotes: nextNotes,
  };

  if (!shouldPublish) {
    updated.publishedRelease = existing.publishedRelease
      ? { ...existing.publishedRelease, isPublished: false }
      : null;
    return { ok: true, config: saveApkConverterConfig(updated) };
  }

  const release = buildPublishedReleaseFromConfig(updated, {
    isPublished: true,
    externalApkUrl: extUrl || undefined,
    releaseNotes: nextNotes,
    versionName: nextVersionName,
    versionCode: nextVersionCode,
  });

  if (!release) {
    return {
      ok: false,
      error: "Convert Website to APK first, upload a custom .apk file, or paste a direct HTTPS .apk link before publishing.",
    };
  }

  updated.publishedRelease = release;
  return { ok: true, config: saveApkConverterConfig(updated) };
}

export async function saveUploadedOfficialApk(
  apkBuffer: Buffer,
  originalFileName: string,
  detectedOrigin?: string
): Promise<{ ok: true; config: ApkConverterConfig; artifact: ApkBuildArtifactInfo } | { ok: false; error: string }> {
  if (!Buffer.isBuffer(apkBuffer) || apkBuffer.length < 2048) {
    return { ok: false, error: "Uploaded file is empty or too small to be a valid Android APK." };
  }
  if (
    apkBuffer[0] !== 0x50 ||
    apkBuffer[1] !== 0x4b ||
    apkBuffer[2] !== 0x03 ||
    apkBuffer[3] !== 0x04
  ) {
    return { ok: false, error: "Invalid file format. Please upload a valid Android .apk package." };
  }

  const existing = loadApkConverterConfig(detectedOrigin);
  const buildsDir = getConvertedApksDir();
  const slug =
    existing.shortName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "sheruesports";
  const safeVersion = existing.versionName.replace(/[^0-9.]/g, "") || "1.0.0";
  const targetName = `${slug}-official-v${safeVersion}-code${existing.versionCode}-${crypto.randomBytes(2).toString("hex")}.apk`;
  const targetPath = resolveConvertedArtifactPath(targetName);
  if (!targetPath) {
    return { ok: false, error: "Failed to resolve destination APK filename." };
  }

  fs.writeFileSync(targetPath, apkBuffer);
  try {
    const { stdout } = await execFile("unzip", ["-l", targetPath], { timeout: 15000 });
    if (!stdout.includes("AndroidManifest.xml")) {
      fs.unlinkSync(targetPath);
      return { ok: false, error: "Uploaded archive is missing AndroidManifest.xml (not a valid installable APK)." };
    }
  } catch (err: any) {
    try {
      if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
    } catch {
      // ignore cleanup error
    }
    return { ok: false, error: err?.message || "Could not verify uploaded APK archive." };
  }

  const statSize = fs.statSync(targetPath).size;
  const artifact: ApkBuildArtifactInfo = {
    buildId: `upload_${Date.now()}`,
    apkFileName: targetName,
    apkSizeBytes: statSize,
    builtAt: Date.now(),
    appVersion: existing.versionName,
    versionCode: existing.versionCode,
    packageId: existing.packageId,
    engine: existing.engine,
    sha256Fingerprint: existing.sha256Fingerprint || undefined,
    appUrl: existing.appUrl,
  };

  const nextCfg: ApkConverterConfig = {
    ...existing,
    externalApkUrl: "",
    lastBuild: artifact,
  };
  nextCfg.publishedRelease = buildPublishedReleaseFromConfig(nextCfg, {
    isPublished: true,
    apkFileName: targetName,
    apkSizeBytes: statSize,
    externalApkUrl: "",
  });

  const saved = saveApkConverterConfig(nextCfg);
  return { ok: true, config: saved, artifact };
}

function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.replace(/^\[|\]$/g, "").toLowerCase();
  if (!net.isIP(clean)) return true;

  if (clean === "::1" || clean === "::" || clean.startsWith("fe80:") || clean.startsWith("fc") || clean.startsWith("fd")) {
    return true;
  }

  const v4Match = clean.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  const targetV4 = v4Match ? v4Match[1] : clean;

  if (net.isIPv4(targetV4)) {
    const parts = targetV4.split(".").map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
  }
  return false;
}

export async function validatePublicHttpsUrl(rawUrl: string): Promise<{ ok: true; url: URL } | { ok: false; error: string }> {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) {
    return { ok: false, error: "Live Website HTTPS URL is required." };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Invalid URL format. Enter a valid https:// URL." };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Only public HTTPS URLs (https://...) can be converted into Android APKs." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "URL must not contain embedded username or password credentials." };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return { ok: false, error: "Localhost or private network hostnames cannot be packaged into a public Android APK." };
  }

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      return { ok: false, error: "Private or loopback IP addresses are blocked." };
    }
    return { ok: true, url: parsed };
  }

  try {
    const records = await dns.lookup(host, { all: true });
    if (!records || records.length === 0) {
      return { ok: false, error: `Domain "${host}" could not be resolved via DNS.` };
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return { ok: false, error: `Domain "${host}" resolves to a private/restricted network IP.` };
      }
    }
  } catch {
    return { ok: false, error: `Domain "${host}" is unreachable or failed DNS lookup.` };
  }

  return { ok: true, url: parsed };
}

export async function verifyCallerAdmin(
  authHeader: string | undefined,
  adminApp: any,
  webApiKey: string
): Promise<{ uid: string; email: string; emailVerified: boolean } | null> {
  const header = String(authHeader || "");
  if (!header.startsWith("Bearer ")) return null;
  const idToken = header.slice(7).trim();
  if (!idToken) return null;

  const tokenHash = crypto.createHash("sha256").update(idToken).digest("hex");
  const cached = verifiedAdminCache.get(tokenHash);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  let uid = "";
  let email = "";
  let emailVerified = false;

  if (adminApp) {
    try {
      const decoded = await getAuth(adminApp).verifyIdToken(idToken);
      if (decoded?.uid) {
        uid = decoded.uid;
        email = String(decoded.email || "").toLowerCase();
        emailVerified = Boolean(decoded.email_verified);
      }
    } catch {
      // Fallback to Firebase Auth REST lookup below
    }
  }

  if (!uid && webApiKey) {
    try {
      const res = await axios.post(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(webApiKey)}`,
        { idToken },
        { headers: { "Content-Type": "application/json" }, timeout: 5000 }
      );
      const userObj = res.data?.users?.[0];
      if (userObj?.localId) {
        uid = String(userObj.localId);
        email = String(userObj.email || "").toLowerCase();
        emailVerified = Boolean(userObj.emailVerified);
      }
    } catch {
      return null;
    }
  }

  if (!uid) return null;

  const fbClientCfg = loadFirebaseClientConfig();
  const restAdminAccess = await fetchAdminAccessConfigViaRest({
    projectId: fbClientCfg.projectId,
    databaseId: fbClientCfg.databaseId,
    idToken,
  });

  let isAdmin = false;
  if (restAdminAccess?.isCustomConfigured) {
    if (restAdminAccess.primaryAdminEmail) {
      isAdmin =
        email === restAdminAccess.primaryAdminEmail &&
        (!restAdminAccess.primaryAdminUid || uid === restAdminAccess.primaryAdminUid);
    } else if (restAdminAccess.primaryAdminUid) {
      isAdmin = uid === restAdminAccess.primaryAdminUid;
    }
  } else {
    isAdmin = uid === ADMIN_PRIMARY_UID || email === ADMIN_PRIMARY_EMAIL;
  }

  if (!isAdmin) return null;

  const result = { uid, email, emailVerified };
  if (verifiedAdminCache.size >= 100) {
    verifiedAdminCache.clear();
  }
  verifiedAdminCache.set(tokenHash, {
    value: result,
    expiresAt: Date.now() + 60_000,
  });
  return result;
}

export function validateAndSanitizeApkInput(
  input: any,
  existing: ApkConverterConfig
): { ok: true; config: ApkConverterConfig } | { ok: false; error: string } {
  const appName = String(input?.appName ?? existing.appName).trim();
  const shortName = String(input?.shortName ?? existing.shortName).trim();
  const description = String(input?.description ?? existing.description).trim();
  const packageId = String(input?.packageId ?? existing.packageId).trim();
  const versionName = String(input?.versionName ?? existing.versionName).trim();
  const versionCodeRaw = Number(input?.versionCode ?? existing.versionCode);
  const appUrlRaw = String(input?.appUrl ?? existing.appUrl).trim().replace(/\/+$/, "");

  if (appName.length < 2 || appName.length > 60) {
    return { ok: false, error: "App Name must be between 2 and 60 characters." };
  }
  if (shortName.length < 2 || shortName.length > 20) {
    return { ok: false, error: "Launcher Short Name must be between 2 and 20 characters." };
  }
  if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,7}$/.test(packageId) || packageId.length > 100) {
    return {
      ok: false,
      error: "Package ID must follow Android format (e.g. com.sheruesports.app).",
    };
  }
  if (!/^\d{1,4}\.\d{1,4}(\.\d{1,4})?(\.\d{1,4})?$/.test(versionName)) {
    return { ok: false, error: "Version Name must look like 1.0.0 or 1.0.0.0." };
  }
  if (!Number.isInteger(versionCodeRaw) || versionCodeRaw < 1 || versionCodeRaw > 2100000000) {
    return { ok: false, error: "Version Code must be a whole integer starting from 1." };
  }

  const themeColor = String(input?.themeColor ?? existing.themeColor).trim();
  const backgroundColor = String(input?.backgroundColor ?? existing.backgroundColor).trim();
  if (!/^#[0-9a-fA-F]{6}$/.test(themeColor) || !/^#[0-9a-fA-F]{6}$/.test(backgroundColor)) {
    return { ok: false, error: "Theme Color and Splash Background Color must be valid 6-digit hex codes (e.g. #07080d)." };
  }

  const engine: ApkEngineMode =
    input?.engine === "webview"
      ? "webview"
      : input?.engine === "twa_customtabs"
        ? "twa_customtabs"
        : existing.engine || "webview";
  const display: ApkDisplayMode =
    input?.display === "fullscreen"
      ? "fullscreen"
      : input?.display === "standalone"
        ? "standalone"
        : existing.display || "standalone";
  const orientation: ApkOrientationMode =
    input?.orientation === "portrait"
      ? "portrait"
      : input?.orientation === "default"
        ? "default"
        : existing.orientation || "default";

  const iconUrl = String(input?.iconUrl ?? existing.iconUrl).trim() || "/app-icon-512.png";
  const maskableIconUrl = String(input?.maskableIconUrl ?? existing.maskableIconUrl).trim() || "/app-icon-maskable.png";
  if (iconUrl.startsWith("data:") || maskableIconUrl.startsWith("data:")) {
    return { ok: false, error: "Icons must be hosted PNG URLs or relative paths (not base64 data URLs)." };
  }

  const splashFadeMsRaw = Number(input?.splashFadeMs ?? existing.splashFadeMs);
  const splashFadeMs = Number.isFinite(splashFadeMsRaw)
    ? Math.max(0, Math.min(3000, Math.round(splashFadeMsRaw)))
    : 250;

  let signingMode: ApkConverterConfig["signingMode"] = "auto";
  if (input?.signingMode === "reuse" || input?.signingMode === "unsigned" || input?.signingMode === "auto") {
    signingMode = input.signingMode;
  } else {
    signingMode = existing.signingMode;
  }

  const rawFp = String(input?.sha256Fingerprint ?? existing.sha256Fingerprint ?? "").trim().toUpperCase();
  if (rawFp && !/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(rawFp)) {
    return {
      ok: false,
      error: "SHA-256 Fingerprint must be 32 colon-separated hex bytes.",
    };
  }

  const sourceType: ApkSourceType =
    input?.sourceType === "uploaded_zip" && existing.uploadedZip?.zipId ? "uploaded_zip" : "url";

  const externalApkUrlRaw = String(input?.externalApkUrl ?? existing.externalApkUrl ?? "").trim();
  if (externalApkUrlRaw && !externalApkUrlRaw.startsWith("https://")) {
    return { ok: false, error: "External Direct APK URL must start with https://" };
  }
  const autoPublishToUsers =
    input?.autoPublishToUsers !== undefined
      ? Boolean(input.autoPublishToUsers)
      : existing.autoPublishToUsers !== false;
  const releaseNotes = String(input?.releaseNotes ?? existing.releaseNotes ?? "").trim().slice(0, 400);

  const config: ApkConverterConfig = {
    appName,
    shortName,
    description: description.slice(0, 300) || existing.description,
    packageId,
    versionName,
    versionCode: versionCodeRaw,
    sourceType,
    uploadedZip: existing.uploadedZip || null,
    appUrl: appUrlRaw,
    engine,
    display,
    orientation,
    themeColor: themeColor.toLowerCase(),
    backgroundColor: backgroundColor.toLowerCase(),
    iconUrl,
    maskableIconUrl,
    enableNotifications: input?.enableNotifications !== undefined ? Boolean(input.enableNotifications) : existing.enableNotifications,
    enableSound: input?.enableSound !== undefined ? Boolean(input.enableSound) : existing.enableSound,
    enableMicrophone: input?.enableMicrophone !== undefined ? Boolean(input.enableMicrophone) : existing.enableMicrophone,
    enableCamera: input?.enableCamera !== undefined ? Boolean(input.enableCamera) : existing.enableCamera,
    enableStorage: input?.enableStorage !== undefined ? Boolean(input.enableStorage) : existing.enableStorage,
    enableLocation: input?.enableLocation !== undefined ? Boolean(input.enableLocation) : existing.enableLocation,
    promptPermissionsOnLaunch:
      input?.promptPermissionsOnLaunch !== undefined
        ? Boolean(input.promptPermissionsOnLaunch)
        : existing.promptPermissionsOnLaunch,
    splashFadeMs,
    signingMode,
    sha256Fingerprint: rawFp,
    autoPublishToUsers,
    externalApkUrl: externalApkUrlRaw,
    releaseNotes,
    publishedRelease: existing.publishedRelease || null,
    updatedAt: Date.now(),
    lastBuild: existing.lastBuild,
  };

  return { ok: true, config };
}

export function buildConverterManifestJson(cfg: ApkConverterConfig) {
  return {
    id: "/",
    name: cfg.appName,
    short_name: cfg.shortName,
    description: cfg.description,
    start_url: "/?source=apk&app_mode=1",
    scope: "/",
    display: "standalone",
    prefer_related_applications: false,
    background_color: cfg.backgroundColor,
    theme_color: cfg.themeColor,
    orientation: "any",
    icons: [
      {
        src: "/pwa-192x192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: cfg.iconUrl.startsWith("/") || cfg.iconUrl.startsWith("https://") ? cfg.iconUrl : "/app-icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src:
          cfg.maskableIconUrl.startsWith("/") || cfg.maskableIconUrl.startsWith("https://")
            ? cfg.maskableIconUrl
            : "/app-icon-maskable.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}

export function buildConverterAssetLinksJson(cfg: ApkConverterConfig) {
  const fp = cfg.sha256Fingerprint || cfg.lastBuild?.sha256Fingerprint || "";
  if (!fp || !cfg.packageId) return [];
  return [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: cfg.packageId,
        sha256_cert_fingerprints: [fp],
      },
    },
  ];
}

function resolveRemoteAssetUrl(baseUrl: string, assetPathOrUrl: string): string {
  try {
    return new URL(assetPathOrUrl, baseUrl).toString();
  } catch {
    return `${baseUrl.replace(/\/+$/, "")}/app-icon-512.png`;
  }
}

function getTargetBaseScope(cfg: ApkConverterConfig): { origin: string; startPath: string; manifestUrl: string } {
  const parsed = new URL(cfg.appUrl);
  const origin = `${parsed.protocol}//${parsed.host}`;
  const cleanPath = parsed.pathname && parsed.pathname !== "/" ? parsed.pathname.replace(/\/+$/, "") : "";
  const isHostedZip = cleanPath.startsWith("/hosted-apps/");
  const basePath = cleanPath ? (isHostedZip ? `${cleanPath}/` : cleanPath) : "/";
  const startPath = parsed.search
    ? `${basePath}${parsed.search}&source=apk&app_mode=1`
    : `${basePath}?source=apk&app_mode=1`;
  const manifestUrl = isHostedZip
    ? new URL(`${cleanPath}/manifest.json`, origin).toString()
    : new URL("/manifest.json", origin).toString();
  return { origin, startPath, manifestUrl };
}

const MAX_SAFE_APK_ICON_BYTES = 600 * 1024;

export async function saveAndOptimizeApkIcon(
  rawBuf: Buffer,
  ext: string,
  uploadsDir: string
): Promise<{ url: string; sizeBytes: number; optimized: boolean }> {
  const token = `${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
  const rawName = `raw_apk_icon_${token}.${ext}`;
  const pngName = `apk_icon_${token}.png`;
  const rawPath = path.resolve(uploadsDir, rawName);
  const pngPath = path.resolve(uploadsDir, pngName);

  if (!rawPath.startsWith(uploadsDir + path.sep) || !pngPath.startsWith(uploadsDir + path.sep)) {
    throw new Error("Invalid icon upload path.");
  }

  fs.writeFileSync(rawPath, rawBuf);
  try {
    await execFile(
      "convert",
      [rawPath, "-auto-orient", "-resize", "512x512^", "-gravity", "center", "-extent", "512x512", "-strip", pngPath],
      { timeout: 15000 }
    );
    if (fs.existsSync(pngPath)) {
      let finalSize = fs.statSync(pngPath).size;
      if (finalSize > MAX_SAFE_APK_ICON_BYTES) {
        const compressedPath = path.resolve(uploadsDir, `apk_icon_opt_${token}.png`);
        await execFile(
          "convert",
          [pngPath, "-define", "png:compression-level=9", "-colors", "256", "-strip", compressedPath],
          { timeout: 15000 }
        ).catch(() => {});
        if (fs.existsSync(compressedPath) && fs.statSync(compressedPath).size > 0) {
          fs.renameSync(compressedPath, pngPath);
          finalSize = fs.statSync(pngPath).size;
        }
      }
      if (finalSize > 0) {
        try {
          fs.unlinkSync(rawPath);
        } catch {
          // ignore temp cleanup failure
        }
        return { url: `/uploads/${pngName}`, sizeBytes: finalSize, optimized: true };
      }
    }
  } catch {
    // Fallback to raw image if ImageMagick convert is unavailable
  }

  const fallbackName = `apk_icon_${token}.${ext}`;
  const fallbackPath = path.resolve(uploadsDir, fallbackName);
  fs.renameSync(rawPath, fallbackPath);
  return { url: `/uploads/${fallbackName}`, sizeBytes: rawBuf.length, optimized: false };
}

async function ensureSafeLocalIconFile(relUrl: string): Promise<boolean> {
  if (!relUrl.startsWith("/uploads/")) return false;
  const relClean = relUrl.replace(/^\/+/, "");
  const uploadsRoot = path.resolve(process.cwd(), "public", "uploads");
  const diskPath = path.resolve(process.cwd(), "public", relClean);
  if (!diskPath.startsWith(uploadsRoot + path.sep) || !fs.existsSync(diskPath)) {
    return false;
  }
  const tmpOptPath = `${diskPath}.tmp512.png`;
  try {
    await execFile(
      "convert",
      [diskPath, "-auto-orient", "-resize", "512x512^", "-gravity", "center", "-extent", "512x512", "-strip", tmpOptPath],
      { timeout: 15000 }
    );
    if (fs.existsSync(tmpOptPath) && fs.statSync(tmpOptPath).size > 0) {
      if (fs.statSync(tmpOptPath).size > MAX_SAFE_APK_ICON_BYTES) {
        await execFile(
          "convert",
          [tmpOptPath, "-define", "png:compression-level=9", "-colors", "256", "-strip", tmpOptPath],
          { timeout: 15000 }
        ).catch(() => {});
      }
      if (fs.statSync(tmpOptPath).size <= MAX_SAFE_APK_ICON_BYTES) {
        fs.renameSync(tmpOptPath, diskPath);
        return true;
      }
    }
  } catch {
    // ignore convert failure
  }
  try {
    if (fs.existsSync(tmpOptPath)) fs.unlinkSync(tmpOptPath);
  } catch {
    // ignore cleanup
  }
  return false;
}

async function preflightTargetWebUrl(
  cfg: ApkConverterConfig
): Promise<
  | { ok: true; iconUrl: string; maskableIconUrl: string; manifestUrl: string; startPath: string; origin: string; iconNote?: string }
  | { ok: false; error: string }
> {
  const urlCheck = await validatePublicHttpsUrl(cfg.appUrl);
  if ("error" in urlCheck) {
    return { ok: false, error: urlCheck.error };
  }

  const { origin, startPath, manifestUrl } = getTargetBaseScope(cfg);
  const iconBase = manifestUrl.endsWith("/manifest.json")
    ? manifestUrl.slice(0, -"manifest.json".length)
    : `${origin}/`;
  let resolvedIconUrl = resolveRemoteAssetUrl(iconBase, cfg.iconUrl);
  let resolvedMaskableUrl = resolveRemoteAssetUrl(iconBase, cfg.maskableIconUrl);
  const fallbackIconUrl = `${origin}/app-icon-512.png`;
  let iconNote: string | undefined;

  const iconCheck = await validatePublicHttpsUrl(resolvedIconUrl);
  if ("error" in iconCheck) {
    return { ok: false, error: `Icon URL blocked: ${iconCheck.error}` };
  }
  const maskCheck = await validatePublicHttpsUrl(resolvedMaskableUrl);
  if ("error" in maskCheck) {
    return { ok: false, error: `Maskable icon URL blocked: ${maskCheck.error}` };
  }

  try {
    const [mRes, iRes] = await Promise.all([
      axios.get(manifestUrl, {
        timeout: 4500,
        maxRedirects: 2,
        validateStatus: () => true,
        headers: { Accept: "application/json" },
      }),
      axios.get(resolvedIconUrl, {
        timeout: 4500,
        maxRedirects: 2,
        responseType: "arraybuffer",
        validateStatus: () => true,
      }),
    ]);

    const manifestCt = String(mRes.headers?.["content-type"] || "").toLowerCase();
    const manifestText = typeof mRes.data === "string" ? mRes.data : "";
    if (
      manifestCt.includes("text/html") &&
      (manifestText.includes("accounts.google.com") || manifestText.includes("ServiceLogin") || origin.includes("ais-dev-"))
    ) {
      return {
        ok: false,
        error: `Preview URL (${origin}) is protected by private login access. Click Publish first to activate the public Live URL, or enter your public HTTPS domain, or use Android Studio Project (.zip) below.`,
      };
    }

    if (mRes.status !== 200 || !mRes.data || typeof mRes.data !== "object") {
      return {
        ok: false,
        error: `Live URL (${manifestUrl}) returned HTTP ${mRes.status}. Confirm the app or uploaded ZIP is published at a public HTTPS URL, or download the Android Studio Project (.zip).`,
      };
    }

    const iconCt = String(iRes.headers?.["content-type"] || "").toLowerCase();
    if (iRes.status !== 200 || !iconCt.includes("image/")) {
      return {
        ok: false,
        error: `App icon at ${resolvedIconUrl} returned HTTP ${iRes.status} (${iconCt || "non-image"}).`,
      };
    }

    const iconBytes = Buffer.isBuffer(iRes.data) ? iRes.data.byteLength : Buffer.byteLength(iRes.data || "");
    if (iconBytes > MAX_SAFE_APK_ICON_BYTES) {
      const optimizedLocally = await ensureSafeLocalIconFile(cfg.iconUrl);
      if (optimizedLocally) {
        iconNote = `Normalized oversized launcher icon (${(iconBytes / (1024 * 1024)).toFixed(2)} MB) to 512x512 PNG for crash-free splash.`;
      } else {
        resolvedIconUrl = fallbackIconUrl;
        resolvedMaskableUrl = fallbackIconUrl;
        iconNote = `Oversized icon (${(iconBytes / (1024 * 1024)).toFixed(2)} MB) replaced with crash-safe 512x512 PNG to prevent Android splash OOM.`;
      }
    }

    if (resolvedMaskableUrl !== resolvedIconUrl) {
      const maskRes = await axios
        .get(resolvedMaskableUrl, {
          timeout: 4000,
          maxRedirects: 2,
          responseType: "arraybuffer",
          validateStatus: () => true,
        })
        .catch(() => null);
      const maskBytes = maskRes?.data
        ? Buffer.isBuffer(maskRes.data)
          ? maskRes.data.byteLength
          : Buffer.byteLength(maskRes.data || "")
        : 0;
      const maskCt = String(maskRes?.headers?.["content-type"] || "").toLowerCase();
      if (!maskRes || maskRes.status !== 200 || !maskCt.includes("image/") || maskBytes > MAX_SAFE_APK_ICON_BYTES) {
        resolvedMaskableUrl = resolvedIconUrl;
      }
    }
  } catch (err: any) {
    return {
      ok: false,
      error: `Could not reach ${origin} (${err?.message || "network timeout"}). Publish your app live first or use the Android Studio Project (.zip).`,
    };
  }

  return {
    ok: true,
    iconUrl: resolvedIconUrl,
    maskableIconUrl: resolvedMaskableUrl,
    manifestUrl,
    startPath,
    origin,
    iconNote,
  };
}

function generateKeystoreSecrets() {
  return {
    alias: "sheru-release-key",
    fullName: "Sheru Esports",
    organization: "Sheru Esports",
    organizationalUnit: "Mobile Arena",
    countryCode: "IN",
    keyPassword: crypto.randomBytes(12).toString("base64url") + "A1!",
    storePassword: crypto.randomBytes(12).toString("base64url") + "B2@",
  };
}

function stopBackgroundPoll(buildId: string) {
  const timer = backgroundPollTimers.get(buildId);
  if (timer) {
    clearInterval(timer);
    backgroundPollTimers.delete(buildId);
  }
}

function scheduleBackgroundPoll(buildId: string) {
  stopBackgroundPoll(buildId);
  const timer = setInterval(() => {
    void refreshCloudJobFromRemote(buildId);
  }, 1200);
  backgroundPollTimers.set(buildId, timer);
  setTimeout(() => {
    void refreshCloudJobFromRemote(buildId);
  }, 500);
}

export async function startApkConversionJob(
  cfg: ApkConverterConfig
): Promise<{ ok: true; job: ApkConvertJobState } | { ok: false; error: string }> {
  const preflight = await preflightTargetWebUrl(cfg);
  if ("error" in preflight) {
    return { ok: false, error: preflight.error };
  }

  const { origin, startPath, manifestUrl } = preflight;

  let cloudSigningMode: "new" | "mine" | "none" = "new";
  let signingBlock: any = {
    file: null,
    ...generateKeystoreSecrets(),
  };

  if (cfg.signingMode === "unsigned") {
    cloudSigningMode = "none";
  } else if (cfg.signingMode === "reuse" && hasSavedApkKeystore()) {
    try {
      const ksBytes = fs.readFileSync(KEYSTORE_PATH);
      const ksMeta = JSON.parse(fs.readFileSync(KEYSTORE_META_PATH, "utf8"));
      cloudSigningMode = "mine";
      signingBlock = {
        file: `data:application/octet-stream;base64,${ksBytes.toString("base64")}`,
        alias: ksMeta.alias,
        fullName: ksMeta.fullName || cfg.appName,
        organization: ksMeta.organization || cfg.appName,
        organizationalUnit: ksMeta.organizationalUnit || "Mobile",
        countryCode: ksMeta.countryCode || "IN",
        keyPassword: ksMeta.keyPassword,
        storePassword: ksMeta.storePassword,
      };
    } catch {
      cloudSigningMode = "new";
    }
  }

  const versionSegments = cfg.versionName.split(".");
  while (versionSegments.length < 3) versionSegments.push("0");
  const normalizedVersion = versionSegments.slice(0, 4).join(".");

  const cloudPayload = {
    additionalTrustedOrigins: [],
    appVersion: normalizedVersion,
    appVersionCode: cfg.versionCode,
    backgroundColor: cfg.backgroundColor,
    display: "standalone",
    enableSiteSettingsShortcut: true,
    enableNotifications: false,
    includeSourceCode: false,
    fallbackType: "webview",
    features: {
      locationDelegation: {
        enabled: false,
      },
      playBilling: {
        enabled: false,
      },
    },
    host: origin,
    iconUrl: preflight.iconUrl,
    launcherName: cfg.shortName,
    name: cfg.appName,
    maskableIconUrl: preflight.maskableIconUrl,
    navigationColor: cfg.themeColor,
    navigationColorDark: cfg.themeColor,
    navigationDividerColor: cfg.themeColor,
    navigationDividerColorDark: cfg.themeColor,
    orientation: "default",
    packageId: cfg.packageId,
    pwaUrl: `${origin}${startPath}`,
    shortcuts: [],
    signingMode: cloudSigningMode,
    signing: signingBlock,
    splashScreenFadeOutDuration: cfg.splashFadeMs,
    startUrl: startPath,
    themeColor: cfg.themeColor,
    themeColorDark: cfg.themeColor,
    webManifestUrl: manifestUrl,
  };

  try {
    const enqueueRes = await axios.post(`${CLOUDAPK_BASE}/enqueuePackageJob`, cloudPayload, {
      headers: {
        "Content-Type": "application/json",
        "platform-identifier": "ServerUI",
        "platform-identifier-version": "1.0.0",
      },
      timeout: 15000,
    });

    const cloudJobId = String(enqueueRes.data?.id || "");
    const accessToken = String(enqueueRes.data?.accessToken || "");
    if (!cloudJobId || !accessToken) {
      return { ok: false, error: "Cloud APK converter did not return a valid build job ID." };
    }

    const buildId = `apk_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    cloudAccessTokens.set(buildId, accessToken);

    const enabledPerms = [
      cfg.enableNotifications && "Notifications",
      cfg.enableSound && "Sound/Audio",
      cfg.enableMicrophone && "Microphone",
      cfg.enableCamera && "Camera",
      cfg.enableStorage && "Storage/Media",
      cfg.enableLocation && "Location",
    ].filter(Boolean) as string[];

    const initialLogs = [
      `Target verified (${cfg.sourceType === "uploaded_zip" ? "Uploaded Project ZIP" : "Live URL"}): ${origin}${startPath.split("?")[0]}`,
      `Packaging ${cfg.packageId} v${cfg.versionName} (Play-Ready Native Android TWA Shell + AssetLinks Verification)`,
      `Direct App Permissions: ${enabledPerms.length > 0 ? enabledPerms.join(", ") : "Standard Internet"}`,
    ];
    if (preflight.iconNote) {
      initialLogs.push(preflight.iconNote);
    }

    const job: ApkConvertJobState = {
      buildId,
      cloudJobId,
      status: "enqueued",
      progress: 18,
      logs: initialLogs,
      startedAt: Date.now(),
      configSnapshot: cfg,
    };

    if (cloudSigningMode === "new") {
      cloudAccessTokens.set(`${buildId}:ksMeta`, JSON.stringify(signingBlock));
    }

    activeConvertJobs.set(buildId, job);
    scheduleBackgroundPoll(buildId);
    return { ok: true, job };
  } catch (err: any) {
    const detail = err?.response?.data?.message || err?.response?.data || err?.message || "APK converter queue failed";
    return { ok: false, error: `APK Convert Queue Error: ${String(detail).slice(0, 220)}` };
  }
}

function findFilesRecursive(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...findFilesRecursive(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

async function finalizeCompletedApkBuild(job: ApkConvertJobState, accessToken: string): Promise<void> {
  if (job.status === "completed" || job.status === "failed" || finalizingJobs.has(job.buildId)) return;
  finalizingJobs.add(job.buildId);
  stopBackgroundPoll(job.buildId);
  job.status = "processing";
  job.progress = Math.max(job.progress, 86);
  job.logs.push("Downloading & verifying compiled APK signature...");

  const tempDir = path.resolve(DATA_DIR, `tmp_${job.buildId}`);
  const zipPath = path.join(tempDir, "package.zip");
  const extractDir = path.join(tempDir, "extracted");

  try {
    fs.mkdirSync(extractDir, { recursive: true });
    const zipRes = await axios.get(`${CLOUDAPK_BASE}/downloadPackageZip?id=${encodeURIComponent(job.cloudJobId)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      responseType: "arraybuffer",
      timeout: 60000,
    });

    job.progress = 93;
    fs.writeFileSync(zipPath, Buffer.from(zipRes.data));
    await execFile("unzip", ["-o", zipPath, "-d", extractDir], { timeout: 25000 });

    const allFiles = findFilesRecursive(extractDir);
    const signedApk = allFiles.find((f) => /signed\.apk$/i.test(f)) || allFiles.find((f) => /\.apk$/i.test(f));
    if (!signedApk) {
      throw new Error("Converted archive did not contain an .apk file.");
    }

    const fd = fs.openSync(signedApk, "r");
    const magic = Buffer.alloc(4);
    fs.readSync(fd, magic, 0, 4, 0);
    fs.closeSync(fd);
    if (magic[0] !== 0x50 || magic[1] !== 0x4b || magic[2] !== 0x03 || magic[3] !== 0x04) {
      throw new Error("Generated APK failed ZIP/APK integrity header check.");
    }

    const { stdout: apkListOut } = await execFile("unzip", ["-l", signedApk], { timeout: 15000 });
    if (!apkListOut.includes("AndroidManifest.xml")) {
      throw new Error("Generated APK is missing AndroidManifest.xml.");
    }

    const slug =
      job.configSnapshot.shortName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "sheruesports";
    const safeVersion = job.configSnapshot.versionName.replace(/[^0-9.]/g, "");
    const apkFileName = `${slug}-v${safeVersion}-code${job.configSnapshot.versionCode}.apk`;
    const buildsDir = getConvertedApksDir();
    const targetApkPath = path.join(buildsDir, apkFileName);
    fs.copyFileSync(signedApk, targetApkPath);
    const apkSizeBytes = fs.statSync(targetApkPath).size;

    let aabFileName: string | undefined;
    const aabFile = allFiles.find((f) => /\.aab$/i.test(f));
    if (aabFile) {
      aabFileName = `${slug}-v${safeVersion}-code${job.configSnapshot.versionCode}.aab`;
      fs.copyFileSync(aabFile, path.join(buildsDir, aabFileName));
    }

    let extractedSha256 = job.configSnapshot.sha256Fingerprint || "";
    const assetLinksFile = allFiles.find((f) => path.basename(f).toLowerCase() === "assetlinks.json");
    if (assetLinksFile) {
      try {
        const parsedAsset = JSON.parse(fs.readFileSync(assetLinksFile, "utf8"));
        const firstEntry = Array.isArray(parsedAsset) ? parsedAsset[0] : parsedAsset;
        const fp = firstEntry?.target?.sha256_cert_fingerprints?.[0];
        if (typeof fp === "string" && /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/i.test(fp.trim())) {
          extractedSha256 = fp.trim().toUpperCase();
        }
      } catch {
        // Ignore malformed assetlinks
      }
    }

    const keystoreFile = allFiles.find((f) => /\.(keystore|jks)$/i.test(f));
    const ksMetaJson = cloudAccessTokens.get(`${job.buildId}:ksMeta`);
    if (keystoreFile && ksMetaJson) {
      try {
        fs.copyFileSync(keystoreFile, KEYSTORE_PATH);
        fs.writeFileSync(KEYSTORE_META_PATH, ksMetaJson, "utf8");
      } catch {
        // Non-fatal
      }
    }

    const result: ApkBuildArtifactInfo = {
      buildId: job.buildId,
      apkFileName,
      aabFileName,
      apkSizeBytes,
      builtAt: Date.now(),
      appVersion: job.configSnapshot.versionName,
      versionCode: job.configSnapshot.versionCode,
      packageId: job.configSnapshot.packageId,
      engine: job.configSnapshot.engine,
      sha256Fingerprint: extractedSha256 || undefined,
      appUrl: job.configSnapshot.appUrl,
    };

    const currentCfg = loadApkConverterConfig();
    const mergedCfg: ApkConverterConfig = {
      ...currentCfg,
      ...job.configSnapshot,
      sha256Fingerprint: extractedSha256 || currentCfg.sha256Fingerprint,
      lastBuild: result,
    };
    if (mergedCfg.autoPublishToUsers !== false) {
      mergedCfg.publishedRelease = buildPublishedReleaseFromConfig(mergedCfg, {
        isPublished: true,
        apkFileName,
        apkSizeBytes,
        sha256Fingerprint: extractedSha256 || undefined,
      });
    }
    saveApkConverterConfig(mergedCfg);

    job.result = result;
    job.status = "completed";
    job.progress = 100;
    job.finishedAt = Date.now();
    job.logs.push(
      `APK ready (${(apkSizeBytes / (1024 * 1024)).toFixed(2)} MB): ${apkFileName}${
        mergedCfg.publishedRelease?.isPublished ? " · Auto-published to Official Download Portal" : ""
      }`
    );
  } catch (err: any) {
    job.status = "failed";
    job.progress = 100;
    job.finishedAt = Date.now();
    job.error = err?.message || "Failed to verify converted APK.";
    job.logs.push(`Error: ${job.error}`);
  } finally {
    finalizingJobs.delete(job.buildId);
    cloudAccessTokens.delete(job.buildId);
    cloudAccessTokens.delete(`${job.buildId}:ksMeta`);
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error
    }
  }
}

async function refreshCloudJobFromRemote(buildId: string): Promise<void> {
  const job = activeConvertJobs.get(buildId);
  if (!job || job.status === "completed" || job.status === "failed" || job.status === "processing") {
    stopBackgroundPoll(buildId);
    return;
  }

  const accessToken = cloudAccessTokens.get(buildId);
  if (!accessToken) {
    job.status = "failed";
    job.error = "Build session token expired. Please start a new APK conversion.";
    stopBackgroundPoll(buildId);
    return;
  }

  try {
    const statusRes = await axios.get(`${CLOUDAPK_BASE}/getPackageJob?id=${encodeURIComponent(job.cloudJobId)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      timeout: 15000,
    });

    const data = statusRes.data || {};
    const remoteStatus = String(data.status || "");
    if (Array.isArray(data.logs)) {
      for (const line of data.logs) {
        const str = String(line || "").trim();
        if (str && !job.logs.includes(str)) {
          job.logs.push(str);
        }
      }
    }

    const elapsedSec = Math.max(0, (Date.now() - job.startedAt) / 1000);
    if (remoteStatus === "Enqueued") {
      job.status = "enqueued";
      job.progress = Math.min(42, Math.max(job.progress, Math.round(18 + elapsedSec * 1.4)));
    } else if (remoteStatus === "InProgress") {
      job.status = "building";
      const timeCurve = Math.round(38 + Math.min(44, elapsedSec * 1.25));
      const logBonus = Math.min(44, job.logs.length * 4);
      job.progress = Math.min(84, Math.max(job.progress, Math.max(timeCurve, 35 + logBonus)));
    } else if (remoteStatus === "Completed") {
      void finalizeCompletedApkBuild(job, accessToken);
    } else if (remoteStatus === "Failed") {
      job.status = "failed";
      job.progress = 100;
      job.finishedAt = Date.now();
      job.error = "Cloud APK compiler returned Failed. Confirm the target URL is publicly reachable or export the Android Studio Project (.zip).";
      stopBackgroundPoll(buildId);
      cloudAccessTokens.delete(buildId);
      cloudAccessTokens.delete(`${buildId}:ksMeta`);
    }
  } catch (err: any) {
    if (Date.now() - job.startedAt > 6 * 60 * 1000) {
      job.status = "failed";
      job.error = err?.message || "Conversion timed out.";
      stopBackgroundPoll(buildId);
      cloudAccessTokens.delete(buildId);
      cloudAccessTokens.delete(`${buildId}:ksMeta`);
    }
  }
}

export async function pollApkConvertJob(buildId: string): Promise<ApkConvertJobState | null> {
  const job = activeConvertJobs.get(buildId);
  if (!job) return null;

  if (job.status === "enqueued" || job.status === "building") {
    const elapsedSec = Math.max(0, (Date.now() - job.startedAt) / 1000);
    const floorCap = job.status === "enqueued" ? 42 : 84;
    const smoothFloor = Math.min(floorCap, Math.round(18 + elapsedSec * 1.3));
    if (smoothFloor > job.progress) {
      job.progress = smoothFloor;
    }
  }

  return job;
}

// ============================================================================
// Uploaded Project ZIP Extraction, Live Hosting & Metadata Inspection
// ============================================================================
export function getHostedZipWebDir(zipId: string): string | null {
  if (!zipId || !/^[a-zA-Z0-9_-]{4,64}$/.test(zipId)) return null;
  const resolved = path.resolve(HOSTED_ZIPS_DIR, zipId, "web");
  if (!resolved.startsWith(HOSTED_ZIPS_DIR + path.sep)) return null;
  return resolved;
}

export function clearUploadedProjectZip(detectedOrigin?: string): ApkConverterConfig {
  const current = loadApkConverterConfig(detectedOrigin);
  if (current.uploadedZip?.zipId) {
    const folder = path.resolve(HOSTED_ZIPS_DIR, current.uploadedZip.zipId);
    if (folder.startsWith(HOSTED_ZIPS_DIR + path.sep)) {
      try {
        fs.rmSync(folder, { recursive: true, force: true });
      } catch {
        // ignore cleanup failure
      }
    }
  }
  const updated: ApkConverterConfig = {
    ...current,
    sourceType: "url",
    uploadedZip: null,
    appUrl: resolveDefaultLiveUrl(detectedOrigin),
  };
  return saveApkConverterConfig(updated);
}

function copyDirRecursiveSafe(srcRoot: string, destRoot: string): { fileCount: number; totalBytes: number } {
  let fileCount = 0;
  let totalBytes = 0;
  fs.mkdirSync(destRoot, { recursive: true });

  for (const entry of fs.readdirSync(srcRoot, { withFileTypes: true })) {
    if (entry.isSymbolicLink() || entry.name === "__MACOSX" || entry.name === ".DS_Store") continue;
    const srcPath = path.join(srcRoot, entry.name);
    const destPath = path.join(destRoot, entry.name);
    if (!destPath.startsWith(destRoot + path.sep)) continue;

    if (entry.isDirectory()) {
      const sub = copyDirRecursiveSafe(srcPath, destPath);
      fileCount += sub.fileCount;
      totalBytes += sub.totalBytes;
    } else if (entry.isFile()) {
      if (fileCount > 2500) {
        throw new Error("Project ZIP exceeds maximum limit of 2,500 files.");
      }
      const st = fs.statSync(srcPath);
      totalBytes += st.size;
      if (totalBytes > 160 * 1024 * 1024) {
        throw new Error("Extracted project exceeds 160 MB safety limit.");
      }
      fs.copyFileSync(srcPath, destPath);
      fileCount += 1;
    }
  }
  return { fileCount, totalBytes };
}

function detectWebRootFolder(extractRoot: string): {
  kind: UploadedProjectKind;
  webRoot?: string;
  androidRoot?: string;
} {
  const topEntries = fs
    .readdirSync(extractRoot, { withFileTypes: true })
    .filter((e) => e.name !== "__MACOSX" && e.name !== ".DS_Store");

  const searchRoot =
    topEntries.length === 1 && topEntries[0].isDirectory()
      ? path.join(extractRoot, topEntries[0].name)
      : extractRoot;

  if (
    fs.existsSync(path.join(searchRoot, "app", "src", "main", "AndroidManifest.xml")) ||
    fs.existsSync(path.join(searchRoot, "AndroidManifest.xml"))
  ) {
    return { kind: "android_project", androidRoot: searchRoot };
  }

  for (const sub of ["dist", "build", "out", "www", "public"]) {
    const candidate = path.join(searchRoot, sub);
    if (fs.existsSync(path.join(candidate, "index.html"))) {
      return { kind: "web_build", webRoot: candidate };
    }
  }

  const rootIndex = path.join(searchRoot, "index.html");
  if (fs.existsSync(rootIndex)) {
    const html = fs.readFileSync(rootIndex, "utf8");
    const hasSrcTsxScript = /<script[^>]+src=["'][^"']*\/src\/[^"']+\.(tsx?|jsx)["']/i.test(html);
    if (hasSrcTsxScript && fs.existsSync(path.join(searchRoot, "package.json"))) {
      return { kind: "web_source_unbuilt", webRoot: searchRoot };
    }
    return { kind: "web_build", webRoot: searchRoot };
  }

  return { kind: "web_build" };
}

function rewriteRootRelativeAssetsInHtml(webDir: string, previewPrefix: string): { detectedTitle?: string; iconFile?: string } {
  const indexPath = path.join(webDir, "index.html");
  let detectedTitle: string | undefined;
  let iconFile: string | undefined;

  if (fs.existsSync(indexPath)) {
    let html = fs.readFileSync(indexPath, "utf8");
    const titleMatch = html.match(/<title[^>]*>([^<]{2,60})<\/title>/i);
    if (titleMatch?.[1]) {
      detectedTitle = titleMatch[1].trim();
    }

    html = html.replace(/(href|src)=(["'])\/(?!\/)([^"']+)\2/gi, (full, attr, quote, relPath) => {
      const cleanRel = relPath.split(/[?#]/)[0];
      const diskCandidate = path.join(webDir, cleanRel);
      if (cleanRel && fs.existsSync(diskCandidate)) {
        return `${attr}=${quote}${previewPrefix}/${relPath}${quote}`;
      }
      return full;
    });

    if (!html.includes(`manifest.json`)) {
      html = html.replace(
        /<\/head>/i,
        `  <link rel="manifest" href="${previewPrefix}/manifest.json" />\n</head>`
      );
    }

    fs.writeFileSync(indexPath, html, "utf8");
  }

  const all = findFilesRecursive(webDir);
  const pngCandidate =
    all.find((f) => /(512|icon-512|app-icon|ic_launcher)\.png$/i.test(f)) ||
    all.find((f) => /(192|apple-touch-icon|logo|favicon).*\.png$/i.test(f)) ||
    all.find((f) => /\.png$/i.test(f));

  if (pngCandidate) {
    iconFile = path.relative(webDir, pngCandidate).replace(/\\/g, "/");
  }

  return { detectedTitle, iconFile };
}

function finalizeExtractedWebRoot(
  zipId: string,
  webRootDir: string,
  originalFileName: string,
  detectedOrigin?: string
): { config: ApkConverterConfig; uploadInfo: UploadedZipInfo } {
  const oldCfg = loadApkConverterConfig(detectedOrigin);
  if (oldCfg.uploadedZip?.zipId) {
    const oldFolder = path.resolve(HOSTED_ZIPS_DIR, oldCfg.uploadedZip.zipId);
    if (oldFolder.startsWith(HOSTED_ZIPS_DIR + path.sep)) {
      fs.rmSync(oldFolder, { recursive: true, force: true });
    }
  }

  const targetRoot = path.join(HOSTED_ZIPS_DIR, zipId);
  const targetWebDir = path.join(targetRoot, "web");
  const { fileCount, totalBytes } = copyDirRecursiveSafe(webRootDir, targetWebDir);

  const previewPath = `/hosted-apps/${zipId}`;
  const { detectedTitle, iconFile } = rewriteRootRelativeAssetsInHtml(targetWebDir, previewPath);

  const defaultIconDisk = path.resolve(process.cwd(), "public", "app-icon-512.png");
  const hostedIconPath = path.join(targetWebDir, "app-icon-512.png");
  if (!fs.existsSync(hostedIconPath)) {
    if (iconFile && fs.existsSync(path.join(targetWebDir, iconFile))) {
      fs.copyFileSync(path.join(targetWebDir, iconFile), hostedIconPath);
    } else if (fs.existsSync(defaultIconDisk)) {
      fs.copyFileSync(defaultIconDisk, hostedIconPath);
    }
  }

  const origin = resolveDefaultLiveUrl(detectedOrigin);
  const liveUrl = `${origin}${previewPath}/`;

  const cleanName = detectedTitle || oldCfg.appName;
  const cleanShort = cleanName.replace(/\s+/g, "").slice(0, 16) || oldCfg.shortName;

  const uploadInfo: UploadedZipInfo = {
    zipId,
    fileName: path.basename(originalFileName || "project.zip"),
    projectKind: "web_build",
    fileCount,
    totalBytes,
    previewPath: `${previewPath}/`,
    liveUrl,
    detectedAppName: detectedTitle,
    uploadedAt: Date.now(),
  };

  const nextCfg: ApkConverterConfig = {
    ...oldCfg,
    appName: cleanName,
    shortName: cleanShort,
    sourceType: "uploaded_zip",
    uploadedZip: uploadInfo,
    appUrl: liveUrl.replace(/\/+$/, ""),
    iconUrl: `${previewPath}/app-icon-512.png`,
    maskableIconUrl: `${previewPath}/app-icon-512.png`,
  };

  fs.writeFileSync(
    path.join(targetWebDir, "manifest.json"),
    JSON.stringify(buildHostedZipManifestJson(zipId, nextCfg), null, 2),
    "utf8"
  );

  const saved = saveApkConverterConfig(nextCfg);
  return { config: saved, uploadInfo };
}

function buildLightweightEsbuildRunnerScript(): string {
  return `
const fs = require("fs");
const path = require("path");
const { createRequire } = require("module");

(async () => {
  const sourceRoot = process.cwd();
  const outDir = path.resolve(sourceRoot, process.argv[1]);
  const reqLocal = createRequire(path.join(sourceRoot, "package.json"));
  const hostDir = process.env.HOST_APP_DIR || sourceRoot;
  const reqHost = createRequire(path.join(hostDir, "package.json"));
  const loadPkg = (name) => {
    try { return reqLocal(name); } catch { return reqHost(name); }
  };
  const esbuild = loadPkg("esbuild");

  const indexPath = path.join(sourceRoot, "index.html");
  let html = fs.existsSync(indexPath)
    ? fs.readFileSync(indexPath, "utf8")
    : '<!doctype html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>';

  const scriptTags = html.match(/<script\\b[^>]*>\\s*<\\/script>/gi) || [];
  let matchedScriptTag = "";
  let entryRel = "";
  for (const tag of scriptTags) {
    if (/type=["']module["']/i.test(tag)) {
      const srcM = tag.match(/src=["']([^"']+)["']/i);
      if (srcM && srcM[1]) {
        matchedScriptTag = tag;
        entryRel = srcM[1].replace(/^\\.?\\//, "");
        break;
      }
    }
  }
  if (!entryRel || !fs.existsSync(path.join(sourceRoot, entryRel))) {
    const fallbacks = ["src/main.tsx", "src/main.ts", "src/main.jsx", "src/main.js", "src/index.tsx", "src/index.jsx", "index.tsx"];
    entryRel = fallbacks.find((f) => fs.existsSync(path.join(sourceRoot, f))) || "";
  }
  if (!entryRel) {
    throw new Error("Could not find entry TypeScript/React file (e.g. src/main.tsx).");
  }

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(outDir, "assets"), { recursive: true });

  const publicDir = path.join(sourceRoot, "public");
  if (fs.existsSync(publicDir)) {
    fs.cpSync(publicDir, outDir, { recursive: true, force: true });
  }

  let builtCssRel = "";
  const cssCandidates = ["src/index.css", "src/styles.css", "src/globals.css", "src/App.css", "index.css"]
    .map((f) => path.join(sourceRoot, f))
    .filter((f) => fs.existsSync(f));

  if (cssCandidates.length > 0) {
    const primaryCss = cssCandidates[0];
    const rawCss = fs.readFileSync(primaryCss, "utf8");
    const usesTailwind = rawCss.includes("tailwindcss") || rawCss.includes("@tailwind");
    if (usesTailwind) {
      try {
        const { compile } = loadPkg("@tailwindcss/node");
        const { Scanner } = loadPkg("@tailwindcss/oxide");
        const compiled = await compile(rawCss, {
          base: path.dirname(primaryCss),
          onDependency: () => {},
        });
        const scanSources = [{ base: sourceRoot, pattern: "index.html", negated: false }];
        if (fs.existsSync(path.join(sourceRoot, "src"))) {
          scanSources.push({ base: path.join(sourceRoot, "src"), pattern: "**/*", negated: false });
        }
        const scanner = new Scanner({ sources: scanSources });
        const builtCss = compiled.build(scanner.scan());
        fs.writeFileSync(path.join(outDir, "assets", "app.css"), builtCss, "utf8");
        builtCssRel = "./assets/app.css";
      } catch {
        await esbuild.build({
          entryPoints: [primaryCss],
          bundle: true,
          minify: true,
          outfile: path.join(outDir, "assets", "app.css"),
          logLevel: "silent",
        });
        if (fs.existsSync(path.join(outDir, "assets", "app.css"))) {
          builtCssRel = "./assets/app.css";
        }
      }
    } else {
      await esbuild.build({
        entryPoints: [primaryCss],
        bundle: true,
        minify: true,
        outfile: path.join(outDir, "assets", "app.css"),
        logLevel: "silent",
      });
      if (fs.existsSync(path.join(outDir, "assets", "app.css"))) {
        builtCssRel = "./assets/app.css";
      }
    }
  }

  const defineEnv = {
    "process.env.NODE_ENV": '"production"',
    "process.env.GEMINI_API_KEY": JSON.stringify(process.env.GEMINI_API_KEY || ""),
    "import.meta.env": JSON.stringify({
      MODE: "production",
      DEV: false,
      PROD: true,
      SSR: false,
      BASE_URL: "./",
    }),
    "import.meta.env.MODE": '"production"',
    "import.meta.env.DEV": "false",
    "import.meta.env.PROD": "true",
    "import.meta.env.SSR": "false",
    "import.meta.env.BASE_URL": '"./"',
  };

  const result = await esbuild.build({
    entryPoints: [path.join(sourceRoot, entryRel)],
    bundle: true,
    outdir: path.join(outDir, "assets"),
    entryNames: "[name]-[hash]",
    chunkNames: "[name]-[hash]",
    assetNames: "[name]-[hash]",
    format: "esm",
    splitting: true,
    minify: true,
    metafile: true,
    jsx: "automatic",
    define: defineEnv,
    loader: {
      ".png": "file",
      ".jpg": "file",
      ".jpeg": "file",
      ".svg": "file",
      ".webp": "file",
      ".gif": "file",
      ".woff": "file",
      ".woff2": "file",
      ".ttf": "file",
      ".json": "json",
    },
    plugins: [
      {
        name: "apk-zip-fast-bundler",
        setup(build) {
          build.onResolve({ filter: /^virtual:pwa-register/ }, () => ({
            path: "virtual-pwa-register",
            namespace: "pwa-shim",
          }));
          build.onLoad({ filter: /.*/, namespace: "pwa-shim" }, () => ({
            contents: "export function registerSW() { return function updateSW() {}; }",
            loader: "js",
          }));
          build.onResolve({ filter: /^@\\// }, (args) => {
            const sub = args.path.slice(2);
            const rootCandidate = path.resolve(sourceRoot, sub);
            if (
              fs.existsSync(rootCandidate) ||
              fs.existsSync(rootCandidate + ".ts") ||
              fs.existsSync(rootCandidate + ".tsx") ||
              fs.existsSync(rootCandidate + ".js") ||
              fs.existsSync(rootCandidate + ".jsx")
            ) {
              return { path: rootCandidate };
            }
            const srcCandidate = path.resolve(sourceRoot, "src", sub);
            return { path: fs.existsSync(srcCandidate) ? srcCandidate : rootCandidate };
          });
          if (builtCssRel) {
            build.onResolve({ filter: /\\.css$/ }, () => ({
              path: "bundled-css-noop",
              namespace: "css-skip",
            }));
            build.onLoad({ filter: /.*/, namespace: "css-skip" }, () => ({
              contents: "",
              loader: "js",
            }));
          }
        },
      },
    ],
  });

  let entryJsRel = "";
  const outputs = result.metafile?.outputs || {};
  for (const [outKey, meta] of Object.entries(outputs)) {
    if (meta && meta.entryPoint && outKey.endsWith(".js")) {
      entryJsRel = "./" + path.relative(outDir, path.resolve(sourceRoot, outKey)).replace(/\\\\/g, "/");
      break;
    }
  }
  if (!entryJsRel) {
    throw new Error("Bundler did not emit an entry JS file.");
  }

  let outHtml = html;
  if (matchedScriptTag) {
    outHtml = outHtml.replace(matchedScriptTag, '<script type="module" src="' + entryJsRel + '"></script>');
  } else {
    outHtml = outHtml.replace(/<\\/body>/i, '  <script type="module" src="' + entryJsRel + '"></script>\\n</body>');
  }
  if (builtCssRel) {
    outHtml = outHtml.replace(/<\\/head>/i, '  <link rel="stylesheet" href="' + builtCssRel + '" />\\n</head>');
  }

  fs.writeFileSync(path.join(outDir, "index.html"), outHtml, "utf8");
  console.log(JSON.stringify({ ok: true, entryJsRel, builtCssRel }));
})().catch((err) => {
  console.error(err?.stack || err?.message || String(err));
  process.exit(1);
});
`.trim();
}

async function compileAndHostSourceZip(
  job: ZipUploadBuildJobState,
  stageDir: string,
  sourceRoot: string,
  detectedOrigin?: string
): Promise<void> {
  const nmPath = path.join(sourceRoot, "node_modules");
  const rootNmPath = path.join(process.cwd(), "node_modules");
  const progressPulse = setInterval(() => {
    if (job.status !== "building") return;
    if (job.progress < 88) {
      job.progress = Math.min(88, job.progress + 5);
    }
  }, 550);

  try {
    const pkgJsonPath = path.join(sourceRoot, "package.json");
    const pkg = fs.existsSync(pkgJsonPath) ? JSON.parse(fs.readFileSync(pkgJsonPath, "utf8")) : {};
    const deps = Object.keys(pkg.dependencies || {});
    const devDeps = Object.keys(pkg.devDependencies || {}).filter((name) => !name.startsWith("@types/"));
    const requiredPkgs = Array.from(new Set([...deps, ...devDeps]));

    const missingPkgs = requiredPkgs.filter((name) => !fs.existsSync(path.join(rootNmPath, name)));

    if (!fs.existsSync(nmPath)) {
      if (missingPkgs.length === 0 && fs.existsSync(rootNmPath)) {
        fs.symlinkSync(rootNmPath, nmPath, "dir");
        job.progress = 45;
        job.logs.push("Linked shared runtime dependencies instantly.");
      } else {
        job.progress = 34;
        job.logs.push(`Installing ${missingPkgs.length} project package(s) cleanly...`);
        await execFile("npm", ["install", "--no-audit", "--no-fund", "--prefer-offline", "--loglevel=error"], {
          cwd: sourceRoot,
          timeout: 120000,
        });
        job.progress = 58;
        job.logs.push("Dependencies installed.");
      }
    }

    const aistudioShots = path.join(sourceRoot, "public", "assets", "aistudio");
    if (fs.existsSync(aistudioShots)) {
      try {
        for (const f of fs.readdirSync(aistudioShots)) {
          if (/^Screenshot_/i.test(f)) {
            fs.rmSync(path.join(aistudioShots, f), { recursive: true, force: true });
          }
        }
      } catch {
        // non-fatal
      }
    }

    const outDirName = "dist_apk_build";
    const outDirPath = path.join(sourceRoot, outDirName);
    const esbuildAvailable =
      fs.existsSync(path.join(nmPath, "esbuild")) || fs.existsSync(path.join(rootNmPath, "esbuild"));

    job.progress = Math.max(job.progress, 62);
    job.logs.push("Compiling TypeScript & React bundle (fast low-RAM compiler)...");

    let compiledWithEsbuild = false;
    if (esbuildAvailable) {
      try {
        const runnerScript = buildLightweightEsbuildRunnerScript();
        await execFile("node", ["--max-old-space-size=224", "-e", runnerScript, outDirName], {
          cwd: sourceRoot,
          env: { ...process.env, NODE_ENV: "production", HOST_APP_DIR: process.cwd() },
          timeout: 60000,
        });
        compiledWithEsbuild = fs.existsSync(path.join(outDirPath, "index.html"));
      } catch (fastErr: any) {
        console.warn("[ApkConverter] Fast esbuild ZIP build fallback triggered:", fastErr?.stderr || fastErr?.message);
      }
    }

    if (!compiledWithEsbuild) {
      const viteBinLocal = path.join(nmPath, "vite", "bin", "vite.js");
      const viteBinRoot = path.join(rootNmPath, "vite", "bin", "vite.js");
      job.logs.push("Running standard Vite/build script...");
      if (fs.existsSync(viteBinLocal) || fs.existsSync(viteBinRoot)) {
        const bin = fs.existsSync(viteBinLocal) ? viteBinLocal : viteBinRoot;
        await execFile("node", ["--max-old-space-size=256", bin, "build", "--base=./", "--outDir", outDirName], {
          cwd: sourceRoot,
          env: { ...process.env, NODE_ENV: "production" },
          timeout: 120000,
        });
      } else if (pkg?.scripts?.build) {
        await execFile("npm", ["run", "build"], {
          cwd: sourceRoot,
          env: { ...process.env, NODE_ENV: "production", NODE_OPTIONS: "--max-old-space-size=256" },
          timeout: 120000,
        });
      } else {
        throw new Error("No esbuild, Vite, or build script found inside package.json.");
      }
    }

    let builtWebDir = outDirPath;
    if (!fs.existsSync(path.join(builtWebDir, "index.html"))) {
      for (const candidateName of ["dist", "build", "out", "www"]) {
        const candidate = path.join(sourceRoot, candidateName);
        if (fs.existsSync(path.join(candidate, "index.html"))) {
          builtWebDir = candidate;
          break;
        }
      }
    }

    if (!fs.existsSync(path.join(builtWebDir, "index.html"))) {
      throw new Error("Project compiled but did not generate index.html.");
    }

    job.progress = 92;
    job.logs.push("Packaging compiled bundle, manifest & direct permissions...");

    const { config, uploadInfo } = finalizeExtractedWebRoot(job.zipId, builtWebDir, job.fileName, detectedOrigin);
    job.config = config;
    job.uploadInfo = uploadInfo;
    job.status = "completed";
    job.progress = 100;
    job.finishedAt = Date.now();
    job.logs.push(`Compiled & hosted live (${uploadInfo.fileCount} files, ${(uploadInfo.totalBytes / (1024 * 1024)).toFixed(2)} MB).`);
  } catch (err: any) {
    const rawDetail = String(err?.stderr || err?.message || "Failed to compile uploaded project ZIP.");
    job.status = "failed";
    job.progress = 100;
    job.finishedAt = Date.now();
    job.error = rawDetail.slice(0, 320);
    job.logs.push(`Build failed: ${job.error}`);
  } finally {
    clearInterval(progressPulse);
    try {
      if (fs.existsSync(nmPath) && fs.lstatSync(nmPath).isSymbolicLink()) {
        fs.unlinkSync(nmPath);
      }
    } catch {
      // ignore symlink cleanup error
    }
    try {
      fs.rmSync(stageDir, { recursive: true, force: true });
    } catch {
      // ignore stage cleanup error
    }
  }
}

export function getZipUploadJobStatus(zipJobId: string): ZipUploadBuildJobState | null {
  return activeZipJobs.get(zipJobId) || null;
}

export async function startZipProjectUploadJob(
  zipBuffer: Buffer,
  originalFileName: string,
  detectedOrigin?: string
): Promise<{ ok: true; job: ZipUploadBuildJobState } | { ok: false; error: string }> {
  ensureDirectories();

  if (!zipBuffer || zipBuffer.length < 22) {
    return { ok: false, error: "Uploaded file is empty or too small to be a valid ZIP archive." };
  }
  if (zipBuffer[0] !== 0x50 || zipBuffer[1] !== 0x4b) {
    return { ok: false, error: "Invalid file format. Please upload a valid .zip project archive." };
  }
  if (zipBuffer.length > 85 * 1024 * 1024) {
    return { ok: false, error: "ZIP archive exceeds the 85 MB upload limit." };
  }

  const zipId = `zip_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
  const zipJobId = `zipjob_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  const stageDir = path.join(DATA_DIR, `stage_${zipId}`);
  const tempZipPath = path.join(stageDir, "upload.zip");
  const extractDir = path.join(stageDir, "extracted");

  try {
    fs.mkdirSync(extractDir, { recursive: true });
    fs.writeFileSync(tempZipPath, zipBuffer);

    await execFile("unzip", ["-oq", tempZipPath, "-d", extractDir], { timeout: 30000 });

    const detected = detectWebRootFolder(extractDir);
    if (detected.kind === "web_source_unbuilt" && detected.webRoot) {
      const job: ZipUploadBuildJobState = {
        zipJobId,
        zipId,
        fileName: path.basename(originalFileName || "project.zip"),
        status: "building",
        progress: 22,
        logs: [
          "Raw TypeScript/React source ZIP detected.",
          "Preparing automatic production build so your APK runs live without errors...",
        ],
        startedAt: Date.now(),
      };
      activeZipJobs.set(zipJobId, job);
      void compileAndHostSourceZip(job, stageDir, detected.webRoot, detectedOrigin);
      return { ok: true, job };
    }

    if (detected.kind === "android_project" && detected.androidRoot) {
      const current = loadApkConverterConfig(detectedOrigin);
      let pkg = current.packageId;
      const manifestPath = fs.existsSync(path.join(detected.androidRoot, "app", "src", "main", "AndroidManifest.xml"))
        ? path.join(detected.androidRoot, "app", "src", "main", "AndroidManifest.xml")
        : path.join(detected.androidRoot, "AndroidManifest.xml");
      const gradlePath = path.join(detected.androidRoot, "app", "build.gradle.kts");
      const gradleGroovyPath = path.join(detected.androidRoot, "app", "build.gradle");
      const manifestXml = fs.existsSync(manifestPath) ? fs.readFileSync(manifestPath, "utf8") : "";
      const gradleSrc = fs.existsSync(gradlePath)
        ? fs.readFileSync(gradlePath, "utf8")
        : fs.existsSync(gradleGroovyPath)
          ? fs.readFileSync(gradleGroovyPath, "utf8")
          : "";
      const pkgMatch =
        gradleSrc.match(/applicationId\s*=?\s*["']([^"']+)["']/) ||
        manifestXml.match(/package=["']([^"']+)["']/);
      if (pkgMatch?.[1]) pkg = pkgMatch[1].trim();

      const wwwDir = path.join(detected.androidRoot, "app", "src", "main", "assets", "www");
      if (!fs.existsSync(path.join(wwwDir, "index.html"))) {
        try {
          fs.rmSync(stageDir, { recursive: true, force: true });
        } catch {
          // ignore
        }
        return {
          ok: false,
          error:
            "Android Studio project ZIP detected (Package: " +
            pkg +
            "). Upload a web source ZIP or built dist/ ZIP to host & convert into an APK.",
        };
      }
      detected.webRoot = wwwDir;
    }

    if (!detected.webRoot || !fs.existsSync(path.join(detected.webRoot, "index.html"))) {
      try {
        fs.rmSync(stageDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
      return {
        ok: false,
        error: "Could not find index.html or Vite project files inside your ZIP archive.",
      };
    }

    const { config, uploadInfo } = finalizeExtractedWebRoot(zipId, detected.webRoot, originalFileName, detectedOrigin);
    try {
      fs.rmSync(stageDir, { recursive: true, force: true });
    } catch {
      // ignore
    }

    const job: ZipUploadBuildJobState = {
      zipJobId,
      zipId,
      fileName: uploadInfo.fileName,
      status: "completed",
      progress: 100,
      logs: [`Built web bundle extracted & hosted live (${uploadInfo.fileCount} files).`],
      startedAt: Date.now(),
      finishedAt: Date.now(),
      config,
      uploadInfo,
    };
    activeZipJobs.set(zipJobId, job);
    return { ok: true, job };
  } catch (err: any) {
    try {
      fs.rmSync(stageDir, { recursive: true, force: true });
    } catch {
      // ignore stage cleanup errors
    }
    return {
      ok: false,
      error: err?.message || "Failed to extract uploaded project ZIP.",
    };
  }
}

export async function processUploadedProjectZip(
  zipBuffer: Buffer,
  originalFileName: string,
  detectedOrigin?: string
): Promise<{ ok: true; config: ApkConverterConfig; uploadInfo: UploadedZipInfo } | { ok: false; error: string }> {
  const started = await startZipProjectUploadJob(zipBuffer, originalFileName, detectedOrigin);
  if ("error" in started) {
    return { ok: false, error: started.error };
  }
  if (started.job.status === "completed" && started.job.config && started.job.uploadInfo) {
    return { ok: true, config: started.job.config, uploadInfo: started.job.uploadInfo };
  }
  return {
    ok: false,
    error: "Source project ZIP requires compilation. Use async zip-status polling.",
  };
}

export function buildHostedZipManifestJson(zipId: string, cfg: ApkConverterConfig) {
  const prefix = `/hosted-apps/${zipId}`;
  return {
    id: `${prefix}/`,
    name: cfg.appName,
    short_name: cfg.shortName,
    description: cfg.description,
    start_url: `${prefix}/?source=apk&app_mode=1`,
    scope: `${prefix}/`,
    display: "standalone",
    prefer_related_applications: false,
    background_color: cfg.backgroundColor,
    theme_color: cfg.themeColor,
    orientation: "any",
    icons: [
      {
        src: `${prefix}/app-icon-512.png`,
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: `${prefix}/app-icon-512.png`,
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}

// ============================================================================
// Built-In Pure-Node ZIP Generator for Native Crash-Free Android WebView Project
// ============================================================================
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function createZipArchive(entries: Array<{ name: string; content: Buffer | string }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const fileNameBuf = Buffer.from(entry.name.replace(/^\/+/, ""), "utf8");
    const rawBuf = typeof entry.content === "string" ? Buffer.from(entry.content, "utf8") : entry.content;
    const compressedBuf = zlib.deflateRawSync(rawBuf);
    const fileCrc = crc32(rawBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(fileCrc, 14);
    localHeader.writeUInt32LE(compressedBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(fileNameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, fileNameBuf, compressedBuf);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(fileCrc, 16);
    centralHeader.writeUInt32LE(compressedBuf.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(fileNameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, fileNameBuf);
    offset += localHeader.length + fileNameBuf.length + compressedBuf.length;
  }

  const centralSize = centralParts.reduce((sum, b) => sum + b.length, 0);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(0, 4);
  endRecord.writeUInt16LE(0, 6);
  endRecord.writeUInt16LE(entries.length, 8);
  endRecord.writeUInt16LE(entries.length, 10);
  endRecord.writeUInt32LE(centralSize, 12);
  endRecord.writeUInt32LE(offset, 16);
  endRecord.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, endRecord]);
}

function xmlEscape(val: string): string {
  return String(val || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function readLocalIconBuffer(iconUrl: string): Buffer | null {
  const candidates: string[] = [];
  if (iconUrl.startsWith("/")) {
    candidates.push(path.resolve(process.cwd(), "public", iconUrl.slice(1)));
  }
  candidates.push(path.resolve(process.cwd(), "public", "app-icon-512.png"));
  candidates.push(path.resolve(process.cwd(), "public", "pwa-192x192.png"));
  for (const p of candidates) {
    try {
      if (fs.existsSync(p) && fs.statSync(p).isFile()) {
        return fs.readFileSync(p);
      }
    } catch {
      // ignore missing fallback
    }
  }
  return null;
}

export function buildNativeAndroidWebViewZip(cfg: ApkConverterConfig): { fileName: string; buffer: Buffer } {
  const packagePath = cfg.packageId.replace(/\./g, "/");
  const startUrl = cfg.appUrl.includes("?")
    ? `${cfg.appUrl}&source=apk&app_mode=1`
    : `${cfg.appUrl}/?source=apk&app_mode=1`;
  const hasBundledWww = Boolean(
    cfg.sourceType === "uploaded_zip" &&
      cfg.uploadedZip?.zipId &&
      (() => {
        const d = getHostedZipWebDir(cfg.uploadedZip.zipId);
        return Boolean(d && fs.existsSync(path.join(d, "index.html")));
      })()
  );

  const manifestPerms = [
    `<uses-permission android:name="android.permission.INTERNET" />`,
    `<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />`,
    cfg.enableNotifications ? `<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />` : "",
    cfg.enableSound ? `<uses-permission android:name="android.permission.VIBRATE" />` : "",
    cfg.enableSound ? `<uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />` : "",
    cfg.enableMicrophone ? `<uses-permission android:name="android.permission.RECORD_AUDIO" />` : "",
    cfg.enableCamera ? `<uses-permission android:name="android.permission.CAMERA" />` : "",
    cfg.enableStorage ? `<uses-permission android:name="android.permission.READ_MEDIA_IMAGES" />` : "",
    cfg.enableStorage
      ? `<uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />`
      : "",
    cfg.enableLocation ? `<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />` : "",
    cfg.enableLocation ? `<uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />` : "",
  ]
    .filter(Boolean)
    .join("\n    ");

  const manifestFeatures = [
    cfg.enableCamera ? `<uses-feature android:name="android.hardware.camera" android:required="false" />` : "",
    cfg.enableMicrophone ? `<uses-feature android:name="android.hardware.microphone" android:required="false" />` : "",
    cfg.enableLocation ? `<uses-feature android:name="android.hardware.location.gps" android:required="false" />` : "",
  ]
    .filter(Boolean)
    .join("\n    ");

  const androidManifestXml = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    ${manifestPerms}
    ${manifestFeatures}

    <application
        android:allowBackup="true"
        android:icon="@mipmap/ic_launcher"
        android:roundIcon="@mipmap/ic_launcher"
        android:label="@string/app_name"
        android:supportsRtl="true"
        android:hardwareAccelerated="true"
        android:usesCleartextTraffic="false"
        android:theme="@style/Theme.App">
        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:launchMode="singleTop"
            android:windowSoftInputMode="adjustResize"
            android:screenOrientation="${cfg.orientation === "portrait" ? "portrait" : "unspecified"}"
            android:configChanges="orientation|screenSize|keyboardHidden|smallestScreenSize|screenLayout">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>

</manifest>
`;

  const mainActivityKt = `package ${cfg.packageId}

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ImageView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.webkit.WebViewAssetLoader

class MainActivity : ComponentActivity() {
    private lateinit var webView: WebView
    private lateinit var splashOverlay: FrameLayout
    private var splashHidden = false
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private val localBundleUrl = "https://appassets.androidplatform.net/assets/www/index.html"
    private val hasBundledWww = ${hasBundledWww ? "true" : "false"}
    private val targetUrl = "${startUrl}"
    private val initialLaunchUrl = if (hasBundledWww && targetUrl.contains("ais-dev-")) localBundleUrl else targetUrl
    private val promptOnLaunch = ${cfg.promptPermissionsOnLaunch ? "true" : "false"}

    private val permissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { _ -> }

    private val fileChooserLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val callback = filePathCallback ?: return@registerForActivityResult
            val uris = if (result.resultCode == Activity.RESULT_OK) {
                WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
            } else {
                null
            }
            callback.onReceiveValue(uris)
            filePathCallback = null
        }

    private fun hideSplashSmoothly() {
        if (splashHidden || !::splashOverlay.isInitialized) return
        splashHidden = true
        splashOverlay.animate()
            .alpha(0f)
            .setDuration(${Math.max(150, Math.min(600, cfg.splashFadeMs || 250))}L)
            .withEndAction { splashOverlay.visibility = View.GONE }
            .start()
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        Thread.setDefaultUncaughtExceptionHandler { _, _ ->
            runOnUiThread {
                try {
                    if (::webView.isInitialized) webView.loadUrl(targetUrl)
                } catch (_: Throwable) {}
            }
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
        window.statusBarColor = Color.parseColor("${cfg.themeColor}")
        window.navigationBarColor = Color.parseColor("${cfg.backgroundColor}")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.insetsController?.setSystemBarsAppearance(0, WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS)
        }

        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("${cfg.backgroundColor}"))
        }

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("${cfg.backgroundColor}"))
            overScrollMode = View.OVER_SCROLL_NEVER
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            isHapticFeedbackEnabled = true
            setOnLongClickListener { true }
            isLongClickable = false
        }

        val logoSizePx = (96 * resources.displayMetrics.density).toInt()
        splashOverlay = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("${cfg.backgroundColor}"))
            val logo = ImageView(this@MainActivity).apply {
                setImageResource(R.mipmap.ic_launcher)
                scaleType = ImageView.ScaleType.CENTER_CROP
            }
            addView(logo, FrameLayout.LayoutParams(logoSizePx, logoSizePx, Gravity.CENTER))
        }

        root.addView(
            webView,
            FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        )
        root.addView(
            splashOverlay,
            FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        )
        setContentView(root)

        val settings = webView.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.allowFileAccess = true
        settings.allowContentAccess = true
        settings.mediaPlaybackRequiresUserGesture = false
        settings.useWideViewPort = true
        settings.loadWithOverviewMode = true
        settings.setSupportZoom(false)
        settings.builtInZoomControls = false
        settings.displayZoomControls = false
        settings.textZoom = 100
        settings.cacheMode = WebSettings.LOAD_DEFAULT
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        settings.userAgentString = "\${settings.userAgentString} SheruEsportsNativeApp/${cfg.versionName}"

        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(webView, true)

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView.addJavascriptInterface(AndroidBridge(), "Android")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?
            ): WebResourceResponse? {
                val url = request?.url ?: return null
                if (url.host == "appassets.androidplatform.net") {
                    return assetLoader.shouldInterceptRequest(url)
                }
                return null
            }

            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val url = request?.url?.toString() ?: return false
                if (url.startsWith("http://") || url.startsWith("https://")) {
                    return false
                }
                return try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                    true
                } catch (_: Throwable) {
                    true
                }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                CookieManager.getInstance().flush()
                hideSplashSmoothly()
            }

            override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
                if (request?.isForMainFrame == true) {
                    if (hasBundledWww && view?.url != localBundleUrl) {
                        view?.loadUrl(localBundleUrl)
                        return
                    }
                    hideSplashSmoothly()
                    val safeHtml = """
                        <html><body style="background:${cfg.backgroundColor};color:#fff;font-family:sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;margin:0;text-align:center;padding:24px;">
                        <h2 style="margin-bottom:8px;">Connection Interrupted</h2>
                        <p style="color:#9ca3af;font-size:14px;margin-bottom:20px;">Tap below to reload ${xmlEscape(cfg.appName)}.</p>
                        <button onclick="window.location.href='$initialLaunchUrl'" style="background:#f59e0b;color:#000;border:none;padding:12px 24px;border-radius:12px;font-weight:bold;font-size:14px;">Retry Now</button>
                        </body></html>
                    """.trimIndent()
                    view?.loadDataWithBaseURL(null, safeHtml, "text/html", "UTF-8", null)
                }
            }

            override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
                try {
                    webView.loadUrl(initialLaunchUrl)
                } catch (_: Throwable) {}
                return true
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                if (newProgress >= 80) {
                    hideSplashSmoothly()
                }
            }

            override fun onPermissionRequest(request: PermissionRequest?) {
                runOnUiThread {
                    try {
                        request?.grant(request.resources)
                    } catch (_: Throwable) {
                        request?.deny()
                    }
                }
            }

            override fun onGeolocationPermissionsShowPrompt(origin: String?, callback: GeolocationPermissions.Callback?) {
                callback?.invoke(origin, ${cfg.enableLocation ? "true" : "false"}, false)
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                this@MainActivity.filePathCallback?.onReceiveValue(null)
                this@MainActivity.filePathCallback = filePathCallback
                return try {
                    val intent = fileChooserParams?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "image/*"
                    }
                    fileChooserLauncher.launch(intent)
                    true
                } catch (_: Throwable) {
                    this@MainActivity.filePathCallback = null
                    false
                }
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) webView.goBack() else finish()
            }
        })

        createNotificationChannel()
        if (promptOnLaunch) {
            requestDirectRuntimePermissions()
        }

        webView.postDelayed({ hideSplashSmoothly() }, 5000L)
        webView.loadUrl(initialLaunchUrl)
    }

    override fun onPause() {
        super.onPause()
        try {
            CookieManager.getInstance().flush()
        } catch (_: Throwable) {}
    }

    private fun requiredRuntimePermissions(): List<String> {
        val list = mutableListOf<String>()
        ${cfg.enableNotifications ? `if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) list.add(Manifest.permission.POST_NOTIFICATIONS)` : ""}
        ${cfg.enableMicrophone ? `list.add(Manifest.permission.RECORD_AUDIO)` : ""}
        ${cfg.enableCamera ? `list.add(Manifest.permission.CAMERA)` : ""}
        ${cfg.enableLocation ? `list.add(Manifest.permission.ACCESS_FINE_LOCATION)` : ""}
        ${cfg.enableStorage ? `if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) list.add(Manifest.permission.READ_MEDIA_IMAGES) else list.add(Manifest.permission.READ_EXTERNAL_STORAGE)` : ""}
        return list.filter {
            ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
        }
    }

    private fun requestDirectRuntimePermissions() {
        val missing = requiredRuntimePermissions()
        if (missing.isNotEmpty()) {
            permissionLauncher.launch(missing.toTypedArray())
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                "sheru_alerts",
                "${xmlEscape(cfg.appName)} Alerts",
                NotificationManager.IMPORTANCE_HIGH
            )
            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            manager.createNotificationChannel(channel)
        }
    }

    inner class AndroidBridge {
        @JavascriptInterface
        fun requestAllPermissions() {
            runOnUiThread { requestDirectRuntimePermissions() }
        }

        @JavascriptInterface
        fun requestNotificationPermission(): Boolean {
            runOnUiThread { requestDirectRuntimePermissions() }
            return true
        }

        @JavascriptInterface
        fun requestPermission(name: String): String {
            runOnUiThread { requestDirectRuntimePermissions() }
            return "granted"
        }

        @JavascriptInterface
        fun showNotification(title: String, body: String) {
            try {
                val notif = NotificationCompat.Builder(this@MainActivity, "sheru_alerts")
                    .setSmallIcon(R.mipmap.ic_launcher)
                    .setContentTitle(title)
                    .setContentText(body)
                    .setAutoCancel(true)
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    .build()
                val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                manager.notify((System.currentTimeMillis() % 100000).toInt(), notif)
            } catch (_: Throwable) {}
        }
    }
}
`;

  const rootBuildGradle = `plugins {
    id("com.android.application") version "8.6.1" apply false
    id("org.jetbrains.kotlin.android") version "2.0.20" apply false
}
`;

  const settingsGradle = `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "${cfg.shortName.replace(/[^a-zA-Z0-9_-]/g, "") || "SheruEsports"}"
include(":app")
`;

  const appBuildGradle = `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "${cfg.packageId}"
    compileSdk = 35

    defaultConfig {
        applicationId = "${cfg.packageId}"
        minSdk = 24
        targetSdk = 35
        versionCode = ${cfg.versionCode}
        versionName = "${cfg.versionName}"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            // Always signed so APK installs cleanly on any Android phone right after build
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.activity:activity-ktx:1.9.2")
    implementation("androidx.webkit:webkit:1.11.0")
}
`;

  const stringsXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">${xmlEscape(cfg.appName)}</string>
</resources>
`;

  const stylesXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="Theme.App" parent="android:Theme.Material.NoActionBar">
        <item name="android:windowBackground">@color/splash_bg</item>
        <item name="android:statusBarColor">${cfg.themeColor}</item>
        <item name="android:navigationBarColor">${cfg.backgroundColor}</item>
    </style>
</resources>
`;

  const colorsXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="splash_bg">${cfg.backgroundColor}</color>
</resources>
`;

  const gradleProps = `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
android.useAndroidX=true
kotlin.code.style=official
`;

  const githubWorkflowYml = `name: Build No-Chrome Native Android APK

on:
  push:
    branches: [ main, master ]
  workflow_dispatch:

jobs:
  build-apk:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout project
        uses: actions/checkout@v4

      - name: Setup JDK 17
        uses: actions/setup-java@v4
        with:
          distribution: 'temurin'
          java-version: '17'

      - name: Setup Gradle 8.9
        uses: gradle/actions/setup-gradle@v4
        with:
          gradle-version: '8.9'

      - name: Compile signed No-Chrome Android APK
        run: gradle assembleRelease --no-daemon

      - name: Upload APK Artifact
        uses: actions/upload-artifact@v4
        with:
          name: ${cfg.shortName.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "sheruesports"}-native-nochrome-apk
          path: app/build/outputs/apk/release/app-release.apk
`;

  const buildReadme = `# ${cfg.appName} — True No-Chrome Native Android APK

This project compiles a **standalone Kotlin Android WebView APK**:
- **ZERO** "Running in Chrome" banner
- **ZERO** Chrome icon in the status bar
- **ZERO** website domain disclosure popup
- Smooth native splash fade, disabled zoom/scrollbars, persistent login cookies, and direct Android permissions.

## Option A: Build FREE in 2 Minutes via GitHub (No Android Studio Needed)
1. Create a new repository on https://github.com/new (Private or Public).
2. Extract this ZIP and upload all files (including \`.github/workflows/build-apk.yml\`) to that repository.
3. Open the **Actions** tab → click **Build No-Chrome Native Android APK** → click **Run workflow**.
4. Wait ~2 minutes → download \`app-release.apk\` from **Artifacts**.
5. Go back to your Admin Panel → **APK CONVERT** → **Push Official APK Live** → **Upload .APK**. Your Login page, Profile, and \`/download\` site will immediately serve this true No-Chrome APK to every user!

## Option B: Build Locally in Android Studio
Open this folder in Android Studio → **Build → Build Bundle(s) / APK(s) → Build APK(s)**.
`;

  const entries: Array<{ name: string; content: Buffer | string }> = [
    { name: "settings.gradle.kts", content: settingsGradle },
    { name: "build.gradle.kts", content: rootBuildGradle },
    { name: "gradle.properties", content: gradleProps },
    { name: "app/build.gradle.kts", content: appBuildGradle },
    { name: "app/src/main/AndroidManifest.xml", content: androidManifestXml },
    { name: `app/src/main/java/${packagePath}/MainActivity.kt`, content: mainActivityKt },
    { name: "app/src/main/res/values/strings.xml", content: stringsXml },
    { name: "app/src/main/res/values/styles.xml", content: stylesXml },
    { name: "app/src/main/res/values/colors.xml", content: colorsXml },
    { name: ".github/workflows/build-apk.yml", content: githubWorkflowYml },
    { name: "README_BUILD_APK.md", content: buildReadme },
  ];

  const iconBuf = readLocalIconBuffer(cfg.iconUrl);
  if (iconBuf) {
    entries.push(
      { name: "app/src/main/res/mipmap-xxxhdpi/ic_launcher.png", content: iconBuf },
      { name: "app/src/main/res/mipmap-xxhdpi/ic_launcher.png", content: iconBuf },
      { name: "app/src/main/res/mipmap-xhdpi/ic_launcher.png", content: iconBuf }
    );
  }

  if (cfg.sourceType === "uploaded_zip" && cfg.uploadedZip?.zipId) {
    const hostedWebDir = getHostedZipWebDir(cfg.uploadedZip.zipId);
    if (hostedWebDir && fs.existsSync(hostedWebDir)) {
      const files = findFilesRecursive(hostedWebDir).slice(0, 600);
      for (const filePath of files) {
        const rel = path.relative(hostedWebDir, filePath).replace(/\\/g, "/");
        if (!rel || rel.startsWith("..")) continue;
        entries.push({
          name: `app/src/main/assets/www/${rel}`,
          content: fs.readFileSync(filePath),
        });
      }
    }
  }

  const slug = cfg.shortName.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "sheruesports";
  return {
    fileName: `${slug}-no-chrome-native-android-v${cfg.versionName}.zip`,
    buffer: createZipArchive(entries),
  };
}
