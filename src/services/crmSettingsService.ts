import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { sanitizeOrderForTracking } from '../lib/utils';
import {
  BankSettings,
  ClientRecord,
  FIELD_LIMITS,
  NotificationSettings,
  OrderRecord,
} from '../types/domain';
import { syncTelegramPreferencesToServer } from './apiClient';

export const DEFAULT_BANK_SETTINGS: BankSettings = {
  qrMode: 'vietqr_dynamic',
  uploadedQrUrl: '',
  bankName: '',
  accountNumber: '',
  accountName: '',
  vietqrBankBin: '',
  vietqrTemplate: 'compact2',
  updatedAt: new Date().toISOString(),
};

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  telegramNotifyRevision: true,
  telegramNotifyMessage: true,
  telegramNotifyDeadline: true,
  updatedAt: new Date().toISOString(),
};

export function subscribeClients(
  onData: (clients: ClientRecord[]) => void
): () => void {
  const q = query(collection(db, 'clients'), orderBy('updatedAt', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      const list: ClientRecord[] = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<ClientRecord, 'id'>),
      }));
      onData(list);
    },
    (error) => {
      console.warn('[Firestore] subscribeClients error:', error);
    }
  );
}

export async function saveClient(
  client: Omit<ClientRecord, 'id' | 'createdAt' | 'updatedAt'>,
  existingId?: string,
  existingCreatedAt?: string
): Promise<string> {
  const now = new Date().toISOString();
  const id = existingId || `cli_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const path = `clients/${id}`;
  const payload: Omit<ClientRecord, 'id'> = {
    displayName: client.displayName.trim().slice(0, FIELD_LIMITS.clientNameMax),
    zaloNumber: (client.zaloNumber || '').trim().slice(0, FIELD_LIMITS.zaloMax),
    socialLink: (client.socialLink || '').trim().slice(0, FIELD_LIMITS.socialLinkMax),
    schoolMajor: (client.schoolMajor || '').trim().slice(0, FIELD_LIMITS.schoolMax),
    tier: client.tier,
    notes: (client.notes || '').trim().slice(0, FIELD_LIMITS.clientNotesMax),
    createdAt: existingCreatedAt || now,
    updatedAt: now,
  };

  try {
    await setDoc(doc(db, 'clients', id), payload);
    return id;
  } catch (error) {
    handleFirestoreError(error, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function syncClientDisplayNameOnOrders(
  clientId: string,
  displayName: string,
  orders: OrderRecord[]
): Promise<void> {
  const safeName = displayName.trim().slice(0, FIELD_LIMITS.clientNameMax);
  if (!clientId || !safeName) return;
  const targetOrders = orders.filter(
    (o) => o.clientId === clientId && o.clientDisplayName !== safeName
  );
  if (targetOrders.length === 0) return;

  const now = new Date().toISOString();
  const CHUNK_SIZE = 450;
  try {
    for (let i = 0; i < targetOrders.length; i += CHUNK_SIZE) {
      const batch = writeBatch(db);
      targetOrders.slice(i, i + CHUNK_SIZE).forEach((ord) => {
        batch.update(doc(db, 'orders', ord.id), {
          clientDisplayName: safeName,
          updatedAt: now,
        });
      });
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'orders');
  }
}

export async function deleteClient(clientId: string): Promise<void> {
  const path = `clients/${clientId}`;
  try {
    await deleteDoc(doc(db, 'clients', clientId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeBankSettings(
  onData: (settings: BankSettings) => void
): () => void {
  const ref = doc(db, 'settings', 'bankConfig');
  return onSnapshot(
    ref,
    (snap) => {
      if (snap.exists()) {
        onData(snap.data() as BankSettings);
      } else {
        onData(DEFAULT_BANK_SETTINGS);
      }
    },
    (error) => {
      console.warn('[Firestore] subscribeBankSettings error:', error);
      onData(DEFAULT_BANK_SETTINGS);
    }
  );
}

export async function saveBankSettings(
  settings: Omit<BankSettings, 'updatedAt'>,
  allOrders: OrderRecord[]
): Promise<void> {
  const now = new Date().toISOString();
  const full: BankSettings = {
    qrMode: settings.qrMode || (settings.uploadedQrUrl ? 'uploaded_default' : 'vietqr_dynamic'),
    uploadedQrUrl: (settings.uploadedQrUrl || '').slice(0, 500),
    bankName: settings.bankName.trim().slice(0, 100),
    accountNumber: settings.accountNumber.trim().slice(0, 40),
    accountName: settings.accountName.trim().slice(0, 120),
    vietqrBankBin: (settings.vietqrBankBin || '').trim().slice(0, 20),
    vietqrTemplate: settings.vietqrTemplate || 'compact2',
    updatedAt: now,
  };

  const targetOrders = allOrders.filter(
    (o) => o.orderStatus !== 'cancelled' && o.paymentStatus !== 'fully_paid'
  );

  try {
    const firstBatch = writeBatch(db);
    firstBatch.set(doc(db, 'settings', 'bankConfig'), full);
    const firstChunk = targetOrders.slice(0, 449);
    firstChunk.forEach((ord) => {
      firstBatch.set(
        doc(db, 'trackingPortals', ord.orderCode),
        stripUndefinedDeep(sanitizeOrderForTracking(ord, full))
      );
    });
    await firstBatch.commit();

    for (let i = 449; i < targetOrders.length; i += 450) {
      const batch = writeBatch(db);
      targetOrders.slice(i, i + 450).forEach((ord) => {
        batch.set(
          doc(db, 'trackingPortals', ord.orderCode),
          stripUndefinedDeep(sanitizeOrderForTracking(ord, full))
        );
      });
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'settings/bankConfig');
  }
}

export function subscribeNotificationSettings(
  onData: (settings: NotificationSettings) => void
): () => void {
  const ref = doc(db, 'settings', 'notifications');
  return onSnapshot(
    ref,
    (snap) => {
      if (snap.exists()) {
        onData(snap.data() as NotificationSettings);
      } else {
        onData(DEFAULT_NOTIFICATION_SETTINGS);
      }
    },
    (error) => {
      console.warn('[Firestore] subscribeNotificationSettings error:', error);
      onData(DEFAULT_NOTIFICATION_SETTINGS);
    }
  );
}

export async function saveNotificationSettings(
  settings: Omit<NotificationSettings, 'updatedAt'>
): Promise<void> {
  const payload: NotificationSettings = {
    telegramNotifyRevision: Boolean(settings.telegramNotifyRevision),
    telegramNotifyMessage: Boolean(settings.telegramNotifyMessage),
    telegramNotifyDeadline: Boolean(settings.telegramNotifyDeadline),
    updatedAt: new Date().toISOString(),
  };
  try {
    await setDoc(doc(db, 'settings', 'notifications'), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'settings/notifications');
  }

  await syncTelegramPreferencesToServer({
    telegramNotifyRevision: payload.telegramNotifyRevision,
    telegramNotifyMessage: payload.telegramNotifyMessage,
    telegramNotifyDeadline: payload.telegramNotifyDeadline,
  });
}
