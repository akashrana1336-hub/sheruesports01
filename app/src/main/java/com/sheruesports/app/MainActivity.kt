package com.sheruesports.app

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
        private const val START_URL = "https://ais-pre-47fdilbywajjegjbge2vnl-147859268228.asia-northeast1.run.app"
        private const val APP_HOST = "ais-pre-47fdilbywajjegjbge2vnl-147859268228.asia-northeast1.run.app"
        private const val APP_NAME = "Sheru Esports"
        private const val VERSION_NAME = "1.0.5"
        private const val VERSION_CODE = 6
        private const val WEBVIEW_ENGINE = "chromium_hardware"
        private const val PREFS_NAME = "sheru_apk_runtime_prefs"
        private const val KEY_LAST_VERSION_CODE = "last_version_code"
        private const val KEY_BOOT_IN_PROGRESS = "boot_in_progress"
        private const val NOTIFICATION_CHANNEL_ID = "sheru_esports_alerts"
        private const val NOTIFICATION_REQ_CODE = 9001
        private const val ENABLE_NOTIFICATIONS = true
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
            created.setLayerType(View.LAYER_TYPE_HARDWARE, null)

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                created.importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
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

        activeBgColor = parseColorSafe("#07080D", Color.parseColor("#07080D"))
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

        val urlToLoad = if (pendingStartUrl != null) {
            val target = pendingStartUrl!!
            pendingStartUrl = null
            target
        } else {
            START_URL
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
            val fileName = "sheru-esports-update.apk"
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
                    Uri.parse("package:$packageName")
                ).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                startActivity(settingsIntent)
                return
            }

            val apkUri = FileProvider.getUriForFile(this, "${packageName}.fileprovider", apkFile)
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
            setBackgroundColor(parseColorSafe("#07080D", Color.parseColor("#07080D")))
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
                setTextColor(parseColorSafe("#F59E0B", Color.YELLOW))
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
            setBackgroundColor(parseColorSafe("#07080D", Color.parseColor("#07080D")))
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
                setBackgroundColor(parseColorSafe("#F59E0B", Color.YELLOW))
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
                            Toast.makeText(this@MainActivity, "Saved $safeName to Downloads", Toast.LENGTH_LONG).show()
                        }
                    }
                } catch (_: Exception) {
                    runOnUiThread {
                        if (!isFinishing && !isDestroyed) {
                            Toast.makeText(this@MainActivity, "Could not save $safeName", Toast.LENGTH_SHORT).show()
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
