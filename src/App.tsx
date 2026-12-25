import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  MapPin,
  Phone,
  Clock,
  ShoppingBag,
  Plus,
  Minus,
  Search,
  MessageCircle,
  X,
  ArrowDown,
  Utensils,
  ExternalLink,
  MessageSquareWarning,
  ShieldCheck,
  LogIn,
  LogOut,
  Mail,
  Megaphone,
  RefreshCw,
  User as UserIcon,
  LayoutGrid,
} from 'lucide-react';
import {
  CartEntry,
  DEFAULT_GROSS_MENU,
  DishVariant,
  KAIROS_ASSETS,
  KAIROS_INFO,
  KairosDish,
  MENU_CATEGORIES,
  MenuCategoryId,
  buildWhatsAppUrl,
  calculateCartTotals,
  formatEuro,
} from '@/src/data/kairosData';
import { CroppedPhoto } from '@/src/components/CroppedPhoto';
import { CartDrawer } from '@/src/components/CartDrawer';
import { OfflineIndicator } from '@/src/components/OfflineIndicator';
import { VideoShowcase } from '@/src/components/VideoShowcase';
import { IntroVideoModal } from '@/src/components/IntroVideoModal';
const AdminDashboard = lazy(() =>
  import('@/src/components/AdminDashboard').then((m) => ({ default: m.AdminDashboard }))
);
import { CustomerOrderTracker } from '@/src/components/CustomerOrderTracker';
import { ManagementModal } from '@/src/components/ManagementModal';
import { DatenschutzModal } from '@/src/components/DatenschutzModal';
import {
  MenuItemOverrideRecord,
  PromoCampaignRecord,
  applyMenuOverrides,
  isSafePromoVideoUrl,
  prefetchKitchenPublicKey,
  subscribeMenuItems,
  subscribePublicPromoCampaigns,
} from '@/src/services/kairosFirebase';
import {
  StaffRole,
  formatAuthErrorMessage,
  refreshCurrentUserAuthSession,
  sendVerificationEmailToCurrentUser,
  signInWithGoogleAccount,
  signOutAccount,
  subscribeAuthSession,
} from '@/src/services/kairosAuth';
import { EmailPasswordAuthForm } from '@/src/components/EmailPasswordAuthForm';

function makeCartKey(dishId: string, variant?: DishVariant): string {
  return variant ? `${dishId}__${variant.id}` : dishId;
}

interface MenuCardActionProps {
  dish: KairosDish;
  lang: 'ar' | 'de';
  selectedVariant?: DishVariant;
  onSelectVariant?: (variant: DishVariant) => void;
  qty: number;
  onAdd: (dish: KairosDish, variant?: DishVariant) => void;
  onUpdateQty: (entryKey: string, delta: number) => void;
}

