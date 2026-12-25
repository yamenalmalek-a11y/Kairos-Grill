import { FormEvent, useEffect, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  ArrowLeft,
  Bell,
  BellOff,
  Check,
  ChefHat,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  LayoutGrid,
  Lock,
  LogIn,
  LogOut,
  Mail,
  MapPin,
  Megaphone,
  MessageCircle,
  MessageSquareWarning,
  PauseCircle,
  Phone,
  PlayCircle,
  Printer,
  RefreshCw,
  Settings,
  ShieldCheck,
  Smartphone,
  Store,
  Trash2,
  Truck,
  UserPlus,
  Users,
  UtensilsCrossed,
  X,
  XCircle,
} from 'lucide-react';
import { wakeFirestoreConnection } from '@/src/firebase';
import { DEFAULT_GROSS_MENU, KAIROS_ASSETS, formatEuro } from '@/src/data/kairosData';
import { usePWAInstall } from '@/src/hooks/usePWAInstall';
import {
  StaffRole,
  SupervisorRecord,
  addSupervisor,
  formatAuthErrorMessage,
  getAuthErrorCode,
  provisionSupervisorAuthAccount,
  refreshCurrentUserAuthSession,
  removeSupervisor,
  sendVerificationEmailToCurrentUser,
  signInWithGoogleAccount,
  signOutAccount,
  subscribeAuthSession,
  subscribeSupervisors,
  toggleSupervisorActive,
} from '@/src/services/kairosAuth';
import {
  ComplaintCategory,
  ComplaintRecord,
  ComplaintStatus,
  CustomerContactRecord,
  MenuItemOverrideRecord,
  OrderRecord,
  OrderStatus,
  PromoCampaignRecord,
  applyMenuOverrides,
  deleteOrderRecord,
  fetchKitchenVault,
  initializeKitchenVault,
  rotateKitchenPin,
  subscribeAdminComplaints,
  subscribeAdminCustomerContacts,
  subscribeAdminOrders,
  subscribeAdminPromoCampaigns,
  subscribeMenuItems,
  updateComplaintStatus,
  updateOrderStatus,
  verifyAndUnlockKitchenVault,
} from '@/src/services/kairosFirebase';
import {
  UnlockedKitchenCredentials,
  importCredentialsFromJwk,
} from '@/src/utils/kitchenCrypto';
import {
  isTabletAudioLocked,
  playNewOrderBell,
  unlockTabletAudio,
} from '@/src/utils/soundAlert';
import { ReceiptPaperWidth } from '@/src/utils/thermalPrinter';
import {
  ThermalReceiptModal,
  ThermalReceiptSlip,
} from '@/src/components/ThermalReceiptModal';
import { AdminPromotionsSection } from '@/src/components/AdminPromotionsSection';
import { AdminMenuSection } from '@/src/components/AdminMenuSection';
import { EmailPasswordAuthForm } from '@/src/components/EmailPasswordAuthForm';

interface AdminDashboardProps {
  lang: 'ar' | 'de';
  onChangeLang: (lang: 'ar' | 'de') => void;
  onExitAdmin: () => void;
}

type LauncherSection =
  | 'launcher'
  | 'orders'
  | 'menu'
  | 'complaints'
  | 'promotions'
  | 'supervisors'
  | 'settings';

const STORAGE_KEY = 'kairos_tablet_creds_v1';

const STATUS_LABELS: Record<OrderStatus, { ar: string; de: string; tone: string }> = {
  pending: {
    ar: 'طلب جديد — بانتظار الاستلام',
    de: 'Neu — Warten auf Annahme',
    tone: 'text-[#FF8000] bg-[#FF8000]/15',
  },
  accepted: {
    ar: 'تم استلام الطلب',
    de: 'Angenommen',
    tone: 'text-[#4ADE80] bg-[#22C55E]/15',
  },
  preparing: {
    ar: 'جاري التحضير',
    de: 'In Zubereitung',
    tone: 'text-[#60A5FA] bg-[#2563EB]/20',
  },
  delivering: {
    ar: 'خرج للتوصيل',
    de: 'Unterwegs',
    tone: 'text-[#C084FC] bg-[#7C3AED]/20',
  },
  completed: {
    ar: 'تم التسليم',
    de: 'Abgeschlossen',
    tone: 'text-[#A3ACB3] bg-[#1C2024]',
  },
  cancelled: {
    ar: 'ملغي',
    de: 'Storniert',
    tone: 'text-red-400 bg-red-500/15',
  },
};

const COMPLAINT_STATUS_LABELS: Record<ComplaintStatus, { ar: string; de: string; tone: string }> = {
  new: {
    ar: 'شكوى جديدة',
    de: 'Neu',
    tone: 'text-[#FF8000] bg-[#FF8000]/15',
  },
  reviewed: {
    ar: 'قيد المراجعة',
    de: 'In Bearbeitung',
    tone: 'text-[#60A5FA] bg-[#2563EB]/20',
  },
  resolved: {
    ar: 'تمت المعالجة',
    de: 'Gelöst',
    tone: 'text-[#4ADE80] bg-[#22C55E]/15',
  },
};

const COMPLAINT_CATEGORY_LABELS: Record<ComplaintCategory, { ar: string; de: string }> = {
  delivery_delay: { ar: 'تأخير في التوصيل', de: 'Lieferverzögerung' },
  food_quality: { ar: 'جودة الطعام', de: 'Qualität des Essens' },
  missing_item: { ar: 'نقص أو خطأ في الطلب', de: 'Fehlender / falscher Artikel' },
  service: { ar: 'الخدمة والتوصيل', de: 'Service & Lieferung' },
  other: { ar: 'ملاحظة عامة', de: 'Sonstiges' },
};

function formatCustomerWhatsAppReply(
  phone: string,
  orderNumber: string,
  status: OrderStatus
): string {
  const digits = phone.replace(/[^\d]/g, '');
  let intl = digits;
  if (digits.startsWith('00')) {
    intl = digits.slice(2);
  } else if (digits.startsWith('0')) {
    intl = `49${digits.slice(1)}`;
  }
  const msg =
    status === 'accepted' || status === 'preparing'
      ? `مرحباً من مطعم Kairos Grill 🍽️\nتم استلام طلبكم رقم *#${orderNumber}* بنجاح وجاري تحضيره الآن!`
      : status === 'delivering'
        ? `مرحباً من مطعم Kairos Grill 🚗\nطلبكم رقم *#${orderNumber}* خرج للتوصيل الآن وهو في الطريق إليكم!`
        : `مرحباً من مطعم Kairos Grill\nبخصوص طلبكم رقم *#${orderNumber}*`;
  return `https://wa.me/${intl}?text=${encodeURIComponent(msg)}`;
}

