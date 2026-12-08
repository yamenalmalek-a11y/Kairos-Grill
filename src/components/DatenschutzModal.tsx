import { useEffect, useState } from 'react';
import { Languages, ShieldCheck, X } from 'lucide-react';
import { KAIROS_INFO } from '@/src/data/kairosData';

interface DatenschutzModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface PolicySection {
  title: string;
  paragraphs: string[];
  bullets?: string[];
}

const GERMAN_SECTIONS: PolicySection[] = [
  {
    title: '1. Verantwortlicher',
    paragraphs: [
      `Verantwortlicher für die Datenverarbeitung auf dieser Bestell- und Informationsseite im Sinne der Datenschutz-Grundverordnung (DSGVO) ist:`,
      `${KAIROS_INFO.brandName} · ${KAIROS_INFO.address}`,
      `Telefon & WhatsApp: ${KAIROS_INFO.phoneDisplay}`,
    ],
  },
  {
    title: '2. Bereitstellung der Website und Server-Logfiles',
    paragraphs: [
      'Beim rein informatorischen Aufruf unserer Website werden durch den Hosting-Anbieter (Vercel) automatisch technisch erforderliche Verbindungsdaten in sogenannten Server-Logfiles erfasst (z. B. IP-Adresse in gekürzter/temporärer Form, Datum und Uhrzeit des Zugriffs, Browsertyp, Betriebssystem).',
      'Die Verarbeitung erfolgt auf Grundlage von Art. 6 Abs. 1 lit. f DSGVO aufgrund unseres berechtigten Interesses an einer sicheren, stabilen und schnellen Auslieferung der Website.',
    ],
  },
  {
    title: '3. Online-Bestellungen & verschlüsselte Übermittlung',
    paragraphs: [
      'Wenn Sie über unseren Warenkorb eine Lieferung oder Abholung bestellen, verarbeiten wir die von Ihnen eingegebenen Daten zur Durchführung des Vertragsverhältnisses (Art. 6 Abs. 1 lit. b DSGVO) sowie zur Erfüllung gesetzlicher steuer- und handelsrechtlicher Pflichten (Art. 6 Abs. 1 lit. c DSGVO).',
    ],
    bullets: [
      'Erfasste Daten: Name, Telefonnummer, Lieferadresse (bei Lieferung) bzw. Abholung, ausgewählte Speisen und Getränke, Zahlungsart (Barzahlung oder Zahlungslink) sowie optionale Hinweise.',
      'Technische Umsetzung: Ihre persönlichen Kontaktdaten werden bereits auf Ihrem Endgerät verschlüsselt (RSA-OAEP / AES-GCM) und über Google Firebase / Cloud Firestore ausschließlich an das geschützte Bestell-Tablet von Kairos Grill übertragen.',
    ],
  },
  {
    title: '4. Standortbestimmung (GPS), Adresssuche & Navigation',
    paragraphs: [
      'Eine Abfrage Ihres Gerätestandorts (GPS) erfolgt ausschließlich dann, wenn Sie aktiv auf „Standort erkennen“ klicken und der Standortfreigabe in Ihrem Browser zustimmen (Art. 6 Abs. 1 lit. a DSGVO). Diese Einwilligung können Sie jederzeit in den Browsereinstellungen widerrufen.',
      'Zur komfortablen Eingabe und Überprüfung von Lieferadressen in Rostock nutzt die Eingabehilfe Adressdaten von OpenStreetMap (Nominatim / Komoot Photon). Bei einer Lieferung wird zur Auslieferung für den Fahrer ein Google-Maps-Navigationslink aus Adresse bzw. Koordinaten bereitgestellt.',
    ],
  },
  {
    title: '5. Optionale Kontaktaufnahme und Bestellung per WhatsApp',
    paragraphs: [
      `Sofern Sie freiwillig auf „Per WhatsApp senden“ oder eine Catering-Anfrage über WhatsApp klicken, wird eine vorgefertigte Nachricht an unsere geschäftliche Nummer (${KAIROS_INFO.phoneDisplay}) geöffnet. Anbieter ist WhatsApp Ireland Limited / Meta Platforms (Art. 6 Abs. 1 lit. a und lit. b DSGVO). Bitte beachten Sie die Datenschutzhinweise von WhatsApp.`,
    ],
  },
  {
    title: '6. Verwaltung, Beschwerden & Feedback',
    paragraphs: [
      'Nachrichten über das Formular „Verwaltung & Beschwerden“ (Name, optionale Telefonnummer, optionale Bestellnummer, Kategorie und Nachricht) werden verschlüsselt gespeichert und ausschließlich zur Klärung Ihres Anliegens bzw. zur Qualitätsverbesserung verarbeitet (Art. 6 Abs. 1 lit. b und lit. f DSGVO).',
    ],
  },
  {
    title: '7. Lokaler Browserspeicher (Local Storage) – Keine Werbe-Cookies',
    paragraphs: [
      'Wir setzen keine Tracking-, Analyse- oder Werbe-Cookies von Drittanbietern ein.',
      'Ausschließlich zur technischen Bereitstellung der Live-Bestellverfolgung speichert Ihr Browser im lokalen Speicher (Local Storage) vorübergehend die Kennung Ihrer aktuellen Bestellung (§ 25 Abs. 2 Nr. 2 TDDDG). Sie können diesen Hinweis jederzeit über den Schließen-Button oder in den Browserdaten entfernen.',
    ],
  },
  {
    title: '8. Speicherdauer & Ihre Rechte nach der DSGVO',
    paragraphs: [
      'Bestell- und Kontaktdaten speichern wir nur so lange, wie es für die Auslieferung, Bearbeitung von Rückfragen oder aufgrund gesetzlicher Aufbewahrungsfristen erforderlich ist. Erledigte Bestellungen können jederzeit aus der aktiven Bestellliste des Restaurants entfernt werden.',
      'Sie haben nach der DSGVO folgende Rechte gegenüber uns:',
    ],
    bullets: [
      'Recht auf Auskunft über Ihre gespeicherten Daten (Art. 15 DSGVO)',
      'Recht auf Berichtigung unrichtiger Daten (Art. 16 DSGVO)',
      'Recht auf Löschung („Recht auf Vergessenwerden“, Art. 17 DSGVO)',
      'Recht auf Einschränkung der Verarbeitung (Art. 18 DSGVO) und Datenübertragbarkeit (Art. 20 DSGVO)',
      'Widerspruchsrecht gegen die Verarbeitung (Art. 21 DSGVO)',
      'Beschwerderecht bei der zuständigen Datenschutz-Aufsichtsbehörde (Der Landesbeauftragte für Datenschutz und Informationsfreiheit Mecklenburg-Vorpommern)',
    ],
  },
];

