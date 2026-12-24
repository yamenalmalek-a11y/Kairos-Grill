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
  writeBatch,
} from 'firebase/firestore';
import { getDownloadURL, ref as storageRef, uploadBytesResumable } from 'firebase/storage';
import {
  CartEntry,
  CartTotals,
  KairosDish,
  MenuCategoryId,
  getEntryUnitPrice,
} from '@/src/data/kairosData';
import { OperationType, auth, db, handleFirestoreError, storage } from '@/src/firebase';
import {
  KitchenVaultPayload,
  UnlockedKitchenCredentials,
  decryptPiiPayload,
  encryptPiiPayload,
  generateKitchenVaultForPin,
  reencryptVaultForNewPin,
  unlockKitchenVaultWithPin,
  warmupRsaPublicKey,
} from '@/src/utils/kitchenCrypto';

export const SHOP_ID = 'kairos_rostock' as const;
const VAULT_DOC_ID = 'rostock';

let cachedVaultPublicKeyJwk: string | null = null;
const decryptedOrderCache = new Map<
  string,
  {
    ciphertext: string;
    customerName: string;
    customerPhone: string;
    customerEmail: string;
    address: string;
    gpsText: string;
    notes: string;
  }
>();
const decryptedComplaintCache = new Map<
  string,
  {
    ciphertext: string;
    customerName: string;
    customerPhone: string;
    message: string;
  }
>();
const decryptedContactCache = new Map<
  string,
  {
    ciphertext: string;
    customerName: string;
    customerPhone: string;
    customerEmail: string;
    lastOrderNumber: string;
  }
>();

async function getVaultPublicKeyJwkFast(): Promise<string | null> {
  if (cachedVaultPublicKeyJwk) return cachedVaultPublicKeyJwk;
  const vault = await fetchKitchenVault();
  if (vault?.publicKeyJwk) {
    cachedVaultPublicKeyJwk = vault.publicKeyJwk;
    return vault.publicKeyJwk;
  }
  return null;
}

export function prefetchKitchenPublicKey(): void {
  void getVaultPublicKeyJwkFast().then((jwk) => {
    if (jwk) {
      void warmupRsaPublicKey(jwk);
    }
  });
}

export type OrderStatus =
  | 'pending'
  | 'accepted'
  | 'preparing'
  | 'delivering'
  | 'completed'
  | 'cancelled';

export interface OrderItemPayload {
  dishId: string;
  itemNumber: string;
  nameAr: string;
  nameDe: string;
  variantLabel: string;
  qty: number;
  unitPrice: number;
  taxRate: number;
}

