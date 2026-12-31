import {
  AttachmentItem,
  BankSettings,
  FIELD_LIMITS,
  ORDER_CODE_PATTERN,
  ORDER_SERVICE_OPTIONS,
  ORDER_STAGES,
  OrderRecord,
  OrderServiceKey,
  OrderServiceOption,
  OrderStage,
  PaymentStatus,
  TrackingPortalRecord,
} from '../types/domain';

export function formatVnd(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.max(0, Math.round(amount)) : 0;
  return `${new Intl.NumberFormat('vi-VN').format(safe)} đ`;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export type UrgencyLevel = 'on_track' | 'due_soon' | 'urgent' | 'overdue' | 'completed' | 'missing';

export function hasValidDeadline(timestamp: unknown): timestamp is number {
  return typeof timestamp === 'number' && timestamp > 0 && Number.isFinite(new Date(timestamp).getTime());
}

export function formatOfficeDeadline(timestamp: unknown): string {
  if (!hasValidDeadline(timestamp)) return 'Chưa có hạn giao';
  return new Intl.DateTimeFormat('vi-VN').format(new Date(timestamp));
}

export function formatDateText(value: unknown, fallback = 'Chưa có ngày'): string {
  if (typeof value !== 'string' && typeof value !== 'number') return fallback;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return fallback;
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export interface DeadlineBadgeInfo {
  level: UrgencyLevel;
  label: string;
  countdownText: string;
  colorClass: string;
  surfaceClass: string;
}

export function evaluateDeadline(
  deadlineAt: number,
  nowMs: number,
  orderStatus: OrderRecord['orderStatus']
): DeadlineBadgeInfo {
  if (orderStatus === 'completed') {
    return {
      level: 'completed',
      label: 'Hoàn thành',
      countdownText: 'Đã xong',
      colorClass: 'text-[#16A34A]',
      surfaceClass: 'bg-emerald-50 text-[#16A34A] border-emerald-200',
    };
  }
  if (orderStatus === 'cancelled') {
    return {
      level: 'completed',
      label: 'Đã hủy',
      countdownText: 'Đã hủy',
      colorClass: 'text-slate-500',
      surfaceClass: 'bg-slate-100 text-slate-600 border-slate-200',
    };
  }

  if (!hasValidDeadline(deadlineAt)) {
    return {
      level: 'missing',
      label: 'Chưa có hạn giao',
      countdownText: 'Cần cập nhật',
      colorClass: 'text-amber-800',
      surfaceClass: 'bg-amber-50 text-amber-800 border-amber-200',
    };
  }

  const diffMs = deadlineAt - nowMs;
  if (diffMs <= 0) {
    const overdueHrs = Math.max(1, Math.floor(Math.abs(diffMs) / (1000 * 60 * 60)));
    const days = Math.floor(overdueHrs / 24);
    const hrs = overdueHrs % 24;
    return {
      level: 'overdue',
      label: 'Quá hạn',
      countdownText: days > 0 ? `Quá ${days}d ${hrs}h` : `Quá ${hrs}h`,
      colorClass: 'text-[#DC2626]',
      surfaceClass: 'bg-red-50 text-[#DC2626] border-red-200',
    };
  }

  const totalHours = Math.floor(diffMs / (1000 * 60 * 60));
  const minutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;

  let countdownText = `${Math.max(1, minutes)}m`;
  if (days >= 1) {
    countdownText = `${days}d ${remHours}h`;
  } else if (totalHours >= 1) {
    countdownText = `${totalHours}h ${minutes}m`;
  }

  if (totalHours < 24) {
    return {
      level: 'urgent',
      label: 'Dưới 24h',
      countdownText,
      colorClass: 'text-[#DC2626]',
      surfaceClass: 'bg-red-50 text-[#DC2626] border-red-200',
    };
  }

  if (totalHours <= 72) {
    return {
      level: 'due_soon',
      label: 'Còn 24-72h',
      countdownText,
      colorClass: 'text-[#D97706]',
      surfaceClass: 'bg-amber-50 text-[#D97706] border-amber-200',
    };
  }

  return {
    level: 'on_track',
    label: 'An toàn (>72h)',
    countdownText,
    colorClass: 'text-[#16A34A]',
    surfaceClass: 'bg-emerald-50 text-[#16A34A] border-emerald-200',
  };
}

export function formatDateTime(ms: number): string {
  if (!Number.isFinite(ms) || !Number.isFinite(new Date(ms).getTime())) {
    return 'Chưa có ngày hợp lệ';
  }
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ms));
}

