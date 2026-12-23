import { useEffect, useState } from 'react';
import { Check, Copy, Printer, Share2, X, Zap } from 'lucide-react';
import QRCode from 'qrcode';
import { KAIROS_ASSETS, KAIROS_INFO, formatEuro } from '@/src/data/kairosData';
import { OrderRecord } from '@/src/services/kairosFirebase';
import {
  ReceiptPaperWidth,
  buildKairosPrintUri,
  buildRawBtEscPosUri,
  buildThermalEscPosBase64,
  buildThermalReceiptHtml,
  buildThermalReceiptText,
  getReceiptOrderDate,
  getReceiptQrTarget,
} from '@/src/utils/thermalPrinter';

interface ThermalReceiptProps {
  order: OrderRecord;
  paperWidth: ReceiptPaperWidth;
}

export function ThermalReceiptSlip({ order, paperWidth }: ThermalReceiptProps) {
  const [qrSvg, setQrSvg] = useState<string>('');
  const qrTarget = getReceiptQrTarget(order);

  useEffect(() => {
    let cancelled = false;
    QRCode.toString(qrTarget, {
      type: 'svg',
      margin: 1,
      width: paperWidth === '58mm' ? 120 : 140,
      color: { dark: '#000000', light: '#ffffff' },
    })
      .then((svg) => {
        if (!cancelled) setQrSvg(svg);
      })
      .catch(() => {
        if (!cancelled) setQrSvg('');
      });

    return () => {
      cancelled = true;
    };
  }, [qrTarget, paperWidth]);

  const isPaid = order.paymentMethod === 'payment_link';
  const widthStyle = paperWidth === '58mm' ? '54mm' : '74mm';
  const dateStr = getReceiptOrderDate(order);

  return (
    <div
      dir="ltr"
      style={{ width: widthStyle }}
      className="kairos-thermal-sheet bg-white text-black mx-auto px-2 py-3 font-sans leading-snug select-text"
    >
      {/* Restaurant Name Header */}
      <div className="text-center pb-2 border-b-2 border-black">
        <img
          src={KAIROS_ASSETS.logoBanner}
          alt={KAIROS_INFO.brandName}
          className="h-9 w-auto mx-auto mb-1 object-contain grayscale contrast-200"
        />
        <p className="text-[19px] font-black tracking-tight uppercase leading-none">
          {KAIROS_INFO.brandName}
        </p>
        <p className="text-[10px] font-bold mt-1">
          {KAIROS_INFO.address}
        </p>
        <p className="text-[10px] font-bold">
          Tel: {KAIROS_INFO.phoneDisplay}
        </p>
      </div>

      {/* Order Number & Payment Status Highlight Bar (Sunmi POS Style) */}
      <div className="text-center py-2 border-b border-dashed border-black">
        <p className="text-[10px] font-bold uppercase tracking-wider">
          {order.orderMode === 'pickup' ? 'ABHOLUNG' : 'LIEFERUNG'} · {dateStr}
        </p>
        <p className="text-[22px] font-black tracking-tight my-1 tabular-nums">
          #{order.orderNumber}
        </p>
        <div className="bg-black text-white py-1 px-2 text-[12px] font-black uppercase tracking-wider">
          {isPaid ? 'BEZAHLT (ONLINE)' : 'BARZAHLUNG'}
        </div>
      </div>

      {/* Customer & Delivery Details */}
      <div className="py-2 border-b border-dashed border-black text-[11px] space-y-0.5">
        <p className="font-black text-[12px]">{order.customerName}</p>
        <p className="font-bold tabular-nums">Tel: {order.customerPhone}</p>
        <p className="font-semibold break-words">{order.address}</p>
      </div>

      {/* Ordered Dishes */}
      <div className="py-2 border-b border-dashed border-black space-y-1.5 text-[11px]">
        {order.items.map((item, idx) => (
          <div key={idx}>
            <div className="flex items-start justify-between gap-1.5 font-bold">
              <span className="break-words">
                {item.qty}x {item.itemNumber ? `#${item.itemNumber} ` : ''}
                {item.nameDe}
              </span>
              <span className="tabular-nums shrink-0">
                {formatEuro(item.unitPrice * item.qty)}
              </span>
            </div>
            {item.variantLabel && (
              <p className="pl-3 text-[10px] font-semibold">
                + {item.variantLabel}
              </p>
            )}
          </div>
        ))}
      </div>

      {/* Customer Notes Box */}
      {order.notes && order.notes.trim().length > 0 && (
        <div className="my-2 border-2 border-black p-1.5 text-[11px]">
          <p className="font-black uppercase text-[10px]">HINWEIS / NOTIZ:</p>
          <p className="font-bold break-words">{order.notes}</p>
        </div>
      )}

      {/* Subtotal, Tax & Total */}
      <div className="py-2 border-b-2 border-black text-[11px] space-y-0.5 tabular-nums">
        <div className="flex justify-between">
          <span>Netto:</span>
          <span>{formatEuro(order.subtotal)}</span>
        </div>
        {order.foodTax > 0 && (
          <div className="flex justify-between">
            <span>MwSt 7%:</span>
            <span>+{formatEuro(order.foodTax)}</span>
          </div>
        )}
        {order.drinksTax > 0 && (
          <div className="flex justify-between">
            <span>MwSt 19%:</span>
            <span>+{formatEuro(order.drinksTax)}</span>
          </div>
        )}
        <div className="flex justify-between">
          <span>Lieferung:</span>
          <span>{formatEuro(order.deliveryFee)}</span>
        </div>
        <div className="flex justify-between items-baseline pt-1.5 mt-1 border-t border-black text-[15px] font-black">
          <span>GESAMT</span>
          <span>{formatEuro(order.total)}</span>
        </div>
      </div>

      {/* Scannable Driver / Verification QR Code */}
      {qrSvg && (
        <div className="pt-2.5 flex flex-col items-center text-center">
          <div
            className="w-[26mm] h-[26mm] [&>svg]:w-full [&>svg]:h-full"
            dangerouslySetInnerHTML={{ __html: qrSvg }}
          />
          <p className="text-[9px] font-bold uppercase mt-1">
            {order.orderMode === 'delivery'
              ? 'QR: Navi / Adresse scannen'
              : 'QR: Kontakt / Bestellung'}
          </p>
        </div>
      )}

      <div className="pt-2 mt-1.5 border-t border-dashed border-black text-center text-[10px] font-bold">
        <p>Vielen Dank für Ihre Bestellung!</p>
        <p>{KAIROS_INFO.brandName} · Rostock</p>
      </div>
    </div>
  );
}

