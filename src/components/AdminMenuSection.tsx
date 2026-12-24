import { ChangeEvent, FormEvent, useMemo, useRef, useState } from 'react';
import {
  Check,
  Edit3,
  EyeOff,
  ImagePlus,
  Loader2,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import {
  DEFAULT_GROSS_MENU,
  KairosDish,
  MENU_CATEGORIES,
  MenuCategoryId,
  formatEuro,
} from '@/src/data/kairosData';
import {
  MenuDishCategory,
  MenuItemOverrideRecord,
  applyMenuOverrides,
  deleteOrHideMenuItem,
  restoreBuiltInMenuItem,
  saveMenuItemOverride,
  uploadMenuItemImageFile,
} from '@/src/services/kairosFirebase';

interface AdminMenuSectionProps {
  lang: 'ar' | 'de';
  overrides: MenuItemOverrideRecord[];
  actorUid: string;
  actorEmail: string;
}

interface EditorDraft {
  mode: 'create' | 'edit';
  dishId?: string;
  isCustom: boolean;
  category: MenuDishCategory;
  itemNumber: string;
  nameAr: string;
  nameDe: string;
  descAr: string;
  descDe: string;
  priceText: string;
  taxRate: 0.07 | 0.19;
  unitAr: string;
  unitDe: string;
  image: string;
  previewFallback?: string;
  hasVariants?: boolean;
}

const EDITABLE_CATEGORIES = MENU_CATEGORIES.filter(
  (c): c is { id: MenuDishCategory; labelDe: string; labelAr: string } => c.id !== 'all'
);

function parsePriceInput(raw: string): number {
  const normalized = raw.trim().replace(',', '.');
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < 0) return NaN;
  return Math.round(parsed * 100) / 100;
}