const ARABIC_SECTIONS: PolicySection[] = [
  {
    title: '1. الجهة المسؤولة عن البيانات',
    paragraphs: [
      'الجهة المسؤولة عن معالجة البيانات الشخصية في هذا الموقع وفق اللائحة العامة لحماية البيانات الأوروبية (DSGVO) هي:',
      `${KAIROS_INFO.brandName} · ${KAIROS_INFO.address}`,
      `الهاتف والواتساب: ${KAIROS_INFO.phoneDisplay}`,
    ],
  },
  {
    title: '2. تشغيل الموقع وسجلات الخادم (Server-Logfiles)',
    paragraphs: [
      'عند تصفح الموقع فقط دون إرسال طلب، يقوم مزود الاستضافة (Vercel) بتسجيل بيانات اتصال تقنية ضرورية تلقائياً في سجلات الخادم (مثل عنوان IP بصيغة مؤقتة، وقت الدخول، نوع المتصفح ونظام التشغيل).',
      'تتم هذه المعالجة استناداً إلى المادة 6 الفقرة 1 (f) من نظام DSGVO لضمان أمان واستقرار وسرعة عمل الموقع.',
    ],
  },
  {
    title: '3. الطلبات الإلكترونية ونقل البيانات المشفرة',
    paragraphs: [
      'عند إرسال طلب توصيل أو استلام عبر سلة التسوق، نعالج البيانات التي تدخلونها لتنفيذ الطلب وتوصيله (المادة 6 الفقرة 1 (b) DSGVO) وللإيفاء بالالتزامات الضريبية والتجارية القانونية (المادة 6 الفقرة 1 (c) DSGVO).',
    ],
    bullets: [
      'البيانات المطلوبة: الاسم، رقم الهاتف، عنوان التوصيل (عند اختيار التوصيل)، الوجبات والمشروبات المختارة، طريقة الدفع (نقداً أو عبر رابط دفع)، وأي ملاحظات اختيارية.',
      'الحماية والتشفير: يتم تشفير بيانات التواصل الخاصة بكم على جهازكم مباشرة (RSA-OAEP / AES-GCM) وإرسالها عبر Google Firebase / Cloud Firestore حصرياً إلى جهاز استقبال الطلبات المحمي داخل مطعم Kairos Grill.',
    ],
  },
  {
    title: '4. تحديد الموقع الجغرافي (GPS)، البحث عن العنوان والخرائط',
    paragraphs: [
      'لا يتم الوصول إلى موقع جهازكم (GPS) أبداً إلا بعد ضغطكم صراحةً على زر «تحديد موقعي تلقائياً» وموافقتكم في المتصفح (المادة 6 الفقرة 1 (a) DSGVO). يمكنكم سحب هذه الموافقة في أي وقت من إعدادات المتصفح.',
      'لتسهيل كتابة العنوان والتحقق من الشوارع داخل روستوك، تستخدم خاصية الاقتراحات خدمات OpenStreetMap (Nominatim / Komoot Photon). وعند التوصيل يتم إنشاء رابط ملاحة لخرائط Google Maps لمساعدة السائق في الوصول إلى عنوانكم بدقة.',
    ],
  },
  {
    title: '5. التواصل وإرسال الطلبات عبر واتساب (اختياري)',
    paragraphs: [
      `عند اختياركم طوعاً الضغط على إرسال الطلب أو الاستفسار عن البوفيه عبر واتساب، يُفتح تطبيق واتساب التابع لشركة WhatsApp Ireland Limited / Meta Platforms لإرسال الرسالة إلى رقم المطعم (${KAIROS_INFO.phoneDisplay}) وفق المادة 6 الفقرة 1 (a) و(b) DSGVO.`,
    ],
  },
  {
    title: '6. نموذج الإدارة والشكاوى والملاحظات',
    paragraphs: [
      'الرسائل المرسلة عبر قسم «الإدارة والشكاوى» (الاسم، رقم الهاتف الاختياري، رقم الطلب الاختياري، نوع الملاحظة ونص الرسالة) تُشفر وتُستخدم حصرياً لمتابعة شكواكم وتحسين جودة الخدمة (المادة 6 الفقرة 1 (b) و(f) DSGVO).',
    ],
  },
  {
    title: '7. التخزين المحلي (Local Storage) وعدم وجود ملفات تتبع إعلانية',
    paragraphs: [
      'لا يستخدم هذا الموقع أي ملفات تعريف ارتباط (Cookies) لأغراض التتبع الإعلاني أو التحليلات التسويقية.',
      'يحتفظ المتصفح محلياً فقط برقم طلبكم الحالي في (Local Storage) لغرض تقني بحت وهو عرض شريط متابعة حالة الطلب المباشرة (§ 25 Abs. 2 Nr. 2 TDDDG)، ويمكنكم حذفه في أي وقت بإغلاق شريط المتابعة أو مسح بيانات المتصفح.',
    ],
  },
  {
    title: '8. مدة الحفظ وحقوقكم بموجب القانون الألماني والأوروبي (DSGVO)',
    paragraphs: [
      'نحتفظ ببيانات الطلبات والتواصل فقط للمدة اللازمة لإتمام التوصيل ومعالجة الاستفسارات أو وفق مدد الحفظ الضريبية والقانونية المعتمدة، ويمكن حذف الطلبات المكتملة من قائمة المطعم النشطة في أي وقت.',
      'لكم الحقوق القانونية التالية بموجب نظام حماية البيانات (DSGVO):',
    ],
    bullets: [
      'الحق في الاطلاع والحصول على معلومات حول بياناتكم المحفوظة (المادة 15 DSGVO)',
      'الحق في تصحيح أي بيانات غير دقيقة (المادة 16 DSGVO)',
      'الحق في طلب حذف البيانات (المادة 17 DSGVO)',
      'الحق في تقييد المعالجة (المادة 18 DSGVO) ونقل البيانات (المادة 20 DSGVO)',
      'الحق في الاعتراض على معالجة البيانات (المادة 21 DSGVO)',
      'الحق في تقديم شكوى لدى هيئة حماية البيانات المختصة في ولاية مكلنبورغ فوربومرن (Der Landesbeauftragte für Datenschutz und Informationsfreiheit Mecklenburg-Vorpommern)',
    ],
  },
];

