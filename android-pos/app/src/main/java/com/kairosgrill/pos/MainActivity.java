package com.kairosgrill.pos;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.Dialog;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Color;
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
import android.util.Base64;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.Charset;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

public class MainActivity extends Activity {

    private static final String POS_ADMIN_URL = "https://kairos-grill.vercel.app/admin.html";
    private static final String PRINT_SPOOLER_PACKAGE = "com.android.printspooler";
    private static final String CRASH_PREFS = "kairos_crash_prefs";
    private static final String CRASH_KEY = "last_crash_trace";
    private static final UUID SPP_UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");

    // Hardcoded safe serial / USB printer device paths for Qualcomm msm8909 / Quectel SC20 POS terminals
    // (Explicitly excludes ttyHSL0 kernel debug console)
    private static final String[] SAFE_PRINTER_PORTS = new String[] {
        "/dev/printer",
        "/dev/thermal_printer",
        "/dev/lp0",
        "/dev/usb/lp0",
        "/dev/usb/lp1",
        "/dev/ttyHSL1",
        "/dev/ttyHSL2",
        "/dev/ttyHSL3",
        "/dev/ttyHS0",
        "/dev/ttyHS1",
        "/dev/ttyMSM0",
        "/dev/ttyMSM1",
        "/dev/ttyS1",
        "/dev/ttyS2",
        "/dev/ttyUSB0",
        "/dev/ttyACM0"
    };

    private FrameLayout rootContainer;
    private WebView webView;
    private WebView activePrintWebView;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService printExecutor = Executors.newSingleThreadExecutor();

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        installCrashRecorder();