export interface OrderRecord {
  id: string;
  shopId: string;
  orderNumber: string;
  piiEncrypted: boolean;
  encryptedPii: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  orderMode: 'delivery' | 'pickup';
  address: string;
  gpsText: string;
  paymentMethod: 'cash' | 'payment_link';
  notes: string;
  items: OrderItemPayload[];
  subtotal: number;
  foodTax: number;
  drinksTax: number;
  deliveryFee: number;
  total: number;
  status: OrderStatus;
  lastActionId: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface OrderTrackingRecord {
  id: string;
  orderNumber: string;
  status: OrderStatus;
  statusMessageAr: string;
  statusMessageDe: string;
  total: number;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface KitchenVaultDoc extends KitchenVaultPayload {
  lastActionId: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

function generateSecureId(prefix: string): string {
  const bytes = new Uint8Array(14);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

export function getStatusMessages(status: OrderStatus): { ar: string; de: string } {
  switch (status) {
    case 'pending':
      return {
        ar: 'تم إرسال الطلب إلى المطعم — بانتظار التأكيد',
        de: 'Bestellung ans Restaurant gesendet — Warten auf Bestätigung',
      };
    case 'accepted':
      return {
        ar: 'تم استلام طلبك في مطعم Kairos Grill بنجاح!',
        de: 'Ihre Bestellung wurde von Kairos Grill angenommen!',
      };
    case 'preparing':
      return {
        ar: 'طلبك قيد التحضير الآن طازجاً في المطبخ',
        de: 'Ihre Bestellung wird gerade frisch zubereitet',
      };
    case 'delivering':
      return {
        ar: 'طلبك خرج للتوصيل وهو في الطريق إليك',
        de: 'Ihre Bestellung ist unterwegs zu Ihnen',
      };
    case 'completed':
      return {
        ar: 'تم تسليم الطلب بنجاح — صحتين وعافية!',
        de: 'Bestellung abgeschlossen — Guten Appetit!',
      };
    case 'cancelled':
      return {
        ar: 'تم إلغاء الطلب — يرجى التواصل مع المطعم للاستفسار',
        de: 'Bestellung storniert — Bitte kontaktieren Sie uns',
      };
  }
}

export async function fetchKitchenVault(): Promise<KitchenVaultDoc | null> {
  try {
    const snap = await getDoc(doc(db, 'kitchenVault', VAULT_DOC_ID));
    if (!snap.exists()) return null;
    return snap.data() as KitchenVaultDoc;
  } catch {
    return null;
  }
}

async function fetchKitchenVaultFresh(): Promise<KitchenVaultDoc | null> {
  try {
    const snap = await getDocFromServer(doc(db, 'kitchenVault', VAULT_DOC_ID));
    if (!snap.exists()) return null;
    return snap.data() as KitchenVaultDoc;
  } catch {
    return fetchKitchenVault();
  }
}

export async function initializeKitchenVault(
  pin: string
): Promise<UnlockedKitchenCredentials> {
  const { vault, credentials } = await generateKitchenVaultForPin(pin);
  try {
    await setDoc(doc(db, 'kitchenVault', VAULT_DOC_ID), {
      ...vault,
      lastActionId: 'init',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    if (vault.publicKeyJwk) {
      cachedVaultPublicKeyJwk = vault.publicKeyJwk;
      void warmupRsaPublicKey(vault.publicKeyJwk);
    }
    return credentials;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `kitchenVault/${VAULT_DOC_ID}`);
  }
}

export async function verifyAndUnlockKitchenVault(
  pin: string
): Promise<UnlockedKitchenCredentials> {
  const vault = await fetchKitchenVaultFresh();
  if (!vault) {
    throw new Error('VAULT_NOT_INITIALIZED');
  }
  return unlockKitchenVaultWithPin(vault, pin);
}

export async function rotateKitchenPin(
  credentials: UnlockedKitchenCredentials,
  newPin: string
): Promise<void> {
  const updated = await reencryptVaultForNewPin(
    credentials.privateKeyJwk,
    credentials.adminWriteSecret,
    newPin
  );
  const proofId = generateSecureId('prf');
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'adminProofs', proofId), {
      targetType: 'vault',
      targetId: VAULT_DOC_ID,
      targetStatus: 'pin_rotate',
      adminSecret: credentials.adminWriteSecret,
      createdAt: serverTimestamp(),
    });
    batch.update(doc(db, 'kitchenVault', VAULT_DOC_ID), {
      encryptedVaultBlob: updated.encryptedVaultBlob,
      salt: updated.salt,
      iv: updated.iv,
      lastActionId: proofId,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `kitchenVault/${VAULT_DOC_ID}`);
  }
}

export async function createLiveOrder(params: {
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  orderMode: 'delivery' | 'pickup';
  address: string;
  gpsCoords?: { lat: number; lng: number } | null;
  paymentMethod: 'cash' | 'payment_link';
  notes?: string;
  items: CartEntry[];
  totals: CartTotals;
}): Promise<string> {
  const orderId = generateSecureId('ord');
  const contactId = generateSecureId('cnt');

  const boundedItems: OrderItemPayload[] = params.items.slice(0, 50).map((entry) => ({
    dishId: entry.dish.id.slice(0, 64),
    itemNumber: (entry.dish.itemNumber || '').slice(0, 12),
    nameAr: entry.dish.nameAr.slice(0, 100),
    nameDe: entry.dish.nameDe.slice(0, 100),
    variantLabel: entry.variant
      ? `${entry.variant.labelAr} / ${entry.variant.labelDe}`.slice(0, 60)
      : '',
    qty: Math.max(1, entry.quantity),
    unitPrice: Number(getEntryUnitPrice(entry).toFixed(2)),
    taxRate: entry.dish.taxRate,
  }));

  const cleanName = params.customerName.trim().slice(0, 80);
  const cleanPhone = params.customerPhone.trim().slice(0, 32);
  const cleanEmail = (params.customerEmail || '').trim().toLowerCase().slice(0, 160);
  const cleanAddress =
    params.orderMode === 'pickup'
      ? 'Abholung vor Ort'
      : params.address.trim().slice(0, 240);
  const gpsText = params.gpsCoords
    ? `${params.gpsCoords.lat.toFixed(6)},${params.gpsCoords.lng.toFixed(6)}`.slice(0, 64)
    : '';
  const cleanNotes = (params.notes || '').trim().slice(0, 300);

  const publicKeyJwk = await getVaultPublicKeyJwkFast();
  let piiEncrypted = false;
  let encryptedPii = '';
  let contactEncryptedPii = '';

  if (publicKeyJwk) {
    try {
      encryptedPii = await encryptPiiPayload(publicKeyJwk, {
        customerName: cleanName,
        customerPhone: cleanPhone,
        customerEmail: cleanEmail,
        address: cleanAddress,
        gpsText,
        notes: cleanNotes,
      });
      contactEncryptedPii = await encryptPiiPayload(publicKeyJwk, {
        customerName: cleanName,
        customerPhone: cleanPhone,
        customerEmail: cleanEmail,
        lastOrderNumber: params.orderNumber.slice(0, 32),
      });
      piiEncrypted = true;
    } catch {
      piiEncrypted = false;
      encryptedPii = '';
      contactEncryptedPii = '';
    }
  }

  const initialMsg = getStatusMessages('pending');

  const orderDocPayload = {
    shopId: SHOP_ID,
    orderNumber: params.orderNumber.slice(0, 32),
    piiEncrypted,
    encryptedPii,
    customerName: piiEncrypted ? 'Geschützt' : cleanName,
    customerPhone: piiEncrypted ? '***' : cleanPhone,
    orderMode: params.orderMode,
    address: piiEncrypted
      ? params.orderMode === 'pickup'
        ? 'Abholung vor Ort'
        : 'Geschützt'
      : cleanAddress,
    gpsText: piiEncrypted ? '' : gpsText,
    paymentMethod: params.paymentMethod,
    notes: piiEncrypted ? '' : cleanNotes,
    items: boundedItems,
    subtotal: Number(params.totals.subtotal.toFixed(2)),
    foodTax: Number(params.totals.foodTax.toFixed(2)),
    drinksTax: Number(params.totals.drinksTax.toFixed(2)),
    deliveryFee: Number(params.totals.deliveryFee.toFixed(2)),
    total: Number(params.totals.total.toFixed(2)),
    status: 'pending' as OrderStatus,
    lastActionId: 'created',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const trackingDocPayload = {
    orderNumber: params.orderNumber.slice(0, 32),
    status: 'pending' as OrderStatus,
    statusMessageAr: initialMsg.ar.slice(0, 200),
    statusMessageDe: initialMsg.de.slice(0, 200),
    total: Number(params.totals.total.toFixed(2)),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const contactDocPayload = {
    shopId: SHOP_ID,
    piiEncrypted,
    encryptedPii: contactEncryptedPii,
    customerName: piiEncrypted ? 'Geschützt' : cleanName,
    customerPhone: piiEncrypted ? '***' : cleanPhone,
    customerEmail: piiEncrypted ? (cleanEmail ? '***' : '') : cleanEmail,
    source: 'order' as const,
    lastOrderNumber: params.orderNumber.slice(0, 32),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'orders', orderId), orderDocPayload);
    batch.set(doc(db, 'orderTracking', orderId), trackingDocPayload);
    batch.set(doc(db, 'customerContacts', contactId), contactDocPayload);
    await batch.commit();
    return orderId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `orders/${orderId}`);
  }
}

export async function decryptOrderRecord(
  order: OrderRecord,
  privateKey: CryptoKey
): Promise<OrderRecord> {
  if (!order.piiEncrypted || !order.encryptedPii) {
    return order;
  }
  const cached = decryptedOrderCache.get(order.id);
  if (cached && cached.ciphertext === order.encryptedPii) {
    return {
      ...order,
      customerName: cached.customerName,
      customerPhone: cached.customerPhone,
      customerEmail: cached.customerEmail,
      address: cached.address,
      gpsText: cached.gpsText,
      notes: cached.notes,
    };
  }

  const pii = await decryptPiiPayload<{
    customerName?: string;
    customerPhone?: string;
    customerEmail?: string;
    address?: string;
    gpsText?: string;
    notes?: string;
  }>(privateKey, order.encryptedPii);

  if (!pii) return order;
  const resolved = {
    customerName: pii.customerName || order.customerName,
    customerPhone: pii.customerPhone || order.customerPhone,
    customerEmail: pii.customerEmail || '',
    address: pii.address || order.address,
    gpsText: pii.gpsText ?? order.gpsText,
    notes: pii.notes ?? order.notes,
  };
  decryptedOrderCache.set(order.id, {
    ciphertext: order.encryptedPii,
    ...resolved,
  });

  return {
    ...order,
    ...resolved,
  };
}

export function subscribeOrderTracking(
  orderId: string,
  onData: (tracking: OrderTrackingRecord | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = `orderTracking/${orderId}`;
  return onSnapshot(
    doc(db, 'orderTracking', orderId),
    (snapshot) => {
      if (!snapshot.exists()) {
        onData(null);
        return;
      }
      onData({
        id: snapshot.id,
        ...(snapshot.data() as Omit<OrderTrackingRecord, 'id'>),
      });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}

export function subscribeAdminOrders(
  privateKey: CryptoKey,
  onData: (orders: OrderRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'orders'), where('shopId', '==', SHOP_ID), limit(250));
  return onSnapshot(
    q,
    (snapshot) => {
      const rawList: OrderRecord[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<OrderRecord, 'id'>),
      }));

      void Promise.all(rawList.map((o) => decryptOrderRecord(o, privateKey))).then(
        (decrypted) => {
          decrypted.sort((a, b) => {
            const ta = a.createdAt?.toMillis ? a.createdAt.toMillis() : Date.now();
            const tb = b.createdAt?.toMillis ? b.createdAt.toMillis() : Date.now();
            return tb - ta;
          });
          onData(decrypted);
        }
      );
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'orders');
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}

export async function updateOrderStatus(
  orderId: string,
  status: OrderStatus,
  adminWriteSecret: string
): Promise<void> {
  const messages = getStatusMessages(status);
  const proofId = generateSecureId('prf');
  const path = `orders/${orderId}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'adminProofs', proofId), {
      targetType: 'order',
      targetId: orderId,
      targetStatus: status,
      adminSecret: adminWriteSecret,
      createdAt: serverTimestamp(),
    });
    batch.update(doc(db, 'orders', orderId), {
      status,
      lastActionId: proofId,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'orderTracking', orderId), {
      status,
      statusMessageAr: messages.ar.slice(0, 200),
      statusMessageDe: messages.de.slice(0, 200),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteOrderRecord(
  order: Pick<OrderRecord, 'id' | 'status' | 'lastActionId'>,
  adminWriteSecret: string
): Promise<void> {
  const path = `orders/${order.id}`;
  try {
    const hasDeletableProof =
      (order.status === 'completed' || order.status === 'cancelled') &&
      Boolean(order.lastActionId) &&
      order.lastActionId !== 'created' &&
      order.lastActionId.length >= 20;

    if (!hasDeletableProof) {
      await updateOrderStatus(order.id, 'cancelled', adminWriteSecret);
    }

    await deleteDoc(doc(db, 'orders', order.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export type ComplaintCategory =
  | 'delivery_delay'
  | 'food_quality'
  | 'missing_item'
  | 'service'
  | 'other';

export type ComplaintStatus = 'new' | 'reviewed' | 'resolved';

export interface ComplaintRecord {
  id: string;
  shopId: string;
  complaintNumber: string;
  piiEncrypted: boolean;
  encryptedPii: string;
  customerName: string;
  customerPhone: string;
  orderNumber: string;
  category: ComplaintCategory;
  message: string;
  status: ComplaintStatus;
  adminNote: string;
  lastActionId: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export async function createComplaint(params: {
  customerName: string;
  customerPhone?: string;
  orderNumber?: string;
  category: ComplaintCategory;
  message: string;
}): Promise<{ complaintId: string; complaintNumber: string }> {
  const complaintId = generateSecureId('cmp');
  const complaintNumber = `CMP-${Math.floor(1000 + Math.random() * 9000)}`;

  const cleanName = params.customerName.trim().slice(0, 80);
  const cleanPhone = (params.customerPhone || '').trim().slice(0, 32);
  const cleanMessage = params.message.trim().slice(0, 600);

  const publicKeyJwk = await getVaultPublicKeyJwkFast();
  let piiEncrypted = false;
  let encryptedPii = '';

  if (publicKeyJwk) {
    try {
      encryptedPii = await encryptPiiPayload(publicKeyJwk, {
        customerName: cleanName,
        customerPhone: cleanPhone,
        message: cleanMessage,
      });
      piiEncrypted = true;
    } catch {
      piiEncrypted = false;
      encryptedPii = '';
    }
  }

  const payload = {
    shopId: SHOP_ID,
    complaintNumber: complaintNumber.slice(0, 32),
    piiEncrypted,
    encryptedPii,
    customerName: piiEncrypted ? 'Geschützt' : cleanName,
    customerPhone: piiEncrypted ? '' : cleanPhone,
    orderNumber: (params.orderNumber || '').trim().slice(0, 32),
    category: params.category,
    message: piiEncrypted ? 'Geschützt' : cleanMessage,
    status: 'new' as ComplaintStatus,
    adminNote: '',
    lastActionId: 'created',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'complaints', complaintId), payload);
    await batch.commit();
    return { complaintId, complaintNumber };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `complaints/${complaintId}`);
  }
}

export function subscribeAdminComplaints(
  privateKey: CryptoKey,
  onData: (complaints: ComplaintRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'complaints'), where('shopId', '==', SHOP_ID), limit(150));
  return onSnapshot(
    q,
    (snapshot) => {
      const rawList: ComplaintRecord[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<ComplaintRecord, 'id'>),
      }));

      void Promise.all(
        rawList.map(async (c) => {
          if (!c.piiEncrypted || !c.encryptedPii) return c;
          const cached = decryptedComplaintCache.get(c.id);
          if (cached && cached.ciphertext === c.encryptedPii) {
            return {
              ...c,
              customerName: cached.customerName,
              customerPhone: cached.customerPhone,
              message: cached.message,
            };
          }
          const pii = await decryptPiiPayload<{
            customerName?: string;
            customerPhone?: string;
            message?: string;
          }>(privateKey, c.encryptedPii);
          if (!pii) return c;
          const resolved = {
            customerName: pii.customerName || c.customerName,
            customerPhone: pii.customerPhone ?? c.customerPhone,
            message: pii.message || c.message,
          };
          decryptedComplaintCache.set(c.id, {
            ciphertext: c.encryptedPii,
            ...resolved,
          });
          return {
            ...c,
            ...resolved,
          };
        })
      ).then((decrypted) => {
        decrypted.sort((a, b) => {
          const ta = a.createdAt?.toMillis ? a.createdAt.toMillis() : Date.now();
          const tb = b.createdAt?.toMillis ? b.createdAt.toMillis() : Date.now();
          return tb - ta;
        });
        onData(decrypted);
      });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'complaints');
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}

export async function updateComplaintStatus(
  complaintId: string,
  status: ComplaintStatus,
  adminNote: string,
  adminWriteSecret: string
): Promise<void> {
  const proofId = generateSecureId('prf');
  const path = `complaints/${complaintId}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'adminProofs', proofId), {
      targetType: 'complaint',
      targetId: complaintId,
      targetStatus: status,
      adminSecret: adminWriteSecret,
      createdAt: serverTimestamp(),
    });
    batch.update(doc(db, 'complaints', complaintId), {
      status,
      adminNote: adminNote.trim().slice(0, 300),
      lastActionId: proofId,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ======================================================
// CUSTOMER CONTACTS DIRECTORY (E2EE PROTECTED)
// ======================================================

export interface CustomerContactRecord {
  id: string;
  shopId: string;
  piiEncrypted: boolean;
  encryptedPii: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  source: 'order' | 'manual';
  lastOrderNumber: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export function subscribeAdminCustomerContacts(
  privateKey: CryptoKey,
  onData: (contacts: CustomerContactRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(
    collection(db, 'customerContacts'),
    where('shopId', '==', SHOP_ID),
    limit(500)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const rawList: CustomerContactRecord[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<CustomerContactRecord, 'id'>),
      }));

      void Promise.all(
        rawList.map(async (c) => {
          if (!c.piiEncrypted || !c.encryptedPii) return c;
          const cached = decryptedContactCache.get(c.id);
          if (cached && cached.ciphertext === c.encryptedPii) {
            return {
              ...c,
              customerName: cached.customerName,
              customerPhone: cached.customerPhone,
              customerEmail: cached.customerEmail,
              lastOrderNumber: cached.lastOrderNumber,
            };
          }
          const pii = await decryptPiiPayload<{
            customerName?: string;
            customerPhone?: string;
            customerEmail?: string;
            lastOrderNumber?: string;
          }>(privateKey, c.encryptedPii);
          if (!pii) return c;
          const resolved = {
            customerName: pii.customerName || c.customerName,
            customerPhone: pii.customerPhone ?? '',
            customerEmail: pii.customerEmail ?? '',
            lastOrderNumber: pii.lastOrderNumber ?? c.lastOrderNumber,
          };
          decryptedContactCache.set(c.id, {
            ciphertext: c.encryptedPii,
            ...resolved,
          });
          return {
            ...c,
            ...resolved,
          };
        })
      ).then((decrypted) => {
        decrypted.sort((a, b) => {
          const ta = a.createdAt?.toMillis ? a.createdAt.toMillis() : Date.now();
          const tb = b.createdAt?.toMillis ? b.createdAt.toMillis() : Date.now();
          return tb - ta;
        });
        onData(decrypted);
      });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'customerContacts');
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}

export async function createManualCustomerContact(params: {
  customerName: string;
  customerPhone: string;
  customerEmail: string;
}): Promise<string> {
  const contactId = generateSecureId('cnt');
  const cleanName = params.customerName.trim().slice(0, 80) || 'Kunde';
  const cleanPhone = params.customerPhone.trim().slice(0, 32);
  const cleanEmail = params.customerEmail.trim().toLowerCase().slice(0, 160);

  const publicKeyJwk = await getVaultPublicKeyJwkFast();
  let piiEncrypted = false;
  let encryptedPii = '';

  if (publicKeyJwk) {
    try {
      encryptedPii = await encryptPiiPayload(publicKeyJwk, {
        customerName: cleanName,
        customerPhone: cleanPhone,
        customerEmail: cleanEmail,
        lastOrderNumber: '',
      });
      piiEncrypted = true;
    } catch {
      piiEncrypted = false;
      encryptedPii = '';
    }
  }

  try {
    await setDoc(doc(db, 'customerContacts', contactId), {
      shopId: SHOP_ID,
      piiEncrypted,
      encryptedPii,
      customerName: piiEncrypted ? 'Geschützt' : cleanName,
      customerPhone: piiEncrypted ? (cleanPhone ? '***' : '') : cleanPhone,
      customerEmail: piiEncrypted ? (cleanEmail ? '***' : '') : cleanEmail,
      source: 'manual',
      lastOrderNumber: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return contactId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `customerContacts/${contactId}`);
  }
}

export async function deleteCustomerContact(contactId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'customerContacts', contactId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `customerContacts/${contactId}`);
  }
}

// ======================================================
// PROMO CAMPAIGNS (ANNOUNCEMENTS & OFFERS + VIDEO)
// ======================================================

export type PromoCampaignType = 'announcement' | 'offer';

export interface PromoCampaignRecord {
  id: string;
  shopId: string;
  campaignType: PromoCampaignType;
  titleAr: string;
  titleDe: string;
  messageAr: string;
  messageDe: string;
  videoUrl: string;
  active: boolean;
  showOnStartup: boolean;
  createdByUid: string;
  createdByEmail: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

const SAFE_VIDEO_URL_REGEX = /^(https?:\/\/|\/assets\/)[a-zA-Z0-9_\-./?=&%:+~#]+$/;

export function isSafePromoVideoUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return true;
  if (trimmed.length > 1000) return false;
  return SAFE_VIDEO_URL_REGEX.test(trimmed);
}

export async function uploadPromoVideoFile(
  file: File,
  onProgress?: (pct: number) => void
): Promise<string> {
  if (!file.type.startsWith('video/')) {
    throw new Error('INVALID_VIDEO_TYPE');
  }
  if (file.size > 60 * 1024 * 1024) {
    throw new Error('VIDEO_TOO_LARGE');
  }
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64) || 'promo.mp4';
  const filePath = `promo_videos/${Date.now()}_${safeName}`;
  const fileRef = storageRef(storage, filePath);

