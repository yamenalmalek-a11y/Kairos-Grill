package com.kairosgrill.pos;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.Dialog;
import android.app.PendingIntent;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ProviderInfo;
import android.content.pm.ResolveInfo;
import android.content.pm.ServiceInfo;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.pdf.PdfDocument;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbEndpoint;
import android.hardware.usb.UsbInterface;
import android.hardware.usb.UsbManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintDocumentInfo;
import android.print.PrintManager;
import android.print.pdf.PrintedPdfDocument;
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

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.Charset;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import com.sunmi.peripheral.printer.InnerPrinterCallback;
import com.sunmi.peripheral.printer.InnerPrinterException;
import com.sunmi.peripheral.printer.InnerPrinterManager;
import com.sunmi.peripheral.printer.InnerResultCallback;
import com.sunmi.peripheral.printer.SunmiPrinterService;
import com.sunmi.peripheral.printer.WoyouConsts;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

public class MainActivity extends Activity {

    private static final String POS_ADMIN_URL = "https://kairos-grill.pages.dev/admin.html";
    private static final String WEBVIEW_DOWNLOAD_URL = "https://www.apkmirror.com/apk/google-inc/android-system-webview/";
    private static final String CHROME_PACKAGE = "com.android.chrome";
    private static final String PRINT_SPOOLER_PACKAGE = "com.android.printspooler";
    private static final String PREFS_NAME = "kairos_pos_prefs";
    private static final String KEY_PRINTER_TARGET = "preferred_printer_target";
    private static final String KEY_LAST_CRASH = "last_crash_trace";
    private static final String ACTION_USB_PERMISSION = "com.kairosgrill.pos.USB_PERMISSION";
    private static final String SUNMI_PRINTER_SERVICE_PACKAGE = "woyou.aidlservice.jiuiv5";
    private static final String SUNMI_INNER_TARGET = "sunmi:inner";
    private static final int MAX_BASE64_PAYLOAD_CHARS = 96000;
    private static final UUID SPP_UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");

    // Hardcoded safe serial / USB printer device paths for Qualcomm msm8909 / Quectel SC20 POS terminals
    // (Explicitly excludes ttyHSL0 kernel debug console)
    private static final String[] SAFE_PRINTER_PORTS = new String[] {
        "/dev/printer",
        "/dev/thermal_printer",
        "/dev/pos_printer",
        "/dev/lp0",
        "/dev/usb/lp0",
        "/dev/usb/lp1",
        "/dev/ttyHSL1",
        "/dev/ttyHSL2",
        "/dev/ttyHSL3",
        "/dev/ttyHS0",
        "/dev/ttyHS1",
        "/dev/ttyHS2",
        "/dev/ttyHS3",
        "/dev/ttyMSM0",
        "/dev/ttyMSM1",
        "/dev/ttyMSM2",
        "/dev/ttyS0",
        "/dev/ttyS1",
        "/dev/ttyS2",
        "/dev/ttyS3",
        "/dev/ttyUSB0",
        "/dev/ttyACM0"
    };

    private FrameLayout rootContainer;
    private WebView webView;
    private WebView activePrintWebView;
    private TextView hubStatusView;
    private TextView hubTargetLabel;
    private String lastPendingPrintText;
    private String lastPendingQrData;
    private int lastPendingPaperWidthMm = 80;
    private String lastPendingJobName;
    private boolean isHubVisible = false;
    private boolean usbReceiverRegistered = false;
    private volatile byte[] pendingUsbPayload;
    private volatile boolean pendingUsbReturnToChrome = false;
    private volatile boolean pendingUsbProbeOnly = false;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService printExecutor = Executors.newSingleThreadExecutor();
    private final Object sunmiLock = new Object();
    private volatile SunmiPrinterService sunmiPrinterService;
    private volatile boolean sunmiServiceBound = false;
    private volatile CountDownLatch sunmiConnectLatch;
    private volatile boolean sunmiReadyToastShown = false;

    private final InnerPrinterCallback sunmiPrinterCallback = new InnerPrinterCallback() {
        @Override
        protected void onConnected(SunmiPrinterService service) {
            synchronized (sunmiLock) {
                sunmiPrinterService = service;
                if (sunmiConnectLatch != null) {
                    sunmiConnectLatch.countDown();
                }
            }
            if (!sunmiReadyToastShown) {
                sunmiReadyToastShown = true;
                mainHandler.post(() -> Toast.makeText(
                    MainActivity.this,
                    "طابعة SUNMI المدمجة متصلة وجاهزة للطباعة المباشرة",
                    Toast.LENGTH_SHORT
                ).show());
            }
        }

        @Override
        protected void onDisconnected() {
            synchronized (sunmiLock) {
                sunmiPrinterService = null;
            }
        }
    };

