import type { User } from 'firebase/auth';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Bookmark,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  FileCheck2,
  FileText,
  KeyRound,
  Lock,
  LogOut,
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
} from '../../services/firestoreService';
import {
  fetchOrderPayPersonalStatus,
  PayPersonalOrderStatusDto,
} from '../../services/apiClient';
import {
  computePaymentStatus,
  formatBytes,
  formatDateTime,
  formatVnd,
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
  UserProfile,
} from '../../types/domain';
import { DeadlineBadge } from '../shared/DeadlineBadge';
import { AccountDropdownPill } from '../shared/AccountDropdownPill';
import { BrandLogo } from '../shared/BrandLogo';
import { OrderChatPanel } from '../shared/OrderChatPanel';
import { PdfPreviewModal } from '../shared/PdfPreviewModal';
import { PolicyModal, PolicyTabKey } from '../shared/PolicyModal';
import { PublicTopNav } from '../shared/PublicTopNav';
import { ClientIntegrityCheckerView } from './ClientIntegrityCheckerView';
import { ClientOrderFormView } from './ClientOrderFormView';
import { ClientWordFormatterView } from './ClientWordFormatterView';
import {
  ClientLandingSections,
  ClientValuePropCard,
} from './ClientLandingSections';
import { PaymentQrCard } from './PaymentQrCard';
import {
  removeClientOrderBookmark,
  saveClientOrderBookmark,
} from '../../services/teamService';
import { fetchMyWallet } from '../../services/walletClient';

const RECENT_CODES_STORAGE_KEY = 'assigntrack_client_recent_codes_v1';
const ACTIVE_PASSCODE_SESSION_KEY = 'assigntrack_client_active_passcode_v1';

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

const PAID_LOCK_STORAGE_PREFIX = 'assigntrack_paid_lock_at_';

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

export type ClientPortalTab = 'order' | 'lookup' | 'checker' | 'formatter';