  return new Promise<string>((resolve, reject) => {
    const task = uploadBytesResumable(fileRef, file, {
      contentType: file.type || 'video/mp4',
    });

    task.on(
      'state_changed',
      (snapshot) => {
        if (onProgress && snapshot.totalBytes > 0) {
          onProgress(Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100));
        }
      },
      (err) => {
        reject(err);
      },
      () => {
        void getDownloadURL(task.snapshot.ref)
          .then((downloadUrl) => resolve(downloadUrl))
          .catch(reject);
      }
    );
  });
}

export function subscribePublicPromoCampaigns(
  onData: (campaigns: PromoCampaignRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(
    collection(db, 'promoCampaigns'),
    where('shopId', '==', SHOP_ID),
    where('active', '==', true),
    limit(20)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const list: PromoCampaignRecord[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<PromoCampaignRecord, 'id'>),
      }));
      list.sort((a, b) => {
        const ta = a.updatedAt?.toMillis ? a.updatedAt.toMillis() : Date.now();
        const tb = b.updatedAt?.toMillis ? b.updatedAt.toMillis() : Date.now();
        return tb - ta;
      });
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'promoCampaigns');
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}

export function subscribeAdminPromoCampaigns(
  onData: (campaigns: PromoCampaignRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'promoCampaigns'), where('shopId', '==', SHOP_ID), limit(50));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: PromoCampaignRecord[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<PromoCampaignRecord, 'id'>),
      }));
      list.sort((a, b) => {
        const ta = a.updatedAt?.toMillis ? a.updatedAt.toMillis() : Date.now();
        const tb = b.updatedAt?.toMillis ? b.updatedAt.toMillis() : Date.now();
        return tb - ta;
      });
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'promoCampaigns');
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}

