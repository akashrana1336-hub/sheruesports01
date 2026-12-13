import { SHERU_FIXED_SIGNING_CONFIG } from './sheruSigningKey';
import type { ApkPermissionsConfig, WebViewEngineMode } from '../types';

export type { ApkPermissionsConfig, WebViewEngineMode };

export interface ApkBuilderConfig {
  appName: string;
  appUrl: string;
  packageName: string;
  versionName: string;
  versionCode: number;
  webViewEngine: WebViewEngineMode;
  enableNotifications: boolean;
  iconUrl: string;
  themeColor?: string;
  accentColor?: string;
  hostedApkUrl?: string;
  releaseNotes?: string;
}

export interface GeneratedProjectFile {
  path: string;
  content: string | Uint8Array;
}

export const WEBVIEW_ENGINE_OPTIONS: Array<{
  id: WebViewEngineMode;
  label: string;
  badge: string;
  description: string;
}> = [
  {
    id: 'chromium_hardware',
    label: 'Standard Hardware WebView',
    badge: 'Recommended',
    description:
      'GPU-accelerated Chromium WebView with persistent cookies, instant crash recovery, and full WebGL/media performance.',
  },
  {
    id: 'compatibility_software',
    label: 'Safe Compatibility WebView',
    badge: 'Anti-Crash',
    description:
      'Software-safe rendering layer with strict autofill & safe-browsing guards to prevent crashes on budget or older Android phones.',
  },
  {
    id: 'custom_tabs_hybrid',
    label: 'Chrome Custom Tabs Hybrid',
    badge: 'OAuth Ready',
    description:
      'Hardened WebView paired with Android Chrome Custom Tabs for Google Sign-In and external payment portals without WebView blocks.',
  },
];

export const PACKAGE_NAME_REGEX = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

const JAVA_KOTLIN_RESERVED = new Set([
  'abstract', 'assert', 'boolean', 'break', 'byte', 'case', 'catch', 'char', 'class',
  'const', 'continue', 'default', 'do', 'double', 'else', 'enum', 'extends', 'false',
  'final', 'finally', 'float', 'for', 'fun', 'goto', 'if', 'implements', 'import',
  'in', 'instanceof', 'int', 'interface', 'is', 'long', 'native', 'new', 'null',
  'object', 'package', 'private', 'protected', 'public', 'return', 'short', 'static',
  'strictfp', 'super', 'switch', 'synchronized', 'this', 'throw', 'throws', 'transient',
  'true', 'try', 'typealias', 'val', 'var', 'void', 'volatile', 'when', 'while',
]);

export function isValidPackageName(pkg: string): boolean {
  const clean = (pkg || '').trim();
  if (!PACKAGE_NAME_REGEX.test(clean)) return false;
  return clean.split('.').every((seg) => !JAVA_KOTLIN_RESERVED.has(seg));
}

export function normalizeWebViewEngine(engine: unknown): WebViewEngineMode {
  if (engine === 'compatibility_software' || engine === 'custom_tabs_hybrid') {
    return engine;
  }
  return 'chromium_hardware';
}

export function buildCompactPermissions(enableNotifications: boolean): ApkPermissionsConfig {
  return {
    notifications: Boolean(enableNotifications),
    camera: false,
    microphone: false,
    storageMedia: true,
    location: false,
    contacts: false,
    installPackages: true,
    networkState: true,
    vibrate: Boolean(enableNotifications),
    wakeLock: false,
  };
}

export function sanitizeAppSlug(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'sheru-esports';
}

function escapeXml(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeKotlinString(val: string): string {
  return val
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\$/g, '\\$')
    .replace(/\n/g, '\\n');
}

function normalizeHexColor(hex: string | undefined, fallback: string): string {
  const clean = (hex || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(clean)) return clean.toUpperCase();
  return fallback;
}

function extractHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

/**
 * Renders the provided logo image into PNG bytes sized cleanly for Android launcher mipmaps.
 * Always falls back to a crisp geometric canvas PNG so mipmap XML resources never crash on boot.
 */