interface ThermalReceiptModalProps {
  order: OrderRecord;
  lang: 'ar' | 'de';
  paperWidth: ReceiptPaperWidth;
  onChangePaperWidth: (width: ReceiptPaperWidth) => void;
  onClose: () => void;
}

declare global {
  interface Window {
    AndroidPrinter?: {
      printSunmiReceipt?: (receiptText: string, qrData: string, paperWidthMm: number) => void;
      printHtml?: (htmlDocument: string, jobName: string, paperWidthMm: number) => void;
      printEscPosBase64?: (base64Bytes: string, preferredTarget: string) => void;
      getPrinterCapabilitiesJson?: () => string;
      printReceipt?: (receiptText: string) => void;
      printText?: (receiptText: string) => void;
      printBase64?: (base64Image: string) => void;
      printReceiptBase64?: (base64Image: string) => void;
      printCurrentPage?: () => void;
      getPrinterType?: () => string;
      isConnected?: () => boolean;
      reconnect?: () => void;
    };
  }
}

interface AndroidPrinterCapabilities {
  model?: string;
  sdk?: number;
  sunmiDevice?: boolean;
  sunmiReady?: boolean;
  printSpoolerReady?: boolean;
  existingPorts?: string[];
  writablePorts?: string[];
  bluetoothDevices?: Array<{ name: string; address: string }>;
  printServices?: string[];
  discoveredNodes?: string[];
}

const PRINTER_TARGET_KEY = 'kairos_pos_printer_target_v1';