export async function publishPromoCampaign(params: {
  campaignType: PromoCampaignType;
  titleAr: string;
  titleDe?: string;
  messageAr: string;
  messageDe?: string;
  videoUrl: string;
  active: boolean;
  showOnStartup: boolean;
}): Promise<string> {
  const user = auth.currentUser;
  if (!user || !user.email) {
    throw new Error('AUTH_REQUIRED');
  }
  const cleanVideoUrl = params.videoUrl.trim().slice(0, 1000);
  if (!isSafePromoVideoUrl(cleanVideoUrl)) {
    throw new Error('INVALID_VIDEO_URL');
  }

  const campaignId = generateSecureId('prm');
  const cleanTitleAr = params.titleAr.trim().slice(0, 140) || 'عرض جديد من Kairos Grill';
  const cleanTitleDe = (params.titleDe || params.titleAr).trim().slice(0, 140);
  const cleanMessageAr = params.messageAr.trim().slice(0, 1000);
  const cleanMessageDe = (params.messageDe || params.messageAr).trim().slice(0, 1000);

  try {
    await setDoc(doc(db, 'promoCampaigns', campaignId), {
      shopId: SHOP_ID,
      campaignType: params.campaignType,
      titleAr: cleanTitleAr,
      titleDe: cleanTitleDe,
      messageAr: cleanMessageAr,
      messageDe: cleanMessageDe,
      videoUrl: cleanVideoUrl,
      active: params.active,
      showOnStartup: params.showOnStartup,
      createdByUid: user.uid.slice(0, 128),
      createdByEmail: user.email.trim().toLowerCase().slice(0, 160),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return campaignId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `promoCampaigns/${campaignId}`);
  }
}

export async function updatePromoCampaignStatus(
  campaign: PromoCampaignRecord,
  updates: { active?: boolean; showOnStartup?: boolean }
): Promise<void> {
  const path = `promoCampaigns/${campaign.id}`;
  try {
    await updateDoc(doc(db, 'promoCampaigns', campaign.id), {
      shopId: campaign.shopId,
      campaignType: campaign.campaignType,
      titleAr: campaign.titleAr,
      titleDe: campaign.titleDe,
      messageAr: campaign.messageAr,
      messageDe: campaign.messageDe,
      videoUrl: campaign.videoUrl,
      active: updates.active ?? campaign.active,
      showOnStartup: updates.showOnStartup ?? campaign.showOnStartup,
      createdByUid: campaign.createdByUid,
      createdByEmail: campaign.createdByEmail,
      createdAt: campaign.createdAt ?? serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deletePromoCampaign(campaignId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'promoCampaigns', campaignId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `promoCampaigns/${campaignId}`);
  }
}

// ======================================================
// LIVE MENU ITEMS (CRUD OVERRIDES & CUSTOM DISHES)
// ======================================================

export type MenuDishCategory = Exclude<MenuCategoryId, 'all'>;

export interface MenuItemOverrideRecord {
  id: string;
  shopId: string;
  dishId: string;
  deleted: boolean;
  isCustom: boolean;
  category: MenuDishCategory;
  itemNumber: string;
  nameDe: string;
  nameAr: string;
  descDe: string;
  descAr: string;
  price: number;
  taxRate: 0.07 | 0.19;
  unitDe: string;
  unitAr: string;
  image: string;
  updatedByUid: string;
  updatedByEmail: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface MenuItemInput {
  dishId?: string;
  isCustom: boolean;
  category: MenuDishCategory;
  itemNumber: string;
  nameDe: string;
  nameAr: string;
  descDe: string;
  descAr: string;
  price: number;
  taxRate: 0.07 | 0.19;
  unitDe: string;
  unitAr: string;
  image: string;
}

const VALID_MENU_CATEGORIES: ReadonlySet<string> = new Set([
  'mezze',
  'saj',
  'sandwiches',
  'grill',
  'pizza',
  'burger',
  'kids_snacks',
  'pasta',
  'schnitzel',
  'torten',
  'drinks',
  'catering',
]);

function sanitizeMenuImageUrl(url: string): string {
  const trimmed = url.trim().slice(0, 1000);
  if (!trimmed) return '';
  return SAFE_VIDEO_URL_REGEX.test(trimmed) ? trimmed : '';
}

async function compressMenuImageFile(file: File): Promise<{ blob: Blob; contentType: string; ext: string }> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return { blob: file, contentType: file.type || 'image/jpeg', ext: 'jpg' };
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('IMAGE_DECODE_FAILED'));
      el.src = objectUrl;
    });
    const maxDim = 900;
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const targetW = Math.max(1, Math.round(img.width * scale));
    const targetH = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { blob: file, contentType: file.type || 'image/jpeg', ext: 'jpg' };
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);
    const compressed = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.82)
    );
    if (!compressed) {
      return { blob: file, contentType: file.type || 'image/jpeg', ext: 'jpg' };
    }
    return { blob: compressed, contentType: 'image/jpeg', ext: 'jpg' };
  } catch {
    return { blob: file, contentType: file.type || 'image/jpeg', ext: 'jpg' };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function uploadMenuItemImageFile(
  file: File,
  onProgress?: (pct: number) => void
): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('INVALID_IMAGE_TYPE');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('IMAGE_TOO_LARGE');
  }
  const { blob, contentType, ext } = await compressMenuImageFile(file);
  const baseName =
    file.name
      .replace(/\.[^/.]+$/, '')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 40) || 'dish';
  const filePath = `menu_images/${Date.now()}_${baseName}.${ext}`;
  const fileRef = storageRef(storage, filePath);

  return new Promise<string>((resolve, reject) => {
    const task = uploadBytesResumable(fileRef, blob, {
      contentType,
      cacheControl: 'public,max-age=31536000',
    });

    task.on(
      'state_changed',
      (snapshot) => {
        if (onProgress && snapshot.totalBytes > 0) {
          onProgress(Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100));
        }
      },
      (err) => {
        reject(err);
      },
      () => {
        void getDownloadURL(task.snapshot.ref)
          .then((downloadUrl) => resolve(downloadUrl))
          .catch(reject);
      }
    );
  });
}