export function DatenschutzModal({ isOpen, onClose }: DatenschutzModalProps) {
  const [docLang, setDocLang] = useState<'de' | 'ar'>('de');

  useEffect(() => {
    if (!isOpen) return;
    // Always open in German first as required by legal default, with instant translation toggle
    setDocLang('de');

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const isAr = docLang === 'ar';
  const sections = isAr ? ARABIC_SECTIONS : GERMAN_SECTIONS;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-3 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="datenschutz-modal-title"
      dir={isAr ? 'rtl' : 'ltr'}
      lang={docLang}
    >
      <div className="w-full max-w-2xl max-h-[calc(100dvh-1.5rem)] sm:max-h-[calc(100dvh-2.5rem)] bg-[#14171A] rounded-[16px] shadow-2xl border border-[#262B31] overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#262B31] bg-[#1C2024]/70 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-[10px] bg-[#FF8000]/15 text-[#FF8000] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="datenschutz-modal-title"
                className="font-display text-[17px] font-extrabold text-[#F4F5F6] truncate"
              >
                {isAr ? 'سياسة الخصوصية (Datenschutz)' : 'Datenschutzerklärung (DSGVO)'}
              </h2>
              <p className="text-[12px] text-[#A3ACB3] truncate">
                {KAIROS_INFO.brandName} · {KAIROS_INFO.address}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* German / Arabic Translation Toggle */}
            <div
              className="flex items-center gap-1 p-1 bg-[#0B0D0F] rounded-[10px] border border-[#262B31]"
              role="group"
              aria-label="Language"
            >
              <button
                type="button"
                onClick={() => setDocLang('de')}
                className={`px-2.5 py-1.5 rounded-[8px] text-[12px] font-bold whitespace-nowrap shrink-0 transition-colors inline-flex items-center gap-1.5 ${
                  docLang === 'de'
                    ? 'bg-[#FF8000] text-white'
                    : 'text-[#A3ACB3] hover:text-[#F4F5F6]'
                }`}
              >
                <span>Deutsch</span>
              </button>
              <button
                type="button"
                onClick={() => setDocLang('ar')}
                className={`px-2.5 py-1.5 rounded-[8px] text-[12px] font-bold whitespace-nowrap shrink-0 transition-colors inline-flex items-center gap-1.5 ${
                  docLang === 'ar'
                    ? 'bg-[#FF8000] text-white'
                    : 'text-[#A3ACB3] hover:text-[#F4F5F6]'
                }`}
              >
                <Languages className="w-3.5 h-3.5" />
                <span>العربية (ترجمة)</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label={isAr ? 'إغلاق' : 'Schließen'}
              className="w-9 h-9 rounded-[10px] flex items-center justify-center text-[#A3ACB3] hover:bg-[#23282D] hover:text-[#F4F5F6] transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Legal Content */}
        <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 divide-y divide-[#262B31]">
          {sections.map((section) => (
            <section key={section.title} className="py-4 first:pt-0 last:pb-0 space-y-2.5">
              <h3 className="font-display text-[15px] font-bold text-[#F4F5F6]">
                {section.title}
              </h3>
              {section.paragraphs.map((p, idx) => (
                <p key={idx} className="text-[13.5px] sm:text-[14px] text-[#A3ACB3] leading-relaxed">
                  {p}
                </p>
              ))}
              {section.bullets && section.bullets.length > 0 && (
                <ul className="space-y-1.5 ps-4 list-disc marker:text-[#FF8000] text-[13.5px] sm:text-[14px] text-[#A3ACB3] leading-relaxed">
                  {section.bullets.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>

        {/* Footer Close Action */}
        <div className="px-5 py-3.5 border-t border-[#262B31] bg-[#14171A] flex items-center justify-between gap-3 shrink-0">
          <p className="text-[12px] text-[#A3ACB3]">
            {isAr ? 'آخر تحديث: ٢٠٢٦' : 'Stand: 2026 · Kairos Grill Rostock'}
          </p>
          <button
            type="button"
            onClick={onClose}
            className="h-10 px-5 rounded-[12px] bg-[#1C2024] hover:bg-[#23282D] border border-[#262B31] text-[#F4F5F6] text-[13px] font-bold whitespace-nowrap shrink-0 transition-colors"
          >
            {isAr ? 'إغلاق' : 'Schließen'}
          </button>
        </div>
      </div>
    </div>
  );
}