        try {
            String previousCrash = consumePreviousCrash();
            if (previousCrash != null) {
                showDiagnosticScreen(
                    "تم رصد خطأ سابق في التشغيل",
                    previousCrash,
                    true
                );
                return;
            }
            initializePosWebView();
        } catch (Throwable t) {
            showDiagnosticScreen(
                "تعذر تشغيل واجهة WebView على هذا الجهاز",
                Log.getStackTraceString(t),
                false
            );
        }
    }

    private void installCrashRecorder() {
        final Thread.UncaughtExceptionHandler previousHandler = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, throwable) -> {
            try {
                SharedPreferences prefs = getSharedPreferences(CRASH_PREFS, MODE_PRIVATE);
                prefs.edit()
                    .putString(CRASH_KEY, thread.getName() + ": " + Log.getStackTraceString(throwable))
                    .commit();
            } catch (Exception ignored) {
            }
            if (previousHandler != null) {
                previousHandler.uncaughtException(thread, throwable);
            }
        });
    }

    private String consumePreviousCrash() {
        try {
            SharedPreferences prefs = getSharedPreferences(CRASH_PREFS, MODE_PRIVATE);
            String trace = prefs.getString(CRASH_KEY, null);
            if (trace != null && !trace.trim().isEmpty()) {
                prefs.edit().remove(CRASH_KEY).apply();
                return trace;
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void initializePosWebView() {
        rootContainer = new FrameLayout(this);
        webView = new WebView(this);
        rootContainer.addView(
            webView,
            new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        );
        setContentView(rootContainer);

        configureWebViewSettings(webView, true);

        webView.setWebViewClient(new PosWebViewClient());
        webView.setWebChromeClient(new PosWebChromeClient());

        // تعريف جسر AndroidPrinter قبل تحميل الموقع
        webView.addJavascriptInterface(new PrinterBridge(), "AndroidPrinter");

        // تحميل رابط لوحة الإدارة المنشور
        webView.loadUrl(POS_ADMIN_URL);

        // التحقق من توفر Print Spooler أو طابعة التابلت عند التشغيل
        verifyPrintSpoolerAvailability();
    }

    private void showDiagnosticScreen(String title, String details, boolean allowRetry) {
        ScrollView scrollView = new ScrollView(this);
        scrollView.setBackgroundColor(Color.parseColor("#0B0D0F"));

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(36, 48, 36, 48);

        TextView titleView = new TextView(this);
        titleView.setText(title);
        titleView.setTextColor(Color.parseColor("#FF8000"));
        titleView.setTextSize(18);
        box.addView(titleView);

        TextView hintView = new TextView(this);
        hintView.setText("صوّر هذه الشاشة وأرسلها للمساعدة، أو اضغط إعادة المحاولة:");
        hintView.setTextColor(Color.parseColor("#F4F5F6"));
        hintView.setTextSize(13);
        hintView.setPadding(0, 16, 0, 20);
        box.addView(hintView);

        if (allowRetry) {
            Button retryBtn = new Button(this);
            retryBtn.setText("إعادة المحاولة الآن");
            retryBtn.setBackgroundColor(Color.parseColor("#FF8000"));
            retryBtn.setTextColor(Color.WHITE);
            retryBtn.setGravity(Gravity.CENTER);
            retryBtn.setOnClickListener(v -> {
                try {
                    initializePosWebView();
                } catch (Throwable t) {
                    showDiagnosticScreen("فشل التشغيل مرة أخرى", Log.getStackTraceString(t), false);
                }
            });
            box.addView(retryBtn);
        }

        Button openBrowserBtn = new Button(this);
        openBrowserBtn.setText("فتح في المتصفح مؤقتاً");
        openBrowserBtn.setOnClickListener(v -> openExternalUri(POS_ADMIN_URL));
        LinearLayout.LayoutParams btnParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        btnParams.topMargin = 16;
        box.addView(openBrowserBtn, btnParams);

        TextView traceView = new TextView(this);
        traceView.setText(details != null ? details : "No stack trace");
        traceView.setTextColor(Color.parseColor("#A3ACB3"));
        traceView.setTextSize(11);
        traceView.setPadding(0, 24, 0, 0);
        traceView.setTextIsSelectable(true);
        box.addView(traceView);

        scrollView.addView(box);
        setContentView(scrollView);
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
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

        try {
            CookieManager cookieManager = CookieManager.getInstance();
            cookieManager.setAcceptCookie(true);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                cookieManager.setAcceptThirdPartyCookies(targetWebView, true);
            }
        } catch (Throwable ignored) {
        }
    }

    private boolean isPrintManagerReady() {
        try {
            PrintManager printManager = (PrintManager) getSystemService(Context.PRINT_SERVICE);
            if (printManager == null) {
                return false;
            }
            PackageManager pm = getPackageManager();
            int enabledState = pm.getApplicationEnabledSetting(PRINT_SPOOLER_PACKAGE);
            return enabledState != PackageManager.COMPONENT_ENABLED_STATE_DISABLED
                && enabledState != PackageManager.COMPONENT_ENABLED_STATE_DISABLED_USER;
        } catch (Throwable ignored) {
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
                if (rootContainer != null && activePrintWebView.getParent() == rootContainer) {
                    rootContainer.removeView(activePrintWebView);
                }
                activePrintWebView.stopLoading();
                activePrintWebView.destroy();
            } catch (Throwable ignored) {
            }
            activePrintWebView = null;
        }
    }

    private PrintAttributes buildSafeAndroid6PrintAttributes() {
        PrintAttributes.Builder builder = new PrintAttributes.Builder();
        builder.setMinMargins(PrintAttributes.Margins.NO_MARGINS);
        builder.setColorMode(PrintAttributes.COLOR_MODE_MONOCHROME);
        return builder.build();
    }

    private void printWithPrintSpooler(final WebView sourceWebView, final String jobName) {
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
            printManager.print(safeJobName, adapter, buildSafeAndroid6PrintAttributes());
        } catch (Throwable e) {
            Toast.makeText(
                MainActivity.this,
                "خطأ في Print Spooler: " + e.getMessage(),
                Toast.LENGTH_LONG
            ).show();
        }
    }

    private void launchHtmlPrintJob(final String htmlDocument, final String jobName) {
        mainHandler.post(() -> {
            if (isFinishing() || (Build.VERSION.SDK_INT >= Build.VERSION_CODES.JELLY_BEAN_MR1 && isDestroyed())) {
                return;
            }
            if (rootContainer == null) {
                return;
            }
            destroyActivePrintWebView();

            final WebView receiptWebView = new WebView(MainActivity.this);
            receiptWebView.getSettings().setJavaScriptEnabled(false);
            receiptWebView.getSettings().setDefaultTextEncodingName("UTF-8");
            receiptWebView.setVisibility(View.INVISIBLE);
            rootContainer.addView(
                receiptWebView,
                0,
                new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                )
            );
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
                            printWithPrintSpooler(receiptWebView, jobName);
                        }
                    }, 250);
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

    private String resolveAllowlistedPort(String candidate) {
        if (candidate == null) return null;
        for (String safePort : SAFE_PRINTER_PORTS) {
            if (safePort.equals(candidate.trim())) {
                return safePort;
            }
        }
        return null;
    }

    private boolean tryGrantUserdebugPortAccess(String validatedSafePort) {
        File f = new File(validatedSafePort);
        if (!f.exists()) return false;
        if (f.canWrite()) return true;
        Process proc = null;
        try {
            proc = Runtime.getRuntime().exec(new String[] { "su", "-c", "chmod 666 " + validatedSafePort });
            proc.waitFor();
            return f.canWrite();
        } catch (Throwable ignored) {
            return false;
        } finally {
            if (proc != null) {
                proc.destroy();
            }
        }
    }

    private boolean writeBytesToPort(String validatedSafePort, byte[] payload) {
        if (!tryGrantUserdebugPortAccess(validatedSafePort)) {
            return false;
        }
        try (FileOutputStream fos = new FileOutputStream(new File(validatedSafePort))) {
            fos.write(payload);
            fos.flush();
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private boolean hasBluetoothConnectPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            return true;
        }
        return checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
    }

    @SuppressLint("MissingPermission")
    private boolean writeBytesToBluetoothDevice(String targetAddressOrAny, byte[] payload) {
        if (!hasBluetoothConnectPermission()) {
            return false;
        }
        BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
        if (adapter == null || !adapter.isEnabled()) {
            return false;
        }
        Set<BluetoothDevice> bonded = adapter.getBondedDevices();
        if (bonded == null || bonded.isEmpty()) {
            return false;
        }
        for (BluetoothDevice device : bonded) {
            if (targetAddressOrAny != null && !targetAddressOrAny.isEmpty()
                && !targetAddressOrAny.equalsIgnoreCase(device.getAddress())) {
                continue;
            }
            BluetoothSocket socket = null;
            try {
                socket = device.createRfcommSocketToServiceRecord(SPP_UUID);
                adapter.cancelDiscovery();
                socket.connect();
                OutputStream os = socket.getOutputStream();
                os.write(payload);
                os.flush();
                Thread.sleep(250);
                return true;
            } catch (Throwable ignored) {
            } finally {
                if (socket != null) {
                    try {
                        socket.close();
                    } catch (Throwable ignored) {
                    }
                }
            }
        }
        return false;
    }

    private byte[] decodeEscPosOrText(String base64OrPlain, boolean isBase64) {
        if (!isBase64) {
            String safeText = (base64OrPlain != null ? base64OrPlain : "").replace("€", "EUR");
            byte[] init = new byte[] { 0x1B, 0x40 };
            byte[] body = (safeText + "\n\n\n").getBytes(Charset.forName("ISO-8859-1"));
            byte[] cut = new byte[] { 0x1D, 0x56, 0x42, 0x00 };
            byte[] combined = new byte[init.length + body.length + cut.length];
            System.arraycopy(init, 0, combined, 0, init.length);
            System.arraycopy(body, 0, combined, init.length, body.length);
            System.arraycopy(cut, 0, combined, init.length + body.length, cut.length);
            return combined;
        }
        String pure = base64OrPlain != null && base64OrPlain.contains(",")
            ? base64OrPlain.substring(base64OrPlain.indexOf(",") + 1)
            : (base64OrPlain != null ? base64OrPlain : "");
        return Base64.decode(pure, Base64.DEFAULT);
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
        } catch (Throwable ignored) {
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
            return "msm8909_hybrid";
        }

        @JavascriptInterface
        @SuppressLint("MissingPermission")
        public String getPrinterCapabilitiesJson() {
            JSONObject result = new JSONObject();
            try {
                result.put("model", Build.MODEL);
                result.put("sdk", Build.VERSION.SDK_INT);
                result.put("printSpoolerReady", isPrintManagerReady());

                JSONArray existingPorts = new JSONArray();
                JSONArray writablePorts = new JSONArray();
                for (String port : SAFE_PRINTER_PORTS) {
                    File f = new File(port);
                    if (f.exists()) {
                        existingPorts.put(port);
                        if (f.canWrite()) {
                            writablePorts.put(port);
                        }
                    }
                }
                result.put("existingPorts", existingPorts);
                result.put("writablePorts", writablePorts);

                JSONArray btList = new JSONArray();
                if (hasBluetoothConnectPermission()) {
                    BluetoothAdapter btAdapter = BluetoothAdapter.getDefaultAdapter();
                    if (btAdapter != null && btAdapter.isEnabled()) {
                        Set<BluetoothDevice> bonded = btAdapter.getBondedDevices();
                        if (bonded != null) {
                            for (BluetoothDevice d : bonded) {
                                JSONObject item = new JSONObject();
                                item.put("name", d.getName() != null ? d.getName() : "Bluetooth");
                                item.put("address", d.getAddress());
                                btList.put(item);
                            }
                        }
                    }
                }
                result.put("bluetoothDevices", btList);

                JSONArray printServices = new JSONArray();
                try {
                    PackageManager pm = getPackageManager();
                    List<ResolveInfo> services = pm.queryIntentServices(
                        new Intent("android.printservice.PrintService"),
                        0
                    );
                    if (services != null) {
                        for (ResolveInfo info : services) {
                            if (info.serviceInfo != null) {
                                printServices.put(info.serviceInfo.packageName);
                            }
                        }
                    }
                } catch (Throwable ignored) {
                }
                result.put("printServices", printServices);

                JSONArray discoveredNodes = new JSONArray();
                try {
                    File devDir = new File("/dev");
                    File[] files = devDir.listFiles();
                    if (files != null) {
                        for (File entry : files) {
                            String name = entry.getName();
                            if (name.startsWith("ttyHS") || name.startsWith("ttyMSM")
                                || name.startsWith("ttyUSB") || name.startsWith("ttyACM")
                                || name.startsWith("lp") || name.contains("printer")) {
                                if (!"ttyHSL0".equals(name)) {
                                    discoveredNodes.put("/dev/" + name);
                                }
                            }
                        }
                    }
                } catch (Throwable ignored) {
                }
                result.put("discoveredNodes", discoveredNodes);
            } catch (Throwable ignored) {
            }
            return result.toString();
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
            launchHtmlPrintJob(htmlDocument, jobName);
        }

        @JavascriptInterface
        public void printEscPosBase64(final String base64EscPos, final String preferredTarget) {
            printExecutor.execute(() -> {
                try {
                    byte[] payload = decodeEscPosOrText(base64EscPos, true);
                    if (preferredTarget != null && preferredTarget.startsWith("bt:")) {
                        String addr = preferredTarget.substring(3).trim();
                        if (writeBytesToBluetoothDevice(addr, payload)) {
                            mainHandler.post(() -> Toast.makeText(MainActivity.this, "تمت الطباعة عبر البلوتوث", Toast.LENGTH_SHORT).show());
                            return;
                        }
                    } else if (preferredTarget != null && !preferredTarget.trim().isEmpty()) {
                        String safePort = resolveAllowlistedPort(preferredTarget);
                        if (safePort != null && writeBytesToPort(safePort, payload)) {
                            mainHandler.post(() -> Toast.makeText(MainActivity.this, "تمت الطباعة عبر المنفذ " + safePort, Toast.LENGTH_SHORT).show());
                            return;
                        }
                    }

                    for (String port : SAFE_PRINTER_PORTS) {
                        if (writeBytesToPort(port, payload)) {
                            final String usedPort = port;
                            mainHandler.post(() -> Toast.makeText(MainActivity.this, "تمت الطباعة على " + usedPort, Toast.LENGTH_SHORT).show());
                            return;
                        }
                    }

                    if (writeBytesToBluetoothDevice(null, payload)) {
                        mainHandler.post(() -> Toast.makeText(MainActivity.this, "تمت الطباعة عبر البلوتوث", Toast.LENGTH_SHORT).show());
                        return;
                    }

                    mainHandler.post(() -> Toast.makeText(
                        MainActivity.this,
                        "لم يتم العثور على طابعة بلوتوث أو منفذ داخلي متاح — استخدم Print Spooler",
                        Toast.LENGTH_LONG
                    ).show());
                } catch (final Throwable e) {
                    mainHandler.post(() -> Toast.makeText(
                        MainActivity.this,
                        "خطأ أثناء الطباعة المباشرة: " + e.getMessage(),
                        Toast.LENGTH_LONG
                    ).show());
                }
            });
        }

        @JavascriptInterface
        public void printReceipt(String receiptText) {
            printText(receiptText);
        }

        @JavascriptInterface
        public void printText(String text) {
            String html = wrapPlainTextAsReceiptHtml(text, 58);
            launchHtmlPrintJob(html, "Kairos_Receipt");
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
            launchHtmlPrintJob(html, "Kairos_Receipt_Image");
        }

        @JavascriptInterface
        public void printReceiptBase64(String base64) {
            printBase64(base64);
        }

        @JavascriptInterface
        public void printCurrentPage() {
            mainHandler.post(() -> {
                if (webView != null) {
                    printWithPrintSpooler(webView, "Kairos_Grill_Receipt");
                }
            });
        }
    }

    @Override
    protected void onDestroy() {
        destroyActivePrintWebView();
        printExecutor.shutdown();
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }
}