function clampGrossPrice(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.min(5000, Math.round(value * 100) / 100);
}

function normalizeMenuCategory(cat: string): MenuDishCategory {
  return (VALID_MENU_CATEGORIES.has(cat) ? cat : 'grill') as MenuDishCategory;
}

export function subscribeMenuItems(
  onChange: (overrides: MenuItemOverrideRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'menuItems'), where('shopId', '==', SHOP_ID), limit(500));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: MenuItemOverrideRecord[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<MenuItemOverrideRecord, 'id'>),
      }));
      onChange(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'menuItems');
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}

export function applyMenuOverrides(
  baseMenu: KairosDish[],
  overrides: MenuItemOverrideRecord[]
): KairosDish[] {
  if (!overrides.length) return baseMenu;
  const map = new Map<string, MenuItemOverrideRecord>();
  for (const ov of overrides) {
    map.set(ov.dishId || ov.id, ov);
  }

  const result: KairosDish[] = [];
  const seen = new Set<string>();

  for (const dish of baseMenu) {
    seen.add(dish.id);
    const ov = map.get(dish.id);
    if (!ov) {
      result.push(dish);
      continue;
    }
    if (ov.deleted) continue;

    result.push({
      ...dish,
      category: normalizeMenuCategory(ov.category),
      itemNumber: ov.itemNumber ? ov.itemNumber : dish.itemNumber,
      nameDe: ov.nameDe || dish.nameDe,
      nameAr: ov.nameAr || dish.nameAr,
      descDe: ov.descDe ?? dish.descDe,
      descAr: ov.descAr ?? dish.descAr,
      price: clampGrossPrice(ov.price),
      taxRate: ov.taxRate === 0.19 ? 0.19 : 0.07,
      unitDe: ov.unitDe || dish.unitDe,
      unitAr: ov.unitAr || dish.unitAr,
      image: ov.image ? sanitizeMenuImageUrl(ov.image) || dish.image : dish.image,
      priceIsGross: true,
    });
  }

  const customItems = overrides
    .filter((ov) => ov.isCustom && !ov.deleted && !seen.has(ov.dishId || ov.id))
    .sort((a, b) => {
      const ta = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
      const tb = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
      return ta - tb;
    });

  for (const ov of customItems) {
    const id = ov.dishId || ov.id;
    result.push({
      id,
      itemNumber: ov.itemNumber || undefined,
      category: normalizeMenuCategory(ov.category),
      nameDe: ov.nameDe,
      nameAr: ov.nameAr,
      descDe: ov.descDe || '',
      descAr: ov.descAr || '',
      price: clampGrossPrice(ov.price),
      taxRate: ov.taxRate === 0.19 ? 0.19 : 0.07,
      unitDe: ov.unitDe || 'Portion',
      unitAr: ov.unitAr || 'وجبة',
      image: sanitizeMenuImageUrl(ov.image) || '/kairos-logo.png',
      cropPosition: 'center center',
      priceIsGross: true,
    });
  }

  return result;
}

