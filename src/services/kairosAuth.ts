import { deleteApp, initializeApp } from 'firebase/app';
import {
  User,
  createUserWithEmailAndPassword,
  getAuth,
  getRedirectResult,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
} from 'firebase/auth';
import {
  Timestamp,
  Unsubscribe,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '@/firebase-applet-config.json';
import { OperationType, auth, db, googleProvider, handleFirestoreError } from '@/src/firebase';
import { sha256Base64 } from '@/src/utils/kitchenCrypto';

export const OWNER_EMAIL = 'yamenalmalek@gmail.com';

export type StaffRole = 'guest' | 'customer' | 'supervisor' | 'owner';

export interface SupervisorRecord {
  id: string;
  email: string;
  displayName: string;
  role: 'supervisor';
  active: boolean;
  addedByUid: string;
  addedByEmail: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export async function emailToSupervisorDocId(email: string): Promise<string> {
  const normalized = email.trim().toLowerCase();
  const digest = await sha256Base64(normalized);
  return `sup_${digest.replace(/=+$/, '')}`;
}

export function isOwnerEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return email.trim().toLowerCase() === OWNER_EMAIL;
}

export async function resolveUserStaffRole(user: User | null): Promise<StaffRole> {
  if (!user) return 'guest';
  if (!user.emailVerified || !user.email) return 'customer';

  const normalized = user.email.trim().toLowerCase();
  if (normalized === OWNER_EMAIL) {
    return 'owner';
  }

  try {
    const supId = await emailToSupervisorDocId(normalized);
    const ref = doc(db, 'supervisors', supId);
    let snap;
    try {
      snap = await getDocFromServer(ref);
    } catch {
      snap = await getDoc(ref);
    }
    if (snap.exists() && snap.data()?.active === true) {
      return 'supervisor';
    }
  } catch {
    // Non-supervisors receive permission denied or missing doc -> treat as customer
  }

  return 'customer';
}

export function getAuthErrorCode(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    return String((err as { code?: string }).code || '');
  }
  return '';
}

export function formatAuthErrorMessage(err: unknown, lang: 'ar' | 'de'): string {
  const code = getAuthErrorCode(err);
  const host = typeof window !== 'undefined' ? window.location.hostname : '';

  if (code === 'auth/unauthorized-domain') {
    return lang === 'ar'
      ? `هذا النطاق (${host}) غير مضاف في Firebase Authentication -> Settings -> Authorized domains.`
      : `Diese Domain (${host}) ist in Firebase Authentication unter „Authorized domains“ noch nicht freigegeben.`;
  }
  if (code === 'auth/operation-not-allowed') {
    return lang === 'ar'
      ? 'طريقة تسجيل الدخول غير مفعّلة بعد في Firebase Console (Authentication -> Sign-in method -> فعّل Email/Password و Google).'
      : 'Diese Anmeldemethode ist in der Firebase Console (Authentication -> Sign-in method) noch nicht aktiviert.';
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return lang === 'ar'
      ? 'البريد الإلكتروني أو كلمة المرور غير صحيحة. تأكد من كتابتهما بشكل صحيح، أو اطلب من المالك تعيين كلمة مرور لحسابك من قسم المشرفين.'
      : 'E-Mail oder Passwort ist falsch. Bitte prüfen oder vom Inhaber ein Passwort festlegen lassen.';
  }
  if (code === 'auth/email-already-in-use') {
    return lang === 'ar'
      ? 'هذا البريد مسجّل بالفعل. انتقل إلى «تسجيل دخول» أو اضغط «نسيت كلمة المرور؟» لإعادة تعيينها.'
      : 'Diese E-Mail ist bereits registriert. Bitte melden Sie sich an oder nutzen Sie „Passwort vergessen?“.';
  }
  if (code === 'auth/weak-password') {
    return lang === 'ar'
      ? 'كلمة المرور ضعيفة. يرجى اختيار كلمة مرور من 6 أحرف على الأقل.'
      : 'Das Passwort ist zu schwach. Bitte mindestens 6 Zeichen wählen.';
  }
  if (code === 'auth/invalid-email') {
    return lang === 'ar'
      ? 'صيغة البريد الإلكتروني غير صحيحة.'
      : 'Bitte geben Sie eine gültige E-Mail-Adresse ein.';
  }
  if (code === 'auth/missing-password') {
    return lang === 'ar'
      ? 'يرجى إدخال كلمة المرور.'
      : 'Bitte geben Sie ein Passwort ein.';
  }
  if (code === 'auth/user-disabled') {
    return lang === 'ar'
      ? 'تم تعطيل هذا الحساب من قبل الإدارة.'
      : 'Dieses Konto wurde deaktiviert.';
  }
  if (code === 'auth/too-many-requests') {
    return lang === 'ar'
      ? 'محاولات كثيرة متتالية. انتظر قليلاً ثم حاول مرة أخرى.'
      : 'Zu viele Versuche. Bitte kurz warten und erneut versuchen.';
  }
  if (code === 'auth/popup-blocked') {
    return lang === 'ar'
      ? 'المتصفح منع نافذة تسجيل الدخول المنبثقة. اسمح بالنوافذ المنبثقة لهذا الموقع وحاول مرة أخرى.'
      : 'Pop-up wurde vom Browser blockiert. Bitte Pop-ups für diese Seite erlauben und erneut versuchen.';
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return lang === 'ar'
      ? 'تم إغلاق نافذة Google قبل إتمام تسجيل الدخول.'
      : 'Das Google-Anmeldefenster wurde vor Abschluss geschlossen.';
  }
  if (code === 'auth/network-request-failed') {
    return lang === 'ar'
      ? 'تعذر الاتصال بسبب ضعف أو انقطاع الإنترنت.'
      : 'Netzwerkfehler. Bitte Internetverbindung prüfen.';
  }

  return lang === 'ar'
    ? `تعذر إتمام العملية${code ? ` (${code})` : ''}. حاول مرة أخرى.`
    : `Vorgang fehlgeschlagen${code ? ` (${code})` : ''}. Bitte erneut versuchen.`;
}

