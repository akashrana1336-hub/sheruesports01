import fs from "fs";
import path from "path";

export const config = {
  api: {
    bodyParser: {
      sizeLimit: "6mb",
    },
  },
};

const ADMIN_UID = "GPKoi6Urg4gAHDsqyH4ohwrtgCn1";
const ADMIN_EMAIL = "akashrana1736@gmail.com";
const FIREBASE_API_KEY =
  process.env.FIREBASE_WEB_API_KEY ||
  (() => {
    try {
      const raw = fs.readFileSync(path.join(process.cwd(), "firebase-applet-config.json"), "utf8");
      return String(JSON.parse(raw)?.apiKey || "");
    } catch {
      return "";
    }
  })();

async function verifyAdminBearerToken(req: any): Promise<boolean> {
  const authHeader = String(req.headers?.authorization || "");
  if (!authHeader.startsWith("Bearer ")) return false;
  const idToken = authHeader.slice(7).trim();
  if (!idToken || !FIREBASE_API_KEY) return false;

  try {
    const verifyRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_API_KEY)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!verifyRes.ok) return false;
    const data: any = await verifyRes.json();
    const user = data?.users?.[0];
    if (!user) return false;
    const uid = String(user.localId || "");
    const email = String(user.email || "").toLowerCase();
    const emailVerified = Boolean(user.emailVerified);
    return uid === ADMIN_UID || (emailVerified && email === ADMIN_EMAIL);
  } catch {
    return false;
  }
}

export default async function handler(req: any, res: any) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ success: false, error: "Method not allowed" });
  }

  const isAuthorizedAdmin = await verifyAdminBearerToken(req);
  if (!isAuthorizedAdmin) {
    return res.status(403).json({ success: false, error: "Admin authentication required." });
  }

  try {
    const { apkBase64, fileName } = req.body || {};
    if (!apkBase64 || typeof apkBase64 !== "string") {
      return res.status(400).json({ success: false, error: "Missing apkBase64 payload" });
    }

    const baseName = path.basename(String(fileName || "sheru-esports-latest.apk"));
    const cleanName =
      baseName
        .replace(/[^a-zA-Z0-9._-]/g, "-")
        .replace(/^-+/, "")
        .slice(0, 96) || "sheru-esports-latest.apk";
    const finalName = cleanName.toLowerCase().endsWith(".apk") ? cleanName : `${cleanName}.apk`;

    const uploadsDir = path.resolve(process.cwd(), "public", "uploads", "apks");
    fs.mkdirSync(uploadsDir, { recursive: true });
    const targetPath = path.resolve(uploadsDir, finalName);
    if (!targetPath.startsWith(`${uploadsDir}${path.sep}`)) {
      return res.status(400).json({ success: false, error: "Invalid file path" });
    }

    const raw = apkBase64.includes(",") ? apkBase64.split(",")[1] : apkBase64;
    const buffer = Buffer.from(raw, "base64");
    if (buffer.length < 1000 || buffer.length > 25 * 1024 * 1024) {
      return res.status(400).json({ success: false, error: "Invalid APK binary size" });
    }

    fs.writeFileSync(targetPath, buffer);

    return res.status(200).json({
      success: true,
      url: `/uploads/apks/${finalName}`,
      sizeBytes: buffer.length,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err?.message || "Serverless disk write unavailable; chunked cloud hosting used instead.",
    });
  }
}