export async function saveMenuItemOverride(
  input: MenuItemInput,
  actorUid: string,
  actorEmail: string
): Promise<string> {
  const dishId = (input.dishId && input.dishId.trim()) || generateSecureId('custom');
  const safePath = `menuItems/${dishId}`;
  const cleanNameDe = (input.nameDe.trim() || input.nameAr.trim()).slice(0, 120);
  const cleanNameAr = (input.nameAr.trim() || input.nameDe.trim()).slice(0, 120);
  if (!cleanNameDe || !cleanNameAr) {
    throw new Error('MENU_NAME_REQUIRED');
  }
  const cleanCategory = normalizeMenuCategory(input.category);
  const cleanTaxRate: 0.07 | 0.19 = input.taxRate === 0.19 ? 0.19 : 0.07;
  const cleanPrice = clampGrossPrice(input.price);
  const cleanImage = sanitizeMenuImageUrl(input.image);

  const payload = {
    shopId: SHOP_ID,
    dishId,
    deleted: false,
    isCustom: Boolean(input.isCustom),
    category: cleanCategory,
    itemNumber: input.itemNumber.trim().slice(0, 16),
    nameDe: cleanNameDe,
    nameAr: cleanNameAr,
    descDe: input.descDe.trim().slice(0, 400),
    descAr: input.descAr.trim().slice(0, 400),
    price: cleanPrice,
    taxRate: cleanTaxRate,
    unitDe: input.unitDe.trim().slice(0, 40),
    unitAr: input.unitAr.trim().slice(0, 40),
    image: cleanImage,
    updatedByUid: actorUid.slice(0, 128),
    updatedByEmail: actorEmail.trim().toLowerCase().slice(0, 160),
    updatedAt: serverTimestamp(),
  };

  try {
    const docRef = doc(db, 'menuItems', dishId);
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      const existingData = snap.data() as Partial<MenuItemOverrideRecord>;
      await setDoc(docRef, {
        ...payload,
        createdAt: existingData.createdAt ?? serverTimestamp(),
      });
    } else {
      await setDoc(docRef, {
        ...payload,
        createdAt: serverTimestamp(),
      });
    }
    return dishId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, safePath);
  }
}