export function subscribeAuthSession(
  onChange: (state: { ready: boolean; user: User | null; role: StaffRole }) => void,
  onRedirectError?: (err: unknown) => void
): () => void {
  void getRedirectResult(auth).catch((err) => {
    if (onRedirectError) {
      onRedirectError(err);
    }
  });

  return onAuthStateChanged(auth, (user) => {
    if (!user) {
      onChange({ ready: true, user: null, role: 'guest' });
      return;
    }
    void resolveUserStaffRole(user).then((role) => {
      onChange({ ready: true, user, role });
    });
  });
}

export async function signInWithEmailPassword(email: string, password: string): Promise<User> {
  const cleanEmail = email.trim().toLowerCase();
  const credential = await signInWithEmailAndPassword(auth, cleanEmail, password);
  return credential.user;
}

export async function registerWithEmailPassword(
  email: string,
  password: string
): Promise<{ user: User; verificationSent: boolean }> {
  const cleanEmail = email.trim().toLowerCase();
  const credential = await createUserWithEmailAndPassword(auth, cleanEmail, password);
  let verificationSent = false;
  try {
    await sendEmailVerification(credential.user);
    verificationSent = true;
  } catch {
    verificationSent = false;
  }
  return { user: credential.user, verificationSent };
}

export async function sendVerificationEmailToCurrentUser(): Promise<void> {
  const current = auth.currentUser;
  if (!current) {
    throw new Error('NO_USER');
  }
  await sendEmailVerification(current);
}

export async function sendPasswordResetForEmail(email: string): Promise<void> {
  const cleanEmail = email.trim().toLowerCase();
  await sendPasswordResetEmail(auth, cleanEmail);
}

export async function refreshCurrentUserAuthSession(): Promise<{
  user: User | null;
  role: StaffRole;
}> {
  const current = auth.currentUser;
  if (!current) {
    return { user: null, role: 'guest' };
  }
  await reload(current);
  await current.getIdToken(true);
  const role = await resolveUserStaffRole(current);
  return { user: current, role };
}

