import getFirebaseAdmin from "./lib/firebase-admin.js";

const DEFAULT_PACKAGE = "com.sheruesports.app";
const DEFAULT_SHA256 =
  "20:BA:0B:4E:DF:95:18:09:2F:0E:50:14:60:98:F7:A2:81:F4:E5:6E:19:5E:53:CF:7A:85:E5:CE:54:A7:9D:72";
const FIRESTORE_REST_BASE =
  "https://firestore.googleapis.com/v1/projects/sheru-esports/databases/(default)/documents/appSettings";

function extractString(field: any): string | undefined {
  return typeof field?.stringValue === "string" ? field.stringValue : undefined;
}

export default async function handler(req: any, res: any) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=30, s-maxage=30");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  const fingerprintMap = new Map<string, Set<string>>();
  const addTarget = (pkg?: unknown, sha?: unknown) => {
    if (typeof pkg !== "string" || typeof sha !== "string") return;
    const cleanPkg = pkg.trim();
    const cleanSha = sha.trim().toUpperCase();
    if (!cleanPkg || !cleanSha) return;
    if (!fingerprintMap.has(cleanPkg)) {
      fingerprintMap.set(cleanPkg, new Set());
    }
    fingerprintMap.get(cleanPkg)!.add(cleanSha);
  };

  addTarget(DEFAULT_PACKAGE, DEFAULT_SHA256);

  let loadedFromAdmin = false;
  try {
    const { db } = getFirebaseAdmin();
    if (db) {
      for (const docName of ["apk_builder", "apk_release"]) {
        const snap = await db.collection("appSettings").doc(docName).get();
        if (snap.exists) {
          loadedFromAdmin = true;
          const data = snap.data() || {};
          if (typeof data.packageName === "string" && data.packageName.trim()) {
            addTarget(data.packageName.trim(), DEFAULT_SHA256);
          }
          if (typeof data.sha256Fingerprint === "string" && typeof data.packageName === "string") {
            addTarget(data.packageName, data.sha256Fingerprint);
          }
          if (Array.isArray(data.assetLinksEntries)) {
            for (const entry of data.assetLinksEntries) {
              addTarget(entry?.packageName, entry?.sha256);
            }
          }
        }
      }
    }
  } catch (err: any) {
    console.warn("[assetlinks] Admin SDK fallback triggered:", err?.message || err);
  }

  // Fallback for Vercel deployments without FIREBASE_SERVICE_ACCOUNT_KEY: check apk_release via REST if readable
  if (!loadedFromAdmin) {
    try {
      const restRes = await fetch(`${FIRESTORE_REST_BASE}/apk_release`, {
        signal: AbortSignal.timeout(3500),
      });
      if (restRes.ok) {
        const restJson: any = await restRes.json();
        const fields = restJson?.fields || {};
        const pkg = extractString(fields.packageName) || DEFAULT_PACKAGE;
        const sha = extractString(fields.sha256Fingerprint);
        addTarget(pkg, DEFAULT_SHA256);
        if (sha) addTarget(pkg, sha);
        const entries = fields.assetLinksEntries?.arrayValue?.values;
        if (Array.isArray(entries)) {
          for (const item of entries) {
            const mf = item?.mapValue?.fields || {};
            addTarget(extractString(mf.packageName) || pkg, extractString(mf.sha256));
          }
        }
      }
    } catch (restErr: any) {
      console.warn("[assetlinks] REST fallback warning:", restErr?.message || restErr);
    }
  }

  const payload = Array.from(fingerprintMap.entries()).map(([package_name, shaSet]) => ({
    relation: ["delegate_permission/common.handle_all_urls"],
    target: {
      namespace: "android_app",
      package_name,
      sha256_cert_fingerprints: Array.from(shaSet),
    },
  }));

  return res.status(200).json(payload);
}