export async function deleteOrHideMenuItem(
  dish: KairosDish,
  isCustom: boolean,
  actorUid: string,
  actorEmail: string
): Promise<void> {
  const safePath = `menuItems/${dish.id}`;
  try {
    const docRef = doc(db, 'menuItems', dish.id);
    if (isCustom) {
      await deleteDoc(docRef);
      return;
    }
    const snap = await getDoc(docRef);
    const createdAt = snap.exists()
      ? (snap.data() as Partial<MenuItemOverrideRecord>).createdAt ?? serverTimestamp()
      : serverTimestamp();
    await setDoc(docRef, {
      shopId: SHOP_ID,
      dishId: dish.id,
      deleted: true,
      isCustom: false,
      category: normalizeMenuCategory(dish.category),
      itemNumber: (dish.itemNumber || '').slice(0, 16),
      nameDe: dish.nameDe.trim().slice(0, 120) || dish.id,
      nameAr: dish.nameAr.trim().slice(0, 120) || dish.id,
      descDe: (dish.descDe || '').trim().slice(0, 400),
      descAr: (dish.descAr || '').trim().slice(0, 400),
      price: clampGrossPrice(dish.price),
      taxRate: dish.taxRate === 0.19 ? 0.19 : 0.07,
      unitDe: (dish.unitDe || '').trim().slice(0, 40),
      unitAr: (dish.unitAr || '').trim().slice(0, 40),
      image: '',
      updatedByUid: actorUid.slice(0, 128),
      updatedByEmail: actorEmail.trim().toLowerCase().slice(0, 160),
      createdAt,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, safePath);
  }
}

export async function restoreBuiltInMenuItem(dishId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'menuItems', dishId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `menuItems/${dishId}`);
  }
}

