import getFirebaseAdmin from "./lib/firebase-admin.js";

const FIRESTORE_REST_BASE =
  "https://firestore.googleapis.com/v1/projects/sheru-esports/databases/(default)/documents";
const MAX_VERCEL_SYNC_BYTES = 4_300_000;

function extractString(field: any): string {
  return typeof field?.stringValue === "string" ? field.stringValue : "";
}

function extractNumber(field: any): number {
  if (typeof field?.integerValue === "string" || typeof field?.integerValue === "number") {
    return Number(field.integerValue);
  }
  if (typeof field?.doubleValue === "number") {
    return field.doubleValue;
  }
  return 0;
}

function sanitizeFileName(raw: string): string {
  const clean = String(raw || "sheru-esports.apk")
    .replace(/[^a-zA-Z0-9._-]/g, "-")
    .replace(/^-+/, "")
    .slice(0, 96);
  const nonEmpty = clean || "sheru-esports.apk";
  return nonEmpty.toLowerCase().endsWith(".apk") ? nonEmpty : `${nonEmpty}.apk`;
}

async function readDoc(collectionName: string, docId: string): Promise<Record<string, any> | null> {
  try {
    const { db } = getFirebaseAdmin();
    if (db) {
      const snap = await db.collection(collectionName).doc(docId).get();
      if (snap.exists) {
        return snap.data() || null;
      }
    }
  } catch {
    // Fall back to Firestore REST API on Starter Tier / IAM-restricted runtimes
  }

  const restRes = await fetch(
    `${FIRESTORE_REST_BASE}/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`,
    { signal: AbortSignal.timeout(4500) }
  );
  if (!restRes.ok) {
    return null;
  }
  const json: any = await restRes.json();
  const fields = json?.fields || {};
  return {
    releaseId: extractString(fields.releaseId),
    fileName: extractString(fields.fileName),
    sizeBytes: extractNumber(fields.sizeBytes),
    chunkCount: extractNumber(fields.chunkCount),
    data: extractString(fields.data),
  };
}

export default async function handler(req: any, res: any) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,HEAD,OPTIONS");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    return res.status(405).json({ success: false, error: "Method not allowed" });
  }

  try {
    const rawId = typeof req.query?.id === "string" && req.query.id.trim() ? req.query.id.trim() : "latest";
    if (!/^[a-zA-Z0-9_-]{3,128}$/.test(rawId)) {
      return res.status(400).json({ success: false, error: "Invalid release id" });
    }

    const meta = await readDoc("apkReleases", rawId);
    if (!meta || !meta.chunkCount) {
      return res.status(404).json({
        success: false,
        error: "No APK release hosted yet. Build & push an APK from Admin -> APK Builder.",
      });
    }

    const actualReleaseId =
      typeof meta.releaseId === "string" && /^[a-zA-Z0-9_-]{3,128}$/.test(meta.releaseId)
        ? meta.releaseId
        : rawId;
    const chunkCount = Math.max(1, Math.min(80, Math.floor(Number(meta.chunkCount) || 0)));
    const fileName = sanitizeFileName(String(meta.fileName || "sheru-esports.apk"));
    const sizeBytes = Math.max(0, Math.floor(Number(meta.sizeBytes) || 0));

    // Guard against Vercel Serverless 4.5 MB synchronous response payload limit
    if (process.env.VERCEL === "1" && sizeBytes > MAX_VERCEL_SYNC_BYTES) {
      return res.redirect(302, `/install-app?id=${encodeURIComponent(actualReleaseId)}`);
    }

    res.setHeader("Content-Type", "application/vnd.android.package-archive");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "public, max-age=300");
    if (sizeBytes > 0) {
      res.setHeader("Content-Length", String(sizeBytes));
    }

    if (req.method === "HEAD") {
      return res.status(200).end();
    }

    const buffers: Buffer[] = new Array(chunkCount);
    const batchSize = 4;
    for (let start = 0; start < chunkCount; start += batchSize) {
      const end = Math.min(chunkCount, start + batchSize);
      const indices = Array.from({ length: end - start }, (_, k) => start + k);
      await Promise.all(
        indices.map(async (idx) => {
          const chunkDoc = await readDoc("apkChunks", `${actualReleaseId}_${idx}`);
          const base64 = typeof chunkDoc?.data === "string" ? chunkDoc.data : "";
          if (!base64) {
            throw new Error(`Missing APK chunk ${idx + 1}/${chunkCount}`);
          }
          buffers[idx] = Buffer.from(base64, "base64");
        })
      );
    }

    const finalApk = Buffer.concat(buffers);
    res.setHeader("Content-Length", String(finalApk.length));
    return res.status(200).send(finalApk);
  } catch (err: any) {
    console.error("[download-apk] Error:", err?.message || err);
    return res.status(500).json({
      success: false,
      error: "Failed to stream APK file. Try opening /install-app directly.",
    });
  }
}