export function formatDateShort(ms: number): string {
  if (!Number.isFinite(ms) || !Number.isFinite(new Date(ms).getTime())) {
    return 'Chưa có ngày';
  }
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
  }).format(new Date(ms));
}

export function normalizeOrderCode(raw: string): string {
  return raw.trim().replace(/^#/, '').toUpperCase().replace(/[^A-Z0-9-]/g, '');
}

export function canonicalizePaymentOrderCode(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export function getSafeExternalUrl(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/api/files/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

export function isValidOrderCode(code: string): boolean {
  return code.length >= 4 && code.length <= FIELD_LIMITS.orderCodeMax && ORDER_CODE_PATTERN.test(code);
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomCodeSuffix(length = 4): string {
  const bytes = new Uint8Array(length);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = '';
  for (let i = 0; i < length; i++) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return out;
}

export function generateOrderCode(existingCodes: string[]): string {
  const year = new Date().getFullYear();
  const prefix = `ASG-${year}-`;
  // High-entropy 10-char cryptographic passcode (no sequential enumeration, fits 32-char limit & VietQR memo)
  let candidate = `${prefix}${randomCodeSuffix(5)}-${randomCodeSuffix(5)}`;
  while (existingCodes.includes(candidate)) {
    candidate = `${prefix}${randomCodeSuffix(5)}-${randomCodeSuffix(5)}`;
  }
  return candidate;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback to textarea copy below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

export function computePaymentStatus(totalAmount: number, paidAmount: number): PaymentStatus {
  if (totalAmount <= 0) {
    return paidAmount > 0 ? 'fully_paid' : 'unpaid';
  }
  if (paidAmount <= 0) return 'unpaid';
  if (paidAmount >= totalAmount) return 'fully_paid';
  return 'deposit_paid';
}

export function getStageMeta(stage: OrderStage) {
  return ORDER_STAGES.find((s) => s.key === stage) || ORDER_STAGES[0];
}

import { findNapasBank } from './napasBanks';

const VIETQR_BANK_BIN_MAP: Array<[RegExp, string]> = [
  [/^(?:970422|mb|mbbank|mb\s*bank|quan\s*doi)$/i, '970422'],
  [/^(?:970436|vcb|vietcombank|ngoai\s*thuong)$/i, '970436'],
  [/^(?:970407|tcb|techcombank|ky\s*thuong)$/i, '970407'],
  [/^(?:970416|acb|a\s*chau)$/i, '970416'],
  [/^(?:970432|vpb|vpbank|vietnam\s*thinh\s*vuong)$/i, '970432'],
  [/^(?:546034|cake|cake\s*by\s*vpbank)$/i, '546034'],
  [/^(?:970454|963388|timo|timo\s*by\s*bvbank|bvbank|ban\s*viet)$/i, '970454'],
  [/^(?:970423|tpb|tpbank|tien\s*phong)$/i, '970423'],
  [/^(?:970418|bidv|dau\s*tu\s*va\s*phat\s*trien)$/i, '970418'],
  [/^(?:970415|icb|vietinbank|vietin|cong\s*thuong)$/i, '970415'],
  [/^(?:970403|stb|sacombank|sai\s*gon\s*thuong\s*tin)$/i, '970403'],
  [/^(?:970441|vib|quoc\s*te)$/i, '970441'],
  [/^(?:970426|msb|maritime\s*bank|hang\s*hai)$/i, '970426'],
  [/^(?:970437|hdb|hdbank|phat\s*trien\s*tphcm)$/i, '970437'],
  [/^(?:970405|agr|agribank|nong\s*nghiep)$/i, '970405'],
  [/^(?:970448|ocb|phuong\s*dong)$/i, '970448'],
  [/^(?:970440|seab|seabank|dong\s*nam\s*a)$/i, '970440'],
  [/^(?:970431|eib|eximbank|xuat\s*nhap\s*khau)$/i, '970431'],
  [/^(?:970443|shb|sai\s*gon\s*ha\s*noi)$/i, '970443'],
  [/^(?:970449|lpb|lpbank|lienvietpostbank|loc\s*phat)$/i, '970449'],
  [/^(?:970428|nab|namabank|nam\s*a)$/i, '970428'],
  [/^(?:970412|pvcombank|pvcom)$/i, '970412'],
  [/^(?:970425|abb|abbank|an\s*binh)$/i, '970425'],
  [/^(?:970409|bab|bacabank|bac\s*a)$/i, '970409'],
  [/^(?:970433|vietbank)$/i, '970433'],
];

export function resolveVietQrBankBin(rawBinOrName?: string): string {
  const cleaned = (rawBinOrName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .trim();
  if (!cleaned) return '';
  if (/^\d{6}$/.test(cleaned)) return cleaned;
  const withoutPrefix = cleaned
    .replace(/^(?:ngan\s*hang(?:\s+tmcp|\s+thuong\s+mai\s+co\s+phan)?\s+)/i, '')
    .trim();
  const candidates = withoutPrefix && withoutPrefix !== cleaned
    ? [cleaned, withoutPrefix]
    : [cleaned];
  for (const form of candidates) {
    for (const [re, bin] of VIETQR_BANK_BIN_MAP) {
      if (re.test(form)) return bin;
    }
    const compact = form.replace(/[^a-zA-Z0-9]/g, '');
    for (const [re, bin] of VIETQR_BANK_BIN_MAP) {
      if (re.test(compact)) return bin;
    }
    if (/^\d{6}$/.test(compact)) return compact;
  }
  const napasMatch = findNapasBank(rawBinOrName || '');
  if (napasMatch) return napasMatch.bin;
  return '';
}

export function buildVietQrUrl(params: {
  bankBin: string;
  accountNumber: string;
  template?: string;
  amount: number;
  addInfo: string;
  accountName: string;
}): string {
  const resolvedBin = resolveVietQrBankBin(params.bankBin);
  const bin = encodeURIComponent(resolvedBin);
  const acc = encodeURIComponent(params.accountNumber.trim().replace(/\s+/g, ''));
  const tpl = encodeURIComponent(params.template || 'compact2');
  if (!bin || !acc) return '';
  const qs = new URLSearchParams();
  if (params.amount > 0) qs.set('amount', String(Math.round(params.amount)));
  if (params.addInfo.trim()) qs.set('addInfo', params.addInfo.trim());
  if (params.accountName.trim()) qs.set('accountName', params.accountName.trim());
  return `https://img.vietqr.io/image/${bin}-${acc}-${tpl}.png?${qs.toString()}`;
}

export function sanitizeOrderForTracking(
  order: OrderRecord,
  bankSettings: BankSettings
): TrackingPortalRecord {
  const isFullyPaid = order.paymentStatus === 'fully_paid';
  const sanitizedAttachments: AttachmentItem[] = (order.attachments || [])
    .filter((a) => !a.isBackup)
    .slice(0, FIELD_LIMITS.attachmentsMax)
    .map((att) => ({
      ...att,
      // Mask direct URL on external links when payment-locked and unpaid;
      // uploaded files still keep preview handle for page-windowed PDF.js rendering
      fileIdOrUrl:
        att.isPaymentLocked && !isFullyPaid && att.sourceType === 'url'
          ? ''
          : att.fileIdOrUrl,
    }));

  return {
    orderId: order.id,
    orderCode: order.orderCode,
    subject: order.subject.slice(0, FIELD_LIMITS.subjectMax),
    topic: order.topic.slice(0, FIELD_LIMITS.topicMax),
    wordCount: Math.max(0, Math.round(order.wordCount)),
    citationStyle: order.citationStyle,
    outlineAndInstructions: (order.outlineAndInstructions || '').slice(0, FIELD_LIMITS.outlineMax),
    rubricNotes: (order.rubricNotes || '').slice(0, FIELD_LIMITS.rubricMax),
    deadlineAt: order.deadlineAt,
    stage: order.stage,
    progressPercent: Math.min(100, Math.max(0, Math.round(order.progressPercent))),
    publicStatusNote: (order.publicStatusNote || '').slice(0, FIELD_LIMITS.publicNoteMax),
    orderStatus: order.orderStatus,
    totalAmount: Math.max(0, Math.round(order.totalAmount)),
    depositAmount: Math.max(0, Math.round(order.depositAmount)),
    paidAmount: Math.max(0, Math.round(order.paidAmount)),
    paymentStatus: order.paymentStatus,
    attachments: sanitizedAttachments,
    bankSnapshot: {
      qrMode: bankSettings.qrMode || 'uploaded_default',
      uploadedQrUrl: bankSettings.uploadedQrUrl || '',
      bankName: bankSettings.bankName || '',
      accountNumber: bankSettings.accountNumber || '',
      accountName: bankSettings.accountName || '',
      vietqrBankBin: bankSettings.vietqrBankBin || '',
      vietqrTemplate: bankSettings.vietqrTemplate || 'compact2',
    },
    updatedAt: order.updatedAt,
  };
}

export type ZaloTemplateType = 'quote_deposit' | 'final_payment' | 'handover';

export function buildClientZaloMessage(
  template: ZaloTemplateType,
  order: Pick<
    OrderRecord,
    | 'orderCode'
    | 'subject'
    | 'topic'
    | 'wordCount'
    | 'deadlineAt'
    | 'totalAmount'
    | 'depositAmount'
    | 'paidAmount'
    | 'progressPercent'
    | 'clientDisplayName'
  >,
  bankSettings: BankSettings,
  originUrl?: string
): string {
  const baseUrl =
    (originUrl || (typeof window !== 'undefined' ? window.location.origin : '')).replace(
      /\/$/,
      ''
    );
  const trackingUrl = baseUrl
    ? `${baseUrl}/?code=${encodeURIComponent(order.orderCode)}`
    : `?code=${encodeURIComponent(order.orderCode)}`;
  const remaining = Math.max(0, (order.totalAmount || 0) - (order.paidAmount || 0));
  const bankLine =
    bankSettings.bankName && bankSettings.accountNumber
      ? `\nThông tin chuyển khoản:\n• Ngân hàng: ${bankSettings.bankName}\n• STK: ${bankSettings.accountNumber}\n• Chủ TK: ${bankSettings.accountName || ''}\n• Nội dung CK: ${order.orderCode}`
      : '';

  if (template === 'quote_deposit') {
    const wcText =
      order.wordCount > 0 ? ` (${order.wordCount.toLocaleString('vi-VN')} từ)` : '';
    return [
      `Chào ${order.clientDisplayName || 'bạn'}, mình gửi thông tin xác nhận đơn & link theo dõi tiến độ bài làm:`,
      `• Mã đơn: #${order.orderCode}`,
      `• Môn / Chủ đề: ${order.subject} · ${order.topic}${wcText}`,
      `• Deadline: ${formatDateTime(order.deadlineAt)}`,
      `• Tổng chi phí: ${formatVnd(order.totalAmount)} | Cần cọc trước: ${formatVnd(order.depositAmount)}`,
      `• Link theo dõi tiến độ & xem QR cọc: ${trackingUrl}`,
      bankLine.trim(),
      `Sau khi chuyển khoản cọc xong bạn nhắn lại để bên mình bắt đầu triển khai ngay nhé!`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  if (template === 'final_payment') {
    return [
      `Chào ${order.clientDisplayName || 'bạn'}, bài #${order.orderCode} (${order.subject}) hiện đã hoàn thiện ${order.progressPercent}% và sẵn sàng bàn giao.`,
      `• Tổng phí: ${formatVnd(order.totalAmount)} | Đã thanh toán: ${formatVnd(order.paidAmount)}`,
      `• Số tiền còn lại cần tất toán: ${formatVnd(remaining)}`,
      `• Bạn vào link sau để xem trước bản Turnitin/Draft và mở khóa tải bài Final: ${trackingUrl}`,
      bankLine.trim(),
      `Chuyển xong bạn báo mình xác nhận mở khóa tải file đầy đủ nhé!`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  return [
    `Chào ${order.clientDisplayName || 'bạn'}, bên mình đã mở khóa toàn bộ file bài Final cho đơn #${order.orderCode} (${order.subject}).`,
    `• Link tải bài hoàn chỉnh: ${trackingUrl}`,
    `Nếu giảng viên có góp ý hoặc cần điều chỉnh điểm nào, bạn có thể nhắn trực tiếp hoặc bấm nút "Yêu cầu chỉnh sửa" ngay trên link theo dõi để team hỗ trợ nhanh nhất nhé!`,
  ].join('\n');
}

const VALID_SERVICE_KEYS = new Set<OrderServiceKey>(
  ORDER_SERVICE_OPTIONS.map((opt) => opt.key)
);

export function getOrderServiceMeta(key: OrderServiceKey): OrderServiceOption {
  return (
    ORDER_SERVICE_OPTIONS.find((opt) => opt.key === key) ||
    ORDER_SERVICE_OPTIONS[0]
  );
}

export function inferOrderServiceKeyFromText(rawText?: string): OrderServiceKey {
  const s = (rawText || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
  if (!s.trim()) return 'writing';
  if (/(^|[^a-z])(ha ai|giam ai|humanize|turnitin ai|0% ai)([^a-z]|$)/i.test(s)) {
    return 'reduce_ai';
  }
  if (/(dao van|giam dao van|plagiarism|similarity)/i.test(s)) {
    return 'reduce_plagiarism';
  }
  if (/(slide|powerpoint|pptx|thuyet trinh|canva)/i.test(s)) {
    return 'slide';
  }
  if (/(spss|stata|smartpls|amos|eviews|python|matlab|r studio|chay du lieu|du lieu|khao sat|lap trinh|\bcode\b)/i.test(s)) {
    return 'data_code';
  }
  if (/(luan van|khoa luan|dissertation|thesis|nckh|nghien cuu khoa hoc)/i.test(s)) {
    return 'thesis';
  }
  if (/(sua bai|proofread|chinh sua|format|can chinh)/i.test(s)) {
    return 'edit_format';
  }
  if (/(dich vu.*khac)/i.test(s)) {
    return 'other';
  }
  return 'writing';
}

export function encodeOrderInternalNotes(
  serviceType: OrderServiceKey,
  cleanInternalNote: string
): string {
  const prefix = `[SVC:${serviceType}]`;
  const trimmedNote = (cleanInternalNote || '').trim();
  const combined = trimmedNote ? `${prefix}\n${trimmedNote}` : prefix;
  return combined.slice(0, FIELD_LIMITS.internalNoteMax);
}

export function parseOrderServiceAndNotes(
  order: Partial<Pick<OrderRecord, 'internalNotes' | 'subject' | 'topic' | 'outlineAndInstructions'>>
): {
  serviceType: OrderServiceKey;
  cleanNotes: string;
  serviceMeta: OrderServiceOption;
} {
  const rawNotes = order.internalNotes || '';
  const match = rawNotes.match(/^\[SVC:([a-z0-9_]+)\](?:\r?\n)?/i);
  if (match) {
    const candidate = match[1].toLowerCase() as OrderServiceKey;
    const serviceType: OrderServiceKey = VALID_SERVICE_KEYS.has(candidate)
      ? candidate
      : 'other';
    return {
      serviceType,
      cleanNotes: rawNotes.slice(match[0].length),
      serviceMeta: getOrderServiceMeta(serviceType),
    };
  }

  const inferred = inferOrderServiceKeyFromText(
    [order.outlineAndInstructions, order.subject, order.topic].filter(Boolean).join(' ')
  );
  return {
    serviceType: inferred,
    cleanNotes: rawNotes,
    serviceMeta: getOrderServiceMeta(inferred),
  };
}