export async function renderLauncherPngBytes(
  iconUrl: string,
  appName: string,
  themeColor: string,
  accentColor: string,
  size = 512,
  roundMask = false
): Promise<Uint8Array> {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return new Uint8Array(0);
  }

  const bg = normalizeHexColor(themeColor, '#07080D');
  const accent = normalizeHexColor(accentColor, '#F59E0B');

  const drawFallback = () => {
    ctx.clearRect(0, 0, size, size);
    if (roundMask) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, size * 0.48, 0, Math.PI * 2);
      ctx.clip();
    }
    const grad = ctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, bg);
    grad.addColorStop(1, '#162238');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    ctx.strokeStyle = accent;
    ctx.lineWidth = Math.max(8, size * 0.035);
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size * 0.41, 0, Math.PI * 2);
    ctx.stroke();

    const initials =
      (appName || 'SE')
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase() || '')
        .join('') || 'SE';

    ctx.fillStyle = accent;
    ctx.font = `900 ${Math.round(size * 0.34)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(initials, size / 2, size / 2 + size * 0.02);
    if (roundMask) ctx.restore();
  };

  const loadImage = (src: string): Promise<HTMLImageElement> =>
    new Promise((resolve, reject) => {
      const img = new Image();
      if (!src.startsWith('data:') && !src.startsWith('/')) {
        img.crossOrigin = 'anonymous';
      }
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Failed to load icon image'));
      img.src = src;
    });

  try {
    if (iconUrl && iconUrl.trim()) {
      const img = await loadImage(iconUrl.trim());
      ctx.clearRect(0, 0, size, size);
      if (roundMask) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(size / 2, size / 2, size * 0.48, 0, Math.PI * 2);
        ctx.clip();
      }
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, size, size);

      const padding = size * 0.04;
      const drawSize = size - padding * 2;
      const ratio = Math.min(drawSize / img.width, drawSize / img.height);
      const w = img.width * ratio;
      const h = img.height * ratio;
      ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);

      if (roundMask) ctx.restore();
    } else {
      drawFallback();
    }
  } catch {
    drawFallback();
  }

  try {
    const blob: Blob | null = await new Promise((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png')
    );
    if (blob) {
      return new Uint8Array(await blob.arrayBuffer());
    }
  } catch {
    drawFallback();
    const blob: Blob | null = await new Promise((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png')
    );
    if (blob) {
      return new Uint8Array(await blob.arrayBuffer());
    }
  }

  return new Uint8Array(0);
}

export async function generateAndroidProjectFiles(
  rawConfig: ApkBuilderConfig
): Promise<GeneratedProjectFile[]> {
  const appName = rawConfig.appName.trim() || 'Sheru Esports';
  const appUrl = rawConfig.appUrl.trim() || window.location.origin;
  const packageName = isValidPackageName(rawConfig.packageName)
    ? rawConfig.packageName.trim()
    : 'com.sheruesports.app';
  const versionName = rawConfig.versionName.trim() || '1.0.0';
  const versionCode = Math.max(1, Math.floor(Number(rawConfig.versionCode) || 1));
  const engineMode = normalizeWebViewEngine(rawConfig.webViewEngine);
  const enableNotifications = rawConfig.enableNotifications !== false;
  const themeColor = normalizeHexColor(rawConfig.themeColor, '#07080D');
  const accentColor = normalizeHexColor(rawConfig.accentColor, '#F59E0B');
  const appSlug = sanitizeAppSlug(appName);
  const pkgPath = packageName.replace(/\./g, '/');
  const appHost = extractHost(appUrl);

  const [icon512, iconRound512, icon192, iconRound192, iconAdaptiveFg] = await Promise.all([
    renderLauncherPngBytes(rawConfig.iconUrl, appName, themeColor, accentColor, 512, false),
    renderLauncherPngBytes(rawConfig.iconUrl, appName, themeColor, accentColor, 512, true),
    renderLauncherPngBytes(rawConfig.iconUrl, appName, themeColor, accentColor, 192, false),
    renderLauncherPngBytes(rawConfig.iconUrl, appName, themeColor, accentColor, 192, true),
    renderLauncherPngBytes(rawConfig.iconUrl, appName, themeColor, accentColor, 432, false),
  ]);

  const settingsGradleKts = `pluginManagement {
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
rootProject.name = "${escapeKotlinString(appName.replace(/[^a-zA-Z0-9_-]/g, '')) || 'SheruEsports'}"
include(":app")
`;

  const rootBuildGradleKts = `plugins {
    id("com.android.application") version "8.5.2" apply false
    id("org.jetbrains.kotlin.android") version "1.9.24" apply false
}
`;

  const gradleProperties = `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
android.useAndroidX=true
kotlin.code.style=official
android.nonTransitiveRClass=true
`;

  const gradleWrapperProps = `distributionBase=GRADLE_USER_HOME
distributionPath=wrapper/dists
distributionUrl=https\\://services.gradle.org/distributions/gradle-8.7-bin.zip
networkTimeout=10000
validateDistributionUrl=true
zipStoreBase=GRADLE_USER_HOME
zipStorePath=wrapper/dists
`;

  const appBuildGradleKts = `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "${packageName}"
    compileSdk = 34

    defaultConfig {
        applicationId = "${packageName}"
        minSdk = 24
        targetSdk = 34
        versionCode = ${versionCode}
        versionName = "${escapeKotlinString(versionName)}"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("debug")
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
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
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.webkit:webkit:1.11.0")
    implementation("androidx.browser:browser:1.8.0")
    implementation("androidx.swiperefreshlayout:swiperefreshlayout:1.1.0")
    implementation("com.google.android.material:material:1.12.0")
}
`;

  const proguardRules = `# Keep SheruAndroidBridge JavaScript interface intact
-keepclassmembers class ${packageName}.MainActivity$SheruAndroidBridge {
    @android.webkit.JavascriptInterface <methods>;
}
`;

  const permissionsXml = [
    `    <uses-permission android:name="android.permission.INTERNET" />`,
    `    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />`,
    enableNotifications ? `    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />` : null,
    enableNotifications ? `    <uses-permission android:name="android.permission.VIBRATE" />` : null,
    `    <uses-permission android:name="android.permission.READ_MEDIA_IMAGES" />`,
    `    <uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />`,
    `    <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="28" />`,
    `    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />`,
  ]
    .filter(Boolean)
    .join('\n');

  const manifestXml = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

${permissionsXml}

    <queries>
        <intent>
            <action android:name="android.intent.action.VIEW" />
            <data android:scheme="upi" />
        </intent>
        <intent>
            <action android:name="android.intent.action.VIEW" />
            <data android:scheme="tez" />
        </intent>
        <intent>
            <action android:name="android.intent.action.VIEW" />
            <data android:scheme="phonepe" />
        </intent>
        <intent>
            <action android:name="android.intent.action.VIEW" />
            <data android:scheme="paytmmp" />
        </intent>
        <intent>
            <action android:name="android.intent.action.VIEW" />
            <data android:scheme="whatsapp" />
        </intent>
        <intent>
            <action android:name="android.intent.action.VIEW" />
            <data android:scheme="tg" />
        </intent>
        <intent>
            <action android:name="android.intent.action.VIEW" />
            <data android:scheme="https" />
        </intent>
    </queries>

    <application
        android:allowBackup="false"
        android:hardwareAccelerated="${engineMode === 'compatibility_software' ? 'false' : 'true'}"
        android:largeHeap="true"
        android:icon="@mipmap/ic_launcher"
        android:roundIcon="@mipmap/ic_launcher_round"
        android:label="@string/app_name"
        android:networkSecurityConfig="@xml/network_security_config"
        android:supportsRtl="true"
        android:theme="@style/Theme.SheruApp">

        <provider
            android:name="androidx.core.content.FileProvider"
            android:authorities="\${applicationId}.fileprovider"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data
                android:name="android.support.FILE_PROVIDER_PATHS"
                android:resource="@xml/file_paths" />
        </provider>

        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:launchMode="singleTop"
            android:screenOrientation="portrait"
            android:configChanges="orientation|screenSize|screenLayout|keyboardHidden"
            android:windowSoftInputMode="adjustResize">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="sheruesports" />
            </intent-filter>${
              appHost
                ? `
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="https" android:host="${escapeXml(appHost)}" android:pathPrefix="/invite" />
            </intent-filter>`
                : ''
            }
        </activity>
    </application>
</manifest>
`;

  const stringsXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">${escapeXml(appName)}</string>
</resources>
`;

  const colorsXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="colorPrimary">${themeColor}</color>
    <color name="colorAccent">${accentColor}</color>
    <color name="colorBackground">${themeColor}</color>
    <color name="ic_launcher_background">${themeColor}</color>
</resources>
`;

  const adaptiveLauncherXml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
</adaptive-icon>
`;

  const notifyIconXml = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFFFF"
        android:pathData="M12,22c1.1,0 2,-0.9 2,-2h-4c0,1.1 0.9,2 2,2zM18,16v-5c0,-3.07 -1.64,-5.64 -4.5,-6.32V4c0,-0.83 -0.67,-1.5 -1.5,-1.5s-1.5,0.67 -1.5,1.5v0.68C7.63,5.36 6,7.92 6,11v5l-2,2v1h16v-1l-2,-2z" />
</vector>
`;

  const themesXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="Theme.SheruApp" parent="Theme.AppCompat.NoActionBar">
        <item name="colorPrimary">@color/colorPrimary</item>
        <item name="colorAccent">@color/colorAccent</item>
        <item name="android:windowBackground">@color/colorBackground</item>
        <item name="android:statusBarColor">@color/colorPrimary</item>
        <item name="android:navigationBarColor">@color/colorPrimary</item>
    </style>
</resources>
`;

  const filePathsXml = `<?xml version="1.0" encoding="utf-8"?>
<paths>
    <cache-path name="shared_cache" path="/" />
    <files-path name="shared_files" path="/" />
    <external-files-path name="apk_downloads" path="Download/" />
    <external-path name="public_downloads" path="Download/" />
</paths>
`;

  const networkSecurityConfigXml = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="false">
        <trust-anchors>
            <certificates src="system" />
        </trust-anchors>
    </base-config>
    <domain-config cleartextTrafficPermitted="true">
        <domain includeSubdomains="true">localhost</domain>
        <domain includeSubdomains="true">10.0.2.2</domain>
        <domain includeSubdomains="true">127.0.0.1</domain>
    </domain-config>
</network-security-config>
`;

  const mainActivityKt = `package ${packageName}

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlertDialog
import android.app.DownloadManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.provider.Settings
import android.util.Base64
import android.view.Gravity
import android.view.View
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.JsResult
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout
import androidx.webkit.WebViewCompat
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

class MainActivity : AppCompatActivity() {

    companion object {
        private const val START_URL = "${escapeKotlinString(appUrl)}"
        private const val APP_HOST = "${escapeKotlinString(appHost)}"
        private const val APP_NAME = "${escapeKotlinString(appName)}"
        private const val VERSION_NAME = "${escapeKotlinString(versionName)}"
        private const val VERSION_CODE = ${versionCode}
        private const val WEBVIEW_ENGINE = "${engineMode}"
        private const val PREFS_NAME = "sheru_apk_runtime_prefs"
        private const val KEY_LAST_VERSION_CODE = "last_version_code"
        private const val KEY_BOOT_IN_PROGRESS = "boot_in_progress"
        private const val NOTIFICATION_CHANNEL_ID = "sheru_esports_alerts"
        private const val NOTIFICATION_REQ_CODE = 9001
        private const val ENABLE_NOTIFICATIONS = ${enableNotifications ? 'true' : 'false'}
    }

    private lateinit var rootContainer: FrameLayout
    private lateinit var swipeRefresh: SwipeRefreshLayout
    private var webView: WebView? = null
    private lateinit var splashOverlay: LinearLayout
    private lateinit var fallbackOverlay: LinearLayout
    private var fallbackTitleView: TextView? = null
    private var fallbackSubtitleView: TextView? = null
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private lateinit var fileChooserLauncher: ActivityResultLauncher<Intent>
    private var pendingActionPage: String? = null
    private var pendingMatchId: String? = null
    private var pendingStartUrl: String? = null
    private var activeBgColor: Int = Color.parseColor("#07080D")
    private var renderCrashCount: Int = 0
    private var activeApkDownloadReceiver: BroadcastReceiver? = null
    private val mainHandler = Handler(Looper.getMainLooper())

    private fun parseColorSafe(hex: String, fallback: Int): Int {
        return try {
            Color.parseColor(hex)
        } catch (_: Exception) {
            fallback
        }
    }

    private fun markBootCompleted() {
        try {
            getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putBoolean(KEY_BOOT_IN_PROGRESS, false)
                .apply()
        } catch (_: Exception) {
        }
    }

    private fun clearCorruptWebViewCache() {
        try {
            cacheDir?.deleteRecursively()
        } catch (_: Exception) {
        }
        try {
            val webViewDir = File(applicationInfo.dataDir, "app_webview/Default/Cache")
            if (webViewDir.exists()) webViewDir.deleteRecursively()
        } catch (_: Exception) {
        }
    }

    private fun hideSplashSafely() {
        if (isFinishing || isDestroyed) return
        if (::splashOverlay.isInitialized && splashOverlay.visibility == View.VISIBLE) {
            splashOverlay.isClickable = false
            splashOverlay.isFocusable = false
            try {
                splashOverlay.animate()
                    .alpha(0f)
                    .setDuration(220)
                    .withEndAction {
                        if (!isFinishing && !isDestroyed) {
                            splashOverlay.visibility = View.GONE
                        }
                    }
                    .start()
            } catch (_: Exception) {
                splashOverlay.visibility = View.GONE
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createConfiguredWebView(bgColor: Int): WebView? {
        // Guard against phones where Android System WebView is disabled or mid-update
        try {
            WebViewCompat.getCurrentWebViewPackage(this)
        } catch (_: Throwable) {
        }

        val created = try {
            WebView(this)
        } catch (_: Throwable) {
            return null
        }

        try {
            created.setBackgroundColor(bgColor)

            if (WEBVIEW_ENGINE == "compatibility_software") {
                created.setLayerType(View.LAYER_TYPE_SOFTWARE, null)
            } else {
                created.setLayerType(View.LAYER_TYPE_HARDWARE, null)
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                // Prevent OEM Autofill manager crashes inside dynamic web forms
                created.importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
                if (WEBVIEW_ENGINE == "compatibility_software") {
                    created.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_BOUND, true)
                }
            }

            created.settings.apply {
                javaScriptEnabled = true
                javaScriptCanOpenWindowsAutomatically = true
                domStorageEnabled = true
                databaseEnabled = true
                allowFileAccess = true
                allowContentAccess = true
                mediaPlaybackRequiresUserGesture = false
                mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                cacheMode = WebSettings.LOAD_DEFAULT
                setSupportMultipleWindows(false)
                userAgentString = "$userAgentString SheruEsportsAPK/$VERSION_NAME Engine/$WEBVIEW_ENGINE"
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && WEBVIEW_ENGINE == "compatibility_software") {
                    safeBrowsingEnabled = false
                }
            }

            created.overScrollMode = View.OVER_SCROLL_NEVER
            created.isLongClickable = false
            created.setOnLongClickListener { true }

            try {
                val cookieManager = CookieManager.getInstance()
                cookieManager.setAcceptCookie(true)
                cookieManager.setAcceptThirdPartyCookies(created, true)
            } catch (_: Throwable) {
            }

            created.addJavascriptInterface(SheruAndroidBridge(), "SheruAndroidBridge")

            created.setDownloadListener { url, _, _, mimeType, _ ->
                val clean = url ?: return@setDownloadListener
                val lower = clean.lowercase()
                if (lower.startsWith("blob:") || lower.startsWith("data:")) {
                    if (!isFinishing && !isDestroyed) {
                        Toast.makeText(this@MainActivity, "Preparing file download...", Toast.LENGTH_SHORT).show()
                    }
                    return@setDownloadListener
                }
                if (lower.contains(".apk") ||
                    lower.contains("/api/download-apk") ||
                    mimeType?.equals("application/vnd.android.package-archive", ignoreCase = true) == true
                ) {
                    installApkFromUrl(clean)
                } else {
                    openExternal(clean)
                }
            }

            created.webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    val uri = request?.url ?: return false
                    return handleCustomUrl(uri.toString(), uri)
                }

                override fun onPageCommitVisible(view: WebView?, url: String?) {
                    super.onPageCommitVisible(view, url)
                    markBootCompleted()
                    if (::fallbackOverlay.isInitialized) fallbackOverlay.visibility = View.GONE
                    hideSplashSafely()
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    renderCrashCount = 0
                    markBootCompleted()
                    if (::swipeRefresh.isInitialized) swipeRefresh.isRefreshing = false
                    if (::fallbackOverlay.isInitialized) fallbackOverlay.visibility = View.GONE
                    hideSplashSafely()
                    try {
                        CookieManager.getInstance().flush()
                    } catch (_: Throwable) {
                    }
                    dispatchPendingNavigation()
                }

                override fun onReceivedError(
                    view: WebView?,
                    request: WebResourceRequest?,
                    error: WebResourceError?
                ) {
                    if (request?.isForMainFrame == true) {
                        val code = error?.errorCode ?: WebViewClient.ERROR_UNKNOWN
                        val isHardConnectivityError =
                            code == WebViewClient.ERROR_HOST_LOOKUP ||
                            code == WebViewClient.ERROR_CONNECT ||
                            code == WebViewClient.ERROR_TIMEOUT ||
                            code == WebViewClient.ERROR_IO ||
                            code == WebViewClient.ERROR_FAILED_SSL_HANDSHAKE ||
                            code == WebViewClient.ERROR_PROXY_AUTHENTICATION
                        if (!isHardConnectivityError) return

                        if (::swipeRefresh.isInitialized) swipeRefresh.isRefreshing = false
                        hideSplashSafely()
                        showFallbackScreen(
                            "Connection Lost",
                            "Please check your internet connection and tap Retry."
                        )
                    }
                }

                override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
                    recoverDeadWebView(view)
                    return true
                }
            }

            created.webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(
                    webView: WebView?,
                    filePathCallback: ValueCallback<Array<Uri>>?,
                    fileChooserParams: FileChooserParams?
                ): Boolean {
                    if (filePathCallback == null) return false
                    this@MainActivity.filePathCallback?.onReceiveValue(null)
                    this@MainActivity.filePathCallback = filePathCallback
                    return try {
                        val intent = fileChooserParams?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                            addCategory(Intent.CATEGORY_OPENABLE)
                            type = "image/*"
                        }
                        fileChooserLauncher.launch(intent)
                        true
                    } catch (_: Exception) {
                        this@MainActivity.filePathCallback = null
                        false
                    }
                }

                override fun onJsAlert(view: WebView?, url: String?, message: String?, result: JsResult?): Boolean {
                    if (isFinishing || isDestroyed) {
                        result?.cancel()
                        return true
                    }
                    return try {
                        AlertDialog.Builder(this@MainActivity)
                            .setMessage(message)
                            .setPositiveButton(android.R.string.ok) { _, _ -> result?.confirm() }
                            .setOnCancelListener { result?.cancel() }
                            .show()
                        true
                    } catch (_: Exception) {
                        result?.cancel()
                        true
                    }
                }

                override fun onJsConfirm(view: WebView?, url: String?, message: String?, result: JsResult?): Boolean {
                    if (isFinishing || isDestroyed) {
                        result?.cancel()
                        return true
                    }
                    return try {
                        AlertDialog.Builder(this@MainActivity)
                            .setMessage(message)
                            .setPositiveButton(android.R.string.ok) { _, _ -> result?.confirm() }
                            .setNegativeButton(android.R.string.cancel) { _, _ -> result?.cancel() }
                            .setOnCancelListener { result?.cancel() }
                            .show()
                        true
                    } catch (_: Exception) {
                        result?.cancel()
                        true
                    }
                }
            }
        } catch (_: Throwable) {
            try {
                created.destroy()
            } catch (_: Throwable) {
            }
            return null
        }

        return created
    }

    private fun showFallbackScreen(title: String, subtitle: String) {
        hideSplashSafely()
        if (::fallbackOverlay.isInitialized) {
            fallbackTitleView?.text = title
            fallbackSubtitleView?.text = subtitle
            fallbackOverlay.visibility = View.VISIBLE
        }
    }

    private fun recoverDeadWebView(deadView: WebView?) {
        if (isFinishing || isDestroyed) return
        mainHandler.post {
            if (isFinishing || isDestroyed) return@post
            renderCrashCount += 1
            if (renderCrashCount > 2) {
                showFallbackScreen("App View Interrupted", "Tap Retry to reload cleanly.")
                return@post
            }
            try {
                if (::swipeRefresh.isInitialized) {
                    swipeRefresh.removeAllViews()
                }
                try {
                    deadView?.stopLoading()
                    deadView?.removeAllViews()
                    deadView?.destroy()
                } catch (_: Throwable) {
                }
                val rebuilt = createConfiguredWebView(activeBgColor)
                webView = rebuilt
                if (rebuilt == null) {
                    showFallbackScreen(
                        "Android WebView Unavailable",
                        "Enable or update Android System WebView in Play Store, or open in Chrome."
                    )
                    return@post
                }
                if (::swipeRefresh.isInitialized) {
                    swipeRefresh.addView(
                        rebuilt,
                        FrameLayout.LayoutParams(
                            FrameLayout.LayoutParams.MATCH_PARENT,
                            FrameLayout.LayoutParams.MATCH_PARENT
                        )
                    )
                }
                rebuilt.loadUrl(START_URL)
            } catch (_: Throwable) {
                showFallbackScreen("App View Interrupted", "Tap Retry to reload cleanly.")
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        activeBgColor = parseColorSafe("${themeColor}", Color.parseColor("#07080D"))
        try {
            window.statusBarColor = activeBgColor
            window.navigationBarColor = activeBgColor
        } catch (_: Exception) {
        }

        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val previousBootIncomplete = prefs.getBoolean(KEY_BOOT_IN_PROGRESS, false)
        val previousVersionCode = prefs.getInt(KEY_LAST_VERSION_CODE, -1)
        val isVersionUpgrade = previousVersionCode != VERSION_CODE

        if (previousBootIncomplete || isVersionUpgrade) {
            clearCorruptWebViewCache()
        }
        prefs.edit()
            .putBoolean(KEY_BOOT_IN_PROGRESS, true)
            .putInt(KEY_LAST_VERSION_CODE, VERSION_CODE)
            .apply()

        if (ENABLE_NOTIFICATIONS) {
            createNotificationChannel()
        }
        captureIntentNavigation(intent)

        fileChooserLauncher = registerForActivityResult(
            ActivityResultContracts.StartActivityForResult()
        ) { result ->
            val callback = filePathCallback ?: return@registerForActivityResult
            filePathCallback = null
            var results: Array<Uri>? = null
            if (result.resultCode == RESULT_OK) {
                val data = result.data
                val clipData = data?.clipData
                if (clipData != null && clipData.itemCount > 0) {
                    results = Array(clipData.itemCount) { i -> clipData.getItemAt(i).uri }
                } else if (data?.data != null) {
                    results = arrayOf(data.data!!)
                }
            }
            try {
                callback.onReceiveValue(results)
            } catch (_: Exception) {
            }
        }

        rootContainer = FrameLayout(this).apply {
            setBackgroundColor(activeBgColor)
        }

        splashOverlay = buildNativeSplashView()
        fallbackOverlay = buildFallbackView()

        val initialWebView = createConfiguredWebView(activeBgColor)
        webView = initialWebView

        if (initialWebView != null && isVersionUpgrade) {
            try {
                initialWebView.clearCache(true)
            } catch (_: Throwable) {
            }
        }

        swipeRefresh = SwipeRefreshLayout(this).apply {
            isEnabled = false
            setOnRefreshListener {
                webView?.reload() ?: run { isRefreshing = false }
            }
            if (initialWebView != null) {
                addView(
                    initialWebView,
                    FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.MATCH_PARENT,
                        FrameLayout.LayoutParams.MATCH_PARENT
                    )
                )
            }
        }

        rootContainer.addView(swipeRefresh)
        rootContainer.addView(fallbackOverlay)
        rootContainer.addView(splashOverlay)
        setContentView(rootContainer)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val current = webView
                if (current != null && current.canGoBack()) {
                    current.goBack()
                } else {
                    moveTaskToBack(true)
                }
            }
        })

        mainHandler.postDelayed({ hideSplashSafely() }, 2200L)

        if (initialWebView == null) {
            markBootCompleted()
            showFallbackScreen(
                "Android WebView Unavailable",
                "Please enable Android System WebView or tap Open in Browser below."
            )
            return
        }

        val urlToLoad = when {
            pendingStartUrl != null -> {
                val target = pendingStartUrl!!
                pendingStartUrl = null
                target
            }
            else -> START_URL
        }
        initialWebView.loadUrl(urlToLoad)

        if (ENABLE_NOTIFICATIONS && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            initialWebView.postDelayed({
                if (!isFinishing && !isDestroyed &&
                    ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED
                ) {
                    try {
                        ActivityCompat.requestPermissions(
                            this,
                            arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                            NOTIFICATION_REQ_CODE
                        )
                    } catch (_: Exception) {
                    }
                }
            }, 1200L)
        }
    }

    override fun onPause() {
        super.onPause()
        try {
            CookieManager.getInstance().flush()
        } catch (_: Throwable) {
        }
    }

    override fun onDestroy() {
        mainHandler.removeCallbacksAndMessages(null)
        activeApkDownloadReceiver?.let { receiver ->
            try {
                unregisterReceiver(receiver)
            } catch (_: Exception) {
            }
            activeApkDownloadReceiver = null
        }
        webView?.let { wv ->
            try {
                wv.stopLoading()
                wv.removeAllViews()
                wv.destroy()
            } catch (_: Throwable) {
            }
        }
        webView = null
        super.onDestroy()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        captureIntentNavigation(intent)
        pendingStartUrl?.let { target ->
            webView?.loadUrl(target)
            pendingStartUrl = null
        }
        dispatchPendingNavigation()
    }

    private fun captureIntentNavigation(intent: Intent?) {
        pendingActionPage = intent?.getStringExtra("actionPage")
        pendingMatchId = intent?.getStringExtra("targetMatchId")

        val dataUri = intent?.data ?: return
        val scheme = dataUri.scheme?.lowercase() ?: ""
        val pathSegments = dataUri.pathSegments ?: emptyList()
        var refCode: String? = dataUri.getQueryParameter("ref")?.trim()

        if (refCode.isNullOrEmpty()) {
            if (scheme == "sheruesports" && dataUri.host.equals("invite", ignoreCase = true) && pathSegments.isNotEmpty()) {
                refCode = pathSegments[0].trim()
            } else if (pathSegments.size >= 2 && pathSegments[0].equals("invite", ignoreCase = true)) {
                refCode = pathSegments[1].trim()
            }
        }

        if (!refCode.isNullOrEmpty()) {
            val base = START_URL.trimEnd('/')
            pendingStartUrl = "$base/signup?ref=" + Uri.encode(refCode)
        } else if (scheme == "sheruesports") {
            pendingStartUrl = START_URL
        }
    }

    private fun dispatchPendingNavigation() {
        val page = pendingActionPage ?: return
        val matchId = pendingMatchId ?: ""
        pendingActionPage = null
        pendingMatchId = null

        val payload = JSONObject().apply {
            put("actionPage", page)
            if (matchId.isNotEmpty()) put("targetMatchId", matchId)
        }.toString()

        val wv = webView ?: return
        if (isFinishing || isDestroyed) return
        wv.post {
            if (isFinishing || isDestroyed) return@post
            try {
                wv.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('sheru_apk_navigate', { detail: $payload }));",
                    null
                )
            } catch (_: Exception) {
            }
        }
    }

    private fun openInCustomTabOrExternal(url: String) {
        try {
            val tabsIntent = CustomTabsIntent.Builder()
                .setShowTitle(true)
                .build()
            tabsIntent.launchUrl(this, Uri.parse(url))
        } catch (_: Exception) {
            openExternal(url)
        }
    }

    private fun handleCustomUrl(url: String, uri: Uri): Boolean {
        val scheme = uri.scheme?.lowercase() ?: ""
        val host = uri.host?.lowercase() ?: ""
        val lowerUrl = url.lowercase()

        if ((lowerUrl.contains(".apk") || lowerUrl.contains("/api/download-apk")) &&
            (scheme == "http" || scheme == "https")
        ) {
            installApkFromUrl(url)
            return true
        }

        if (scheme == "http" || scheme == "https") {
            if (WEBVIEW_ENGINE == "custom_tabs_hybrid" &&
                (host.endsWith("accounts.google.com") || host.contains("zapupi.com"))
            ) {
                openInCustomTabOrExternal(url)
                return true
            }

            val isInternalAppOrAuthHost =
                (APP_HOST.isNotEmpty() && host.equals(APP_HOST, ignoreCase = true)) ||
                    host.endsWith("firebaseapp.com") ||
                    host.endsWith("firebaseio.com") ||
                    host.endsWith("googleapis.com") ||
                    host.endsWith("accounts.google.com") ||
                    host.endsWith("gstatic.com") ||
                    host.contains("zapupi.com")

            if (isInternalAppOrAuthHost) {
                return false
            }

            openExternal(url)
            return true
        }

        if (scheme == "intent") {
            return try {
                val intent = Intent.parseUri(url, Intent.URI_INTENT_SCHEME)
                if (intent.resolveActivity(packageManager) != null) {
                    startActivity(intent)
                } else {
                    val fallbackUrl = intent.getStringExtra("browser_fallback_url")
                    if (!fallbackUrl.isNullOrEmpty()) {
                        webView?.loadUrl(fallbackUrl)
                    }
                }
                true
            } catch (_: Exception) {
                true
            }
        }

        openExternal(url)
        return true
    }

    private fun openExternal(url: String) {
        val clean = url.trim()
        if (clean.isEmpty()) return
        val lower = clean.lowercase()
        if (lower.startsWith("blob:") || lower.startsWith("data:")) {
            if (!isFinishing && !isDestroyed) {
                Toast.makeText(this, "Preparing file... Please wait or use browser download.", Toast.LENGTH_SHORT).show()
            }
            return
        }
        try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(clean)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(intent)
        } catch (_: Exception) {
            if (!isFinishing && !isDestroyed) {
                Toast.makeText(this, "No compatible app found to open link.", Toast.LENGTH_SHORT).show()
            }
        }
    }

    private fun installApkFromUrl(rawUrl: String) {
        val clean = rawUrl.trim()
        if (clean.isEmpty()) return
        val lower = clean.lowercase()
        if (lower.startsWith("blob:") || lower.startsWith("data:") || lower.contains("/install-app")) {
            openExternal(clean)
            return
        }
        if (!lower.startsWith("http://") && !lower.startsWith("https://")) {
            openExternal(clean)
            return
        }

        try {
            val fileName = "${escapeKotlinString(appSlug)}-update.apk"
            val downloadsDir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
            if (downloadsDir != null && !downloadsDir.exists()) {
                downloadsDir.mkdirs()
            }
            val destFile = File(downloadsDir, fileName)
            if (destFile.exists()) {
                destFile.delete()
            }

            val dm = getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager
            if (dm == null) {
                openExternal(clean)
                return
            }

            val req = DownloadManager.Request(Uri.parse(clean)).apply {
                setTitle("$APP_NAME Update")
                setDescription("Downloading latest Android APK...")
                setMimeType("application/vnd.android.package-archive")
                setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                setAllowedOverMetered(true)
                setAllowedOverRoaming(true)
                setDestinationInExternalFilesDir(this@MainActivity, Environment.DIRECTORY_DOWNLOADS, fileName)
            }

            val downloadId = dm.enqueue(req)
            if (!isFinishing && !isDestroyed) {
                Toast.makeText(this, "Downloading APK update...", Toast.LENGTH_SHORT).show()
            }

            activeApkDownloadReceiver?.let { prev ->
                try {
                    unregisterReceiver(prev)
                } catch (_: Exception) {
                }
            }

            val receiver = object : BroadcastReceiver() {
                override fun onReceive(context: Context?, intent: Intent?) {
                    val finishedId = intent?.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L) ?: -1L
                    if (finishedId != downloadId) return
                    try {
                        unregisterReceiver(this)
                    } catch (_: Exception) {
                    }
                    if (activeApkDownloadReceiver == this) {
                        activeApkDownloadReceiver = null
                    }
                    val cursor = try {
                        dm.query(DownloadManager.Query().setFilterById(downloadId))
                    } catch (_: Exception) {
                        null
                    }
                    var downloadedOk = false
                    cursor?.use { c ->
                        if (c.moveToFirst()) {
                            val statusIdx = c.getColumnIndex(DownloadManager.COLUMN_STATUS)
                            if (statusIdx >= 0 && c.getInt(statusIdx) == DownloadManager.STATUS_SUCCESSFUL) {
                                downloadedOk = true
                            }
                        }
                    }
                    if (downloadedOk && destFile.exists()) {
                        launchApkInstaller(destFile, clean)
                    } else {
                        openExternal(clean)
                    }
                }
            }
            activeApkDownloadReceiver = receiver
            ContextCompat.registerReceiver(
                this,
                receiver,
                IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE),
                ContextCompat.RECEIVER_EXPORTED
            )
        } catch (_: Exception) {
            openExternal(clean)
        }
    }

    private fun launchApkInstaller(apkFile: File, fallbackUrl: String) {
        if (isFinishing || isDestroyed || !apkFile.exists()) {
            openExternal(fallbackUrl)
            return
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
                Toast.makeText(
                    this,
                    "Allow 'Install unknown apps', then tap Install again.",
                    Toast.LENGTH_LONG
                ).show()
                val settingsIntent = Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:\$packageName")
                ).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                startActivity(settingsIntent)
                return
            }

            val apkUri = FileProvider.getUriForFile(this, "\${packageName}.fileprovider", apkFile)
            val installIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(apkUri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            startActivity(installIntent)
        } catch (_: Exception) {
            openExternal(fallbackUrl)
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                val channel = NotificationChannel(
                    NOTIFICATION_CHANNEL_ID,
                    "Match & Room Alerts",
                    NotificationManager.IMPORTANCE_HIGH
                ).apply {
                    description = "Room ID, Password, Match Updates & Notices"
                    enableVibration(true)
                }
                val manager = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                manager?.createNotificationChannel(channel)
            } catch (_: Exception) {
            }
        }
    }

    private fun buildNativeSplashView(): LinearLayout {
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(parseColorSafe("${themeColor}", Color.parseColor("#07080D")))
            setPadding(48, 48, 48, 48)

            val label = TextView(this@MainActivity).apply {
                text = APP_NAME.uppercase()
                textSize = 22f
                typeface = Typeface.DEFAULT_BOLD
                setTextColor(Color.WHITE)
                gravity = Gravity.CENTER
            }
            val progress = ProgressBar(this@MainActivity).apply {
                setPadding(0, 28, 0, 12)
            }
            val sub = TextView(this@MainActivity).apply {
                text = "Loading v$VERSION_NAME..."
                textSize = 12f
                setTextColor(parseColorSafe("${accentColor}", Color.YELLOW))
                gravity = Gravity.CENTER
            }
            addView(label)
            addView(progress)
            addView(sub)
        }
    }

    private fun buildFallbackView(): LinearLayout {
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(parseColorSafe("${themeColor}", Color.parseColor("#07080D")))
            setPadding(64, 64, 64, 64)
            visibility = View.GONE

            val title = TextView(this@MainActivity).apply {
                text = "Connection Lost"
                textSize = 20f
                typeface = Typeface.DEFAULT_BOLD
                setTextColor(Color.WHITE)
                gravity = Gravity.CENTER
            }
            fallbackTitleView = title
            val subtitle = TextView(this@MainActivity).apply {
                text = "Please check your internet connection and tap Retry."
                textSize = 14f
                setTextColor(Color.LTGRAY)
                gravity = Gravity.CENTER
                setPadding(0, 16, 0, 36)
            }
            fallbackSubtitleView = subtitle
            val retryBtn = Button(this@MainActivity).apply {
                text = "Retry App"
                setBackgroundColor(parseColorSafe("${accentColor}", Color.YELLOW))
                setTextColor(Color.BLACK)
                setOnClickListener {
                    fallbackOverlay.visibility = View.GONE
                    renderCrashCount = 0
                    val current = webView
                    if (current != null) {
                        current.loadUrl(START_URL)
                    } else {
                        recoverDeadWebView(null)
                    }
                }
            }
            val browserBtn = Button(this@MainActivity).apply {
                text = "Open in Browser"
                setBackgroundColor(Color.DKGRAY)
                setTextColor(Color.WHITE)
                setOnClickListener {
                    openExternal(START_URL)
                }
            }
            addView(title)
            addView(subtitle)
            addView(retryBtn)
            addView(browserBtn, LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = 20
            })
        }
    }

    inner class SheruAndroidBridge {
        @JavascriptInterface
        fun showNotification(title: String, body: String, actionPage: String?, targetMatchId: String?) {
            if (!ENABLE_NOTIFICATIONS || isFinishing || isDestroyed) return
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                    ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED
                ) {
                    return
                }

                val tapIntent = Intent(this@MainActivity, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                    if (!actionPage.isNullOrEmpty()) putExtra("actionPage", actionPage)
                    if (!targetMatchId.isNullOrEmpty()) putExtra("targetMatchId", targetMatchId)
                }

                val pendingIntent = PendingIntent.getActivity(
                    this@MainActivity,
                    (System.currentTimeMillis() % Int.MAX_VALUE).toInt(),
                    tapIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )

                val notification = NotificationCompat.Builder(this@MainActivity, NOTIFICATION_CHANNEL_ID)
                    .setSmallIcon(R.drawable.ic_stat_notify)
                    .setContentTitle(title.ifEmpty { APP_NAME })
                    .setContentText(body)
                    .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    .setAutoCancel(true)
                    .setContentIntent(pendingIntent)
                    .build()

                NotificationManagerCompat.from(this@MainActivity)
                    .notify((System.currentTimeMillis() % Int.MAX_VALUE).toInt(), notification)
            } catch (_: SecurityException) {
            } catch (_: Exception) {
            }
        }

        @JavascriptInterface
        fun requestNotificationPermission() {
            if (!ENABLE_NOTIFICATIONS) return
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                runOnUiThread {
                    if (isFinishing || isDestroyed) return@runOnUiThread
                    try {
                        ActivityCompat.requestPermissions(
                            this@MainActivity,
                            arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                            NOTIFICATION_REQ_CODE
                        )
                    } catch (_: Exception) {
                    }
                }
            }
        }

        @JavascriptInterface
        fun hasNotificationPermission(): Boolean {
            if (!ENABLE_NOTIFICATIONS) return false
            return try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    ContextCompat.checkSelfPermission(
                        this@MainActivity,
                        Manifest.permission.POST_NOTIFICATIONS
                    ) == PackageManager.PERMISSION_GRANTED
                } else {
                    true
                }
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun openExternalUrl(url: String) {
            runOnUiThread {
                openExternal(url)
            }
        }

        @JavascriptInterface
        fun installApk(url: String) {
            runOnUiThread {
                installApkFromUrl(url)
            }
        }

        @JavascriptInterface
        fun saveBase64File(base64Data: String, fileName: String, mimeType: String?) {
            val safeName = fileName.replace(Regex("[^a-zA-Z0-9._-]"), "-").ifEmpty { "sheru-download.bin" }
            val resolvedMime = mimeType?.takeIf { it.isNotBlank() } ?: "application/octet-stream"
            Thread {
                try {
                    val pureB64 = if (base64Data.contains(",")) base64Data.substringAfter(",") else base64Data
                    val bytes = Base64.decode(pureB64, Base64.DEFAULT)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        val values = ContentValues().apply {
                            put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                            put(MediaStore.Downloads.MIME_TYPE, resolvedMime)
                            put(MediaStore.Downloads.IS_PENDING, 1)
                        }
                        val resolver = contentResolver
                        val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                        if (uri != null) {
                            resolver.openOutputStream(uri)?.use { out ->
                                out.write(bytes)
                            }
                            values.clear()
                            values.put(MediaStore.Downloads.IS_PENDING, 0)
                            resolver.update(uri, values, null, null)
                        }
                    } else {
                        val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                            ?: getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
                        if (dir != null && !dir.exists()) dir.mkdirs()
                        val outFile = File(dir, safeName)
                        FileOutputStream(outFile).use { out ->
                            out.write(bytes)
                        }
                    }
                    runOnUiThread {
                        if (!isFinishing && !isDestroyed) {
                            Toast.makeText(this@MainActivity, "Saved \$safeName to Downloads", Toast.LENGTH_LONG).show()
                        }
                    }
                } catch (_: Exception) {
                    runOnUiThread {
                        if (!isFinishing && !isDestroyed) {
                            Toast.makeText(this@MainActivity, "Could not save \$safeName", Toast.LENGTH_SHORT).show()
                        }
                    }
                }
            }.start()
        }

        @JavascriptInterface
        fun getAppVersion(): String {
            return "$VERSION_NAME ($VERSION_CODE)"
        }

        @JavascriptInterface
        fun getVersionCode(): Int {
            return VERSION_CODE
        }

        @JavascriptInterface
        fun getWebViewEngine(): String {
            return WEBVIEW_ENGINE
        }
    }
}
`;

  const githubWorkflowYml = `name: Build Android APK

on:
  push:
    branches: [ main, master ]
  workflow_dispatch:

jobs:
  build-apk:
    runs-on: ubuntu-latest
    permissions:
      contents: write
    steps:
      - name: Checkout project
        uses: actions/checkout@v4

      - name: Set up JDK 17
        uses: actions/setup-java@v4
        with:
          distribution: 'temurin'
          java-version: '17'

      - name: Set up Android SDK & Gradle 8.7
        uses: gradle/actions/setup-gradle@v4
        with:
          gradle-version: '8.7'

      - name: Accept Android SDK Licenses
        run: |
          if [ -d "$ANDROID_HOME/cmdline-tools/latest/bin" ]; then
            yes | "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --licenses > /dev/null 2>&1 || true
          fi

      - name: Build Debug APK
        run: gradle assembleDebug --no-daemon --stacktrace

      - name: Rename APK Artifact
        run: |
          mkdir -p dist
          cp app/build/outputs/apk/debug/app-debug.apk "dist/${appSlug}-v${versionName}.apk"

      - name: Upload APK Artifact
        uses: actions/upload-artifact@v4
        with:
          name: ${appSlug}-v${versionName}-apk
          path: dist/${appSlug}-v${versionName}.apk
          retention-days: 30

      - name: Publish GitHub Release
        uses: softprops/action-gh-release@v2
        with:
          tag_name: v${versionName}-b${versionCode}
          name: "${appName} v${versionName} (Build ${versionCode})"
          files: dist/${appSlug}-v${versionName}.apk
          overwrite_files: true
        env:
          GITHUB_TOKEN: \${{ secrets.GITHUB_TOKEN }}
`;

  const readmeTxt = `# ${appName} — Android APK Project
Package Name: ${packageName}
Version: ${versionName} (Code ${versionCode})
WebView Engine: ${engineMode}
Notification Permission: ${enableNotifications ? 'ENABLED' : 'DISABLED'}
App URL: ${appUrl}

## Crash-Proof Protections Included
- Missing Android System WebView detection with friendly fallback screen
- Boot watchdog auto-clearing corrupt cache if startup is interrupted
- WebView render-process crash recovery without force-closing
- Android 13+ POST_NOTIFICATIONS runtime prompt + vector notification icon
- Safe FileProvider, Android 14 BroadcastReceiver registration & deep-link guards
`;

  const files: GeneratedProjectFile[] = [
    { path: 'settings.gradle.kts', content: settingsGradleKts },
    { path: 'build.gradle.kts', content: rootBuildGradleKts },
    { path: 'gradle.properties', content: gradleProperties },
    { path: 'gradle/wrapper/gradle-wrapper.properties', content: gradleWrapperProps },
    { path: 'app/build.gradle.kts', content: appBuildGradleKts },
    { path: 'app/proguard-rules.pro', content: proguardRules },
    { path: 'app/src/main/AndroidManifest.xml', content: manifestXml },
    { path: 'app/src/main/res/values/strings.xml', content: stringsXml },
    { path: 'app/src/main/res/values/colors.xml', content: colorsXml },
    { path: 'app/src/main/res/values/themes.xml', content: themesXml },
    { path: 'app/src/main/res/drawable/ic_stat_notify.xml', content: notifyIconXml },
    { path: 'app/src/main/res/xml/file_paths.xml', content: filePathsXml },
    { path: 'app/src/main/res/xml/network_security_config.xml', content: networkSecurityConfigXml },
    { path: `app/src/main/java/${pkgPath}/MainActivity.kt`, content: mainActivityKt },
    { path: '.github/workflows/build-apk.yml', content: githubWorkflowYml },
    { path: 'README.md', content: readmeTxt },
  ];

  if (icon512.length > 0) {
    files.push({ path: 'app/src/main/res/mipmap-xxxhdpi/ic_launcher.png', content: icon512 });
  }
  if (iconRound512.length > 0) {
    files.push({ path: 'app/src/main/res/mipmap-xxxhdpi/ic_launcher_round.png', content: iconRound512 });
  }
  if (iconAdaptiveFg.length > 0) {
    files.push({ path: 'app/src/main/res/mipmap-xxxhdpi/ic_launcher_foreground.png', content: iconAdaptiveFg });
  }
  if (icon192.length > 0) {
    files.push({ path: 'app/src/main/res/mipmap-xxhdpi/ic_launcher.png', content: icon192 });
  }
  if (iconRound192.length > 0) {
    files.push({ path: 'app/src/main/res/mipmap-xxhdpi/ic_launcher_round.png', content: iconRound192 });
  }
  files.push({ path: 'app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml', content: adaptiveLauncherXml });
  files.push({ path: 'app/src/main/res/mipmap-anydpi-v26/ic_launcher_round.xml', content: adaptiveLauncherXml });

  return files;
}

