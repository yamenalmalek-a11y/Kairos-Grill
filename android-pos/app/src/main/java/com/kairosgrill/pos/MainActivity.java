package com.kairosgrill.pos;

import android.annotation.SuppressLint;
import android.app.Dialog;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.text.TextUtils;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AppCompatActivity;

import java.util.concurrent.atomic.AtomicBoolean;

public class MainActivity extends AppCompatActivity {

    private static final String POS_ADMIN_URL = "https://kairos-grill.vercel.app/admin.html";
    private static final String PRINT_SPOOLER_PACKAGE = "com.android.printspooler";

    private WebView webView;
    private WebView activePrintWebView;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);
        setContentView(webView);

        configureWebViewSettings(webView, true);

        webView.setWebViewClient(new PosWebViewClient());
        webView.setWebChromeClient(new PosWebChromeClient());

        // تعريف جسر AndroidPrinter المرتبط بخدمة Android Print Spooler قبل تحميل الموقع
        webView.addJavascriptInterface(new PrinterBridge(), "AndroidPrinter");

        // تحميل رابط لوحة الإدارة المنشور
        webView.loadUrl(POS_ADMIN_URL);

        // التحقق من توفر خدمة Print Spooler على الجهاز
        verifyPrintSpoolerAvailability();

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (webView != null && webView.canGoBack()) {
                    webView.goBack();
                } else {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                }
            }
        });
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureWebViewSettings(WebView targetWebView, boolean enableMultiWindow) {
        WebSettings settings = targetWebView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setSupportMultipleWindows(enableMultiWindow);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setMediaPlaybackRequiresUserGesture(false);

        // إزالة علامة WebView لمنع حظر تسجيل دخول Google داخل الغلاف
        String defaultUa = settings.getUserAgentString();
        if (defaultUa != null) {
            settings.setUserAgentString(
                defaultUa.replace("; wv)", ")").replace("Version/4.0 ", "")
            );
        }

        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            cookieManager.setAcceptThirdPartyCookies(targetWebView, true);
        }
    }

    private boolean isPrintManagerReady() {
        PrintManager printManager = (PrintManager) getSystemService(Context.PRINT_SERVICE);
        if (printManager == null) {
            return false;
        }
        try {
            PackageManager pm = getPackageManager();
            int enabledState = pm.getApplicationEnabledSetting(PRINT_SPOOLER_PACKAGE);
            return enabledState != PackageManager.COMPONENT_ENABLED_STATE_DISABLED
                && enabledState != PackageManager.COMPONENT_ENABLED_STATE_DISABLED_USER;
        } catch (Exception ignored) {
            return true;
        }
    }

    private void verifyPrintSpoolerAvailability() {
        mainHandler.post(() -> {
            if (isPrintManagerReady()) {
                Toast.makeText(
                    MainActivity.this,
                    "الطباعة جاهزة عبر Print Spooler",
                    Toast.LENGTH_SHORT
                ).show();
            } else {
                Toast.makeText(
                    MainActivity.this,
                    "تطبيق Print Spooler معطّل في إعدادات الجهاز، يرجى تفعيله للطباعة",
                    Toast.LENGTH_LONG
                ).show();
            }
        });
    }

    private void destroyActivePrintWebView() {
        if (activePrintWebView != null) {
            try {
                activePrintWebView.stopLoading();
                activePrintWebView.destroy();
            } catch (Exception ignored) {
            }
            activePrintWebView = null;
        }
    }

    private PrintAttributes buildThermalPrintAttributes(int paperWidthMm) {
        PrintAttributes.Builder builder = new PrintAttributes.Builder();
        int widthMils = paperWidthMm >= 75 ? 3150 : 2283;
        PrintAttributes.MediaSize mediaSize = new PrintAttributes.MediaSize(
            paperWidthMm >= 75 ? "KAIROS_ROLL_80MM" : "KAIROS_ROLL_58MM",
            paperWidthMm >= 75 ? "80mm Thermal Roll" : "58mm Thermal Roll",
            widthMils,
            11692
        );
        builder.setMediaSize(mediaSize);
        builder.setMinMargins(PrintAttributes.Margins.NO_MARGINS);
        builder.setColorMode(PrintAttributes.COLOR_MODE_MONOCHROME);
        return builder.build();
    }

    private void printWithPrintSpooler(final WebView sourceWebView, final String jobName, final int paperWidthMm) {
        if (isFinishing() || (Build.VERSION.SDK_INT >= Build.VERSION_CODES.JELLY_BEAN_MR1 && isDestroyed())) {
            return;
        }
        try {
            PrintManager printManager = (PrintManager) getSystemService(Context.PRINT_SERVICE);
            if (printManager == null) {
                Toast.makeText(
                    MainActivity.this,
                    "تعذر الوصول إلى خدمة Print Spooler على هذا الجهاز",
                    Toast.LENGTH_LONG
                ).show();
                return;
            }
            String safeJobName = (jobName != null && !jobName.trim().isEmpty())
                ? jobName.trim()
                : "Kairos_Grill_Receipt";
            PrintDocumentAdapter adapter;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                adapter = sourceWebView.createPrintDocumentAdapter(safeJobName);
            } else {
                adapter = sourceWebView.createPrintDocumentAdapter();
            }
            printManager.print(safeJobName, adapter, buildThermalPrintAttributes(paperWidthMm));
        } catch (Exception e) {
            Toast.makeText(
                MainActivity.this,
                "خطأ في Print Spooler: " + e.getMessage(),
                Toast.LENGTH_LONG
            ).show();
        }
    }

    private void launchHtmlPrintJob(final String htmlDocument, final String jobName, final int paperWidthMm) {
        mainHandler.post(() -> {
            if (isFinishing() || (Build.VERSION.SDK_INT >= Build.VERSION_CODES.JELLY_BEAN_MR1 && isDestroyed())) {
                return;
            }
            destroyActivePrintWebView();

            final WebView receiptWebView = new WebView(MainActivity.this);
            receiptWebView.getSettings().setJavaScriptEnabled(false);
            receiptWebView.getSettings().setDefaultTextEncodingName("UTF-8");
            activePrintWebView = receiptWebView;

            final AtomicBoolean printDispatched = new AtomicBoolean(false);
            receiptWebView.setWebViewClient(new WebViewClient() {
                @Override
                public void onPageFinished(WebView view, String url) {
                    if (!printDispatched.compareAndSet(false, true)) {
                        return;
                    }
                    mainHandler.postDelayed(() -> {
                        if (activePrintWebView == receiptWebView) {
                            printWithPrintSpooler(receiptWebView, jobName, paperWidthMm);
                        }
                    }, 150);
                }
            });

            receiptWebView.loadDataWithBaseURL(
                "https://kairos-grill.vercel.app/",
                htmlDocument,
                "text/html",
                "UTF-8",
                null
            );
        });
    }

    private String wrapPlainTextAsReceiptHtml(String text, int paperWidthMm) {
        String escaped = TextUtils.htmlEncode(text != null ? text : "");
        int widthMm = paperWidthMm >= 75 ? 74 : 54;
        return "<!DOCTYPE html><html><head><meta charset='UTF-8'>"
            + "<style>"
            + "@page { size: " + (paperWidthMm >= 75 ? "80mm" : "58mm") + " auto; margin: 2mm; }"
            + "body { margin: 0; padding: 3mm 2mm; background: #fff; color: #000; font-family: monospace; }"
            + "pre { margin: 0; width: " + widthMm + "mm; white-space: pre-wrap; word-break: break-word; font-size: 11px; line-height: 1.35; font-weight: 700; }"
            + "</style></head><body><pre>" + escaped + "</pre></body></html>";
    }

    private boolean handleExternalSchemes(String url) {
        if (url == null) return false;
        if (url.startsWith("http://") || url.startsWith("https://")) {
            if (url.contains("wa.me/") || url.contains("api.whatsapp.com")) {
                return openExternalUri(url);
            }
            return false;
        }
        return openExternalUri(url);
    }

    private boolean openExternalUri(String url) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            startActivity(intent);
            return true;
        } catch (Exception ignored) {
            return true;
        }
    }

    private class PosWebViewClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP && request != null && request.getUrl() != null) {
                return handleExternalSchemes(request.getUrl().toString());
            }
            return false;
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            return handleExternalSchemes(url);
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            super.onPageFinished(view, url);
            // توجيه استدعاءات window.print() داخل WebView تلقائياً إلى Android Print Spooler
            String printPolyfill = "(function(){ window.print = function(){ if (window.AndroidPrinter && window.AndroidPrinter.printCurrentPage) { window.AndroidPrinter.printCurrentPage(); } }; })();";
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT) {
                view.evaluateJavascript(printPolyfill, null);
            } else {
                view.loadUrl("javascript:" + printPolyfill);
            }
        }
    }

    private class PosWebChromeClient extends WebChromeClient {
        @Override
        public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
            final Dialog popupDialog = new Dialog(MainActivity.this);
            popupDialog.requestWindowFeature(Window.FEATURE_NO_TITLE);

            final WebView popupWebView = new WebView(MainActivity.this);
            configureWebViewSettings(popupWebView, false);

            popupWebView.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView wv, WebResourceRequest request) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP && request != null && request.getUrl() != null) {
                        return handleExternalSchemes(request.getUrl().toString());
                    }
                    return false;
                }

                @Override
                public boolean shouldOverrideUrlLoading(WebView wv, String url) {
                    return handleExternalSchemes(url);
                }
            });

            popupWebView.setWebChromeClient(new WebChromeClient() {
                @Override
                public void onCloseWindow(WebView window) {
                    if (popupDialog.isShowing()) {
                        popupDialog.dismiss();
                    }
                }
            });

            popupDialog.setContentView(
                popupWebView,
                new ViewGroup.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                )
            );
            if (popupDialog.getWindow() != null) {
                popupDialog.getWindow().setLayout(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                );
            }
            popupDialog.setOnDismissListener(d -> popupWebView.destroy());
            popupDialog.show();

            WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
            transport.setWebView(popupWebView);
            resultMsg.sendToTarget();
            return true;
        }
    }

    public class PrinterBridge {

        @JavascriptInterface
        public boolean isConnected() {
            return isPrintManagerReady();
        }

        @JavascriptInterface
        public String getPrinterType() {
            return "print_spooler";
        }

        @JavascriptInterface
        public void reconnect() {
            verifyPrintSpoolerAvailability();
        }

        @JavascriptInterface
        public void printHtml(String htmlDocument, String jobName, int paperWidthMm) {
            if (htmlDocument == null || htmlDocument.trim().isEmpty()) {
                printCurrentPage();
                return;
            }
            launchHtmlPrintJob(htmlDocument, jobName, paperWidthMm > 0 ? paperWidthMm : 58);
        }

        @JavascriptInterface
        public void printReceipt(String receiptText) {
            printText(receiptText);
        }

        @JavascriptInterface
        public void printText(String text) {
            String html = wrapPlainTextAsReceiptHtml(text, 58);
            launchHtmlPrintJob(html, "Kairos_Receipt", 58);
        }

        @JavascriptInterface
        public void printBase64(String base64) {
            String pureBase64 = base64 != null && base64.contains(",")
                ? base64.substring(base64.indexOf(",") + 1)
                : (base64 != null ? base64 : "");
            String cleanBase64 = pureBase64.replaceAll("[^A-Za-z0-9+/=]", "");
            String html = "<!DOCTYPE html><html><head><meta charset='UTF-8'>"
                + "<style>@page{size:58mm auto;margin:0;}body{margin:0;padding:0;background:#fff;}"
                + "img{display:block;width:100%;height:auto;}</style></head><body>"
                + "<img src='data:image/png;base64," + cleanBase64 + "' alt='Receipt'/>"
                + "</body></html>";
            launchHtmlPrintJob(html, "Kairos_Receipt_Image", 58);
        }

        @JavascriptInterface
        public void printReceiptBase64(String base64) {
            printBase64(base64);
        }

        @JavascriptInterface
        public void printCurrentPage() {
            mainHandler.post(() -> {
                if (webView != null) {
                    printWithPrintSpooler(webView, "Kairos_Grill_Receipt", 58);
                }
            });
        }
    }

    @Override
    protected void onDestroy() {
        destroyActivePrintWebView();
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }
}
