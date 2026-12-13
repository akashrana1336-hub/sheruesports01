# Keep SheruAndroidBridge JavaScript interface intact
-keepclassmembers class com.sheruesports.app.MainActivity$SheruAndroidBridge {
    @android.webkit.JavascriptInterface <methods>;
}