export function AdminDashboard({
  lang,
  onChangeLang,
  onExitAdmin,
}: AdminDashboardProps) {
  const [authState, setAuthState] = useState<{
    ready: boolean;
    user: User | null;
    role: StaffRole;
  }>({ ready: false, user: null, role: 'guest' });
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [vaultChecking, setVaultChecking] = useState(true);
  const [vaultExists, setVaultExists] = useState(false);
  const [credentials, setCredentials] = useState<UnlockedKitchenCredentials | null>(null);

  const [pinInput, setPinInput] = useState('');
  const [pinConfirm, setPinConfirm] = useState('');
  const [rememberTablet, setRememberTablet] = useState(true);
  const [pinError, setPinError] = useState<string | null>(null);
  const [submittingPin, setSubmittingPin] = useState(false);

  const [newPin, setNewPin] = useState('');
  const [newPinConfirm, setNewPinConfirm] = useState('');
  const [pinRotateStatus, setPinRotateStatus] = useState<{
    text: string;
    isError: boolean;
  } | null>(null);
  const [isRotatingPin, setIsRotatingPin] = useState(false);

  const [activeSection, setActiveSection] = useState<LauncherSection>('launcher');
  const [orderFilter, setOrderFilter] = useState<'all' | OrderStatus>('all');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [repeatRingPending, setRepeatRingPending] = useState(true);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [complaints, setComplaints] = useState<ComplaintRecord[]>([]);
  const [customerContacts, setCustomerContacts] = useState<CustomerContactRecord[]>([]);
  const [promoCampaigns, setPromoCampaigns] = useState<PromoCampaignRecord[]>([]);
  const [menuOverrides, setMenuOverrides] = useState<MenuItemOverrideRecord[]>([]);
  const [supervisors, setSupervisors] = useState<SupervisorRecord[]>([]);
  const [updatingOrderId, setUpdatingOrderId] = useState<string | null>(null);
  const [updatingComplaintId, setUpdatingComplaintId] = useState<string | null>(null);
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [printOrder, setPrintOrder] = useState<OrderRecord | null>(null);
  const [paperWidth, setPaperWidth] = useState<ReceiptPaperWidth>(() => {
    try {
      const saved = localStorage.getItem('kairos_pos_paper_width_v1');
      if (saved === '58mm' || saved === '80mm') {
        return saved;
      }
      if (typeof window !== 'undefined' && window.AndroidPrinter?.getPrinterCapabilitiesJson) {
        const caps = JSON.parse(window.AndroidPrinter.getPrinterCapabilitiesJson()) as {
          model?: string;
          sunmiDevice?: boolean;
        };
        const modelStr = (caps.model || '').toLowerCase();
        if (caps.sunmiDevice && modelStr.includes('plus')) {
          return '80mm';
        }
      }
    } catch {
      // Ignore storage / bridge parse failures
    }
    return '58mm';
  });
  const handleChangePaperWidth = (nextWidth: ReceiptPaperWidth) => {
    setPaperWidth(nextWidth);
    try {
      localStorage.setItem('kairos_pos_paper_width_v1', nextWidth);
    } catch {
      // Ignore storage failures
    }
  };
  const [showInstallGuide, setShowInstallGuide] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [confirmDeleteOrderId, setConfirmDeleteOrderId] = useState<string | null>(null);
  const [syncEpoch, setSyncEpoch] = useState(0);
  const [isSyncRefreshing, setIsSyncRefreshing] = useState(false);
  const [isAutoReconnecting, setIsAutoReconnecting] = useState(false);
  const [audioLocked, setAudioLocked] = useState(false);

  // Supervisor management state (Owner only)
  const [supEmail, setSupEmail] = useState('');
  const [supName, setSupName] = useState('');
  const [supPassword, setSupPassword] = useState('');
  const [showSupPassword, setShowSupPassword] = useState(false);
  const [supSubmitting, setSupSubmitting] = useState(false);
  const [supStatus, setSupStatus] = useState<{ text: string; isError: boolean } | null>(null);
  const [confirmRemoveSupId, setConfirmRemoveSupId] = useState<string | null>(null);
  const [pwSupId, setPwSupId] = useState<string | null>(null);
  const [pwDraft, setPwDraft] = useState('');
  const [showPwDraft, setShowPwDraft] = useState(false);
  const [pwBusy, setPwBusy] = useState(false);
  const [pwStatusById, setPwStatusById] = useState<
    Record<string, { text: string; isError: boolean }>
  >({});

  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const isStaffAuthorized = authState.role === 'owner' || authState.role === 'supervisor';
  const isOwner = authState.role === 'owner';

  const isDedicatedLauncherPage =
    typeof window !== 'undefined' && window.location.pathname.includes('admin.html');

  const handleInstallOnDevice = async () => {
    if (!isDedicatedLauncherPage && typeof window !== 'undefined') {
      window.location.href = '/admin.html';
      return;
    }
    if (isInstallable) {
      const accepted = await install();
      if (accepted) return;
    }
    setShowInstallGuide(true);
  };

  const triggerManualSync = () => {
    if (autoRetryTimerRef.current !== null) {
      window.clearTimeout(autoRetryTimerRef.current);
      autoRetryTimerRef.current = null;
    }
    autoRetryAttemptRef.current = 0;
    setIsAutoReconnecting(false);
    setSyncError(null);
    wakeFirestoreConnection();
    setIsSyncRefreshing(true);
    setSyncEpoch((prev) => prev + 1);
    window.setTimeout(() => {
      setIsSyncRefreshing(false);
    }, 650);
  };

  const initialOrdersLoadedRef = useRef(false);
  const seenOrderIdsRef = useRef<Set<string>>(new Set());
  const soundEnabledRef = useRef(soundEnabled);
  const langRef = useRef(lang);
  const hiddenSinceRef = useRef<number | null>(null);
  const autoRetryTimerRef = useRef<number | null>(null);
  const autoRetryAttemptRef = useRef(0);
  const hasSyncErrorRef = useRef(false);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    langRef.current = lang;
  }, [lang]);

  // Subscribe to Firebase Auth state & verify Owner / Supervisor role
  useEffect(() => {
    const unsub = subscribeAuthSession(
      (next) => {
        setAuthState(next);
        if (next.role !== 'owner' && next.role !== 'supervisor') {
          setOrders([]);
          setComplaints([]);
          setCustomerContacts([]);
          setPromoCampaigns([]);
          setSupervisors([]);
          initialOrdersLoadedRef.current = false;
          seenOrderIdsRef.current.clear();
        }
      },
      (redirectErr) => {
        setAuthError(formatAuthErrorMessage(redirectErr, langRef.current));
      }
    );
    return unsub;
  }, []);

  // Restore saved tablet E2EE credentials & check vault status once staff is authenticated
  useEffect(() => {
    if (!authState.ready) return;
    if (!isStaffAuthorized) {
      setVaultChecking(false);
      return;
    }

    let cancelled = false;
    setVaultChecking(true);

    async function initVault() {
      try {
        const storedRaw =
          localStorage.getItem(STORAGE_KEY) || sessionStorage.getItem(STORAGE_KEY);
        const vault = await fetchKitchenVault();
        if (cancelled) return;
        setVaultExists(Boolean(vault));

        if (vault && storedRaw) {
          try {
            const parsed = JSON.parse(storedRaw) as {
              privateKeyJwk: JsonWebKey;
              adminWriteSecret: string;
            };
            if (parsed.privateKeyJwk && parsed.adminWriteSecret) {
              const creds = await importCredentialsFromJwk(
                parsed.privateKeyJwk,
                parsed.adminWriteSecret
              );
              if (!cancelled) {
                setCredentials(creds);
              }
            }
          } catch {
            localStorage.removeItem(STORAGE_KEY);
            sessionStorage.removeItem(STORAGE_KEY);
          }
        }
      } finally {
        if (!cancelled) {
          setVaultChecking(false);
        }
      }
    }

    void initVault();
    return () => {
      cancelled = true;
    };
  }, [authState.ready, isStaffAuthorized]);

  // Keep shop handheld/tablet screen awake while unlocked & re-acquire after sleep
  useEffect(() => {
    if (
      !isStaffAuthorized ||
      !credentials ||
      typeof navigator === 'undefined' ||
      !('wakeLock' in navigator)
    ) {
      return;
    }
    let sentinel: { release: () => Promise<void> } | null = null;
    const req = async () => {
      try {
        const nav = navigator as unknown as {
          wakeLock?: { request: (type: string) => Promise<{ release: () => Promise<void> }> };
        };
        if (nav.wakeLock && document.visibilityState === 'visible') {
          sentinel = await nav.wakeLock.request('screen');
        }
      } catch {
        // Ignore if battery saver / unsupported
      }
    };
    const handleVisibilityWake = () => {
      if (document.visibilityState === 'visible') {
        void req();
      }
    };
    void req();
    document.addEventListener('visibilitychange', handleVisibilityWake);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityWake);
      if (sentinel) {
        void sentinel.release().catch(() => {});
      }
    };
  }, [isStaffAuthorized, credentials]);

  // Auto-unlock browser audio on first tap & auto-reconnect Firestore after sleep/network drop
  useEffect(() => {
    if (!isStaffAuthorized || !credentials || typeof window === 'undefined') return;

    setAudioLocked(isTabletAudioLocked());

    const handleFirstInteraction = () => {
      unlockTabletAudio();
      window.setTimeout(() => {
        setAudioLocked(isTabletAudioLocked());
      }, 120);
    };

    const handleOnlineReconnect = () => {
      autoRetryAttemptRef.current = 0;
      setSyncError(null);
      hasSyncErrorRef.current = false;
      setIsAutoReconnecting(false);
      wakeFirestoreConnection();
      setSyncEpoch((prev) => prev + 1);
    };

    const handleVisibilityReconnect = () => {
      if (document.visibilityState === 'hidden') {
        hiddenSinceRef.current = Date.now();
        return;
      }
      if (document.visibilityState === 'visible') {
        wakeFirestoreConnection();
        const hiddenDuration = hiddenSinceRef.current ? Date.now() - hiddenSinceRef.current : 0;
        hiddenSinceRef.current = null;
        if (hiddenDuration >= 3000 || hasSyncErrorRef.current) {
          setSyncEpoch((prev) => prev + 1);
        }
      }
    };

    const handleWindowFocus = () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      wakeFirestoreConnection();
      if (hasSyncErrorRef.current) {
        setSyncEpoch((prev) => prev + 1);
      }
    };

    // Lightweight 30s keep-alive (no extra Firestore reads; keeps long-polling alive on POS/mobile)
    const keepAliveInterval = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      wakeFirestoreConnection();
      if (hasSyncErrorRef.current && autoRetryTimerRef.current === null) {
        setSyncEpoch((prev) => prev + 1);
      }
    }, 30000);

    window.addEventListener('pointerdown', handleFirstInteraction, { passive: true });
    window.addEventListener('touchstart', handleFirstInteraction, { passive: true });
    window.addEventListener('keydown', handleFirstInteraction, { passive: true });
    window.addEventListener('online', handleOnlineReconnect);
    window.addEventListener('focus', handleWindowFocus);
    document.addEventListener('visibilitychange', handleVisibilityReconnect);

    return () => {
      window.clearInterval(keepAliveInterval);
      window.removeEventListener('pointerdown', handleFirstInteraction);
      window.removeEventListener('touchstart', handleFirstInteraction);
      window.removeEventListener('keydown', handleFirstInteraction);
      window.removeEventListener('online', handleOnlineReconnect);
      window.removeEventListener('focus', handleWindowFocus);
      document.removeEventListener('visibilitychange', handleVisibilityReconnect);
    };
  }, [isStaffAuthorized, credentials]);

  // Real-time Firestore subscriptions once authenticated & unlocked
  useEffect(() => {
    if (!isStaffAuthorized || !credentials) return;
    setSyncError(null);
    wakeFirestoreConnection();

    const unsubOrders = subscribeAdminOrders(
      credentials.privateKey,
      (incomingOrders) => {
        if (autoRetryTimerRef.current !== null) {
          window.clearTimeout(autoRetryTimerRef.current);
          autoRetryTimerRef.current = null;
        }
        autoRetryAttemptRef.current = 0;
        hasSyncErrorRef.current = false;
        setIsAutoReconnecting(false);
        setSyncError(null);
        const currentLang = langRef.current;
        const isSoundOn = soundEnabledRef.current;
        if (!initialOrdersLoadedRef.current) {
          incomingOrders.forEach((o) => seenOrderIdsRef.current.add(o.id));
          initialOrdersLoadedRef.current = true;
        } else {
          const hasBrandNewPending = incomingOrders.some(
            (o) => o.status === 'pending' && !seenOrderIdsRef.current.has(o.id)
          );
          incomingOrders.forEach((o) => seenOrderIdsRef.current.add(o.id));
          if (hasBrandNewPending) {
            setActiveSection('orders');
            if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
              try {
                navigator.vibrate([350, 120, 350, 120, 450]);
              } catch {
                // Ignore unsupported vibrate
              }
            }
            if (isSoundOn) {
              playNewOrderBell();
              setAudioLocked(isTabletAudioLocked());
              if (
                typeof window !== 'undefined' &&
                'Notification' in window &&
                Notification.permission === 'granted'
              ) {
                try {
                  new Notification('Kairos Grill · Neue Bestellung!', {
                    body:
                      currentLang === 'ar'
                        ? 'وصل طلب جديد إلى شاشة المطعم الآن'
                        : 'Eine neue Bestellung ist soeben eingegangen.',
                    icon: '/pwa-192x192.png',
                  });
                } catch {
                  // Ignore mobile notification fallback
                }
              }
            }
          }
        }
        setOrders(incomingOrders);
      },
      (err) => {
        hasSyncErrorRef.current = true;
        setSyncError(err.message);
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          setIsAutoReconnecting(false);
          return;
        }
        if (autoRetryTimerRef.current === null) {
          const delayMs = Math.min(20000, 3000 * Math.pow(2, autoRetryAttemptRef.current));
          autoRetryAttemptRef.current = Math.min(autoRetryAttemptRef.current + 1, 4);
          setIsAutoReconnecting(true);
          autoRetryTimerRef.current = window.setTimeout(() => {
            autoRetryTimerRef.current = null;
            wakeFirestoreConnection();
            setSyncEpoch((prev) => prev + 1);
          }, delayMs);
        }
      }
    );

    const unsubComplaints = subscribeAdminComplaints(
      credentials.privateKey,
      (incomingComplaints) => {
        setComplaints(incomingComplaints);
      },
      () => {
        // Keep complaints retry silent when orders stream is active
      }
    );

    const unsubContacts = subscribeAdminCustomerContacts(
      credentials.privateKey,
      (incomingContacts) => {
        setCustomerContacts(incomingContacts);
      },
      () => {}
    );

    const unsubPromos = subscribeAdminPromoCampaigns(
      (incomingPromos) => {
        setPromoCampaigns(incomingPromos);
      },
      () => {}
    );

    const unsubMenu = subscribeMenuItems(
      (incomingMenu) => {
        setMenuOverrides(incomingMenu);
      },
      () => {}
    );

    let unsubSupervisors = () => {};
    if (isOwner) {
      unsubSupervisors = subscribeSupervisors(
        (list) => setSupervisors(list),
        () => {}
      );
    }

    return () => {
      if (autoRetryTimerRef.current !== null) {
        window.clearTimeout(autoRetryTimerRef.current);
        autoRetryTimerRef.current = null;
      }
      unsubOrders();
      unsubComplaints();
      unsubContacts();
      unsubPromos();
      unsubMenu();
      unsubSupervisors();
    };
  }, [isStaffAuthorized, isOwner, credentials, syncEpoch]);

  // Continuous chime every 8 seconds while any order is unaccepted ('pending')
  const pendingCount = orders.filter((o) => o.status === 'pending').length;
  useEffect(() => {
    if (!isStaffAuthorized || !credentials || !soundEnabled || !repeatRingPending || pendingCount === 0) {
      return;
    }
    const timer = window.setInterval(() => {
      playNewOrderBell();
    }, 8000);
    return () => window.clearInterval(timer);
  }, [isStaffAuthorized, credentials, soundEnabled, repeatRingPending, pendingCount]);

  const handleGoogleAdminLogin = async () => {
    setAuthError(null);
    setAuthNotice(null);
    setAuthBusy(true);
    try {
      await signInWithGoogleAccount({ allowRedirectFallback: isDedicatedLauncherPage });
    } catch (err) {
      setAuthError(formatAuthErrorMessage(err, lang));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSwitchGoogleAccount = async () => {
    setAuthBusy(true);
    setAuthError(null);
    setAuthNotice(null);
    try {
      await signOutAccount();
      await signInWithGoogleAccount({ allowRedirectFallback: isDedicatedLauncherPage });
    } catch (err) {
      setAuthError(formatAuthErrorMessage(err, lang));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSendVerificationEmail = async () => {
    setAuthBusy(true);
    setAuthError(null);
    setAuthNotice(null);
    try {
      await sendVerificationEmailToCurrentUser();
      setAuthNotice(
        lang === 'ar'
          ? 'تم إرسال رابط التفعيل إلى بريدك الإلكتروني. افتح الرسالة (وتحقق من مجلد Spam/Junk أيضاً) واضغط الرابط ثم عد واضغط «تحققت من الإيميل».'
          : 'Bestätigungslink wurde gesendet. Bitte Postfach (auch Spam/Junk) prüfen, Link öffnen und danach auf „Bestätigung prüfen“ tippen.'
      );
    } catch (err) {
      setAuthError(formatAuthErrorMessage(err, lang));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleCheckEmailVerified = async () => {
    setAuthBusy(true);
    setAuthError(null);
    setAuthNotice(null);
    try {
      const refreshed = await refreshCurrentUserAuthSession();
      setAuthState({ ready: true, user: refreshed.user, role: refreshed.role });
      if (refreshed.user && !refreshed.user.emailVerified) {
        setAuthNotice(
          lang === 'ar'
            ? 'لم يتم تأكيد البريد الإلكتروني بعد. يرجى الضغط على رابط التفعيل المرسل إلى بريدك (وتحقق من Spam/Junk) ثم المحاولة مرة أخرى.'
            : 'Die E-Mail wurde noch nicht bestätigt. Bitte zuerst den Link in Ihrem Postfach öffnen (auch Spam/Junk prüfen).'
        );
      }
    } catch (err) {
      setAuthError(formatAuthErrorMessage(err, lang));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleFullSignOut = async () => {
    localStorage.removeItem(STORAGE_KEY);
    sessionStorage.removeItem(STORAGE_KEY);
    setCredentials(null);
    initialOrdersLoadedRef.current = false;
    seenOrderIdsRef.current.clear();
    await signOutAccount();
  };

  const persistCredentials = (creds: UnlockedKitchenCredentials, persistLongTerm: boolean) => {
    const serialized = JSON.stringify({
      privateKeyJwk: creds.privateKeyJwk,
      adminWriteSecret: creds.adminWriteSecret,
    });
    if (persistLongTerm) {
      localStorage.setItem(STORAGE_KEY, serialized);
      sessionStorage.removeItem(STORAGE_KEY);
    } else {
      sessionStorage.setItem(STORAGE_KEY, serialized);
      localStorage.removeItem(STORAGE_KEY);
    }
  };

  const handlePinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setPinError(null);
    unlockTabletAudio();

    const cleanPin = pinInput.trim();
    if (cleanPin.length < 4) {
      setPinError(
        lang === 'ar'
          ? 'يرجى إدخال رقم سري من 4 أرقام أو أحرف على الأقل.'
          : 'Bitte mindestens 4 Zeichen/Ziffern als PIN eingeben.'
      );
      return;
    }

    if (!vaultExists && cleanPin !== pinConfirm.trim()) {
      setPinError(
        lang === 'ar'
          ? 'الرقمان السريان غير متطابقين.'
          : 'Die beiden PIN-Eingaben stimmen nicht überein.'
      );
      return;
    }

    setSubmittingPin(true);
    try {
      const creds = vaultExists
        ? await verifyAndUnlockKitchenVault(cleanPin)
        : await initializeKitchenVault(cleanPin);

      setVaultExists(true);
      persistCredentials(creds, rememberTablet);
      setCredentials(creds);
      setPinInput('');
      setPinConfirm('');
      playNewOrderBell();

      if (
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'default'
      ) {
        void Notification.requestPermission().catch(() => {});
      }
    } catch {
      setPinError(
        vaultExists
          ? lang === 'ar'
            ? 'الرقم السري غير صحيح، حاول مرة أخرى.'
            : 'Falsche Admin-PIN. Bitte erneut versuchen.'
          : lang === 'ar'
            ? 'تعذر حفظ الرقم السري الآن، تحقق من الصلاحية أو الاتصال بالإنترنت.'
            : 'Einrichtung fehlgeschlagen. Bitte Berechtigung oder Internet prüfen.'
      );
    } finally {
      setSubmittingPin(false);
    }
  };

  const handleRotatePin = async (e: FormEvent) => {
    e.preventDefault();
    if (!credentials || !isOwner || isRotatingPin) return;
    setPinRotateStatus(null);

    if (newPin.trim().length < 4) {
      setPinRotateStatus({
        text:
          lang === 'ar'
            ? 'الرقم الجديد يجب أن يكون 4 خانات على الأقل'
            : 'Mindestens 4 Zeichen',
        isError: true,
      });
      return;
    }
    if (newPin.trim() !== newPinConfirm.trim()) {
      setPinRotateStatus({
        text: lang === 'ar' ? 'الرقمان غير متطابقين' : 'PINs stimmen nicht überein',
        isError: true,
      });
      return;
    }

    setIsRotatingPin(true);
    try {
      await rotateKitchenPin(credentials, newPin.trim());
      setPinRotateStatus({
        text:
          lang === 'ar'
            ? 'تم تغيير الرقم السري بنجاح! استخدم الرقم الجديد في المرات القادمة.'
            : 'Admin-PIN erfolgreich geändert!',
        isError: false,
      });
      setNewPin('');
      setNewPinConfirm('');
    } catch {
      setPinRotateStatus({
        text:
          lang === 'ar'
            ? 'تعذر تحديث الرقم السري، تحقق من الاتصال بالإنترنت.'
            : 'PIN konnte nicht geändert werden.',
        isError: true,
      });
    } finally {
      setIsRotatingPin(false);
    }
  };

  const handleLockTablet = () => {
    localStorage.removeItem(STORAGE_KEY);
    sessionStorage.removeItem(STORAGE_KEY);
    setCredentials(null);
    initialOrdersLoadedRef.current = false;
    seenOrderIdsRef.current.clear();
  };

  const handleAddSupervisor = async (e: FormEvent) => {
    e.preventDefault();
    if (!isOwner || supSubmitting) return;
    setSupStatus(null);

    if (supPassword.length < 6) {
      setSupStatus({
        text:
          lang === 'ar'
            ? 'يرجى تحديد كلمة مرور أو رقم سري من 6 خانات على الأقل للمشرف.'
            : 'Bitte ein Passwort mit mindestens 6 Zeichen festlegen.',
        isError: true,
      });
      return;
    }

    const cleanEmail = supEmail.trim().toLowerCase();
    setSupSubmitting(true);
    try {
      await addSupervisor({
        email: cleanEmail,
        displayName: supName,
      });
      try {
        const result = await provisionSupervisorAuthAccount(cleanEmail, supPassword);
        setSupEmail('');
        setSupName('');
        setSupPassword('');
        if (result === 'created') {
          setSupStatus({
            text:
              lang === 'ar'
                ? 'تمت إضافة المشرف وإنشاء حساب دخوله بالرقم السري الذي اخترته! أُرسل رابط تأكيد لمرة واحدة إلى بريده (Spam/Junk أيضاً)، وبعد الضغط عليه يدخل مباشرة بهذا الإيميل والرقم السري.'
                : 'Moderator hinzugefügt & Zugangskonto erstellt! Ein Bestätigungslink wurde gesendet; danach kann er sich direkt mit dieser E-Mail und dem Passwort anmelden.',
            isError: false,
          });
        } else if (result === 'created_no_email') {
          setSupStatus({
            text:
              lang === 'ar'
                ? 'تمت إضافة المشرف وإنشاء حساب دخوله بالرقم السري الذي اخترته. عند أول دخول له يمكنه الضغط على «إعادة إرسال رابط التفعيل» لتأكيد بريده.'
                : 'Moderator hinzugefügt & Zugangskonto erstellt. Bei der ersten Anmeldung kann er den Bestätigungslink erneut anfordern.',
            isError: false,
          });
        } else {
          setSupStatus({
            text:
              lang === 'ar'
                ? 'تمت إضافة المشرف وتفعيل صلاحيته، لكن هذا الإيميل مسجّل مسبقاً بكلمة مرور قديمة. إذا نسيها يمكنه استخدام «نسيت كلمة المرور؟» من شاشة الدخول.'
                : 'Moderator hinzugefügt. Diese E-Mail hat bereits ein Konto mit bestehendem Passwort („Passwort vergessen?“ nutzen, falls nötig).',
            isError: false,
          });
        }
      } catch (authErr) {
        const authCode = getAuthErrorCode(authErr);
        setSupStatus({
          text:
            authCode === 'auth/operation-not-allowed'
              ? lang === 'ar'
                ? 'تم حفظ المشرف في القائمة، لكن تسجيل الدخول بالإيميل/كلمة المرور غير مفعّل بعد في Firebase Console (Authentication → Sign-in method → فعّل Email/Password ثم Save).'
                : 'Moderator gespeichert, aber Email/Password ist in Firebase Console (Authentication → Sign-in method) noch nicht aktiviert.'
              : formatAuthErrorMessage(authErr, lang),
          isError: true,
        });
      }
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      setSupStatus({
        text:
          code === 'INVALID_EMAIL'
            ? lang === 'ar'
              ? 'يرجى كتابة بريد إلكتروني صحيح.'
              : 'Bitte eine gültige E-Mail-Adresse eingeben.'
            : code === 'OWNER_ALREADY_ADMIN'
              ? lang === 'ar'
                ? 'هذا هو إيميل المالك الرئيسي وهو مفعل بالفعل.'
                : 'Das ist bereits die Haupt-Admin-E-Mail.'
              : lang === 'ar'
                ? 'تعذر إضافة المشرف حالياً.'
                : 'Hinzufügen fehlgeschlagen.',
        isError: true,
      });
    } finally {
      setSupSubmitting(false);
    }
  };

  const handleProvisionExistingSupervisorPassword = async (sup: SupervisorRecord) => {
    if (!isOwner || pwBusy) return;
    if (pwDraft.length < 6) {
      setPwStatusById((prev) => ({
        ...prev,
        [sup.id]: {
          text:
            lang === 'ar'
              ? 'كلمة المرور / الرقم السري يجب أن يكون 6 خانات على الأقل.'
              : 'Mindestens 6 Zeichen erforderlich.',
          isError: true,
        },
      }));
      return;
    }
    setPwBusy(true);
    try {
      const result = await provisionSupervisorAuthAccount(sup.email, pwDraft);
      setPwDraft('');
      setPwSupId(null);
      setPwStatusById((prev) => ({
        ...prev,
        [sup.id]:
          result === 'created'
            ? {
                text:
                  lang === 'ar'
                    ? 'تم إنشاء حساب الدخول بالرقم السري الذي اخترته وإرسال رابط التأكيد لمرة واحدة إلى بريد المشرف (تحقق من Spam/Junk).'
                    : 'Zugangskonto erstellt & Bestätigungslink gesendet.',
                isError: false,
              }
            : result === 'created_no_email'
              ? {
                  text:
                    lang === 'ar'
                      ? 'تم إنشاء حساب الدخول بالرقم السري الذي اخترته. يمكن للمشرف طلب رابط التفعيل عند أول دخول.'
                      : 'Zugangskonto erstellt. Link kann beim ersten Login angefordert werden.',
                  isError: false,
                }
              : {
                  text:
                    lang === 'ar'
                      ? 'هذا الإيميل لديه حساب مسجّل مسبقاً بكلمة مروره الحالية. إذا نسيها يضغط «نسيت كلمة المرور؟» من شاشة الدخول.'
                      : 'Diese E-Mail hat bereits ein bestehendes Konto („Passwort vergessen?“ nutzen, falls nötig).',
                  isError: false,
                },
      }));
    } catch (authErr) {
      const authCode = getAuthErrorCode(authErr);
      setPwStatusById((prev) => ({
        ...prev,
        [sup.id]: {
          text:
            authCode === 'auth/operation-not-allowed'
              ? lang === 'ar'
                ? 'فعّل Email/Password أولاً في Firebase Console (Authentication → Sign-in method → Save) ثم أعد المحاولة.'
                : 'Bitte Email/Password in Firebase Console (Authentication → Sign-in method) aktivieren.'
              : formatAuthErrorMessage(authErr, lang),
          isError: true,
        },
      }));
    } finally {
      setPwBusy(false);
    }
  };

  const handleOrderStatusChange = async (order: OrderRecord, nextStatus: OrderStatus) => {
    if (!credentials) return;
    setSyncError(null);
    setActionNotice(null);
    setConfirmDeleteOrderId(null);
    setUpdatingOrderId(order.id);
    try {
      await updateOrderStatus(order.id, nextStatus, credentials.adminWriteSecret);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'UPDATE_FAILED');
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const handleDeleteOrderFromList = async (order: OrderRecord) => {
    if (!credentials) return;
    setSyncError(null);
    setActionNotice(null);
    setConfirmDeleteOrderId(null);
    setUpdatingOrderId(order.id);
    try {
      await deleteOrderRecord(order, credentials.adminWriteSecret);
      seenOrderIdsRef.current.delete(order.id);
      setActionNotice(
        lang === 'ar'
          ? `تم حذف الطلب #${order.orderNumber} من قائمة الطلبات.`
          : `Bestellung #${order.orderNumber} wurde aus der Liste gelöscht.`
      );
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'DELETE_FAILED');
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const handleComplaintStatusChange = async (
    complaint: ComplaintRecord,
    nextStatus: ComplaintStatus
  ) => {
    if (!credentials) return;
    setSyncError(null);
    setUpdatingComplaintId(complaint.id);
    try {
      const note = noteDrafts[complaint.id] ?? complaint.adminNote ?? '';
      await updateComplaintStatus(
        complaint.id,
        nextStatus,
        note,
        credentials.adminWriteSecret
      );
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'UPDATE_FAILED');
    } finally {
      setUpdatingComplaintId(null);
    }
  };

  const handlePrintOrder = (order: OrderRecord) => {
    setPrintOrder(order);
  };

  const installGuideModal = showInstallGuide ? (
    <div
      className="fixed inset-0 z-50 bg-[#0B0D0F]/85 backdrop-blur-xs flex items-center justify-center p-4 print:hidden"
      onClick={() => setShowInstallGuide(false)}
    >
      <div
        className="w-full max-w-md bg-[#14171A] border border-[#262B31] rounded-[16px] p-5 space-y-4 shadow-[0_20px_50px_rgba(0,0,0,0.6)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-[10px] bg-[#FF8000]/15 border border-[#FF8000]/35 flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5 text-[#FF8000]" />
            </div>
            <div>
              <h3 className="font-display text-[16px] font-extrabold text-[#F4F5F6]">
                {lang === 'ar'
                  ? 'تثبيت لانشر Kairos Admin على الجهاز'
                  : 'Kairos Admin Launcher installieren'}
              </h3>
              <p className="text-[11px] text-[#A3ACB3]">
                {lang === 'ar'
                  ? 'جهاز الكاشير المحمول / أندرويد / تابلت'
                  : 'Handheld POS / Android / Tablet'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowInstallGuide(false)}
            aria-label="Close"
            className="w-8 h-8 rounded-[8px] bg-[#1C2024] border border-[#262B31] text-[#F4F5F6] flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="bg-[#1C2024] border border-[#262B31] rounded-[12px] p-4 space-y-2.5 text-[13px] text-[#F4F5F6] leading-relaxed">
          {isIOS ? (
            <p>
              {lang === 'ar'
                ? 'في سفاري اضغط زر المشاركة (Share) ثم اختر «إضافة إلى الشاشة الرئيسية» وسيظهر اللانشر باسم Kairos Admin.'
                : 'Tippen Sie in Safari auf „Teilen“ und wählen Sie „Zum Home-Bildschirm“.'}
            </p>
          ) : (
            <>
              <p className="font-bold text-[#FF8000]">
                {lang === 'ar'
                  ? 'خطوات تثبيت اللانشر على جهاز الكاشير:'
                  : 'So installieren Sie den Admin-Launcher:'}
              </p>
              <ol className="list-decimal list-inside space-y-1.5 text-[12px] text-[#A3ACB3]">
                <li>
                  {lang === 'ar'
                    ? 'افتح صفحة /admin.html في متصفح Chrome على الجهاز.'
                    : 'Öffnen Sie /admin.html im Chrome-Browser auf dem Gerät.'}
                </li>
                <li>
                  {lang === 'ar'
                    ? 'اضغط على النقاط الثلاث (⋮) أعلى الشاشة ثم اختر «تثبيت التطبيق» أو «الإضافة إلى الشاشة الرئيسية».'
                    : 'Oben rechts auf das Menü (⋮) tippen und „App installieren“ oder „Zum Startbildschirm hinzufügen“ wählen.'}
                </li>
                <li>
                  {lang === 'ar'
                    ? 'سيتثبت اللانشر مباشرة باسم Kairos Admin على الشاشة الرئيسية للجهاز بحجم مناسب تماماً.'
                    : 'Die App erscheint als „Kairos Admin“ direkt auf dem Startbildschirm des Geräts.'}
                </li>
              </ol>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={() => setShowInstallGuide(false)}
          className="w-full h-11 rounded-[12px] bg-[#FF8000] hover:bg-[#E67300] text-white font-display font-bold text-[13px] transition-colors"
        >
          {lang === 'ar' ? 'فهمت' : 'Verstanden'}
        </button>
      </div>
    </div>
  ) : null;

  const newComplaintsCount = complaints.filter((c) => c.status === 'new').length;
  const activeSupervisorsCount = supervisors.filter((s) => s.active).length;
  const filteredOrders =
    orderFilter === 'all' ? orders : orders.filter((o) => o.status === orderFilter);

  if (!authState.ready) {
    return (
      <div className="min-h-screen bg-[#0B0D0F] flex items-center justify-center p-6">
        <p className="text-[14px] font-bold text-[#A3ACB3]">
          {lang === 'ar' ? 'جاري التحقق من الجلسة...' : 'Sitzung wird geprüft...'}
        </p>
      </div>
    );
  }

  // Gate 1: Require authenticated & email-verified Owner or active Supervisor account
  if (!isStaffAuthorized) {
    const isUnverifiedUser = Boolean(authState.user && !authState.user.emailVerified);

    return (
      <div className="min-h-screen bg-[#0B0D0F] text-[#F4F5F6] flex flex-col">
        {installGuideModal}
        <header className="bg-[#14171A] border-b border-[#262B31]">
          <div className="max-w-[1100px] mx-auto px-3 sm:px-6 min-h-14 py-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <img
                src="/pwa-192x192.png"
                alt="Kairos Admin"
                className="w-8 h-8 object-contain shrink-0"
              />
              <span className="font-display text-[14px] sm:text-[16px] font-extrabold text-[#F4F5F6] truncate">
                Kairos Admin Launcher
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => onChangeLang(lang === 'ar' ? 'de' : 'ar')}
                className="h-9 px-2.5 rounded-[10px] bg-[#1C2024] border border-[#262B31] text-[11px] font-bold text-[#F4F5F6]"
              >
                {lang === 'ar' ? 'DE' : 'AR'}
              </button>
              <button
                type="button"
                onClick={onExitAdmin}
                className="h-9 px-2.5 rounded-[10px] bg-[#1C2024] border border-[#262B31] text-[11px] font-bold text-[#F4F5F6] inline-flex items-center gap-1 whitespace-nowrap"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{lang === 'ar' ? 'المنيو' : 'Menü'}</span>
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-3 sm:p-4">
          <div className="max-w-md w-full bg-[#14171A] rounded-[16px] border border-[#262B31] shadow-[0_12px_32px_rgba(0,0,0,0.45)] p-5 sm:p-7 space-y-4">
            <div className="text-center space-y-2">
              <img
                src="/pwa-192x192.png"
                alt="Kairos Admin"
                className="w-16 h-16 mx-auto object-contain"
              />
              <h1 className="font-display text-[20px] font-extrabold text-[#F4F5F6]">
                {isUnverifiedUser
                  ? lang === 'ar'
                    ? 'تأكيد البريد الإلكتروني مطلوب'
                    : 'E-Mail-Bestätigung erforderlich'
                  : lang === 'ar'
                    ? 'لانشر إدارة Kairos Grill'
                    : 'Kairos Grill Admin-Launcher'}
              </h1>
              <p className="text-[13px] text-[#A3ACB3] leading-relaxed">
                {isUnverifiedUser
                  ? lang === 'ar'
                    ? 'لحماية لوحة الإدارة، يجب تأكيد ملكية بريدك الإلكتروني أولاً. افتح رابط التفعيل المرسل إلى بريدك (وتحقق من مجلد Spam / Junk) ثم اضغط زر «تحققت من الإيميل».'
                    : 'Zur Sicherheit muss Ihre E-Mail-Adresse zuerst bestätigt werden. Bitte öffnen Sie den Link in Ihrem Postfach (auch Spam/Junk prüfen) und tippen Sie dann auf „Bestätigung prüfen“.'
                  : authState.user
                    ? lang === 'ar'
                      ? 'هذا الحساب غير مصرح له بإدارة الطلبات أو المشرفين. يرجى تسجيل الدخول بحساب الإدارة أو مشرف مضاف مسبقاً.'
                      : 'Dieses Konto ist nicht für den Admin-Bereich freigeschaltet. Bitte mit einem autorisierten Admin- oder Moderatoren-Konto anmelden.'
                    : lang === 'ar'
                      ? 'سجّل الدخول بالبريد الإلكتروني وكلمة المرور (Yahoo / Gmail / غيره) أو بحساب Google.'
                      : 'Melden Sie sich mit E-Mail und Passwort oder mit Ihrem Google-Konto an.'}
              </p>
            </div>

            {authState.user && (
              <div
                className={`p-3 rounded-[12px] bg-[#1C2024] border text-center space-y-1 ${
                  isUnverifiedUser ? 'border-[#FF8000]/45' : 'border-red-500/35'
                }`}
              >
                <p className="text-[11px] text-[#A3ACB3]">
                  {lang === 'ar' ? 'الحساب المسجل حالياً:' : 'Aktuelles Konto:'}
                </p>
                <p
                  className={`text-[13px] font-bold break-all ${
                    isUnverifiedUser ? 'text-[#FF8000]' : 'text-red-400'
                  }`}
                  dir="ltr"
                >
                  {authState.user.email}
                </p>
              </div>
            )}

            {authNotice && (
              <div className="p-3 rounded-[12px] bg-[#22C55E]/15 border border-[#22C55E]/35 text-[12px] font-semibold text-[#4ADE80] leading-relaxed text-center">
                {authNotice}
              </div>
            )}

            {authError && (
              <div className="p-3 rounded-[12px] bg-red-500/15 border border-red-500/35 text-[12px] font-semibold text-red-300 leading-relaxed text-center">
                {authError}
              </div>
            )}

            {isUnverifiedUser ? (
              <div className="space-y-2.5">
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={() => void handleCheckEmailVerified()}
                  className="w-full h-12 rounded-[12px] bg-[#FF8000] hover:bg-[#E67300] disabled:opacity-60 text-white font-display font-bold text-[14px] flex items-center justify-center gap-2 transition-colors"
                >
                  <RefreshCw className={`w-4 h-4 ${authBusy ? 'animate-spin' : ''}`} />
                  <span>
                    {lang === 'ar'
                      ? 'تحققت من الإيميل — فتح اللوحة'
                      : 'Bestätigung prüfen & öffnen'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={() => void handleSendVerificationEmail()}
                  className="w-full h-11 rounded-[12px] bg-[#1C2024] hover:bg-[#23282D] disabled:opacity-60 border border-[#262B31] text-[#F4F5F6] text-[13px] font-bold flex items-center justify-center gap-2 transition-colors"
                >
                  <Mail className="w-4 h-4 text-[#FF8000]" />
                  <span>
                    {lang === 'ar'
                      ? 'إعادة إرسال رابط التفعيل'
                      : 'Bestätigungslink erneut senden'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={() => {
                    setAuthError(null);
                    setAuthNotice(null);
                    void signOutAccount();
                  }}
                  className="w-full h-11 rounded-[12px] bg-[#1C2024] hover:bg-[#23282D] border border-[#262B31] text-[#A3ACB3] hover:text-[#F4F5F6] text-[13px] font-bold transition-colors"
                >
                  {lang === 'ar' ? 'تسجيل الخروج / تغيير الحساب' : 'Abmelden / Konto wechseln'}
                </button>
              </div>
            ) : authState.user ? (
              <div className="space-y-2.5">
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={handleSwitchGoogleAccount}
                  className="w-full h-12 rounded-[12px] bg-[#FF8000] hover:bg-[#E67300] disabled:opacity-60 text-white font-display font-bold text-[14px] flex items-center justify-center gap-2 transition-colors"
                >
                  <LogIn className="w-4 h-4" />
                  <span>
                    {authBusy
                      ? lang === 'ar'
                        ? 'جاري التحويل...'
                        : 'Wird gewechselt...'
                      : lang === 'ar'
                        ? 'تبديل إلى حساب الإدارة (Google)'
                        : 'Mit anderem Google-Konto anmelden'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthError(null);
                    setAuthNotice(null);
                    void signOutAccount();
                  }}
                  className="w-full h-11 rounded-[12px] bg-[#1C2024] hover:bg-[#23282D] border border-[#262B31] text-[#F4F5F6] text-[13px] font-bold transition-colors"
                >
                  {lang === 'ar'
                    ? 'تسجيل الخروج (للدخول بإيميل وكلمة مرور أخرى)'
                    : 'Abmelden (anderes Konto nutzen)'}
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                <EmailPasswordAuthForm
                  lang={lang}
                  busy={authBusy}
                  setBusy={setAuthBusy}
                  onError={setAuthError}
                  onNotice={setAuthNotice}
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
                  disabled={authBusy}
                  onClick={handleGoogleAdminLogin}
                  className="w-full h-11 rounded-[12px] bg-[#1C2024] hover:bg-[#23282D] disabled:opacity-60 border border-[#262B31] text-[#F4F5F6] font-display font-bold text-[13px] flex items-center justify-center gap-2 transition-colors"
                >
                  <LogIn className="w-4 h-4 text-[#FF8000]" />
                  <span>
                    {lang === 'ar'
                      ? 'المتابعة بحساب Google'
                      : 'Mit Google fortfahren'}
                  </span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onExitAdmin}
              className="w-full h-11 rounded-[12px] bg-[#1C2024] hover:bg-[#23282D] border border-[#262B31] text-[#A3ACB3] hover:text-[#F4F5F6] text-[13px] font-bold transition-colors"
            >
              {lang === 'ar' ? 'العودة لصفحة المنيو' : 'Zurück zur Speisekarte'}
            </button>
          </div>
        </main>
      </div>
    );
  }

  if (vaultChecking) {
    return (
      <div className="min-h-screen bg-[#0B0D0F] flex items-center justify-center p-6">
        <p className="text-[14px] font-bold text-[#A3ACB3]">
          {lang === 'ar' ? 'جاري تجهيز لانشر الإدارة...' : 'Admin-Launcher wird geladen...'}
        </p>
      </div>
    );
  }

  // Gate 2: E2EE Kitchen Vault PIN Unlock / Setup (remembered locally per POS device)
  if (!credentials) {
    return (
      <div className="min-h-screen bg-[#0B0D0F] text-[#F4F5F6] flex flex-col">
        {installGuideModal}
        <header className="bg-[#14171A] border-b border-[#262B31]">
          <div className="max-w-[1100px] mx-auto px-3 sm:px-6 min-h-14 py-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <img
                src="/pwa-192x192.png"
                alt="Kairos Admin"
                className="w-8 h-8 object-contain shrink-0"
              />
              <span className="font-display text-[14px] font-extrabold text-[#F4F5F6] truncate">
                Kairos Admin
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => onChangeLang(lang === 'ar' ? 'de' : 'ar')}
                className="h-9 px-2.5 rounded-[10px] bg-[#1C2024] border border-[#262B31] text-[11px] font-bold text-[#F4F5F6]"
              >
                {lang === 'ar' ? 'DE' : 'AR'}
              </button>
              <button
                type="button"
                onClick={() => void handleFullSignOut()}
                className="h-9 px-2.5 rounded-[10px] bg-[#1C2024] border border-[#262B31] text-[11px] font-bold text-[#A3ACB3] hover:text-red-400"
              >
                {lang === 'ar' ? 'خروج' : 'Abmelden'}
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-3 sm:p-4">
          <div className="max-w-md w-full bg-[#14171A] rounded-[16px] border border-[#262B31] shadow-[0_12px_32px_rgba(0,0,0,0.45)] p-5 sm:p-7 space-y-4">
            <div className="text-center space-y-1.5">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#4ADE80]">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>
                  {isOwner
                    ? lang === 'ar'
                      ? 'صلاحية المالك'
                      : 'Inhaber'
                    : lang === 'ar'
                      ? 'مشرف'
                      : 'Moderator'}
                </span>
              </div>
              <h1 className="font-display text-[20px] font-extrabold text-[#F4F5F6]">
                {vaultExists
                  ? lang === 'ar'
                    ? 'رمز فك تشفير الطلبات'
                    : 'Küchen-PIN eingeben'
                  : lang === 'ar'
                    ? 'إعداد رمز الحماية (أول مرة)'
                    : 'Erste Einrichtung: PIN wählen'}
              </h1>
              <p className="text-[12.5px] text-[#A3ACB3] leading-relaxed">
                {!vaultExists && !isOwner
                  ? lang === 'ar'
                    ? 'يرجى الطلب من مالك المطعم فتح الصفحة أولاً لضبط الرقم السري للخزنة.'
                    : 'Bitte zuerst durch den Inhaber die initiale PIN einrichten lassen.'
                  : vaultExists
                    ? lang === 'ar'
                      ? 'أدخل الرقم السري الخاص بالمطعم لفتح الطلبات على هذا الجهاز وحفظه تلقائياً.'
                      : 'Geben Sie die Restaurant-PIN einmalig für dieses Gerät ein.'
                    : lang === 'ar'
                      ? 'اختر رقماً سرياً لتشفير بيانات الطلبات وحمايتها.'
                      : 'Legen Sie eine geheime PIN zur Entschlüsselung der Bestellungen fest.'}
              </p>
            </div>

            {(vaultExists || isOwner) && (
              <form onSubmit={handlePinSubmit} className="space-y-3">
                <div>
                  <label className="block text-[12px] font-bold text-[#F4F5F6] mb-1">
                    {vaultExists
                      ? lang === 'ar'
                        ? 'الرقم السري (PIN)'
                        : 'Geheime PIN'
                      : lang === 'ar'
                        ? 'الرقم السري الجديد (4 خانات على الأقل)'
                        : 'Neue PIN (mind. 4 Zeichen)'}
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#FF8000] absolute top-3.5 left-3.5 pointer-events-none" />
                    <input
                      type="password"
                      inputMode="numeric"
                      autoComplete="off"
                      value={pinInput}
                      onChange={(e) => setPinInput(e.target.value)}
                      placeholder="••••••"
                      dir="ltr"
                      className="w-full h-11 pl-10 pr-4 rounded-[12px] bg-[#1C2024] border border-[#262B31] text-[#F4F5F6] placeholder:text-[#A3ACB3]/60 focus:border-[#FF8000] focus:bg-[#23282D] focus:outline-none text-[16px] font-bold tracking-widest"
                    />
                  </div>
                </div>

                {!vaultExists && (
                  <div>
                    <label className="block text-[12px] font-bold text-[#F4F5F6] mb-1">
                      {lang === 'ar' ? 'تأكيد الرقم السري' : 'PIN bestätigen'}
                    </label>
                    <div className="relative">
                      <ShieldCheck className="w-4 h-4 text-[#4ADE80] absolute top-3.5 left-3.5 pointer-events-none" />
                      <input
                        type="password"
                        inputMode="numeric"
                        autoComplete="off"
                        value={pinConfirm}
                        onChange={(e) => setPinConfirm(e.target.value)}
                        placeholder="••••••"
                        dir="ltr"
                        className="w-full h-11 pl-10 pr-4 rounded-[12px] bg-[#1C2024] border border-[#262B31] text-[#F4F5F6] placeholder:text-[#A3ACB3]/60 focus:border-[#FF8000] focus:bg-[#23282D] focus:outline-none text-[16px] font-bold tracking-widest"
                      />
                    </div>
                  </div>
                )}

                <label className="flex items-center gap-2 text-[12px] text-[#A3ACB3] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={rememberTablet}
                    onChange={(e) => setRememberTablet(e.target.checked)}
                    className="w-4 h-4 accent-[#FF8000]"
                  />
                  <span>
                    {lang === 'ar'
                      ? 'تذكر هذا الجهاز لفتح اللانشر تلقائياً'
                      : 'Auf diesem Gerät merken (Auto-Login)'}
                  </span>
                </label>

                {pinError && <p className="text-[12px] font-bold text-red-400">{pinError}</p>}

                <button
                  type="submit"
                  disabled={submittingPin}
                  className="w-full h-12 rounded-[12px] bg-[#FF8000] hover:bg-[#E67300] disabled:opacity-60 text-white font-display font-bold text-[14px] transition-colors shadow-[0_8px_20px_rgba(255,128,0,0.28)]"
                >
                  {submittingPin
                    ? lang === 'ar'
                      ? 'جاري الفتح...'
                      : 'Wird entsperrt...'
                    : vaultExists
                      ? lang === 'ar'
                        ? 'فتح لانشر الإدارة'
                        : 'Admin-Launcher öffnen'
                      : lang === 'ar'
                        ? 'حفظ الرقم وبدء التشغيل'
                        : 'PIN speichern & starten'}
                </button>
              </form>
            )}
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0B0D0F] text-[#F4F5F6] flex flex-col print:min-h-0 print:block print:bg-white print:text-black">
      {installGuideModal}

      {/* Hidden Printable Receipt Element rendered exclusively during browser window.print() */}
      {printOrder && (
        <div className="hidden print:block print:bg-white print:text-black">
          <ThermalReceiptSlip order={printOrder} paperWidth={paperWidth} />
        </div>
      )}

      {/* Interactive Thermal Receipt Preview & Print Modal */}
      {printOrder && (
        <ThermalReceiptModal
          order={printOrder}
          lang={lang}
          paperWidth={paperWidth}
          onChangePaperWidth={handleChangePaperWidth}
          onClose={() => setPrintOrder(null)}
        />
      )}

      {/* Compact Handheld-Friendly Top Bar (non-sticky so small POS screens keep max viewport area) */}
      <header className="bg-[#14171A] border-b border-[#262B31] print:hidden">
        <div className="max-w-[1280px] mx-auto px-3 sm:px-6 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <img
              src="/pwa-192x192.png"
              alt="Kairos Admin"
              className="w-8 h-8 sm:w-9 sm:h-9 object-contain shrink-0"
            />
            <div className="min-w-0">
              <h1 className="font-display text-[14px] sm:text-[17px] font-extrabold text-[#F4F5F6] leading-tight truncate">
                Kairos Admin
              </h1>
              <p className="text-[11px] text-[#A3ACB3] tabular-nums truncate">
                {pendingCount > 0
                  ? lang === 'ar'
                    ? `${pendingCount} طلب جديد بالانتظار`
                    : `${pendingCount} neue warten`
                  : lang === 'ar'
                    ? 'متصل لحظياً'
                    : 'Live verbunden'}
                {' · '}
                {isOwner
                  ? lang === 'ar'
                    ? 'المالك'
                    : 'Inhaber'
                  : lang === 'ar'
                    ? 'مشرف'
                    : 'Moderator'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={triggerManualSync}
              aria-label="Sync"
              className="h-10 min-w-[40px] px-2.5 rounded-[10px] bg-[#1C2024] hover:bg-[#23282D] border border-[#262B31] text-[11px] font-bold text-[#F4F5F6] inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <RefreshCw
                className={`w-4 h-4 text-[#FF8000] ${
                  isSyncRefreshing || isAutoReconnecting ? 'animate-spin' : ''
                }`}
              />
              <span className="hidden sm:inline">{lang === 'ar' ? 'تحديث' : 'Sync'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                unlockTabletAudio();
                const next = !soundEnabled;
                setSoundEnabled(next);
                if (next) playNewOrderBell();
                window.setTimeout(() => {
                  setAudioLocked(isTabletAudioLocked());
                }, 120);
              }}
              aria-label="Sound toggle"
              className={`h-10 min-w-[40px] px-2.5 rounded-[10px] text-[11px] font-bold inline-flex items-center justify-center gap-1.5 border transition-colors ${
                soundEnabled
                  ? 'bg-[#22C55E]/15 border-[#22C55E]/35 text-[#4ADE80]'
                  : 'bg-[#1C2024] border-[#262B31] text-[#A3ACB3]'
              }`}
            >
              {soundEnabled ? <Bell className="w-4 h-4" /> : <BellOff className="w-4 h-4" />}
              <span className="hidden sm:inline">
                {soundEnabled
                  ? lang === 'ar'
                    ? 'الجرس'
                    : 'Ton an'
                  : lang === 'ar'
                    ? 'صامت'
                    : 'Stumm'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => onChangeLang(lang === 'ar' ? 'de' : 'ar')}
              className="h-10 px-2.5 rounded-[10px] bg-[#1C2024] hover:bg-[#23282D] border border-[#262B31] text-[11px] font-bold text-[#F4F5F6] transition-colors"
            >
              {lang === 'ar' ? 'DE' : 'AR'}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1280px] w-full mx-auto px-3 sm:px-6 pt-3 pb-24 space-y-4 print:hidden">
        {/* Urgent Audio Unlock Banner if browser blocked autoplay */}
        {soundEnabled && audioLocked && (
          <button
            type="button"
            onClick={() => {
              unlockTabletAudio();
              playNewOrderBell();
              window.setTimeout(() => {
                setAudioLocked(isTabletAudioLocked());
              }, 120);
            }}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-[12px] bg-[#FF8000] hover:bg-[#E67300] text-white text-[13px] font-extrabold flex items-center justify-center gap-2 transition-colors animate-pulse"
          >
            <Bell className="w-4 h-4 shrink-0" />
            <span>
              {lang === 'ar'
                ? 'اضغط هنا لتفعيل صوت جرس الطلبات على الجهاز'
                : 'Hier tippen, um Bestellton auf diesem Gerät zu aktivieren'}
            </span>
          </button>
        )}

        {/* Urgent Pending Order Alert Bar when browsing other launcher tabs */}
        {pendingCount > 0 && activeSection !== 'orders' && (
          <button
            type="button"
            onClick={() => {
              setActiveSection('orders');
              setOrderFilter('pending');
            }}
            className="w-full min-h-[48px] px-4 py-3 rounded-[14px] bg-[#FF8000] hover:bg-[#E67300] text-white font-display font-extrabold text-[13px] sm:text-[14px] flex items-center justify-between gap-3 shadow-[0_8px_20px_rgba(255,128,0,0.3)]"
          >
            <span className="flex items-center gap-2">
              <ChefHat className="w-5 h-5 shrink-0" />
              <span>
                {lang === 'ar'
                  ? `يوجد ${pendingCount} طلب جديد بانتظار الاستلام — اضغط للعرض`
                  : `${pendingCount} neue Bestellung(en) warten — Jetzt öffnen`}
              </span>
            </span>
            <span className="px-2.5 py-1 rounded-[8px] bg-[#0B0D0F] text-[#FF8000] text-[12px] tabular-nums shrink-0">
              {pendingCount}
            </span>
          </button>
        )}

        {syncError && (
          <div className="p-3.5 rounded-[12px] bg-red-500/15 border border-red-500/35 text-red-400 text-[12.5px] font-semibold flex items-center justify-between gap-3">
            <span>
              {isAutoReconnecting
                ? lang === 'ar'
                  ? 'انقطع الاتصال مؤقتاً — جاري التزامن وإعادة الاتصال تلقائياً...'
                  : 'Verbindung unterbrochen — automatische Synchronisierung läuft...'
                : lang === 'ar'
                  ? 'تعذر الاتصال بقائمة الطلبات حالياً. اضغط تحديث أو تحقق من الإنترنت.'
                  : 'Verbindung zur Bestellliste fehlgeschlagen. Bitte Sync drücken oder Internet prüfen.'}
            </span>
            <button
              type="button"
              onClick={triggerManualSync}
              className="px-3 py-1.5 rounded-[8px] bg-red-500/20 hover:bg-red-500/30 text-white text-[11.5px] font-bold shrink-0 transition-colors"
            >
              {lang === 'ar' ? 'تحديث الآن' : 'Jetzt sync'}
            </button>
          </div>
        )}

        {actionNotice && (
          <div className="p-3 rounded-[12px] bg-[#22C55E]/15 border border-[#22C55E]/35 text-[#4ADE80] text-[12.5px] font-bold flex items-center justify-between gap-2">
            <span>{actionNotice}</span>
            <button
              type="button"
              onClick={() => setActionNotice(null)}
              className="text-[12px] underline shrink-0"
            >
              {lang === 'ar' ? 'إغلاق' : 'Schließen'}
            </button>
          </div>
        )}

        {/* Section 1: POS Admin Launcher Home */}
        {activeSection === 'launcher' && (
          <div className="space-y-4">

            {/* Handheld POS Launcher Tile Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {/* Tile 1: Live Orders */}
              <button
                type="button"
                onClick={() => setActiveSection('orders')}
                className={`min-h-[124px] p-4 rounded-[16px] border text-start flex flex-col justify-between transition-colors ${
                  pendingCount > 0
                    ? 'bg-[#FF8000]/15 border-[#FF8000]'
                    : 'bg-[#14171A] hover:bg-[#1C2024] border-[#262B31]'
                }`}
              >
                <div className="flex items-center justify-between w-full">
                  <div className="w-10 h-10 rounded-[12px] bg-[#FF8000] text-white flex items-center justify-center shrink-0">
                    <ChefHat className="w-5 h-5" />
                  </div>
                  <span className="font-display text-[22px] font-extrabold text-[#F4F5F6] tabular-nums">
                    {orders.length}
                  </span>
                </div>
                <div>
                  <p className="font-display text-[14px] font-extrabold text-[#F4F5F6]">
                    {lang === 'ar' ? 'الطلبات المباشرة' : 'Bestellungen'}
                  </p>
                  <p className="text-[11px] font-semibold text-[#FF8000] tabular-nums mt-0.5">
                    {pendingCount > 0
                      ? lang === 'ar'
                        ? `${pendingCount} بانتظار القبول`
                        : `${pendingCount} offen`
                      : lang === 'ar'
                        ? 'لا توجد طلبات معلقة'
                        : 'Alles angenommen'}
                  </p>
                </div>
              </button>

              {/* Tile 1b: Editable Menu & Gross Prices (Owner & Supervisors) */}
              <button
                type="button"
                onClick={() => setActiveSection('menu')}
                className="min-h-[124px] p-4 rounded-[16px] bg-[#14171A] hover:bg-[#1C2024] border border-[#262B31] text-start flex flex-col justify-between transition-colors"
              >
                <div className="flex items-center justify-between w-full">
                  <div className="w-10 h-10 rounded-[12px] bg-[#22C55E]/15 border border-[#22C55E]/35 text-[#4ADE80] flex items-center justify-center shrink-0">
                    <UtensilsCrossed className="w-5 h-5" />
                  </div>
                  <span className="font-display text-[22px] font-extrabold text-[#F4F5F6] tabular-nums">
                    {applyMenuOverrides(DEFAULT_GROSS_MENU, menuOverrides).length}
                  </span>
                </div>
                <div>
                  <p className="font-display text-[14px] font-extrabold text-[#F4F5F6]">
                    {lang === 'ar' ? 'المنيو والأسعار' : 'Speisekarte'}
                  </p>
                  <p className="text-[11px] text-[#A3ACB3] mt-0.5">
                    {lang === 'ar' ? 'تعديل، إضافة وحذف الأصناف' : 'Artikel & Bruttopreise'}
                  </p>
                </div>
              </button>

              {/* Tile 2: Complaints */}
              <button
                type="button"
                onClick={() => setActiveSection('complaints')}
                className={`min-h-[124px] p-4 rounded-[16px] border text-start flex flex-col justify-between transition-colors ${
                  newComplaintsCount > 0
                    ? 'bg-[#FF8000]/10 border-[#FF8000]/60'
                    : 'bg-[#14171A] hover:bg-[#1C2024] border-[#262B31]'
                }`}
              >
                <div className="flex items-center justify-between w-full">
                  <div className="w-10 h-10 rounded-[12px] bg-[#1C2024] border border-[#262B31] text-[#FF8000] flex items-center justify-center shrink-0">
                    <MessageSquareWarning className="w-5 h-5" />
                  </div>
                  <span className="font-display text-[22px] font-extrabold text-[#F4F5F6] tabular-nums">
                    {complaints.length}
                  </span>
                </div>
                <div>
                  <p className="font-display text-[14px] font-extrabold text-[#F4F5F6]">
                    {lang === 'ar' ? 'الشكاوي الواردة' : 'Beschwerden'}
                  </p>
                  <p className="text-[11px] text-[#A3ACB3] tabular-nums mt-0.5">
                    {newComplaintsCount > 0
                      ? lang === 'ar'
                        ? `${newComplaintsCount} جديدة`
                        : `${newComplaintsCount} neu`
                      : lang === 'ar'
                        ? 'مراجعة الملاحظات'
                        : 'Feedback ansehen'}
                  </p>
                </div>
              </button>

              {/* Tile 2b: Announcements & Offers + Customer Contacts */}
              <button
                type="button"
                onClick={() => setActiveSection('promotions')}
                className="min-h-[124px] p-4 rounded-[16px] bg-[#14171A] hover:bg-[#1C2024] border border-[#262B31] text-start flex flex-col justify-between transition-colors"
              >
                <div className="flex items-center justify-between w-full">
                  <div className="w-10 h-10 rounded-[12px] bg-[#FF8000]/15 border border-[#FF8000]/35 text-[#FF8000] flex items-center justify-center shrink-0">
                    <Megaphone className="w-5 h-5" />
                  </div>
                  <span className="font-display text-[22px] font-extrabold text-[#F4F5F6] tabular-nums">
                    {promoCampaigns.filter((p) => p.active).length}
                  </span>
                </div>
                <div>
                  <p className="font-display text-[14px] font-extrabold text-[#F4F5F6]">
                    {lang === 'ar' ? 'إعلان أو عرض' : 'Ankündigung / Angebot'}
                  </p>
                  <p className="text-[11px] text-[#A3ACB3] mt-0.5 tabular-nums">
                    {lang === 'ar'
                      ? `${customerContacts.length} جهة اتصال مسجلة`
                      : `${customerContacts.length} Kontakte`}
                  </p>
                </div>
              </button>

              {/* Tile 3: Supervisors (Owner ONLY) */}
              {isOwner && (
                <button
                  type="button"
                  onClick={() => setActiveSection('supervisors')}
                  className="min-h-[124px] p-4 rounded-[16px] bg-[#14171A] hover:bg-[#1C2024] border border-[#262B31] text-start flex flex-col justify-between transition-colors"
                >
                  <div className="flex items-center justify-between w-full">
                    <div className="w-10 h-10 rounded-[12px] bg-[#22C55E]/15 border border-[#22C55E]/35 text-[#4ADE80] flex items-center justify-center shrink-0">
                      <Users className="w-5 h-5" />
                    </div>
                    <span className="font-display text-[22px] font-extrabold text-[#F4F5F6] tabular-nums">
                      {activeSupervisorsCount}
                    </span>
                  </div>
                  <div>
                    <p className="font-display text-[14px] font-extrabold text-[#F4F5F6]">
                      {lang === 'ar' ? 'المشرفون' : 'Moderatoren'}
                    </p>
                    <p className="text-[11px] text-[#A3ACB3] mt-0.5">
                      {lang === 'ar' ? 'إضافة وإدارة الفريق' : 'Team verwalten'}
                    </p>
                  </div>
                </button>
              )}

              {/* Tile 4: Bell & Instant Sync */}
              <button
                type="button"
                onClick={() => {
                  unlockTabletAudio();
                  playNewOrderBell();
                  setAudioLocked(isTabletAudioLocked());
                  triggerManualSync();
                }}
                className="min-h-[124px] p-4 rounded-[16px] bg-[#14171A] hover:bg-[#1C2024] border border-[#262B31] text-start flex flex-col justify-between transition-colors"
              >
                <div className="flex items-center justify-between w-full">
                  <div className="w-10 h-10 rounded-[12px] bg-[#1C2024] border border-[#262B31] text-[#FF8000] flex items-center justify-center shrink-0">
                    <Bell className="w-5 h-5" />
                  </div>
                  <RefreshCw
                    className={`w-4 h-4 text-[#A3ACB3] ${isSyncRefreshing ? 'animate-spin' : ''}`}
                  />
                </div>
                <div>
                  <p className="font-display text-[14px] font-extrabold text-[#F4F5F6]">
                    {lang === 'ar' ? 'فحص الجرس والمزامنة' : 'Ton & Sync testen'}
                  </p>
                  <p className="text-[11px] text-[#A3ACB3] mt-0.5">
                    {lang === 'ar' ? 'تشغيل الصوت وتنشيط الاتصال' : 'Klingelton & Verbindung'}
                  </p>
                </div>
              </button>

              {/* Tile 5: Printer & Device Settings */}
              <button
                type="button"
                onClick={() => setActiveSection('settings')}
                className="min-h-[124px] p-4 rounded-[16px] bg-[#14171A] hover:bg-[#1C2024] border border-[#262B31] text-start flex flex-col justify-between transition-colors"
              >
                <div className="flex items-center justify-between w-full">
                  <div className="w-10 h-10 rounded-[12px] bg-[#1C2024] border border-[#262B31] text-[#60A5FA] flex items-center justify-center shrink-0">
                    <Printer className="w-5 h-5" />
                  </div>
                  <span className="text-[12px] font-extrabold text-[#FF8000] tabular-nums">
                    {paperWidth}
                  </span>
                </div>
                <div>
                  <p className="font-display text-[14px] font-extrabold text-[#F4F5F6]">
                    {lang === 'ar' ? 'الطباعة والجهاز' : 'Drucker & Gerät'}
                  </p>
                  <p className="text-[11px] text-[#A3ACB3] mt-0.5">
                    {lang === 'ar' ? 'إعدادات الورق والحساب' : 'Bon-Format & PIN'}
                  </p>
                </div>
              </button>

              {/* Tile 6: Storefront Preview */}
              <button
                type="button"
                onClick={onExitAdmin}
                className="min-h-[124px] p-4 rounded-[16px] bg-[#14171A] hover:bg-[#1C2024] border border-[#262B31] text-start flex flex-col justify-between transition-colors"
              >
                <div className="flex items-center justify-between w-full">
                  <div className="w-10 h-10 rounded-[12px] bg-[#1C2024] border border-[#262B31] text-[#F4F5F6] flex items-center justify-center shrink-0">
                    <Store className="w-5 h-5" />
                  </div>
                  <ExternalLink className="w-4 h-4 text-[#A3ACB3]" />
                </div>
                <div>
                  <p className="font-display text-[14px] font-extrabold text-[#F4F5F6]">
                    {lang === 'ar' ? 'عرض المنيو' : 'Speisekarte'}
                  </p>
                  <p className="text-[11px] text-[#A3ACB3] mt-0.5">
                    {lang === 'ar' ? 'معاينة صفحة الزبائن' : 'Kundenansicht öffnen'}
                  </p>
                </div>
              </button>

              {/* Tile 7: Lock / Sign Out */}
              <button
                type="button"
                onClick={() => void handleFullSignOut()}
                className="min-h-[124px] p-4 rounded-[16px] bg-[#14171A] hover:bg-red-500/10 border border-[#262B31] hover:border-red-500/40 text-start flex flex-col justify-between transition-colors"
              >
                <div className="flex items-center justify-between w-full">
                  <div className="w-10 h-10 rounded-[12px] bg-red-500/15 text-red-400 flex items-center justify-center shrink-0">
                    <LogOut className="w-5 h-5" />
                  </div>
                </div>
                <div>
                  <p className="font-display text-[14px] font-extrabold text-red-400">
                    {lang === 'ar' ? 'تسجيل الخروج' : 'Abmelden'}
                  </p>
                  <p className="text-[11px] text-[#A3ACB3] mt-0.5">
                    {lang === 'ar' ? 'إغلاق الجلسة والحماية' : 'Sitzung sicher beenden'}
                  </p>
                </div>
              </button>
            </div>
          </div>
        )}

        {/* Section 2: Orders */}
        {activeSection === 'orders' && (
          <div className="space-y-4">
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
              {(
                [
                  { id: 'all', ar: `الكل (${orders.length})`, de: `Alle (${orders.length})` },
                  { id: 'pending', ar: `جديد (${pendingCount})`, de: `Neu (${pendingCount})` },
                  { id: 'accepted', ar: 'تم الاستلام', de: 'Angenommen' },
                  { id: 'preparing', ar: 'تحضير', de: 'Zubereitung' },
                  { id: 'delivering', ar: 'توصيل', de: 'Unterwegs' },
                  { id: 'completed', ar: 'تم التسليم', de: 'Fertig' },
                  { id: 'cancelled', ar: 'ملغاة', de: 'Storniert' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setOrderFilter(tab.id)}
                  className={`min-h-[42px] px-3.5 rounded-[12px] text-[12px] font-bold whitespace-nowrap shrink-0 transition-colors ${
                    orderFilter === tab.id
                      ? 'bg-[#FF8000] text-white'
                      : 'bg-[#14171A] border border-[#262B31] text-[#A3ACB3] hover:text-[#F4F5F6] hover:bg-[#1C2024]'
                  }`}
                >
                  {lang === 'ar' ? tab.ar : tab.de}
                </button>
              ))}
            </div>

            {filteredOrders.length === 0 ? (
              <div className="bg-[#14171A] rounded-[16px] border border-[#262B31] p-8 text-center space-y-2">
                <ChefHat className="w-9 h-9 text-[#FF8000] mx-auto" />
                <p className="font-display text-[16px] font-bold text-[#F4F5F6]">
                  {lang === 'ar' ? 'لا توجد طلبات في هذا القسم حالياً' : 'Keine Bestellungen vorhanden'}
                </p>
                <p className="text-[12.5px] text-[#A3ACB3]">
                  {lang === 'ar'
                    ? 'بمجرد وصول طلب جديد سيظهر هنا فوراً مع رنين واهتزاز.'
                    : 'Sobald eine neue Bestellung eingeht, erscheint sie hier sofort mit Signal.'}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {filteredOrders.map((order) => {
                  const statusMeta = STATUS_LABELS[order.status];
                  const isUpdating = updatingOrderId === order.id;
                  const createdStr = order.createdAt?.toDate
                    ? order.createdAt.toDate().toLocaleString(lang === 'ar' ? 'ar-EG' : 'de-DE', {
                        hour: '2-digit',
                        minute: '2-digit',
                        day: '2-digit',
                        month: '2-digit',
                      })
                    : '';

                  return (
                    <article
                      key={order.id}
                      className={`bg-[#14171A] rounded-[16px] border p-3.5 sm:p-5 shadow-[0_8px_24px_rgba(0,0,0,0.35)] flex flex-col justify-between gap-3.5 ${
                        order.status === 'pending'
                          ? 'border-[#FF8000] ring-2 ring-[#FF8000]/25'
                          : 'border-[#262B31]'
                      }`}
                    >
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-start justify-between gap-2 pb-2.5 border-b border-[#262B31]">
                          <div>
                            <div className="flex items-center gap-2 text-[12px] text-[#A3ACB3] tabular-nums">
                              <span className="font-extrabold text-[#F4F5F6] text-[16px]">
                                #{order.orderNumber}
                              </span>
                              {createdStr && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{createdStr}</span>
                                </>
                              )}
                            </div>
                            <p
                              className={`inline-block mt-1 px-2.5 py-0.5 rounded-[8px] text-[11px] font-bold ${statusMeta.tone}`}
                            >
                              {lang === 'ar' ? statusMeta.ar : statusMeta.de}
                            </p>
                          </div>

                          <div className="text-end">
                            <p className="font-display text-[19px] font-extrabold text-[#FF8000] tabular-nums">
                              {formatEuro(order.total)}
                            </p>
                            <p className="text-[11px] font-semibold text-[#A3ACB3]">
                              {order.paymentMethod === 'payment_link'
                                ? lang === 'ar'
                                  ? 'رابط دفع'
                                  : 'Online'
                                : lang === 'ar'
                                  ? 'نقداً'
                                  : 'Bar'}
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[13px] bg-[#1C2024] border border-[#262B31] rounded-[12px] p-3">
                          <div className="space-y-1">
                            <p className="font-bold text-[#F4F5F6]">{order.customerName}</p>
                            <a
                              href={`tel:${order.customerPhone}`}
                              className="inline-flex items-center gap-1.5 text-[#FF8000] font-bold tabular-nums hover:underline"
                            >
                              <Phone className="w-3.5 h-3.5" />
                              <span>{order.customerPhone}</span>
                            </a>
                            {order.customerEmail && (
                              <a
                                href={`mailto:${encodeURIComponent(order.customerEmail)}`}
                                className="flex items-center gap-1.5 text-[12px] font-semibold text-[#60A5FA] hover:underline break-all"
                                dir="ltr"
                              >
                                <Mail className="w-3.5 h-3.5 shrink-0" />
                                <span>{order.customerEmail}</span>
                              </a>
                            )}
                          </div>

                          <div className="space-y-1">
                            <p className="font-semibold text-[#F4F5F6] flex items-start gap-1.5">
                              <MapPin className="w-4 h-4 text-[#FF8000] shrink-0 mt-0.5" />
                              <span className="break-words">{order.address}</span>
                            </p>
                            {order.orderMode === 'delivery' && (order.gpsText || order.address) && (
                              <a
                                href={
                                  order.gpsText
                                    ? `https://maps.google.com/?q=${order.gpsText}`
                                    : `https://maps.google.com/?q=${encodeURIComponent(`${order.address}, Rostock`)}`
                                }
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] font-bold text-[#60A5FA] hover:underline"
                              >
                                <span>
                                  {order.gpsText
                                    ? lang === 'ar'
                                      ? 'خريطة GPS'
                                      : 'GPS-Karte'
                                    : lang === 'ar'
                                      ? 'بحث Google Maps'
                                      : 'Google Maps'}
                                </span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          {order.items.map((item, idx) => (
                            <div
                              key={`${order.id}-item-${idx}`}
                              className="flex items-start justify-between gap-2 text-[13px]"
                            >
                              <span className="text-[#F4F5F6] font-medium">
                                <strong className="text-[#FF8000] tabular-nums">{item.qty}×</strong>{' '}
                                {item.itemNumber ? `#${item.itemNumber} ` : ''}
                                {lang === 'ar' ? item.nameAr : item.nameDe}
                                {item.variantLabel ? ` (${item.variantLabel})` : ''}
                              </span>
                              <span className="font-bold text-[#F4F5F6] tabular-nums shrink-0">
                                {formatEuro(item.unitPrice * item.qty)}
                              </span>
                            </div>
                          ))}

                          {order.notes && (
                            <p className="mt-2 pt-2 border-t border-[#262B31] text-[12px] font-semibold text-[#FF8000]">
                              {lang === 'ar' ? 'ملاحظات:' : 'Hinweis:'} {order.notes}
                            </p>
                          )}

                          <div className="pt-2 border-t border-[#262B31] flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#A3ACB3] tabular-nums">
                            <span>
                              {lang === 'ar' ? 'المجموع الفرعي (شامل الضريبة):' : 'inkl. MwSt.:'}{' '}
                              {formatEuro(Math.max(0, +(order.total - order.deliveryFee).toFixed(2)))}
                            </span>
                            {order.foodTax > 0 && (
                              <span>
                                {lang === 'ar' ? 'منها 7%:' : 'inkl. 7%:'} {formatEuro(order.foodTax)}
                              </span>
                            )}
                            {order.drinksTax > 0 && (
                              <span>
                                {lang === 'ar' ? 'منها 19%:' : 'inkl. 19%:'} {formatEuro(order.drinksTax)}
                              </span>
                            )}
                            <span>{lang === 'ar' ? 'توصيل:' : 'Lieferung:'} {formatEuro(order.deliveryFee)}</span>
                          </div>
                        </div>
                      </div>

                      <div className="pt-3 border-t border-[#262B31] flex flex-wrap gap-2">
                        {order.status === 'pending' && (
                          <button
                            type="button"
                            disabled={isUpdating}
                            onClick={() => handleOrderStatusChange(order, 'accepted')}
                            className="flex-1 min-w-[140px] h-11 px-3.5 rounded-[12px] bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-60 text-white font-display font-bold text-[13px] inline-flex items-center justify-center gap-1.5 transition-colors"
                          >
                            <Check className="w-4 h-4" />
                            <span>{lang === 'ar' ? 'استلام الطلب' : 'Annehmen'}</span>
                          </button>
                        )}

                        {(order.status === 'pending' || order.status === 'accepted') && (
                          <button
                            type="button"
                            disabled={isUpdating}
                            onClick={() => handleOrderStatusChange(order, 'preparing')}
                            className="h-11 px-3.5 rounded-[12px] bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white text-[12px] font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                          >
                            <ChefHat className="w-4 h-4" />
                            <span>{lang === 'ar' ? 'تحضير' : 'Zubereiten'}</span>
                          </button>
                        )}

                        {(order.status === 'accepted' || order.status === 'preparing') && (
                          <button
                            type="button"
                            disabled={isUpdating}
                            onClick={() => handleOrderStatusChange(order, 'delivering')}
                            className="h-11 px-3.5 rounded-[12px] bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-60 text-white text-[12px] font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                          >
                            <Truck className="w-4 h-4" />
                            <span>{lang === 'ar' ? 'توصيل' : 'Unterwegs'}</span>
                          </button>
                        )}

                        {order.status !== 'completed' && order.status !== 'cancelled' && (
                          <button
                            type="button"
                            disabled={isUpdating}
                            onClick={() => handleOrderStatusChange(order, 'completed')}
                            className="h-11 px-3.5 rounded-[12px] bg-[#262B31] hover:bg-[#323840] disabled:opacity-60 text-[#F4F5F6] text-[12px] font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                          >
                            <Check className="w-4 h-4" />
                            <span>{lang === 'ar' ? 'تم التسليم' : 'Fertig'}</span>
                          </button>
                        )}

                        {order.status === 'pending' && (
                          <button
                            type="button"
                            disabled={isUpdating}
                            onClick={() => handleOrderStatusChange(order, 'cancelled')}
                            className="h-11 px-3 rounded-[12px] bg-red-500/15 hover:bg-red-500/25 text-red-400 border border-red-500/35 text-[12px] font-bold inline-flex items-center gap-1.5 transition-colors"
                          >
                            <XCircle className="w-4 h-4" />
                            <span>{lang === 'ar' ? 'إلغاء' : 'Stornieren'}</span>
                          </button>
                        )}

                        {order.status === 'completed' || order.status === 'cancelled' ? (
                          <button
                            type="button"
                            disabled={isUpdating}
                            onClick={() => handleDeleteOrderFromList(order)}
                            className="h-11 px-3 rounded-[12px] bg-red-500/15 hover:bg-red-500/25 disabled:opacity-60 text-red-400 border border-red-500/35 text-[12px] font-bold inline-flex items-center gap-1.5 transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                            <span>{lang === 'ar' ? 'حذف' : 'Löschen'}</span>
                          </button>
                        ) : confirmDeleteOrderId === order.id ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isUpdating}
                              onClick={() => handleDeleteOrderFromList(order)}
                              className="h-11 px-3 rounded-[12px] bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-[12px] font-bold inline-flex items-center gap-1 transition-colors"
                            >
                              <Trash2 className="w-4 h-4" />
                              <span>{lang === 'ar' ? 'تأكيد' : 'Ja, löschen'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={isUpdating}
                              onClick={() => setConfirmDeleteOrderId(null)}
                              className="h-11 px-2.5 rounded-[12px] bg-[#1C2024] text-[#F4F5F6] border border-[#262B31] text-[12px] font-bold"
                            >
                              {lang === 'ar' ? 'إلغاء' : 'Nein'}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={isUpdating}
                            onClick={() => setConfirmDeleteOrderId(order.id)}
                            className="h-11 px-3 rounded-[12px] bg-red-500/15 hover:bg-red-500/25 disabled:opacity-60 text-red-400 border border-red-500/35 text-[12px] font-bold inline-flex items-center gap-1.5 transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                            <span>{lang === 'ar' ? 'حذف' : 'Löschen'}</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => handlePrintOrder(order)}
                          className="h-11 px-3.5 rounded-[12px] bg-[#1C2024] hover:bg-[#23282D] text-[#F4F5F6] border border-[#262B31] text-[12px] font-bold inline-flex items-center gap-1.5 transition-colors"
                        >
                          <Printer className="w-4 h-4 text-[#FF8000]" />
                          <span>{lang === 'ar' ? `طباعة (${paperWidth})` : `Bon ${paperWidth}`}</span>
                        </button>

                        <a
                          href={formatCustomerWhatsAppReply(
                            order.customerPhone,
                            order.orderNumber,
                            order.status
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="h-11 px-3.5 rounded-[12px] bg-[#22C55E]/15 hover:bg-[#22C55E]/25 text-[#4ADE80] border border-[#22C55E]/35 text-[12px] font-bold inline-flex items-center gap-1.5 transition-colors"
                        >
                          <MessageCircle className="w-4 h-4" />
                          <span>{lang === 'ar' ? 'واتساب' : 'WhatsApp'}</span>
                        </a>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Section 3: Complaints */}
        {activeSection === 'complaints' && (
          <div className="space-y-4">
            {complaints.length === 0 ? (
              <div className="bg-[#14171A] rounded-[16px] border border-[#262B31] p-8 text-center space-y-2">
                <MessageSquareWarning className="w-9 h-9 text-[#FF8000] mx-auto" />
                <p className="font-display text-[16px] font-bold text-[#F4F5F6]">
                  {lang === 'ar' ? 'لا توجد شكاوي أو ملاحظات حالياً' : 'Keine Beschwerden vorhanden'}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {complaints.map((c) => {
                  const statusMeta = COMPLAINT_STATUS_LABELS[c.status];
                  const catLabel = COMPLAINT_CATEGORY_LABELS[c.category];
                  const isUpdating = updatingComplaintId === c.id;
                  const createdStr = c.createdAt?.toDate
                    ? c.createdAt.toDate().toLocaleString(lang === 'ar' ? 'ar-EG' : 'de-DE', {
                        hour: '2-digit',
                        minute: '2-digit',
                        day: '2-digit',
                        month: '2-digit',
                      })
                    : '';

                  return (
                    <article
                      key={c.id}
                      className={`bg-[#14171A] rounded-[16px] border p-4 sm:p-5 space-y-3 ${
                        c.status === 'new' ? 'border-[#FF8000]' : 'border-[#262B31]'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2 pb-2.5 border-b border-[#262B31]">
                        <div>
                          <div className="flex items-center gap-2 text-[12px] text-[#A3ACB3] tabular-nums">
                            <span className="font-extrabold text-[#F4F5F6] text-[15px]">
                              #{c.complaintNumber}
                            </span>
                            {createdStr && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{createdStr}</span>
                              </>
                            )}
                          </div>
                          <p className="text-[12px] font-bold text-[#FF8000] mt-0.5">
                            {lang === 'ar' ? catLabel.ar : catLabel.de}
                          </p>
                        </div>

                        <span
                          className={`px-2.5 py-1 rounded-[8px] text-[11px] font-bold ${statusMeta.tone}`}
                        >
                          {lang === 'ar' ? statusMeta.ar : statusMeta.de}
                        </span>
                      </div>

                      <div className="bg-[#1C2024] border border-[#262B31] rounded-[12px] p-3 space-y-1 text-[13px]">
                        <p className="font-bold text-[#F4F5F6]">{c.customerName}</p>
                        {c.customerPhone && (
                          <a
                            href={`tel:${c.customerPhone}`}
                            className="inline-flex items-center gap-1.5 text-[#FF8000] font-bold tabular-nums hover:underline"
                          >
                            <Phone className="w-3.5 h-3.5" />
                            <span>{c.customerPhone}</span>
                          </a>
                        )}
                        {c.orderNumber && (
                          <p className="text-[12px] text-[#A3ACB3]">
                            {lang === 'ar' ? 'رقم الطلب:' : 'Bestell-Nr.:'} #{c.orderNumber}
                          </p>
                        )}
                      </div>

                      <p className="text-[13px] text-[#F4F5F6] leading-relaxed whitespace-pre-wrap">
                        {c.message}
                      </p>

                      <div>
                        <label className="block text-[11px] font-bold text-[#A3ACB3] mb-1">
                          {lang === 'ar' ? 'ملاحظة داخلية:' : 'Interne Notiz:'}
                        </label>
                        <input
                          type="text"
                          value={noteDrafts[c.id] ?? c.adminNote ?? ''}
                          onChange={(e) =>
                            setNoteDrafts((prev) => ({ ...prev, [c.id]: e.target.value }))
                          }
                          placeholder={
                            lang === 'ar'
                              ? 'تم التواصل مع الزبون / تم التعويض...'
                              : 'Notiz speichern...'
                          }
                          className="w-full h-10 px-3 rounded-[10px] bg-[#1C2024] border border-[#262B31] text-[#F4F5F6] placeholder:text-[#A3ACB3]/60 text-[12px] focus:border-[#FF8000] focus:outline-none"
                        />
                      </div>

                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          disabled={isUpdating}
                          onClick={() => handleComplaintStatusChange(c, 'reviewed')}
                          className="h-10 px-3.5 rounded-[10px] bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white text-[12px] font-bold transition-colors"
                        >
                          {lang === 'ar' ? 'قيد المراجعة' : 'In Bearbeitung'}
                        </button>
                        <button
                          type="button"
                          disabled={isUpdating}
                          onClick={() => handleComplaintStatusChange(c, 'resolved')}
                          className="h-10 px-3.5 rounded-[10px] bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-60 text-white text-[12px] font-bold transition-colors"
                        >
                          {lang === 'ar' ? 'تمت المعالجة' : 'Als gelöst markieren'}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Section 3b: Announcements, Offers & Customer Emails/Phones */}
        {activeSection === 'promotions' && (
          <AdminPromotionsSection
            lang={lang}
            orders={orders}
            contacts={customerContacts}
            campaigns={promoCampaigns}
          />
        )}

        {/* Section 3c: Editable Menu & Gross Prices (Owner & Supervisors) */}
        {activeSection === 'menu' && (
          <AdminMenuSection
            lang={lang}
            overrides={menuOverrides}
            actorUid={authState.user?.uid || ''}
            actorEmail={authState.user?.email || ''}
          />
        )}

        {/* Section 4: Supervisors Management (Owner ONLY) */}
        {activeSection === 'supervisors' && isOwner && (
          <div className="space-y-4">
            <form
              onSubmit={handleAddSupervisor}
              className="bg-[#14171A] rounded-[16px] border border-[#262B31] p-4 sm:p-5 space-y-3.5"
            >
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-[10px] bg-[#FF8000]/15 text-[#FF8000] flex items-center justify-center shrink-0">
                  <UserPlus className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="font-display text-[16px] font-extrabold text-[#F4F5F6]">
                    {lang === 'ar'
                      ? 'إضافة مشرف وتحديد كلمة مروره'
                      : 'Moderator hinzufügen & Passwort setzen'}
                  </h2>
                  <p className="text-[11.5px] text-[#A3ACB3]">
                    {lang === 'ar'
                      ? 'أدخل إيميل المشرف واختر له كلمة مرور أو رقماً سرياً (6 خانات على الأقل) ليدخل بهما مباشرة من هاتفه.'
                      : 'E-Mail eingeben und direkt ein Passwort festlegen, mit dem sich der Moderator anmelden kann.'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[12px] font-bold text-[#F4F5F6] mb-1">
                    {lang === 'ar'
                      ? 'البريد الإلكتروني للمشرف *'
                      : 'E-Mail-Adresse *'}
                  </label>
                  <input
                    type="email"
                    required
                    value={supEmail}
                    onChange={(e) => setSupEmail(e.target.value)}
                    placeholder="name@yahoo.com"
                    dir="ltr"
                    className="w-full h-11 px-3.5 rounded-[12px] bg-[#1C2024] border border-[#262B31] text-[13px] text-[#F4F5F6] placeholder:text-[#A3ACB3]/60 focus:outline-none focus:border-[#FF8000]"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-[#F4F5F6] mb-1">
                    {lang === 'ar' ? 'اسم المشرف / الوصف' : 'Name / Bezeichnung'}
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={supName}
                    onChange={(e) => setSupName(e.target.value)}
                    placeholder={lang === 'ar' ? 'مثال: كاشير الشفت المسائي' : 'z. B. Kasse / Schichtleiter'}
                    className="w-full h-11 px-3.5 rounded-[12px] bg-[#1C2024] border border-[#262B31] text-[13px] text-[#F4F5F6] placeholder:text-[#A3ACB3]/60 focus:outline-none focus:border-[#FF8000]"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-[#F4F5F6] mb-1">
                    {lang === 'ar'
                      ? 'كلمة مرور / رقم سري للدخول *'
                      : 'Login-Passwort (mind. 6) *'}
                  </label>
                  <div className="relative">
                    <input
                      type={showSupPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      autoComplete="new-password"
                      value={supPassword}
                      onChange={(e) => setSupPassword(e.target.value)}
                      placeholder="••••••"
                      dir="ltr"
                      className="w-full h-11 ps-3.5 pe-10 rounded-[12px] bg-[#1C2024] border border-[#262B31] text-[13px] text-[#F4F5F6] placeholder:text-[#A3ACB3]/60 focus:outline-none focus:border-[#FF8000]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSupPassword((prev) => !prev)}
                      aria-label={showSupPassword ? 'Hide password' : 'Show password'}
                      className="w-9 h-9 rounded-[8px] text-[#A3ACB3] hover:text-[#F4F5F6] flex items-center justify-center absolute top-1/2 -translate-y-1/2 end-1"
                    >
                      {showSupPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>

              {supStatus && (
                <p
                  className={`text-[12px] font-bold leading-relaxed ${
                    supStatus.isError ? 'text-red-400' : 'text-[#4ADE80]'
                  }`}
                >
                  {supStatus.text}
                </p>
              )}

              <button
                type="submit"
                disabled={supSubmitting}
                className="w-full sm:w-auto h-11 px-5 rounded-[12px] bg-[#FF8000] hover:bg-[#E67300] disabled:opacity-60 text-white font-display font-bold text-[13px] inline-flex items-center justify-center gap-2 transition-colors"
              >
                <UserPlus className="w-4 h-4" />
                <span>
                  {supSubmitting
                    ? lang === 'ar'
                      ? 'جاري الإنشاء...'
                      : 'Wird erstellt...'
                    : lang === 'ar'
                      ? 'إضافة المشرف وتفعيل دخوله'
                      : 'Moderator & Passwort anlegen'}
                </span>
              </button>
            </form>

            {/* Supervisors List */}
            <div className="space-y-2.5">
              <h3 className="font-display text-[15px] font-extrabold text-[#F4F5F6]">
                {lang === 'ar'
                  ? `قائمة المشرفين (${supervisors.length})`
                  : `Aktuelle Moderatoren (${supervisors.length})`}
              </h3>

              {supervisors.length === 0 ? (
                <div className="bg-[#14171A] rounded-[16px] border border-[#262B31] p-6 text-center text-[13px] text-[#A3ACB3]">
                  {lang === 'ar'
                    ? 'لم تتم إضافة مشرفين بعد. أنت المالك الوحيد حالياً.'
                    : 'Noch keine Moderatoren hinzugefügt.'}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {supervisors.map((sup) => (
                    <div
                      key={sup.id}
                      className="bg-[#14171A] rounded-[14px] border border-[#262B31] p-4 flex flex-col justify-between gap-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-display text-[15px] font-bold text-[#F4F5F6] truncate">
                            {sup.displayName}
                          </p>
                          <p className="text-[12px] text-[#A3ACB3] break-all" dir="ltr">
                            {sup.email}
                          </p>
                        </div>
                        <span
                          className={`px-2.5 py-0.5 rounded-[8px] text-[11px] font-bold shrink-0 ${
                            sup.active
                              ? 'bg-[#22C55E]/15 text-[#4ADE80]'
                              : 'bg-[#1C2024] text-[#A3ACB3]'
                          }`}
                        >
                          {sup.active
                            ? lang === 'ar'
                              ? 'مفعّل'
                              : 'Aktiv'
                            : lang === 'ar'
                              ? 'موقوف'
                              : 'Pausiert'}
                        </span>
                      </div>

                      {pwSupId === sup.id && (
                        <div className="p-3 rounded-[12px] bg-[#1C2024] border border-[#FF8000]/40 space-y-2.5">
                          <p className="text-[11.5px] font-bold text-[#F4F5F6]">
                            {lang === 'ar'
                              ? `إنشاء كلمة مرور / رقم سري لدخول (${sup.email}):`
                              : `Login-Passwort für ${sup.email} anlegen:`}
                          </p>
                          <div className="flex items-center gap-2">
                            <div className="relative flex-1">
                              <input
                                type={showPwDraft ? 'text' : 'password'}
                                minLength={6}
                                autoComplete="new-password"
                                value={pwDraft}
                                onChange={(e) => setPwDraft(e.target.value)}
                                placeholder="••••••"
                                dir="ltr"
                                className="w-full h-10 ps-3 pe-9 rounded-[10px] bg-[#0B0D0F] border border-[#262B31] text-[13px] text-[#F4F5F6] placeholder:text-[#A3ACB3]/60 focus:outline-none focus:border-[#FF8000]"
                              />
                              <button
                                type="button"
                                onClick={() => setShowPwDraft((prev) => !prev)}
                                aria-label={showPwDraft ? 'Hide password' : 'Show password'}
                                className="w-8 h-8 text-[#A3ACB3] hover:text-[#F4F5F6] flex items-center justify-center absolute top-1/2 -translate-y-1/2 end-1"
                              >
                                {showPwDraft ? (
                                  <EyeOff className="w-3.5 h-3.5" />
                                ) : (
                                  <Eye className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                            <button
                              type="button"
                              disabled={pwBusy}
                              onClick={() => void handleProvisionExistingSupervisorPassword(sup)}
                              className="h-10 px-3.5 rounded-[10px] bg-[#FF8000] hover:bg-[#E67300] disabled:opacity-60 text-white text-[12px] font-bold whitespace-nowrap"
                            >
                              {pwBusy
                                ? lang === 'ar'
                                  ? 'جاري...'
                                  : '...'
                                : lang === 'ar'
                                  ? 'حفظ وإنشاء'
                                  : 'Anlegen'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setPwSupId(null);
                                setPwDraft('');
                              }}
                              className="h-10 px-2.5 rounded-[10px] bg-[#0B0D0F] border border-[#262B31] text-[12px] text-[#A3ACB3]"
                            >
                              {lang === 'ar' ? 'إلغاء' : 'Abbruch'}
                            </button>
                          </div>
                        </div>
                      )}

                      {pwStatusById[sup.id] && (
                        <p
                          className={`text-[11.5px] font-bold leading-relaxed ${
                            pwStatusById[sup.id].isError ? 'text-red-400' : 'text-[#4ADE80]'
                          }`}
                        >
                          {pwStatusById[sup.id].text}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#262B31]">
                        <button
                          type="button"
                          onClick={() => {
                            setPwSupId((prev) => (prev === sup.id ? null : sup.id));
                            setPwDraft('');
                          }}
                          className="h-10 px-3 rounded-[10px] bg-[#FF8000]/15 hover:bg-[#FF8000]/25 border border-[#FF8000]/35 text-[12px] font-bold text-[#FF8000] inline-flex items-center justify-center gap-1.5 transition-colors"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                          <span>{lang === 'ar' ? 'تعيين كلمة مرور' : 'Passwort anlegen'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => void toggleSupervisorActive(sup, !sup.active)}
                          className="flex-1 h-10 px-3 rounded-[10px] bg-[#1C2024] hover:bg-[#23282D] border border-[#262B31] text-[12px] font-bold text-[#F4F5F6] inline-flex items-center justify-center gap-1.5 transition-colors"
                        >
                          {sup.active ? (
                            <>
                              <PauseCircle className="w-4 h-4 text-[#FF8000]" />
                              <span>{lang === 'ar' ? 'إيقاف مؤقت' : 'Pausieren'}</span>
                            </>
                          ) : (
                            <>
                              <PlayCircle className="w-4 h-4 text-[#4ADE80]" />
                              <span>{lang === 'ar' ? 'تفعيل' : 'Aktivieren'}</span>
                            </>
                          )}
                        </button>

                        {confirmRemoveSupId === sup.id ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmRemoveSupId(null);
                                void removeSupervisor(sup.id);
                              }}
                              className="h-10 px-3 rounded-[10px] bg-red-600 hover:bg-red-700 text-white text-[12px] font-bold"
                            >
                              {lang === 'ar' ? 'تأكيد الحذف' : 'Löschen'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmRemoveSupId(null)}
                              className="h-10 px-2.5 rounded-[10px] bg-[#1C2024] border border-[#262B31] text-[12px] text-[#F4F5F6]"
                            >
                              {lang === 'ar' ? 'تراجع' : 'Abbruch'}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmRemoveSupId(sup.id)}
                            className="h-10 px-3 rounded-[10px] bg-red-500/15 hover:bg-red-500/25 border border-red-500/35 text-red-400 text-[12px] font-bold inline-flex items-center gap-1.5"
                          >
                            <Trash2 className="w-4 h-4" />
                            <span>{lang === 'ar' ? 'حذف' : 'Entfernen'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Section 5: Device, Printer, Sound & Security Settings */}
        {activeSection === 'settings' && (
          <div className="space-y-4">
            {/* Sound & Alert Settings */}
            <div className="bg-[#14171A] rounded-[16px] border border-[#262B31] p-4 space-y-3">
              <h2 className="font-display text-[15px] font-extrabold text-[#F4F5F6]">
                {lang === 'ar' ? 'الجرس والتنبيهات' : 'Klingelton & Benachrichtigungen'}
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    unlockTabletAudio();
                    const next = !soundEnabled;
                    setSoundEnabled(next);
                    if (next) playNewOrderBell();
                    setAudioLocked(isTabletAudioLocked());
                  }}
                  className={`h-11 px-4 rounded-[12px] text-[13px] font-bold border inline-flex items-center justify-center gap-2 transition-colors ${
                    soundEnabled
                      ? 'bg-[#22C55E]/15 border-[#22C55E]/35 text-[#4ADE80]'
                      : 'bg-[#1C2024] border-[#262B31] text-[#A3ACB3]'
                  }`}
                >
                  {soundEnabled ? <Bell className="w-4 h-4" /> : <BellOff className="w-4 h-4" />}
                  <span>
                    {soundEnabled
                      ? lang === 'ar'
                        ? 'الجرس مفعل'
                        : 'Ton aktiviert'
                      : lang === 'ar'
                        ? 'الجرس صامت'
                        : 'Stummgeschaltet'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setRepeatRingPending((v) => !v)}
                  className={`h-11 px-4 rounded-[12px] text-[13px] font-bold border transition-colors ${
                    repeatRingPending
                      ? 'bg-[#FF8000]/15 border-[#FF8000]/40 text-[#FF8000]'
                      : 'bg-[#1C2024] border-[#262B31] text-[#A3ACB3]'
                  }`}
                >
                  {repeatRingPending
                    ? lang === 'ar'
                      ? 'رنين متكرر كل 8 ثوانٍ'
                      : 'Dauerton (alle 8 Sek.)'
                    : lang === 'ar'
                      ? 'رنة واحدة فقط'
                      : 'Nur Einzelton'}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    unlockTabletAudio();
                    playNewOrderBell();
                    setAudioLocked(isTabletAudioLocked());
                  }}
                  className="h-11 px-4 rounded-[12px] bg-[#FF8000] hover:bg-[#E67300] text-white text-[13px] font-bold"
                >
                  {lang === 'ar' ? 'تجربة رنة الجرس الآن' : 'Klingelton testen'}
                </button>
              </div>
            </div>

            {/* Thermal Printer Paper Width */}
            <div className="bg-[#14171A] rounded-[16px] border border-[#262B31] p-4 space-y-3">
              <h2 className="font-display text-[15px] font-extrabold text-[#F4F5F6]">
                {lang === 'ar' ? 'حجم ورق الطابعة الحرارية' : 'Thermodrucker-Papierformat'}
              </h2>
              <div className="grid grid-cols-2 gap-2.5">
                {(['58mm', '80mm'] as const).map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => handleChangePaperWidth(w)}
                    className={`h-11 px-4 rounded-[12px] text-[13px] font-bold border tabular-nums transition-colors ${
                      paperWidth === w
                        ? 'bg-[#FF8000] border-[#FF8000] text-white'
                        : 'bg-[#1C2024] border-[#262B31] text-[#F4F5F6]'
                    }`}
                  >
                    {w}{' '}
                    {w === '80mm'
                      ? lang === 'ar'
                        ? '(SUNMI V2s PLUS)'
                        : '(SUNMI V2s PLUS)'
                      : lang === 'ar'
                        ? '(قياسي)'
                        : '(Standard)'}
                  </button>
                ))}
              </div>
            </div>

            {/* Account & Storefront Switch */}
            <div className="bg-[#14171A] rounded-[16px] border border-[#262B31] p-4 space-y-3">
              <h2 className="font-display text-[15px] font-extrabold text-[#F4F5F6]">
                {lang === 'ar' ? 'الحساب والواجهة' : 'Konto & Menü'}
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={onExitAdmin}
                  className="h-11 px-4 rounded-[12px] bg-[#1C2024] hover:bg-[#23282D] border border-[#262B31] text-[#F4F5F6] text-[13px] font-bold inline-flex items-center justify-center gap-2"
                >
                  <Store className="w-4 h-4 text-[#FF8000]" />
                  <span>{lang === 'ar' ? 'معاينة المنيو للزبائن' : 'Kunden-Menü ansehen'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleLockTablet}
                  className="h-11 px-4 rounded-[12px] bg-[#1C2024] hover:bg-[#23282D] border border-[#262B31] text-[#F4F5F6] text-[13px] font-bold inline-flex items-center justify-center gap-2"
                >
                  <Lock className="w-4 h-4 text-[#FF8000]" />
                  <span>{lang === 'ar' ? 'قفل برمز التشفير' : 'PIN sperren'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleFullSignOut()}
                  className="h-11 px-4 rounded-[12px] bg-red-500/15 hover:bg-red-500/25 border border-red-500/35 text-red-400 text-[13px] font-bold inline-flex items-center justify-center gap-2"
                >
                  <LogOut className="w-4 h-4" />
                  <span>{lang === 'ar' ? 'تسجيل الخروج الكامل' : 'Vollständig abmelden'}</span>
                </button>
              </div>
            </div>

            {/* Rotate Kitchen PIN (Owner ONLY) */}
            {isOwner && (
              <form
                onSubmit={handleRotatePin}
                className="bg-[#14171A] rounded-[16px] border border-[#262B31] p-4 space-y-3"
              >
                <div className="flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-[#FF8000]" />
                  <h2 className="font-display text-[15px] font-extrabold text-[#F4F5F6]">
                    {lang === 'ar' ? 'تغيير الرقم السري للخزنة (PIN)' : 'Küchen-PIN ändern'}
                  </h2>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-[#F4F5F6] mb-1">
                      {lang === 'ar' ? 'الرقم السري الجديد' : 'Neue PIN'}
                    </label>
                    <input
                      type="password"
                      inputMode="numeric"
                      value={newPin}
                      onChange={(e) => setNewPin(e.target.value)}
                      placeholder="••••••"
                      dir="ltr"
                      className="w-full h-10 px-3 rounded-[10px] bg-[#1C2024] border border-[#262B31] text-[13px] text-[#F4F5F6] placeholder:text-[#A3ACB3]/60 focus:outline-none focus:border-[#FF8000]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-[#F4F5F6] mb-1">
                      {lang === 'ar' ? 'تأكيد الرقم الجديد' : 'PIN bestätigen'}
                    </label>
                    <input
                      type="password"
                      inputMode="numeric"
                      value={newPinConfirm}
                      onChange={(e) => setNewPinConfirm(e.target.value)}
                      placeholder="••••••"
                      dir="ltr"
                      className="w-full h-10 px-3 rounded-[10px] bg-[#1C2024] border border-[#262B31] text-[13px] text-[#F4F5F6] placeholder:text-[#A3ACB3]/60 focus:outline-none focus:border-[#FF8000]"
                    />
                  </div>
                </div>
                {pinRotateStatus && (
                  <p
                    className={`text-[12px] font-bold ${
                      pinRotateStatus.isError ? 'text-red-400' : 'text-[#4ADE80]'
                    }`}
                  >
                    {pinRotateStatus.text}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={isRotatingPin}
                  className="h-10 px-4 rounded-[10px] bg-[#FF8000] hover:bg-[#E67300] disabled:opacity-60 text-white text-[12px] font-bold transition-colors"
                >
                  {isRotatingPin
                    ? lang === 'ar'
                      ? 'جاري الحفظ...'
                      : 'Speichern...'
                    : lang === 'ar'
                      ? 'حفظ الرقم الجديد'
                      : 'Neue PIN speichern'}
                </button>
              </form>
            )}
          </div>
        )}
      </main>

      {/* Sticky Bottom Thumb Launcher Dock tailored for handheld POS terminals */}
      <nav
        aria-label="POS Launcher Navigation"
        className="fixed bottom-0 left-0 right-0 z-40 h-16 bg-[#14171A]/95 backdrop-blur-md border-t border-[#262B31] print:hidden"
      >
        <div
          className={`max-w-[1280px] mx-auto h-full grid ${
            isOwner ? 'grid-cols-7' : 'grid-cols-6'
          } items-center`}
        >
          <button
            type="button"
            onClick={() => setActiveSection('launcher')}
            className={`h-full flex flex-col items-center justify-center gap-0.5 px-0.5 text-[9px] font-bold transition-colors ${
              activeSection === 'launcher' ? 'text-[#FF8000]' : 'text-[#A3ACB3] hover:text-[#F4F5F6]'
            }`}
          >
            <LayoutGrid className="w-5 h-5" />
            <span className="truncate max-w-full">{lang === 'ar' ? 'اللانشر' : 'Start'}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSection('orders')}
            className={`relative h-full flex flex-col items-center justify-center gap-0.5 px-0.5 text-[9px] font-bold transition-colors ${
              activeSection === 'orders' ? 'text-[#FF8000]' : 'text-[#A3ACB3] hover:text-[#F4F5F6]'
            }`}
          >
            <div className="relative">
              <ChefHat className="w-5 h-5" />
              {pendingCount > 0 && (
                <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[#FF8000] text-white text-[9px] font-extrabold flex items-center justify-center tabular-nums">
                  {pendingCount}
                </span>
              )}
            </div>
            <span className="truncate max-w-full">{lang === 'ar' ? 'الطلبات' : 'Orders'}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSection('menu')}
            className={`h-full flex flex-col items-center justify-center gap-0.5 px-0.5 text-[9px] font-bold transition-colors ${
              activeSection === 'menu' ? 'text-[#FF8000]' : 'text-[#A3ACB3] hover:text-[#F4F5F6]'
            }`}
          >
            <UtensilsCrossed className="w-5 h-5" />
            <span className="truncate max-w-full">{lang === 'ar' ? 'المنيو' : 'Menü'}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSection('complaints')}
            className={`relative h-full flex flex-col items-center justify-center gap-0.5 px-0.5 text-[9px] font-bold transition-colors ${
              activeSection === 'complaints' ? 'text-[#FF8000]' : 'text-[#A3ACB3] hover:text-[#F4F5F6]'
            }`}
          >
            <div className="relative">
              <MessageSquareWarning className="w-5 h-5" />
              {newComplaintsCount > 0 && (
                <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[#FF8000] text-white text-[9px] font-extrabold flex items-center justify-center tabular-nums">
                  {newComplaintsCount}
                </span>
              )}
            </div>
            <span className="truncate max-w-full">{lang === 'ar' ? 'الشكاوي' : 'Meld.'}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSection('promotions')}
            className={`h-full flex flex-col items-center justify-center gap-0.5 px-0.5 text-[9px] font-bold transition-colors ${
              activeSection === 'promotions' ? 'text-[#FF8000]' : 'text-[#A3ACB3] hover:text-[#F4F5F6]'
            }`}
          >
            <Megaphone className="w-5 h-5" />
            <span className="truncate max-w-full">{lang === 'ar' ? 'العروض' : 'Werbung'}</span>
          </button>

          {isOwner && (
            <button
              type="button"
              onClick={() => setActiveSection('supervisors')}
              className={`h-full flex flex-col items-center justify-center gap-0.5 px-0.5 text-[9px] font-bold transition-colors ${
                activeSection === 'supervisors'
                  ? 'text-[#FF8000]'
                  : 'text-[#A3ACB3] hover:text-[#F4F5F6]'
              }`}
            >
              <Users className="w-5 h-5" />
              <span className="truncate max-w-full">{lang === 'ar' ? 'المشرفون' : 'Team'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setActiveSection('settings')}
            className={`h-full flex flex-col items-center justify-center gap-0.5 px-0.5 text-[9px] font-bold transition-colors ${
              activeSection === 'settings' ? 'text-[#FF8000]' : 'text-[#A3ACB3] hover:text-[#F4F5F6]'
            }`}
          >
            <Settings className="w-5 h-5" />
            <span className="truncate max-w-full">{lang === 'ar' ? 'الجهاز' : 'Gerät'}</span>
          </button>
        </div>
      </nav>
    </div>
  );
}