export function ThermalReceiptModal({
  order,
  lang,
  paperWidth,
  onChangePaperWidth,
  onClose,
}: ThermalReceiptModalProps) {
  const [copied, setCopied] = useState(false);
  const [printHint, setPrintHint] = useState<{ text: string; isError?: boolean } | null>(null);
  const [showTargetPicker, setShowTargetPicker] = useState(false);
  const [printerTarget, setPrinterTarget] = useState<string>(() => {
    try {
      return localStorage.getItem(PRINTER_TARGET_KEY) || '';
    } catch {
      return '';
    }
  });
  const [capabilities, setCapabilities] = useState<AndroidPrinterCapabilities | null>(() => {
    if (typeof window === 'undefined' || !window.AndroidPrinter?.getPrinterCapabilitiesJson) {
      return null;
    }
    try {
      return JSON.parse(window.AndroidPrinter.getPrinterCapabilitiesJson()) as AndroidPrinterCapabilities;
    } catch {
      return null;
    }
  });

  const kairosPrintUri = buildKairosPrintUri(order, paperWidth, printerTarget);
  const rawBtUri = buildRawBtEscPosUri(order, paperWidth);
  const escPosBase64 = buildThermalEscPosBase64(order, paperWidth);
  const receiptText = buildThermalReceiptText(order, paperWidth);
  const hasEscPosBridge =
    typeof window !== 'undefined' && typeof window.AndroidPrinter?.printEscPosBase64 === 'function';
  const isSunmiCapable = Boolean(capabilities?.sunmiReady || capabilities?.sunmiDevice);
  const hasAndroidPrinter =
    typeof window !== 'undefined' &&
    Boolean(
      window.AndroidPrinter?.printHtml ||
        window.AndroidPrinter?.printEscPosBase64 ||
        window.AndroidPrinter?.printReceipt ||
        window.AndroidPrinter?.printText
    );

  const selectPrinterTarget = (nextTarget: string) => {
    setPrinterTarget(nextTarget);
    try {
      localStorage.setItem(PRINTER_TARGET_KEY, nextTarget);
    } catch {
      // Ignore storage failures
    }
  };

  const refreshCapabilities = () => {
    if (window.AndroidPrinter?.getPrinterCapabilitiesJson) {
      try {
        setCapabilities(
          JSON.parse(window.AndroidPrinter.getPrinterCapabilitiesJson()) as AndroidPrinterCapabilities
        );
      } catch {
        // Ignore parse failures
      }
    }
    setShowTargetPicker((prev) => !prev);
  };

  const handleDirectEscPosPrint = (overrideTarget?: string) => {
    setPrintHint(null);
    const printer = window.AndroidPrinter;
    if (!printer) return;
    const effectiveTarget = overrideTarget !== undefined ? overrideTarget : printerTarget;
    const useSunmiApi =
      (isSunmiCapable || effectiveTarget === 'sunmi:inner') &&
      (!effectiveTarget || effectiveTarget === 'sunmi:inner') &&
      typeof printer.printSunmiReceipt === 'function';

    try {
      if (useSunmiApi && printer.printSunmiReceipt) {
        const widthMm = paperWidth === '80mm' ? 80 : 58;
        printer.printSunmiReceipt(receiptText, getReceiptQrTarget(order), widthMm);
        setPrintHint({
          text:
            lang === 'ar'
              ? 'تم إرسال الفاتورة عبر واجهة SUNMI المباشرة (printText).'
              : 'Direkt über die SUNMI-Drucker-API (printText) gesendet.',
        });
        return;
      }

      if (typeof printer.printEscPosBase64 !== 'function') return;
      printer.printEscPosBase64(escPosBase64, effectiveTarget);
      setPrintHint({
        text: isSunmiCapable
          ? lang === 'ar'
            ? 'تم إرسال الفاتورة مباشرة إلى طابعة SUNMI المدمجة.'
            : 'Direkt an den integrierten SUNMI-Drucker gesendet.'
          : lang === 'ar'
            ? 'تم إرسال الفاتورة مباشرة للطابعة الحرارية (ESC/POS).'
            : 'Direkter ESC/POS-Druckauftrag gesendet.',
      });
    } catch {
      setPrintHint({
        text:
          lang === 'ar'
            ? 'تعذر الإرسال المباشر للطابعة، جرّب زر Print Spooler.'
            : 'Direkter Druck fehlgeschlagen, bitte Print Spooler nutzen.',
        isError: true,
      });
    }
  };

  const handleDirectDevicePrint = async () => {
    setPrintHint(null);

    const printer = window.AndroidPrinter;
    if (
      isSunmiCapable &&
      printer &&
      (typeof printer.printSunmiReceipt === 'function' ||
        typeof printer.printEscPosBase64 === 'function')
    ) {
      handleDirectEscPosPrint(printerTarget || 'sunmi:inner');
      return;
    }
    if (printer && typeof printer.printHtml === 'function') {
      try {
        let qrSvg = '';
        try {
          qrSvg = await QRCode.toString(getReceiptQrTarget(order), {
            type: 'svg',
            margin: 1,
            width: paperWidth === '58mm' ? 120 : 140,
            color: { dark: '#000000', light: '#ffffff' },
          });
        } catch {
          qrSvg = '';
        }
        const widthMm = paperWidth === '80mm' ? 80 : 58;
        const htmlDoc = buildThermalReceiptHtml(order, paperWidth, qrSvg);
        printer.printHtml(htmlDoc, `Kairos_${order.orderNumber}`, widthMm);
        setPrintHint({
          text:
            lang === 'ar'
              ? 'تم فتح خدمة Print Spooler بالنظام لطباعة الفاتورة.'
              : 'Systemdruck (Print Spooler) für den Kassenbon geöffnet.',
        });
      } catch {
        setPrintHint({
          text:
            lang === 'ar'
              ? 'تعذر فتح خدمة Print Spooler على الجهاز.'
              : 'Print Spooler konnte nicht geöffnet werden.',
          isError: true,
        });
      }
      return;
    }

    const bridgePrint = printer?.printReceipt ?? printer?.printText;
    if (printer && typeof bridgePrint === 'function') {
      try {
        bridgePrint.call(printer, receiptText);
        setPrintHint({
          text:
            lang === 'ar'
              ? 'تم إرسال الفاتورة إلى Print Spooler.'
              : 'Druckauftrag an Print Spooler gesendet.',
        });
      } catch {
        setPrintHint({
          text:
            lang === 'ar'
              ? 'تعذر تنفيذ الطباعة عبر خدمة النظام.'
              : 'Druckfehler in der Android-App.',
          isError: true,
        });
      }
      return;
    }

    if (typeof window === 'undefined' || typeof window.print !== 'function') {
      setPrintHint({
        text:
          lang === 'ar'
            ? 'هذا المتصفح لا يدعم الطباعة المباشرة. استخدم تطبيق Kairos Admin أو RawBT.'
            : 'Dieser Browser unterstützt kein direktes Drucken. Bitte Kairos Admin App oder RawBT nutzen.',
        isError: true,
      });
      return;
    }

    let blurred = false;
    const onBlur = () => {
      blurred = true;
    };
    window.addEventListener('blur', onBlur, { once: true });
    window.print();

    window.setTimeout(() => {
      window.removeEventListener('blur', onBlur);
      if (!blurred && document.hasFocus()) {
        setPrintHint({
          text:
            lang === 'ar'
              ? 'إذا لم تفتح نافذة Print Spooler في هذا المتصفح، افتح لوحة الإدارة من تطبيق Kairos Admin أو استخدم زر RawBT.'
              : 'Falls sich der Print Spooler im Browser nicht öffnet, bitte die Kairos Admin App oder RawBT verwenden.',
          isError: false,
        });
      }
    }, 1100);
  };

  const handleKairosPosUriClick = () => {
    setPrintHint(null);
    window.setTimeout(() => {
      if (document.visibilityState === 'visible' && document.hasFocus()) {
        setPrintHint({
          text:
            lang === 'ar'
              ? 'لم يفتح تطبيق Kairos Admin. تأكد من تثبيت آخر تحديث للتطبيق على التابلت.'
              : 'Kairos Admin App hat nicht geantwortet. Bitte neuestes APK installieren.',
          isError: true,
        });
      }
    }, 1200);
  };

  const handleRawBtClick = () => {
    setPrintHint(null);
    window.setTimeout(() => {
      if (document.visibilityState === 'visible' && document.hasFocus()) {
        setPrintHint({
          text:
            lang === 'ar'
              ? 'لم يفتح تطبيق RawBT. تأكد من تثبيت RawBT أو استخدم زر «طباعة (Kairos POS)».'
              : 'RawBT hat nicht geantwortet. Bitte prüfen, ob RawBT installiert ist.',
          isError: true,
        });
      }
    }, 1200);
  };

  const handleShareReceipt = async () => {
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          title: `Kairos Grill #${order.orderNumber}`,
          text: receiptText,
        });
        return;
      } catch {
        // Fallback to copy
      }
    }
    await handleCopyReceipt();
  };

  const handleCopyReceipt = async () => {
    try {
      await navigator.clipboard.writeText(receiptText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures on restricted WebViews
    }
  };

  return (
    <>
      {/* Dynamic @page paper width synced to 58mm or 80mm */}
      <style>{`@media print { @page { size: ${paperWidth} auto; margin: 0mm; } }`}</style>

      <div
        className="fixed inset-0 z-50 bg-[#0B0D0F]/85 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 print:hidden"
        onClick={onClose}
      >
        <div
          className="w-full max-w-[440px] max-h-[92vh] bg-[#14171A] border border-[#262B31] rounded-[16px] shadow-[0_20px_50px_rgba(0,0,0,0.6)] flex flex-col overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
        {/* Modal Header */}
        <div className="px-4 py-3 border-b border-[#262B31] flex items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-[15px] font-extrabold text-[#F4F5F6]">
              {lang === 'ar'
                ? `فاتورة الطباعة #${order.orderNumber}`
                : `Kassenbon #${order.orderNumber}`}
            </h2>
            <p className="text-[11px] text-[#A3ACB3]">
              {isSunmiCapable
                ? lang === 'ar'
                  ? `متصل بطابعة SUNMI المدمجة (${paperWidth}) — بدون تطبيقات خارجية`
                  : `Integrierter SUNMI-Drucker bereit (${paperWidth})`
                : hasAndroidPrinter
                  ? lang === 'ar'
                    ? `جاهز للطباعة المباشرة عبر Kairos POS (${paperWidth})`
                    : `Bereit für Direktdruck über Kairos POS (${paperWidth})`
                  : lang === 'ar'
                    ? `مقاس حراري (${paperWidth}) — ثبّت Kairos POS للطباعة المدمجة بدون برامج خارجية`
                    : `Thermodruck (${paperWidth}) — Kairos POS App für Direktdruck nutzen`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-9 h-9 rounded-[10px] bg-[#1C2024] hover:bg-[#23282D] border border-[#262B31] text-[#F4F5F6] flex items-center justify-center transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Paper Size Toggle */}
        <div className="px-4 py-2.5 bg-[#0B0D0F] border-b border-[#262B31] flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold text-[#A3ACB3]">
            {lang === 'ar' ? 'عرض ورق الطابعة:' : 'Papierbreite:'}
          </span>
          <div className="inline-flex rounded-[10px] bg-[#14171A] p-0.5 border border-[#262B31]">
            <button
              type="button"
              onClick={() => onChangePaperWidth('58mm')}
              className={`px-3 py-1 rounded-[8px] text-[11px] font-bold transition-colors ${
                paperWidth === '58mm'
                  ? 'bg-[#FF8000] text-white'
                  : 'text-[#A3ACB3] hover:text-[#F4F5F6]'
              }`}
            >
              58 mm (POS)
            </button>
            <button
              type="button"
              onClick={() => onChangePaperWidth('80mm')}
              className={`px-3 py-1 rounded-[8px] text-[11px] font-bold transition-colors ${
                paperWidth === '80mm'
                  ? 'bg-[#FF8000] text-white'
                  : 'text-[#A3ACB3] hover:text-[#F4F5F6]'
              }`}
            >
              80 mm
            </button>
          </div>
        </div>

        {/* Authentic White Thermal Roll Preview */}
        <div className="flex-1 overflow-y-auto bg-[#0B0D0F] p-4 flex justify-center">
          <div className="bg-white rounded-[4px] shadow-[0_8px_24px_rgba(0,0,0,0.5)] self-start">
            <ThermalReceiptSlip order={order} paperWidth={paperWidth} />
          </div>
        </div>

        {/* Action Buttons */}
        <div className="p-4 border-t border-[#262B31] bg-[#14171A] space-y-2.5">
          {printHint && (
            <div
              className={`p-2.5 rounded-[10px] border text-[11.5px] font-semibold leading-snug ${
                printHint.isError
                  ? 'bg-red-500/15 border-red-500/40 text-red-200'
                  : 'bg-[#22C55E]/15 border-[#22C55E]/40 text-[#4ADE80]'
              }`}
            >
              {printHint.text}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleDirectDevicePrint}
              className="h-11 px-4 rounded-[12px] bg-[#FF8000] hover:bg-[#E67300] text-white font-display font-bold text-[13px] inline-flex items-center justify-center gap-2 transition-colors"
            >
              <Printer className="w-4 h-4" />
              <span>
                {isSunmiCapable
                  ? lang === 'ar'
                    ? `طباعة فورية (SUNMI ${paperWidth})`
                    : `Sofort drucken (SUNMI ${paperWidth})`
                  : hasAndroidPrinter
                    ? lang === 'ar'
                      ? 'طباعة (Print Spooler)'
                      : 'Drucken (Print Spooler)'
                    : lang === 'ar'
                      ? `طباعة الآن (${paperWidth})`
                      : `Jetzt drucken (${paperWidth})`}
              </span>
            </button>

            {hasEscPosBridge ? (
              <button
                type="button"
                onClick={() => handleDirectEscPosPrint()}
                className="h-11 px-4 rounded-[12px] bg-[#16A34A] hover:bg-[#15803D] text-white font-display font-bold text-[13px] inline-flex items-center justify-center gap-2 transition-colors"
              >
                <Zap className="w-4 h-4" />
                <span>
                  {isSunmiCapable
                    ? lang === 'ar'
                      ? 'طابعة SUNMI المدمجة'
                      : 'SUNMI Direktdruck'
                    : lang === 'ar'
                      ? 'طباعة مباشرة (طابعة الجهاز)'
                      : 'Direktdruck (POS / BT)'}
                </span>
              </button>
            ) : (
              <a
                href={kairosPrintUri}
                onClick={handleKairosPosUriClick}
                className="h-11 px-4 rounded-[12px] bg-[#16A34A] hover:bg-[#15803D] text-white font-display font-bold text-[13px] inline-flex items-center justify-center gap-2 transition-colors"
              >
                <Zap className="w-4 h-4" />
                <span>
                  {lang === 'ar' ? 'طباعة مباشرة (Kairos POS)' : 'Direktdruck (Kairos POS)'}
                </span>
              </a>
            )}
          </div>

          {hasEscPosBridge && (
            <div className="space-y-2">
              <button
                type="button"
                onClick={refreshCapabilities}
                className="w-full h-8 px-3 rounded-[9px] bg-[#0B0D0F] hover:bg-[#1C2024] border border-[#262B31] text-[11px] font-bold text-[#A3ACB3] transition-colors"
              >
                {lang === 'ar'
                  ? `منفذ الطابعة: ${printerTarget || 'تلقائي (داخلي / بلوتوث)'} — اضغط للاختيار`
                  : `Drucker-Ziel: ${printerTarget || 'Auto (Intern / Bluetooth)'}`}
              </button>

              {showTargetPicker && capabilities && (
                <div className="p-2.5 rounded-[10px] bg-[#0B0D0F] border border-[#262B31] space-y-1.5 text-[11px]">
                  <p className="text-[#A3ACB3] font-bold">
                    {lang === 'ar'
                      ? `الجهاز: ${capabilities.model || 'Android'} (API ${capabilities.sdk || 23})`
                      : `Gerät: ${capabilities.model || 'Android'} (API ${capabilities.sdk || 23})`}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => selectPrinterTarget('')}
                      className={`px-2 py-1 rounded-[7px] border font-bold ${
                        printerTarget === ''
                          ? 'bg-[#FF8000] border-[#FF8000] text-white'
                          : 'bg-[#14171A] border-[#262B31] text-[#A3ACB3]'
                      }`}
                    >
                      {lang === 'ar' ? 'تلقائي' : 'Auto'}
                    </button>
                    {isSunmiCapable && (
                      <button
                        type="button"
                        onClick={() => selectPrinterTarget('sunmi:inner')}
                        className={`px-2 py-1 rounded-[7px] border font-bold ${
                          printerTarget === 'sunmi:inner'
                            ? 'bg-[#16A34A] border-[#16A34A] text-white'
                            : 'bg-[#14171A] border-[#262B31] text-[#4ADE80]'
                        }`}
                      >
                        SUNMI {lang === 'ar' ? '(مدمجة)' : '(Intern)'}
                      </button>
                    )}
                    {(capabilities.existingPorts || []).map((port) => (
                      <button
                        key={port}
                        type="button"
                        onClick={() => selectPrinterTarget(port)}
                        className={`px-2 py-1 rounded-[7px] border font-mono ${
                          printerTarget === port
                            ? 'bg-[#FF8000] border-[#FF8000] text-white'
                            : 'bg-[#14171A] border-[#262B31] text-[#F4F5F6]'
                        }`}
                      >
                        {port}
                      </button>
                    ))}
                    {(capabilities.bluetoothDevices || []).map((bt) => {
                      const val = `bt:${bt.address}`;
                      return (
                        <button
                          key={bt.address}
                          type="button"
                          onClick={() => selectPrinterTarget(val)}
                          className={`px-2 py-1 rounded-[7px] border font-bold ${
                            printerTarget === val
                              ? 'bg-[#FF8000] border-[#FF8000] text-white'
                              : 'bg-[#14171A] border-[#262B31] text-[#4ADE80]'
                          }`}
                        >
                          BT: {bt.name}
                        </button>
                      );
                    })}
                  </div>
                  {(capabilities.printServices?.length || capabilities.discoveredNodes?.length) ? (
                    <p className="text-[10px] text-[#A3ACB3] font-mono break-all pt-1 border-t border-[#262B31]">
                      Services: {(capabilities.printServices || []).join(', ') || 'none'} | /dev:{' '}
                      {(capabilities.discoveredNodes || []).join(', ') || 'none'}
                    </p>
                  ) : null}
                </div>
              )}
            </div>
          )}

          <div className={`grid gap-2 ${hasEscPosBridge ? 'grid-cols-2' : 'grid-cols-3'}`}>
            {!hasEscPosBridge && (
              <a
                href={rawBtUri}
                onClick={handleRawBtClick}
                className="h-9 px-2.5 rounded-[10px] bg-[#1C2024] hover:bg-[#23282D] border border-[#262B31] text-[#F4F5F6] text-[11.5px] font-bold inline-flex items-center justify-center gap-1 transition-colors"
              >
                <Zap className="w-3.5 h-3.5 text-[#4ADE80]" />
                <span>RawBT</span>
              </a>
            )}

            <button
              type="button"
              onClick={handleShareReceipt}
              className="h-9 px-2.5 rounded-[10px] bg-[#1C2024] hover:bg-[#23282D] border border-[#262B31] text-[#F4F5F6] text-[11.5px] font-bold inline-flex items-center justify-center gap-1 transition-colors"
            >
              <Share2 className="w-3.5 h-3.5 text-[#FF8000]" />
              <span>{lang === 'ar' ? 'مشاركة' : 'Teilen'}</span>
            </button>

            <button
              type="button"
              onClick={handleCopyReceipt}
              className="h-9 px-2.5 rounded-[10px] bg-[#1C2024] hover:bg-[#23282D] border border-[#262B31] text-[#F4F5F6] text-[11.5px] font-bold inline-flex items-center justify-center gap-1 transition-colors"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-[#4ADE80]" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-[#A3ACB3]" />
              )}
              <span>
                {copied
                  ? lang === 'ar'
                    ? 'تم النسخ!'
                    : 'Kopiert!'
                  : lang === 'ar'
                    ? 'نسخ النص'
                    : 'Kopieren'}
              </span>
            </button>
          </div>

          <p className="text-[11px] text-[#A3ACB3] text-center leading-relaxed">
            {isSunmiCapable
              ? lang === 'ar'
                ? 'تم ربط طابعة SUNMI المدمجة مباشرة — اضغط طباعة بدون أي تطبيقات خارجية.'
                : 'Integrierter SUNMI-Drucker verbunden — Direktdruck ohne externe App.'
              : hasAndroidPrinter
                ? lang === 'ar'
                  ? 'تم ربط التطبيق بطابعة الجهاز — اضغط «طباعة مباشرة».'
                  : 'Mit dem Gerätedrucker verbunden — „Direktdruck“ nutzen.'
                : lang === 'ar'
                  ? 'للطباعة المدمجة بدون RawBT، افتح اللوحة من تطبيق Kairos Admin POS (نسخة 1.0.10+).'
                  : 'Für Direktdruck ohne RawBT bitte die Kairos Admin POS App (v1.0.10+) öffnen.'}
          </p>
        </div>
      </div>
      </div>
    </>
  );
}
