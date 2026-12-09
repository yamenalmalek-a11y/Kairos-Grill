package com.kairosgrill.pos;

import android.annotation.SuppressLint;
import android.app.Dialog;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.Message;
import android.os.RemoteException;
import android.util.Base64;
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

import com.iposprinter.iposprinterservice.IPosPrinterCallback;
import com.iposprinter.iposprinterservice.IPosPrinterService;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends AppCompatActivity {

    private static final String POS_ADMIN_URL = "https://kairos-grill.vercel.app/admin.html";
    private static final String Q2_PRINTER_PACKAGE = "com.iposprinter.iposprinterservice";
    private static final String Q2_PRINTER_ACTION = "com.iposprinter.iposprinterservice.IPosPrintService";

    private WebView webView;
    private volatile IPosPrinterService iPosPrinterService;
    private volatile boolean isServiceBound = false;
    private final ExecutorService printerExecutor = Executors.newSingleThreadExecutor();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private final IPosPrinterCallback printerCallback = new IPosPrinterCallback.Stub() {
        @Override
        public void onRunResult(boolean isSuccess) throws RemoteException {
            // Async execution acknowledgment from Q2 printer service
        }

        @Override
        public void onReturnString(String result) throws RemoteException {
            // Optional status payload from Q2 printer service
        }
    };

    private final ServiceConnection serviceConnection = new ServiceConnection() {
        @Override
        public void onServiceConnected(ComponentName name, IBinder service) {
            iPosPrinterService = IPosPrinterService.Stub.asInterface(service);
            isServiceBound = (iPosPrinterService != null);
            mainHandler.post(() -> {
                if (isServiceBound) {
                    Toast.makeText(MainActivity.this, "الطابعة متصلة بنجاح", Toast.LENGTH_LONG).show();
                } else {
                    Toast.makeText(MainActivity.this, "فشل الاتصال بالطابعة: تعذر تهيئة الخدمة", Toast.LENGTH_LONG).show();
                }
            });
        }

        @Override
        public void onServiceDisconnected(ComponentName name) {
            iPosPrinterService = null;
            isServiceBound = false;
            mainHandler.post(() ->
                Toast.makeText(MainActivity.this, "فشل الاتصال بالطابعة: انقطع الاتصال بالخدمة", Toast.LENGTH_LONG).show()
            );
        }
    };

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);
        setContentView(webView);

        configureWebViewSettings(webView, true);

        webView.setWebViewClient(new PosWebViewClient());
        webView.setWebChromeClient(new PosWebChromeClient());

        // تعريف جسر AndroidPrinter قبل تحميل رابط الموقع
        webView.addJavascriptInterface(new PrinterBridge(), "AndroidPrinter");

        // تحميل رابط لوحة الإدارة المنشور
        webView.loadUrl(POS_ADMIN_URL);

        // الاتصال بخدمة طابعة Jicai JP-Q2 الداخلية
        bindQ2PrinterService();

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

    private void bindQ2PrinterService() {
        try {
            Intent intent = new Intent();
            intent.setPackage(Q2_PRINTER_PACKAGE);
            intent.setAction(Q2_PRINTER_ACTION);

            boolean bound = bindService(intent, serviceConnection, Context.BIND_AUTO_CREATE);
            if (!bound) {
                mainHandler.post(() -> Toast.makeText(
                    MainActivity.this,
                    "فشل الاتصال بالطابعة: خدمة com.iposprinter.iposprinterservice غير متوفرة على هذا الجهاز",
                    Toast.LENGTH_LONG
                ).show());
            }
        } catch (Exception e) {
            mainHandler.post(() -> Toast.makeText(
                MainActivity.this,
                "فشل الاتصال بالطابعة: " + e.getMessage(),
                Toast.LENGTH_LONG
            ).show());
        }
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

    private boolean checkPrinterReadyOrNotify(IPosPrinterService service) {
        try {
            int status = service.getPrinterStatus();
            if (status == 1) {
                mainHandler.post(() ->
                    Toast.makeText(MainActivity.this, "الطابعة بدون ورق! ضع رول ورق ثم أعد المحاولة", Toast.LENGTH_LONG).show()
                );
                return false;
            }
            if (status == 2 || status == 3) {
                mainHandler.post(() ->
                    Toast.makeText(MainActivity.this, "حرارة الطابعة مرتفعة، انتظر ثواني ثم حاول مجدداً", Toast.LENGTH_LONG).show()
                );
                return false;
            }
        } catch (Exception ignored) {
            // Proceed to print call if status query is unsupported on specific ROM
        }
        return true;
    }

    public class PrinterBridge {

        @JavascriptInterface
        public boolean isConnected() {
            return iPosPrinterService != null;
        }

        @JavascriptInterface
        public void reconnect() {
            bindQ2PrinterService();
        }

        @JavascriptInterface
        public void printReceipt(String receiptText) {
            printText(receiptText);
        }

        @JavascriptInterface
        public void printText(final String text) {
            final IPosPrinterService service = iPosPrinterService;
            if (service == null) {
                mainHandler.post(() ->
                    Toast.makeText(MainActivity.this, "فشل الطباعة: الطابعة غير متصلة", Toast.LENGTH_LONG).show()
                );
                bindQ2PrinterService();
                return;
            }

            printerExecutor.execute(() -> {
                try {
                    if (!checkPrinterReadyOrNotify(service)) {
                        return;
                    }
                    String safeText = (text != null ? text : "").replace("€", "EUR");
                    service.printerInit(printerCallback);
                    service.printText(safeText + "\n", printerCallback);
                    service.printerFeedLines(3);
                    service.printerPerformPrint(160, printerCallback);
                } catch (final Exception e) {
                    mainHandler.post(() ->
                        Toast.makeText(MainActivity.this, "خطأ أثناء الطباعة: " + e.getMessage(), Toast.LENGTH_LONG).show()
                    );
                }
            });
        }

        @JavascriptInterface
        public void printBase64(final String base64) {
            final IPosPrinterService service = iPosPrinterService;
            if (service == null) {
                mainHandler.post(() ->
                    Toast.makeText(MainActivity.this, "فشل الطباعة: الطابعة غير متصلة", Toast.LENGTH_LONG).show()
                );
                bindQ2PrinterService();
                return;
            }

            printerExecutor.execute(() -> {
                try {
                    if (!checkPrinterReadyOrNotify(service)) {
                        return;
                    }
                    String pureBase64 = base64 != null && base64.contains(",")
                        ? base64.substring(base64.indexOf(",") + 1)
                        : (base64 != null ? base64 : "");
                    byte[] decoded = Base64.decode(pureBase64, Base64.DEFAULT);
                    Bitmap bitmap = BitmapFactory.decodeByteArray(decoded, 0, decoded.length);
                    if (bitmap == null) {
                        throw new IllegalArgumentException("Invalid Base64 bitmap");
                    }

                    service.printerInit(printerCallback);
                    service.printBitmap(1, 16, bitmap, printerCallback);
                    service.printerFeedLines(3);
                    service.printerPerformPrint(160, printerCallback);
                } catch (final Exception e) {
                    mainHandler.post(() ->
                        Toast.makeText(MainActivity.this, "خطأ في طباعة الصورة: " + e.getMessage(), Toast.LENGTH_LONG).show()
                    );
                }
            });
        }

        @JavascriptInterface
        public void printReceiptBase64(String base64) {
            printBase64(base64);
        }
    }

    @Override
    protected void onDestroy() {
        if (isServiceBound) {
            try {
                unbindService(serviceConnection);
            } catch (Exception ignored) {
            }
            isServiceBound = false;
        }
        printerExecutor.shutdown();
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }
}
