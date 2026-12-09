# Keep JavascriptInterface bridge methods intact if ProGuard is enabled in release builds
-keepclassmembers class com.kairosgrill.pos.MainActivity$PrinterBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class com.iposprinter.iposprinterservice.** { *; }
