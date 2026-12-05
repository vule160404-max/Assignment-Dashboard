import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Bookmark,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileCheck2,
  FileText,
  HelpCircle,
  KeyRound,
  Loader2,
  Lock,
  Paperclip,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Unlock,
  X,
} from 'lucide-react';
import {
  createRevisionRequest,
  fetchTrackingPortalOnce,
  subscribeOrderRevisions,
  subscribeTrackingPortal,
  uploadPublicInquiryFile,
} from '../../services/firestoreService';
import {
  fetchOrderPayPersonalStatus,
  PayPersonalOrderStatusDto,
} from '../../services/apiClient';
import {
  copyTextToClipboard,
  formatBytes,
  formatDateTime,
  getSafeExternalUrl,
  getStageMeta,
  isValidOrderCode,
  normalizeOrderCode,
} from '../../lib/utils';
import {
  buildClientTabPath,
  getCanonicalClientUrl,
  parseAppRoute,
} from '../../lib/routes';
import { syncDocumentSeoMeta } from '../../lib/sampleSeo';
import {
  AttachmentItem,
  FIELD_LIMITS,
  ORDER_STAGES,
  RevisionRequest,
  TrackingPortalRecord,
} from '../../types/domain';
import { DeadlineBadge } from '../shared/DeadlineBadge';
import { BrandLogo } from '../shared/BrandLogo';
import { OrderChatPanel } from '../shared/OrderChatPanel';
import { isInAppWebView, PdfPreviewModal } from '../shared/PdfPreviewModal';
import { PolicyModal, PolicyTabKey } from '../shared/PolicyModal';
import { PublicTopNav } from '../shared/PublicTopNav';
import { ClientIntegrityCheckerView } from './ClientIntegrityCheckerView';
import {
  ClientOrderFormView,
  loadRecentInquiries,
  SavedRecentInquiry,
} from './ClientOrderFormView';
import type { OrderPrefillData } from '../../lib/sampleSeo';
import {
  ClientLandingSections,
  ClientValuePropCard,
} from './ClientLandingSections';
import { PaymentQrCard } from './PaymentQrCard';

const RECENT_CODES_STORAGE_KEY = 'assigntrack_client_recent_codes_v1';
const ACTIVE_PASSCODE_SESSION_KEY = 'assigntrack_client_active_passcode_v1';
const OFFICIAL_ZALO_URL = 'https://zalo.me/0916045202';

type RevisionItemWithAttachments = RevisionRequest & {
  attachments?: AttachmentItem[];
};

const submitRevisionWithOptionalAttachments: (
  orderCode: string,
  message: string,
  attachments?: AttachmentItem[]
) => Promise<void> = createRevisionRequest;

const REVISION_ATTACHMENTS_MARKER = '[Đính kèm góp ý]';

function buildRevisionMessageWithAttachments(
  rawMessage: string,
  attachments: AttachmentItem[]
): string {
  const base =
    rawMessage.trim().length >= 3
      ? rawMessage.trim()
      : 'Đính kèm tài liệu / nhận xét cần chỉnh sửa.';
  if (attachments.length === 0) {
    return base.slice(0, FIELD_LIMITS.revisionMessageMax);
  }
  const attachmentLines = attachments
    .map((att) => `- ${att.name} (${att.fileIdOrUrl})`)
    .join('\n');
  const trailer = `\n\n${REVISION_ATTACHMENTS_MARKER}\n${attachmentLines}`;
  const maxBaseLen = Math.max(
    3,
    FIELD_LIMITS.revisionMessageMax - trailer.length
  );
  if (trailer.length >= FIELD_LIMITS.revisionMessageMax - 10) {
    return base.slice(0, FIELD_LIMITS.revisionMessageMax);
  }
  return `${base.slice(0, maxBaseLen)}${trailer}`;
}

function parseRevisionDisplay(rev: RevisionItemWithAttachments): {
  cleanMessage: string;
  attachments: AttachmentItem[];
} {
  const raw = rev.message || '';
  const markerIdx = raw.indexOf(REVISION_ATTACHMENTS_MARKER);
  const cleanMessage =
    markerIdx >= 0 ? raw.slice(0, markerIdx).trim() : raw.trim();

  if (Array.isArray(rev.attachments) && rev.attachments.length > 0) {
    return { cleanMessage: cleanMessage || raw, attachments: rev.attachments };
  }

  if (markerIdx < 0) {
    return { cleanMessage: raw, attachments: [] };
  }

  const trailerBody = raw
    .slice(markerIdx + REVISION_ATTACHMENTS_MARKER.length)
    .trim();
  const parsedAttachments: AttachmentItem[] = [];
  const lines = trailerBody.split('\n');
  lines.forEach((line, idx) => {
    const match = line.trim().match(/^-\s+(.+?)\s+\(([^()]+)\)$/);
    if (!match) return;
    const [, fileName, rawUrl] = match;
    const safeUrl = getSafeExternalUrl(rawUrl);
    if (!safeUrl) return;
    const lowerName = fileName.toLowerCase();
    const mimeType = lowerName.endsWith('.pdf')
      ? 'application/pdf'
      : /\.(png|jpe?g|webp|gif)$/i.test(lowerName)
      ? 'image/png'
      : 'application/octet-stream';
    parsedAttachments.push({
      id: `${rev.id}_att_${idx}`,
      name: fileName.trim(),
      category: 'brief',
      sourceType: safeUrl.startsWith('/api/files/') ? 'upload' : 'url',
      fileIdOrUrl: safeUrl,
      mimeType,
      sizeBytes: 0,
      isPaymentLocked: false,
      previewMaxPages: 20,
      uploadedAt: rev.createdAt,
    });
  });

  return {
    cleanMessage: cleanMessage || 'Đính kèm tài liệu góp ý chỉnh sửa.',
    attachments: parsedAttachments,
  };
}

function formatUploadedAtVi(isoStr: string): string {
  const ms = Date.parse(isoStr);
  if (!Number.isFinite(ms) || ms <= 0) return '';
  return formatDateTime(ms);
}

function loadRecentOrderCodes(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_CODES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((c): c is string => typeof c === 'string' && isValidOrderCode(c))
      .slice(0, 12);
  } catch {
    return [];
  }
}

function saveRecentOrderCodes(codes: string[]): void {
  try {
    localStorage.setItem(
      RECENT_CODES_STORAGE_KEY,
      JSON.stringify(codes.slice(0, 12))
    );
  } catch {
    // ignore storage errors
  }
}

const PAID_LOOKUP_LOCK_WINDOW_MS = 15 * 60 * 1000;
const PAID_LOCK_STORAGE_PREFIX = 'assigntrack_paid_lock_at_';

function resolvePaidLockStartMs(
  orderCode: string,
  confirmedAt?: string | null
): number {
  if (confirmedAt) {
    const parsed = Date.parse(confirmedAt);
    if (Number.isFinite(parsed) && parsed > 0) {
      try {
        localStorage.setItem(`${PAID_LOCK_STORAGE_PREFIX}${orderCode}`, String(parsed));
      } catch {
        // ignore storage errors
      }
      return parsed;
    }
  }
  try {
    const stored = localStorage.getItem(`${PAID_LOCK_STORAGE_PREFIX}${orderCode}`);
    if (stored) {
      const parsed = Number(stored);
      if (Number.isFinite(parsed) && parsed > 0) {
        return parsed;
      }
    }
    const now = Date.now();
    localStorage.setItem(`${PAID_LOCK_STORAGE_PREFIX}${orderCode}`, String(now));
    return now;
  } catch {
    return Date.now();
  }
}

