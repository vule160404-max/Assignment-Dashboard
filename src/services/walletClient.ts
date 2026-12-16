import { auth } from '../lib/firebase';

export const TURNITIN_CHECK_PRICE_VND = 20_000;

export interface WalletTransactionItem {
  id: string;
  txKey?: string;
  type: 'topup' | 'turnitin_check' | 'admin_adjust';
  amount: number;
  balanceAfter: number;
  description: string;
  gateway?: string;
  referenceCode?: string;
  createdAt: string;
}

export interface WalletMeResponse {
  ok: boolean;
  uid: string;
  email: string;
  topupCode: string;
  balance: number;
  pricePerCheck: number;
  isInternalFree: boolean;
  transactions: WalletTransactionItem[];
}

export interface ConsumeTurnitinResponse {
  ok: boolean;
  charged?: number;
  balance?: number;
  topupCode?: string;
  txId?: string;
  isInternalFree?: boolean;
  code?: string;
  error?: string;
  required?: number;
}

async function getUserBearerHeader(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Vui lòng đăng nhập để sử dụng Ví.');
  }
  const token = await user.getIdToken();
  return { Authorization: `Bearer ${token}` };
}

export async function fetchMyWallet(): Promise<WalletMeResponse> {
  const headers = await getUserBearerHeader();
  const res = await fetch('/api/wallet/me', { headers });
  const data = (await res.json().catch(() => ({}))) as WalletMeResponse & { error?: string };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Không thể tải thông tin Ví.');
  }
  return data;
}

export async function consumeTurnitinCheckFromWallet(
  documentName?: string,
  requestId?: string
): Promise<ConsumeTurnitinResponse> {
  const headers = await getUserBearerHeader();
  const res = await fetch('/api/wallet/consume-turnitin', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
    body: JSON.stringify({ documentName, requestId }),
  });
  const data = (await res.json().catch(() => ({}))) as ConsumeTurnitinResponse;
  if (res.status === 402) {
    return {
      ok: false,
      code: 'INSUFFICIENT_BALANCE',
      balance: data.balance ?? 0,
      required: data.required ?? TURNITIN_CHECK_PRICE_VND,
      topupCode: data.topupCode,
      error:
        data.error ||
        `Số dư ví chưa đủ ${TURNITIN_CHECK_PRICE_VND.toLocaleString('vi-VN')}đ. Vui lòng nạp thêm vào Ví.`,
    };
  }
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Không thể thanh toán lượt kiểm tra từ Ví.');
  }
  return data;
}

export async function refundTurnitinCheckToWallet(
  txId: string,
  reason?: string
): Promise<{ ok: boolean; balance?: number }> {
  try {
    const headers = await getUserBearerHeader();
    const res = await fetch('/api/wallet/refund-turnitin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify({ txId, reason }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; balance?: number };
    return { ok: Boolean(res.ok && data.ok), balance: data.balance };
  } catch {
    return { ok: false };
  }
}

export async function adminCreditCustomerWallet(payload: {
  topupCode: string;
  amount: number;
  note?: string;
}): Promise<{ ok: boolean; balance: number; email: string; topupCode: string }> {
  const headers = await getUserBearerHeader();
  const res = await fetch('/api/wallet/admin-credit', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    balance?: number;
    email?: string;
    topupCode?: string;
    error?: string;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Không thể cập nhật số dư ví khách hàng.');
  }
  return {
    ok: true,
    balance: data.balance ?? 0,
    email: data.email ?? '',
    topupCode: data.topupCode ?? payload.topupCode,
  };
}
