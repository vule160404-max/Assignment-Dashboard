import { auth } from '../lib/firebase';
import { AttachmentCategory, NotificationSettings } from '../types/domain';

export async function getAdminAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
  }
  const token = await user.getIdToken();
  return { Authorization: `Bearer ${token}` };
}

export async function uploadFileToServer(
  file: File,
  options: {
    isLocked?: boolean;
    category?: AttachmentCategory;
    previewMaxPages?: number;
    turnitinScorePage?: number;
    orderCode?: string;
    versionRole?: 'latest' | 'backup' | 'attachment';
  } = {}
): Promise<{
  fileId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
  r2Key?: string;
  storageProvider?: string;
}> {
  const authHeaders = await getAdminAuthHeaders();
  const formData = new FormData();
  formData.append('file', file);
  formData.append('isLocked', String(Boolean(options.isLocked)));
  if (options.category) formData.append('category', options.category);
  if (options.orderCode) formData.append('orderCode', options.orderCode);
  if (options.versionRole) formData.append('versionRole', options.versionRole);
  if (options.previewMaxPages !== undefined) {
    formData.append('previewMaxPages', String(options.previewMaxPages));
  }
  if (options.turnitinScorePage !== undefined) {
    formData.append('turnitinScorePage', String(options.turnitinScorePage));
  }

  const res = await fetch('/api/files/upload', {
    method: 'POST',
    headers: authHeaders,
    body: formData,
  });

  if (res.status === 413 && file.size <= 25 * 1024 * 1024) {
    const presignRes = await fetch('/api/files/presign-upload', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify({
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        isLocked: Boolean(options.isLocked),
        category: options.category || 'brief',
        orderCode: options.orderCode,
        versionRole: options.versionRole,
        previewMaxPages: options.previewMaxPages,
        turnitinScorePage: options.turnitinScorePage,
      }),
    });

    if (presignRes.ok) {
      const presigned = (await presignRes.json()) as {
        uploadUrl: string;
        fileId: string;
        storedName: string;
        fileName: string;
        mimeType: string;
        sizeBytes: number;
        r2Key?: string;
      };

      const putRes = await fetch(presigned.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': presigned.mimeType },
        body: file,
      }).catch(() => null);

      if (!putRes || !putRes.ok) {
        throw new Error(
          'Tệp > 4.5 MB không thể tải trực tiếp lên Cloudflare R2 (kiểm tra lại CORS trên Bucket R2 hoặc nén tệp ≤ 4 MB).'
        );
      }

      const confirmRes = await fetch('/api/files/confirm-upload', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify({
          fileId: presigned.fileId,
          storedName: presigned.storedName,
          fileName: presigned.fileName,
          mimeType: presigned.mimeType,
          sizeBytes: presigned.sizeBytes,
          isLocked: Boolean(options.isLocked),
          category: options.category || 'brief',
          orderCode: options.orderCode,
          versionRole: options.versionRole,
          r2Key: presigned.r2Key,
          previewMaxPages: options.previewMaxPages,
          turnitinScorePage: options.turnitinScorePage,
        }),
      });

      if (!confirmRes.ok) {
        const err = await confirmRes
          .json()
          .catch(() => ({ error: 'Xác nhận tải tệp lên Cloudflare R2 thất bại.' }));
        throw new Error(err.error || 'Xác nhận tải tệp lên Cloudflare R2 thất bại.');
      }

      return confirmRes.json();
    }
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `Tải tệp lên thất bại (HTTP ${res.status}).` }));
    throw new Error(err.error || `Tải tệp lên thất bại (HTTP ${res.status}).`);
  }
  return res.json();
}

export async function moveServerFileToBackup(
  fileIdOrUrl: string,
  orderCode: string
): Promise<{ r2Key?: string }> {
  if (!fileIdOrUrl.startsWith('/api/files/')) return {};
  const fileId = fileIdOrUrl.replace('/api/files/', '').split('?')[0];
  if (!fileId) return {};

  try {
    const authHeaders = await getAdminAuthHeaders();
    const res = await fetch(
      `/api/files/${encodeURIComponent(fileId)}/move-backup`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify({ orderCode }),
      }
    );
    if (!res.ok) return {};
    const data = (await res.json().catch(() => ({}))) as { r2Key?: string };
    return { r2Key: data.r2Key };
  } catch {
    return {};
  }
}