interface ClientPortalViewProps {
  initialOrderCode?: string;
  initialTab?: ClientPortalTab;
  initialServiceType?: string;
  nowMs: number;
  currentUser?: User | null;
  userProfile?: UserProfile | null;
  canAccessAdminWorkspace?: boolean;
  onOpenAuth?: (notice?: string) => void;
  onOpenAccountSettings?: () => void;
  onOpenWalletSettings?: () => void;
  onOpenSavedOrders?: () => void;
  onSwitchToAdmin: () => void;
  onBackToRoleSelect?: () => void;
  onOpenSamples?: () => void;
  onOpenOrderModal?: (serviceType?: string) => void;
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
  nowMs,
  currentUser = null,
  userProfile = null,
  canAccessAdminWorkspace = false,
  onOpenAuth,
  onOpenAccountSettings,
  onOpenWalletSettings,
  onOpenSavedOrders,
  onSwitchToAdmin,
  onBackToRoleSelect,
  onOpenSamples,
  onOpenOrderModal,
  onToast,
}: ClientPortalViewProps) {
  const resolvedStartTab: ClientPortalTab = initialOrderCode
    ? 'lookup'
    : initialTab || parseAppRoute(window.location).clientTab;

  const [codeInput, setCodeInput] = useState(() => {
    if (initialOrderCode) return normalizeOrderCode(initialOrderCode);
    try {
      return sessionStorage.getItem(ACTIVE_PASSCODE_SESSION_KEY) || '';
    } catch {
      return '';
    }
  });
  const [activeCode, setActiveCode] = useState(() => {
    if (initialOrderCode) return normalizeOrderCode(initialOrderCode);
    if (resolvedStartTab !== 'lookup') return '';
    try {
      return sessionStorage.getItem(ACTIVE_PASSCODE_SESSION_KEY) || '';
    } catch {
      return '';
    }
  });
  const [recentCodes, setRecentCodes] = useState<string[]>(loadRecentOrderCodes);
  const [portal, setPortal] = useState<TrackingPortalRecord | null>(null);
  const [serverPaymentStatus, setServerPaymentStatus] =
    useState<PayPersonalOrderStatusDto | null>(null);
  const [revisions, setRevisions] = useState<RevisionRequest[]>([]);
  const [loading, setLoading] = useState(false);
  const [lookupError, setLookupError] = useState('');
  const [previewAttachment, setPreviewAttachment] =
    useState<AttachmentItem | null>(null);
  const [activePolicyTab, setActivePolicyTab] = useState<PolicyTabKey | null>(
    null
  );

  const [homeTab, setHomeTabState] = useState<ClientPortalTab>(resolvedStartTab);

  useEffect(() => {
    if (initialTab) {
      setHomeTabState(initialTab);
      if (initialTab !== 'lookup' && !initialOrderCode) {
        setActiveCode('');
        setPortal(null);
      }
    }
  }, [initialTab, initialOrderCode]);

  useEffect(() => {
    if (!initialOrderCode) return;
    const norm = normalizeOrderCode(initialOrderCode);
    if (norm) {
      setCodeInput(norm);
      setActiveCode(norm);
      setHomeTabState('lookup');
      try {
        sessionStorage.setItem(ACTIVE_PASSCODE_SESSION_KEY, norm);
      } catch {
        // ignore storage errors
      }
    }
  }, [initialOrderCode]);

  useEffect(() => {
    const onPopState = () => {
      const parsed = parseAppRoute(window.location);
      if (parsed.mode === 'client') {
        setHomeTabState(parsed.clientTab);
        setActiveCode(parsed.orderCode);
        setCodeInput(parsed.orderCode);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Keep dedicated URL path and SEO title synchronized with active tab and ?code=
  useEffect(() => {
    const targetPath = buildClientTabPath(
      homeTab,
      homeTab === 'lookup' ? activeCode : ''
    );
    const currentFull = window.location.pathname + window.location.search;
    if (currentFull !== targetPath && window.location.pathname !== '/dat-bai') {
      window.history.replaceState({}, '', targetPath);
    }

    if (homeTab === 'checker') {
      syncDocumentSeoMeta({
        title: 'Kiểm tra Đạo văn & Dấu vết AI chuẩn Turnitin | AssignMart',
        description:
          'Công cụ quét tỷ lệ trùng lặp và văn phong AI chuẩn Turnitin miễn phí kiểm tra nhanh · không lưu bài viết lên kho trường.',
        canonicalUrl: getCanonicalClientUrl('checker'),
      });
    } else if (homeTab === 'formatter') {
      syncDocumentSeoMeta({
        title: 'Chuẩn hóa Cấu trúc & Định dạng File Word Tự động Miễn phí | AssignMart',
        description:
          'Công cụ format bài Word tiểu luận, khóa luận miễn phí: căn lề chuẩn từng trường, tách Section Break (i, ii -> 1, 2, 3), tạo Mục lục tự động, căn bảng/hình/công thức và sắp xếp tài liệu tham khảo APA/IEEE/Bộ GD&ĐT.',
        canonicalUrl: getCanonicalClientUrl('formatter'),
      });
    } else if (homeTab === 'order') {
      syncDocumentSeoMeta({
        title: 'Đặt bài & Nhận báo giá trong 15 phút | AssignMart',
        description:
          'Gửi đề bài Assignment, Essay, Luận văn & Rubric để được đội ngũ Thạc sĩ chuyên ngành hỗ trợ chuẩn High Distinction.',
        canonicalUrl: getCanonicalClientUrl('order'),
      });
    } else {
      syncDocumentSeoMeta({
        title: 'Tra cứu tiến độ đơn hàng bằng Passcode | AssignMart',
        description:
          'Theo dõi trực tuyến 6 mốc tiến độ bài làm, xem bản nháp, tải báo cáo Turnitin và thanh toán minh bạch.',
        canonicalUrl: getCanonicalClientUrl('lookup'),
      });
    }
  }, [homeTab, activeCode]);

  const setHomeTab = (nextTab: ClientPortalTab) => {
    const changed = nextTab !== homeTab;
    setHomeTabState(nextTab);
    const targetPath = buildClientTabPath(
      nextTab,
      nextTab === 'lookup' ? activeCode : ''
    );
    if (changed) {
      window.history.pushState({}, '', targetPath);
    } else {
      window.history.replaceState({}, '', targetPath);
    }
  };

  // Revision form state
  const [showRevisionForm, setShowRevisionForm] = useState(false);
  const [revisionMsg, setRevisionMsg] = useState('');
  const [submittingRev, setSubmittingRev] = useState(false);
  const [showCelebrationBurst, setShowCelebrationBurst] = useState(false);
  const [checkingPayment, setCheckingPayment] = useState(false);
  const [manualCheckFeedback, setManualCheckFeedback] = useState<{
    tone: 'info' | 'partial';
    text: string;
  } | null>(null);
  const [workspaceWalletBalance, setWorkspaceWalletBalance] = useState<number | null>(null);
  const prevPaymentSnapRef = useRef<{
    code: string;
    paid: boolean;
    paidAmount: number;
  } | null>(null);
  const manualPollAbortRef = useRef<number>(0);
  const wsListRef = useRef<HTMLDivElement | null>(null);
  const wsLinkRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [wsSlider, setWsSlider] = useState<{
    left: number;
    width: number;
    visible: boolean;
    animate: boolean;
  }>({ left: 0, width: 0, visible: false, animate: false });

  useEffect(() => {
    if (!currentUser) {
      setWorkspaceWalletBalance(null);
      return;
    }
    let cancelled = false;
    const refreshWallet = () => {
      fetchMyWallet()
        .then((res) => {
          if (!cancelled) setWorkspaceWalletBalance(res.balance);
        })
        .catch(() => undefined);
    };
    refreshWallet();
    const handleWalletEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<{ balance?: number }>).detail;
      if (typeof detail?.balance === 'number') {
        setWorkspaceWalletBalance(detail.balance);
      } else {
        refreshWallet();
      }
    };
    window.addEventListener('assignmart:wallet-updated', handleWalletEvent);
    return () => {
      cancelled = true;
      window.removeEventListener('assignmart:wallet-updated', handleWalletEvent);
    };
  }, [currentUser, homeTab]);

  useEffect(() => {
    if (!activeCode) {
      setPortal(null);
      setRevisions([]);
      setServerPaymentStatus(null);
      setShowCelebrationBurst(false);
      setManualCheckFeedback(null);
      setCheckingPayment(false);
      manualPollAbortRef.current += 1;
      prevPaymentSnapRef.current = null;
      return;
    }

    setLoading(true);
    setLookupError('');

    const LOCKED_ORDER_MSG = (code: string) =>
      `Mã đơn "${code}" đã hoàn thành và thanh toán đủ nên hệ thống đã khóa tra cứu.`;

    const unsubPortal = subscribeTrackingPortal(activeCode, (data) => {
      if (data && data.orderStatus === 'completed' && data.paymentStatus === 'fully_paid') {
        setPortal(null);
        setActiveCode('');
        setLoading(false);
        setLookupError(LOCKED_ORDER_MSG(data.orderCode));
        try {
          sessionStorage.removeItem(ACTIVE_PASSCODE_SESSION_KEY);
        } catch {
          // ignore storage errors
        }
        window.history.replaceState({}, '', buildClientTabPath('lookup'));
        return;
      }
      setPortal(data);
      setLoading(false);
      if (!data) {
        setLookupError(
          `Không tìm thấy đơn hàng với mã "${activeCode}". Vui lòng kiểm tra lại.`
        );
      }
    });

    const unsubRevs = subscribeOrderRevisions(activeCode, (list) => {
      setRevisions(list);
    });

    return () => {
      unsubPortal();
      unsubRevs();
    };
  }, [activeCode]);

  useEffect(() => {
    if (!userProfile?.savedOrderCodes?.length) return;
    setRecentCodes((prev) => {
      const merged = Array.from(
        new Set([...(userProfile.savedOrderCodes || []), ...prev])
      ).slice(0, 12);
      saveRecentOrderCodes(merged);
      return merged;
    });
  }, [userProfile?.savedOrderCodes]);

  const rememberOrderCode = (code: string) => {
    setRecentCodes((prev) => {
      const next = [code, ...prev.filter((c) => c !== code)].slice(0, 12);
      saveRecentOrderCodes(next);
      return next;
    });
    if (currentUser?.uid) {
      void saveClientOrderBookmark(currentUser.uid, userProfile?.savedOrderCodes, code).catch(() => {});
    }
  };

  const removeRecentOrderCode = (code: string) => {
    setRecentCodes((prev) => {
      const next = prev.filter((c) => c !== code);
      saveRecentOrderCodes(next);
      return next;
    });
    if (currentUser?.uid) {
      void removeClientOrderBookmark(currentUser.uid, userProfile?.savedOrderCodes, code).catch(() => {});
    }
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
      if (found.orderStatus === 'completed' && found.paymentStatus === 'fully_paid') {
        setPortal(null);
        setActiveCode('');
        setLoading(false);
        setLookupError(
          `Mã đơn "${normalized}" đã hoàn thành và thanh toán đủ nên hệ thống đã khóa tra cứu.`
        );
        try {
          sessionStorage.removeItem(ACTIVE_PASSCODE_SESSION_KEY);
        } catch {
          // ignore storage errors
        }
        window.history.replaceState({}, '', buildClientTabPath('lookup'));
        return;
      }
      setActiveCode(normalized);
      rememberOrderCode(normalized);
      try {
        sessionStorage.setItem(ACTIVE_PASSCODE_SESSION_KEY, normalized);
      } catch {
        // ignore storage errors
      }
      window.history.replaceState({}, '', buildClientTabPath('lookup', normalized));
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

  const handleLogoutOrderOnDevice = () => {
    const currentOrderCode = portal?.orderCode || activeCode;
    if (currentOrderCode) {
      removeRecentOrderCode(currentOrderCode);
      try {
        localStorage.removeItem(`${PAID_LOCK_STORAGE_PREFIX}${currentOrderCode}`);
      } catch {
        // ignore storage errors
      }
    }
    setCodeInput('');
    handleResetLookup();
    onToast('Đã đăng xuất và xóa mã đơn khỏi trình duyệt trên thiết bị này.');
  };

  const handleSubmitRevision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!portal || !revisionMsg.trim() || submittingRev) return;
    setSubmittingRev(true);
    try {
      await createRevisionRequest(portal.orderCode, revisionMsg.trim());
      setRevisionMsg('');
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
  const isAlreadyDelivered =
    portal?.stage === 'delivered_revision' || portal?.stage === 'awaiting_final_payment';
  const effectiveStage =
    isFullyPaid && portal?.stage === 'awaiting_final_payment'
      ? 'delivered_revision'
      : portal?.stage || 'quoted';
  const effectiveProgressPercent =
    isFullyPaid && isAlreadyDelivered
      ? 100
      : Math.min(100, Math.max(0, portal?.progressPercent ?? 0));
  const effectiveOrderStatus =
    isFullyPaid && isAlreadyDelivered
      ? 'completed'
      : portal?.orderStatus || 'active';
  const effectivePaidAmount = isFullyPaid
    ? Math.max(
        portal?.paidAmount || 0,
        portal?.totalAmount || 0,
        serverPaymentStatus?.totalReceived || 0
      )
    : Math.max(portal?.paidAmount || 0, serverPaymentStatus?.totalReceived || 0);
  const effectivePaymentStatus = isFullyPaid
    ? 'fully_paid'
    : computePaymentStatus(portal?.totalAmount || 0, effectivePaidAmount);
  const hasLockedDeliverables = Boolean(
    portal?.attachments?.some((a) => !a.isBackup && a.isPaymentLocked)
  );
  const isHandoverReady =
    hasLockedDeliverables ||
    portal?.stage === 'turnitin_check' ||
    portal?.stage === 'awaiting_final_payment' ||
    portal?.stage === 'delivered_revision';
  const currentStageMeta = portal ? getStageMeta(effectiveStage) : null;

  useEffect(() => {
    if (!portal?.orderCode) {
      setServerPaymentStatus(null);
      return;
    }
    let cancelled = false;
    const poll = async () => {
      const res = await fetchOrderPayPersonalStatus(portal.orderCode);
      if (cancelled || !res) return;
      if (res.lookupLocked) {
        const lockedCode = portal.orderCode;
        setServerPaymentStatus(null);
        setPortal(null);
        setActiveCode('');
        setLoading(false);
        setLookupError(
          `Mã đơn "${lockedCode}" đã hoàn thành và thanh toán đủ nên hệ thống đã khóa tra cứu.`
        );
        try {
          sessionStorage.removeItem(ACTIVE_PASSCODE_SESSION_KEY);
        } catch {
          // ignore storage errors
        }
        window.history.replaceState({}, '', buildClientTabPath('lookup'));
        return;
      }
      setServerPaymentStatus(res);
    };
    void poll();
    if (portal.paymentStatus === 'fully_paid' || serverPaymentStatus?.paidConfirmed) {
      return;
    }

    const timer = window.setInterval(() => {
      void poll();
    }, 5000);
    const onResume = () => {
      if (document.visibilityState === 'visible') {
        void poll();
      }
    };
    const onFocus = () => {
      void poll();
    };
    document.addEventListener('visibilitychange', onResume);
    window.addEventListener('focus', onFocus);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onResume);
      window.removeEventListener('focus', onFocus);
    };
  }, [portal?.orderCode, portal?.paymentStatus, serverPaymentStatus?.paidConfirmed]);

  const handleCheckPaymentNow = useCallback(async () => {
    if (!portal?.orderCode || checkingPayment) return;
    const runId = ++manualPollAbortRef.current;
    setCheckingPayment(true);
    setManualCheckFeedback(null);

    const maxAttempts = 6;
    let lastRes: PayPersonalOrderStatusDto | null = null;
    try {
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        if (manualPollAbortRef.current !== runId) return;
        const res = await fetchOrderPayPersonalStatus(portal.orderCode);
        if (manualPollAbortRef.current !== runId) return;
        if (res) {
          lastRes = res;
          setServerPaymentStatus(res);
          if (res.paidConfirmed) {
            setManualCheckFeedback(null);
            window.setTimeout(() => {
              document
                .getElementById('order-attachments-section')
                ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }, 350);
            return;
          }
        }
        if (attempt < maxAttempts - 1) {
          await new Promise((r) => window.setTimeout(r, 3000));
        }
      }

      const receivedNow = Math.max(
        portal.paidAmount || 0,
        lastRes?.totalReceived || 0
      );
      const remainingNow = Math.max(0, (portal.totalAmount || 0) - receivedNow);
      if (receivedNow > 0 && remainingNow > 0) {
        setManualCheckFeedback({
          tone: 'partial',
          text: `Hệ thống đã ghi nhận ${formatVnd(receivedNow)} cho đơn #${portal.orderCode}, nhưng vẫn còn thiếu ${formatVnd(remainingNow)} để đủ 100% và mở khóa toàn bộ tài liệu.`,
        });
      } else {
        setManualCheckFeedback({
          tone: 'info',
          text: 'Chưa nhận được tín hiệu báo có từ ngân hàng. Ngân hàng thường mất 15–60 giây để gửi xác nhận — trang này vẫn đang tự động canh mở khóa mỗi 5 giây.',
        });
      }
    } finally {
      if (manualPollAbortRef.current === runId) {
        setCheckingPayment(false);
      }
    }
  }, [portal, checkingPayment]);

  // Trigger celebration confetti & live notifications for both full unlock and partial/deposit payments
  useEffect(() => {
    if (!portal?.orderCode) return;
    const prev = prevPaymentSnapRef.current;
    const celebKey = `assignmart_celebrated_${portal.orderCode}`;
    const triggerCelebration = () => {
      setManualCheckFeedback(null);
      setCheckingPayment(false);
      onToast('Thanh toán thành công 100%! Toàn bộ bài làm đã được mở khóa.');
      setShowCelebrationBurst(true);
      try {
        sessionStorage.setItem(celebKey, '1');
      } catch {
        // ignore storage errors
      }
      return window.setTimeout(() => setShowCelebrationBurst(false), 2600);
    };

    if (prev && prev.code === portal.orderCode) {
      if (!prev.paid && isFullyPaid) {
        const timer = triggerCelebration();
        prevPaymentSnapRef.current = {
          code: portal.orderCode,
          paid: isFullyPaid,
          paidAmount: effectivePaidAmount,
        };
        return () => window.clearTimeout(timer);
      }
      if (!isFullyPaid && effectivePaidAmount > prev.paidAmount) {
        const delta = effectivePaidAmount - prev.paidAmount;
        const remaining = Math.max(0, (portal.totalAmount || 0) - effectivePaidAmount);
        onToast(
          remaining > 0
            ? `Đã ghi nhận chuyển khoản +${formatVnd(delta)}! Còn thiếu ${formatVnd(remaining)} để mở khóa toàn bộ tài liệu.`
            : `Đã ghi nhận chuyển khoản +${formatVnd(delta)} thành công!`
        );
      }
    } else if (isFullyPaid && serverPaymentStatus?.confirmedAt) {
      const confirmedMs = Date.parse(serverPaymentStatus.confirmedAt);
      let alreadyCelebrated = false;
      try {
        alreadyCelebrated = sessionStorage.getItem(celebKey) === '1';
      } catch {
        alreadyCelebrated = false;
      }
      if (
        !alreadyCelebrated &&
        Number.isFinite(confirmedMs) &&
        Date.now() - confirmedMs <= 15 * 60 * 1000
      ) {
        const timer = triggerCelebration();
        prevPaymentSnapRef.current = {
          code: portal.orderCode,
          paid: isFullyPaid,
          paidAmount: effectivePaidAmount,
        };
        return () => window.clearTimeout(timer);
      }
    }

    prevPaymentSnapRef.current = {
      code: portal.orderCode,
      paid: isFullyPaid,
      paidAmount: effectivePaidAmount,
    };
  }, [
    portal?.orderCode,
    portal?.totalAmount,
    isFullyPaid,
    effectivePaidAmount,
    serverPaymentStatus?.confirmedAt,
    onToast,
  ]);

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
      eyebrow: 'Công cụ kiểm tra AI & Đạo văn chuẩn Turnitin',
      titlePrefix: 'Kiểm tra Turnitin',
      titleHighlight: 'Đạo văn & Dấu vết AI',
      subtitle:
        'Dán văn bản kiểm tra nhanh miễn phí hoặc đăng nhập để quét toàn bài (.docx, .pdf) và xuất báo cáo PDF chuẩn Turnitin.',
      badges: [
        'Kiểm tra nhanh miễn phí',
        'Xuất báo cáo PDF chuẩn Turnitin',
        'Không lưu bài lên kho trường',
      ],
    },
    formatter: {
      eyebrow: 'Công cụ chuẩn hóa cấu trúc Word miễn phí 100%',
      titlePrefix: 'Chuẩn hóa File Word',
      titleHighlight: 'Tiểu luận & Khóa luận Tự động',
      subtitle:
        'Căn lề chuẩn trường, tách Section Break số trang La Mã/Ả Rập, tạo Mục lục & Danh mục tự động, xử lý bảng biểu/công thức và sắp xếp TLTK.',
      badges: [
        'Miễn phí 100% · Không lưu bài',
        'Section Break & Mục lục tự động',
        'Chuẩn Bộ GD&ĐT / APA 7 / IEEE',
      ],
    },
  };

  const currentHero = tabHeroMeta[homeTab];
  const isWorkspaceSession = Boolean(currentUser);
  const activeWorkspaceTab: ClientPortalTab = portal ? 'lookup' : homeTab;

  const syncWorkspaceSlider = useCallback(() => {
    if (!isWorkspaceSession) return;
    const container = wsListRef.current;
    const activeBtn = wsLinkRefs.current[activeWorkspaceTab];
    if (!container || !activeBtn) return;
    setWsSlider((prev) => ({
      left: activeBtn.offsetLeft,
      width: activeBtn.offsetWidth,
      visible: true,
      animate: prev.visible,
    }));
  }, [isWorkspaceSession, activeWorkspaceTab]);

  useLayoutEffect(() => {
    syncWorkspaceSlider();
    const ro =
      typeof ResizeObserver !== 'undefined' && wsListRef.current
        ? new ResizeObserver(() => syncWorkspaceSlider())
        : null;
    if (ro && wsListRef.current) ro.observe(wsListRef.current);
    return () => ro?.disconnect();
  }, [syncWorkspaceSlider]);

  const showHeroBanner =
    !isWorkspaceSession &&
    !portal &&
    !(activeCode && loading) &&
    homeTab !== 'checker' &&
    homeTab !== 'formatter';

  return (
    <div className="min-h-screen bg-[#F5F8FE] text-[#0A162E] flex flex-col">
      {isWorkspaceSession && currentUser ? (
        <header className="sticky top-0 z-40 border-b border-[#E3ECFA] bg-white/95 backdrop-blur-xl shadow-[0_8px_24px_-16px_rgba(11,37,89,0.14)]">
          <div className="max-w-[1320px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex lg:grid lg:grid-cols-[auto_1fr_auto] xl:grid-cols-[1fr_auto_1fr] items-center justify-between gap-3">
            <div className="flex items-center justify-self-start shrink-0">
              <button
                type="button"
                onClick={() => {
                  handleResetLookup();
                  setHomeTab('lookup');
                }}
                className="am-focus-ring btn-press inline-flex min-h-[44px] items-center rounded-lg text-left cursor-pointer"
              >
                <BrandLogo size="xs" theme="light" />
              </button>
            </div>

            <div className="hidden lg:flex justify-center min-w-0">
              <nav
                ref={wsListRef}
                aria-label="Thanh làm việc AssignMart"
                className="relative inline-flex items-center gap-0.5 rounded-full bg-[#F3F7FE] p-1 ring-1 ring-[#E3ECFA]"
              >
                <span
                  aria-hidden="true"
                  className="am-tab-slider pointer-events-none absolute bottom-1 top-1 left-0 rounded-full bg-white shadow-[0_2px_8px_rgba(11,37,89,0.09)] ring-1 ring-[#12489B]/14"
                  style={{
                    width: `${wsSlider.width}px`,
                    transform: `translate3d(${wsSlider.left}px, 0, 0)`,
                    opacity: wsSlider.visible ? 1 : 0,
                    transition: wsSlider.animate ? undefined : 'none',
                  }}
                />
                {(
                  [
                    { key: 'lookup', label: 'Đơn hàng của tôi' },
                    { key: 'order', label: 'Đặt đơn mới' },
                    { key: 'checker', label: 'Check AI & Turnitin' },
                    { key: 'formatter', label: 'Chuẩn hóa Word' },
                  ] as const
                ).map((item) => {
                  const isActive = activeWorkspaceTab === item.key;
                  return (
                    <button
                      key={item.key}
                      ref={(el) => {
                        wsLinkRefs.current[item.key] = el;
                      }}
                      type="button"
                      onClick={() => {
                        if (item.key !== 'lookup') handleResetLookup();
                        setHomeTab(item.key);
                      }}
                      className={`am-focus-ring relative z-10 inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-[13px] font-semibold transition-colors duration-150 cursor-pointer ${
                        isActive
                          ? 'text-[#0B2559]'
                          : 'text-[#475874] hover:text-[#0B2559]'
                      }`}
                    >
                      {item.key === 'checker' && (
                        <FileCheck2
                          className={`h-3.5 w-3.5 shrink-0 ${
                            isActive ? 'text-[#12489B]' : 'text-[#475874]'
                          }`}
                        />
                      )}
                      {item.key === 'formatter' && (
                        <Sparkles
                          className={`h-3.5 w-3.5 shrink-0 ${
                            isActive ? 'text-emerald-600' : 'text-emerald-600/80'
                          }`}
                        />
                      )}
                      <span>{item.label}</span>
                      {item.key === 'formatter' && (
                        <span className="rounded-full bg-emerald-50 px-1.5 py-0.5 text-[9.5px] font-bold uppercase leading-none text-emerald-700 ring-1 ring-emerald-200/80">
                          Free
                        </span>
                      )}
                    </button>
                  );
                })}
              </nav>
            </div>

            <div className="flex items-center justify-end gap-2 shrink-0">
              <AccountDropdownPill
                user={currentUser}
                profile={userProfile}
                walletBalance={workspaceWalletBalance}
                showWalletInTrigger={true}
                canAccessAdminWorkspace={canAccessAdminWorkspace}
                onOpenProfile={() => onOpenAccountSettings?.()}
                onOpenWallet={() => onOpenWalletSettings?.()}
                onOpenSavedOrders={() => (onOpenSavedOrders ?? onOpenAccountSettings)?.()}
                onSwitchToAdmin={onSwitchToAdmin}
                onToast={onToast}
              />
            </div>
          </div>

          {/* Compact tablet & mobile workspace tab strip */}
          <div className="lg:hidden border-t border-[#EDF3FC] bg-[#FAFBFD]/95">
            <nav
              aria-label="Chuyển mục làm việc"
              className="max-w-[1320px] mx-auto px-4 sm:px-6 py-2 flex items-center gap-1.5 overflow-x-auto"
            >
              {(
                [
                  { key: 'lookup', label: 'Đơn hàng của tôi' },
                  { key: 'order', label: 'Đặt đơn mới' },
                  { key: 'checker', label: 'Check AI & Turnitin' },
                  { key: 'formatter', label: 'Format Word Free' },
                ] as const
              ).map((item) => {
                const isActive = activeWorkspaceTab === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      if (item.key !== 'lookup') handleResetLookup();
                      setHomeTab(item.key);
                    }}
                    className={`am-focus-ring shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[#0B2559] text-white shadow-xs'
                        : 'border border-[#DCE6F7] bg-white text-[#33425E] hover:bg-[#F3F7FE]'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </nav>
          </div>
        </header>
      ) : (
        <PublicTopNav
          activeNav={portal ? 'lookup' : homeTab}
          currentUser={currentUser}
          userProfile={userProfile}
          canAccessAdminWorkspace={canAccessAdminWorkspace}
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
          onOpenFormatter={() => {
            handleResetLookup();
            setHomeTab('formatter');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          onOpenSamples={() => {
            if (onOpenSamples) {
              onOpenSamples();
            } else if (onBackToRoleSelect) {
              onBackToRoleSelect();
            }
          }}
          onOpenAuth={onOpenAuth ? () => onOpenAuth() : undefined}
          onOpenAccountSettings={onOpenAccountSettings}
          onOpenWalletSettings={onOpenWalletSettings}
          onOpenSavedOrders={onOpenSavedOrders}
          onSelectAdmin={onSwitchToAdmin}
          onToast={onToast}
        />
      )}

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
          !portal &&
          (homeTab === 'order' ||
            homeTab === 'checker' ||
            homeTab === 'formatter' ||
            homeTab === 'lookup')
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
                    onGoToLookup={() => setHomeTab('lookup')}
                    onToast={onToast}
                  />
                </div>
              );
            }

            if (homeTab === 'checker') {
              return (
                <ClientIntegrityCheckerView
                  currentUser={currentUser}
                  userProfile={userProfile}
                  onOpenAuth={onOpenAuth}
                  onOpenWallet={onOpenWalletSettings}
                  onToast={onToast}
                />
              );
            }

            if (homeTab === 'formatter') {
              return (
                <div className="surface-enter">
                  <ClientWordFormatterView
                    onOpenChecker={() => {
                      setHomeTab('checker');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    onToast={onToast}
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
                            Nhập chính xác mã định danh đơn hàng do AssignMart cấp qua Zalo hoặc phiếu xác nhận.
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

                {/* Row 2 (Operational Metrics) + Row 3 (3 Cohesive Service Cards) — guests only */}
                {!isWorkspaceSession && (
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
                )}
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
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleLogoutOrderOnDevice}
                  className="btn-press inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-zinc-200 bg-white hover:border-rose-200 hover:bg-rose-50/70 text-[11.5px] font-semibold text-zinc-600 hover:text-rose-700 transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Đăng xuất mã đơn trên máy này</span>
                </button>
                <span className="text-xs text-zinc-500 font-mono tabular-nums">
                  Cập nhật: {new Date(portal.updatedAt).toLocaleString('vi-VN')}
                </span>
              </div>
            </div>

            {/* Payment Success Celebration & Non-Blocking Device Security Notice */}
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
                        Cảm ơn bạn đã hoàn tất thanh toán. Toàn bộ bài làm &amp; tài liệu bên dưới đã sẵn sàng để tải xuống bất cứ lúc nào.
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row md:flex-col items-stretch sm:items-center md:items-end gap-2 shrink-0">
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
                    <button
                      type="button"
                      onClick={handleLogoutOrderOnDevice}
                      className="btn-press inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-white hover:bg-emerald-50/70 text-slate-700 border border-emerald-200 rounded-xl whitespace-nowrap"
                    >
                      <LogOut className="w-3.5 h-3.5 text-slate-500" />
                      <span>Đăng xuất mã đơn trên máy này</span>
                    </button>
                  </div>
                </div>

                <div className="rounded-xl bg-white/80 border border-emerald-200/80 px-3.5 py-2.5 flex items-start gap-2 text-[11.5px] text-emerald-900/90 leading-relaxed">
                  <ShieldCheck className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />
                  <span>
                    <strong>Gợi ý bảo mật:</strong> Bạn vẫn có thể mở lại mã đơn này bất kỳ lúc nào. Nếu đang sử dụng máy tính công cộng hoặc thiết bị dùng chung, hãy nhấn{' '}
                    <strong>&ldquo;Đăng xuất mã đơn trên máy này&rdquo;</strong> sau khi tải xong tài liệu để xóa mã đơn khỏi trình duyệt. Nếu cần hỗ trợ thêm, nhắn Zalo{' '}
                    <a
                      href="https://zalo.me/0916045202"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-semibold text-[#12489B] hover:underline"
                    >
                      0916.045.202
                    </a>
                    .
                  </span>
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
                    <span>
                      {portal.citationStyle === 'Other'
                        ? 'Trích dẫn theo đề bài'
                        : `Trích dẫn ${portal.citationStyle}`}
                    </span>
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
                    style={{ transform: `scaleX(${Math.min(100, Math.max(0, effectiveProgressPercent)) / 100})` }}
                  />
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 pt-1">
                  {ORDER_STAGES.map((st) => {
                    const currentStep = currentStageMeta?.step || 1;
                    const done = st.step <= currentStep;
                    const isCurrent = st.step === currentStep;
                    let stepCardClass = 'bg-white border-zinc-200/80 text-slate-500';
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

                  {visibleAttachments.length === 0 ? (
                    <p className="text-xs text-zinc-500 py-5 text-center">
                      Chưa có tài liệu nào được đính kèm.
                    </p>
                  ) : (
                    <div className="divide-y divide-zinc-100 border border-zinc-200 rounded-xl overflow-hidden">
                      {visibleAttachments.map((att) => {
                        const locked = att.isPaymentLocked && !isFullyPaid;
                        const isDeliverable =
                          att.category === 'draft' || att.category === 'final';
                        const unlockedExternalUrl =
                          isFullyPaid && att.sourceType === 'url'
                            ? serverPaymentStatus?.unlockedLinks?.[att.id] || ''
                            : '';
                        const effectiveFileIdOrUrl =
                          att.fileIdOrUrl || unlockedExternalUrl;
                        const resolvedAtt =
                          effectiveFileIdOrUrl !== att.fileIdOrUrl
                            ? { ...att, fileIdOrUrl: effectiveFileIdOrUrl }
                            : att;
                        const safeUrl = getSafeExternalUrl(effectiveFileIdOrUrl);
                        const downloadHref =
                          att.sourceType === 'upload' && safeUrl
                            ? `${safeUrl}${
                                safeUrl.includes('?') ? '&' : '?'
                              }download=1&orderCode=${encodeURIComponent(
                                portal.orderCode
                              )}`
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
                                {isDeliverable && (
                                  <span className="text-[10.5px] font-semibold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                                    Bản mới nhất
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
                                {att.category === 'turnitin' && (() => {
                                  const scorePage = Math.max(1, att.turnitinScorePage || 1);
                                  const startPage = Math.max(1, scorePage - 1);
                                  const endPage = scorePage + 1;
                                  return ` · Xem trang ${startPage} đến trang ${endPage}`;
                                })()}
                                {locked &&
                                  ((att.previewMaxPages || 2) >= 999
                                    ? ' · Khóa tải (xem rõ toàn bộ)'
                                    : att.mimeType.startsWith('image/') ||
                                      /\.(png|jpe?g|webp|gif)$/i.test(att.name)
                                    ? ' · Khóa tải (xem trước Poster có dấu mờ)'
                                    : /\.(xlsx?|csv)$/i.test(att.name) ||
                                      att.mimeType.includes('spreadsheetml') ||
                                      att.mimeType.includes('ms-excel')
                                    ? ' · Khóa tải (tệp bảng tính Excel)'
                                    : att.category === 'turnitin'
                                    ? ' · Khóa tải'
                                    : ` · Khóa tải (xem trước ${att.previewMaxPages || 2} trang)`)}
                              </p>

                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => setPreviewAttachment(resolvedAtt)}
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
                        Gửi phản hồi từ giảng viên trực tiếp tại đây để tránh trôi tin nhắn.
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
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setShowRevisionForm(false)}
                          className="btn-press px-3 py-1.5 text-xs font-medium text-zinc-600 hover:text-slate-900"
                        >
                          Hủy
                        </button>
                        <button
                          type="submit"
                          disabled={revisionMsg.trim().length < 3 || submittingRev}
                          className="btn-press inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-[#12489B] text-white rounded-lg hover:bg-[#0B2559] disabled:opacity-45"
                        >
                          <Send className="w-3.5 h-3.5" />
                          Gửi yêu cầu
                        </button>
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
                        return (
                          <div
                            key={rev.id}
                            className="border border-zinc-200 rounded-xl p-3.5 space-y-2 text-sm"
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
                            <p className="text-slate-800 whitespace-pre-wrap">{rev.message}</p>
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
                  isHandoverReady={isHandoverReady}
                  checkingPayment={checkingPayment}
                  manualCheckFeedback={manualCheckFeedback}
                  onCheckPaymentNow={handleCheckPaymentNow}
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
        <div className="max-w-7xl mx-auto space-y-5 sm:pr-16">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-5">
            <div className="space-y-1.5">
              <BrandLogo />
              <p className="text-xs text-zinc-500 max-w-md">
                AssignMart · Nền tảng hỗ trợ học thuật, kiểm định đạo văn &amp; theo dõi tiến độ minh bạch dành cho sinh viên.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-5 text-xs font-semibold text-slate-600">
              {onBackToRoleSelect && (!currentUser || canAccessAdminWorkspace) && (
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
                onClick={() => {
                  handleResetLookup();
                  setHomeTab('formatter');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="hover:text-[#12489B]"
              >
                Chuẩn hóa Word Miễn phí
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

          <div className="pt-4 border-t border-zinc-100 space-y-2.5 text-[11.5px] text-zinc-500">
            <p className="text-[11px] text-zinc-500 leading-relaxed">
              Tài liệu tư vấn &amp; bản thảo trên hệ thống chỉ phục vụ mục đích tham khảo, hướng dẫn nghiên cứu học tập cá nhân theo quy định pháp luật Việt Nam.
            </p>
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <span>© {new Date().getFullYear()} AssignMart Academic Consulting · Zalo: 0916.045.202</span>
              <div className="flex flex-wrap items-center gap-4 font-semibold text-slate-600">
                <button
                  type="button"
                  onClick={() => setActivePolicyTab('terms')}
                  className="hover:text-[#12489B] underline-offset-2 hover:underline cursor-pointer"
                >
                  Điều khoản Dịch vụ
                </button>
                <button
                  type="button"
                  onClick={() => setActivePolicyTab('commitment')}
                  className="hover:text-[#12489B] underline-offset-2 hover:underline cursor-pointer"
                >
                  Cam kết &amp; Bảo hành
                </button>
                <button
                  type="button"
                  onClick={() => setActivePolicyTab('refund')}
                  className="hover:text-[#12489B] underline-offset-2 hover:underline cursor-pointer"
                >
                  Chính sách Hoàn trả
                </button>
                <button
                  type="button"
                  onClick={() => setActivePolicyTab('privacy')}
                  className="hover:text-[#12489B] underline-offset-2 hover:underline cursor-pointer"
                >
                  Bảo mật Dữ liệu
                </button>
              </div>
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
        orderCode={portal?.orderCode}
        isFullyPaid={isFullyPaid}
        isAdmin={false}
        onClose={() => setPreviewAttachment(null)}
      />
    </div>
  );
}
