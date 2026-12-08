import {
  User,
  getRedirectResult,
  onAuthStateChanged,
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

export function subscribeAuthSession(
  onChange: (state: { ready: boolean; user: User | null; role: StaffRole }) => void
): () => void {
  void getRedirectResult(auth).catch(() => {});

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

export async function signInWithGoogleAccount(options?: {
  allowRedirectFallback?: boolean;
}): Promise<User | null> {
  try {
    const result = await signInWithPopup(auth, googleProvider);
    return result.user;
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: string }).code)
        : '';

    if (
      options?.allowRedirectFallback &&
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