function formatCountdownMmSs(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

const CELEBRATION_CONFETTI = [
  { left: '8%', color: '#16A34A', x: '-28px', y: '145px', rot: '-210deg', delay: '0ms', dur: '1500ms' },
  { left: '16%', color: '#12489B', x: '22px', y: '165px', rot: '190deg', delay: '60ms', dur: '1650ms' },
  { left: '25%', color: '#F59E0B', x: '-18px', y: '135px', rot: '260deg', delay: '120ms', dur: '1450ms' },
  { left: '34%', color: '#10B981', x: '30px', y: '170px', rot: '-180deg', delay: '40ms', dur: '1700ms' },
  { left: '44%', color: '#2563EB', x: '-22px', y: '155px', rot: '220deg', delay: '90ms', dur: '1550ms' },
  { left: '54%', color: '#16A34A', x: '26px', y: '160px', rot: '-240deg', delay: '20ms', dur: '1600ms' },
  { left: '63%', color: '#F59E0B', x: '-30px', y: '150px', rot: '170deg', delay: '110ms', dur: '1500ms' },
  { left: '72%', color: '#10B981', x: '18px', y: '175px', rot: '-200deg', delay: '50ms', dur: '1680ms' },
  { left: '82%', color: '#12489B', x: '-24px', y: '140px', rot: '230deg', delay: '140ms', dur: '1520ms' },
  { left: '91%', color: '#16A34A', x: '20px', y: '160px', rot: '-160deg', delay: '70ms', dur: '1620ms' },
];

export type ClientPortalTab = 'order' | 'lookup' | 'checker';

interface ClientPortalViewProps {
  initialOrderCode?: string;
  initialTab?: ClientPortalTab;
  initialServiceType?: string;
  initialOrderPrefill?: OrderPrefillData;
  nowMs: number;
  onSwitchToAdmin: () => void;
  onBackToRoleSelect?: () => void;
  onOpenSamples?: () => void;
  onOpenOrderModal?: (serviceType?: string, prefill?: OrderPrefillData) => void;
  onToast: (msg: string) => void;
}

const CATEGORY_LABELS: Record<AttachmentItem['category'], string> = {
  brief: 'Đề bài & Tài liệu',
  turnitin: 'Báo cáo Turnitin / AI',
  draft: 'Bản nháp',
  final: 'Bài hoàn chỉnh',
};

export function ClientPortalView({
  initialOrderCode = '',
  initialTab,
  initialServiceType,
  initialOrderPrefill,
  nowMs,
  onSwitchToAdmin,
  onBackToRoleSelect,
  onOpenSamples,
  onOpenOrderModal,
  onToast,
}: ClientPortalViewProps) {
  const initialResolvedCode = useMemo(() => {
    if (initialOrderCode) {
      const normInit = normalizeOrderCode(initialOrderCode.slice(0, 128));
      return isValidOrderCode(normInit) ? normInit : '';
    }
    if (typeof window !== 'undefined') {
      const urlParam = new URLSearchParams(window.location.search).get('code');
      if (urlParam) {
        const norm = normalizeOrderCode(urlParam.slice(0, 128));
        if (norm && isValidOrderCode(norm)) return norm;
      }
    }
    try {
      const stored = normalizeOrderCode(
        (sessionStorage.getItem(ACTIVE_PASSCODE_SESSION_KEY) || '').slice(0, 128)
      );
      return isValidOrderCode(stored) ? stored : '';
    } catch {
      return '';
    }
  }, [initialOrderCode]);

  const [codeInput, setCodeInput] = useState(initialResolvedCode);
  const [activeCode, setActiveCode] = useState(initialResolvedCode);
  const [recentCodes, setRecentCodes] = useState<string[]>(loadRecentOrderCodes);
  const [showForgotPasscode, setShowForgotPasscode] = useState(false);
  const [savedInquiries, setSavedInquiries] =
    useState<SavedRecentInquiry[]>(loadRecentInquiries);
  const [copiedInquiryCode, setCopiedInquiryCode] = useState('');
  const [copiedWebViewLink, setCopiedWebViewLink] = useState(false);
  const inAppWebView = useMemo(() => isInAppWebView(), []);
  const [portal, setPortal] = useState<TrackingPortalRecord | null>(null);
  const [serverPaymentStatus, setServerPaymentStatus] =
    useState<PayPersonalOrderStatusDto | null>(null);
  const [revisions, setRevisions] = useState<RevisionItemWithAttachments[]>([]);
  const [loading, setLoading] = useState(false);
  const [lookupError, setLookupError] = useState('');
  const [previewAttachment, setPreviewAttachment] =
    useState<AttachmentItem | null>(null);
  const [activePolicyTab, setActivePolicyTab] = useState<PolicyTabKey | null>(
    null
  );
  const [orderFormPrefill, setOrderFormPrefill] = useState<
    OrderPrefillData | undefined
  >(initialOrderPrefill);

  useEffect(() => {
    if (initialOrderPrefill) {
      setOrderFormPrefill(initialOrderPrefill);
    }
  }, [initialOrderPrefill]);

  const [homeTab, setHomeTabState] = useState<ClientPortalTab>(() => {
    if (initialResolvedCode) return 'lookup';
    if (initialTab) return initialTab;
    return parseAppRoute(window.location).clientTab;
  });

  // Immediately strip ?code= from URL on mount to prevent Referer leakage on external links
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const rawCode = params.get('code');
    if (rawCode) {
      const norm = normalizeOrderCode(rawCode);
      if (norm && isValidOrderCode(norm)) {
        try {
          sessionStorage.setItem(ACTIVE_PASSCODE_SESSION_KEY, norm);
        } catch {
          // ignore storage errors
        }
      }
      window.history.replaceState({}, '', buildClientTabPath('lookup'));
    }
  }, []);

  useEffect(() => {
    if (initialTab) {
      setHomeTabState(initialTab);
    }
  }, [initialTab]);

  useEffect(() => {
    if (!initialOrderCode) return;
    const norm = normalizeOrderCode(initialOrderCode.slice(0, 128));
    if (norm && isValidOrderCode(norm)) {
      setCodeInput(norm);
      setActiveCode(norm);
      setHomeTabState('lookup');
      try {
        sessionStorage.setItem(ACTIVE_PASSCODE_SESSION_KEY, norm);
      } catch {
        // ignore storage errors
      }
      if (typeof window !== 'undefined' && window.location.search.includes('code=')) {
        window.history.replaceState({}, '', buildClientTabPath('lookup'));
      }
    }
  }, [initialOrderCode]);

  useEffect(() => {
    const onPopState = () => {
      const parsed = parseAppRoute(window.location);
      if (parsed.mode === 'client') {
        setHomeTabState(parsed.clientTab);
        setActiveCode(isValidOrderCode(parsed.orderCode) ? parsed.orderCode : '');
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Keep dedicated URL path and SEO title synchronized with active tab
  useEffect(() => {
    const targetPath = buildClientTabPath(homeTab);
    const currentFull = window.location.pathname + window.location.search;
    if (currentFull !== targetPath && window.location.pathname !== '/dat-bai') {
      window.history.replaceState({}, '', targetPath);
    }

    if (homeTab === 'checker') {
      syncDocumentSeoMeta({
        title: 'Kiểm tra Đạo văn & Dấu vết AI miễn phí | AssignTrack',
        description:
          'Công cụ quét sơ bộ tỷ lệ trùng lặp và văn phong AI miễn phí từng câu · không lưu bài viết vào hệ thống.',
        canonicalUrl: getCanonicalClientUrl('checker'),
      });
    } else if (homeTab === 'order') {
      syncDocumentSeoMeta({
        title: 'Đặt bài & Nhận báo giá trong 15 phút | AssignTrack',
        description:
          'Gửi đề bài Assignment, Essay, Luận văn & Rubric để được đội ngũ Thạc sĩ chuyên ngành hỗ trợ chuẩn High Distinction.',
        canonicalUrl: getCanonicalClientUrl('order'),
      });
    } else {
      syncDocumentSeoMeta({
        title: 'Tra cứu tiến độ đơn hàng bằng Passcode | AssignTrack',
        description:
          'Theo dõi trực tuyến 6 mốc tiến độ bài làm, xem bản nháp, tải báo cáo Turnitin và thanh toán minh bạch.',
        canonicalUrl: getCanonicalClientUrl('lookup'),
      });
    }
  }, [homeTab]);

  const setHomeTab = (nextTab: ClientPortalTab) => {
    const changed = nextTab !== homeTab;
    setHomeTabState(nextTab);
    const targetPath = buildClientTabPath(nextTab);
    if (changed) {
      window.history.pushState({}, '', targetPath);
    } else {
      window.history.replaceState({}, '', targetPath);
    }
  };

  // Revision form state
  const [showRevisionForm, setShowRevisionForm] = useState(false);
  const [revisionMsg, setRevisionMsg] = useState('');
  const [revisionAttachments, setRevisionAttachments] = useState<AttachmentItem[]>([]);
  const [uploadingRevFiles, setUploadingRevFiles] = useState(false);
  const revFileInputRef = useRef<HTMLInputElement | null>(null);
  const [submittingRev, setSubmittingRev] = useState(false);
  const [showCelebrationBurst, setShowCelebrationBurst] = useState(false);
  const [liveTickMs, setLiveTickMs] = useState(() => Date.now());
  const prevFullyPaidRef = useRef<{ code: string; paid: boolean } | null>(null);

  useEffect(() => {
    if (!activeCode || !isValidOrderCode(activeCode)) {
      setPortal(null);
      setRevisions([]);
      setServerPaymentStatus(null);
      setShowCelebrationBurst(false);
      prevFullyPaidRef.current = null;
      return;
    }

    setLoading(true);
    setLookupError('');

    const unsubPortal = subscribeTrackingPortal(activeCode, (data) => {
      setPortal(data);
      setLoading(false);
      if (data) {
        rememberOrderCode(activeCode);
      } else {
        setLookupError(
          `Không tìm thấy đơn hàng với mã "${activeCode}". Vui lòng kiểm tra lại.`
        );
      }
    });

    const unsubRevs = subscribeOrderRevisions(activeCode, (list) => {
      setRevisions(list as RevisionItemWithAttachments[]);
    });

    return () => {
      unsubPortal();
      unsubRevs();
    };
  }, [activeCode]);

  const rememberOrderCode = (code: string) => {
    setRecentCodes((prev) => {
      const next = [code, ...prev.filter((c) => c !== code)].slice(0, 12);
      saveRecentOrderCodes(next);
      return next;
    });
  };

  const removeRecentOrderCode = (code: string) => {
    setRecentCodes((prev) => {
      const next = prev.filter((c) => c !== code);
      saveRecentOrderCodes(next);
      return next;
    });
  };

  const openOrderByCode = async (rawCode: string) => {
    const normalized = normalizeOrderCode(rawCode);
    if (!isValidOrderCode(normalized)) {
      setLookupError('Mã đơn hàng không hợp lệ (ví dụ: ASG-2026-001).');
      return;
    }
    setCodeInput(normalized);
    setLoading(true);
    setLookupError('');
    try {
      const found = await fetchTrackingPortalOnce(normalized);
      if (!found) {
        setLookupError(`Không tìm thấy đơn hàng với mã "${normalized}".`);
        setLoading(false);
        return;
      }
      setActiveCode(normalized);
      rememberOrderCode(normalized);
      try {
        sessionStorage.setItem(ACTIVE_PASSCODE_SESSION_KEY, normalized);
      } catch {
        // ignore storage errors
      }
      window.history.replaceState({}, '', buildClientTabPath('lookup'));
    } catch (err) {
      let detail = '';
      if (err instanceof Error && err.message) {
        try {
          const parsed = JSON.parse(err.message) as { error?: string };
          detail = parsed.error || err.message;
        } catch {
          detail = err.message;
        }
      }
      const lower = detail.toLowerCase();
      if (lower.includes('permission') || lower.includes('insufficient')) {
        setLookupError(
          `Không thể tra cứu mã đơn lúc này (Từ chối quyền Firestore: ${detail}).`
        );
      } else if (
        lower.includes('offline') ||
        lower.includes('unavailable') ||
        lower.includes('network')
      ) {
        setLookupError(
          `Không thể tra cứu mã đơn lúc này (Lỗi kết nối mạng / Firestore: ${detail}).`
        );
      } else {
        setLookupError(
          detail
            ? `Không thể tra cứu mã đơn lúc này (${detail}).`
            : 'Không thể tra cứu mã đơn lúc này.'
        );
      }
      setLoading(false);
    }
  };

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    await openOrderByCode(codeInput);
  };

  const handleResetLookup = () => {
    setActiveCode('');
    setPortal(null);
    setLookupError('');
    try {
      sessionStorage.removeItem(ACTIVE_PASSCODE_SESSION_KEY);
    } catch {
      // ignore storage errors
    }
    window.history.replaceState({}, '', buildClientTabPath('lookup'));
  };

  const handleRevisionFilesSelected = async (fileList: FileList | null) => {
    if (!portal || !fileList || fileList.length === 0) return;
    const remainingSlots = Math.max(0, 3 - revisionAttachments.length);
    if (remainingSlots === 0) {
      onToast('Mỗi yêu cầu chỉnh sửa đính kèm tối đa 3 tệp.');
      return;
    }
    const picked = Array.from(fileList).slice(0, remainingSlots);
    setUploadingRevFiles(true);
    try {
      const uploadedItems: AttachmentItem[] = [];
      for (const file of picked) {
        if (file.size > 20 * 1024 * 1024) {
          throw new Error(`Tệp "${file.name}" vượt quá giới hạn 20 MB.`);
        }
        const uploaded = await uploadPublicInquiryFile(file, portal.orderCode);
        uploadedItems.push({
          id: `rev_att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: uploaded.fileName.slice(0, 240),
          category: 'brief',
          sourceType: 'upload',
          fileIdOrUrl: uploaded.url,
          mimeType: uploaded.mimeType,
          sizeBytes: uploaded.sizeBytes,
          isPaymentLocked: false,
          previewMaxPages: 20,
          uploadedAt: new Date().toISOString(),
          ...(uploaded.r2Key ? { r2Key: uploaded.r2Key } : {}),
        });
      }
      setRevisionAttachments((prev) => [...prev, ...uploadedItems].slice(0, 3));
      onToast(
        uploadedItems.length === 1
          ? `Đã đính kèm "${uploadedItems[0].name}"`
          : `Đã đính kèm ${uploadedItems.length} tệp nhận xét.`
      );
    } catch (err) {
      onToast(
        err instanceof Error
          ? err.message
          : 'Không thể tải tệp đính kèm lúc này. Vui lòng thử lại.'
      );
    } finally {
      setUploadingRevFiles(false);
      if (revFileInputRef.current) {
        revFileInputRef.current.value = '';
      }
    }
  };

  const handleSubmitRevision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      !portal ||
      (revisionMsg.trim().length < 3 && revisionAttachments.length === 0) ||
      uploadingRevFiles ||
      submittingRev
    ) {
      return;
    }
    setSubmittingRev(true);
    try {
      const composedMessage = buildRevisionMessageWithAttachments(
        revisionMsg,
        revisionAttachments
      );
      await submitRevisionWithOptionalAttachments(
        portal.orderCode,
        composedMessage,
        revisionAttachments.length > 0 ? revisionAttachments : undefined
      );
      setRevisionMsg('');
      setRevisionAttachments([]);
      setShowRevisionForm(false);
      onToast('Đã gửi yêu cầu chỉnh sửa tới Admin.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gửi yêu cầu thất bại.');
    } finally {
      setSubmittingRev(false);
    }
  };

  const autoConfirmedPaid = Boolean(serverPaymentStatus?.paidConfirmed);
  const isFullyPaid =
    portal?.paymentStatus === 'fully_paid' || autoConfirmedPaid;
  const effectiveStage =
    isFullyPaid && (!portal?.stage || portal.stage === 'awaiting_final_payment')
      ? 'delivered_revision'
      : portal?.stage || 'quoted';
  const effectiveProgressPercent = isFullyPaid
    ? 100
    : portal?.progressPercent ?? 0;
  const effectiveOrderStatus = isFullyPaid
    ? 'completed'
    : portal?.orderStatus || 'active';
  const effectivePaymentStatus = isFullyPaid
    ? 'fully_paid'
    : portal?.paymentStatus || 'unpaid';
  const effectivePaidAmount = isFullyPaid
    ? Math.max(portal?.paidAmount || 0, portal?.totalAmount || 0)
    : (portal?.paidAmount || 0) + (serverPaymentStatus?.totalReceived || 0);
  const currentStageMeta = portal ? getStageMeta(effectiveStage) : null;

  const lockStartMs =
    portal && isFullyPaid
      ? resolvePaidLockStartMs(portal.orderCode, serverPaymentStatus?.confirmedAt)
      : null;
  const remainingLockMs =
    lockStartMs !== null
      ? Math.max(0, lockStartMs + PAID_LOOKUP_LOCK_WINDOW_MS - liveTickMs)
      : PAID_LOOKUP_LOCK_WINDOW_MS;
  const isLookupLocked = Boolean(portal && isFullyPaid && remainingLockMs <= 0);
  const isUrgentLock =
    Boolean(portal && isFullyPaid && remainingLockMs > 0 && remainingLockMs <= 3 * 60 * 1000);

  useEffect(() => {
    if (!portal?.orderCode) {
      setServerPaymentStatus(null);
      return;
    }
    let cancelled = false;
    const poll = async () => {
      const res = await fetchOrderPayPersonalStatus(portal.orderCode);
      if (!cancelled && res) {
        setServerPaymentStatus(res);
      }
    };
    void poll();
    if (portal.paymentStatus === 'fully_paid' || serverPaymentStatus?.paidConfirmed) {
      return;
    }

    const timer = window.setInterval(() => {
      void poll();
    }, 6000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [portal?.orderCode, portal?.paymentStatus, serverPaymentStatus?.paidConfirmed]);

  // Trigger celebration confetti & toast when payment transitions to fully_paid live
  useEffect(() => {
    if (!portal?.orderCode) return;
    const prev = prevFullyPaidRef.current;
    if (prev && prev.code === portal.orderCode && !prev.paid && isFullyPaid) {
      onToast(
        'Thanh toán thành công! Toàn bộ bài làm đã được mở khóa. Trang tra cứu sẽ tự khóa sau 15 phút.'
      );
      setShowCelebrationBurst(true);
      const timer = window.setTimeout(() => setShowCelebrationBurst(false), 2400);
      prevFullyPaidRef.current = { code: portal.orderCode, paid: isFullyPaid };
      return () => window.clearTimeout(timer);
    }
    prevFullyPaidRef.current = { code: portal.orderCode, paid: isFullyPaid };
  }, [portal?.orderCode, isFullyPaid]);

  // Tick every 1s only when fully paid so the 15-minute lock countdown stays live
  useEffect(() => {
    if (!portal?.orderCode || !isFullyPaid) return;
    setLiveTickMs(Date.now());
    const timer = window.setInterval(() => {
      setLiveTickMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [portal?.orderCode, isFullyPaid]);

  // Close any open file preview immediately when the 15-minute lookup lock triggers
  useEffect(() => {
    if (isLookupLocked && previewAttachment) {
      setPreviewAttachment(null);
    }
  }, [isLookupLocked, previewAttachment]);
  const displayName = portal ? `Khách đơn #${portal.orderCode}` : 'Khách hàng';

  const tabHeroMeta: Record<
    ClientPortalTab,
    {
      eyebrow: string;
      titlePrefix: string;
      titleHighlight: string;
      subtitle: string;
      badges: string[];
    }
  > = {
    order: {
      eyebrow: 'Đặt bài trực tuyến · Không cần tạo tài khoản',
      titlePrefix: 'Đăng ký đặt bài &',
      titleHighlight: 'Nhận báo giá trong 15 phút',
      subtitle:
        'Đính kèm trực tiếp đề bài và Marking Rubric · chuyên viên phân tích yêu cầu, báo giá minh bạch và cấp Mã đơn theo dõi 24/7.',
      badges: [
        'Báo giá rõ ràng trước khi làm',
        'Bảo mật thông tin tuyệt đối',
        'Tặng kèm báo cáo Turnitin & AI',
      ],
    },
    lookup: {
      eyebrow: 'Cổng quản lý tiến độ & bàn giao trực tuyến',
      titlePrefix: 'Tra cứu đơn hàng bằng',
      titleHighlight: 'Mã bảo mật (Passcode)',
      subtitle:
        'Nhập Mã đơn hàng để theo dõi tiến độ, xem trước bản nháp và tất toán VietQR.',
      badges: [
        'Theo dõi 6 mốc triển khai',
        'Xem trước tài liệu trên Web',
        'Trao đổi riêng với đội ngũ',
      ],
    },
    checker: {
      eyebrow: 'Công cụ rà soát văn bản học thuật miễn phí',
      titlePrefix: 'Kiểm tra sơ bộ',
      titleHighlight: 'Đạo văn & Dấu vết AI',
      subtitle:
        'Tải lên tệp Word (.docx) hoặc dán đoạn văn để quét đối chiếu nguồn mở và đo chỉ số ngôn ngữ AI từng câu hoàn toàn miễn phí.',
      badges: [
        'Miễn phí · Không cần đăng nhập',
        'Phân tích trực quan từng câu',
        'Không lưu bài viết của bạn',
      ],
    },
  };

  const currentHero = tabHeroMeta[homeTab];
  const showHeroBanner = !portal && !(activeCode && loading);

  return (
    <div className="min-h-screen bg-[#F6F8FC] text-[#0F172A] flex flex-col">
      <PublicTopNav
        activeNav={portal ? 'lookup' : homeTab}
        onGoHome={() => {
          if (onBackToRoleSelect) {
            onBackToRoleSelect();
          } else {
            handleResetLookup();
            setHomeTab('lookup');
          }
        }}
        onOpenOrder={() => {
          if (onOpenOrderModal) {
            onOpenOrderModal();
          } else {
            handleResetLookup();
            setHomeTab('order');
          }
        }}
        onOpenLookup={(code) => {
          if (code) {
            setHomeTab('lookup');
            void openOrderByCode(code);
          } else {
            handleResetLookup();
            setHomeTab('lookup');
          }
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onOpenChecker={() => {
          handleResetLookup();
          setHomeTab('checker');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onOpenSamples={() => {
          if (onOpenSamples) {
            onOpenSamples();
          } else if (onBackToRoleSelect) {
            onBackToRoleSelect();
          }
        }}
        onSelectAdmin={onSwitchToAdmin}
      />

      {/* Refined Editorial Sub-Page Header */}
      {showHeroBanner && (
        <section className="relative overflow-hidden bg-[#081C44] text-white py-8 sm:py-10 border-b border-white/10">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-[560px] h-[240px] rounded-full bg-[#1D4ED8]/25 blur-3xl"
          />

          <div className="relative max-w-5xl mx-auto px-4 sm:px-6 text-center space-y-3">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/[0.08] border border-white/12 text-[11px] font-semibold tracking-wide text-sky-200">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-300" />
              <span>{currentHero.eyebrow}</span>
            </div>

            <h1 className="text-2xl sm:text-4xl font-bold tracking-[-0.025em] leading-tight">
              {currentHero.titlePrefix}{' '}
              <span className="text-sky-300">{currentHero.titleHighlight}</span>
            </h1>

            <p className="text-xs sm:text-sm text-slate-300 max-w-2xl mx-auto leading-relaxed">
              {currentHero.subtitle}
            </p>

            <div className="pt-1 flex flex-wrap items-center justify-center gap-x-5 gap-y-1.5 text-xs font-medium text-slate-200">
              <span className="inline-flex items-center gap-1.5">
                <FileCheck2 className="w-3.5 h-3.5 text-sky-300" />
                <span>{currentHero.badges[0]}</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-300" />
                <span>{currentHero.badges[1]}</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                <span>{currentHero.badges[2]}</span>
              </span>
            </div>
          </div>
        </section>
      )}

      <main
        className={`flex-1 w-full ${
          !portal && (homeTab === 'order' || homeTab === 'checker' || homeTab === 'lookup')
            ? 'max-w-6xl'
            : 'max-w-5xl'
        } mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10`}
      >
        {(() => {
          if (activeCode && loading && !portal) {
            return (
              <div className="surface-enter max-w-md mx-auto mt-10 bg-white border border-zinc-200 rounded-2xl p-8 text-center space-y-2">
                <p className="text-sm font-semibold text-slate-900">
                  Đang mở khóa tiến độ đơn hàng #{activeCode}...
                </p>
                <p className="text-xs text-zinc-500">Vui lòng chờ trong giây lát.</p>
              </div>
            );
          }

          if (!activeCode || !portal) {
            if (homeTab === 'order') {
              return (
                <div className="surface-enter">
                  <ClientOrderFormView
                    defaultServiceType={initialServiceType}
                    orderPrefill={orderFormPrefill}
                    onGoToLookup={() => setHomeTab('lookup')}
                    onToast={onToast}
                  />
                </div>
              );
            }

            if (homeTab === 'checker') {
              return (
                <div className="surface-enter">
                  <ClientIntegrityCheckerView
                    onToast={onToast}
                    onOpenQuickOrder={(prefill) => {
                      setOrderFormPrefill(prefill);
                      if (onOpenOrderModal) {
                        onOpenOrderModal(prefill.serviceType, prefill);
                      } else {
                        setHomeTab('order');
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }
                    }}
                  />
                </div>
              );
            }

            return (
              <div className="surface-enter space-y-6">
                {/* Row 1: 2-Column Passcode Vault + Live Portal Capabilities */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
                  <section className="lg:col-span-7 bg-white border border-slate-200/90 rounded-2xl p-6 sm:p-7 flex flex-col justify-between shadow-[0_6px_24px_rgba(15,23,42,0.04)] space-y-5">
                    <div className="space-y-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#12489B]">
                            <KeyRound className="w-3.5 h-3.5" />
                            <span>Xác thực bằng Mã đơn hàng</span>
                          </div>
                          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
                            Mở khóa tiến độ &amp; Tài liệu bàn giao
                          </h2>
                          <p className="text-xs text-slate-600 leading-relaxed">
                            Nhập chính xác mã định danh đơn hàng do AssignTrack cấp qua Zalo hoặc phiếu xác nhận.
                          </p>
                        </div>
                      </div>

                      <form onSubmit={handleLookup} className="space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <label className="font-semibold text-slate-800">
                            Mã đơn hàng (Passcode)
                          </label>
                          <span className="text-[11px] font-mono text-slate-600 bg-slate-100 px-2 py-0.5 rounded-md whitespace-nowrap">
                            Mẫu: ASG-2026-XXX
                          </span>
                        </div>
                        <div className="flex flex-col sm:flex-row gap-2 p-1.5 bg-slate-50 border border-slate-200/90 rounded-xl focus-within:bg-white focus-within:border-[#0B2559] focus-within:ring-4 focus-within:ring-[#0B2559]/8 transition-[background-color,border-color,box-shadow]">
                          <div className="relative flex-1">
                            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              type="text"
                              value={codeInput}
                              onChange={(e) => setCodeInput(e.target.value)}
                              placeholder="VD: ASG-2026-001"
                              className="w-full pl-9 pr-3 py-2 text-[16px] sm:text-sm font-mono font-semibold uppercase bg-transparent border-0 text-slate-900 placeholder:text-slate-400 rounded-lg focus:outline-none"
                            />
                          </div>
                          <button
                            type="submit"
                            disabled={loading || !codeInput.trim()}
                            className="btn-press sm:w-auto w-full py-2.5 px-5 text-xs sm:text-sm font-semibold bg-[#0B2559] hover:bg-[#12489B] text-white rounded-lg disabled:opacity-45 whitespace-nowrap shrink-0 transition-colors"
                          >
                            {loading ? 'Đang kiểm tra...' : 'Mở khóa đơn hàng'}
                          </button>
                        </div>

                        {lookupError && (
                          <div
                            role="alert"
                            className="text-xs text-[#DC2626] bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5 flex items-start gap-2 leading-relaxed"
                          >
                            <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                            <div className="space-y-0.5">
                              <p className="font-semibold">{lookupError}</p>
                              <p className="text-[11px] text-red-700/90">
                                Vui lòng kiểm tra lại đúng ký tự mã đơn hoặc nhắn Zalo 0916.045.202 để được cấp lại ngay.
                              </p>
                            </div>
                          </div>
                        )}
                      </form>

                      {/* Forgot Passcode Quick Recovery */}
                      <div className="space-y-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSavedInquiries(loadRecentInquiries());
                            setShowForgotPasscode((prev) => !prev);
                          }}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#12489B] hover:text-[#0B2559] hover:underline"
                        >
                          <HelpCircle className="w-3.5 h-3.5" />
                          <span>Quên mã đơn hàng?</span>
                        </button>

                        {showForgotPasscode && (
                          <div className="rounded-xl bg-[#F4F8FE] border border-blue-200/80 p-3.5 space-y-2.5 text-xs">
                            <p className="text-slate-700 leading-relaxed">
                              Mã đơn hàng (<code className="font-mono font-semibold text-[#0B2559]">ASG-...</code>) được cấp qua Zalo khi chốt bài. Bạn có thể sao chép mã phiếu đăng ký gần đây bên dưới và nhắn Zalo để nhận lại mã ngay:
                            </p>

                            {savedInquiries.length > 0 && (
                              <div className="space-y-1.5">
                                <span className="text-[11px] font-semibold text-slate-600 block">
                                  Phiếu đăng ký đã gửi trên thiết bị này:
                                </span>
                                <div className="space-y-1.5">
                                  {savedInquiries.map((inq) => (
                                    <div
                                      key={inq.inquiryCode}
                                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white border border-blue-200/70"
                                    >
                                      <div className="min-w-0">
                                        <span className="font-mono font-bold text-[#0B2559]">
                                          {inq.inquiryCode}
                                        </span>
                                        <span className="text-slate-500"> · </span>
                                        <span className="text-slate-700 truncate">
                                          {inq.subject}
                                        </span>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          void copyTextToClipboard(
                                            `Chào AssignTrack, mình cần cấp lại Mã đơn (Passcode) cho phiếu ${inq.inquiryCode} · Môn: ${inq.subject}`
                                          ).then((ok) => {
                                            if (ok) {
                                              setCopiedInquiryCode(inq.inquiryCode);
                                              onToast(
                                                `Đã sao chép mã phiếu ${inq.inquiryCode}`
                                              );
                                              window.setTimeout(
                                                () => setCopiedInquiryCode(''),
                                                2000
                                              );
                                            }
                                          });
                                        }}
                                        className="btn-press inline-flex items-center gap-1 px-2 py-1 rounded-md bg-blue-50 hover:bg-blue-100 text-[11px] font-semibold text-[#12489B] shrink-0"
                                      >
                                        {copiedInquiryCode === inq.inquiryCode ? (
                                          <Check className="w-3 h-3 text-[#16A34A]" />
                                        ) : (
                                          <Copy className="w-3 h-3" />
                                        )}
                                        <span>Sao chép</span>
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}

                            <div className="pt-0.5">
                              <a
                                href={OFFICIAL_ZALO_URL}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={() => {
                                  const latestReq = savedInquiries[0];
                                  const msg = latestReq
                                    ? `Chào AssignTrack, mình quên Mã đơn hàng (Passcode) của phiếu ${latestReq.inquiryCode} · Môn: ${latestReq.subject}. Nhờ bên mình cấp lại giúp nhé!`
                                    : 'Chào AssignTrack, mình quên Mã đơn hàng (Passcode), nhờ bên mình kiểm tra SĐT/Zalo và cấp lại giúp nhé!';
                                  void copyTextToClipboard(msg);
                                }}
                                className="btn-press inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0B2559] hover:bg-[#12489B] text-white text-xs font-semibold"
                              >
                                <span>Nhắn Zalo cấp lại mã</span>
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Locally Saved Recent Passcodes */}
                    <div className="pt-3.5 border-t border-slate-100 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                          <Bookmark className="w-3.5 h-3.5 text-slate-500" />
                          <span>Mã đơn đã tra cứu trên thiết bị này</span>
                        </span>
                        <span className="text-[11px] font-mono text-slate-600 tabular-nums shrink-0">
                          {recentCodes.length} mã
                        </span>
                      </div>

                      {recentCodes.length === 0 ? (
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-600">
                          <span>
                            Mã hợp lệ sẽ được lưu tự động để mở lại chỉ với 1 chạm.
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              onOpenOrderModal
                                ? onOpenOrderModal()
                                : setHomeTab('order')
                            }
                            className="font-semibold text-[#12489B] hover:underline text-left sm:text-right shrink-0"
                          >
                            Chưa có đơn? Đăng ký đặt bài mới →
                          </button>
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {recentCodes.map((savedCode) => (
                            <div
                              key={savedCode}
                              className="inline-flex items-center bg-slate-50 border border-slate-200/90 rounded-lg overflow-hidden"
                            >
                              <button
                                type="button"
                                onClick={() => void openOrderByCode(savedCode)}
                                className="btn-press px-2.5 py-1 text-xs font-mono font-semibold text-[#0B2559] hover:bg-slate-100"
                              >
                                #{savedCode}
                              </button>
                              <button
                                type="button"
                                onClick={() => removeRecentOrderCode(savedCode)}
                                aria-label={`Bỏ lưu ${savedCode}`}
                                className="px-1.5 py-1 text-slate-400 hover:text-[#DC2626] hover:bg-red-50 border-l border-slate-200/90"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </section>

                  <div className="lg:col-span-5">
                    <ClientValuePropCard />
                  </div>
                </div>

                {/* Row 2 (Operational Metrics) + Row 3 (3 Cohesive Service Cards) */}
                <ClientLandingSections
                  onOpenChecker={(hintToast) => {
                    handleResetLookup();
                    setHomeTab('checker');
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                    if (hintToast) {
                      onToast(hintToast);
                    }
                  }}
                  onOpenOrder={() =>
                    onOpenOrderModal ? onOpenOrderModal() : setHomeTab('order')
                  }
                />
              </div>
            );
          }

          if (isLookupLocked) {
            return (
              <div className="surface-enter max-w-xl mx-auto py-8">
                <section className="bg-white border border-zinc-200 rounded-2xl p-6 sm:p-8 text-center space-y-5 shadow-xs">
                  <div className="mx-auto w-14 h-14 rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-700">
                    <Lock className="w-6 h-6" />
                  </div>

                  <div className="space-y-2">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-50 text-[#16A34A] border border-emerald-200">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      Đã hoàn tất thanh toán 100%
                    </span>
                    <h1 className="text-xl font-bold text-slate-900">
                      Trang tra cứu đơn #{portal.orderCode} đã tự động khóa
                    </h1>
                    <p className="text-sm text-zinc-600 leading-relaxed">
                      Sau khi thanh toán hết công nợ, hệ thống mở quyền tải tài liệu trong 15 phút và tự động khóa trang tra cứu để bảo vệ bài làm &amp; thông tin cá nhân của bạn.
                    </p>
                  </div>

                  <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-2">
                    <button
                      type="button"
                      onClick={handleResetLookup}
                      className="btn-press w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold bg-[#0F172A] text-white rounded-xl hover:bg-slate-800"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      Tra cứu mã khác
                    </button>
                    <a
                      href={OFFICIAL_ZALO_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn-press w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold bg-zinc-100 text-slate-800 rounded-xl hover:bg-zinc-200/80"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Liên hệ hỗ trợ mở lại (Zalo)
                    </a>
                  </div>
                </section>
              </div>
            );
          }

          return (
          <div className="surface-enter space-y-6">
            {/* Back + Update Timestamp */}
            <div className="flex flex-wrap items-center justify-between gap-4">
              <button
                type="button"
                onClick={handleResetLookup}
                className="btn-press inline-flex items-center gap-1.5 text-xs font-medium text-zinc-600 hover:text-slate-900"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Tra cứu mã khác
              </button>
              <span className="text-xs text-zinc-500 font-mono tabular-nums">
                Cập nhật: {new Date(portal.updatedAt).toLocaleString('vi-VN')}
              </span>
            </div>

            {/* Payment Success Celebration & 15-Minute Auto-Lock Countdown */}
            {isFullyPaid && (
              <section className="payment-success-enter relative overflow-hidden bg-gradient-to-br from-emerald-50 via-white to-emerald-50/60 border border-emerald-200 rounded-2xl p-4 sm:p-5 space-y-3.5 shadow-xs">
                {showCelebrationBurst && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 top-0 h-40 overflow-hidden"
                  >
                    {CELEBRATION_CONFETTI.map((piece, idx) => (
                      <span
                        key={idx}
                        className="confetti-piece absolute top-2 w-2 h-2.5 rounded-xs"
                        style={
                          {
                            left: piece.left,
                            backgroundColor: piece.color,
                            '--confetti-x': piece.x,
                            '--confetti-y': piece.y,
                            '--confetti-rot': piece.rot,
                            '--confetti-delay': piece.delay,
                            '--confetti-dur': piece.dur,
                          } as React.CSSProperties
                        }
                      />
                    ))}
                  </div>
                )}

                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="flex items-start gap-3.5 min-w-0">
                    <div className="relative flex items-center justify-center w-11 h-11 shrink-0">
                      <span
                        aria-hidden="true"
                        className="payment-ring-pulse absolute inset-0 rounded-full bg-emerald-400/25"
                      />
                      <div className="payment-check-pop relative w-11 h-11 rounded-full bg-[#16A34A] text-white flex items-center justify-center shadow-xs">
                        <CheckCircle2 className="w-6 h-6" />
                      </div>
                    </div>

                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">
                          <Unlock className="w-3 h-3" />
                          Đã mở khóa toàn bộ tài liệu
                        </span>
                        {autoConfirmedPaid && (
                          <span className="text-[11px] font-medium text-emerald-700">
                            · Xác nhận tự động
                          </span>
                        )}
                      </div>
                      <h2 className="text-base sm:text-lg font-bold text-emerald-950 leading-snug">
                        Thanh toán thành công 100%!
                      </h2>
                      <p className="text-xs text-emerald-800/90 leading-relaxed">
                        Cảm ơn bạn đã hoàn tất thanh toán. Toàn bộ bài làm &amp; tài liệu bên dưới đã sẵn sàng để tải xuống.
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row md:flex-col items-stretch sm:items-center md:items-end gap-2 shrink-0">
                    <div
                      className={`inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-semibold ${
                        isUrgentLock
                          ? 'bg-red-50 border-red-200 text-[#DC2626] animate-pulse'
                          : 'bg-amber-50 border-amber-200 text-amber-900'
                      }`}
                    >
                      <Clock className="w-3.5 h-3.5 shrink-0" />
                      <span>Khóa trang sau</span>
                      <span className="font-mono text-sm font-bold tabular-nums">
                        {formatCountdownMmSs(remainingLockMs)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        document
                          .getElementById('order-attachments-section')
                          ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }}
                      className="btn-press inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#16A34A] hover:bg-[#15803D] text-white rounded-xl shadow-2xs whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Tải bài xuống ngay
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5 pt-1">
                  <div className="h-1.5 bg-emerald-100 rounded-full overflow-hidden">
                    <div
                      className={`progress-fill h-full w-full ${
                        isUrgentLock ? 'bg-[#DC2626]' : 'bg-[#16A34A]'
                      }`}
                      style={{
                        transform: `scaleX(${Math.max(
                          0,
                          Math.min(1, remainingLockMs / PAID_LOOKUP_LOCK_WINDOW_MS)
                        )})`,
                      }}
                    />
                  </div>
                  <p className="text-[11px] text-emerald-800/80">
                    Để bảo mật bài làm, trang tra cứu sẽ tự động khóa sau{' '}
                    <span className="font-mono font-semibold tabular-nums">
                      {formatCountdownMmSs(remainingLockMs)}
                    </span>
                    . Vui lòng tải toàn bộ tệp về thiết bị trước khi hết thời gian.
                  </p>
                </div>
              </section>
            )}

            {/* Order Focal Header & 6-Stage Progress */}
            <section className="bg-white border border-zinc-200 rounded-2xl p-5 sm:p-6 space-y-5">
              <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap text-xs text-zinc-600">
                    <span className="font-mono font-semibold text-[#12489B]">
                      #{portal.orderCode}
                    </span>
                    <span aria-hidden="true" className="text-zinc-300">·</span>
                    <span>{portal.subject}</span>
                    {portal.wordCount > 0 && (
                      <>
                        <span aria-hidden="true" className="text-zinc-300">·</span>
                        <span className="font-mono tabular-nums">
                          {portal.wordCount.toLocaleString('vi-VN')} từ
                        </span>
                      </>
                    )}
                    <span aria-hidden="true" className="text-zinc-300">·</span>
                    <span>Trích dẫn {portal.citationStyle}</span>
                  </div>
                  <h1 className="text-xl sm:text-2xl font-bold text-slate-900 leading-snug">
                    {portal.topic}
                  </h1>
                </div>

                <div className="flex flex-col items-start md:items-end gap-1.5 shrink-0">
                  <DeadlineBadge
                    deadlineAt={portal.deadlineAt}
                    nowMs={nowMs}
                    orderStatus={effectiveOrderStatus}
                  />
                  <span className="text-xs text-zinc-500 font-mono tabular-nums">
                    Hạn nộp: {formatDateTime(portal.deadlineAt)}
                  </span>
                </div>
              </div>

              {/* GPU-composited Progress Bar & 6-stage Pipeline */}
              <div className="space-y-3 pt-4 border-t border-zinc-100">
                <div className="flex items-center justify-between gap-4">
                  <span className="text-sm font-semibold text-slate-900">
                    {currentStageMeta?.step}. {currentStageMeta?.label}
                  </span>
                  <span className="font-mono text-sm font-bold text-[#12489B] tabular-nums">
                    {effectiveProgressPercent}%
                  </span>
                </div>

                <div className="h-2 bg-zinc-100 rounded-full overflow-hidden">
                  <div
                    className={`progress-fill h-full w-full ${
                      isFullyPaid
                        ? 'bg-gradient-to-r from-[#12489B] to-[#16A34A]'
                        : 'bg-[#12489B]'
                    }`}
                    style={{ transform: `scaleX(${effectiveProgressPercent / 100})` }}
                  />
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 pt-1">
                  {ORDER_STAGES.map((st) => {
                    const currentStep = currentStageMeta?.step || 1;
                    const done = st.step <= currentStep;
                    const isCurrent = st.step === currentStep;
                    let stepCardClass = 'bg-white border-zinc-100 text-zinc-400';
                    if (isCurrent) {
                      stepCardClass = isFullyPaid
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-800 font-semibold'
                        : 'bg-blue-50/80 border-[#12489B]/40 text-[#12489B] font-semibold';
                    } else if (done) {
                      stepCardClass = 'bg-zinc-50 border-zinc-200 text-slate-800';
                    }
                    return (
                      <div
                        key={st.key}
                        className={`px-2.5 py-2 rounded-lg border text-xs transition-colors ${stepCardClass}`}
                      >
                        <div className="flex items-center gap-1.5">
                          {(done && !isCurrent) || (isCurrent && isFullyPaid) ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
                          ) : null}
                          <span className="truncate">
                            {st.step}. {st.shortLabel}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {portal.publicStatusNote && (
                  <div className="w-full bg-blue-50/50 border border-blue-200/70 rounded-xl px-4 py-3 text-sm text-slate-800">
                    <span className="text-xs font-semibold text-[#12489B] block mb-0.5">
                      Ghi chú tiến độ mới nhất từ người viết
                    </span>
                    {portal.publicStatusNote}
                  </div>
                )}
              </div>
            </section>

            {/* 2-Column Main Content */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left Column: Brief Verification, Files, Revisions */}
              <div className="lg:col-span-7 space-y-6">
                {(portal.outlineAndInstructions || portal.rubricNotes) && (
                  <section className="bg-white border border-zinc-200 rounded-xl p-5 space-y-3">
                    <h2 className="text-sm font-semibold text-slate-900">
                      Thông tin đề bài & Dàn ý đã chốt
                    </h2>
                    {portal.outlineAndInstructions && (
                      <div className="text-sm text-zinc-700 whitespace-pre-wrap leading-relaxed bg-zinc-50 border border-zinc-200/80 rounded-lg p-3.5 max-w-[65ch]">
                        {portal.outlineAndInstructions}
                      </div>
                    )}
                    {portal.rubricNotes && (
                      <div className="text-xs text-zinc-600 whitespace-pre-wrap leading-relaxed max-w-[65ch]">
                        <span className="font-semibold text-zinc-800">
                          Rubric / Yêu cầu đặc biệt:{' '}
                        </span>
                        {portal.rubricNotes}
                      </div>
                    )}
                  </section>
                )}

                {/* Attachments & Page-Windowed Previews */}
                {(() => {
                  const visibleAttachments = portal.attachments.filter(
                    (att) => !att.isBackup
                  );
                  const deliverableChronological = visibleAttachments
                    .map((att, idx) => ({ att, idx }))
                    .filter(
                      ({ att }) =>
                        att.category === 'draft' || att.category === 'final'
                    )
                    .sort((a, b) => {
                      const tA = Date.parse(a.att.uploadedAt) || 0;
                      const tB = Date.parse(b.att.uploadedAt) || 0;
                      return tA !== tB ? tA - tB : a.idx - b.idx;
                    });
                  const deliverableVersionMap = new Map<
                    string,
                    { version: number; isLatest: boolean }
                  >();
                  deliverableChronological.forEach(({ att }, pos) => {
                    deliverableVersionMap.set(att.id, {
                      version: pos + 1,
                      isLatest: pos === deliverableChronological.length - 1,
                    });
                  });

                  return (
                <section
                  id="order-attachments-section"
                  className={`bg-white border rounded-xl p-5 space-y-4 transition-colors ${
                    isFullyPaid ? 'border-emerald-200/90' : 'border-zinc-200'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                    <h2 className="text-sm font-semibold text-slate-900">
                      Tài liệu & Bài làm ({visibleAttachments.length})
                    </h2>
                    <span className="text-xs text-zinc-500">
                      Nhấn Xem trước để kiểm tra nội dung
                    </span>
                  </div>

                  {inAppWebView && (
                    <div className="rounded-xl bg-amber-50 border border-amber-200/90 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-amber-950">
                      <div className="flex items-start gap-2 leading-relaxed">
                        <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
                        <span>
                          Bạn đang mở bằng trình duyệt trong ứng dụng (Zalo / Messenger). Hãy bấm nút{' '}
                          <strong>...</strong> góc trên chọn{' '}
                          <strong>&quot;Mở bằng Safari / Chrome&quot;</strong> để tải tệp{' '}
                          <code className="font-mono">.docx</code> /{' '}
                          <code className="font-mono">.pdf</code> không bị chặn.
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const shareUrl = `${window.location.origin}/tra-cuu?code=${encodeURIComponent(
                            portal.orderCode
                          )}`;
                          void copyTextToClipboard(shareUrl).then((ok) => {
                            if (ok) {
                              setCopiedWebViewLink(true);
                              onToast(
                                'Đã sao chép link tra cứu! Hãy mở Safari / Chrome và dán link.'
                              );
                              window.setTimeout(
                                () => setCopiedWebViewLink(false),
                                2200
                              );
                            }
                          });
                        }}
                        className="btn-press self-start sm:self-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-[#0B2559] font-semibold hover:bg-amber-100/60 whitespace-nowrap shrink-0"
                      >
                        {copiedWebViewLink ? (
                          <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                        ) : (
                          <Copy className="w-3.5 h-3.5 text-[#12489B]" />
                        )}
                        <span>
                          {copiedWebViewLink
                            ? 'Đã sao chép link'
                            : 'Sao chép link tra cứu'}
                        </span>
                      </button>
                    </div>
                  )}

                  {visibleAttachments.length === 0 ? (
                    <p className="text-xs text-zinc-500 py-5 text-center">
                      Chưa có tài liệu nào được đính kèm.
                    </p>
                  ) : (
                    <div className="divide-y divide-zinc-100 border border-zinc-200 rounded-xl overflow-hidden">
                      {visibleAttachments.map((att) => {
                        const locked = att.isPaymentLocked && !isFullyPaid;
                        const versionInfo = deliverableVersionMap.get(att.id);
                        const uploadedLabel = formatUploadedAtVi(att.uploadedAt);
                        const safeUrl =
                          att.sourceType === 'upload'
                            ? getSafeExternalUrl(att.fileIdOrUrl)
                            : getSafeExternalUrl(att.fileIdOrUrl);
                        const downloadHref =
                          att.sourceType === 'upload' && safeUrl
                            ? `${safeUrl}?download=1`
                            : safeUrl;
                        const downloadTarget =
                          att.sourceType === 'url' ? '_blank' : undefined;
                        const downloadName =
                          att.sourceType === 'upload' ? att.name : undefined;

                        return (
                          <div
                            key={att.id}
                            className="hover-row p-4 bg-white space-y-2.5"
                          >
                            <div className="flex items-start gap-2.5 min-w-0">
                              <FileText className="w-4 h-4 text-[#12489B] mt-0.5 shrink-0" />
                              <div className="min-w-0 flex-1 flex items-center gap-2 flex-wrap">
                                <p className="text-sm font-semibold text-slate-900 break-all">
                                  {att.name}
                                </p>
                                {versionInfo && (
                                  <span
                                    className={`text-[10.5px] font-semibold px-2 py-0.5 rounded-md border shrink-0 ${
                                      versionInfo.isLatest
                                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                        : 'bg-slate-100 text-slate-700 border-slate-200'
                                    }`}
                                  >
                                    {versionInfo.isLatest
                                      ? `Bản #${versionInfo.version} · Mới nhất`
                                      : `Bản #${versionInfo.version}`}
                                  </span>
                                )}
                                {att.isPaymentLocked && isFullyPaid && (
                                  <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold px-2 py-0.5 rounded-md bg-emerald-100/80 text-emerald-800 border border-emerald-200 shrink-0">
                                    <Unlock className="w-3 h-3" />
                                    Đã mở khóa
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2.5 pl-6">
                              <p className="text-xs text-zinc-500">
                                {CATEGORY_LABELS[att.category]}
                                {att.sizeBytes > 0 && ` · ${formatBytes(att.sizeBytes)}`}
                                {uploadedLabel && ` · Tải lên ${uploadedLabel}`}
                                {att.category === 'turnitin' &&
                                  ` · Xem đến trang ${(att.turnitinScorePage || 1) + 2}`}
                                {locked &&
                                  ((att.previewMaxPages || 2) >= 999
                                    ? ' · Khóa tải (xem rõ toàn bộ)'
                                    : att.mimeType.startsWith('image/') ||
                                      /\.(png|jpe?g|webp|gif)$/i.test(att.name)
                                    ? ' · Khóa tải (xem trước Poster có dấu mờ)'
                                    : ` · Khóa tải (xem trước ${att.previewMaxPages || 2} trang)`)}
                              </p>

                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => setPreviewAttachment(att)}
                                  className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-zinc-100 hover:bg-zinc-200/80 text-slate-900 rounded-lg whitespace-nowrap"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  Xem trước
                                </button>

                                {locked && (
                                  <span className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#D97706] bg-amber-50 border border-amber-200 rounded-lg whitespace-nowrap">
                                    <Lock className="w-3 h-3" />
                                    Chờ thanh toán
                                  </span>
                                )}

                                {!locked && Boolean(downloadHref) && (
                                  <a
                                    href={downloadHref}
                                    target={downloadTarget}
                                    rel="noopener noreferrer"
                                    download={downloadName}
                                    className={`btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white rounded-lg whitespace-nowrap ${
                                      att.isPaymentLocked && isFullyPaid
                                        ? 'bg-[#16A34A] hover:bg-[#15803D] shadow-2xs'
                                        : 'bg-[#12489B] hover:bg-[#0B2559]'
                                    }`}
                                  >
                                    {att.sourceType === 'url' ? (
                                      <>
                                        <ExternalLink className="w-3.5 h-3.5" />
                                        Mở link
                                      </>
                                    ) : (
                                      <>
                                        <Download className="w-3.5 h-3.5" />
                                        Tải xuống
                                      </>
                                    )}
                                  </a>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
                  );
                })()}

                {/* Revision Request Section */}
                <section
                  id="order-revisions-section"
                  className={`bg-white border rounded-xl p-5 space-y-4 transition-colors ${
                    isFullyPaid ? 'border-emerald-200/90' : 'border-zinc-200'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-semibold text-slate-900">
                        Yêu cầu chỉnh sửa (Revision)
                      </h2>
                      <p className="text-xs text-zinc-500 mt-0.5">
                        Gửi phản hồi &amp; ảnh chụp nhận xét của giảng viên trực tiếp tại đây.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowRevisionForm((v) => !v)}
                      className="btn-press self-start sm:self-auto inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#0F172A] text-white rounded-lg hover:bg-slate-800 whitespace-nowrap shrink-0"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Yêu cầu sửa
                    </button>
                  </div>

                  {showRevisionForm && (
                    <form
                      onSubmit={handleSubmitRevision}
                      className="surface-enter p-4 bg-zinc-50 border border-zinc-200 rounded-xl space-y-3"
                    >
                      <textarea
                        rows={3}
                        value={revisionMsg}
                        onChange={(e) => setRevisionMsg(e.target.value)}
                        maxLength={FIELD_LIMITS.revisionMessageMax}
                        placeholder="Mô tả chi tiết phần cần chỉnh sửa theo góp ý của giảng viên..."
                        className="w-full px-3 py-2 text-sm bg-white border border-zinc-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#12489B]/20 focus:border-[#12489B]"
                      />

                      <div className="space-y-2">
                        <input
                          ref={revFileInputRef}
                          type="file"
                          multiple
                          accept=".pdf,.doc,.docx,.png,.jpg,.jpeg,.webp"
                          onChange={(e) =>
                            void handleRevisionFilesSelected(e.target.files)
                          }
                          className="hidden"
                        />

                        {revisionAttachments.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {revisionAttachments.map((att) => (
                              <span
                                key={att.id}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-blue-200/80 text-xs text-slate-800"
                              >
                                <Paperclip className="w-3 h-3 text-[#12489B] shrink-0" />
                                <span className="max-w-[180px] truncate font-medium">
                                  {att.name}
                                </span>
                                {att.sizeBytes > 0 && (
                                  <span className="text-[10.5px] font-mono text-zinc-400">
                                    ({formatBytes(att.sizeBytes)})
                                  </span>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRevisionAttachments((prev) =>
                                      prev.filter((item) => item.id !== att.id)
                                    )
                                  }
                                  aria-label={`Xóa tệp ${att.name}`}
                                  className="text-zinc-400 hover:text-[#DC2626]"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </span>
                            ))}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <button
                            type="button"
                            disabled={
                              uploadingRevFiles || revisionAttachments.length >= 3
                            }
                            onClick={() => revFileInputRef.current?.click()}
                            className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-zinc-200 hover:border-[#12489B] text-xs font-medium text-slate-700 disabled:opacity-50"
                          >
                            {uploadingRevFiles ? (
                              <Loader2 className="w-3.5 h-3.5 text-[#12489B] animate-spin" />
                            ) : (
                              <Paperclip className="w-3.5 h-3.5 text-[#12489B]" />
                            )}
                            <span>
                              {uploadingRevFiles
                                ? 'Đang tải tệp...'
                                : `Đính kèm ảnh / PDF / DOCX (${revisionAttachments.length}/3)`}
                            </span>
                          </button>

                          <div className="flex items-center gap-2 ml-auto">
                            <button
                              type="button"
                              onClick={() => {
                                setShowRevisionForm(false);
                                setRevisionAttachments([]);
                              }}
                              className="btn-press px-3 py-1.5 text-xs font-medium text-zinc-600 hover:text-slate-900"
                            >
                              Hủy
                            </button>
                            <button
                              type="submit"
                              disabled={
                                (revisionMsg.trim().length < 3 &&
                                  revisionAttachments.length === 0) ||
                                uploadingRevFiles ||
                                submittingRev
                              }
                              className="btn-press inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-[#12489B] text-white rounded-lg hover:bg-[#0B2559] disabled:opacity-45"
                            >
                              <Send className="w-3.5 h-3.5" />
                              <span>
                                {submittingRev ? 'Đang gửi...' : 'Gửi yêu cầu'}
                              </span>
                            </button>
                          </div>
                        </div>
                      </div>
                    </form>
                  )}

                  {revisions.length > 0 && (
                    <div className="space-y-2.5">
                      {revisions.map((rev) => {
                        const revColorMap: Record<RevisionRequest['status'], string> = {
                          resolved: 'bg-emerald-50 text-[#16A34A] border-emerald-200',
                          in_progress: 'bg-amber-50 text-[#D97706] border-amber-200',
                          open: 'bg-blue-50 text-[#12489B] border-blue-200',
                        };
                        const revLabelMap: Record<RevisionRequest['status'], string> = {
                          resolved: 'Đã sửa xong',
                          in_progress: 'Đang xử lý',
                          open: 'Chờ xử lý',
                        };
                        const parsedRev = parseRevisionDisplay(rev);
                        return (
                          <div
                            key={rev.id}
                            className="border border-zinc-200 rounded-xl p-3.5 space-y-2.5 text-sm"
                          >
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-mono text-zinc-500 tabular-nums">
                                {new Date(rev.createdAt).toLocaleString('vi-VN')}
                              </span>
                              <span
                                className={`px-2 py-0.5 font-medium rounded-md border ${revColorMap[rev.status]}`}
                              >
                                {revLabelMap[rev.status]}
                              </span>
                            </div>
                            <p className="text-slate-800 whitespace-pre-wrap">
                              {parsedRev.cleanMessage}
                            </p>
                            {parsedRev.attachments.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 pt-0.5">
                                {parsedRev.attachments.map((att) => {
                                  const safeAttUrl = getSafeExternalUrl(
                                    att.fileIdOrUrl
                                  );
                                  const canInlinePreview =
                                    att.mimeType.includes('pdf') ||
                                    att.mimeType.startsWith('image/') ||
                                    /\.(pdf|png|jpe?g|webp|docx)$/i.test(att.name);
                                  if (canInlinePreview) {
                                    return (
                                      <button
                                        key={att.id}
                                        type="button"
                                        onClick={() => setPreviewAttachment(att)}
                                        className="btn-press inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#F4F8FE] hover:bg-blue-100/70 border border-blue-200/80 text-xs font-medium text-[#0B2559]"
                                      >
                                        <Paperclip className="w-3 h-3 text-[#12489B] shrink-0" />
                                        <span className="max-w-[200px] truncate">
                                          {att.name}
                                        </span>
                                      </button>
                                    );
                                  }
                                  return safeAttUrl ? (
                                    <a
                                      key={att.id}
                                      href={
                                        att.sourceType === 'upload'
                                          ? `${safeAttUrl}?download=1`
                                          : safeAttUrl
                                      }
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="btn-press inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#F4F8FE] hover:bg-blue-100/70 border border-blue-200/80 text-xs font-medium text-[#0B2559]"
                                    >
                                      <Paperclip className="w-3 h-3 text-[#12489B] shrink-0" />
                                      <span className="max-w-[200px] truncate">
                                        {att.name}
                                      </span>
                                    </a>
                                  ) : null;
                                })}
                              </div>
                            )}
                            {rev.adminReply && (
                              <p className="text-xs text-zinc-600 bg-zinc-50 border border-zinc-200/80 rounded-lg p-2.5">
                                <span className="font-semibold text-slate-900">Phản hồi: </span>
                                {rev.adminReply}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
                <OrderChatPanel
                  orderCode={portal.orderCode}
                  senderRole="client"
                  senderName={displayName}
                />
              </div>

              {/* Right Column: Sticky Payment QR & Balance */}
              <div className="lg:col-span-5 lg:sticky lg:top-20 space-y-6">
                <PaymentQrCard
                  orderCode={portal.orderCode}
                  totalAmount={portal.totalAmount}
                  depositAmount={portal.depositAmount}
                  paidAmount={effectivePaidAmount}
                  paymentStatus={effectivePaymentStatus}
                  bankSnapshot={portal.bankSnapshot}
                  confirmedAt={serverPaymentStatus?.confirmedAt}
                  latestTx={serverPaymentStatus?.latestTx}
                  onToast={onToast}
                />
              </div>
            </div>
          </div>
          );
        })()}
      </main>

      {/* Clean Footer (padded right/bottom so floating Zalo/Messenger dock never overlaps links) */}
      <footer className="bg-white border-t border-zinc-200/90 pt-8 pb-28 sm:pb-12 px-4 sm:px-6 lg:px-8 mt-auto">
        <div className="max-w-7xl mx-auto space-y-5 pr-16">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-5">
            <div className="space-y-1.5">
              <BrandLogo />
              <p className="text-xs text-zinc-500 max-w-md">
                AssignTrack · Nền tảng hỗ trợ học thuật, kiểm định đạo văn &amp; theo dõi tiến độ minh bạch dành cho sinh viên.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-5 text-xs font-semibold text-slate-600">
              {onBackToRoleSelect && (
                <button
                  type="button"
                  onClick={onBackToRoleSelect}
                  className="hover:text-[#12489B]"
                >
                  Trang chủ
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  if (onOpenOrderModal) {
                    onOpenOrderModal();
                  } else {
                    handleResetLookup();
                    setHomeTab('order');
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }
                }}
                className="hover:text-[#EA580C]"
              >
                Đặt bài mới
              </button>
              {onOpenSamples && (
                <button
                  type="button"
                  onClick={onOpenSamples}
                  className="hover:text-[#12489B]"
                >
                  Thư viện Bài mẫu
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  handleResetLookup();
                  setHomeTab('lookup');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="hover:text-[#12489B]"
              >
                Tra cứu đơn
              </button>
              <button
                type="button"
                onClick={() => {
                  handleResetLookup();
                  setHomeTab('checker');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="hover:text-[#12489B]"
              >
                Kiểm tra Đạo văn &amp; AI
              </button>
              <button
                type="button"
                onClick={onSwitchToAdmin}
                className="hover:text-[#12489B]"
              >
                Đăng nhập Quản trị
              </button>
            </div>
          </div>

          <div className="pt-4 border-t border-zinc-100 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-[11.5px] text-zinc-500">
            <span>© {new Date().getFullYear()} AssignTrack Academic Support · Zalo: 0916.045.202</span>
            <div className="flex flex-wrap items-center gap-4 font-semibold text-slate-600">
              <button
                type="button"
                onClick={() => setActivePolicyTab('refund')}
                className="hover:text-[#12489B] underline-offset-2 hover:underline"
              >
                Chính sách Hoàn tiền
              </button>
              <button
                type="button"
                onClick={() => setActivePolicyTab('privacy')}
                className="hover:text-[#12489B] underline-offset-2 hover:underline"
              >
                Chính sách Bảo mật
              </button>
              <button
                type="button"
                onClick={() => setActivePolicyTab('terms')}
                className="hover:text-[#12489B] underline-offset-2 hover:underline"
              >
                Điều khoản Sử dụng
              </button>
            </div>
          </div>
        </div>
      </footer>

      <PolicyModal
        initialTab={activePolicyTab}
        onClose={() => setActivePolicyTab(null)}
      />

      <PdfPreviewModal
        attachment={previewAttachment}
        isFullyPaid={isFullyPaid}
        isAdmin={false}
        orderCode={portal?.orderCode}
        onToast={onToast}
        onClose={() => setPreviewAttachment(null)}
      />
    </div>
  );
}
