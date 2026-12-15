import { ChangeEvent, FormEvent, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Film,
  Loader2,
  Mail,
  Megaphone,
  MessageCircle,
  MessageSquare,
  PauseCircle,
  Phone,
  PlayCircle,
  Plus,
  Search,
  Send,
  Sparkles,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { KAIROS_ASSETS } from '@/src/data/kairosData';
import {
  CustomerContactRecord,
  OrderRecord,
  PromoCampaignRecord,
  PromoCampaignType,
  createManualCustomerContact,
  deleteCustomerContact,
  deletePromoCampaign,
  isSafePromoVideoUrl,
  publishPromoCampaign,
  updatePromoCampaignStatus,
  uploadPromoVideoFile,
} from '@/src/services/kairosFirebase';

interface AdminPromotionsSectionProps {
  lang: 'ar' | 'de';
  orders: OrderRecord[];
  contacts: CustomerContactRecord[];
  campaigns: PromoCampaignRecord[];
}

interface UnifiedCustomerContact {
  key: string;
  contactDocIds: string[];
  name: string;
  phone: string;
  email: string;
  orderCount: number;
  lastOrderNumber: string;
  lastActivityMs: number;
}

function normalizePhoneForKey(phone: string): string {
  const digits = phone.replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) return digits.slice(2);
  if (digits.startsWith('0')) return `49${digits.slice(1)}`;
  return digits;
}

function formatWhatsAppPromoUrl(phone: string, text: string): string {
  const intl = normalizePhoneForKey(phone);
  return `https://wa.me/${intl}?text=${encodeURIComponent(text)}`;
}

function formatSmsHref(phone: string, text: string): string {
  const cleaned = phone.replace(/[^\d+]/g, '');
  return `sms:${cleaned}?body=${encodeURIComponent(text)}`;
}