export async function signInWithGoogleAccount(options?: {
  allowRedirectFallback?: boolean;
}): Promise<User | null> {
  try {
    const result = await signInWithPopup(auth, googleProvider);
    return result.user;
  } catch (err) {
    const code = getAuthErrorCode(err);
    const isTopWindow = typeof window !== 'undefined' && window.self === window.top;

    if (
      options?.allowRedirectFallback &&
      isTopWindow &&
      (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment')
    ) {
      await signInWithRedirect(auth, googleProvider);
      return null;
    }
    throw err;
  }
}

export async function signOutAccount(): Promise<void> {
  await signOut(auth);
}

export function subscribeSupervisors(
  onData: (supervisors: SupervisorRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = 'supervisors';
  const q = query(collection(db, path), where('role', '==', 'supervisor'), limit(100));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: SupervisorRecord[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<SupervisorRecord, 'id'>),
      }));
      list.sort((a, b) => {
        const ta = a.createdAt?.toMillis ? a.createdAt.toMillis() : Date.now();
        const tb = b.createdAt?.toMillis ? b.createdAt.toMillis() : Date.now();
        return tb - ta;
      });
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}

export async function addSupervisor(params: {
  email: string;
  displayName: string;
}): Promise<void> {
  const current = auth.currentUser;
  if (!current || !current.email || !isOwnerEmail(current.email)) {
    throw new Error('OWNER_ONLY');
  }

  const cleanEmail = params.email.trim().toLowerCase().slice(0, 160);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('INVALID_EMAIL');
  }
  if (cleanEmail === OWNER_EMAIL) {
    throw new Error('OWNER_ALREADY_ADMIN');
  }

  const cleanName = (params.displayName.trim() || cleanEmail.split('@')[0] || 'Supervisor').slice(
    0,
    80
  );
  const supId = await emailToSupervisorDocId(cleanEmail);
  const path = `supervisors/${supId}`;

  try {
    await setDoc(doc(db, 'supervisors', supId), {
      email: cleanEmail,
      displayName: cleanName,
      role: 'supervisor',
      active: true,
      addedByUid: current.uid.slice(0, 128),
      addedByEmail: current.email.trim().toLowerCase().slice(0, 160),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export type ProvisionSupervisorResult =
  | 'created'
  | 'created_no_email'
  | 'already_exists';

/**
 * Creates a supervisor's Email/Password Firebase Auth account using an isolated
 * secondary Firebase App instance so the currently signed-in owner is never logged out.
 * Passwords are sent directly to Firebase Auth and are NEVER stored in Firestore.
 */
export async function provisionSupervisorAuthAccount(
  email: string,
  password: string
): Promise<ProvisionSupervisorResult> {
  const cleanEmail = email.trim().toLowerCase().slice(0, 160);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('INVALID_EMAIL');
  }
  if (password.length < 6) {
    throw new Error('WEAK_PASSWORD');
  }

  const secondaryName = `kairos-sup-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const secondaryApp = initializeApp(firebaseConfig, secondaryName);
  const secondaryAuth = getAuth(secondaryApp);

  try {
    const credential = await createUserWithEmailAndPassword(
      secondaryAuth,
      cleanEmail,
      password
    );
    try {
      await sendEmailVerification(credential.user);
      return 'created';
    } catch {
      return 'created_no_email';
    }
  } catch (err) {
    const code = getAuthErrorCode(err);
    if (code === 'auth/email-already-in-use') {
      return 'already_exists';
    }
    throw err;
  } finally {
    await signOut(secondaryAuth).catch(() => {});
    await deleteApp(secondaryApp).catch(() => {});
  }
}

export async function toggleSupervisorActive(
  supervisor: SupervisorRecord,
  nextActive: boolean
): Promise<void> {
  const path = `supervisors/${supervisor.id}`;
  try {
    await updateDoc(doc(db, 'supervisors', supervisor.id), {
      displayName: supervisor.displayName.slice(0, 80),
      active: nextActive,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function removeSupervisor(supervisorId: string): Promise<void> {
  const path = `supervisors/${supervisorId}`;
  try {
    await deleteDoc(doc(db, 'supervisors', supervisorId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