    private final BroadcastReceiver usbPermissionReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (intent == null || !ACTION_USB_PERMISSION.equals(intent.getAction())) {
                return;
            }
            boolean granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false);
            UsbDevice device = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
            final byte[] payload = pendingUsbPayload;
            final boolean returnToChrome = pendingUsbReturnToChrome;
            final boolean probeOnly = pendingUsbProbeOnly;
            pendingUsbPayload = null;
            pendingUsbReturnToChrome = false;
            pendingUsbProbeOnly = false;

            if (granted && device != null && probeOnly) {
                printExecutor.execute(() -> {
                    String probeReport = probeAndPrintUsbPrinterClass(device, payload);
                    updateHubStatus(probeReport, probeReport.startsWith("فشل"));
                });
            } else if (granted && device != null && payload != null && payload.length > 0) {
                printExecutor.execute(() -> {
                    if (writeBytesToUsbDevice(device, payload)) {
                        savePrinterTarget(getUsbTargetKey(device));
                        onEscPosPrintSuccess(
                            "تمت الطباعة بنجاح عبر USB (" + getUsbDeviceDisplayName(device) + ")",
                            returnToChrome
                        );
                    } else {
                        updateHubStatus("تم منح إذن USB لكن تعذر إرسال البيانات للطابعة.", true);
                    }
                });
            } else {
                updateHubStatus("لم يتم منح إذن USB للطابعة.", true);
            }
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        installCrashRecorder();
        registerUsbPermissionReceiver();
        bindSunmiPrinterService();

        if (handleIncomingPrintIntent(getIntent())) {
            return;
        }

        launchMainExperience();
    }

    private boolean isPackageInstalled(String packageName) {
        try {
            PackageInfo info = getPackageManager().getPackageInfo(packageName, 0);
            return info != null;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private boolean isSunmiDevice() {
        String manufacturer = Build.MANUFACTURER != null ? Build.MANUFACTURER.toLowerCase(Locale.US) : "";
        String brand = Build.BRAND != null ? Build.BRAND.toLowerCase(Locale.US) : "";
        String model = Build.MODEL != null ? Build.MODEL.toLowerCase(Locale.US) : "";
        return manufacturer.contains("sunmi")
            || brand.contains("sunmi")
            || model.contains("sunmi")
            || isPackageInstalled(SUNMI_PRINTER_SERVICE_PACKAGE);
    }

    private void bindSunmiPrinterService() {
        if (!isSunmiDevice()) {
            return;
        }
        synchronized (sunmiLock) {
            if (sunmiPrinterService != null) {
                return;
            }
            if (sunmiConnectLatch == null || sunmiConnectLatch.getCount() == 0) {
                sunmiConnectLatch = new CountDownLatch(1);
            }
        }
        try {
            boolean result = InnerPrinterManager.getInstance().bindService(
                getApplicationContext(),
                sunmiPrinterCallback
            );
            sunmiServiceBound = result;
        } catch (InnerPrinterException e) {
            Log.w("KairosSunmi", "InnerPrinterException while binding", e);
        } catch (Throwable t) {
            Log.w("KairosSunmi", "Unable to bind Sunmi printer service", t);
        }
    }

    private SunmiPrinterService ensureSunmiConnected(long timeoutMs) {
        SunmiPrinterService existing = sunmiPrinterService;
        if (existing != null) {
            return existing;
        }
        if (!isSunmiDevice()) {
            return null;
        }
        bindSunmiPrinterService();
        CountDownLatch latch;
        synchronized (sunmiLock) {
            if (sunmiPrinterService != null) {
                return sunmiPrinterService;
            }
            latch = sunmiConnectLatch;
        }
        if (latch != null) {
            try {
                latch.await(timeoutMs, TimeUnit.MILLISECONDS);
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
            }
        }
        return sunmiPrinterService;
    }

    private void setSunmiBold(SunmiPrinterService service, boolean enabled) {
        try {
            service.setPrinterStyle(
                WoyouConsts.ENABLE_BOLD,
                enabled ? WoyouConsts.ENABLE : WoyouConsts.DISABLE
            );
        } catch (Throwable ignored) {
        }
    }

    private String decodeCp858Byte(int b) {
        switch (b) {
            case 0x84: return "ä";
            case 0x94: return "ö";
            case 0x81: return "ü";
            case 0x8E: return "Ä";
            case 0x99: return "Ö";
            case 0x9A: return "Ü";
            case 0xE1: return "ß";
            case 0xD5: return "€";
            case 0xF8: return "°";
            case 0xFA: return "·";
            default:
                if (b == 0x0A || (b >= 0x20 && b <= 0x7E)) {
                    return String.valueOf((char) b);
                }
                return "";
        }
    }

    private String extractTextFromEscPosBytes(byte[] payload) {
        if (payload == null || payload.length == 0) {
            return "";
        }
        StringBuilder sb = new StringBuilder();
        int i = 0;
        while (i < payload.length) {
            int b = payload[i] & 0xFF;
            if (b == 0x1B) {
                // Skip ESC command sequence
                if (i + 1 < payload.length) {
                    int cmd = payload[i + 1] & 0xFF;
                    if (cmd == 0x40) {
                        i += 2; // ESC @
                        continue;
                    }
                    if (cmd == 0x74 || cmd == 0x61 || cmd == 0x45 || cmd == 0x21 || cmd == 0x2D || cmd == 0x33 || cmd == 0x4D) {
                        i += 3; // 3-byte ESC command
                        continue;
                    }
                }
                i += 2;
                continue;
            }
            if (b == 0x1D) {
                // Skip GS command sequence
                if (i + 1 < payload.length) {
                    int cmd = payload[i + 1] & 0xFF;
                    if (cmd == 0x56) {
                        i += 4; // GS V m n (cut paper)
                        continue;
                    }
                    if (cmd == 0x21 || cmd == 0x42 || cmd == 0x68 || cmd == 0x77 || cmd == 0x48) {
                        i += 3; // 3-byte GS command
                        continue;
                    }
                }
                i += 2;
                continue;
            }
            if (b == 0x0D) {
                i++;
                continue;
            }
            sb.append(decodeCp858Byte(b));
            i++;
        }
        return sb.toString().trim();
    }

    private String tryPrintViaSunmiInnerPrinter(byte[] payload, String preferredPlainText, String qrData, int paperWidthMm) {
        SunmiPrinterService service = ensureSunmiConnected(3500);
        if (service == null) {
            return "تعذر الاتصال بخدمة طابعة SUNMI الداخلية.";
        }

        String textToPrint = (preferredPlainText != null && !preferredPlainText.trim().isEmpty())
            ? preferredPlainText
            : extractTextFromEscPosBytes(payload);

        if (textToPrint == null || textToPrint.trim().isEmpty()) {
            return "بيانات الفاتورة فارغة.";
        }

        final float bodySize = paperWidthMm >= 75 ? 26f : 24f;
        final float headerSubSize = paperWidthMm >= 75 ? 24f : 22f;
        final float titleSize = paperWidthMm >= 75 ? 36f : 32f;
        final float bigSize = paperWidthMm >= 75 ? 32f : 28f;
        final int sepLen = paperWidthMm >= 75 ? 32 : 24;
        final String eqSep = new String(new char[sepLen]).replace("\0", "=") + "\n";
        final String dashSep = new String(new char[sepLen]).replace("\0", "-") + "\n";
        final int[] bodyColWidths = paperWidthMm >= 75 ? new int[] { 24, 10 } : new int[] { 18, 9 };
        final int[] totalColWidths = paperWidthMm >= 75 ? new int[] { 20, 10 } : new int[] { 13, 9 };
        final int[] colAlign = new int[] { 0, 2 };

        final CountDownLatch done = new CountDownLatch(1);
        final AtomicBoolean succeeded = new AtomicBoolean(false);
        final StringBuilder errorMsg = new StringBuilder();

        try {
            service.printerInit(null);
            setSunmiBold(service, true);
            service.setAlignment(0, null);
            service.setFontSize(bodySize, null);

            String[] lines = textToPrint.replace("\r\n", "\n").replace("\r", "\n").split("\n");
            boolean inHeader = true;

            for (int idx = 0; idx < lines.length; idx++) {
                String rawLine = lines[idx];
                String trimmed = rawLine.trim();

                if (trimmed.isEmpty()) {
                    service.printText("\n", null);
                    continue;
                }

                if (trimmed.startsWith("===")) {
                    inHeader = false;
                    setSunmiBold(service, true);
                    service.setAlignment(1, null);
                    service.setFontSize(headerSubSize, null);
                    service.printText(eqSep, null);
                    service.setAlignment(0, null);
                    service.setFontSize(bodySize, null);
                    continue;
                }

                if (trimmed.startsWith("---")) {
                    setSunmiBold(service, true);
                    service.setAlignment(1, null);
                    service.setFontSize(headerSubSize, null);
                    service.printText(dashSep, null);
                    service.setAlignment(0, null);
                    service.setFontSize(bodySize, null);
                    continue;
                }

                if (inHeader && idx == 0) {
                    service.setAlignment(1, null);
                    service.setFontSize(titleSize, null);
                    setSunmiBold(service, true);
                    service.printText(trimmed + "\n", null);
                    service.setFontSize(bodySize, null);
                    continue;
                }

                if (inHeader) {
                    service.setAlignment(1, null);
                    service.setFontSize(headerSubSize, null);
                    setSunmiBold(service, true);
                    service.printText(trimmed + "\n", null);
                    continue;
                }

                if (trimmed.startsWith("BESTELLUNG #")) {
                    service.setAlignment(0, null);
                    service.setFontSize(bigSize, null);
                    setSunmiBold(service, true);
                    service.printText(trimmed + "\n", null);
                    service.setFontSize(bodySize, null);
                    continue;
                }

                if (trimmed.startsWith("GESAMT")) {
                    service.setAlignment(0, null);
                    service.setFontSize(bigSize, null);
                    setSunmiBold(service, true);
                    String[] parts = trimmed.split("\\s{2,}", 2);
                    if (parts.length == 2) {
                        service.printColumnsString(
                            new String[] { parts[0].trim(), parts[1].trim() },
                            totalColWidths,
                            colAlign,
                            null
                        );
                    } else {
                        java.util.regex.Matcher m = java.util.regex.Pattern
                            .compile("^(.*?)\\s+([+\\-]?\\d+[.,]\\d{2}\\s*(?:€|EUR))$")
                            .matcher(trimmed);
                        if (m.matches()) {
                            service.printColumnsString(
                                new String[] { m.group(1).trim(), m.group(2).trim() },
                                totalColWidths,
                                colAlign,
                                null
                            );
                        } else {
                            service.printText(trimmed + "\n", null);
                        }
                    }
                    service.setFontSize(bodySize, null);
                    continue;
                }

                if (trimmed.startsWith("Vielen Dank") || trimmed.startsWith("Kairos Grill ·") || trimmed.startsWith("Kairos Grill -")) {
                    service.setAlignment(1, null);
                    service.setFontSize(bodySize, null);
                    setSunmiBold(service, true);
                    service.printText(trimmed + "\n", null);
                    continue;
                }

                // Print label + Euro price lines using native two-column layout so prices stay crisp & right-aligned
                if (trimmed.matches(".*\\s{2,}[+\\-]?\\d+[.,]\\d{2}\\s*(€|EUR)$")) {
                    int splitPos = -1;
                    for (int s = trimmed.length() - 2; s >= 1; s--) {
                        if (trimmed.charAt(s) == ' ' && trimmed.charAt(s - 1) == ' ') {
                            int start = s;
                            while (start > 0 && trimmed.charAt(start - 1) == ' ') {
                                start--;
                            }
                            String rightCandidate = trimmed.substring(s + 1).trim();
                            if (rightCandidate.matches("^[+\\-]?\\d+[.,]\\d{2}\\s*(€|EUR)$")) {
                                splitPos = start;
                                break;
                            }
                        }
                    }
                    if (splitPos > 0) {
                        String leftCol = trimmed.substring(0, splitPos).trim();
                        String rightCol = trimmed.substring(splitPos).trim();
                        service.setAlignment(0, null);
                        service.setFontSize(bodySize, null);
                        setSunmiBold(service, true);
                        service.printColumnsString(
                            new String[] { leftCol, rightCol },
                            bodyColWidths,
                            colAlign,
                            null
                        );
                        continue;
                    }
                }

                service.setAlignment(0, null);
                service.setFontSize(bodySize, null);
                setSunmiBold(service, true);
                service.printText(trimmed + "\n", null);
            }

            if (qrData != null && !qrData.trim().isEmpty()) {
                try {
                    service.printText("\n", null);
                    service.setAlignment(1, null);
                    service.printQRCode(qrData.trim(), 6, 1, null);
                    service.setFontSize(headerSubSize, null);
                    setSunmiBold(service, true);
                    service.printText("QR: Adresse / Kontakt\n", null);
                    service.setAlignment(0, null);
                } catch (Throwable ignored) {
                }
            }

            service.lineWrap(4, new InnerResultCallback() {
                @Override
                public void onRunResult(boolean isSuccess) {
                    if (isSuccess) {
                        succeeded.set(true);
                    } else if (errorMsg.length() == 0) {
                        errorMsg.append("رفضت طابعة SUNMI أمر الطباعة (تحقق من الورق والغطاء).");
                    }
                    done.countDown();
                }

                @Override
                public void onReturnString(String result) {
                }

                @Override
                public void onRaiseException(int code, String msg) {
                    errorMsg.setLength(0);
                    errorMsg.append("خطأ SUNMI (").append(code).append("): ").append(msg != null ? msg : "");
                    done.countDown();
                }

                @Override
                public void onPrintResult(int code, String msg) {
                    if (code == 0) {
                        succeeded.set(true);
                    } else {
                        errorMsg.setLength(0);
                        errorMsg.append("نتيجة الطباعة (").append(code).append("): ").append(msg != null ? msg : "");
                    }
                    done.countDown();
                }
            });

            boolean finished = done.await(6000, TimeUnit.MILLISECONDS);
            if (succeeded.get()) {
                return null;
            }
            if (errorMsg.length() > 0) {
                return errorMsg.toString();
            }
            if (!finished) {
                return null;
            }
            return "لم يتم تأكيد الطباعة من طابعة SUNMI.";
        } catch (Throwable t) {
            return "خطأ أثناء الطباعة على SUNMI: " + t.getMessage();
        }
    }

    private void registerUsbPermissionReceiver() {
        if (usbReceiverRegistered) return;
        try {
            IntentFilter filter = new IntentFilter(ACTION_USB_PERMISSION);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(usbPermissionReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
            } else {
                registerReceiver(usbPermissionReceiver, filter);
            }
            usbReceiverRegistered = true;
        } catch (Throwable ignored) {
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingPrintIntent(intent);
    }

    private void launchMainExperience() {
        String previousCrash = consumePreviousCrash();
        if (!isSystemWebViewAvailable()) {
            showNativePrinterHub(
                "لوحة الطلبات تعمل في متصفح Chrome، وهذا التطبيق جاهز كجسر للطباعة على التابلت.",
                false,
                previousCrash
            );
            return;
        }

        if (previousCrash != null) {
            showNativePrinterHub(
                "حدث خطأ سابق في التشغيل — يمكنك تجربة الطابعة أو فتح اللوحة في Chrome.",
                true,
                previousCrash
            );
            return;
        }

        try {
            initializePosWebView();
        } catch (Throwable t) {
            showNativePrinterHub(
                "تعذر تشغيل WebView على هذا النظام، تم تفعيل وضع الجسر والطباعة المباشرة.",
                false,
                Log.getStackTraceString(t)
            );
        }
    }

    private void installCrashRecorder() {
        final Thread.UncaughtExceptionHandler previousHandler = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, throwable) -> {
            try {
                SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                prefs.edit()
                    .putString(KEY_LAST_CRASH, thread.getName() + ": " + Log.getStackTraceString(throwable))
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
            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            String trace = prefs.getString(KEY_LAST_CRASH, null);
            if (trace != null && !trace.trim().isEmpty()) {
                prefs.edit().remove(KEY_LAST_CRASH).apply();
                return trace;
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private boolean isSystemWebViewAvailable() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            return true;
        }
        try {
            PackageInfo info = getPackageManager().getPackageInfo("com.google.android.webview", 0);
            return info != null && info.applicationInfo != null && info.applicationInfo.enabled;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private String getSavedPrinterTarget() {
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            String saved = prefs.getString(KEY_PRINTER_TARGET, "");
            if ("usb:03EB:2403".equalsIgnoreCase(saved) || "usb:0424:EC00".equalsIgnoreCase(saved)) {
                prefs.edit().remove(KEY_PRINTER_TARGET).apply();
                return "";
            }
            return saved;
        } catch (Throwable ignored) {
            return "";
        }
    }

    private void savePrinterTarget(String target) {
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            prefs.edit().putString(KEY_PRINTER_TARGET, target != null ? target : "").apply();
        } catch (Throwable ignored) {
        }
    }

    private boolean handleIncomingPrintIntent(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) {
            return false;
        }
        Uri uri = intent.getData();
        if (uri == null || !"kairosprint".equalsIgnoreCase(uri.getScheme())) {
            return false;
        }

        String rawData = uri.getQueryParameter("data");
        String plainText = uri.getQueryParameter("text");
        String qrParam = uri.getQueryParameter("qr");
        String widthParam = uri.getQueryParameter("w");
        String jobName = uri.getQueryParameter("job");
        String requestedTarget = uri.getQueryParameter("target");

        if ((rawData == null || rawData.trim().isEmpty())
            && (plainText == null || plainText.trim().isEmpty())) {
            showNativePrinterHub("وصل طلب طباعة فارغ من المتصفح.", true, null);
            return true;
        }

        if (rawData != null && rawData.length() > MAX_BASE64_PAYLOAD_CHARS) {
            showNativePrinterHub("حجم الفاتورة أكبر من الحد المسموح.", true, null);
            return true;
        }

        lastPendingPrintText = (plainText != null && !plainText.trim().isEmpty())
            ? plainText
            : buildFallbackReceiptSample();
        lastPendingQrData = (qrParam != null && !qrParam.trim().isEmpty()) ? qrParam.trim() : null;
        try {
            lastPendingPaperWidthMm = (widthParam != null && Integer.parseInt(widthParam.trim()) >= 75) ? 80 : 58;
        } catch (Throwable ignored) {
            lastPendingPaperWidthMm = 80;
        }
        lastPendingJobName = (jobName != null && !jobName.trim().isEmpty())
            ? jobName.trim()
            : "Kairos_Grill_Receipt";

        String effectiveTarget = (requestedTarget != null && !requestedTarget.trim().isEmpty())
            ? requestedTarget.trim()
            : getSavedPrinterTarget();

        if (!isHubVisible && !isSystemWebViewAvailable()) {
            showNativePrinterHub("جاري طباعة الفاتورة من المتصفح...", false, null);
        }

        if (isSunmiDevice() || sunmiPrinterService != null) {
            printExecutor.execute(() -> {
                String sunmiErr = tryPrintViaSunmiInnerPrinter(
                    null,
                    lastPendingPrintText,
                    lastPendingQrData,
                    lastPendingPaperWidthMm
                );
                if (sunmiErr == null) {
                    savePrinterTarget(SUNMI_INNER_TARGET);
                    onEscPosPrintSuccess("تمت الطباعة مباشرة عبر طابعة SUNMI المدمجة!", true);
                } else {
                    updateHubStatus(sunmiErr, true);
                }
            });
            return true;
        }

        if (rawData != null && !rawData.trim().isEmpty()) {
            byte[] payload = decodeUrlOrStandardBase64(rawData);
            if (payload != null && payload.length > 0) {
                dispatchEscPosPrint(payload, effectiveTarget, lastPendingPrintText, lastPendingJobName, true);
                return true;
            }
        }

        printPlainTextViaPrintSpooler(lastPendingPrintText, lastPendingJobName);
        updateHubStatus("تم فتح Print Spooler لطباعة الفاتورة.", false);
        return true;
    }

    private byte[] decodeUrlOrStandardBase64(String input) {
        try {
            String trimmed = input.trim();
            if (trimmed.contains(",")) {
                trimmed = trimmed.substring(trimmed.indexOf(",") + 1);
            }
            String normalized = trimmed.replace('-', '+').replace('_', '/').replaceAll("\\s+", "");
            int pad = normalized.length() % 4;
            if (pad == 2) normalized += "==";
            else if (pad == 3) normalized += "=";
            return Base64.decode(normalized, Base64.DEFAULT);
        } catch (Throwable ignored) {
            return null;
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void initializePosWebView() {
        isHubVisible = false;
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

    private GradientDrawable makeCardBg(String hexColor, String strokeHex, int radiusDp) {
        GradientDrawable gd = new GradientDrawable();
        gd.setColor(Color.parseColor(hexColor));
        gd.setCornerRadius(dp(radiusDp));
        if (strokeHex != null) {
            gd.setStroke(dp(1), Color.parseColor(strokeHex));
        }
        return gd;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private Button makeStyledButton(String label, String bgHex, String textHex) {
        Button btn = new Button(this);
        btn.setText(label);
        btn.setAllCaps(false);
        btn.setTextSize(14);
        btn.setTypeface(Typeface.DEFAULT_BOLD);
        btn.setTextColor(Color.parseColor(textHex));
        btn.setBackground(makeCardBg(bgHex, null, 12));
        btn.setPadding(dp(16), dp(12), dp(16), dp(12));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        lp.topMargin = dp(10);
        btn.setLayoutParams(lp);
        return btn;
    }

    private void updateHubStatus(final String message, final boolean isError) {
        mainHandler.post(() -> {
            if (hubStatusView != null) {
                hubStatusView.setText(message);
                hubStatusView.setTextColor(Color.parseColor(isError ? "#FCA5A5" : "#4ADE80"));
                hubStatusView.setBackground(
                    makeCardBg(isError ? "#2A1215" : "#0F2417", isError ? "#7F1D1D" : "#166534", 10)
                );
            }
        });
    }

    private void showNativePrinterHub(String initialStatus, boolean isError, String optionalTechTrace) {
        isHubVisible = true;
        ScrollView scrollView = new ScrollView(this);
        scrollView.setBackgroundColor(Color.parseColor("#0B0D0F"));

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(dp(16), dp(20), dp(16), dp(28));

        // Header
        TextView titleView = new TextView(this);
        titleView.setText("Kairos Grill POS — جسر الطابعة");
        titleView.setTextColor(Color.parseColor("#FF8000"));
        titleView.setTextSize(19);
        titleView.setTypeface(Typeface.DEFAULT_BOLD);
        root.addView(titleView);

        TextView deviceInfo = new TextView(this);
        deviceInfo.setText(
            "الجهاز: " + Build.MODEL + " | أندرويد " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")"
        );
        deviceInfo.setTextColor(Color.parseColor("#A3ACB3"));
        deviceInfo.setTextSize(12);
        deviceInfo.setPadding(0, dp(4), 0, dp(12));
        root.addView(deviceInfo);

        // Live Status Banner
        hubStatusView = new TextView(this);
        hubStatusView.setText(initialStatus != null ? initialStatus : "جاهز للطباعة");
        hubStatusView.setTextSize(13);
        hubStatusView.setTypeface(Typeface.DEFAULT_BOLD);
        hubStatusView.setPadding(dp(12), dp(10), dp(12), dp(10));
        hubStatusView.setTextColor(Color.parseColor(isError ? "#FCA5A5" : "#4ADE80"));
        hubStatusView.setBackground(
            makeCardBg(isError ? "#2A1215" : "#0F2417", isError ? "#7F1D1D" : "#166534", 10)
        );
        root.addView(hubStatusView);

        // Explainer Card
        TextView guideView = new TextView(this);
        guideView.setText(
            "ملاحظة: شاشة هذا التابلت لا تحتوي على Android System WebView، لذلك تفتح لوحة الطلبات في Chrome وتضغط «طباعة (Kairos POS)» لإرسال الفاتورة فوراً لهذا الجسر."
        );
        guideView.setTextColor(Color.parseColor("#D1D5DB"));
        guideView.setTextSize(12);
        guideView.setPadding(dp(12), dp(10), dp(12), dp(10));
        guideView.setBackground(makeCardBg("#14171A", "#262B31", 10));
        LinearLayout.LayoutParams guideLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        guideLp.topMargin = dp(10);
        root.addView(guideView, guideLp);

        // Primary Actions
        Button openChromeBtn = makeStyledButton("فتح لوحة الطلبات في Chrome الآن", "#FF8000", "#FFFFFF");
        openChromeBtn.setOnClickListener(v -> openUrlInChrome(POS_ADMIN_URL));
        root.addView(openChromeBtn);

        Button testEscPosBtn = makeStyledButton("اختبار طابعة التابلت (ESC/POS مباشر)", "#16A34A", "#FFFFFF");
        testEscPosBtn.setOnClickListener(v -> runNativeTestEscPosPrint(getSavedPrinterTarget()));
        root.addView(testEscPosBtn);

        Button testSpoolerBtn = makeStyledButton("اختبار طباعة النظام (Print Spooler)", "#1E3A8A", "#FFFFFF");
        testSpoolerBtn.setOnClickListener(v -> {
            String textToPrint = lastPendingPrintText != null ? lastPendingPrintText : buildFallbackReceiptSample();
            String job = lastPendingJobName != null ? lastPendingJobName : "Kairos_Test_Print";
            printPlainTextViaPrintSpooler(textToPrint, job);
            updateHubStatus("تم فتح Print Spooler بنجاح — اختر الطابعة من القائمة.", false);
        });
        root.addView(testSpoolerBtn);

        if (lastPendingPrintText != null && !lastPendingPrintText.trim().isEmpty()) {
            Button backToChromeBtn = makeStyledButton("العودة إلى Chrome", "#262B31", "#F4F5F6");
            backToChromeBtn.setOnClickListener(v -> moveTaskToBack(true));
            root.addView(backToChromeBtn);
        }

        // Port & Bluetooth Target Picker Card
        LinearLayout portsCard = new LinearLayout(this);
        portsCard.setOrientation(LinearLayout.VERTICAL);
        portsCard.setPadding(dp(12), dp(12), dp(12), dp(12));
        portsCard.setBackground(makeCardBg("#14171A", "#262B31", 12));
        LinearLayout.LayoutParams portsLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        portsLp.topMargin = dp(14);
        root.addView(portsCard, portsLp);

        hubTargetLabel = new TextView(this);
        String savedTarget = getSavedPrinterTarget();
        hubTargetLabel.setText(
            "منفذ الطباعة المحدد: " + (savedTarget.isEmpty() ? "تلقائي (يفحص كل المنافذ)" : savedTarget)
        );
        hubTargetLabel.setTextColor(Color.parseColor("#F4F5F6"));
        hubTargetLabel.setTextSize(13);
        hubTargetLabel.setTypeface(Typeface.DEFAULT_BOLD);
        portsCard.addView(hubTargetLabel);

        TextView portsSub = new TextView(this);
        portsSub.setText("اضغط على أي منفذ أو جهاز بلوتوث بالأسفل لحفظه وتجربة الطباعة عليه فوراً:");
        portsSub.setTextColor(Color.parseColor("#A3ACB3"));
        portsSub.setTextSize(11);
        portsSub.setPadding(0, dp(4), 0, dp(8));
        portsCard.addView(portsSub);

        if (isSunmiDevice() || sunmiPrinterService != null) {
            Button sunmiBtn = makeStyledButton("طابعة SUNMI المدمجة (مباشر داخلي)", "#16A34A", "#FFFFFF");
            sunmiBtn.setOnClickListener(v -> {
                savePrinterTarget(SUNMI_INNER_TARGET);
                hubTargetLabel.setText("منفذ الطباعة المحدد: طابعة SUNMI المدمجة");
                runNativeTestEscPosPrint(SUNMI_INNER_TARGET);
            });
            portsCard.addView(sunmiBtn);
        }

        Button autoBtn = makeStyledButton("تلقائي (Auto Scan)", "#1C2024", "#F4F5F6");
        autoBtn.setOnClickListener(v -> {
            savePrinterTarget("");
            hubTargetLabel.setText("منفذ الطباعة المحدد: تلقائي (يفحص كل المنافذ)");
            runNativeTestEscPosPrint("");
        });
        portsCard.addView(autoBtn);

        List<String> existingPorts = findExistingSafePorts();
        for (final String port : existingPorts) {
            File f = new File(port);
            String permNote = f.canWrite() ? " (قابل للكتابة)" : " (يحتاج تصريح)";
            Button portBtn = makeStyledButton("اختبار المنفذ: " + port + permNote, "#1C2024", "#FF8000");
            portBtn.setOnClickListener(v -> {
                savePrinterTarget(port);
                hubTargetLabel.setText("منفذ الطباعة المحدد: " + port);
                runNativeTestEscPosPrint(port);
            });
            portsCard.addView(portBtn);
        }

        List<UsbDevice> usbDevices = findUsbPrinterCandidates();
        for (final UsbDevice usbDev : usbDevices) {
            final String usbKey = getUsbTargetKey(usbDev);
            final String label = getUsbDeviceDisplayName(usbDev);
            Button usbBtn = makeStyledButton("USB: " + label, "#1C2024", "#38BDF8");
            usbBtn.setOnClickListener(v -> {
                savePrinterTarget(usbKey);
                hubTargetLabel.setText("منفذ الطباعة المحدد: " + label);
                runNativeTestEscPosPrint(usbKey);
            });
            portsCard.addView(usbBtn);
        }

        final UsbDevice kioskAtmelUsb = findUsbDeviceByVidPid(0x03EB, 0x2403);
        if (kioskAtmelUsb != null) {
            Button probeAtmelBtn = makeStyledButton(
                "فحص وتجربة USB Printer: 03EB:2403 (iface 1 c=7)",
                "#1C2024",
                "#FBBF24"
            );
            probeAtmelBtn.setOnClickListener(v -> runUsbPrinterClassProbe(kioskAtmelUsb));
            portsCard.addView(probeAtmelBtn);
        }

        List<BluetoothDevice> btDevices = findBondedBluetoothDevices();
        for (final BluetoothDevice dev : btDevices) {
            @SuppressLint("MissingPermission")
            String devName = dev.getName() != null ? dev.getName() : "Bluetooth Printer";
            final String btVal = "bt:" + dev.getAddress();
            Button btBtn = makeStyledButton("بلوتوث: " + devName + " (" + dev.getAddress() + ")", "#1C2024", "#4ADE80");
            btBtn.setOnClickListener(v -> {
                savePrinterTarget(btVal);
                hubTargetLabel.setText("منفذ الطباعة المحدد: " + devName);
                runNativeTestEscPosPrint(btVal);
            });
            portsCard.addView(btBtn);
        }

        if (existingPorts.isEmpty() && usbDevices.isEmpty() && btDevices.isEmpty() && kioskAtmelUsb == null) {
            TextView noneView = new TextView(this);
            noneView.setText("لم يظهر منفذ /dev أو USB أو بلوتوث — جرّب «اختبار طباعة النظام (Print Spooler)» بالأعلى.");
            noneView.setTextColor(Color.parseColor("#FBBF24"));
            noneView.setTextSize(11);
            noneView.setPadding(0, dp(8), 0, 0);
            portsCard.addView(noneView);
        }

        // Optional Android System WebView button
        Button installWebViewBtn = makeStyledButton(
            "تثبيت Android System WebView (اختياري لفتح التطبيق داخلياً)",
            "#1C2024",
            "#A3ACB3"
        );
        installWebViewBtn.setOnClickListener(v -> openUrlInChrome(WEBVIEW_DOWNLOAD_URL));
        root.addView(installWebViewBtn);

        // Hardware & Print Services Diagnostics Card
        TextView diagHeader = new TextView(this);
        diagHeader.setText("تشخيص منافذ وخدمات الطباعة في التابلت:");
        diagHeader.setTextColor(Color.parseColor("#A3ACB3"));
        diagHeader.setTextSize(12);
        diagHeader.setTypeface(Typeface.DEFAULT_BOLD);
        diagHeader.setPadding(0, dp(16), 0, dp(6));
        root.addView(diagHeader);

        final String[] diagTextHolder = new String[] { "جاري تحليل الطابعة وحزم النظام..." };

        Button copyDiagBtn = makeStyledButton("نسخ التشخيص الكامل (للمساعدة)", "#262B31", "#F4F5F6");
        copyDiagBtn.setOnClickListener(v -> {
            try {
                ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm != null) {
                    cm.setPrimaryClip(ClipData.newPlainText("Kairos Diagnostics", diagTextHolder[0]));
                    Toast.makeText(MainActivity.this, "تم نسخ التقرير الكامل", Toast.LENGTH_SHORT).show();
                }
            } catch (Throwable ignored) {
            }
        });
        root.addView(copyDiagBtn);

        final TextView diagBody = new TextView(this);
        diagBody.setText(diagTextHolder[0]);
        diagBody.setTextColor(Color.parseColor("#9CA3AF"));
        diagBody.setTextSize(10.5f);
        diagBody.setTypeface(Typeface.MONOSPACE);
        diagBody.setPadding(dp(10), dp(10), dp(10), dp(10));
        diagBody.setBackground(makeCardBg("#111417", "#262B31", 10));
        diagBody.setTextIsSelectable(true);
        LinearLayout.LayoutParams diagLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        diagLp.topMargin = dp(8);
        root.addView(diagBody, diagLp);

        printExecutor.execute(() -> {
            final String fullDiag = buildHardwareDiagnosticsSummary(optionalTechTrace);
            mainHandler.post(() -> {
                diagTextHolder[0] = fullDiag;
                diagBody.setText(fullDiag);
            });
        });

        scrollView.addView(root);
        setContentView(scrollView);
    }

    private String buildFallbackReceiptSample() {
        return "KAIROS GRILL\n"
            + "Schiffbauerring 59, Rostock\n"
            + "==============================\n"
            + "TEST PRINT / طابعة التابلت\n"
            + "Device: " + Build.MODEL + " (API " + Build.VERSION.SDK_INT + ")\n"
            + "==============================\n"
            + "1x Kairos Grill Test OK   1,00 EUR\n"
            + "------------------------------\n"
            + "GESAMT                    1,00 EUR\n"
            + "==============================\n"
            + "Vielen Dank!\n";
    }

    private void runNativeTestEscPosPrint(String preferredTarget) {
        updateHubStatus("جاري إرسال اختبار الطباعة...", false);
        byte[] payload = decodeEscPosOrText(buildFallbackReceiptSample(), false);
        dispatchEscPosPrint(payload, preferredTarget, buildFallbackReceiptSample(), "Kairos_Test_Print", false);
    }

    private void dispatchEscPosPrint(
        final byte[] payload,
        final String preferredTarget,
        final String fallbackPlainText,
        final String jobName,
        final boolean fromExternalBrowser
    ) {
        printExecutor.execute(() -> {
            try {
                if (SUNMI_INNER_TARGET.equalsIgnoreCase(preferredTarget)) {
                    String sunmiErr = tryPrintViaSunmiInnerPrinter(
                        payload,
                        fallbackPlainText,
                        lastPendingQrData,
                        lastPendingPaperWidthMm
                    );
                    if (sunmiErr == null) {
                        savePrinterTarget(SUNMI_INNER_TARGET);
                        onEscPosPrintSuccess("تمت الطباعة مباشرة عبر طابعة SUNMI المدمجة!", fromExternalBrowser);
                        return;
                    }
                    updateHubStatus(sunmiErr, true);
                    return;
                } else if (preferredTarget != null && preferredTarget.startsWith("usb:")) {
                    UsbDevice targetUsb = findUsbDeviceByTargetKey(preferredTarget);
                    if (targetUsb != null) {
                        int usbStatus = tryPrintViaUsbDevice(targetUsb, payload, fromExternalBrowser);
                        if (usbStatus == 1) {
                            onEscPosPrintSuccess(
                                "تمت الطباعة بنجاح عبر USB (" + getUsbDeviceDisplayName(targetUsb) + ")",
                                fromExternalBrowser
                            );
                            return;
                        }
                        if (usbStatus == 2) {
                            updateHubStatus("اضغط «موافق» على نافذة إذن طابعة USB الظاهرة على الشاشة.", false);
                            return;
                        }
                    }
                } else if (preferredTarget != null && preferredTarget.startsWith("bt:")) {
                    String addr = preferredTarget.substring(3).trim();
                    if (writeBytesToBluetoothDevice(addr, payload)) {
                        onEscPosPrintSuccess("تمت الطباعة بنجاح عبر البلوتوث (" + addr + ")", fromExternalBrowser);
                        return;
                    }
                } else if (preferredTarget != null && !preferredTarget.trim().isEmpty()) {
                    String safePort = resolveAllowlistedPort(preferredTarget);
                    if (safePort != null) {
                        String portErr = tryWritePortDetailed(safePort, payload);
                        if (portErr == null) {
                            onEscPosPrintSuccess("تمت الطباعة بنجاح على المنفذ " + safePort, fromExternalBrowser);
                            return;
                        } else {
                            updateHubStatus("فشل الإرسال للمنفذ " + safePort + ":\n" + portErr, true);
                            return;
                        }
                    }
                }

                // Auto-detect SUNMI built-in thermal printer FIRST using native printText API
                if (isSunmiDevice() || sunmiPrinterService != null) {
                    String sunmiErr = tryPrintViaSunmiInnerPrinter(
                        payload,
                        fallbackPlainText,
                        lastPendingQrData,
                        lastPendingPaperWidthMm
                    );
                    if (sunmiErr == null) {
                        savePrinterTarget(SUNMI_INNER_TARGET);
                        onEscPosPrintSuccess("تمت الطباعة مباشرة عبر طابعة SUNMI المدمجة!", fromExternalBrowser);
                        return;
                    }
                    Log.w("KairosSunmi", "Sunmi auto-print failed, falling back: " + sunmiErr);
                }

                StringBuilder portFailures = new StringBuilder();
                for (String port : SAFE_PRINTER_PORTS) {
                    File pf = new File(port);
                    if (!pf.exists()) continue;
                    String portErr = tryWritePortDetailed(port, payload);
                    if (portErr == null) {
                        savePrinterTarget(port);
                        onEscPosPrintSuccess("تمت الطباعة بنجاح على المنفذ " + port, fromExternalBrowser);
                        return;
                    }
                    portFailures.append(port).append(": ").append(portErr).append(" | ");
                }

                List<UsbDevice> usbCandidates = findUsbPrinterCandidates();
                for (UsbDevice usbDev : usbCandidates) {
                    int usbStatus = tryPrintViaUsbDevice(usbDev, payload, fromExternalBrowser);
                    if (usbStatus == 1) {
                        savePrinterTarget(getUsbTargetKey(usbDev));
                        onEscPosPrintSuccess(
                            "تمت الطباعة بنجاح عبر USB (" + getUsbDeviceDisplayName(usbDev) + ")",
                            fromExternalBrowser
                        );
                        return;
                    }
                    if (usbStatus == 2) {
                        updateHubStatus("اضغط «موافق» على نافذة إذن طابعة USB الظاهرة على الشاشة.", false);
                        return;
                    }
                }

                if (writeBytesToBluetoothDevice(null, payload)) {
                    onEscPosPrintSuccess("تمت الطباعة بنجاح عبر البلوتوث", fromExternalBrowser);
                    return;
                }

                final String failSummary = portFailures.toString().trim();
                mainHandler.post(() -> {
                    if (fromExternalBrowser && fallbackPlainText != null && !fallbackPlainText.trim().isEmpty()) {
                        updateHubStatus(
                            "لم يتم العثور على منفذ ESC/POS متاح — تم فتح Print Spooler تلقائياً.",
                            false
                        );
                        printPlainTextViaPrintSpooler(fallbackPlainText, jobName);
                    } else {
                        String msg = failSummary.isEmpty()
                            ? "لم يظهر منفذ طابعة (/dev أو USB أو بلوتوث). صوّر التقرير بالأسفل."
                            : "تفاصيل الفشل: " + failSummary + " — صوّر التقرير بالأسفل.";
                        updateHubStatus(msg, true);
                    }
                });
            } catch (final Throwable e) {
                updateHubStatus("خطأ أثناء الطباعة: " + e.getMessage(), true);
            }
        });
    }

    private void onEscPosPrintSuccess(final String message, final boolean returnToChrome) {
        mainHandler.post(() -> {
            Toast.makeText(MainActivity.this, message, Toast.LENGTH_SHORT).show();
            updateHubStatus(message, false);
            if (hubTargetLabel != null) {
                String saved = getSavedPrinterTarget();
                hubTargetLabel.setText(
                    "منفذ الطباعة المحدد: " + (saved.isEmpty() ? "تلقائي" : saved)
                );
            }
            if (returnToChrome) {
                mainHandler.postDelayed(() -> {
                    if (!isFinishing()) {
                        moveTaskToBack(true);
                    }
                }, 900);
            }
        });
    }

    // Pure-Android Print Spooler PDF renderer (works even when Android System WebView is missing)
    private void printPlainTextViaPrintSpooler(final String plainText, final String jobName) {
        if (isFinishing() || (Build.VERSION.SDK_INT >= Build.VERSION_CODES.JELLY_BEAN_MR1 && isDestroyed())) {
            return;
        }
        try {
            PrintManager printManager = (PrintManager) getSystemService(Context.PRINT_SERVICE);
            if (printManager == null) {
                Toast.makeText(this, "خدمة Print Spooler غير متوفرة", Toast.LENGTH_LONG).show();
                return;
            }
            final String safeJob = (jobName != null && !jobName.trim().isEmpty()) ? jobName.trim() : "Kairos_Receipt";
            final String safeText = plainText != null ? plainText : buildFallbackReceiptSample();

            PrintDocumentAdapter adapter = new PrintDocumentAdapter() {
                private PrintedPdfDocument pdfDocument;
                private int totalPages = 1;

                @Override
                public void onLayout(
                    PrintAttributes oldAttributes,
                    PrintAttributes newAttributes,
                    CancellationSignal cancellationSignal,
                    LayoutResultCallback callback,
                    Bundle extras
                ) {
                    pdfDocument = new PrintedPdfDocument(MainActivity.this, newAttributes);
                    if (cancellationSignal != null && cancellationSignal.isCanceled()) {
                        callback.onLayoutCancelled();
                        return;
                    }
                    totalPages = 1;
                    PrintDocumentInfo info = new PrintDocumentInfo.Builder(safeJob + ".pdf")
                        .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT)
                        .setPageCount(totalPages)
                        .build();
                    callback.onLayoutFinished(info, true);
                }

                @Override
                public void onWrite(
                    PageRange[] pages,
                    ParcelFileDescriptor destination,
                    CancellationSignal cancellationSignal,
                    WriteResultCallback callback
                ) {
                    if (pdfDocument == null) {
                        callback.onWriteFailed("PDF document not initialized");
                        return;
                    }
                    PdfDocument.Page page = pdfDocument.startPage(0);
                    if (cancellationSignal != null && cancellationSignal.isCanceled()) {
                        pdfDocument.close();
                        pdfDocument = null;
                        callback.onWriteCancelled();
                        return;
                    }

                    Canvas canvas = page.getCanvas();
                    Paint paint = new Paint();
                    paint.setColor(Color.BLACK);
                    paint.setTypeface(Typeface.MONOSPACE);
                    paint.setTextSize(8.5f);
                    paint.setAntiAlias(true);

                    float x = 10f;
                    float y = 20f;
                    float lineHeight = 11.5f;
                    String[] lines = safeText.split("\\r?\\n");
                    for (String line : lines) {
                        if (y > canvas.getHeight() - 16f) {
                            break;
                        }
                        canvas.drawText(line, x, y, paint);
                        y += lineHeight;
                    }

                    pdfDocument.finishPage(page);
                    try (FileOutputStream fos = new FileOutputStream(destination.getFileDescriptor())) {
                        pdfDocument.writeTo(fos);
                        callback.onWriteFinished(new PageRange[] { PageRange.ALL_PAGES });
                    } catch (IOException e) {
                        callback.onWriteFailed(e.getMessage());
                    } finally {
                        pdfDocument.close();
                        pdfDocument = null;
                    }
                }
            };

            printManager.print(safeJob, adapter, buildSafeAndroid6PrintAttributes());
        } catch (Throwable e) {
            Toast.makeText(this, "خطأ في Print Spooler: " + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    private List<String> findExistingSafePorts() {
        List<String> list = new ArrayList<>();
        for (String port : SAFE_PRINTER_PORTS) {
            try {
                File f = new File(port);
                if (f.exists()) {
                    list.add(port);
                }
            } catch (Throwable ignored) {
            }
        }
        return list;
    }

    @SuppressLint("MissingPermission")
    private List<BluetoothDevice> findBondedBluetoothDevices() {
        List<BluetoothDevice> list = new ArrayList<>();
        if (!hasBluetoothConnectPermission()) {
            return list;
        }
        try {
            BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
            if (adapter != null && adapter.isEnabled()) {
                Set<BluetoothDevice> bonded = adapter.getBondedDevices();
                if (bonded != null) {
                    list.addAll(bonded);
                }
            }
        } catch (Throwable ignored) {
        }
        return list;
    }

    private String getUsbTargetKey(UsbDevice device) {
        return String.format(Locale.US, "usb:%04X:%04X", device.getVendorId(), device.getProductId());
    }

    private String getUsbDeviceDisplayName(UsbDevice device) {
        String prod = null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            try {
                prod = device.getProductName();
            } catch (Throwable ignored) {
            }
        }
        String hexId = String.format(Locale.US, "%04X:%04X", device.getVendorId(), device.getProductId());
        return (prod != null && !prod.trim().isEmpty()) ? prod.trim() + " (" + hexId + ")" : hexId;
    }

    private UsbEndpoint findBulkOutEndpoint(UsbInterface iface) {
        for (int i = 0; i < iface.getEndpointCount(); i++) {
            UsbEndpoint ep = iface.getEndpoint(i);
            if (ep.getType() == UsbConstants.USB_ENDPOINT_XFER_BULK
                && ep.getDirection() == UsbConstants.USB_DIR_OUT) {
                return ep;
            }
        }
        return null;
    }

    private UsbInterface findBestPrinterInterface(UsbDevice device) {
        // Ignore known non-printer composite chips on T-Connect V2 (03EB:2403 Atmel MSC+KYB, 0424:EC00 LAN95xx)
        int vid = device.getVendorId();
        int pid = device.getProductId();
        if ((vid == 0x03EB && pid == 0x2403) || (vid == 0x0424 && pid == 0xEC00)) {
            return null;
        }
        UsbInterface cdcData = null;
        for (int i = 0; i < device.getInterfaceCount(); i++) {
            UsbInterface iface = device.getInterface(i);
            if (findBulkOutEndpoint(iface) == null) {
                continue;
            }
            int cls = iface.getInterfaceClass();
            if (cls == UsbConstants.USB_CLASS_PRINTER) {
                return iface;
            }
            if (cls == UsbConstants.USB_CLASS_CDC_DATA || cls == UsbConstants.USB_CLASS_COMM) {
                if (cdcData == null) cdcData = iface;
            }
        }
        return cdcData;
    }

    private List<UsbDevice> findUsbPrinterCandidates() {
        List<UsbDevice> candidates = new ArrayList<>();
        try {
            UsbManager usbManager = (UsbManager) getSystemService(Context.USB_SERVICE);
            if (usbManager == null) return candidates;
            for (UsbDevice dev : usbManager.getDeviceList().values()) {
                if (dev.getDeviceClass() == UsbConstants.USB_CLASS_HUB) continue;
                if (findBestPrinterInterface(dev) != null) {
                    candidates.add(dev);
                }
            }
        } catch (Throwable ignored) {
        }
        return candidates;
    }

    private UsbDevice findUsbDeviceByTargetKey(String key) {
        for (UsbDevice dev : findUsbPrinterCandidates()) {
            if (getUsbTargetKey(dev).equalsIgnoreCase(key)) {
                return dev;
            }
        }
        return null;
    }

    private UsbDevice findUsbDeviceByVidPid(int vid, int pid) {
        try {
            UsbManager usbManager = (UsbManager) getSystemService(Context.USB_SERVICE);
            if (usbManager == null) return null;
            for (UsbDevice dev : usbManager.getDeviceList().values()) {
                if (dev.getVendorId() == vid && dev.getProductId() == pid) {
                    return dev;
                }
            }
        } catch (Throwable ignored) {
        }
        return null;
    }

    private UsbInterface findUsbPrinterClassInterface(UsbDevice device) {
        if (device == null) return null;
        for (int i = 0; i < device.getInterfaceCount(); i++) {
            UsbInterface iface = device.getInterface(i);
            if (iface.getInterfaceClass() == UsbConstants.USB_CLASS_PRINTER) {
                return iface;
            }
        }
        return null;
    }

    private UsbEndpoint findBulkInEndpoint(UsbInterface iface) {
        if (iface == null) return null;
        for (int i = 0; i < iface.getEndpointCount(); i++) {
            UsbEndpoint ep = iface.getEndpoint(i);
            if (ep.getType() == UsbConstants.USB_ENDPOINT_XFER_BULK
                && ep.getDirection() == UsbConstants.USB_DIR_IN) {
                return ep;
            }
        }
        return null;
    }

    private void runUsbPrinterClassProbe(final UsbDevice device) {
        updateHubStatus("جاري فحص واجهة الطابعة USB (" + getUsbDeviceDisplayName(device) + ")...", false);
        final byte[] payload = decodeEscPosOrText(buildFallbackReceiptSample(), false);
        printExecutor.execute(() -> {
            UsbManager usbManager = (UsbManager) getSystemService(Context.USB_SERVICE);
            if (usbManager == null) {
                updateHubStatus("فشل: UsbManager غير متاح.", true);
                return;
            }
            if (!usbManager.hasPermission(device)) {
                pendingUsbPayload = payload;
                pendingUsbReturnToChrome = false;
                pendingUsbProbeOnly = true;
                Intent permIntent = new Intent(ACTION_USB_PERMISSION);
                permIntent.setPackage(getPackageName());
                int flags = PendingIntent.FLAG_UPDATE_CURRENT;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    flags |= PendingIntent.FLAG_MUTABLE;
                }
                PendingIntent pi = PendingIntent.getBroadcast(this, 1, permIntent, flags);
                usbManager.requestPermission(device, pi);
                updateHubStatus("اضغط «موافق» على نافذة إذن USB لفحص 03EB:2403.", false);
                return;
            }
            String report = probeAndPrintUsbPrinterClass(device, payload);
            updateHubStatus(report, report.startsWith("فشل"));
        });
    }

    private String probeAndPrintUsbPrinterClass(UsbDevice device, byte[] payload) {
        UsbManager usbManager = (UsbManager) getSystemService(Context.USB_SERVICE);
        if (usbManager == null) return "فشل: UsbManager null";
        UsbInterface iface = findUsbPrinterClassInterface(device);
        if (iface == null) return "فشل: لا توجد واجهة Printer Class (c=7)";
        UsbEndpoint outEp = findBulkOutEndpoint(iface);
        UsbEndpoint inEp = findBulkInEndpoint(iface);

        UsbDeviceConnection conn = usbManager.openDevice(device);
        if (conn == null) return "فشل: openDevice returned null";
        boolean claimed = false;
        try {
            claimed = conn.claimInterface(iface, true);
            if (!claimed) return "فشل: claimInterface returned false";

            byte[] idBuf = new byte[256];
            int idLen = conn.controlTransfer(0xA1, 0x00, 0, iface.getId(), idBuf, idBuf.length, 1000);
            String ieeeId = "none(" + idLen + ")";
            if (idLen > 2) {
                StringBuilder idStr = new StringBuilder();
                for (int i = 2; i < idLen; i++) {
                    int b = idBuf[i] & 0xFF;
                    if (b >= 32 && b <= 126) idStr.append((char) b);
                }
                ieeeId = idStr.length() > 0 ? idStr.toString() : ("rawLen=" + idLen);
            }

            byte[] stBuf = new byte[1];
            int stLen = conn.controlTransfer(0xA1, 0x01, 0, iface.getId(), stBuf, 1, 1000);
            String portStatus = stLen > 0 ? String.format(Locale.US, "0x%02X", stBuf[0] & 0xFF) : ("err(" + stLen + ")");

            // Query ESC/POS Real-time status DLE EOT 1 (10 04 01)
            byte[] statusQuery = new byte[] { 0x10, 0x04, 0x01 };
            int qOut = outEp != null ? conn.bulkTransfer(outEp, statusQuery, statusQuery.length, 800) : -1;
            String inReply = "no_in_ep";
            if (inEp != null) {
                byte[] rx = new byte[Math.max(64, inEp.getMaxPacketSize())];
                int rLen = conn.bulkTransfer(inEp, rx, rx.length, 400);
                if (rLen > 0) {
                    StringBuilder hex = new StringBuilder();
                    for (int i = 0; i < Math.min(rLen, 16); i++) {
                        hex.append(String.format(Locale.US, "%02X ", rx[i] & 0xFF));
                    }
                    inReply = hex.toString().trim();
                } else {
                    inReply = "timeout(" + rLen + ")";
                }
            }

            int totalSent = 0;
            int maxPkt = outEp != null ? Math.max(16, Math.min(64, outEp.getMaxPacketSize())) : 64;
            if (outEp != null && payload != null && payload.length > 0) {
                int offset = 0;
                while (offset < payload.length) {
                    int len = Math.min(maxPkt, payload.length - offset);
                    byte[] chunk = new byte[len];
                    System.arraycopy(payload, offset, chunk, 0, len);
                    int w = conn.bulkTransfer(outEp, chunk, len, 1500);
                    if (w <= 0) break;
                    totalSent += w;
                    offset += w;
                }
            }

            return "فحص 03EB:2403 (iface " + iface.getId() + "):\n"
                + "IEEE1284=" + ieeeId + "\n"
                + "PortStatus=" + portStatus + " | maxPkt=" + maxPkt + "\n"
                + "DLE_EOT=" + qOut + " | IN=" + inReply + " | Sent=" + totalSent + "B";
        } catch (Throwable t) {
            return "فشل فحص USB: " + t.getMessage();
        } finally {
            if (claimed) {
                try {
                    conn.releaseInterface(iface);
                } catch (Throwable ignored) {
                }
            }
            try {
                conn.close();
            } catch (Throwable ignored) {
            }
        }
    }

    // Returns: 1 = printed, 2 = permission requested, 0 = failed
    private int tryPrintViaUsbDevice(UsbDevice device, byte[] payload, boolean returnToChrome) {
        try {
            UsbManager usbManager = (UsbManager) getSystemService(Context.USB_SERVICE);
            if (usbManager == null) return 0;
            if (!usbManager.hasPermission(device)) {
                pendingUsbPayload = payload;
                pendingUsbReturnToChrome = returnToChrome;
                Intent permIntent = new Intent(ACTION_USB_PERMISSION);
                permIntent.setPackage(getPackageName());
                int flags = PendingIntent.FLAG_UPDATE_CURRENT;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    flags |= PendingIntent.FLAG_MUTABLE;
                }
                PendingIntent pi = PendingIntent.getBroadcast(this, 0, permIntent, flags);
                usbManager.requestPermission(device, pi);
                return 2;
            }
            return writeBytesToUsbDevice(device, payload) ? 1 : 0;
        } catch (Throwable ignored) {
            return 0;
        }
    }

    private boolean writeBytesToUsbDevice(UsbDevice device, byte[] payload) {
        UsbManager usbManager = (UsbManager) getSystemService(Context.USB_SERVICE);
        if (usbManager == null) return false;
        UsbInterface iface = findBestPrinterInterface(device);
        if (iface == null) return false;
        UsbEndpoint outEp = findBulkOutEndpoint(iface);
        if (outEp == null) return false;

        UsbDeviceConnection conn = usbManager.openDevice(device);
        if (conn == null) return false;
        boolean claimed = false;
        try {
            claimed = conn.claimInterface(iface, true);
            if (!claimed) return false;

            int cls = iface.getInterfaceClass();
            if (cls == UsbConstants.USB_CLASS_CDC_DATA || cls == UsbConstants.USB_CLASS_COMM) {
                conn.controlTransfer(0x21, 0x22, 0x03, iface.getId(), null, 0, 1000);
            }

            int offset = 0;
            int chunkSize = 4096;
            while (offset < payload.length) {
                int len = Math.min(chunkSize, payload.length - offset);
                byte[] chunk = new byte[len];
                System.arraycopy(payload, offset, chunk, 0, len);
                int written = conn.bulkTransfer(outEp, chunk, len, 3000);
                if (written <= 0) {
                    return false;
                }
                offset += written;
            }
            return true;
        } catch (Throwable ignored) {
            return false;
        } finally {
            if (claimed) {
                try {
                    conn.releaseInterface(iface);
                } catch (Throwable ignored) {
                }
            }
            try {
                conn.close();
            } catch (Throwable ignored) {
            }
        }
    }

    private String probeUsbDeviceInfoReadOnly(int vid, int pid) {
        UsbDevice dev = findUsbDeviceByVidPid(vid, pid);
        if (dev == null) return "not attached";
        UsbManager usbManager = (UsbManager) getSystemService(Context.USB_SERVICE);
        if (usbManager == null) return "UsbManager null";
        if (!usbManager.hasPermission(dev)) return "no permission";
        UsbInterface iface = findUsbPrinterClassInterface(dev);
        if (iface == null) return "no c=7 iface";
        UsbEndpoint outEp = findBulkOutEndpoint(iface);
        UsbEndpoint inEp = findBulkInEndpoint(iface);
        UsbDeviceConnection conn = usbManager.openDevice(dev);
        if (conn == null) return "openDevice null";
        boolean claimed = false;
        try {
            claimed = conn.claimInterface(iface, true);
            byte[] idBuf = new byte[256];
            int idLen = conn.controlTransfer(0xA1, 0x00, 0, iface.getId(), idBuf, idBuf.length, 600);
            String ieeeId = "none(" + idLen + ")";
            if (idLen > 2) {
                StringBuilder s = new StringBuilder();
                for (int i = 2; i < idLen; i++) {
                    int b = idBuf[i] & 0xFF;
                    if (b >= 32 && b <= 126) s.append((char) b);
                }
                ieeeId = s.length() > 0 ? s.toString() : ("rawLen=" + idLen);
            }
            byte[] stBuf = new byte[1];
            int stLen = conn.controlTransfer(0xA1, 0x01, 0, iface.getId(), stBuf, 1, 600);
            String portStatus = stLen > 0 ? String.format(Locale.US, "0x%02X", stBuf[0] & 0xFF) : ("err(" + stLen + ")");

            String inReply = "no_in_ep";
            if (outEp != null && inEp != null) {
                byte[] dleEot = new byte[] { 0x10, 0x04, 0x01 };
                int qOut = conn.bulkTransfer(outEp, dleEot, dleEot.length, 400);
                byte[] rx = new byte[Math.max(64, inEp.getMaxPacketSize())];
                int rLen = conn.bulkTransfer(inEp, rx, rx.length, 300);
                if (rLen > 0) {
                    StringBuilder hex = new StringBuilder("q=" + qOut + " rx=");
                    for (int i = 0; i < Math.min(rLen, 16); i++) {
                        hex.append(String.format(Locale.US, "%02X ", rx[i] & 0xFF));
                    }
                    inReply = hex.toString().trim();
                } else {
                    inReply = "q=" + qOut + " rx_timeout(" + rLen + ")";
                }
            }
            return "claimed=" + claimed + " IEEE1284=" + ieeeId + " PortStatus=" + portStatus + " " + inReply;
        } catch (Throwable t) {
            return "err(" + t.getMessage() + ")";
        } finally {
            if (claimed) {
                try {
                    conn.releaseInterface(iface);
                } catch (Throwable ignored) {
                }
            }
            try {
                conn.close();
            } catch (Throwable ignored) {
            }
        }
    }

    private String buildHardwareDiagnosticsSummary(String optionalTechTrace) {
        StringBuilder sb = new StringBuilder();
        sb.append("Model: ").append(Build.MODEL).append(" | Board: ").append(Build.BOARD).append("\n");
        sb.append("Print Spooler Ready: ").append(isPrintManagerReady()).append(" | Print Services: ");
        try {
            List<ResolveInfo> services = getPackageManager().queryIntentServices(
                new Intent("android.printservice.PrintService"),
                0
            );
            if (services == null || services.isEmpty()) {
                sb.append("none");
            } else {
                for (int i = 0; i < services.size(); i++) {
                    if (i > 0) sb.append(", ");
                    ResolveInfo info = services.get(i);
                    sb.append(info.serviceInfo != null ? info.serviceInfo.packageName : "unknown");
                }
            }
        } catch (Throwable t) {
            sb.append("err");
        }
        sb.append("\n");

        // 1) Critical 03EB:2403 USB Printer Class probe (read-only status/ID)
        sb.append("03EB:2403 Probe: ").append(probeUsbDeviceInfoReadOnly(0x03EB, 0x2403)).append("\n");

        // 2) Critical Deep Inspect of Gronic KioskTest (dex + native .so)
        inspectVendorPackage(sb, "com.gronic.kiosktest");

        // 3) USB, /dev, su & UID inspection
        sb.append("\nUSB Interfaces:\n");
        try {
            UsbManager usbManager = (UsbManager) getSystemService(Context.USB_SERVICE);
            if (usbManager == null || usbManager.getDeviceList().isEmpty()) {
                sb.append(" none\n");
            } else {
                for (UsbDevice dev : usbManager.getDeviceList().values()) {
                    String mfg = Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP ? dev.getManufacturerName() : "";
                    String ser = "";
                    try {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP && usbManager.hasPermission(dev)) {
                            ser = dev.getSerialNumber();
                        }
                    } catch (Throwable ignored) {
                    }
                    sb.append(" * ").append(getUsbDeviceDisplayName(dev))
                        .append(mfg != null && !mfg.isEmpty() ? " mfg=" + mfg : "")
                        .append(ser != null && !ser.isEmpty() ? " sn=" + ser : "")
                        .append(" cls=").append(dev.getDeviceClass())
                        .append(" perm=").append(usbManager.hasPermission(dev))
                        .append(" ifaces=").append(dev.getInterfaceCount()).append(": ");
                    for (int idx = 0; idx < dev.getInterfaceCount(); idx++) {
                        UsbInterface iface = dev.getInterface(idx);
                        UsbEndpoint outEp = findBulkOutEndpoint(iface);
                        UsbEndpoint inEp = findBulkInEndpoint(iface);
                        sb.append("[id=").append(iface.getId())
                            .append(",c=").append(iface.getInterfaceClass())
                            .append(",s=").append(iface.getInterfaceSubclass())
                            .append(",p=").append(iface.getInterfaceProtocol())
                            .append(",out=").append(outEp != null ? outEp.getMaxPacketSize() : "no")
                            .append(",in=").append(inEp != null ? inEp.getMaxPacketSize() : "no")
                            .append("]");
                    }
                    sb.append("\n");
                }
            }
        } catch (Throwable t) {
            sb.append(" err\n");
        }

        sb.append("id: ").append(runQuickShellRead(new String[] { "id" })).append("\n");
        sb.append("su perms: ").append(runQuickShellRead(new String[] { "ls", "-l", "/system/xbin/su" })).append("\n");
        sb.append("tty/usb nodes:\n").append(runQuickShellMultiLine(new String[] {
            "sh", "-c", "ls -l /dev/ttyHSL* /dev/ttyHS* /dev/ttyS* /dev/usb/* 2>/dev/null"
        })).append("\n");

        // System libs/framework clues
        sb.append("Sys Libs/Fw: ");
        List<String> sysClues = new ArrayList<>();
        String[] sysDirs = new String[] { "/system/framework", "/system/lib", "/vendor/lib" };
        for (String dirPath : sysDirs) {
            try {
                String[] names = new File(dirPath).list();
                if (names == null) continue;
                for (String nm : names) {
                    String low = nm.toLowerCase(Locale.US);
                    if (low.contains("gronic") || low.contains("kiosk") || low.contains("print")
                        || low.contains("serial") || low.contains("torg") || low.contains("takeaway")) {
                        sysClues.add(dirPath + "/" + nm);
                        if (sysClues.size() >= 25) break;
                    }
                }
            } catch (Throwable ignored) {
            }
            if (sysClues.size() >= 25) break;
        }
        sb.append(sysClues.isEmpty() ? "none" : TextUtils.join(", ", sysClues)).append("\n");

        // 4) Vendor/Test Apps (at bottom so critical clues stay on top)
        sb.append("\nVendor/Test Apps:\n");
        try {
            List<PackageInfo> pkgs = getPackageManager().getInstalledPackages(PackageManager.GET_SERVICES);
            int count = 0;
            for (PackageInfo pkg : pkgs) {
                String n = pkg.packageName != null ? pkg.packageName : "";
                String low = n.toLowerCase(Locale.US);
                boolean isStock = low.startsWith("com.android.") || low.startsWith("com.google.")
                    || low.startsWith("com.qualcomm.") || low.startsWith("org.codeaurora.");
                boolean isInteresting = low.contains("print") || low.contains("pos") || low.contains("thermal")
                    || low.contains("takeaway") || low.contains("torg") || low.contains("test")
                    || low.contains("factory") || low.contains("diag") || low.contains("serial")
                    || low.contains("quectel") || low.contains("hprt") || low.contains("sprt")
                    || low.contains("webview") || low.contains("hardware") || low.contains("device");
                if (!isStock || isInteresting) {
                    sb.append(" - ").append(n);
                    if (pkg.services != null && pkg.services.length > 0) {
                        sb.append(" [svc:");
                        for (int s = 0; s < pkg.services.length; s++) {
                            if (s > 0) sb.append(",");
                            ServiceInfo si = pkg.services[s];
                            String sn = si.name != null ? si.name : "";
                            if (sn.startsWith(n)) sn = sn.substring(n.length());
                            sb.append(sn).append(si.exported ? "(exp)" : "");
                        }
                        sb.append("]");
                    }
                    sb.append("\n");
                    count++;
                }
            }
            if (count == 0) sb.append(" none\n");
        } catch (Throwable t) {
            sb.append(" err: ").append(t.getMessage()).append("\n");
        }

        if (optionalTechTrace != null && !optionalTechTrace.trim().isEmpty()) {
            sb.append("\nLast Trace:\n").append(optionalTechTrace.trim());
        }
        return sb.toString();
    }

    private void inspectVendorPackage(StringBuilder sb, String packageName) {
        sb.append("\nAPK Inspect (").append(packageName).append("):\n");
        try {
            PackageManager pm = getPackageManager();
            int flags = PackageManager.GET_ACTIVITIES
                | PackageManager.GET_SERVICES
                | PackageManager.GET_RECEIVERS
                | PackageManager.GET_PROVIDERS
                | PackageManager.GET_PERMISSIONS;
            PackageInfo pi = pm.getPackageInfo(packageName, flags);
            ApplicationInfo ai = pi.applicationInfo;
            sb.append(" sharedUid=").append(pi.sharedUserId)
                .append(" uid=").append(ai != null ? ai.uid : -1)
                .append(" src=").append(ai != null ? ai.sourceDir : "null").append("\n");

            if (pi.requestedPermissions != null && pi.requestedPermissions.length > 0) {
                sb.append(" perms: ").append(TextUtils.join(", ", pi.requestedPermissions)).append("\n");
            }
            if (ai != null && ai.sourceDir != null) {
                inspectApkArchive(sb, ai.sourceDir);
            }
        } catch (Throwable t) {
            sb.append(" err: ").append(t.getMessage()).append("\n");
        }
    }

    private void inspectApkArchive(StringBuilder sb, String apkPath) {
        try (ZipFile zf = new ZipFile(apkPath)) {
            List<String> soPaths = new ArrayList<>();
            List<String> dexPaths = new ArrayList<>();
            Enumeration<? extends ZipEntry> entries = zf.entries();
            while (entries.hasMoreElements()) {
                ZipEntry entry = entries.nextElement();
                String name = entry.getName();
                if (name.endsWith(".so")) {
                    soPaths.add(name);
                } else if (name.startsWith("classes") && name.endsWith(".dex")) {
                    dexPaths.add(name);
                }
            }

            // Scan armeabi-v7a native .so files (or fallback first .so) for JNI names, /dev paths & baud clues
            Set<String> soClues = new LinkedHashSet<>();
            for (String soName : soPaths) {
                if (!soName.contains("armeabi-v7a") && !soName.contains("armeabi/")) {
                    continue;
                }
                ZipEntry se = zf.getEntry(soName);
                if (se != null) {
                    scanZipEntryStrings(zf, se, soClues, 70, true);
                }
            }
            sb.append(" soClues(").append(soClues.size()).append("): ")
                .append(soClues.isEmpty() ? "none" : TextUtils.join(" | ", soClues)).append("\n");

            // Scan classes*.dex with strict noise filtering + exact Lcom/gronic/ DEX class/method/field table
            Set<String> dexClues = new LinkedHashSet<>();
            for (String dexName : dexPaths) {
                ZipEntry de = zf.getEntry(dexName);
                if (de != null) {
                    scanZipEntryStrings(zf, de, dexClues, 120, false);
                    inspectGronicDexStructure(zf, de, sb);
                }
            }
            sb.append(" dexClues(").append(dexClues.size()).append("): ")
                .append(dexClues.isEmpty() ? "none" : TextUtils.join(" | ", dexClues)).append("\n");
        } catch (Throwable t) {
            sb.append(" apkReadErr: ").append(t.getMessage()).append("\n");
        }
    }

    private void inspectGronicDexStructure(ZipFile zf, ZipEntry dexEntry, StringBuilder sb) {
        long size = dexEntry.getSize();
        if (size > 16L * 1024L * 1024L) {
            sb.append(" gronicDex: tooLarge(").append(size).append(")\n");
            return;
        }
        try (InputStream is = zf.getInputStream(dexEntry);
             ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[32768];
            int n;
            int total = 0;
            while ((n = is.read(buf)) > 0) {
                total += n;
                if (total > 16 * 1024 * 1024) {
                    sb.append(" gronicDex: streamTooLarge\n");
                    return;
                }
                baos.write(buf, 0, n);
            }
            byte[] dex = baos.toByteArray();
            if (dex.length < 0x70 || dex[0] != 'd' || dex[1] != 'e' || dex[2] != 'x') {
                return;
            }
            int stringIdsSize = readIntLE(dex, 0x38);
            int stringIdsOff = readIntLE(dex, 0x3C);
            int typeIdsSize = readIntLE(dex, 0x40);
            int typeIdsOff = readIntLE(dex, 0x44);
            int fieldIdsSize = readIntLE(dex, 0x50);
            int fieldIdsOff = readIntLE(dex, 0x54);
            int methodIdsSize = readIntLE(dex, 0x58);
            int methodIdsOff = readIntLE(dex, 0x5C);

            Map<String, Set<String>> classMap = new LinkedHashMap<>();

            for (int i = 0; i < fieldIdsSize && fieldIdsOff + (i + 1) * 8 <= dex.length; i++) {
                int off = fieldIdsOff + i * 8;
                int classIdx = readUShortLE(dex, off);
                int nameIdx = readIntLE(dex, off + 4);
                String cls = readDexType(dex, typeIdsOff, typeIdsSize, stringIdsOff, stringIdsSize, classIdx);
                if (cls != null && cls.startsWith("Lcom/gronic/")) {
                    String member = readDexString(dex, stringIdsOff, stringIdsSize, nameIdx);
                    addGronicMember(classMap, cls, "f:" + member);
                }
            }

            for (int i = 0; i < methodIdsSize && methodIdsOff + (i + 1) * 8 <= dex.length; i++) {
                int off = methodIdsOff + i * 8;
                int classIdx = readUShortLE(dex, off);
                int nameIdx = readIntLE(dex, off + 4);
                String cls = readDexType(dex, typeIdsOff, typeIdsSize, stringIdsOff, stringIdsSize, classIdx);
                if (cls != null && cls.startsWith("Lcom/gronic/")) {
                    String member = readDexString(dex, stringIdsOff, stringIdsSize, nameIdx);
                    if (member != null && !member.startsWith("<") && !"onCreate".equals(member)
                        && !"onDestroy".equals(member) && !"onBind".equals(member) && !"run".equals(member)) {
                        addGronicMember(classMap, cls, member);
                    }
                }
            }

            sb.append(" gronicClasses(").append(classMap.size()).append("):\n");
            for (Map.Entry<String, Set<String>> entry : classMap.entrySet()) {
                sb.append("  * ").append(entry.getKey()).append(": ")
                    .append(TextUtils.join(", ", entry.getValue())).append("\n");
            }
        } catch (Throwable t) {
            sb.append(" gronicDexErr: ").append(t.getMessage()).append("\n");
        }
    }

    private void addGronicMember(Map<String, Set<String>> map, String fullDesc, String member) {
        if (member == null || member.isEmpty()) return;
        String shortName = fullDesc;
        if (shortName.startsWith("Lcom/gronic/")) {
            shortName = shortName.substring("Lcom/gronic/".length());
        }
        if (shortName.endsWith(";")) {
            shortName = shortName.substring(0, shortName.length() - 1);
        }
        Set<String> members = map.get(shortName);
        if (members == null) {
            members = new LinkedHashSet<>();
            map.put(shortName, members);
        }
        if (members.size() < 40) {
            members.add(member);
        }
    }

    private int readIntLE(byte[] b, int off) {
        if (off < 0 || off + 4 > b.length) return -1;
        return (b[off] & 0xFF)
            | ((b[off + 1] & 0xFF) << 8)
            | ((b[off + 2] & 0xFF) << 16)
            | ((b[off + 3] & 0xFF) << 24);
    }

    private int readUShortLE(byte[] b, int off) {
        if (off < 0 || off + 2 > b.length) return -1;
        return (b[off] & 0xFF) | ((b[off + 1] & 0xFF) << 8);
    }

    private String readDexType(byte[] dex, int typeOff, int typeSize, int strOff, int strSize, int typeIdx) {
        if (typeIdx < 0 || typeIdx >= typeSize) return null;
        int strIdx = readIntLE(dex, typeOff + typeIdx * 4);
        return readDexString(dex, strOff, strSize, strIdx);
    }

    private String readDexString(byte[] dex, int strOff, int strSize, int strIdx) {
        if (strIdx < 0 || strIdx >= strSize) return null;
        int dataOff = readIntLE(dex, strOff + strIdx * 4);
        if (dataOff < 0 || dataOff >= dex.length) return null;
        int p = dataOff;
        while (p < dex.length && (dex[p] & 0x80) != 0) {
            p++;
        }
        p++; // advance past final ULEB128 byte
        int start = p;
        while (p < dex.length && dex[p] != 0) {
            p++;
        }
        if (start >= dex.length || p < start) return "";
        return new String(dex, start, Math.min(p - start, 180), Charset.forName("UTF-8"));
    }

    private void scanZipEntryStrings(ZipFile zf, ZipEntry entry, Set<String> out, int limit, boolean isNativeSo) {
        if (out.size() >= limit) return;
        byte[] buf = new byte[32768];
        StringBuilder token = new StringBuilder();
        try (InputStream is = zf.getInputStream(entry)) {
            int n;
            while ((n = is.read(buf)) > 0) {
                for (int i = 0; i < n; i++) {
                    int ch = buf[i] & 0xFF;
                    if (ch >= 32 && ch <= 126) {
                        if (token.length() < 150) {
                            token.append((char) ch);
                        }
                    } else {
                        if (token.length() >= 4) {
                            String s = token.toString();
                            boolean match = isNativeSo ? isInterestingNativeString(s) : isInterestingDexString(s);
                            if (match) {
                                out.add(s);
                                if (out.size() >= limit) return;
                            }
                        }
                        token.setLength(0);
                    }
                }
            }
        } catch (Throwable ignored) {
        }
    }

    private boolean isInterestingNativeString(String s) {
        String low = s.toLowerCase(Locale.US);
        return low.contains("java_com_gronic")
            || low.contains("/dev/")
            || low.contains("ttyhs")
            || low.contains("ttys")
            || low.contains("ttyusb")
            || low.contains("gpio")
            || low.contains("i2c")
            || low.contains("/sys/")
            || low.contains("baud")
            || low.contains("115200")
            || low.contains("38400")
            || low.contains("19200")
            || low.contains("9600")
            || low.contains("57600")
            || low.contains("print")
            || low.contains("serial")
            || low.contains("03eb")
            || low.contains("2403")
            || low.contains("kiosk");
    }

    private boolean isInterestingDexString(String s) {
        String low = s.toLowerCase(Locale.US);
        if (low.contains("android/")
            || low.contains("androidx/")
            || low.contains("com/google/")
            || low.contains("java/")
            || low.contains("dalvik/")
            || low.contains("printerdiscovery")
            || low.contains("printservice")
            || low.contains("printattributes")
            || low.contains("printdocument")
            || low.contains("printspooler")
            || low.contains("printerinfo")
            || low.contains("printerid")
            || low.contains("printercapabilities")
            || low.contains("historyprinter")
            || low.contains("printers")
            || low.contains("printer discovery")
            || low.contains("printer state")
            || low.contains("inputtype")
            || low.contains("dither")
            || low.contains("type")) {
            return false;
        }
        return low.contains("/dev/")
            || low.contains("ttyhs")
            || low.contains("ttys")
            || low.contains("ttyusb")
            || low.contains("ttyacm")
            || low.contains("03eb")
            || low.contains("2403")
            || low.contains("baud")
            || low.contains("115200")
            || low.contains("38400")
            || low.contains("19200")
            || low.contains("9600")
            || low.contains("57600")
            || low.contains("230400")
            || low.contains("460800")
            || low.contains("serialport")
            || low.contains("serial_port")
            || low.contains("serialmanager")
            || low.contains("printer connected")
            || low.contains("fw:")
            || low.contains("escpos")
            || low.contains("gpio")
            || low.contains("/sys/class/")
            || low.contains("hostcommunicator")
            || low.contains("accessorycommunicator")
            || low.contains("usb_class_printer")
            || (low.contains("gronic") && !low.startsWith("lcom/gronic/"))
            || (low.contains("libkiosk") && !low.startsWith("lcom/gronic/"));
    }

    private String runQuickShellMultiLine(String[] cmd) {
        Process p = null;
        try {
            p = new ProcessBuilder(cmd).redirectErrorStream(true).start();
            BufferedReader br = new BufferedReader(new InputStreamReader(p.getInputStream()));
            StringBuilder out = new StringBuilder();
            String line;
            int lines = 0;
            while ((line = br.readLine()) != null && lines < 25) {
                if (out.length() > 0) out.append("\n");
                out.append(line.trim());
                lines++;
            }
            p.waitFor();
            return out.toString();
        } catch (Throwable t) {
            return "err(" + t.getMessage() + ")";
        } finally {
            if (p != null) p.destroy();
        }
    }

    private String runQuickShellRead(String[] cmd) {
        Process p = null;
        try {
            p = new ProcessBuilder(cmd).redirectErrorStream(true).start();
            BufferedReader br = new BufferedReader(new InputStreamReader(p.getInputStream()));
            String line = br.readLine();
            p.waitFor();
            return line != null ? line.trim() : "";
        } catch (Throwable t) {
            return "err(" + t.getMessage() + ")";
        } finally {
            if (p != null) p.destroy();
        }
    }

    private void openUrlInChrome(String url) {
        try {
            Intent chromeIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            chromeIntent.setPackage(CHROME_PACKAGE);
            startActivity(chromeIntent);
        } catch (Throwable ignored) {
            openExternalUri(url);
        }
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
                "https://kairos-grill.pages.dev/",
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

    private String tryWritePortDetailed(String validatedSafePort, byte[] payload) {
        File f = new File(validatedSafePort);
        if (!f.exists()) return "not exists";
        StringBuilder suNote = new StringBuilder();
        if (!f.canWrite()) {
            String[] suBins = new String[] { "/system/xbin/su", "/system/bin/su", "su" };
            for (String suBin : suBins) {
                Process proc = null;
                try {
                    proc = new ProcessBuilder(suBin, "-c", "chmod 666 " + validatedSafePort)
                        .redirectErrorStream(true)
                        .start();
                    BufferedReader br = new BufferedReader(new InputStreamReader(proc.getInputStream()));
                    StringBuilder out = new StringBuilder();
                    String line;
                    while ((line = br.readLine()) != null) {
                        if (out.length() > 0) out.append(" ");
                        out.append(line.trim());
                    }
                    int code = proc.waitFor();
                    if (code == 0 && f.canWrite()) {
                        suNote.append("su(").append(suBin).append(")=ok; ");
                        break;
                    }
                    suNote.append(suBin).append(" exit=").append(code);
                    if (out.length() > 0) suNote.append(" [").append(out).append("]");
                    suNote.append("; ");
                } catch (Throwable t) {
                    suNote.append(suBin).append(" err=").append(t.getMessage()).append("; ");
                } finally {
                    if (proc != null) proc.destroy();
                }
            }
        }
        try (FileOutputStream fos = new FileOutputStream(f)) {
            fos.write(payload);
            fos.flush();
            return null;
        } catch (Throwable t) {
            return suNote.toString() + t.getMessage();
        }
    }

    private boolean writeBytesToPort(String validatedSafePort, byte[] payload) {
        return tryWritePortDetailed(validatedSafePort, payload) == null;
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
        byte[] decoded = decodeUrlOrStandardBase64(base64OrPlain);
        return decoded != null ? decoded : new byte[0];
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
            return sunmiPrinterService != null || isPrintManagerReady();
        }

        @JavascriptInterface
        public String getPrinterType() {
            return (sunmiPrinterService != null || isSunmiDevice()) ? "sunmi_inner" : "msm8909_hybrid";
        }

        @JavascriptInterface
        @SuppressLint("MissingPermission")
        public String getPrinterCapabilitiesJson() {
            JSONObject result = new JSONObject();
            try {
                result.put("model", Build.MODEL);
                result.put("sdk", Build.VERSION.SDK_INT);
                result.put("sunmiDevice", isSunmiDevice());
                result.put("sunmiReady", sunmiPrinterService != null);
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

                JSONArray usbList = new JSONArray();
                for (UsbDevice dev : findUsbPrinterCandidates()) {
                    JSONObject item = new JSONObject();
                    item.put("key", getUsbTargetKey(dev));
                    item.put("name", getUsbDeviceDisplayName(dev));
                    usbList.put(item);
                }
                result.put("usbDevices", usbList);
            } catch (Throwable ignored) {
            }
            return result.toString();
        }

        @JavascriptInterface
        public void reconnect() {
            bindSunmiPrinterService();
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
        public void printSunmiReceipt(final String receiptText, final String qrData, final int paperWidthMm) {
            final int widthMm = paperWidthMm >= 75 ? 80 : 58;
            printExecutor.execute(() -> {
                String sunmiErr = tryPrintViaSunmiInnerPrinter(null, receiptText, qrData, widthMm);
                if (sunmiErr == null) {
                    savePrinterTarget(SUNMI_INNER_TARGET);
                    onEscPosPrintSuccess("تمت الطباعة مباشرة عبر طابعة SUNMI المدمجة!", false);
                } else {
                    mainHandler.post(() -> Toast.makeText(MainActivity.this, sunmiErr, Toast.LENGTH_LONG).show());
                }
            });
        }

        @JavascriptInterface
        public void printEscPosBase64(final String base64EscPos, final String preferredTarget) {
            final String target = (preferredTarget != null && !preferredTarget.trim().isEmpty())
                ? preferredTarget.trim()
                : getSavedPrinterTarget();
            final byte[] payload = decodeEscPosOrText(base64EscPos, true);
            dispatchEscPosPrint(payload, target, null, "Kairos_Grill_Receipt", false);
        }

        @JavascriptInterface
        public void printReceipt(String receiptText) {
            printText(receiptText);
        }

        @JavascriptInterface
        public void printText(String text) {
            if (isSunmiDevice() || sunmiPrinterService != null) {
                printSunmiReceipt(text, null, 80);
                return;
            }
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
        if (usbReceiverRegistered) {
            try {
                unregisterReceiver(usbPermissionReceiver);
            } catch (Throwable ignored) {
            }
            usbReceiverRegistered = false;
        }
        if (sunmiServiceBound) {
            try {
                InnerPrinterManager.getInstance().unBindService(
                    getApplicationContext(),
                    sunmiPrinterCallback
                );
            } catch (Throwable ignored) {
            }
            sunmiServiceBound = false;
            sunmiPrinterService = null;
        }
        destroyActivePrintWebView();
        printExecutor.shutdown();
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }
}