function MenuCardAction({
  dish,
  lang,
  selectedVariant,
  onSelectVariant,
  qty,
  onAdd,
  onUpdateQty,
}: MenuCardActionProps) {
  const activePrice = selectedVariant ? selectedVariant.price : dish.price;
  const entryKey = makeCartKey(dish.id, selectedVariant);

  return (
    <div className="space-y-2.5">
      {dish.variants && dish.variants.length > 0 && onSelectVariant && (
        <div className="flex flex-wrap gap-1.5">
          {dish.variants.map((variant) => {
            const isSelected = selectedVariant?.id === variant.id;
            return (
              <button
                key={variant.id}
                type="button"
                onClick={() => onSelectVariant(variant)}
                className={`px-2.5 py-1 rounded-[8px] text-[11px] font-bold transition-colors tabular-nums ${
                  isSelected
                    ? 'bg-[#FF8000] text-white'
                    : 'bg-[#1C2024] text-[#F4F5F6] border border-[#262B31] hover:border-[#FF8000]/50'
                }`}
              >
                {lang === 'ar' ? variant.labelAr : variant.labelDe} · {formatEuro(variant.price)}
              </button>
            );
          })}
        </div>
      )}

      <div className="pt-2.5 border-t border-[#262B31] flex items-center justify-between gap-3">
        <div>
          <span className="font-display text-[17px] sm:text-[18px] font-extrabold text-[#F4F5F6] tabular-nums">
            {formatEuro(activePrice)}
          </span>
          <span className="text-[11px] text-[#A3ACB3] ms-1.5 tabular-nums">
            / {selectedVariant ? (lang === 'ar' ? selectedVariant.labelAr : selectedVariant.labelDe) : lang === 'ar' ? dish.unitAr : dish.unitDe} ·{' '}
            {lang === 'ar'
              ? `شامل ${dish.taxRate === 0.19 ? '19%' : '7%'}`
              : `inkl. ${dish.taxRate === 0.19 ? '19%' : '7%'}`}
          </span>
        </div>

        {qty === 0 ? (
          <button
            type="button"
            onClick={() => onAdd(dish, selectedVariant)}
            className="h-9 sm:h-10 px-3.5 sm:px-4 rounded-[12px] bg-[#FF8000] hover:bg-[#E67300] text-white text-[13px] font-bold flex items-center gap-1.5 transition-colors shrink-0"
          >
            <Plus className="w-4 h-4" strokeWidth={2.4} />
            <span>{lang === 'ar' ? 'أضف' : 'Bestellen'}</span>
          </button>
        ) : (
          <div className="flex items-center gap-1.5 bg-[#FF8000]/15 rounded-[12px] p-1 border border-[#FF8000]/35">
            <button
              type="button"
              onClick={() => onUpdateQty(entryKey, -1)}
              aria-label="Decrease quantity"
              className="w-8 h-8 rounded-[10px] bg-[#1C2024] text-[#F4F5F6] hover:text-[#FF8000] flex items-center justify-center"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="w-6 text-center text-[13px] font-extrabold text-[#F4F5F6] tabular-nums">
              {qty}
            </span>
            <button
              type="button"
              onClick={() => onUpdateQty(entryKey, 1)}
              aria-label="Increase quantity"
              className="w-8 h-8 rounded-[10px] bg-[#FF8000] text-white hover:bg-[#E67300] flex items-center justify-center"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export default function App() {
  const [lang, setLang] = useState<'ar' | 'de'>('de');
  const [activeCategory, setActiveCategory] = useState<MenuCategoryId>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [cart, setCart] = useState<CartEntry[]>([]);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [selectedVariants, setSelectedVariants] = useState<Record<string, string>>({});
  const [showIntroVideo, setShowIntroVideo] = useState(true);
  const [isManagementOpen, setIsManagementOpen] = useState(false);
  const [isDatenschutzOpen, setIsDatenschutzOpen] = useState(false);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [authSession, setAuthSession] = useState<{
    ready: boolean;
    user: User | null;
    role: StaffRole;
  }>({ ready: false, user: null, role: 'guest' });
  const autoOpenedStaffUidRef = useRef<string | null>(null);
  const [isAdminView, setIsAdminView] = useState(false);
  const [activeOrderId, setActiveOrderId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return localStorage.getItem('kairos_active_order_id');
  });
  const [promoCampaigns, setPromoCampaigns] = useState<PromoCampaignRecord[]>([]);
  const [menuOverrides, setMenuOverrides] = useState<MenuItemOverrideRecord[]>([]);
  const liveMenu = useMemo(
    () => applyMenuOverrides(DEFAULT_GROSS_MENU, menuOverrides),
    [menuOverrides]
  );
  const handleCloseIntroVideo = useCallback(() => setShowIntroVideo(false), []);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);

  useEffect(() => {
    return subscribePublicPromoCampaigns((campaigns) => {
      setPromoCampaigns(campaigns);
    });
  }, []);

  useEffect(() => {
    return subscribeMenuItems(
      (overrides) => {
        setMenuOverrides(overrides);
      },
      () => {}
    );
  }, []);

  useEffect(() => {
    return subscribeAuthSession(
      (next) => {
        setAuthSession(next);
        if (next.user && (next.role === 'owner' || next.role === 'supervisor')) {
          setIsAuthModalOpen(false);
          if (autoOpenedStaffUidRef.current !== next.user.uid) {
            autoOpenedStaffUidRef.current = next.user.uid;
            setIsAdminView(true);
          }
        } else {
          autoOpenedStaffUidRef.current = null;
          setIsAdminView(false);
        }
      },
      (redirectErr) => {
        setAuthError(formatAuthErrorMessage(redirectErr, lang));
        setIsAuthModalOpen(true);
      }
    );
  }, [lang]);

  const getSelectedVariant = (dish: KairosDish): DishVariant | undefined => {
    if (!dish.variants || dish.variants.length === 0) return undefined;
    const chosenId = selectedVariants[dish.id];
    return (
      dish.variants.find((v) => v.id === chosenId) ??
      dish.variants[dish.variants.length > 1 && dish.category === 'pizza' ? 1 : 0]
    );
  };

  const handleSelectVariant = (dishId: string, variant: DishVariant) => {
    setSelectedVariants((prev) => ({ ...prev, [dishId]: variant.id }));
  };

  const handleAddToCart = (dish: KairosDish, variant?: DishVariant) => {
    const chosenVariant = variant ?? getSelectedVariant(dish);
    const key = makeCartKey(dish.id, chosenVariant);

    setCart((prev) => {
      if (prev.length === 0) {
        prefetchKitchenPublicKey();
      }
      const existing = prev.find((entry) => entry.key === key);
      if (existing) {
        return prev.map((entry) =>
          entry.key === key ? { ...entry, quantity: entry.quantity + 1 } : entry
        );
      }
      return [...prev, { key, dish, variant: chosenVariant, quantity: 1 }];
    });
  };

  const handleUpdateQty = (entryKey: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((entry) =>
          entry.key === entryKey
            ? { ...entry, quantity: entry.quantity + delta }
            : entry
        )
        .filter((entry) => entry.quantity > 0)
    );
  };

  const getQty = (dishId: string, variant?: DishVariant) => {
    const key = makeCartKey(dishId, variant);
    return cart.find((entry) => entry.key === key)?.quantity ?? 0;
  };

  const cartCount = cart.reduce((sum, entry) => sum + entry.quantity, 0);
  const cartTotals = calculateCartTotals(cart, 'delivery');
  const cartItemsWithTax = cartTotals.grossSubtotal;

  const filteredMenu = liveMenu.filter((dish) => {
    if (activeCategory !== 'all' && dish.category !== activeCategory) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        (dish.itemNumber && dish.itemNumber.includes(q)) ||
        dish.nameDe.toLowerCase().includes(q) ||
        dish.nameAr.toLowerCase().includes(q) ||
        dish.descDe.toLowerCase().includes(q) ||
        dish.descAr.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const photoCardDishes = filteredMenu.filter((dish) => dish.featuredPhotoCard && dish.image);

  const groupedCategories = MENU_CATEGORIES.filter((c) => c.id !== 'all')
    .map((cat) => {
      const items = filteredMenu.filter((d) => d.category === cat.id);
      return { cat, items };
    })
    .filter(({ items }) => items.length > 0);

  const directCateringWhatsAppUrl = buildWhatsAppUrl(
    lang === 'ar'
      ? `مرحباً Kairos Grill، أود الاستفسار عن باقات البوفيه والمناسبات (Catering).`
      : `Hallo Kairos Grill Team, ich möchte gerne ein Catering / eine Partyplatte anfragen.`
  );

  const handleGoogleLogin = async () => {
    setAuthError(null);
    setAuthNotice(null);
    setAuthBusy(true);
    try {
      await signInWithGoogleAccount({ allowRedirectFallback: true });
      setIsAuthModalOpen(false);
    } catch (err) {
      setAuthError(formatAuthErrorMessage(err, lang));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSendVerificationEmail = async () => {
    setAuthError(null);
    setAuthNotice(null);
    setAuthBusy(true);
    try {
      await sendVerificationEmailToCurrentUser();
      setAuthNotice(
        lang === 'ar'
          ? 'تم إرسال رابط التفعيل إلى بريدك الإلكتروني (تحقق من الوارد ومجلد Spam/Junk).'
          : 'Bestätigungslink gesendet (bitte auch Spam/Junk prüfen).'
      );
    } catch (err) {
      setAuthError(formatAuthErrorMessage(err, lang));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleCheckEmailVerified = async () => {
    setAuthError(null);
    setAuthNotice(null);
    setAuthBusy(true);
    try {
      const refreshed = await refreshCurrentUserAuthSession();
      setAuthSession({ ready: true, user: refreshed.user, role: refreshed.role });
      if (refreshed.user && !refreshed.user.emailVerified) {
        setAuthNotice(
          lang === 'ar'
            ? 'لم يتم تأكيد البريد الإلكتروني بعد. افتح رابط التفعيل من بريدك ثم حاول مرة أخرى.'
            : 'Die E-Mail wurde noch nicht bestätigt. Bitte zuerst den Link in Ihrem Postfach öffnen.'
        );
      } else if (refreshed.role === 'owner' || refreshed.role === 'supervisor') {
        setIsAuthModalOpen(false);
        autoOpenedStaffUidRef.current = refreshed.user?.uid ?? null;
        setIsAdminView(true);
      } else {
        setIsAuthModalOpen(false);
      }
    } catch (err) {
      setAuthError(formatAuthErrorMessage(err, lang));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    setAuthBusy(true);
    setAuthError(null);
    setAuthNotice(null);
    try {
      await signOutAccount();
    } finally {
      setAuthBusy(false);
    }
  };

  const isStaff = authSession.role === 'owner' || authSession.role === 'supervisor';

  if (isAdminView && isStaff) {
    return (
      <>
        <Suspense
          fallback={
            <div className="min-h-screen bg-[#0B0D0F] text-[#F4F5F6] flex items-center justify-center p-6">
              <div className="text-center space-y-2">
                <div className="w-8 h-8 mx-auto rounded-full border-2 border-[#FF8000] border-t-transparent animate-spin" />
                <p className="text-sm text-[#A3ACB3]">
                  {lang === 'ar' ? 'جاري تحميل لوحة الإدارة...' : 'Verwaltung wird geladen...'}
                </p>
              </div>
            </div>
          }
        >
          <AdminDashboard
            lang={lang}
            onChangeLang={setLang}
            onExitAdmin={() => setIsAdminView(false)}
          />
        </Suspense>
        <OfflineIndicator lang={lang} />
      </>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#0B0D0F] text-[#F4F5F6]">
      {/* 3-Zone Top Navigation Bar */}
      <header className="sticky top-0 z-40 bg-[#14171A]/95 backdrop-blur-md border-b border-[#262B31]">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-6 sm:gap-8">
          {/* Zone 1: Brand */}
          <a
            href="#top"
            className="flex items-center whitespace-nowrap shrink-0 bg-white rounded-[10px] px-2.5 py-1 shadow-xs"
            aria-label="Kairos Grill"
          >
            <img
              src={KAIROS_ASSETS.logoBanner}
              alt="Kairos Grill"
              className="h-9 w-auto object-contain"
            />
          </a>

          {/* Zone 2: Clean Single-Line Nav Links */}
          <nav className="hidden md:flex items-center gap-7 text-[14px] font-semibold text-[#A3ACB3]">
            <a
              href="#menu"
              onClick={() => setActiveCategory('all')}
              className="hover:text-[#FF8000] transition-colors whitespace-nowrap shrink-0"
            >
              {lang === 'ar' ? 'قائمة الطعام' : 'Speisekarte'}
            </a>
            <a
              href="#menu"
              onClick={() => setActiveCategory('drinks')}
              className="hover:text-[#FF8000] transition-colors whitespace-nowrap shrink-0"
            >
              {lang === 'ar' ? 'المشروبات' : 'Getränke'}
            </a>
            <a
              href="#catering"
              className="hover:text-[#FF8000] transition-colors whitespace-nowrap shrink-0"
            >
              {lang === 'ar' ? 'البوفيه والمناسبات' : 'Catering'}
            </a>
            <button
              type="button"
              onClick={() => setIsManagementOpen(true)}
              className="hover:text-[#FF8000] transition-colors whitespace-nowrap shrink-0"
            >
              {lang === 'ar' ? 'الشكاوي والملاحظات' : 'Beschwerden'}
            </button>
            <a
              href="#contact"
              className="hover:text-[#FF8000] transition-colors whitespace-nowrap shrink-0"
            >
              {lang === 'ar' ? 'التواصل' : 'Kontakt'}
            </a>
          </nav>

          {/* Zone 3: Single Primary Cart CTA */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => setIsCartOpen(true)}
              className="h-10 px-4 rounded-[12px] bg-[#FF8000] hover:bg-[#E67300] text-white text-[13px] font-bold flex items-center gap-2 shadow-[0_4px_14px_rgba(255,128,0,0.28)] transition-colors whitespace-nowrap shrink-0"
            >
              <ShoppingBag className="w-4 h-4 shrink-0" strokeWidth={2.2} />
              <span>
                {lang === 'ar' ? 'السلة' : 'Warenkorb'} ({cartCount})
              </span>
              {cartCount > 0 && (
                <span className="tabular-nums border-s border-white/30 ps-2">
                  {formatEuro(cartItemsWithTax)}
                </span>
              )}
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {activeOrderId && (
          <CustomerOrderTracker
            orderId={activeOrderId}
            lang={lang}
            onDismiss={() => {
              localStorage.removeItem('kairos_active_order_id');
              setActiveOrderId(null);
            }}
          />
        )}

        {/* Section 1: Storefront Hero */}
        <section className="bg-[#14171A] border-b border-[#262B31]">
          <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-8 sm:py-12">
            {/* Sub-header Utility Strip */}
            <div className="flex flex-wrap items-center justify-between gap-4 pb-6 mb-6 border-b border-[#262B31]">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-[#A3ACB3]">
                <span className="inline-flex items-center gap-1.5 font-medium text-[#F4F5F6]">
                  <MapPin className="w-4 h-4 text-[#FF8000] shrink-0" />
                  {KAIROS_INFO.address}
                </span>
                <span aria-hidden="true">·</span>
                <a
                  href={`tel:${KAIROS_INFO.phoneDisplay}`}
                  className="inline-flex items-center gap-1.5 font-semibold text-[#F4F5F6] hover:text-[#FF8000] tabular-nums"
                >
                  <Phone className="w-3.5 h-3.5 text-[#FF8000] shrink-0" />
                  {KAIROS_INFO.phoneDisplay}
                </a>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => setIsManagementOpen(true)}
                  className="inline-flex items-center gap-1.5 font-semibold text-[#F4F5F6] hover:text-[#FF8000] transition-colors"
                >
                  <MessageSquareWarning className="w-3.5 h-3.5 text-[#FF8000] shrink-0" />
                  <span>{lang === 'ar' ? 'الشكاوي والملاحظات' : 'Beschwerden'}</span>
                </button>
              </div>

              {/* Optional Account Sign-In + Language Switcher */}
              <div className="flex flex-wrap items-center gap-2">
                {isStaff && (
                  <button
                    type="button"
                    onClick={() => setIsAdminView(true)}
                    className="h-9 px-3 rounded-[10px] bg-[#FF8000]/15 hover:bg-[#FF8000]/25 border border-[#FF8000]/40 text-[#FF8000] text-[12px] font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
                    <span>{lang === 'ar' ? 'لانشر الإدارة' : 'Admin-Launcher'}</span>
                  </button>
                )}

                {authSession.user ? (
                  <div className="flex items-center gap-1.5 bg-[#1C2024] border border-[#262B31] rounded-[12px] ps-2.5 pe-1 py-1">
                    <UserIcon className="w-3.5 h-3.5 text-[#FF8000] shrink-0" />
                    <span className="text-[12px] font-semibold text-[#F4F5F6] max-w-[140px] truncate">
                      {authSession.user.displayName || authSession.user.email}
                    </span>
                    {!authSession.user.emailVerified && (
                      <button
                        type="button"
                        onClick={() => {
                          setAuthError(null);
                          setAuthNotice(null);
                          setIsAuthModalOpen(true);
                        }}
                        className="px-2 py-1 rounded-[8px] bg-[#FF8000]/15 text-[11px] font-bold text-[#FF8000] hover:bg-[#FF8000]/25 whitespace-nowrap transition-colors"
                      >
                        {lang === 'ar' ? 'تفعيل البريد' : 'Bestätigen'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleSignOut()}
                      disabled={authBusy}
                      aria-label={lang === 'ar' ? 'تسجيل الخروج' : 'Abmelden'}
                      className="px-2 py-1 rounded-[8px] text-[11px] font-bold text-[#A3ACB3] hover:text-[#F4F5F6] hover:bg-[#23282D] inline-flex items-center gap-1 transition-colors"
                    >
                      <LogOut className="w-3 h-3" />
                      <span>{lang === 'ar' ? 'خروج' : 'Abmelden'}</span>
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setAuthError(null);
                      setAuthNotice(null);
                      setIsAuthModalOpen(true);
                    }}
                    className="h-9 px-3 rounded-[12px] bg-[#1C2024] hover:bg-[#23282D] border border-[#262B31] text-[12px] font-bold text-[#F4F5F6] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <LogIn className="w-3.5 h-3.5 text-[#FF8000]" />
                    <span>{lang === 'ar' ? 'تسجيل الدخول' : 'Anmelden'}</span>
                  </button>
                )}

                <div className="flex items-center gap-1 p-1 bg-[#1C2024] rounded-[12px] border border-[#262B31]">
                  <button
                    type="button"
                    onClick={() => setLang('de')}
                    className={`px-3 py-1.5 rounded-[10px] text-[12px] font-bold transition-colors ${
                      lang === 'de'
                        ? 'bg-[#FF8000] text-white shadow-xs'
                        : 'text-[#A3ACB3] hover:text-[#F4F5F6]'
                    }`}
                  >
                    Deutsch
                  </button>
                  <button
                    type="button"
                    onClick={() => setLang('ar')}
                    className={`px-3 py-1.5 rounded-[10px] text-[12px] font-bold transition-colors ${
                      lang === 'ar'
                        ? 'bg-[#FF8000] text-white shadow-xs'
                        : 'text-[#A3ACB3] hover:text-[#F4F5F6]'
                    }`}
                  >
                    العربية
                  </button>
                </div>
              </div>
            </div>

            {/* Split Hero Content */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
              <div className="lg:col-span-6 flex flex-col justify-center">
                <p className="text-[13px] font-bold text-[#FF8000] mb-2">
                  {lang === 'ar' ? KAIROS_INFO.taglineAr : KAIROS_INFO.taglineDe}
                </p>

                <h1 className="font-display text-[30px] sm:text-[42px] font-extrabold text-[#F4F5F6] leading-[1.18] tracking-tight [text-wrap:balance]">
                  {lang === 'ar'
                    ? 'مطعم وكافيه كايروس غريل — اطلب وجبتك الطازجة مباشرة أو عبر واتساب'
                    : 'Kairos Grill Rostock — Orientalisch, frisch & 100% hausgemacht'}
                </h1>

                <p className="mt-4 text-[15px] text-[#A3ACB3] leading-relaxed max-w-xl">
                  {lang === 'ar'
                    ? 'شيش طاووق مشوي على الأصول، مقبلات وكبة، مناقيش صاج، بيتزا بالفرن الحجري، برغر، باستا، شنيتزل وتورتات منزلية يومياً — يصل طلبك فوراً للمطعم مع خيار الإرسال عبر واتساب.'
                    : 'Zartes Shish Tawook, orientalische Mezze, Saj, Steinofen-Pizza, handmade Burger, Pasta, Schnitzel & hausgemachte Torten. Direkt bestellen – ans Restaurant-Tablet & per WhatsApp.'}
                </p>

                {/* Hours Summary */}
                <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] text-[#F4F5F6] tabular-nums">
                  <span className="inline-flex items-center gap-1.5">
                    <Clock className="w-4 h-4 text-[#FF8000] shrink-0" />
                    {lang === 'ar' ? KAIROS_INFO.hoursWeekdayAr : KAIROS_INFO.hoursWeekdayDe}
                  </span>
                  <span aria-hidden="true" className="text-[#A3ACB3]">
                    ·
                  </span>
                  <span>
                    {lang === 'ar' ? KAIROS_INFO.hoursWeekendAr : KAIROS_INFO.hoursWeekendDe}
                  </span>
                </div>

                {/* Primary Menu CTA */}
                <div className="mt-7 flex flex-wrap items-center gap-3">
                  <a
                    href="#menu"
                    className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-[12px] bg-[#FF8000] hover:bg-[#E67300] text-white font-display font-bold text-[14px] shadow-[0_8px_20px_rgba(255,128,0,0.3)] transition-colors whitespace-nowrap shrink-0"
                  >
                    <Utensils className="w-4 h-4" />
                    <span>{lang === 'ar' ? 'تصفح القائمة واطلب الآن' : 'Jetzt bestellen'}</span>
                    <ArrowDown className="w-4 h-4" />
                  </a>
                  <a
                    href="#catering"
                    className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-[12px] bg-[#1C2024] hover:bg-[#23282D] text-[#F4F5F6] border border-[#262B31] font-display font-bold text-[14px] transition-colors whitespace-nowrap shrink-0"
                  >
                    <span>{lang === 'ar' ? 'البوفيه والمناسبات' : 'Catering & Events'}</span>
                  </a>
                </div>
              </div>

              {/* Hero Visual Showcase using Real Uploaded Photos */}
              <div className="lg:col-span-6 grid grid-cols-2 gap-3.5">
                <div className="col-span-2 h-[200px] sm:h-[225px] rounded-[12px] overflow-hidden bg-white border border-[#262B31] p-5 flex items-center justify-center shadow-[0_8px_24px_rgba(0,0,0,0.4)]">
                  <img
                    src={KAIROS_ASSETS.logoBanner}
                    alt="Kairos Grill Logo"
                    className="max-h-full max-w-full object-contain"
                  />
                </div>
                <div className="h-[155px] sm:h-[175px] rounded-[12px] overflow-hidden border border-[#262B31] shadow-[0_6px_18px_rgba(0,0,0,0.4)]">
                  <CroppedPhoto
                    src="/assets/aistudio/Screenshot_________-_______13d642de.png"
                    alt="Shish Tawook Kairos Grill"
                    cropPosition="50% 48%"
                    cropScale={1.48}
                    className="w-full h-full"
                  />
                </div>
                <div className="h-[155px] sm:h-[175px] rounded-[12px] overflow-hidden border border-[#262B31] shadow-[0_6px_18px_rgba(0,0,0,0.4)]">
                  <CroppedPhoto
                    src="/assets/aistudio/Screenshot_________-_______562cdf9c.png"
                    alt="Schoko-Kirsch-Torte 4,00 €"
                    cropPosition="50% 44%"
                    cropScale={1.55}
                    className="w-full h-full"
                  />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Live Storefront Announcements & Offers (from Admin "إعلان أو عرض") */}
        {promoCampaigns.length > 0 && (
          <section
            id="promotions"
            className="max-w-[1280px] mx-auto px-4 sm:px-6 pt-10 pb-2 space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-[12px] bg-[#FF8000]/15 border border-[#FF8000]/40 text-[#FF8000] flex items-center justify-center shrink-0">
                  <Megaphone className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="font-display text-[20px] sm:text-[24px] font-extrabold text-[#F4F5F6]">
                    {lang === 'ar' ? 'أحدث الإعلانات والعروض' : 'Aktuelle Angebote & Ankündigungen'}
                  </h2>
                  <p className="text-[12px] text-[#A3ACB3]">
                    {lang === 'ar'
                      ? 'عروض حصرية ومباشرة من مطعم كايروس غريل'
                      : 'Aktuelle Aktionen direkt von Kairos Grill'}
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {promoCampaigns.map((promo) => {
                const hasSafeVideo = Boolean(promo.videoUrl) && isSafePromoVideoUrl(promo.videoUrl);
                const headline =
                  lang === 'ar' ? promo.titleAr : promo.titleDe || promo.titleAr;
                const body =
                  lang === 'ar' ? promo.messageAr : promo.messageDe || promo.messageAr;
                return (
                  <article
                    key={promo.id}
                    className="bg-[#14171A] rounded-[16px] border border-[#FF8000]/45 shadow-[0_10px_28px_rgba(0,0,0,0.4)] overflow-hidden grid grid-cols-1 sm:grid-cols-12"
                  >
                    {hasSafeVideo && (
                      <div className="sm:col-span-5 bg-[#0B0D0F] flex items-center justify-center border-b sm:border-b-0 sm:border-e border-[#262B31]">
                        <video
                          src={promo.videoUrl}
                          controls
                          playsInline
                          preload="metadata"
                          className="w-full max-h-[340px] sm:h-full object-cover"
                        />
                      </div>
                    )}
                    <div
                      className={`${
                        hasSafeVideo ? 'sm:col-span-7' : 'sm:col-span-12'
                      } p-5 flex flex-col justify-between gap-4`}
                    >
                      <div className="space-y-2">
                        <p className="text-[11px] font-extrabold text-[#FF8000]">
                          {promo.campaignType === 'offer'
                            ? lang === 'ar'
                              ? 'عرض خاص'
                              : 'Sonderangebot'
                            : lang === 'ar'
                              ? 'إعلان'
                              : 'Ankündigung'}
                        </p>
                        <h3 className="font-display text-[18px] sm:text-[20px] font-extrabold text-[#F4F5F6] leading-snug">
                          {headline}
                        </h3>
                        {body && (
                          <p className="text-[13.5px] text-[#A3ACB3] leading-relaxed whitespace-pre-wrap">
                            {body}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-[#262B31]">
                        <a
                          href="#menu"
                          className="h-10 px-4 rounded-[10px] bg-[#FF8000] hover:bg-[#E67300] text-white text-[12.5px] font-bold inline-flex items-center gap-1.5 transition-colors"
                        >
                          <Utensils className="w-3.5 h-3.5" />
                          <span>{lang === 'ar' ? 'اطلب الآن' : 'Jetzt bestellen'}</span>
                        </a>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {/* Video Showcase Section */}
        <VideoShowcase
          lang={lang}
          deferPlayback={showIntroVideo}
          onJumpToCategory={(category) => {
            setActiveCategory(category);
            setSearchQuery('');
          }}
        />

        {/* Section 2: Interactive Menu & Complete Official Speisekarte */}
        <section id="menu" className="max-w-[1280px] mx-auto px-4 sm:px-6 py-12">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-6">
            <div>
              <h2 className="font-display text-[24px] sm:text-[28px] font-extrabold text-[#F4F5F6]">
                {lang === 'ar' ? 'قائمة الطعام الكاملة (01–82) والمشروبات' : 'Unsere komplette Speisekarte'}
              </h2>
              <p className="text-[14px] text-[#A3ACB3] mt-1">
                {lang === 'ar'
                  ? 'جميع الأسعار النهائية باليورو (€) شاملة الضريبة (7% للطعام و19% للمشروبات)'
                  : 'Alle Preise in Euro (€) inkl. 7% MwSt. (Speisen) bzw. 19% MwSt. (Getränke)'}
              </p>
            </div>

            {/* Search Input */}
            <div className="relative w-full md:w-80">
              <Search className="w-4 h-4 text-[#A3ACB3] absolute top-3.5 left-3.5 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  lang === 'ar' ? 'ابحث برقم الصنف أو الاسم (مثال: 24، شيش، بيتزا)...' : 'Suche nach Nr. oder Gericht (z. B. 27, Shish)...'
                }
                aria-label="Search menu"
                className="w-full h-11 pl-10 pr-9 rounded-[12px] bg-[#14171A] border border-[#262B31] text-[#F4F5F6] placeholder:text-[#A3ACB3]/60 focus:border-[#FF8000] focus:outline-none text-[13px]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute top-3 right-3 text-[#A3ACB3] hover:text-[#F4F5F6]"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {/* Category Filter Buttons */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-3 mb-6">
            {MENU_CATEGORIES.map((cat) => {
              const isActive = activeCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setActiveCategory(cat.id)}
                  className={`min-h-[42px] px-4 rounded-[12px] text-[13px] font-bold whitespace-nowrap shrink-0 transition-all ${
                    isActive
                      ? 'bg-[#FF8000] text-white shadow-[0_4px_14px_rgba(255,128,0,0.28)]'
                      : 'bg-[#14171A] text-[#F4F5F6] border border-[#262B31] hover:bg-[#1C2024]'
                  }`}
                >
                  {lang === 'ar' ? cat.labelAr : cat.labelDe}
                </button>
              );
            })}
          </div>

          {filteredMenu.length === 0 ? (
            <div className="bg-[#14171A] rounded-[12px] p-10 text-center border border-[#262B31]">
              <p className="font-display text-[16px] font-bold text-[#F4F5F6]">
                {lang === 'ar' ? 'لم يتم العثور على أصناف مطابقة' : 'Keine Gerichte gefunden'}
              </p>
              <button
                type="button"
                onClick={() => {
                  setActiveCategory('all');
                  setSearchQuery('');
                }}
                className="mt-4 px-5 py-2.5 rounded-[12px] bg-[#FF8000] text-white text-[13px] font-bold"
              >
                {lang === 'ar' ? 'عرض كل الأصناف' : 'Alle Gerichte anzeigen'}
              </button>
            </div>
          ) : (
            <div className="space-y-12">
              {/* Photo Highlights Grid */}
              {photoCardDishes.length > 0 && (
                <div>
                  {activeCategory === 'all' && !searchQuery.trim() && (
                    <div className="flex items-center justify-between mb-4">
                      <h3 className="font-display text-[19px] font-extrabold text-[#F4F5F6]">
                        {lang === 'ar'
                          ? 'أبرز الأطباق، المشروبات والتورتات بالصور'
                          : 'Spezialitäten, Torten & Getränke'}
                      </h3>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                    {photoCardDishes.map((dish) => {
                      const activeVariant = getSelectedVariant(dish);
                      const qty = getQty(dish.id, activeVariant);
                      return (
                        <article
                          key={`photo-${dish.id}`}
                          className="bg-[#14171A] rounded-[12px] overflow-hidden shadow-[0_6px_20px_rgba(0,0,0,0.35)] hover:border-[#FF8000]/45 transition-all duration-200 flex flex-col border border-[#262B31]"
                        >
                          <div className="aspect-[4/3] w-full overflow-hidden">
                            <CroppedPhoto
                              src={dish.image}
                              alt={lang === 'ar' ? dish.nameAr : dish.nameDe}
                              cropPosition={dish.cropPosition}
                              cropScale={dish.cropScale}
                              className="w-full h-full"
                            />
                          </div>

                          <div className="p-4 flex-1 flex flex-col">
                            {(dish.highlightAr || dish.highlightDe) && (
                              <p className="text-[11px] font-bold text-[#FF8000] mb-1">
                                {lang === 'ar' ? dish.highlightAr : dish.highlightDe}
                              </p>
                            )}

                            <h3 className="font-display text-[16px] font-bold text-[#F4F5F6] leading-snug">
                              {dish.itemNumber ? `${dish.itemNumber}. ` : ''}
                              {lang === 'ar' ? dish.nameAr : dish.nameDe}
                            </h3>
                            <p className="text-[12px] text-[#A3ACB3] mt-0.5">
                              {lang === 'ar' ? dish.nameDe : dish.unitDe}
                            </p>

                            <p className="mt-2 mb-3 text-[13px] text-[#A3ACB3] leading-relaxed flex-1">
                              {lang === 'ar' ? dish.descAr : dish.descDe}
                            </p>

                            <MenuCardAction
                              dish={dish}
                              lang={lang}
                              selectedVariant={activeVariant}
                              onSelectVariant={(variant) => handleSelectVariant(dish.id, variant)}
                              qty={qty}
                              onAdd={handleAddToCart}
                              onUpdateQty={handleUpdateQty}
                            />
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Grouped Full Numbered Menu Catalog */}
              {groupedCategories
                .filter(({ items }) => items.some((item) => !item.featuredPhotoCard))
                .map(({ cat, items }) => (
                  <div key={cat.id} className="space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1 pb-2 border-b border-[#262B31]">
                      <h3 className="font-display text-[20px] font-extrabold text-[#F4F5F6]">
                        {lang === 'ar' ? cat.labelAr : cat.labelDe}
                      </h3>
                      {(cat.noteAr || cat.noteDe) && (
                        <p className="text-[12px] font-semibold text-[#FF8000]">
                          {lang === 'ar' ? cat.noteAr : cat.noteDe}
                        </p>
                      )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {items.map((dish) => {
                        const activeVariant = getSelectedVariant(dish);
                        const qty = getQty(dish.id, activeVariant);
                        return (
                          <article
                            key={dish.id}
                            className="bg-[#14171A] rounded-[12px] p-4 border border-[#262B31] hover:border-[#FF8000]/45 transition-colors flex flex-col justify-between gap-3"
                          >
                            <div className="flex items-start gap-3.5">
                              {dish.image && (
                                <CroppedPhoto
                                  src={dish.image}
                                  alt={lang === 'ar' ? dish.nameAr : dish.nameDe}
                                  cropPosition={dish.cropPosition}
                                  cropScale={dish.cropScale}
                                  className="w-24 h-24 sm:w-28 sm:h-28 rounded-[10px] shrink-0"
                                />
                              )}
                              <div className="min-w-0 flex-1">
                                <h4 className="font-display text-[15px] font-bold text-[#F4F5F6] leading-snug">
                                  {dish.itemNumber && (
                                    <span className="text-[#FF8000] tabular-nums me-1.5">
                                      {dish.itemNumber}.
                                    </span>
                                  )}
                                  {lang === 'ar' ? dish.nameAr : dish.nameDe}
                                </h4>
                                <p className="text-[12px] font-medium text-[#A3ACB3] mt-0.5">
                                  {lang === 'ar' ? dish.nameDe : dish.nameAr}
                                </p>
                                <p className="mt-1.5 text-[13px] text-[#A3ACB3] leading-relaxed">
                                  {lang === 'ar' ? dish.descAr : dish.descDe}
                                </p>
                                {dish.allergens && (
                                  <p className="mt-1 text-[11px] text-[#A3ACB3]/80">
                                    Allergene: {dish.allergens}
                                  </p>
                                )}
                              </div>
                            </div>

                            <MenuCardAction
                              dish={dish}
                              lang={lang}
                              selectedVariant={activeVariant}
                              onSelectVariant={(variant) => handleSelectVariant(dish.id, variant)}
                              qty={qty}
                              onAdd={handleAddToCart}
                              onUpdateQty={handleUpdateQty}
                            />
                          </article>
                        );
                      })}
                    </div>
                  </div>
                ))}
            </div>
          )}
        </section>

        {/* Section 3: Catering & Events */}
        <section id="catering" className="bg-[#14171A] border-y border-[#262B31] py-12">
          <div className="max-w-[1280px] mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-6 space-y-4">
              <p className="text-[13px] font-bold text-[#FF8000]">
                {lang === 'ar'
                  ? 'أعياد ميلاد · حفلات زفاف · اجتماعات عائلية'
                  : 'Geburtstag · Hochzeit · Familienfeier'}
              </p>
              <h2 className="font-display text-[26px] sm:text-[32px] font-extrabold text-[#F4F5F6] leading-tight [text-wrap:balance]">
                {lang === 'ar'
                  ? 'خدمة البوفيه والضيافة الفاخرة لمناسباتكم الخاصة'
                  : 'Kairos Grill Catering — Frisch, hausgemacht & mit Liebe für Ihre Feier'}
              </h2>
              <p className="text-[14px] text-[#A3ACB3] leading-relaxed">
                {lang === 'ar'
                  ? 'نجهز لكم صواني الكبة المنزلية، سلطة التبولة الطازجة، البيدا، المناقيش المشكلة، المشاوي والحلويات حسب عدد ضيوفكم في روستوك وما حولها.'
                  : 'Kommen Sie vorbei oder bestellen Sie für Ihre nächste Feier: Hausgemachte Kibbeh, frischer Taboulé-Salat, leckere Pide, Grillspieße und Desserts individuell zusammengestellt.'}
              </p>

              <div className="pt-2 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    const cateringDish = liveMenu.find((d) => d.id === 'catering-party-platte');
                    if (cateringDish) {
                      handleAddToCart(cateringDish);
                      setIsCartOpen(true);
                    }
                  }}
                  className="h-11 px-5 rounded-[12px] bg-[#FF8000] hover:bg-[#E67300] text-white text-[13px] font-bold transition-colors"
                >
                  {lang === 'ar' ? 'إضافة باقة الضيافة للسلة' : 'Party-Platte in den Warenkorb'}
                </button>
                <a
                  href={directCateringWhatsAppUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-11 px-5 rounded-[12px] bg-[#1C2024] hover:bg-[#23282D] border border-[#262B31] text-[#F4F5F6] text-[13px] font-bold inline-flex items-center gap-2 transition-colors"
                >
                  <MessageCircle className="w-4 h-4 text-[#4ADE80]" />
                  <span>{lang === 'ar' ? 'استفسار مباشر عبر واتساب' : 'Catering per WhatsApp anfragen'}</span>
                </a>
              </div>
            </div>

            <div className="lg:col-span-6 grid grid-cols-2 gap-3.5">
              <div className="col-span-2 aspect-[16/9] rounded-[12px] overflow-hidden border border-[#262B31] shadow-md">
                <CroppedPhoto
                  src={KAIROS_ASSETS.cateringHero}
                  alt="Kairos Grill Catering Collage"
                  cropPosition="50% 43%"
                  cropScale={1.52}
                  className="w-full h-full"
                />
              </div>
              <div className="aspect-[4/3] rounded-[12px] overflow-hidden border border-[#262B31] shadow-sm">
                <CroppedPhoto
                  src={KAIROS_ASSETS.buffetInterior}
                  alt="Kairos Grill Buffet"
                  cropPosition="50% 43%"
                  cropScale={1.5}
                  className="w-full h-full"
                />
              </div>
              <div className="aspect-[4/3] rounded-[12px] overflow-hidden border border-[#262B31] shadow-sm">
                <CroppedPhoto
                  src={KAIROS_ASSETS.collageGrill}
                  alt="Kairos Grill Spezialitäten"
                  cropPosition="50% 45%"
                  cropScale={1.5}
                  className="w-full h-full"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Section 4: Contact & Hours */}
        <section id="contact" className="max-w-[1280px] mx-auto px-4 sm:px-6 py-12">
          <div className="bg-[#14171A] rounded-[16px] p-6 sm:p-8 border border-[#262B31] shadow-[0_8px_28px_rgba(0,0,0,0.4)] grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-5">
              <div className="aspect-[16/9] rounded-[12px] overflow-hidden border border-[#262B31]">
                <CroppedPhoto
                  src={KAIROS_ASSETS.contactCard}
                  alt="Kairos Grill Kontakt & Öffnungszeiten"
                  cropPosition="50% 37%"
                  cropScale={1.75}
                  className="w-full h-full"
                />
              </div>
            </div>

            <div className="lg:col-span-7 space-y-5">
              <div>
                <h2 className="font-display text-[22px] sm:text-[26px] font-extrabold text-[#F4F5F6]">
                  {lang === 'ar'
                    ? 'ساعات العمل، الموقع والتوصيل'
                    : 'Standort, Öffnungszeiten & Kontakt'}
                </h2>
                <p className="text-[14px] text-[#A3ACB3] mt-1">
                  Lieferservice Kairos Grill · {KAIROS_INFO.address}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-[13px]">
                <div className="p-4 rounded-[12px] bg-[#1C2024] border border-[#262B31]">
                  <p className="font-bold text-[#F4F5F6] mb-1">
                    {lang === 'ar' ? 'أوقات الدوام' : 'Öffnungszeiten'}
                  </p>
                  <p className="text-[#A3ACB3] tabular-nums">
                    {lang === 'ar' ? KAIROS_INFO.hoursWeekdayAr : KAIROS_INFO.hoursWeekdayDe}
                  </p>
                  <p className="text-[#A3ACB3] tabular-nums mt-0.5">
                    {lang === 'ar' ? KAIROS_INFO.hoursWeekendAr : KAIROS_INFO.hoursWeekendDe}
                  </p>
                </div>

                <div className="p-4 rounded-[12px] bg-[#1C2024] border border-[#262B31]">
                  <p className="font-bold text-[#F4F5F6] mb-1">
                    {lang === 'ar' ? 'الهاتف والواتساب المباشر' : 'Telefon & WhatsApp'}
                  </p>
                  <a
                    href={`tel:${KAIROS_INFO.phoneDisplay}`}
                    className="block font-bold text-[#FF8000] text-[16px] tabular-nums hover:underline"
                  >
                    {KAIROS_INFO.phoneDisplay}
                  </a>
                  <p className="text-[12px] text-[#A3ACB3] mt-0.5">
                    {lang === 'ar'
                      ? 'تصل الطلبات لتابلت المطعم وعبر واتساب على هذا الرقم'
                      : 'Bestellungen gehen ans Tablet & per WhatsApp ein'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setIsManagementOpen(true)}
                  className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-[12px] bg-[#1C2024] hover:bg-[#23282D] text-[#F4F5F6] border border-[#262B31] font-display font-bold text-[13px] transition-colors whitespace-nowrap shrink-0"
                >
                  <MessageSquareWarning className="w-4 h-4 text-[#FF8000]" />
                  <span>
                    {lang === 'ar' ? 'الشكاوي والملاحظات' : 'Beschwerden & Feedback'}
                  </span>
                </button>
                <a
                  href={KAIROS_INFO.facebookUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-[12px] bg-[#1877F2]/15 hover:bg-[#1877F2]/25 text-[#60A5FA] border border-[#1877F2]/35 font-display font-bold text-[13px] transition-colors whitespace-nowrap shrink-0"
                >
                  <svg
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                    className="w-4 h-4 fill-current shrink-0"
                  >
                    <path d="M22 12c0-5.52-4.48-10-10-10S2 6.48 2 12c0 4.99 3.66 9.13 8.44 9.88v-6.99H7.9v-2.89h2.54V9.8c0-2.5 1.49-3.89 3.77-3.89 1.09 0 2.24.2 2.24.2v2.46h-1.26c-1.24 0-1.63.77-1.63 1.56v1.87h2.78l-.44 2.89h-2.34v6.99C18.34 21.13 22 16.99 22 12z" />
                  </svg>
                  <span>
                    {lang === 'ar'
                      ? 'العروض الدائمة على فيسبوك'
                      : 'Angebote auf Facebook'}
                  </span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Clean Minimal Footer */}
      <footer className="bg-[#14171A] border-t border-[#262B31] py-6 pb-20 md:pb-6">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-[12px] text-[#A3ACB3]">
          <p>
            © {new Date().getFullYear()} Kairos Grill · {KAIROS_INFO.address}
          </p>
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={() => setIsManagementOpen(true)}
              className="inline-flex items-center gap-1.5 font-semibold text-[#F4F5F6] hover:text-[#FF8000] transition-colors"
            >
              <MessageSquareWarning className="w-3.5 h-3.5 text-[#FF8000]" />
              <span>
                {lang === 'ar' ? 'الشكاوي والملاحظات' : 'Beschwerden & Feedback'}
              </span>
            </button>
            <span aria-hidden="true">·</span>
            <a
              href={KAIROS_INFO.facebookUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 font-semibold text-[#60A5FA] hover:underline"
            >
              <span>
                {lang === 'ar' ? 'فيسبوك (العروض الدائمة)' : 'Facebook · Dauerangebote'}
              </span>
              <ExternalLink className="w-3 h-3" />
            </a>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => setIsDatenschutzOpen(true)}
              className="inline-flex items-center gap-1.5 font-semibold text-[#F4F5F6] hover:text-[#FF8000] transition-colors whitespace-nowrap"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#FF8000]" />
              <span>
                {lang === 'ar' ? 'سياسة الخصوصية (Datenschutz)' : 'Datenschutz'}
              </span>
            </button>
            <span aria-hidden="true">·</span>
            <p className="tabular-nums">
              Telefon & WhatsApp: {KAIROS_INFO.phoneDisplay}
            </p>
          </div>
        </div>
      </footer>

      {/* Mobile Sticky Bottom Cart Bar (when items > 0) */}
      {cartCount > 0 && (
        <div className="md:hidden fixed bottom-0 left-0 right-0 z-40 p-3 bg-[#14171A]/95 backdrop-blur-md border-t border-[#262B31]">
          <button
            type="button"
            onClick={() => setIsCartOpen(true)}
            className="w-full h-12 px-4 rounded-[12px] bg-[#FF8000] hover:bg-[#E67300] text-white font-display font-bold text-[14px] flex items-center justify-between shadow-[0_8px_20px_rgba(255,128,0,0.3)]"
          >
            <span className="flex items-center gap-2">
              <ShoppingBag className="w-4 h-4" />
              <span>
                {lang === 'ar' ? `عرض السلة (${cartCount})` : `Warenkorb ansehen (${cartCount})`}
              </span>
            </span>
            <span className="tabular-nums">{formatEuro(cartItemsWithTax)}</span>
          </button>
        </div>
      )}

      {/* Drawers & Modals */}
      <CartDrawer
        isOpen={isCartOpen}
        onClose={() => setIsCartOpen(false)}
        cart={cart}
        onUpdateQty={handleUpdateQty}
        onClearCart={() => setCart([])}
        onOrderCreated={(orderId) => {
          localStorage.setItem('kairos_active_order_id', orderId);
          setActiveOrderId(orderId);
        }}
        onOpenDatenschutz={() => setIsDatenschutzOpen(true)}
        defaultCustomerName={authSession.user?.displayName || ''}
        defaultCustomerEmail={authSession.user?.email || ''}
        lang={lang}
      />

      <ManagementModal
        isOpen={isManagementOpen}
        onClose={() => setIsManagementOpen(false)}
        lang={lang}
        defaultCustomerName={authSession.user?.displayName || ''}
      />

      <DatenschutzModal
        isOpen={isDatenschutzOpen}
        onClose={() => setIsDatenschutzOpen(false)}
      />

      {/* Account Sign-In & Email Verification Modal */}
      {isAuthModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label={lang === 'ar' ? 'تسجيل الدخول' : 'Anmelden'}
        >
          <div className="w-full max-w-sm bg-[#14171A] border border-[#262B31] rounded-[16px] shadow-2xl overflow-hidden text-[#F4F5F6] my-auto">
            <div className="px-5 py-4 border-b border-[#262B31] flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-[12px] bg-[#FF8000]/15 text-[#FF8000] flex items-center justify-center">
                  {authSession.user && !authSession.user.emailVerified ? (
                    <Mail className="w-4 h-4" />
                  ) : (
                    <LogIn className="w-4 h-4" />
                  )}
                </div>
                <div>
                  <h2 className="font-display text-[16px] font-bold">
                    {authSession.user && !authSession.user.emailVerified
                      ? lang === 'ar'
                        ? 'تأكيد البريد الإلكتروني'
                        : 'E-Mail bestätigen'
                      : lang === 'ar'
                        ? 'تسجيل الدخول'
                        : 'Anmelden'}
                  </h2>
                  <p className="text-[11px] text-[#A3ACB3]">Kairos Grill Rostock</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsAuthModalOpen(false)}
                aria-label="Close"
                className="w-9 h-9 rounded-[10px] text-[#A3ACB3] hover:text-[#F4F5F6] hover:bg-[#1C2024] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {authNotice && (
                <div className="p-3 rounded-[10px] bg-[#22C55E]/15 border border-[#22C55E]/35 text-[12px] text-[#4ADE80] font-semibold leading-relaxed">
                  {authNotice}
                </div>
              )}

              {authError && (
                <div className="p-3 rounded-[10px] bg-red-500/15 border border-red-500/35 text-[12px] text-red-300 font-semibold leading-relaxed">
                  {authError}
                </div>
              )}

              {authSession.user && !authSession.user.emailVerified ? (
                <div className="space-y-3">
                  <p className="text-[13px] text-[#A3ACB3] leading-relaxed">
                    {lang === 'ar'
                      ? 'أرسلنا رابط تفعيل إلى بريدك الإلكتروني. افتح الرسالة (وتحقق من مجلد Spam / Junk أيضاً) واضغط الرابط، ثم اضغط الزر بالأسفل:'
                      : 'Bitte öffnen Sie den Bestätigungslink in Ihrem Postfach (auch Spam/Junk prüfen) und tippen Sie anschließend unten auf den Button:'}
                  </p>
                  <div className="p-3 rounded-[12px] bg-[#1C2024] border border-[#FF8000]/40 text-center">
                    <p className="text-[13px] font-bold text-[#FF8000] break-all" dir="ltr">
                      {authSession.user.email}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCheckEmailVerified()}
                    disabled={authBusy}
                    className="w-full h-12 px-4 rounded-[12px] bg-[#FF8000] hover:bg-[#E67300] disabled:opacity-60 text-white font-display font-bold text-[14px] flex items-center justify-center gap-2 transition-colors"
                  >
                    <RefreshCw className={`w-4 h-4 ${authBusy ? 'animate-spin' : ''}`} />
                    <span>
                      {lang === 'ar'
                        ? 'تحققت من الإيميل — متابعة'
                        : 'Bestätigung prüfen & weiter'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSendVerificationEmail()}
                    disabled={authBusy}
                    className="w-full h-10 px-4 rounded-[12px] bg-[#1C2024] hover:bg-[#23282D] disabled:opacity-60 border border-[#262B31] text-[12px] font-bold text-[#F4F5F6] flex items-center justify-center gap-2 transition-colors"
                  >
                    <Mail className="w-3.5 h-3.5 text-[#FF8000]" />
                    <span>
                      {lang === 'ar'
                        ? 'إعادة إرسال رابط التفعيل'
                        : 'Bestätigungslink erneut senden'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void handleSignOut();
                      setIsAuthModalOpen(false);
                    }}
                    className="w-full h-10 rounded-[12px] bg-[#1C2024] hover:bg-[#23282D] border border-[#262B31] text-[12px] font-bold text-[#A3ACB3] hover:text-[#F4F5F6] transition-colors"
                  >
                    {lang === 'ar' ? 'تسجيل الخروج' : 'Abmelden'}
                  </button>
                </div>
              ) : (
                <>
                  <p className="text-[12.5px] text-[#A3ACB3] leading-relaxed">
                    {lang === 'ar'
                      ? 'للإدارة والمشرفين أو الزبائن: يمكنك الدخول بالبريد الإلكتروني وكلمة المرور (Yahoo / Gmail / غيره) أو بحساب Google، أو المتابعة كزائر.'
                      : 'Mit E-Mail & Passwort oder Google anmelden — oder einfach als Gast bestellen.'}
                  </p>

                  <EmailPasswordAuthForm
                    lang={lang}
                    busy={authBusy}
                    setBusy={setAuthBusy}
                    onError={setAuthError}
                    onNotice={setAuthNotice}
                    onAuthenticated={(user) => {
                      if (user.emailVerified) {
                        setIsAuthModalOpen(false);
                      }
                    }}
                  />

                  <div className="flex items-center gap-3">
                    <span className="flex-1 h-px bg-[#262B31]" />
                    <span className="text-[11px] font-bold text-[#A3ACB3]">
                      {lang === 'ar' ? 'أو' : 'oder'}
                    </span>
                    <span className="flex-1 h-px bg-[#262B31]" />
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleGoogleLogin()}
                    disabled={authBusy}
                    className="w-full h-11 px-4 rounded-[12px] bg-[#1C2024] hover:bg-[#23282D] disabled:opacity-60 border border-[#262B31] text-[#F4F5F6] font-display font-bold text-[13px] flex items-center justify-center gap-2 transition-colors"
                  >
                    <LogIn className="w-4 h-4 text-[#FF8000]" />
                    <span>
                      {lang === 'ar'
                        ? 'المتابعة بحساب Google'
                        : 'Mit Google fortfahren'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsAuthModalOpen(false)}
                    className="w-full h-10 rounded-[12px] bg-[#1C2024] hover:bg-[#23282D] border border-[#262B31] text-[12px] font-bold text-[#A3ACB3] hover:text-[#F4F5F6] transition-colors"
                  >
                    {lang === 'ar' ? 'المتابعة كزائر' : 'Als Gast fortfahren'}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      <IntroVideoModal
        isOpen={showIntroVideo}
        onClose={handleCloseIntroVideo}
        lang={lang}
        campaign={promoCampaigns.find((p) => p.showOnStartup) ?? null}
      />

      <OfflineIndicator lang={lang} />
    </div>
  );
}