// --- Pure TypeScript Uncompressed (STORE) ZIP Archive Builder with CRC32 ---
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function createZipBlob(files: GeneratedProjectFile[]): Blob {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  for (const file of files) {
    const nameBytes = encoder.encode(file.path);
    const dataBytes =
      typeof file.content === 'string' ? encoder.encode(file.content) : file.content;
    const fileCrc = crc32(dataBytes);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, fileCrc, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, fileCrc, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  const centralDirSize = centralParts.reduce((sum, p) => sum + p.length, 0);
  const endRecord = new Uint8Array(22);
  const ev = new DataView(endRecord.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralDirSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return new Blob([...localParts, ...centralParts, endRecord], {
    type: 'application/zip',
  });
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export interface GitHubApkBuildTriggerResult {
  runUrl: string;
  releasesUrl: string;
  actionsApiUrl: string;
  releaseApiUrl: string;
  repo: string;
  tagName: string;
  apkFileName: string;
  branch: string;
}

export async function pushAndTriggerGitHubApkBuild(params: {
  repoFullName: string;
  githubToken: string;
  branch?: string;
  config: ApkBuilderConfig;
  onProgress?: (msg: string) => void;
}): Promise<GitHubApkBuildTriggerResult> {
  const repo = params.repoFullName
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  if (!/^[^/\s]+\/[^/\s]+$/.test(repo)) {
    throw new Error('Enter GitHub repository as "username/repo-name".');
  }

  const token = params.githubToken.trim();
  if (!token) {
    throw new Error('GitHub Personal Access Token is required.');
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'X-GitHub-Api-Version': '2022-11-28',
  };

  const apiBase = `https://api.github.com/repos/${repo}`;
  const ghFetch = async (url: string, init?: RequestInit) => {
    const res = await fetch(url, { ...init, headers: { ...headers, ...(init?.headers || {}) } });
    if (!res.ok) {
      let errMsg = `GitHub API error (${res.status})`;
      try {
        const j = await res.json();
        if (j?.message) errMsg = j.message;
      } catch {
        // ignore parse error
      }
      throw new Error(errMsg);
    }
    if (res.status === 204) return null;
    return res.json();
  };

  params.onProgress?.('Checking GitHub repository...');
  const repoInfo = await ghFetch(apiBase);
  const targetBranch = params.branch?.trim() || repoInfo.default_branch || 'main';

  params.onProgress?.('Packaging crash-proof Android project...');
  const projectFiles = await generateAndroidProjectFiles(params.config);

  let latestCommitSha = '';
  let baseTreeSha = '';
  try {
    const refData = await ghFetch(`${apiBase}/git/ref/heads/${encodeURIComponent(targetBranch)}`);
    latestCommitSha = refData.object.sha;
    const commitData = await ghFetch(`${apiBase}/git/commits/${latestCommitSha}`);
    baseTreeSha = commitData.tree.sha;
  } catch {
    params.onProgress?.('Initializing repository branch...');
    const initRes = await ghFetch(`${apiBase}/contents/README.md`, {
      method: 'PUT',
      body: JSON.stringify({
        message: 'Initialize repository for APK build',
        content: btoa(`# ${params.config.appName}\n`),
        branch: targetBranch,
      }),
    });
    latestCommitSha = initRes.commit.sha;
    baseTreeSha = initRes.commit.tree.sha;
  }

  params.onProgress?.(`Uploading ${projectFiles.length} project files...`);
  const treeEntries: Array<{ path: string; mode: string; type: string; sha: string }> = [];

  for (const file of projectFiles) {
    const isBinary = file.content instanceof Uint8Array;
    const blobRes = await ghFetch(`${apiBase}/git/blobs`, {
      method: 'POST',
      body: JSON.stringify(
        isBinary
          ? { content: uint8ArrayToBase64(file.content as Uint8Array), encoding: 'base64' }
          : { content: file.content as string, encoding: 'utf-8' }
      ),
    });
    treeEntries.push({
      path: file.path,
      mode: '100644',
      type: 'blob',
      sha: blobRes.sha,
    });
  }

  params.onProgress?.('Creating APK build commit...');
  const newTree = await ghFetch(`${apiBase}/git/trees`, {
    method: 'POST',
    body: JSON.stringify({
      base_tree: baseTreeSha,
      tree: treeEntries,
    }),
  });

  const newCommit = await ghFetch(`${apiBase}/git/commits`, {
    method: 'POST',
    body: JSON.stringify({
      message: `Build ${params.config.appName} v${params.config.versionName} (${params.config.versionCode}) APK`,
      tree: newTree.sha,
      parents: [latestCommitSha],
    }),
  });

  await ghFetch(`${apiBase}/git/refs/heads/${encodeURIComponent(targetBranch)}`, {
    method: 'PATCH',
    body: JSON.stringify({ sha: newCommit.sha, force: true }),
  });

  params.onProgress?.('Starting GitHub Actions APK compiler...');
  try {
    await ghFetch(`${apiBase}/actions/workflows/build-apk.yml/dispatches`, {
      method: 'POST',
      body: JSON.stringify({ ref: targetBranch }),
    });
  } catch {
    // Push trigger automatically queues the workflow
  }

  const appSlug = sanitizeAppSlug(params.config.appName || 'Sheru Esports');
  const versionName = (params.config.versionName || '1.0.0').trim() || '1.0.0';
  const versionCode = Math.max(1, Math.floor(Number(params.config.versionCode) || 1));
  const tagName = `v${versionName}-b${versionCode}`;
  const apkFileName = `${appSlug}-v${versionName}.apk`;

  return {
    runUrl: `https://github.com/${repo}/actions`,
    releasesUrl: `https://github.com/${repo}/releases`,
    actionsApiUrl: `${apiBase}/actions/runs?per_page=1`,
    releaseApiUrl: `${apiBase}/releases/tags/${encodeURIComponent(tagName)}`,
    repo,
    tagName,
    apkFileName,
    branch: targetBranch,
  };
}

export const DEFAULT_APK_SIGNING_SHA256 = SHERU_FIXED_SIGNING_CONFIG.sha256;