export function AdminPromotionsSection({
  lang,
  orders,
  contacts,
  campaigns,
}: AdminPromotionsSectionProps) {
  // Campaign composer state
  const [campaignType, setCampaignType] = useState<PromoCampaignType>('offer');
  const [titleAr, setTitleAr] = useState('');
  const [titleDe, setTitleDe] = useState('');
  const [messageAr, setMessageAr] = useState('');
  const [videoUrl, setVideoUrl] = useState<string>(KAIROS_ASSETS.introVideo);
  const [publishToSite, setPublishToSite] = useState(true);
  const [showOnStartup, setShowOnStartup] = useState(true);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [publishFeedback, setPublishFeedback] = useState<{
    text: string;
    isError: boolean;
  } | null>(null);

  // Active campaign loaded for customer broadcast
  const [broadcastCampaign, setBroadcastCampaign] = useState<{
    id: string;
    campaignType: PromoCampaignType;
    titleAr: string;
    messageAr: string;
    videoUrl: string;
  } | null>(null);

  // Contacts directory state
  const [contactSearch, setContactSearch] = useState('');
  const [contactFilter, setContactFilter] = useState<'all' | 'email' | 'phone'>('all');
  const [copiedType, setCopiedType] = useState<'emails' | 'phones' | null>(null);
  const [sentMarkers, setSentMarkers] = useState<Record<string, boolean>>({});
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualName, setManualName] = useState('');
  const [manualPhone, setManualPhone] = useState('');
  const [manualEmail, setManualEmail] = useState('');
  const [savingManual, setSavingManual] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);

  // Deduplicate & merge contacts from `customerContacts` + decrypted `orders`
  const unifiedContacts = useMemo<UnifiedCustomerContact[]>(() => {
    const byKey = new Map<string, UnifiedCustomerContact>();

    const upsert = (entry: {
      contactDocId?: string;
      name: string;
      phone: string;
      email: string;
      orderIncrement: number;
      orderNumber: string;
      activityMs: number;
    }) => {
      const cleanPhone = entry.phone.trim();
      const cleanEmail = entry.email.trim().toLowerCase();
      const cleanName = entry.name.trim() || 'Kunde';
      if (cleanPhone === '***' && (!cleanEmail || cleanEmail === '***')) return;

      const phoneKey = cleanPhone && cleanPhone !== '***' ? normalizePhoneForKey(cleanPhone) : '';
      const emailKey = cleanEmail && cleanEmail !== '***' ? cleanEmail : '';
      if (!phoneKey && !emailKey) return;

      // Check existing match by phone or email so repeat customers merge cleanly
      let matchKey = phoneKey ? `p:${phoneKey}` : `e:${emailKey}`;
      if (phoneKey && emailKey) {
        for (const [k, existing] of byKey.entries()) {
          const existingPhoneKey = existing.phone ? normalizePhoneForKey(existing.phone) : '';
          if (existingPhoneKey === phoneKey || (existing.email && existing.email === emailKey)) {
            matchKey = k;
            break;
          }
        }
      } else if (emailKey) {
        for (const [k, existing] of byKey.entries()) {
          if (existing.email === emailKey) {
            matchKey = k;
            break;
          }
        }
      }

      const existing = byKey.get(matchKey);
      if (!existing) {
        byKey.set(matchKey, {
          key: matchKey,
          contactDocIds: entry.contactDocId ? [entry.contactDocId] : [],
          name: cleanName === 'Geschützt' ? 'Kunde' : cleanName,
          phone: cleanPhone !== '***' ? cleanPhone : '',
          email: emailKey,
          orderCount: entry.orderIncrement,
          lastOrderNumber: entry.orderNumber,
          lastActivityMs: entry.activityMs,
        });
      } else {
        if (entry.contactDocId && !existing.contactDocIds.includes(entry.contactDocId)) {
          existing.contactDocIds.push(entry.contactDocId);
        }
        if (cleanName && cleanName !== 'Geschützt' && cleanName !== 'Kunde') {
          existing.name = cleanName;
        }
        if (cleanPhone && cleanPhone !== '***' && !existing.phone) {
          existing.phone = cleanPhone;
        }
        if (emailKey && !existing.email) {
          existing.email = emailKey;
        }
        existing.orderCount += entry.orderIncrement;
        if (entry.activityMs >= existing.lastActivityMs) {
          existing.lastActivityMs = entry.activityMs;
          if (entry.orderNumber) {
            existing.lastOrderNumber = entry.orderNumber;
          }
        }
      }
    };

    for (const c of contacts) {
      upsert({
        contactDocId: c.id,
        name: c.customerName,
        phone: c.customerPhone,
        email: c.customerEmail,
        orderIncrement: c.source === 'order' ? 1 : 0,
        orderNumber: c.lastOrderNumber || '',
        activityMs: c.createdAt?.toMillis ? c.createdAt.toMillis() : 0,
      });
    }

    for (const o of orders) {
      upsert({
        name: o.customerName,
        phone: o.customerPhone,
        email: o.customerEmail || '',
        orderIncrement: 1,
        orderNumber: o.orderNumber,
        activityMs: o.createdAt?.toMillis ? o.createdAt.toMillis() : 0,
      });
    }

    return Array.from(byKey.values()).sort((a, b) => b.lastActivityMs - a.lastActivityMs);
  }, [contacts, orders]);

  const allEmails = useMemo(
    () =>
      Array.from(
        new Set(unifiedContacts.map((c) => c.email).filter((e) => Boolean(e && e.includes('@'))))
      ),
    [unifiedContacts]
  );

  const allPhones = useMemo(
    () =>
      Array.from(
        new Set(unifiedContacts.map((c) => c.phone).filter((p) => p.replace(/[^\d]/g, '').length >= 4))
      ),
    [unifiedContacts]
  );

  const filteredContacts = useMemo(() => {
    const q = contactSearch.trim().toLowerCase();
    return unifiedContacts.filter((c) => {
      if (contactFilter === 'email' && !c.email) return false;
      if (contactFilter === 'phone' && !c.phone) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.lastOrderNumber.toLowerCase().includes(q)
      );
    });
  }, [unifiedContacts, contactSearch, contactFilter]);

  const activeMessageTitle =
    broadcastCampaign?.titleAr ||
    titleAr.trim() ||
    campaigns[0]?.titleAr ||
    (lang === 'ar' ? 'عرض خاص من مطعم Kairos Grill' : 'Aktuelles Angebot von Kairos Grill');

  const activeMessageBody =
    broadcastCampaign?.messageAr ||
    messageAr.trim() ||
    campaigns[0]?.messageAr ||
    (lang === 'ar'
      ? 'تفضلوا بزيارة موقعنا أو طلب وجبتكم الطازجة الآن!'
      : 'Entdecken Sie jetzt unsere frischen Gerichte & Angebote!');

  const activeVideoShareUrl =
    broadcastCampaign?.videoUrl ||
    videoUrl.trim() ||
    campaigns[0]?.videoUrl ||
    '';

  const siteOrigin =
    typeof window !== 'undefined' ? window.location.origin : 'https://kairos-grill.vercel.app';

  const fullBroadcastText = useMemo(() => {
    const lines = [
      `🔥 *${activeMessageTitle}* — Kairos Grill Rostock`,
      activeMessageBody,
      '',
      `🌐 اطلب الآن من الموقع: ${siteOrigin}`,
    ];
    if (activeVideoShareUrl && activeVideoShareUrl.startsWith('http')) {
      lines.push(`🎬 شاهد الفيديو: ${activeVideoShareUrl}`);
    }
    return lines.join('\n');
  }, [activeMessageTitle, activeMessageBody, activeVideoShareUrl, siteOrigin]);

  const mailtoBccHref = useMemo(() => {
    if (allEmails.length === 0) return '#';
    const bccList = allEmails.slice(0, 60).join(',');
    const subject = encodeURIComponent(`${activeMessageTitle} — Kairos Grill`);
    const body = encodeURIComponent(
      `${activeMessageTitle}\n\n${activeMessageBody}\n\nاطلب الآن عبر الموقع:\n${siteOrigin}${
        activeVideoShareUrl && activeVideoShareUrl.startsWith('http')
          ? `\n\nفيديو العرض:\n${activeVideoShareUrl}`
          : ''
      }`
    );
    return `mailto:?bcc=${encodeURIComponent(bccList)}&subject=${subject}&body=${body}`;
  }, [allEmails, activeMessageTitle, activeMessageBody, siteOrigin, activeVideoShareUrl]);

  const bulkSmsHref = useMemo(() => {
    if (allPhones.length === 0) return '#';
    const list = allPhones
      .slice(0, 40)
      .map((p) => p.replace(/[^\d+]/g, ''))
      .join(',');
    return `sms:${list}?body=${encodeURIComponent(fullBroadcastText)}`;
  }, [allPhones, fullBroadcastText]);

  const handleVideoFileSelect = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadError(null);

    if (!file.type.startsWith('video/')) {
      setUploadError(
        lang === 'ar'
          ? 'يرجى اختيار ملف فيديو صالح (MP4 / WebM / MOV).'
          : 'Bitte eine gültige Videodatei (MP4 / WebM / MOV) wählen.'
      );
      return;
    }

    if (file.size > 60 * 1024 * 1024) {
      setUploadError(
        lang === 'ar'
          ? 'حجم الفيديو كبير جداً (الحد الأقصى 60 ميجابايت).'
          : 'Video ist zu groß (maximal 60 MB).'
      );
      return;
    }

    setUploadProgress(0);
    try {
      const uploadedUrl = await uploadPromoVideoFile(file, (pct) => {
        setUploadProgress(pct);
      });
      setVideoUrl(uploadedUrl);
      setUploadProgress(null);
    } catch (err) {
      setUploadProgress(null);
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('storage/unauthorized') || msg.includes('storage/')) {
        setUploadError(
          lang === 'ar'
            ? 'خدمة رفع الملفات (Firebase Storage) مقفولة حالياً من لوحة Firebase. يمكنك لصق رابط الفيديو أو اختيار فيديو الاستقبال/المطبخ الجاهز.'
            : 'Firebase Storage ist noch nicht freigegeben. Bitte einen direkten Video-Link einfügen oder ein vorhandenes Video wählen.'
        );
      } else {
        setUploadError(
          lang === 'ar'
            ? 'تعذر رفع الفيديو حالياً. جرّب لصق رابط الفيديو المباشر أو اختيار فيديو جاهز.'
            : 'Video-Upload fehlgeschlagen. Bitte Link einfügen oder vorhandenes Video wählen.'
        );
      }
    }
  };

  const handlePublishAndPrepareSend = async (e: FormEvent) => {
    e.preventDefault();
    setPublishFeedback(null);

    const cleanTitle = titleAr.trim();
    const cleanMsg = messageAr.trim();
    const cleanVideo = videoUrl.trim();

    if (!cleanTitle) {
      setPublishFeedback({
        text: lang === 'ar' ? 'يرجى كتابة عنوان الإعلان أو العرض' : 'Bitte Titel eingeben.',
        isError: true,
      });
      return;
    }
    if (!isSafePromoVideoUrl(cleanVideo)) {
      setPublishFeedback({
        text:
          lang === 'ar'
            ? 'رابط الفيديو غير صالح. يجب أن يبدأ بـ https:// أو يكون من فيديوهات التطبيق.'
            : 'Ungültige Video-URL (nur https:// oder App-Assets erlaubt).',
        isError: true,
      });
      return;
    }

    setPublishing(true);
    try {
      const id = await publishPromoCampaign({
        campaignType,
        titleAr: cleanTitle,
        titleDe: titleDe.trim() || cleanTitle,
        messageAr: cleanMsg,
        messageDe: cleanMsg,
        videoUrl: cleanVideo,
        active: publishToSite,
        showOnStartup,
      });

      setBroadcastCampaign({
        id,
        campaignType,
        titleAr: cleanTitle,
        messageAr: cleanMsg,
        videoUrl: cleanVideo,
      });
      setSentMarkers({});
      setPublishFeedback({
        text:
          lang === 'ar'
            ? `تم نشر ${campaignType === 'offer' ? 'العرض' : 'الإعلان'} على الموقع بنجاح وتجهيزه للإرسال إلى ${allEmails.length} إيميل و${allPhones.length} رقم!`
            : `Erfolgreich auf der Website veröffentlicht und für ${allEmails.length} E-Mails & ${allPhones.length} Nummern vorbereitet!`,
        isError: false,
      });
    } catch {
      setPublishFeedback({
        text:
          lang === 'ar'
            ? 'تعذر حفظ ونشر الإعلان في قاعدة البيانات. تأكد من الاتصال وحاول مجدداً.'
            : 'Veröffentlichung fehlgeschlagen. Bitte erneut versuchen.',
        isError: true,
      });
    } finally {
      setPublishing(false);
    }
  };

  const handleAddManualContact = async (e: FormEvent) => {
    e.preventDefault();
    setManualError(null);
    const cleanPhone = manualPhone.trim();
    const cleanEmail = manualEmail.trim();
    if (!cleanPhone && !cleanEmail) {
      setManualError(
        lang === 'ar' ? 'أدخل رقم الهاتف أو الإيميل على الأقل' : 'Telefon oder E-Mail eingeben.'
      );
      return;
    }
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setManualError(lang === 'ar' ? 'صيغة الإيميل غير صحيحة' : 'Ungültige E-Mail-Adresse.');
      return;
    }
    setSavingManual(true);
    try {
      await createManualCustomerContact({
        customerName: manualName.trim() || 'Kunde',
        customerPhone: cleanPhone,
        customerEmail: cleanEmail,
      });
      setManualName('');
      setManualPhone('');
      setManualEmail('');
      setShowManualForm(false);
    } catch {
      setManualError(
        lang === 'ar' ? 'تعذر حفظ جهة الاتصال' : 'Speichern fehlgeschlagen.'
      );
    } finally {
      setSavingManual(false);
    }
  };

  const handleCopyList = async (type: 'emails' | 'phones') => {
    const text = type === 'emails' ? allEmails.join(', ') : allPhones.join('\n');
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedType(type);
      window.setTimeout(() => setCopiedType(null), 2200);
    } catch {
      setCopiedType(null);
    }
  };

  const handleExportCsv = () => {
    const header = 'Name,Phone,Email,Orders,LastOrder\n';
    const rows = unifiedContacts
      .map((c) =>
        [c.name, c.phone, c.email, String(c.orderCount), c.lastOrderNumber]
          .map((cell) => `"${String(cell || '').replace(/"/g, '""')}"`)
          .join(',')
      )
      .join('\n');
    const blob = new Blob(['\uFEFF' + header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `kairos-customers-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const markSent = (key: string) => {
    setSentMarkers((prev) => ({ ...prev, [key]: true }));
  };

  return (
    <div className="space-y-5">
      {/* Top KPI Strip */}
      <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
        <div className="bg-[#14171A] border border-[#262B31] rounded-[14px] p-3.5">
          <p className="text-[11px] font-semibold text-[#A3ACB3]">
            {lang === 'ar' ? 'الزبائن المسجلون' : 'Kunden gesamt'}
          </p>
          <p className="font-display text-[22px] font-extrabold text-[#F4F5F6] tabular-nums mt-0.5">
            {unifiedContacts.length}
          </p>
        </div>
        <div className="bg-[#14171A] border border-[#262B31] rounded-[14px] p-3.5">
          <p className="text-[11px] font-semibold text-[#A3ACB3]">
            {lang === 'ar' ? 'إيميلات مسجلة' : 'E-Mails'}
          </p>
          <p className="font-display text-[22px] font-extrabold text-[#FF8000] tabular-nums mt-0.5">
            {allEmails.length}
          </p>
        </div>
        <div className="bg-[#14171A] border border-[#262B31] rounded-[14px] p-3.5">
          <p className="text-[11px] font-semibold text-[#A3ACB3]">
            {lang === 'ar' ? 'أرقام هواتف' : 'Telefonnummern'}
          </p>
          <p className="font-display text-[22px] font-extrabold text-[#4ADE80] tabular-nums mt-0.5">
            {allPhones.length}
          </p>
        </div>
      </div>

      {/* 1. Composer: Create Announcement or Offer + Upload Video + Send */}
      <form
        onSubmit={handlePublishAndPrepareSend}
        className="bg-[#14171A] border border-[#262B31] rounded-[16px] p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#262B31]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-[10px] bg-[#FF8000]/15 text-[#FF8000] flex items-center justify-center shrink-0">
              <Megaphone className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display text-[16px] font-extrabold text-[#F4F5F6]">
                {lang === 'ar' ? 'إعلان أو عرض جديد' : 'Neue Ankündigung / Angebot'}
              </h2>
              <p className="text-[11.5px] text-[#A3ACB3]">
                {lang === 'ar'
                  ? 'ارفع الفيديو واكتب العرض ثم اضغط إرسال للنشر على الموقع والإرسال للزبائن.'
                  : 'Video hochladen, Angebot texten und gleichzeitig veröffentlichen & versenden.'}
              </p>
            </div>
          </div>

          <div className="p-1 bg-[#1C2024] border border-[#262B31] rounded-[12px] grid grid-cols-2 gap-1">
            <button
              type="button"
              onClick={() => setCampaignType('offer')}
              className={`px-3.5 py-1.5 rounded-[9px] text-[12px] font-bold transition-colors ${
                campaignType === 'offer'
                  ? 'bg-[#FF8000] text-white'
                  : 'text-[#A3ACB3] hover:text-[#F4F5F6]'
              }`}
            >
              {lang === 'ar' ? 'عرض' : 'Angebot'}
            </button>
            <button
              type="button"
              onClick={() => setCampaignType('announcement')}
              className={`px-3.5 py-1.5 rounded-[9px] text-[12px] font-bold transition-colors ${
                campaignType === 'announcement'
                  ? 'bg-[#FF8000] text-white'
                  : 'text-[#A3ACB3] hover:text-[#F4F5F6]'
              }`}
            >
              {lang === 'ar' ? 'إعلان' : 'Ankündigung'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Form Inputs */}
          <div className="lg:col-span-7 space-y-3.5">
            <div>
              <label className="block text-[12px] font-bold text-[#F4F5F6] mb-1">
                {lang === 'ar' ? 'عنوان الإعلان أو العرض *' : 'Titel (Arabisch / Haupttitel) *'}
              </label>
              <input
                type="text"
                required
                maxLength={140}
                value={titleAr}
                onChange={(e) => setTitleAr(e.target.value)}
                placeholder={
                  lang === 'ar'
                    ? 'مثال: عرض نهاية الأسبوع · شيش طاووق + مشروب مجاني'
                    : 'z. B. Wochenend-Angebot · Shish Tawook + Gratis-Getränk'
                }
                className="w-full h-11 px-3.5 rounded-[12px] bg-[#1C2024] border border-[#262B31] text-[13px] text-[#F4F5F6] placeholder:text-[#A3ACB3]/60 focus:outline-none focus:border-[#FF8000]"
              />
            </div>

            <div>
              <label className="block text-[12px] font-bold text-[#F4F5F6] mb-1">
                {lang === 'ar'
                  ? 'العنوان بالألمانية (اختياري)'
                  : 'Deutscher Titel (optional)'}
              </label>
              <input
                type="text"
                maxLength={140}
                value={titleDe}
                onChange={(e) => setTitleDe(e.target.value)}
                placeholder="z. B. Wochenend-Spezial bei Kairos Grill"
                className="w-full h-10 px-3.5 rounded-[12px] bg-[#1C2024] border border-[#262B31] text-[12.5px] text-[#F4F5F6] placeholder:text-[#A3ACB3]/60 focus:outline-none focus:border-[#FF8000]"
              />
            </div>

            <div>
              <label className="block text-[12px] font-bold text-[#F4F5F6] mb-1">
                {lang === 'ar' ? 'تفاصيل الإعلان / الرسالة للزبائن' : 'Nachricht / Details'}
              </label>
              <textarea
                rows={3}
                maxLength={1000}
                value={messageAr}
                onChange={(e) => setMessageAr(e.target.value)}
                placeholder={
                  lang === 'ar'
                    ? 'اكتب تفاصيل العرض أو الإعلان الذي سيظهر في الموقع وفي رسائل الإيميل والواتساب...'
                    : 'Details zum Angebot für Website, E-Mail & WhatsApp...'
                }
                className="w-full p-3 rounded-[12px] bg-[#1C2024] border border-[#262B31] text-[13px] text-[#F4F5F6] placeholder:text-[#A3ACB3]/60 focus:outline-none focus:border-[#FF8000]"
              />
            </div>

            {/* Video Upload & Presets */}
            <div className="p-3.5 rounded-[12px] bg-[#1C2024] border border-[#262B31] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[12px] font-bold text-[#F4F5F6] inline-flex items-center gap-1.5">
                  <Film className="w-4 h-4 text-[#FF8000]" />
                  <span>{lang === 'ar' ? 'فيديو الإعلان / العرض' : 'Video hochladen oder wählen'}</span>
                </span>

                <label className="h-9 px-3 rounded-[10px] bg-[#FF8000] hover:bg-[#E67300] text-white text-[11.5px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors">
                  {uploadProgress !== null ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {uploadProgress !== null
                      ? `${uploadProgress}%`
                      : lang === 'ar'
                        ? 'رفع فيديو من الجهاز'
                        : 'Video hochladen'}
                  </span>
                  <input
                    type="file"
                    accept="video/mp4,video/webm,video/quicktime,video/*"
                    onChange={(e) => void handleVideoFileSelect(e)}
                    className="sr-only"
                    disabled={uploadProgress !== null}
                  />
                </label>
              </div>

              {uploadProgress !== null && (
                <div className="h-1.5 w-full rounded-full bg-[#0B0D0F] overflow-hidden">
                  <div
                    className="h-full bg-[#FF8000] transition-all duration-150"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              )}

              {uploadError && (
                <p className="text-[11.5px] font-semibold text-amber-300 leading-snug">
                  {uploadError}
                </p>
              )}

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setVideoUrl(KAIROS_ASSETS.introVideo)}
                  className={`px-2.5 py-1.5 rounded-[8px] text-[11px] font-bold border transition-colors ${
                    videoUrl === KAIROS_ASSETS.introVideo
                      ? 'bg-[#FF8000]/20 border-[#FF8000] text-[#FF8000]'
                      : 'bg-[#14171A] border-[#262B31] text-[#A3ACB3] hover:text-[#F4F5F6]'
                  }`}
                >
                  {lang === 'ar' ? 'فيديو الاستقبال الجديد' : 'Neues Empfangsvideo'}
                </button>
                <button
                  type="button"
                  onClick={() => setVideoUrl(KAIROS_ASSETS.promoVideo)}
                  className={`px-2.5 py-1.5 rounded-[8px] text-[11px] font-bold border transition-colors ${
                    videoUrl === KAIROS_ASSETS.promoVideo
                      ? 'bg-[#FF8000]/20 border-[#FF8000] text-[#FF8000]'
                      : 'bg-[#14171A] border-[#262B31] text-[#A3ACB3] hover:text-[#F4F5F6]'
                  }`}
                >
                  {lang === 'ar' ? 'فيديو المطبخ والأطباق' : 'Küchen-Promo-Video'}
                </button>
                <button
                  type="button"
                  onClick={() => setVideoUrl('')}
                  className={`px-2.5 py-1.5 rounded-[8px] text-[11px] font-bold border transition-colors ${
                    videoUrl === ''
                      ? 'bg-[#FF8000]/20 border-[#FF8000] text-[#FF8000]'
                      : 'bg-[#14171A] border-[#262B31] text-[#A3ACB3] hover:text-[#F4F5F6]'
                  }`}
                >
                  {lang === 'ar' ? 'بدون فيديو (نص فقط)' : 'Ohne Video'}
                </button>
              </div>

              <input
                type="text"
                value={videoUrl}
                onChange={(e) => setVideoUrl(e.target.value)}
                dir="ltr"
                placeholder="https://... (MP4) أو اختر من الأعلى"
                className="w-full h-9 px-3 rounded-[9px] bg-[#14171A] border border-[#262B31] text-[11.5px] text-[#F4F5F6] placeholder:text-[#A3ACB3]/60 focus:outline-none focus:border-[#FF8000]"
              />
            </div>

            {/* Publish Options */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="flex items-center gap-2.5 p-3 rounded-[12px] bg-[#1C2024] border border-[#262B31] cursor-pointer text-[12px] font-bold text-[#F4F5F6]">
                <input
                  type="checkbox"
                  checked={publishToSite}
                  onChange={(e) => setPublishToSite(e.target.checked)}
                  className="w-4 h-4 accent-[#FF8000]"
                />
                <span>{lang === 'ar' ? 'نشر على الموقع فوراً' : 'Sofort auf Website zeigen'}</span>
              </label>

              <label className="flex items-center gap-2.5 p-3 rounded-[12px] bg-[#1C2024] border border-[#262B31] cursor-pointer text-[12px] font-bold text-[#F4F5F6]">
                <input
                  type="checkbox"
                  checked={showOnStartup}
                  onChange={(e) => setShowOnStartup(e.target.checked)}
                  className="w-4 h-4 accent-[#FF8000]"
                />
                <span>{lang === 'ar' ? 'يظهر عند فتح التطبيق' : 'Beim App-Start zeigen'}</span>
              </label>
            </div>

            {publishFeedback && (
              <div
                className={`p-3 rounded-[12px] text-[12px] font-bold border ${
                  publishFeedback.isError
                    ? 'bg-red-500/15 border-red-500/35 text-red-400'
                    : 'bg-[#22C55E]/15 border-[#22C55E]/35 text-[#4ADE80]'
                }`}
              >
                {publishFeedback.text}
              </div>
            )}

            <button
              type="submit"
              disabled={publishing || uploadProgress !== null}
              className="w-full h-12 px-5 rounded-[12px] bg-[#FF8000] hover:bg-[#E67300] disabled:opacity-60 text-white font-display font-extrabold text-[14px] inline-flex items-center justify-center gap-2 shadow-[0_8px_20px_rgba(255,128,0,0.3)] transition-colors"
            >
              {publishing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              <span>
                {publishing
                  ? lang === 'ar'
                    ? 'جاري النشر وتجهيز الإرسال...'
                    : 'Wird veröffentlicht...'
                  : lang === 'ar'
                    ? 'إرسال ونشر على الموقع والزبائن'
                    : 'Senden & auf Website veröffentlichen'}
              </span>
            </button>
          </div>

          {/* Right: Live Preview */}
          <div className="lg:col-span-5 flex flex-col justify-between bg-[#0B0D0F] border border-[#262B31] rounded-[14px] p-4 space-y-3">
            <p className="text-[11px] font-bold text-[#A3ACB3]">
              {lang === 'ar' ? 'معاينة العرض المباشر:' : 'Live-Vorschau:'}
            </p>
            {videoUrl && isSafePromoVideoUrl(videoUrl) ? (
              <div className="aspect-[9/16] max-h-[340px] mx-auto w-full max-w-[200px] rounded-[12px] overflow-hidden bg-black border border-[#262B31]">
                <video
                  key={videoUrl}
                  src={videoUrl}
                  controls
                  muted
                  playsInline
                  preload="metadata"
                  className="w-full h-full object-cover"
                />
              </div>
            ) : (
              <div className="flex-1 min-h-[180px] rounded-[12px] bg-[#14171A] border border-dashed border-[#262B31] flex flex-col items-center justify-center p-4 text-center text-[#A3ACB3]">
                <Sparkles className="w-7 h-7 text-[#FF8000] mb-2" />
                <p className="text-[12px] font-semibold">
                  {lang === 'ar' ? 'إعلان نصي بدون فيديو' : 'Text-Ankündigung ohne Video'}
                </p>
              </div>
            )}
            <div className="border-t border-[#262B31] pt-3 space-y-1">
              <p className="font-display text-[14px] font-extrabold text-[#F4F5F6] truncate">
                {titleAr.trim() || (lang === 'ar' ? 'عنوان الإعلان أو العرض' : 'Titel der Aktion')}
              </p>
              <p className="text-[12px] text-[#A3ACB3] line-clamp-2">
                {messageAr.trim() ||
                  (lang === 'ar'
                    ? 'نص الإعلان سيظهر هنا للزوار وفي رسائل الزبائن.'
                    : 'Beschreibung erscheint hier.')}
              </p>
            </div>
          </div>
        </div>
      </form>

      {/* 2. Broadcast Dispatch Panel & Customer Emails/Phones Directory */}
      <section className="bg-[#14171A] border border-[#262B31] rounded-[16px] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#262B31]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-[10px] bg-[#22C55E]/15 text-[#4ADE80] flex items-center justify-center shrink-0">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display text-[16px] font-extrabold text-[#F4F5F6]">
                {lang === 'ar'
                  ? 'قائمة الإيميلات والأرقام المسجلة وإرسال الإعلان'
                  : 'Gespeicherte Kundenkontakte & Versand'}
              </h2>
              <p className="text-[11.5px] text-[#A3ACB3]">
                {lang === 'ar'
                  ? 'يتم حفظ رقم الهاتف والبريد تلقائياً عند كل طلب جديد من المطعم.'
                  : 'Telefonnummern & E-Mails werden bei jeder Bestellung automatisch gespeichert.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowManualForm((v) => !v)}
              className="h-9 px-3 rounded-[10px] bg-[#1C2024] hover:bg-[#23282D] border border-[#262B31] text-[12px] font-bold text-[#F4F5F6] inline-flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5 text-[#FF8000]" />
              <span>{lang === 'ar' ? 'إضافة جهة اتصال' : 'Kontakt hinzufügen'}</span>
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={unifiedContacts.length === 0}
              className="h-9 px-3 rounded-[10px] bg-[#1C2024] hover:bg-[#23282D] disabled:opacity-50 border border-[#262B31] text-[12px] font-bold text-[#F4F5F6] inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5 text-[#60A5FA]" />
              <span>CSV</span>
            </button>
          </div>
        </div>

        {/* Optional Manual Contact Add Form */}
        {showManualForm && (
          <form
            onSubmit={handleAddManualContact}
            className="p-3.5 rounded-[12px] bg-[#1C2024] border border-[#262B31] space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="text"
                value={manualName}
                onChange={(e) => setManualName(e.target.value)}
                placeholder={lang === 'ar' ? 'الاسم' : 'Name'}
                className="h-10 px-3 rounded-[10px] bg-[#14171A] border border-[#262B31] text-[12.5px] text-[#F4F5F6] placeholder:text-[#A3ACB3]/60 focus:outline-none focus:border-[#FF8000]"
              />
              <input
                type="tel"
                value={manualPhone}
                onChange={(e) => setManualPhone(e.target.value)}
                placeholder={lang === 'ar' ? 'رقم الهاتف (0176...)' : 'Telefonnummer'}
                dir="ltr"
                className="h-10 px-3 rounded-[10px] bg-[#14171A] border border-[#262B31] text-[12.5px] text-[#F4F5F6] placeholder:text-[#A3ACB3]/60 focus:outline-none focus:border-[#FF8000]"
              />
              <input
                type="email"
                value={manualEmail}
                onChange={(e) => setManualEmail(e.target.value)}
                placeholder="email@example.com"
                dir="ltr"
                className="h-10 px-3 rounded-[10px] bg-[#14171A] border border-[#262B31] text-[12.5px] text-[#F4F5F6] placeholder:text-[#A3ACB3]/60 focus:outline-none focus:border-[#FF8000]"
              />
            </div>
            {manualError && <p className="text-[11.5px] font-bold text-red-400">{manualError}</p>}
            <button
              type="submit"
              disabled={savingManual}
              className="h-9 px-4 rounded-[10px] bg-[#FF8000] hover:bg-[#E67300] text-white text-[12px] font-bold"
            >
              {savingManual
                ? lang === 'ar'
                  ? 'جاري الحفظ...'
                  : 'Speichern...'
                : lang === 'ar'
                  ? 'حفظ جهة الاتصال'
                  : 'Speichern'}
            </button>
          </form>
        )}

        {/* Quick Group Broadcast Actions */}
        <div className="p-3.5 rounded-[12px] bg-[#1C2024] border border-[#FF8000]/35 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12px] font-bold text-[#F4F5F6]">
              {lang === 'ar'
                ? `جاهز للإرسال: "${activeMessageTitle}"`
                : `Versandbereit: "${activeMessageTitle}"`}
            </p>
            <span className="text-[11px] font-semibold text-[#A3ACB3] tabular-nums">
              {allEmails.length} {lang === 'ar' ? 'إيميل' : 'E-Mails'} · {allPhones.length}{' '}
              {lang === 'ar' ? 'رقم' : 'Nummern'}
            </span>
          </div>

          <div className="flex flex-wrap gap-2">
            <a
              href={mailtoBccHref}
              onClick={(e) => {
                if (allEmails.length === 0) e.preventDefault();
              }}
              className={`h-10 px-3.5 rounded-[10px] text-[12px] font-bold inline-flex items-center gap-1.5 transition-colors ${
                allEmails.length > 0
                  ? 'bg-[#2563EB] hover:bg-[#1D4ED8] text-white'
                  : 'bg-[#14171A] text-[#A3ACB3]/50 border border-[#262B31] pointer-events-none'
              }`}
            >
              <Mail className="w-4 h-4" />
              <span>
                {lang === 'ar'
                  ? `إرسال بالإيميل للجميع (${allEmails.length})`
                  : `E-Mail an alle (BCC · ${allEmails.length})`}
              </span>
            </a>

            <button
              type="button"
              disabled={allEmails.length === 0}
              onClick={() => void handleCopyList('emails')}
              className="h-10 px-3 rounded-[10px] bg-[#14171A] hover:bg-[#23282D] disabled:opacity-50 border border-[#262B31] text-[#F4F5F6] text-[12px] font-bold inline-flex items-center gap-1.5"
            >
              {copiedType === 'emails' ? (
                <Check className="w-3.5 h-3.5 text-[#4ADE80]" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-[#60A5FA]" />
              )}
              <span>
                {copiedType === 'emails'
                  ? lang === 'ar'
                    ? 'تم نسخ الإيميلات'
                    : 'Kopiert'
                  : lang === 'ar'
                    ? 'نسخ الإيميلات'
                    : 'E-Mails kopieren'}
              </span>
            </button>

            <a
              href={bulkSmsHref}
              onClick={(e) => {
                if (allPhones.length === 0) e.preventDefault();
              }}
              className={`h-10 px-3.5 rounded-[10px] text-[12px] font-bold inline-flex items-center gap-1.5 transition-colors ${
                allPhones.length > 0
                  ? 'bg-[#FF8000] hover:bg-[#E67300] text-white'
                  : 'bg-[#14171A] text-[#A3ACB3]/50 border border-[#262B31] pointer-events-none'
              }`}
            >
              <MessageSquare className="w-4 h-4" />
              <span>
                {lang === 'ar'
                  ? `إرسال SMS جماعي (${allPhones.length})`
                  : `SMS an alle (${allPhones.length})`}
              </span>
            </a>

            <button
              type="button"
              disabled={allPhones.length === 0}
              onClick={() => void handleCopyList('phones')}
              className="h-10 px-3 rounded-[10px] bg-[#14171A] hover:bg-[#23282D] disabled:opacity-50 border border-[#262B31] text-[#F4F5F6] text-[12px] font-bold inline-flex items-center gap-1.5"
            >
              {copiedType === 'phones' ? (
                <Check className="w-3.5 h-3.5 text-[#4ADE80]" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-[#FF8000]" />
              )}
              <span>
                {copiedType === 'phones'
                  ? lang === 'ar'
                    ? 'تم نسخ الأرقام'
                    : 'Kopiert'
                  : lang === 'ar'
                    ? 'نسخ الأرقام'
                    : 'Nummern kopieren'}
              </span>
            </button>
          </div>
        </div>

        {/* Search & Filter */}
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#A3ACB3] absolute top-3 left-3 pointer-events-none" />
            <input
              type="text"
              value={contactSearch}
              onChange={(e) => setContactSearch(e.target.value)}
              placeholder={
                lang === 'ar' ? 'ابحث بالاسم، الرقم أو الإيميل...' : 'Suche nach Name, Telefon, E-Mail...'
              }
              className="w-full h-10 pl-9 pr-3 rounded-[10px] bg-[#1C2024] border border-[#262B31] text-[12.5px] text-[#F4F5F6] placeholder:text-[#A3ACB3]/60 focus:outline-none focus:border-[#FF8000]"
            />
          </div>

          <div className="flex items-center gap-1.5">
            {(
              [
                { id: 'all', ar: 'الكل', de: 'Alle' },
                { id: 'email', ar: 'إيميلات', de: 'Mit E-Mail' },
                { id: 'phone', ar: 'أرقام', de: 'Mit Telefon' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setContactFilter(f.id)}
                className={`h-10 px-3 rounded-[10px] text-[12px] font-bold transition-colors ${
                  contactFilter === f.id
                    ? 'bg-[#FF8000] text-white'
                    : 'bg-[#1C2024] border border-[#262B31] text-[#A3ACB3] hover:text-[#F4F5F6]'
                }`}
              >
                {lang === 'ar' ? f.ar : f.de}
              </button>
            ))}
          </div>
        </div>

        {/* Customer Contact List */}
        {filteredContacts.length === 0 ? (
          <div className="p-8 text-center text-[13px] text-[#A3ACB3] bg-[#1C2024]/50 rounded-[12px] border border-[#262B31]">
            {lang === 'ar'
              ? 'لا توجد أرقام أو إيميلات مسجلة مطابقة حالياً.'
              : 'Keine gespeicherten Kontakte gefunden.'}
          </div>
        ) : (
          <div className="divide-y divide-[#262B31] border border-[#262B31] rounded-[12px] overflow-hidden">
            {filteredContacts.map((c) => {
              const isMarkedSent = Boolean(sentMarkers[c.key]);
              return (
                <div
                  key={c.key}
                  className="p-3 sm:p-3.5 bg-[#1C2024]/65 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-display text-[14px] font-bold text-[#F4F5F6] truncate">
                        {c.name}
                      </span>
                      {c.orderCount > 0 && (
                        <span className="text-[11px] font-semibold text-[#FF8000] tabular-nums">
                          · {c.orderCount} {lang === 'ar' ? 'طلب' : 'Bestellung(en)'}
                        </span>
                      )}
                      {isMarkedSent && (
                        <span className="text-[11px] font-bold text-[#4ADE80]">
                          · {lang === 'ar' ? 'تم الفتح للإرسال ✓' : 'Gesendet ✓'}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[#A3ACB3]">
                      {c.phone && (
                        <span className="inline-flex items-center gap-1 tabular-nums" dir="ltr">
                          <Phone className="w-3.5 h-3.5 text-[#FF8000]" />
                          {c.phone}
                        </span>
                      )}
                      {c.email && (
                        <span className="inline-flex items-center gap-1 break-all" dir="ltr">
                          <Mail className="w-3.5 h-3.5 text-[#60A5FA]" />
                          {c.email}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {c.phone && (
                      <>
                        <a
                          href={formatWhatsAppPromoUrl(c.phone, fullBroadcastText)}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => markSent(c.key)}
                          className="h-9 px-3 rounded-[9px] bg-[#22C55E]/15 hover:bg-[#22C55E]/25 border border-[#22C55E]/35 text-[#4ADE80] text-[11.5px] font-bold inline-flex items-center gap-1 transition-colors"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          <span>{lang === 'ar' ? 'واتساب' : 'WhatsApp'}</span>
                        </a>
                        <a
                          href={formatSmsHref(c.phone, fullBroadcastText)}
                          onClick={() => markSent(c.key)}
                          className="h-9 px-3 rounded-[9px] bg-[#14171A] hover:bg-[#23282D] border border-[#262B31] text-[#F4F5F6] text-[11.5px] font-bold inline-flex items-center gap-1 transition-colors"
                        >
                          <MessageSquare className="w-3.5 h-3.5 text-[#FF8000]" />
                          <span>SMS</span>
                        </a>
                      </>
                    )}

                    {c.email && (
                      <a
                        href={`mailto:${encodeURIComponent(c.email)}?subject=${encodeURIComponent(
                          `${activeMessageTitle} — Kairos Grill`
                        )}&body=${encodeURIComponent(
                          `${activeMessageTitle}\n\n${activeMessageBody}\n\n${siteOrigin}`
                        )}`}
                        onClick={() => markSent(c.key)}
                        className="h-9 px-3 rounded-[9px] bg-[#2563EB]/20 hover:bg-[#2563EB]/30 border border-[#2563EB]/40 text-[#60A5FA] text-[11.5px] font-bold inline-flex items-center gap-1 transition-colors"
                      >
                        <Mail className="w-3.5 h-3.5" />
                        <span>{lang === 'ar' ? 'إيميل' : 'E-Mail'}</span>
                      </a>
                    )}

                    {c.contactDocIds.length > 0 && (
                      <button
                        type="button"
                        aria-label="Delete contact"
                        onClick={() => {
                          void Promise.all(
                            c.contactDocIds.map((docId) => deleteCustomerContact(docId))
                          );
                        }}
                        className="h-9 w-9 rounded-[9px] bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-400 inline-flex items-center justify-center transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 3. Published Campaigns History */}
      <section className="space-y-3">
        <h3 className="font-display text-[15px] font-extrabold text-[#F4F5F6]">
          {lang === 'ar'
            ? `الإعلانات والعروض المنشورة (${campaigns.length})`
            : `Veröffentlichte Ankündigungen & Angebote (${campaigns.length})`}
        </h3>

        {campaigns.length === 0 ? (
          <div className="bg-[#14171A] border border-[#262B31] rounded-[14px] p-6 text-center text-[13px] text-[#A3ACB3]">
            {lang === 'ar'
              ? 'لم يتم نشر أي إعلان أو عرض مخصص بعد. استخدم النموذج أعلاه للنشر.'
              : 'Noch keine eigenen Aktionen veröffentlicht.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {campaigns.map((camp) => (
              <div
                key={camp.id}
                className={`bg-[#14171A] rounded-[14px] border p-4 space-y-3 ${
                  camp.active ? 'border-[#FF8000]/50' : 'border-[#262B31]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-extrabold text-[#FF8000]">
                      {camp.campaignType === 'offer'
                        ? lang === 'ar'
                          ? 'عرض'
                          : 'Angebot'
                        : lang === 'ar'
                          ? 'إعلان'
                          : 'Ankündigung'}
                      {' · '}
                      <span className={camp.active ? 'text-[#4ADE80]' : 'text-[#A3ACB3]'}>
                        {camp.active
                          ? lang === 'ar'
                            ? 'منشور على الموقع'
                            : 'Aktiv'
                          : lang === 'ar'
                            ? 'متوقف'
                            : 'Pausiert'}
                      </span>
                      {camp.showOnStartup && (
                        <span className="text-[#60A5FA]">
                          {' · '}
                          {lang === 'ar' ? 'إعلان استقبال' : 'Start-Video'}
                        </span>
                      )}
                    </p>
                    <h4 className="font-display text-[15px] font-bold text-[#F4F5F6] mt-0.5 truncate">
                      {lang === 'ar' ? camp.titleAr : camp.titleDe || camp.titleAr}
                    </h4>
                  </div>
                </div>

                {camp.messageAr && (
                  <p className="text-[12.5px] text-[#A3ACB3] line-clamp-2">{camp.messageAr}</p>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#262B31]">
                  <button
                    type="button"
                    onClick={() =>
                      setBroadcastCampaign({
                        id: camp.id,
                        campaignType: camp.campaignType,
                        titleAr: camp.titleAr,
                        messageAr: camp.messageAr,
                        videoUrl: camp.videoUrl,
                      })
                    }
                    className="h-9 px-3 rounded-[9px] bg-[#FF8000]/15 hover:bg-[#FF8000]/25 border border-[#FF8000]/40 text-[#FF8000] text-[11.5px] font-bold inline-flex items-center gap-1"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{lang === 'ar' ? 'تجهيز للإرسال' : 'Zum Versand laden'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      void updatePromoCampaignStatus(camp, { active: !camp.active })
                    }
                    className="h-9 px-3 rounded-[9px] bg-[#1C2024] hover:bg-[#23282D] border border-[#262B31] text-[#F4F5F6] text-[11.5px] font-bold inline-flex items-center gap-1"
                  >
                    {camp.active ? (
                      <>
                        <PauseCircle className="w-3.5 h-3.5 text-[#FF8000]" />
                        <span>{lang === 'ar' ? 'إيقاف' : 'Pausieren'}</span>
                      </>
                    ) : (
                      <>
                        <PlayCircle className="w-3.5 h-3.5 text-[#4ADE80]" />
                        <span>{lang === 'ar' ? 'تفعيل' : 'Aktivieren'}</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => void deletePromoCampaign(camp.id)}
                    className="h-9 px-3 rounded-[9px] bg-red-500/15 hover:bg-red-500/25 border border-red-500/35 text-red-400 text-[11.5px] font-bold inline-flex items-center gap-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{lang === 'ar' ? 'حذف' : 'Löschen'}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