export function AdminMenuSection({
  lang,
  overrides,
  actorUid,
  actorEmail,
}: AdminMenuSectionProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<MenuCategoryId>('all');
  const [showDeleted, setShowDeleted] = useState(false);

  const [draft, setDraft] = useState<EditorDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [imageUploadPct, setImageUploadPct] = useState(0);
  const [imageError, setImageError] = useState<string | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; isError: boolean } | null>(null);

  const overrideMap = useMemo(() => {
    const map = new Map<string, MenuItemOverrideRecord>();
    for (const ov of overrides) {
      map.set(ov.dishId || ov.id, ov);
    }
    return map;
  }, [overrides]);

  const builtInIds = useMemo(
    () => new Set(DEFAULT_GROSS_MENU.map((d) => d.id)),
    []
  );

  const liveMenu = useMemo(
    () => applyMenuOverrides(DEFAULT_GROSS_MENU, overrides),
    [overrides]
  );

  const deletedBuiltIns = useMemo(
    () =>
      overrides
        .filter((ov) => ov.deleted && !ov.isCustom && builtInIds.has(ov.dishId || ov.id))
        .sort((a, b) => a.nameAr.localeCompare(b.nameAr)),
    [overrides, builtInIds]
  );

  const stats = useMemo(() => {
    const customCount = overrides.filter((ov) => ov.isCustom && !ov.deleted).length;
    const editedCount = overrides.filter(
      (ov) => !ov.isCustom && !ov.deleted && builtInIds.has(ov.dishId || ov.id)
    ).length;
    return {
      total: liveMenu.length,
      custom: customCount,
      edited: editedCount,
      deleted: deletedBuiltIns.length,
    };
  }, [liveMenu.length, overrides, builtInIds, deletedBuiltIns.length]);

  const filteredDishes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return liveMenu.filter((dish) => {
      if (selectedCategory !== 'all' && dish.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        dish.nameAr.toLowerCase().includes(q) ||
        dish.nameDe.toLowerCase().includes(q) ||
        (dish.itemNumber || '').toLowerCase().includes(q) ||
        dish.id.toLowerCase().includes(q)
      );
    });
  }, [liveMenu, selectedCategory, searchQuery]);

  const categoryLabel = (catId: MenuDishCategory) => {
    const found = EDITABLE_CATEGORIES.find((c) => c.id === catId);
    if (!found) return catId;
    return lang === 'ar' ? found.labelAr : found.labelDe;
  };

  const openCreateModal = () => {
    setFeedback(null);
    setImageError(null);
    setImageUploadPct(0);
    const defaultCat: MenuDishCategory =
      selectedCategory === 'all' ? 'grill' : selectedCategory;
    setDraft({
      mode: 'create',
      isCustom: true,
      category: defaultCat,
      itemNumber: '',
      nameAr: '',
      nameDe: '',
      descAr: '',
      descDe: '',
      priceText: '',
      taxRate: defaultCat === 'drinks' ? 0.19 : 0.07,
      unitAr: 'وجبة',
      unitDe: 'Portion',
      image: '',
      previewFallback: '',
    });
  };

  const openEditModal = (dish: KairosDish) => {
    setFeedback(null);
    setImageError(null);
    setImageUploadPct(0);
    const ov = overrideMap.get(dish.id);
    setDraft({
      mode: 'edit',
      dishId: dish.id,
      isCustom: Boolean(ov?.isCustom),
      category: dish.category,
      itemNumber: dish.itemNumber || '',
      nameAr: dish.nameAr,
      nameDe: dish.nameDe,
      descAr: dish.descAr || '',
      descDe: dish.descDe || '',
      priceText: dish.price.toFixed(2).replace('.', ','),
      taxRate: dish.taxRate === 0.19 ? 0.19 : 0.07,
      unitAr: dish.unitAr || '',
      unitDe: dish.unitDe || '',
      image: ov?.image || (dish.image.startsWith('/assets/') || dish.image.startsWith('http') ? dish.image : ''),
      previewFallback: dish.image || '',
      hasVariants: Boolean(dish.variants && dish.variants.length > 0),
    });
  };

  const handleImageFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !draft) return;

    setImageError(null);
    if (!file.type.startsWith('image/')) {
      setImageError(
        lang === 'ar'
          ? 'يرجى اختيار ملف صورة صالح (JPG / PNG / WebP).'
          : 'Bitte eine gültige Bilddatei auswählen (JPG / PNG / WebP).'
      );
      return;
    }

    setUploadingImage(true);
    setImageUploadPct(5);
    try {
      const downloadUrl = await uploadMenuItemImageFile(file, (pct) => {
        setImageUploadPct(Math.max(5, pct));
      });
      setDraft((prev) => (prev ? { ...prev, image: downloadUrl } : prev));
      setImageUploadPct(100);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'IMAGE_TOO_LARGE') {
        setImageError(
          lang === 'ar'
            ? 'حجم الصورة كبير جداً (الحد الأقصى 15 ميجابايت).'
            : 'Bild ist zu groß (max. 15 MB).'
        );
      } else if (msg.includes('unauthorized') || msg.includes('permission')) {
        setImageError(
          lang === 'ar'
            ? 'تعذّر الرفع: تأكد من تفعيل صلاحيات Firebase Storage لمجلد menu_images.'
            : 'Upload blockiert: Bitte Firebase Storage Regeln für menu_images prüfen.'
        );
      } else {
        setImageError(
          lang === 'ar'
            ? 'تعذّر رفع الصورة حالياً. تحقق من الاتصال أو الصلاحيات وحاول مجدداً.'
            : 'Bild-Upload fehlgeschlagen. Bitte Verbindung prüfen und erneut versuchen.'
        );
      }
      setImageUploadPct(0);
    } finally {
      setUploadingImage(false);
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!draft || saving) return;

    const cleanNameAr = draft.nameAr.trim();
    const cleanNameDe = draft.nameDe.trim();
    if (!cleanNameAr && !cleanNameDe) {
      setFeedback({
        text:
          lang === 'ar'
            ? 'يرجى إدخال اسم الصنف بالعربي أو الألماني على الأقل.'
            : 'Bitte mindestens den deutschen oder arabischen Namen eingeben.',
        isError: true,
      });
      return;
    }

    const parsedPrice = parsePriceInput(draft.priceText);
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0 || parsedPrice > 5000) {
      setFeedback({
        text:
          lang === 'ar'
            ? 'يرجى إدخال سعر نهائي صحيح باليورو (بين 0 و 5000).'
            : 'Bitte einen gültigen Bruttopreis zwischen 0 und 5000 € eingeben.',
        isError: true,
      });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      await saveMenuItemOverride(
        {
          dishId: draft.dishId,
          isCustom: draft.isCustom,
          category: draft.category,
          itemNumber: draft.itemNumber,
          nameAr: cleanNameAr || cleanNameDe,
          nameDe: cleanNameDe || cleanNameAr,
          descAr: draft.descAr,
          descDe: draft.descDe,
          price: parsedPrice,
          taxRate: draft.taxRate,
          unitAr: draft.unitAr,
          unitDe: draft.unitDe,
          image: draft.image,
        },
        actorUid,
        actorEmail
      );
      setDraft(null);
      setFeedback({
        text:
          draft.mode === 'create'
            ? lang === 'ar'
              ? 'تمت إضافة الصنف الجديد وظهوره مباشرة للزبائن.'
              : 'Neuer Artikel wurde gespeichert und ist sofort live.'
            : lang === 'ar'
              ? 'تم حفظ التعديلات وتحديث المنيو مباشرة للزبائن.'
              : 'Änderungen gespeichert — Speisekarte sofort aktualisiert.',
        isError: false,
      });
    } catch {
      setFeedback({
        text:
          lang === 'ar'
            ? 'تعذّر حفظ الصنف. تأكد من الصلاحية أو الاتصال بالإنترنت.'
            : 'Artikel konnte nicht gespeichert werden. Bitte Verbindung/Rechte prüfen.',
        isError: true,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (dish: KairosDish) => {
    if (busyId) return;
    const isCustom = Boolean(overrideMap.get(dish.id)?.isCustom);
    setBusyId(dish.id);
    setFeedback(null);
    try {
      await deleteOrHideMenuItem(dish, isCustom, actorUid, actorEmail);
      setConfirmDeleteId(null);
      setFeedback({
        text: isCustom
          ? lang === 'ar'
            ? 'تم حذف الصنف نهائياً من المنيو.'
            : 'Eigener Artikel wurde endgültig gelöscht.'
          : lang === 'ar'
            ? 'تم إخفاء الصنف من المنيو (يمكنك استرجاعه في أي وقت).'
            : 'Artikel wurde ausgeblendet (jederzeit wiederherstellbar).',
        isError: false,
      });
    } catch {
      setFeedback({
        text:
          lang === 'ar'
            ? 'تعذّر حذف الصنف. حاول مجدداً.'
            : 'Löschen fehlgeschlagen. Bitte erneut versuchen.',
        isError: true,
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleRestore = async (dishId: string) => {
    if (busyId) return;
    setBusyId(dishId);
    setFeedback(null);
    try {
      await restoreBuiltInMenuItem(dishId);
      setFeedback({
        text:
          lang === 'ar'
            ? 'تم استرجاع الصنف الأصلي إلى المنيو بنجاح.'
            : 'Originalartikel wurde wiederhergestellt.',
        isError: false,
      });
    } catch {
      setFeedback({
        text:
          lang === 'ar'
            ? 'تعذّر استرجاع الصنف.'
            : 'Wiederherstellung fehlgeschlagen.',
        isError: true,
      });
    } finally {
      setBusyId(null);
    }
  };

  const draftPreview = useMemo(() => {
    if (!draft) return null;
    const gross = parsePriceInput(draft.priceText);
    if (!Number.isFinite(gross) || gross <= 0) return null;
    const divisor = draft.taxRate === 0.19 ? 1.19 : 1.07;
    const net = +(gross / divisor).toFixed(2);
    const vat = +(gross - net).toFixed(2);
    return { gross, net, vat };
  }, [draft]);

  return (
    <div className="space-y-4">
      {/* Header & Add button */}
      <div className="rounded-xl border border-[#2A333C] bg-[#1A2026] p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#FF8000]/15 text-[#FF8000]">
              <UtensilsCrossed className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#F4F5F6]">
                {lang === 'ar' ? 'إدارة المنيو والأسعار (شامل الضريبة)' : 'Speisekarte & Bruttopreise'}
              </h2>
              <p className="text-xs text-[#A3ACB3]">
                {lang === 'ar'
                  ? 'كل سعر يُعرض هنا هو السعر النهائي شامل الضريبة (7% طعام / 19% مشروبات) ويُحدَّث فوراً عند الزبائن.'
                  : 'Alle Preise sind Endpreise inkl. 7% (Speisen) bzw. 19% MwSt. (Getränke) — sofort live.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-2 rounded-xl bg-[#FF8000] px-4 py-2.5 text-sm font-bold text-[#0F1317] transition hover:bg-[#ff9426] active:scale-[0.98]"
          >
            <Plus className="h-4 w-4" />
            {lang === 'ar' ? 'إضافة صنف جديد' : 'Neuer Artikel'}
          </button>
        </div>

        {/* Summary counters */}
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-lg border border-[#2A333C] bg-[#13181D] px-3 py-2">
            <div className="text-[11px] text-[#A3ACB3]">
              {lang === 'ar' ? 'الأصناف الظاهرة' : 'Aktive Artikel'}
            </div>
            <div className="text-lg font-extrabold text-[#F4F5F6] tabular-nums">{stats.total}</div>
          </div>
          <div className="rounded-lg border border-[#2A333C] bg-[#13181D] px-3 py-2">
            <div className="text-[11px] text-[#A3ACB3]">
              {lang === 'ar' ? 'معدّلة' : 'Bearbeitet'}
            </div>
            <div className="text-lg font-extrabold text-[#FF8000] tabular-nums">{stats.edited}</div>
          </div>
          <div className="rounded-lg border border-[#2A333C] bg-[#13181D] px-3 py-2">
            <div className="text-[11px] text-[#A3ACB3]">
              {lang === 'ar' ? 'مضافة يدوياً' : 'Eigene'}
            </div>
            <div className="text-lg font-extrabold text-[#22C55E] tabular-nums">{stats.custom}</div>
          </div>
          <button
            type="button"
            onClick={() => setShowDeleted((v) => !v)}
            className={`rounded-lg border px-3 py-2 text-start transition ${
              showDeleted
                ? 'border-[#FF8000] bg-[#FF8000]/10'
                : 'border-[#2A333C] bg-[#13181D] hover:border-[#3A4652]'
            }`}
          >
            <div className="text-[11px] text-[#A3ACB3]">
              {lang === 'ar' ? 'مخفية (استرجاع)' : 'Ausgeblendet'}
            </div>
            <div className="text-lg font-extrabold text-[#E5E7EB] tabular-nums">{stats.deleted}</div>
          </button>
        </div>

        {/* Feedback */}
        {feedback && (
          <div
            className={`mt-3 flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs font-medium ${
              feedback.isError
                ? 'border-red-500/40 bg-red-500/10 text-red-300'
                : 'border-[#22C55E]/40 bg-[#22C55E]/10 text-[#86EFAC]'
            }`}
          >
            <span className="flex items-center gap-1.5">
              {!feedback.isError && <Check className="h-3.5 w-3.5 shrink-0" />}
              {feedback.text}
            </span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="rounded p-0.5 hover:bg-white/10"
              aria-label="Close"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Deleted Built-in items restore drawer */}
      {showDeleted && deletedBuiltIns.length > 0 && (
        <div className="rounded-xl border border-[#FF8000]/30 bg-[#1A2026] p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-bold text-[#F4F5F6]">
              <EyeOff className="h-4 w-4 text-[#FF8000]" />
              {lang === 'ar'
                ? 'الأصناف الأصلية المخفية (اضغط استرجاع لإعادتها)'
                : 'Ausgeblendete Originalartikel'}
            </h3>
            <button
              type="button"
              onClick={() => setShowDeleted(false)}
              className="rounded-lg p-1 text-[#A3ACB3] hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {deletedBuiltIns.map((ov) => (
              <div
                key={ov.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-[#2A333C] bg-[#13181D] px-3 py-2.5"
              >
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold text-[#F4F5F6]">{ov.nameAr}</div>
                  <div className="truncate text-xs text-[#A3ACB3]">{ov.nameDe}</div>
                </div>
                <button
                  type="button"
                  disabled={busyId === ov.id}
                  onClick={() => void handleRestore(ov.dishId || ov.id)}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#22C55E]/20 px-3 py-1.5 text-xs font-bold text-[#86EFAC] transition hover:bg-[#22C55E]/30 disabled:opacity-50"
                >
                  {busyId === ov.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="h-3.5 w-3.5" />
                  )}
                  {lang === 'ar' ? 'استرجاع' : 'Wiederherst.'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Search & category filters */}
      <div className="rounded-xl border border-[#2A333C] bg-[#1A2026] p-3">
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 start-3 h-4 w-4 -translate-y-1/2 text-[#A3ACB3]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                lang === 'ar'
                  ? 'ابحث بالاسم العربي أو الألماني أو رقم الصنف...'
                  : 'Suche nach Name (DE/AR) oder Nummer...'
              }
              className="w-full rounded-lg border border-[#2A333C] bg-[#13181D] py-2.5 pe-3 ps-9 text-sm text-[#F4F5F6] placeholder-[#6B7280] focus:border-[#FF8000] focus:outline-none"
            />
          </div>
          <select
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value as MenuCategoryId)}
            className="rounded-lg border border-[#2A333C] bg-[#13181D] px-3 py-2.5 text-sm font-medium text-[#F4F5F6] focus:border-[#FF8000] focus:outline-none"
          >
            {MENU_CATEGORIES.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {lang === 'ar' ? cat.labelAr : cat.labelDe}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Dishes grid */}
      <div className="grid gap-2.5 md:grid-cols-2">
        {filteredDishes.map((dish) => {
          const ov = overrideMap.get(dish.id);
          const isCustom = Boolean(ov?.isCustom);
          const isEdited = Boolean(ov && !ov.isCustom && !ov.deleted);
          const divisor = dish.taxRate === 0.19 ? 1.19 : 1.07;
          const netPrice = +(dish.price / divisor).toFixed(2);
          const vatAmt = +(dish.price - netPrice).toFixed(2);
          const isConfirming = confirmDeleteId === dish.id;

          return (
            <div
              key={dish.id}
              className="flex flex-col justify-between gap-3 rounded-xl border border-[#2A333C] bg-[#1A2026] p-3.5 transition hover:border-[#3A4652]"
            >
              <div className="flex items-start gap-3">
                <img
                  src={dish.image || '/kairos-logo.png'}
                  alt={dish.nameDe}
                  className="h-14 w-14 shrink-0 rounded-lg border border-[#2A333C] bg-[#13181D] object-cover"
                  loading="lazy"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {dish.itemNumber && (
                      <span className="rounded bg-[#2A333C] px-1.5 py-0.5 text-[10px] font-bold text-[#F4F5F6]">
                        #{dish.itemNumber}
                      </span>
                    )}
                    <span className="rounded bg-[#13181D] px-1.5 py-0.5 text-[10px] font-medium text-[#A3ACB3]">
                      {categoryLabel(dish.category)}
                    </span>
                    {isCustom && (
                      <span className="rounded bg-[#22C55E]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#86EFAC]">
                        {lang === 'ar' ? 'صنف جديد' : 'Neu'}
                      </span>
                    )}
                    {isEdited && (
                      <span className="rounded bg-[#FF8000]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#FF8000]">
                        {lang === 'ar' ? 'معدّل' : 'Geändert'}
                      </span>
                    )}
                  </div>
                  <div className="mt-1 truncate text-sm font-bold text-[#F4F5F6]">{dish.nameAr}</div>
                  <div className="truncate text-xs text-[#A3ACB3]">{dish.nameDe}</div>
                </div>
                <div className="shrink-0 text-end">
                  <div className="text-base font-extrabold text-[#FF8000] tabular-nums">
                    {formatEuro(dish.price)}
                  </div>
                  <div className="text-[10px] font-medium text-[#86EFAC]">
                    {dish.taxRate === 0.19 ? 'inkl. 19%' : 'inkl. 7%'}
                  </div>
                  <div className="text-[9px] text-[#6B7280] tabular-nums">
                    {lang === 'ar' ? 'ضريبة:' : 'MwSt:'} {formatEuro(vatAmt)}
                  </div>
                </div>
              </div>

              {/* Actions */}
              <div className="flex items-center justify-between gap-2 border-t border-[#2A333C] pt-2.5">
                {!isConfirming ? (
                  <>
                    <button
                      type="button"
                      onClick={() => openEditModal(dish)}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#3A4652] bg-[#13181D] px-3 py-2 text-xs font-bold text-[#F4F5F6] transition hover:border-[#FF8000] hover:text-[#FF8000]"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      {lang === 'ar' ? 'تعديل الاسم / السعر' : 'Bearbeiten'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(dish.id)}
                      className="inline-flex items-center justify-center gap-1 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-bold text-red-300 transition hover:bg-red-500/20"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {lang === 'ar' ? 'حذف' : 'Löschen'}
                    </button>
                  </>
                ) : (
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-red-300">
                      {isCustom
                        ? lang === 'ar'
                          ? 'تأكيد الحذف النهائي؟'
                          : 'Endgültig löschen?'
                        : lang === 'ar'
                          ? 'إخفاء الصنف من المنيو؟'
                          : 'Artikel ausblenden?'}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded-lg border border-[#3A4652] px-2.5 py-1.5 text-xs font-bold text-[#A3ACB3] hover:text-white"
                      >
                        {lang === 'ar' ? 'إلغاء' : 'Nein'}
                      </button>
                      <button
                        type="button"
                        disabled={busyId === dish.id}
                        onClick={() => void handleDelete(dish)}
                        className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-500 disabled:opacity-50"
                      >
                        {busyId === dish.id && <Loader2 className="h-3 w-3 animate-spin" />}
                        {lang === 'ar' ? 'نعم' : 'Ja'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {filteredDishes.length === 0 && (
        <div className="rounded-xl border border-[#2A333C] bg-[#1A2026] p-8 text-center text-sm text-[#A3ACB3]">
          {lang === 'ar' ? 'لا توجد أصناف مطابقة للبحث.' : 'Keine passenden Artikel gefunden.'}
        </div>
      )}

      {/* Create / Edit Modal */}
      {draft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm">
          <form
            onSubmit={handleSave}
            className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#2A333C] bg-[#1A2026] p-5 shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between gap-3 border-b border-[#2A333C] pb-3">
              <h3 className="text-base font-bold text-[#F4F5F6]">
                {draft.mode === 'create'
                  ? lang === 'ar'
                    ? 'إضافة صنف جديد'
                    : 'Neuen Artikel hinzufügen'
                  : lang === 'ar'
                    ? 'تعديل بيانات الصنف'
                    : 'Artikel bearbeiten'}
              </h3>
              <button
                type="button"
                onClick={() => setDraft(null)}
                className="rounded-lg p-1.5 text-[#A3ACB3] hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3.5">
              {/* Category + Number */}
              <div className="grid grid-cols-3 gap-2.5">
                <label className="col-span-2 block">
                  <span className="mb-1 block text-xs font-medium text-[#A3ACB3]">
                    {lang === 'ar' ? 'القسم' : 'Kategorie'}
                  </span>
                  <select
                    value={draft.category}
                    onChange={(e) => {
                      const cat = e.target.value as MenuDishCategory;
                      setDraft((prev) =>
                        prev
                          ? {
                              ...prev,
                              category: cat,
                              taxRate:
                                prev.mode === 'create'
                                  ? cat === 'drinks'
                                    ? 0.19
                                    : 0.07
                                  : prev.taxRate,
                            }
                          : prev
                      );
                    }}
                    className="w-full rounded-lg border border-[#2A333C] bg-[#13181D] px-3 py-2 text-sm text-[#F4F5F6] focus:border-[#FF8000] focus:outline-none"
                  >
                    {EDITABLE_CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {lang === 'ar' ? `${c.labelAr} (${c.labelDe})` : `${c.labelDe} (${c.labelAr})`}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-[#A3ACB3]">
                    {lang === 'ar' ? 'رقم الصنف' : 'Nr.'}
                  </span>
                  <input
                    type="text"
                    maxLength={16}
                    value={draft.itemNumber}
                    onChange={(e) =>
                      setDraft((prev) => (prev ? { ...prev, itemNumber: e.target.value } : prev))
                    }
                    placeholder="101"
                    className="w-full rounded-lg border border-[#2A333C] bg-[#13181D] px-3 py-2 text-sm text-[#F4F5F6] focus:border-[#FF8000] focus:outline-none"
                  />
                </label>
              </div>

              {/* Names */}
              <div className="grid gap-2.5 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-[#A3ACB3]">
                    {lang === 'ar' ? 'الاسم بالعربي *' : 'Arabischer Name *'}
                  </span>
                  <input
                    type="text"
                    maxLength={120}
                    dir="rtl"
                    value={draft.nameAr}
                    onChange={(e) =>
                      setDraft((prev) => (prev ? { ...prev, nameAr: e.target.value } : prev))
                    }
                    placeholder="مثال: صحن شاورما"
                    className="w-full rounded-lg border border-[#2A333C] bg-[#13181D] px-3 py-2 text-sm text-[#F4F5F6] focus:border-[#FF8000] focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-[#A3ACB3]">
                    {lang === 'ar' ? 'الاسم بالألماني *' : 'Deutscher Name *'}
                  </span>
                  <input
                    type="text"
                    maxLength={120}
                    dir="ltr"
                    value={draft.nameDe}
                    onChange={(e) =>
                      setDraft((prev) => (prev ? { ...prev, nameDe: e.target.value } : prev))
                    }
                    placeholder="z.B. Schawarma Teller"
                    className="w-full rounded-lg border border-[#2A333C] bg-[#13181D] px-3 py-2 text-sm text-[#F4F5F6] focus:border-[#FF8000] focus:outline-none"
                  />
                </label>
              </div>

              {/* Final Gross Price & Tax Rate */}
              <div className="rounded-xl border border-[#FF8000]/30 bg-[#13181D] p-3">
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1 block text-xs font-bold text-[#FF8000]">
                      {lang === 'ar'
                        ? 'السعر النهائي شامل الضريبة (€)'
                        : 'Endpreis inkl. MwSt. (€)'}
                    </span>
                    <input
                      type="text"
                      inputMode="decimal"
                      required
                      value={draft.priceText}
                      onChange={(e) =>
                        setDraft((prev) => (prev ? { ...prev, priceText: e.target.value } : prev))
                      }
                      placeholder="12,50"
                      className="w-full rounded-lg border border-[#3A4652] bg-[#1A2026] px-3 py-2 text-base font-bold text-[#F4F5F6] tabular-nums focus:border-[#FF8000] focus:outline-none"
                    />
                  </label>
                  <div>
                    <span className="mb-1 block text-xs font-medium text-[#A3ACB3]">
                      {lang === 'ar' ? 'فئة الضريبة المضمنة' : 'Enthaltene MwSt.'}
                    </span>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setDraft((prev) => (prev ? { ...prev, taxRate: 0.07 } : prev))
                        }
                        className={`rounded-lg border px-2 py-2 text-xs font-bold transition ${
                          draft.taxRate === 0.07
                            ? 'border-[#22C55E] bg-[#22C55E]/15 text-[#86EFAC]'
                            : 'border-[#2A333C] bg-[#1A2026] text-[#A3ACB3]'
                        }`}
                      >
                        7% {lang === 'ar' ? 'طعام' : 'Speisen'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setDraft((prev) => (prev ? { ...prev, taxRate: 0.19 } : prev))
                        }
                        className={`rounded-lg border px-2 py-2 text-xs font-bold transition ${
                          draft.taxRate === 0.19
                            ? 'border-[#22C55E] bg-[#22C55E]/15 text-[#86EFAC]'
                            : 'border-[#2A333C] bg-[#1A2026] text-[#A3ACB3]'
                        }`}
                      >
                        19% {lang === 'ar' ? 'مشروب' : 'Getränke'}
                      </button>
                    </div>
                  </div>
                </div>
                {draftPreview && (
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#2A333C] pt-2 text-[11px] text-[#A3ACB3]">
                    <span>
                      {lang === 'ar' ? 'الصافي (Netto):' : 'Netto:'}{' '}
                      <strong className="text-[#F4F5F6] tabular-nums">
                        {formatEuro(draftPreview.net)}
                      </strong>
                    </span>
                    <span>
                      {lang === 'ar'
                        ? `الضريبة المضمنة (${draft.taxRate === 0.19 ? '19%' : '7%'}):`
                        : `inkl. MwSt. (${draft.taxRate === 0.19 ? '19%' : '7%'}):`}{' '}
                      <strong className="text-[#86EFAC] tabular-nums">
                        {formatEuro(draftPreview.vat)}
                      </strong>
                    </span>
                  </div>
                )}
                {draft.hasVariants && (
                  <p className="mt-2 text-[11px] text-amber-300">
                    {lang === 'ar'
                      ? 'ملاحظة: هذا الصنف يحتوي على أحجام/خيارات متعددة — تعديل السعر هنا يحدّث السعر الأساسي.'
                      : 'Hinweis: Dieser Artikel hat Varianten — der Preis hier ändert den Grundpreis.'}
                  </p>
                )}
              </div>

              {/* Descriptions */}
              <div className="grid gap-2.5 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-[#A3ACB3]">
                    {lang === 'ar' ? 'الوصف بالعربي' : 'Arabische Beschreibung'}
                  </span>
                  <textarea
                    rows={2}
                    maxLength={400}
                    dir="rtl"
                    value={draft.descAr}
                    onChange={(e) =>
                      setDraft((prev) => (prev ? { ...prev, descAr: e.target.value } : prev))
                    }
                    className="w-full rounded-lg border border-[#2A333C] bg-[#13181D] px-3 py-2 text-xs text-[#F4F5F6] focus:border-[#FF8000] focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-[#A3ACB3]">
                    {lang === 'ar' ? 'الوصف بالألماني' : 'Deutsche Beschreibung'}
                  </span>
                  <textarea
                    rows={2}
                    maxLength={400}
                    dir="ltr"
                    value={draft.descDe}
                    onChange={(e) =>
                      setDraft((prev) => (prev ? { ...prev, descDe: e.target.value } : prev))
                    }
                    className="w-full rounded-lg border border-[#2A333C] bg-[#13181D] px-3 py-2 text-xs text-[#F4F5F6] focus:border-[#FF8000] focus:outline-none"
                  />
                </label>
              </div>

              {/* Units */}
              <div className="grid grid-cols-2 gap-2.5">
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-[#A3ACB3]">
                    {lang === 'ar' ? 'الوحدة (عربي)' : 'Einheit (AR)'}
                  </span>
                  <input
                    type="text"
                    maxLength={40}
                    dir="rtl"
                    value={draft.unitAr}
                    onChange={(e) =>
                      setDraft((prev) => (prev ? { ...prev, unitAr: e.target.value } : prev))
                    }
                    placeholder="وجبة / زجاجة"
                    className="w-full rounded-lg border border-[#2A333C] bg-[#13181D] px-3 py-2 text-xs text-[#F4F5F6] focus:border-[#FF8000] focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-[#A3ACB3]">
                    {lang === 'ar' ? 'الوحدة (ألماني)' : 'Einheit (DE)'}
                  </span>
                  <input
                    type="text"
                    maxLength={40}
                    dir="ltr"
                    value={draft.unitDe}
                    onChange={(e) =>
                      setDraft((prev) => (prev ? { ...prev, unitDe: e.target.value } : prev))
                    }
                    placeholder="Portion / 0,33l"
                    className="w-full rounded-lg border border-[#2A333C] bg-[#13181D] px-3 py-2 text-xs text-[#F4F5F6] focus:border-[#FF8000] focus:outline-none"
                  />
                </label>
              </div>

              {/* Dish Photo Upload & Preview */}
              <div className="rounded-xl border border-[#2A333C] bg-[#13181D] p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#F4F5F6] flex items-center gap-1.5">
                    <ImagePlus className="h-4 w-4 text-[#FF8000]" />
                    {lang === 'ar' ? 'صورة الصنف' : 'Artikelbild'}
                  </span>
                  {draft.image && (
                    <button
                      type="button"
                      onClick={() => {
                        setDraft((prev) => (prev ? { ...prev, image: '' } : prev));
                        setImageUploadPct(0);
                      }}
                      className="text-[11px] font-bold text-red-300 hover:text-red-200"
                    >
                      {lang === 'ar' ? 'إزالة الصورة' : 'Entfernen'}
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  <div className="h-20 w-20 shrink-0 overflow-hidden rounded-xl border border-[#2A333C] bg-[#1A2026] flex items-center justify-center">
                    {draft.image || draft.previewFallback ? (
                      <img
                        src={draft.image || draft.previewFallback}
                        alt={draft.nameDe || draft.nameAr || 'Preview'}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <ImagePlus className="h-6 w-6 text-[#6B7280]" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1 space-y-2">
                    <input
                      ref={imageInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handleImageFileChange}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={uploadingImage}
                      onClick={() => imageInputRef.current?.click()}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[#FF8000]/50 bg-[#FF8000]/15 px-3 py-2 text-xs font-bold text-[#FF8000] transition hover:bg-[#FF8000]/25 disabled:opacity-60"
                    >
                      {uploadingImage ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>
                            {lang === 'ar'
                              ? `جاري ضغط ورفع الصورة... ${imageUploadPct}%`
                              : `Bild wird hochgeladen... ${imageUploadPct}%`}
                          </span>
                        </>
                      ) : (
                        <>
                          <Upload className="h-4 w-4" />
                          <span>
                            {lang === 'ar'
                              ? 'رفع صورة أو التقاط بالكاميرا'
                              : 'Foto hochladen / Kamera'}
                          </span>
                        </>
                      )}
                    </button>

                    {uploadingImage && (
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#2A333C]">
                        <div
                          className="h-full bg-[#FF8000] transition-all duration-150"
                          style={{ width: `${imageUploadPct}%` }}
                        />
                      </div>
                    )}

                    <p className="text-[10.5px] text-[#6B7280]">
                      {lang === 'ar'
                        ? 'تُضغط الصورة تلقائياً لتبقى خفيفة وسريعة على موقع الزبائن.'
                        : 'Bilder werden automatisch komprimiert für schnelles Laden.'}
                    </p>
                  </div>
                </div>

                {imageError && (
                  <p className="rounded-lg border border-red-500/40 bg-red-500/10 px-2.5 py-1.5 text-[11px] font-medium text-red-300">
                    {imageError}
                  </p>
                )}

                <label className="block pt-1">
                  <span className="mb-1 block text-[10.5px] text-[#A3ACB3]">
                    {lang === 'ar'
                      ? 'أو لصق رابط صورة مباشر (اختياري — https://)'
                      : 'Oder direkte Bild-URL einfügen (optional)'}
                  </span>
                  <input
                    type="text"
                    maxLength={1000}
                    dir="ltr"
                    value={draft.image}
                    onChange={(e) =>
                      setDraft((prev) => (prev ? { ...prev, image: e.target.value } : prev))
                    }
                    placeholder="https://..."
                    className="w-full rounded-lg border border-[#2A333C] bg-[#1A2026] px-3 py-1.5 text-xs text-[#F4F5F6] focus:border-[#FF8000] focus:outline-none"
                  />
                </label>
              </div>

              {/* Inline modal buttons */}
              <div className="flex items-center justify-end gap-2 border-t border-[#2A333C] pt-3">
                <button
                  type="button"
                  onClick={() => setDraft(null)}
                  className="rounded-xl border border-[#3A4652] px-4 py-2.5 text-sm font-bold text-[#A3ACB3] hover:text-white"
                >
                  {lang === 'ar' ? 'إلغاء' : 'Abbrechen'}
                </button>
                <button
                  type="submit"
                  disabled={saving || uploadingImage}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#22C55E] px-5 py-2.5 text-sm font-bold text-[#0F1317] transition hover:bg-[#34d36e] disabled:opacity-60"
                >
                  {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                  {lang === 'ar' ? 'حفظ ونشر فوراً' : 'Speichern'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