export async function syncServerFileLock(
  fileIdOrUrl: string,
  params: {
    isLocked: boolean;
    category?: AttachmentCategory;
    previewMaxPages?: number;
    turnitinScorePage?: number;
    orderCode?: string;
  }
): Promise<void> {
  if (!fileIdOrUrl.startsWith('/api/files/')) return;
  const fileId = fileIdOrUrl.replace('/api/files/', '').split('?')[0];
  if (!fileId) return;

  const authHeaders = await getAdminAuthHeaders();
  const res = await fetch(`/api/files/${encodeURIComponent(fileId)}/lock`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify(params),
  });

  if (!res.ok && res.status !== 404 && res.status !== 403) {
    const err = await res.json().catch(() => ({ error: 'Không thể đồng bộ khóa tệp.' }));
    throw new Error(err.error || 'Không thể đồng bộ khóa tệp.');
  }
}

export async function deleteServerFile(fileIdOrUrl: string): Promise<void> {
  if (!fileIdOrUrl.startsWith('/api/files/')) return;
  const fileId = fileIdOrUrl.replace('/api/files/', '').split('?')[0];
  if (!fileId) return;

  const authHeaders = await getAdminAuthHeaders();
  const res = await fetch(`/api/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: authHeaders,
  });

  if (!res.ok && res.status !== 404) {
    const err = await res.json().catch(() => ({ error: 'Không thể xóa tệp trên máy chủ.' }));
    throw new Error(err.error || 'Không thể xóa tệp trên máy chủ.');
  }
}

export interface TelegramServerStatus {
  configured: boolean;
  hasToken?: boolean;
  hasChatId?: boolean;
  botReachable?: boolean;
  botUsername?: string;
  error?: string;
}

export async function fetchTelegramServerStatus(): Promise<TelegramServerStatus> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/notifications/telegram/status', { headers });
  const ctype = (res.headers.get('content-type') || '').toLowerCase();
  if (!ctype.includes('application/json')) {
    return {
      configured: false,
      error: `Máy chủ API (/api/notifications/telegram/status) trả về HTTP ${res.status} không phải JSON. Hãy kiểm tra lại deploy Serverless Function trên Vercel.`,
    };
  }
  const body = (await res.json().catch(() => null)) as
    | (Partial<TelegramServerStatus> & { error?: string })
    | null;
  if (!res.ok) {
    return {
      configured: false,
      error:
        body?.error ||
        `Không thể xác thực kiểm tra Telegram với máy chủ (HTTP ${res.status}).`,
    };
  }
  return {
    configured: Boolean(body?.configured),
    hasToken: body?.hasToken,
    hasChatId: body?.hasChatId,
    botReachable: body?.botReachable,
    botUsername: body?.botUsername,
    error: body?.error,
  };
}

export async function syncTelegramPreferencesToServer(
  settings: Omit<NotificationSettings, 'updatedAt'>
): Promise<void> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/notifications/telegram/preferences', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
    body: JSON.stringify(settings),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || 'Không thể đồng bộ tùy chọn Telegram lên máy chủ.');
  }
}

export async function sendTelegramTestAlert(): Promise<void> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/notifications/telegram/test', {
    method: 'POST',
    headers,
  });
  const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  if (!res.ok || !body.ok) {
    throw new Error(body.error || 'Không thể gửi tin thử nghiệm Telegram.');
  }
}

export async function sendTelegramAdminAlert(params: {
  title: string;
  lines: string[];
}): Promise<{ ok: boolean; skipped?: boolean; error?: string }> {
  try {
    const headers = await getAdminAuthHeaders();
    const res = await fetch('/api/notifications/telegram/notify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(params),
    });
    return (await res.json().catch(() => ({ ok: false }))) as {
      ok: boolean;
      skipped?: boolean;
      error?: string;
    };
  } catch {
    return { ok: false };
  }
}

export interface PayPersonalWebhookConfigDto {
  enabled: boolean;
  authType: 'hmac' | 'api_key' | 'bearer';
  secretKey: string;
  apiKey: string;
  hasSecretKey?: boolean;
  hasApiKey?: boolean;
  codePrefixes: string[];
  updatedAt?: string;
}

export interface PayPersonalOrderStatusDto {
  ok: boolean;
  orderCode: string;
  lookupLocked?: boolean;
  paidConfirmed: boolean;
  totalReceived: number;
  confirmedAt?: string | null;
  latestTx?: {
    amount: number;
    gateway: string;
    referenceCode: string;
    transactionDate: string;
  } | null;
  unlockedLinks?: Record<string, string>;
}

export async function fetchOrderPayPersonalStatus(
  orderCode: string
): Promise<PayPersonalOrderStatusDto | null> {
  try {
    const res = await fetch(
      `/api/payments/order-status?orderCode=${encodeURIComponent(orderCode)}`,
      { cache: 'no-store' }
    );
    if (!res.ok) return null;
    return (await res.json()) as PayPersonalOrderStatusDto;
  } catch {
    return null;
  }
}

export type OrderPaymentMetaSyncResult =
  | { ok: true }
  | { ok: false; error: string; status?: number };

export async function syncOrderPaymentMetaToServer(params: {
  orderCode: string;
  isFullyPaid: boolean;
  orderStatus?: string;
  paidAmount?: number;
  totalAmount?: number;
  protectedLinks: Record<string, string>;
}): Promise<OrderPaymentMetaSyncResult> {
  if (!params.orderCode.trim()) {
    return { ok: false, error: 'Thiếu mã đơn hàng để đồng bộ thanh toán.' };
  }
  try {
    const headers = await getAdminAuthHeaders();
    const res = await fetch('/api/payments/sync-order-meta', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(params),
    });
    const body: unknown = await res.json().catch(() => null);
    const response = body && typeof body === 'object'
      ? body as { ok?: unknown; error?: unknown }
      : null;
    if (!res.ok || response?.ok !== true) {
      return {
        ok: false,
        status: res.status,
        error: typeof response?.error === 'string' && response.error.trim()
          ? response.error
          : `Không thể đồng bộ thông tin thanh toán lên máy chủ (HTTP ${res.status}).`,
      };
    }
    return { ok: true };
  } catch (error) {
    // The order may already be committed. Report sync failure without rejecting its save.
    return {
      ok: false,
      error: error instanceof Error
        ? error.message
        : 'Không thể đồng bộ thông tin thanh toán lên máy chủ.',
    };
  }
}

export async function adminConfirmOrderPayment(params: {
  orderCode: string;
  amount?: number;
  note?: string;
}): Promise<{ ok: boolean; orderCode?: string; paidConfirmed?: boolean; error?: string }> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/payments/admin-confirm-order', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
    body: JSON.stringify(params),
  });
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    orderCode?: string;
    paidConfirmed?: boolean;
    error?: string;
  };
  if (!res.ok || !json.ok) {
    throw new Error(json.error || `Không thể xác nhận mở khóa đơn (HTTP ${res.status}).`);
  }
  return {
    ok: true,
    orderCode: json.orderCode,
    paidConfirmed: json.paidConfirmed,
  };
}

export async function fetchPayPersonalWebhookConfig(): Promise<PayPersonalWebhookConfigDto | null> {
  try {
    const headers = await getAdminAuthHeaders();
    const res = await fetch('/api/payments/webhook-config', { headers });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      ok: boolean;
      config?: PayPersonalWebhookConfigDto;
    };
    return json.config || null;
  } catch {
    return null;
  }
}

export async function savePayPersonalWebhookConfig(
  cfg: Partial<PayPersonalWebhookConfigDto>
): Promise<PayPersonalWebhookConfigDto> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/payments/webhook-config', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
    body: JSON.stringify(cfg),
  });
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    config?: PayPersonalWebhookConfigDto;
    error?: string;
  };
  if (!res.ok || !json.config) {
    throw new Error(json.error || 'Không thể lưu cấu hình Pay Personal.');
  }
  return json.config;
}

export interface PayPersonalWebhookEventDto {
  id: string;
  at: string;
  httpStatus: number;
  outcome:
    | 'wallet_topup'
    | 'order_unlocked'
    | 'order_partial'
    | 'unmatched'
    | 'debit_ignored'
    | 'dry_run'
    | 'auth_failed'
    | 'bad_amount';
  code?: string;
  amount?: number;
  gateway?: string;
  detail?: string;
}

export async function fetchPayPersonalWebhookSecret(): Promise<string> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/payments/webhook-secret', { headers });
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    secretKey?: string;
    error?: string;
  };
  if (!res.ok || !json.secretKey) {
    throw new Error(json.error || 'Không thể lấy Secret Key từ máy chủ.');
  }
  return json.secretKey;
}

export async function fetchPayPersonalWebhookEvents(): Promise<PayPersonalWebhookEventDto[]> {
  try {
    const headers = await getAdminAuthHeaders();
    const res = await fetch('/api/payments/webhook-events', { headers });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      ok?: boolean;
      events?: PayPersonalWebhookEventDto[];
    };
    return Array.isArray(json.events) ? json.events : [];
  } catch {
    return [];
  }
}

export async function fetchPayPersonalLedger(): Promise<
  Record<
    string,
    {
      orderCode: string;
      totalReceived: number;
      paidConfirmed: boolean;
      confirmedAt?: string;
    }
  >
> {
  try {
    const headers = await getAdminAuthHeaders();
    const res = await fetch('/api/payments/ledger', { headers });
    if (!res.ok) return {};
    const json = (await res.json()) as {
      ok?: boolean;
      ledger?: Record<
        string,
        {
          orderCode: string;
          totalReceived: number;
          paidConfirmed: boolean;
          confirmedAt?: string;
        }
      >;
    };
    return json.ledger || {};
  } catch {
    return {};
  }
}

export async function testPayPersonalWebhookLive(params: {
  orderCode: string;
  amount: number;
  dryRun?: boolean;
}): Promise<{ ok: boolean; paidConfirmed?: boolean; dryRun?: boolean; error?: string }> {
  const headers = await getAdminAuthHeaders();
  const dryRun = params.dryRun ?? true;
  const res = await fetch('/api/payments/pay-personal-webhook', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
    body: JSON.stringify({
      id: Date.now(),
      gateway: 'PayPersonal-Test',
      transactionDate: new Date().toISOString(),
      code: params.orderCode,
      content: `THANH TOAN ${params.orderCode}`,
      transferType: 'in',
      transferAmount: params.amount,
      referenceCode: `TEST_${Date.now()}`,
      dryRun,
    }),
  });
  const json = (await res.json().catch(() => ({}))) as {
    success?: boolean;
    paidConfirmed?: boolean;
    dryRun?: boolean;
    error?: string;
  };
  if (!res.ok) {
    return { ok: false, error: json.error || `HTTP ${res.status}` };
  }
  return {
    ok: Boolean(json.success),
    paidConfirmed: json.paidConfirmed,
    dryRun: json.dryRun,
  };
}

export function triggerClientTelegramNotification(params: {
  orderCode: string;
  eventType: 'message' | 'revision';
  recordId: string;
}): void {
  void (async () => {
    const token = await auth.currentUser?.getIdToken().catch(() => '');
    if (!token) return;
    await fetch('/api/notifications/telegram/client-event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(params),
    });
  })().catch(() => undefined);
}

export async function uploadPublicInquiryFile(
  file: File,
  inquiryCode?: string
): Promise<{
  fileId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
  r2Key?: string;
  storageProvider?: string;
}> {
  const formData = new FormData();
  formData.append('file', file);
  if (inquiryCode) formData.append('inquiryCode', inquiryCode);

  const res = await fetch('/api/files/public-inquiry-upload', {
    method: 'POST',
    body: formData,
  });

  if (res.status === 413 && file.size <= 20 * 1024 * 1024) {
    const presignRes = await fetch('/api/files/public-inquiry-presign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        inquiryCode,
      }),
    });

    if (presignRes.ok) {
      const presigned = (await presignRes.json()) as {
        uploadUrl: string;
        fileId: string;
        storedName: string;
        fileName: string;
        mimeType: string;
        sizeBytes: number;
        r2Key?: string;
        confirmToken?: string;
      };

      const putRes = await fetch(presigned.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': presigned.mimeType },
        body: file,
      }).catch(() => null);

      if (!putRes || !putRes.ok) {
        throw new Error(
          'Tệp > 4.5 MB chưa tải trực tiếp lên R2 được. Vui lòng nén nhỏ dưới 4 MB hoặc gửi kèm link Google Drive.'
        );
      }

      const confirmRes = await fetch('/api/files/public-inquiry-confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileId: presigned.fileId,
          storedName: presigned.storedName,
          fileName: presigned.fileName,
          mimeType: presigned.mimeType,
          sizeBytes: presigned.sizeBytes,
          r2Key: presigned.r2Key,
          confirmToken: presigned.confirmToken,
          inquiryCode,
        }),
      });

      if (!confirmRes.ok) {
        const err = (await confirmRes.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(err.error || 'Xác nhận tải tệp lên R2 thất bại.');
      }

      return (await confirmRes.json()) as {
        fileId: string;
        fileName: string;
        mimeType: string;
        sizeBytes: number;
        url: string;
        r2Key?: string;
        storageProvider?: string;
      };
    }
  }

  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Tải tệp đề bài lên thất bại.');
  }

  return (await res.json()) as {
    fileId: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    url: string;
    r2Key?: string;
    storageProvider?: string;
  };
}

export async function triggerNewOrderInquiryTelegramNotification(params: {
  inquiryCode: string;
  customerName: string;
  contactInfo: string;
  serviceType: string;
  subject: string;
  topic: string;
  wordCount: number;
  citationStyle: string;
  deadlineAt: number;
  notes?: string;
  attachmentNames?: string[];
}): Promise<{ ok: boolean; skipped?: boolean; error?: string }> {
  try {
    const res = await fetch('/api/notifications/telegram/new-inquiry', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(params),
    });
    return (await res.json().catch(() => ({ ok: false }))) as {
      ok: boolean;
      skipped?: boolean;
      error?: string;
    };
  } catch {
    return { ok: false };
  }
}

