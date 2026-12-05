import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User, signOut } from 'firebase/auth';
import {
  AlertCircle,
  BarChart3,
  Calendar,
  Check,
  ClipboardCheck,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  LayoutList,
  LogOut,
  Menu,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  ShieldCheck,
  TrendingUp,
  Users,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from 'lucide-react';
import { auth, clearAllSensitiveBrowserStorage } from '../../lib/firebase';
import {
  AdminTabKey,
  buildAdminTabPath,
  parseAppRoute,
} from '../../lib/routes';
import {
  deleteServerFile,
  moveServerFileToBackup,
} from '../../services/apiClient';
import {
  DEFAULT_BANK_SETTINGS,
  DEFAULT_NOTIFICATION_SETTINGS,
  deleteOrderInquiry,
  saveOrder,
  sendTelegramAdminAlert,
  subscribeAllRevisionsAdmin,
  subscribeAllUsersAdmin,
  subscribeBankSettings,
  subscribeClients,
  subscribeNotificationSettings,
  subscribeOrderInquiriesAdmin,
  subscribeOrders,
  subscribeTeamInvitesAdmin,
  syncTelegramPreferencesToServer,
  updateOrderInquiryStatus,
  uploadFileToServer,
} from '../../services/firestoreService';
import { fetchPayPersonalLedger } from '../../services/apiClient';
import {
  ZaloTemplateType,
  buildClientZaloMessage,
  computePaymentStatus,
  copyTextToClipboard,
  evaluateDeadline,
  formatDateTime,
  formatVnd,
  getStageMeta,
} from '../../lib/utils';
import {
  AttachmentCategory,
  AttachmentItem,
  BankSettings,
  ClientRecord,
  FIELD_LIMITS,
  NotificationSettings,
  OrderInquiry,
  OrderRecord,
  OrderStage,
  OrderStatus,
  RevisionRequest,
  TeamInvite,
  UserProfile,
} from '../../types/domain';
import { DeadlineBadge } from '../shared/DeadlineBadge';
import { BrandLogo } from '../shared/BrandLogo';
import { AdminAuthGate } from './AdminAuthGate';
import { BankSettingsView } from './BankSettingsView';
import { CalendarView } from './CalendarView';
import type { DataLabAiWriterPayload } from './DataLabView';
import { OrderInquiriesInbox } from './OrderInquiriesInbox';
import { OrderWorkspaceModal } from './OrderWorkspaceModal';
import { TeamManagementView } from './TeamManagementView';
import type { PendingAutoHumanizeJob } from './WordHumanizerView';

const AiWriterStudioView = lazy(() =>
  import('./AiWriterStudioView').then((m) => ({
    default: m.AiWriterStudioView,
  }))
);
const PaperGraderReviserView = lazy(() =>
  import('./PaperGraderReviserView').then((m) => ({
    default: m.PaperGraderReviserView,
  }))
);
const DataLabView = lazy(() =>
  import('./DataLabView').then((m) => ({
    default: m.DataLabView,
  }))
);
const WordHumanizerView = lazy(() =>
  import('./WordHumanizerView').then((m) => ({
    default: m.WordHumanizerView,
  }))
);
const ClientsCrmView = lazy(() =>
  import('./ClientsCrmView').then((m) => ({
    default: m.ClientsCrmView,
  }))
);
const RevenueDashboardView = lazy(() =>
  import('./RevenueDashboardView').then((m) => ({
    default: m.RevenueDashboardView,
  }))
);

type AdminTab = AdminTabKey;
type OrderFilter = 'all' | 'active' | 'urgent' | 'unpaid_balance' | 'completed';

const ADMIN_TAB_STORAGE_KEY = 'assigntrack_admin_tab_v1';
const ADMIN_SOUND_ALERT_STORAGE_KEY = 'assigntrack_admin_sound_alert_v1';

function playOpsAlertChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = [
      { freq: 659.25, start: 0, duration: 0.16 },
      { freq: 987.77, start: 0.13, duration: 0.24 },
    ];
    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, now + note.start);
      gain.gain.setValueAtTime(0.0001, now + note.start);
      gain.gain.exponentialRampToValueAtTime(0.075, now + note.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(
        0.0001,
        now + note.start + note.duration
      );
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + note.start);
      osc.stop(now + note.start + note.duration + 0.02);
    }
    window.setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 550);
  } catch {
    // Ignore autoplay restrictions
  }
}

function getEffectiveOrderDeadline(ord: OrderRecord, isStaffMode: boolean): number {
  if (
    isStaffMode &&
    typeof ord.internalDeadlineAt === 'number' &&
    ord.internalDeadlineAt > 0
  ) {
    return ord.internalDeadlineAt;
  }
  return ord.deadlineAt;
}
const VALID_ADMIN_TABS: AdminTab[] = [
  'orders',
  'calendar',
  'ai_writer',
  'grader',
  'data_lab',
  'humanizer',
  'clients',
  'revenue',
  'team',
  'settings',
];

function resolveInitialAdminTab(): AdminTab {
  const parsed = parseAppRoute(window.location);
  if (parsed.adminTab && VALID_ADMIN_TABS.includes(parsed.adminTab)) {
    return parsed.adminTab;
  }
  const urlTab = new URLSearchParams(window.location.search).get('tab') as AdminTab | null;
  if (urlTab && VALID_ADMIN_TABS.includes(urlTab)) {
    return urlTab;
  }
  try {
    const saved = localStorage.getItem(ADMIN_TAB_STORAGE_KEY) as AdminTab | null;
    if (saved && VALID_ADMIN_TABS.includes(saved)) {
      return saved;
    }
  } catch {
    // ignore
  }
  return 'orders';
}

const ZALO_TPL_LABELS: Record<ZaloTemplateType, string> = {
  quote_deposit: 'Mời cọc',
  final_payment: 'Nhắc tất toán',
  handover: 'Bàn giao Final',
};

interface AdminPortalViewProps {
  user: User | null;
  emailVerified: boolean;
  userProfile: UserProfile | null;
  profileLoading: boolean;
  authReady: boolean;
  nowMs: number;
  onSwitchToClientPortal: (orderCode?: string) => void;
  onBackToRoleSelect?: () => void;
  onRefreshProfile: () => Promise<void>;
  onToast: (msg: string) => void;
}

export function AdminPortalView({
  user,
  emailVerified,
  userProfile,
  profileLoading,
  authReady,
  nowMs,
  onSwitchToClientPortal,
  onBackToRoleSelect,
  onRefreshProfile,
  onToast,
}: AdminPortalViewProps) {
  const [activeTab, setActiveTabState] = useState<AdminTab>(resolveInitialAdminTab);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('assigntrack_admin_sidebar_collapsed_v1') === '1';
    } catch {
      return false;
    }
  });
  const [soundAlertEnabled, setSoundAlertEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem(ADMIN_SOUND_ALERT_STORAGE_KEY) !== '0';
    } catch {
      return true;
    }
  });
  const soundAlertEnabledRef = useRef(soundAlertEnabled);
  const knownInquiryIdsRef = useRef<Set<string> | null>(null);
  const knownRevisionIdsRef = useRef<Set<string> | null>(null);
  const lastChimeAtRef = useRef(0);

  useEffect(() => {
    soundAlertEnabledRef.current = soundAlertEnabled;
  }, [soundAlertEnabled]);

  const triggerOpsChimeIfEnabled = useCallback(() => {
    if (!soundAlertEnabledRef.current) return;
    const now = Date.now();
    if (now - lastChimeAtRef.current < 1500) return;
    lastChimeAtRef.current = now;
    playOpsAlertChime();
  }, []);

  const toggleSoundAlert = () => {
    setSoundAlertEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(ADMIN_SOUND_ALERT_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      if (next) {
        playOpsAlertChime();
      }
      onToast(
        next
          ? 'Đã bật âm báo khi có phiếu đặt bài hoặc yêu cầu sửa mới.'
          : 'Đã tắt âm báo trên thanh công cụ.'
      );
      return next;
    });
  };

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(
          'assigntrack_admin_sidebar_collapsed_v1',
          next ? '1' : '0'
        );
      } catch {
        // ignore
      }
      return next;
    });
  };

  useEffect(() => {
    const targetPath = buildAdminTabPath(activeTab);
    if (window.location.pathname !== targetPath || window.location.search) {
      window.history.replaceState({}, '', targetPath);
    }
  }, [activeTab]);

  useEffect(() => {
    const onPopState = () => {
      const parsed = parseAppRoute(window.location);
      if (parsed.mode === 'admin') {
        setActiveTabState(parsed.adminTab || 'orders');
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const setActiveTab = (nextTab: AdminTab) => {
    const changed = nextTab !== activeTab;
    setActiveTabState(nextTab);
    try {
      localStorage.setItem(ADMIN_TAB_STORAGE_KEY, nextTab);
    } catch {
      // ignore
    }
    const nextPath = buildAdminTabPath(nextTab);
    if (changed) {
      window.history.pushState({}, '', nextPath);
    } else {
      window.history.replaceState({}, '', nextPath);
    }
  };

  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [bankSettings, setBankSettings] = useState<BankSettings>(DEFAULT_BANK_SETTINGS);
  const [notificationSettings, setNotificationSettings] = useState<NotificationSettings>(
    DEFAULT_NOTIFICATION_SETTINGS
  );
  const [revisions, setRevisions] = useState<RevisionRequest[]>([]);
  const [inquiries, setInquiries] = useState<OrderInquiry[]>([]);
  const [teamUsers, setTeamUsers] = useState<UserProfile[]>([]);
  const [teamInvites, setTeamInvites] = useState<TeamInvite[]>([]);
  const [dataLoading, setDataLoading] = useState(true);

  // Orders filter & search
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<OrderFilter>('all');

  // Row copy feedback
  const [copiedOrderCode, setCopiedOrderCode] = useState('');
  const copyTimerRef = useRef<number | null>(null);

  // Workspace modal
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [editingOrder, setEditingOrder] = useState<OrderRecord | null>(null);
  const [prefillInquiry, setPrefillInquiry] = useState<OrderInquiry | null>(null);
  const [humanizerOrderCode, setHumanizerOrderCode] = useState('');
  const [pendingAutoHumanizeJob, setPendingAutoHumanizeJob] =
    useState<PendingAutoHumanizeJob | null>(null);
  const [writerOrderCode, setWriterOrderCode] = useState('');
  const [pendingDataLabPayload, setPendingDataLabPayload] =
    useState<DataLabAiWriterPayload | null>(null);
  const syncedNotifKeyRef = useRef('');

  const isBootstrappedOwner = Boolean(
    user && emailVerified && userProfile?.role === 'owner'
  );

  let effectiveRole = userProfile?.role || null;
  if (isBootstrappedOwner) {
    effectiveRole = 'owner';
  }

  const isSuspended = userProfile?.status === 'suspended' && !isBootstrappedOwner;
  const isAdmin =
    !isSuspended && (effectiveRole === 'owner' || effectiveRole === 'admin');
  const isStaff = !isSuspended && effectiveRole === 'staff';
  const isTeamMember = isAdmin || isStaff;

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen]);

  // Reset tab if staff lands on an admin-only tab
  useEffect(() => {
    if (
      isStaff &&
      activeTab !== 'orders' &&
      activeTab !== 'calendar' &&
      activeTab !== 'ai_writer' &&
      activeTab !== 'grader' &&
      activeTab !== 'data_lab' &&
      activeTab !== 'humanizer'
    ) {
      setActiveTab('orders');
    }
  }, [isStaff, activeTab]);

  // Real-time role-scoped Firestore subscriptions (strictly gated on emailVerified)
  useEffect(() => {
    if (!authReady || profileLoading || !user || !emailVerified || !isTeamMember) {
      setDataLoading(false);
      return;
    }

    setDataLoading(true);
    const unsubOrders = subscribeOrders({ uid: user.uid, isAdmin }, (list) => {
      setOrders(list);
      setDataLoading(false);
    });

    if (!isAdmin) {
      setClients([]);
      setRevisions([]);
      setInquiries([]);
      setTeamUsers([]);
      setTeamInvites([]);
      return () => {
        unsubOrders();
      };
    }

    const unsubClients = subscribeClients((list) => setClients(list));
    const unsubBank = subscribeBankSettings((cfg) => setBankSettings(cfg));
    const unsubNotif = subscribeNotificationSettings((cfg) => {
      setNotificationSettings(cfg);
      const syncKey = `${cfg.telegramNotifyRevision}:${cfg.telegramNotifyMessage}:${cfg.telegramNotifyDeadline}`;
      if (syncedNotifKeyRef.current !== syncKey) {
        syncedNotifKeyRef.current = syncKey;
        void syncTelegramPreferencesToServer({
          telegramNotifyRevision: cfg.telegramNotifyRevision,
          telegramNotifyMessage: cfg.telegramNotifyMessage,
          telegramNotifyDeadline: cfg.telegramNotifyDeadline,
        }).catch(() => undefined);
      }
    });
    const unsubRevs = subscribeAllRevisionsAdmin((list) => {
      if (knownRevisionIdsRef.current === null) {
        knownRevisionIdsRef.current = new Set(list.map((r) => r.id));
      } else {
        const hasNewOpenRev = list.some(
          (r) => r.status === 'open' && !knownRevisionIdsRef.current?.has(r.id)
        );
        knownRevisionIdsRef.current = new Set(list.map((r) => r.id));
        if (hasNewOpenRev) {
          triggerOpsChimeIfEnabled();
        }
      }
      setRevisions(list);
    });
    const unsubInquiries = subscribeOrderInquiriesAdmin((list) => {
      if (knownInquiryIdsRef.current === null) {
        knownInquiryIdsRef.current = new Set(list.map((i) => i.id));
      } else {
        const hasNewInquiry = list.some(
          (i) => i.status === 'new' && !knownInquiryIdsRef.current?.has(i.id)
        );
        knownInquiryIdsRef.current = new Set(list.map((i) => i.id));
        if (hasNewInquiry) {
          triggerOpsChimeIfEnabled();
        }
      }
      setInquiries(list);
    });
    const unsubUsers = subscribeAllUsersAdmin((list) => setTeamUsers(list));
    const unsubInvites = subscribeTeamInvitesAdmin((list) => setTeamInvites(list));

    return () => {
      knownRevisionIdsRef.current = null;
      knownInquiryIdsRef.current = null;
      unsubOrders();
      unsubClients();
      unsubBank();
      unsubNotif();
      unsubRevs();
      unsubInquiries();
      unsubUsers();
      unsubInvites();
    };
  }, [authReady, profileLoading, user, emailVerified, isTeamMember, isAdmin, triggerOpsChimeIfEnabled]);

  // Auto-reconcile Pay Personal deposits & full payments into Firestore orders without premature completion
  useEffect(() => {
    if (
      !authReady ||
      profileLoading ||
      !user ||
      !emailVerified ||
      !isAdmin ||
      orders.length === 0
    ) {
      return;
    }
    let cancelled = false;
    const syncLedger = async () => {
      const ledger = await fetchPayPersonalLedger();
      if (cancelled) return;
      for (const ord of orders) {
        if (ord.orderStatus === 'cancelled') continue;
        const entry = ledger[ord.orderCode];
        if (!entry) continue;

        const ledgerReceived = Math.max(0, Math.round(entry.totalReceived || 0));
        const currentPaid = Math.max(0, Math.round(ord.paidAmount || 0));
        if (!entry.paidConfirmed && ledgerReceived <= currentPaid) {
          continue;
        }

        const nextPaid = entry.paidConfirmed
          ? Math.max(currentPaid, ledgerReceived, Math.max(0, ord.totalAmount || 0))
          : ledgerReceived;
        const nextPaymentStatus = entry.paidConfirmed
          ? ('fully_paid' as const)
          : computePaymentStatus(ord.totalAmount || 0, nextPaid);
        const isNowFullyPaid = nextPaymentStatus === 'fully_paid';

        const depositThreshold =
          ord.depositAmount > 0 ? ord.depositAmount : 1;
        const depositMet = nextPaid > 0 && nextPaid >= depositThreshold;
        const hasApprovedFinal = (ord.attachments || []).some(
          (att) =>
            att.category === 'final' &&
            !att.isBackup &&
            att.qaStatus !== 'pending_qa' &&
            att.qaStatus !== 'rejected'
        );
        const canAutoComplete =
          ord.stage === 'awaiting_final_payment' || hasApprovedFinal;

        let nextStage: OrderStage = ord.stage;
        let nextOrderStatus: OrderStatus = ord.orderStatus;
        let nextProgress = ord.progressPercent;

        if (ord.stage === 'quoted' && depositMet) {
          nextStage = 'research';
          nextProgress = Math.max(nextProgress, 25);
        }
        if (isNowFullyPaid && canAutoComplete) {
          nextStage = 'delivered_revision';
          nextOrderStatus = 'completed';
          nextProgress = 100;
        }

        const hasLockedAttachments = (ord.attachments || []).some(
          (att) => att.isPaymentLocked
        );
        const needsPaidChange = nextPaid > currentPaid;
        const needsPaymentStatusChange = nextPaymentStatus !== ord.paymentStatus;
        const needsStageOrStatusChange =
          nextStage !== ord.stage ||
          nextOrderStatus !== ord.orderStatus ||
          nextProgress !== ord.progressPercent;
        const needsUnlockChange = isNowFullyPaid && hasLockedAttachments;

        if (
          !needsPaidChange &&
          !needsPaymentStatusChange &&
          !needsStageOrStatusChange &&
          !needsUnlockChange
        ) {
          continue;
        }

        try {
          await saveOrder(
            {
              ...ord,
              paidAmount: nextPaid,
              paymentStatus: nextPaymentStatus,
              stage: nextStage,
              orderStatus: nextOrderStatus,
              progressPercent: nextProgress,
              attachments: isNowFullyPaid
                ? (ord.attachments || []).map((att) => ({
                    ...att,
                    isPaymentLocked: false,
                  }))
                : ord.attachments,
            },
            bankSettings,
            ord.id,
            ord.createdAt,
            'admin'
          );
          onToast(
            isNowFullyPaid
              ? `Pay Personal đã xác nhận thanh toán đủ & mở khóa tệp đơn #${ord.orderCode}!`
              : `Pay Personal đã tự động ghi nhận tiền cọc (${formatVnd(nextPaid)}) cho đơn #${ord.orderCode}!`
          );
        } catch {
          // Non-fatal: retry next interval
        }
      }
    };
    void syncLedger();
    const timer = window.setInterval(() => {
      void syncLedger();
    }, 30000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [authReady, profileLoading, user, emailVerified, isAdmin, orders, bankSettings]);

  // Automatic Admin session-deduplicated Telegram deadline alerts (<24h, <6h, overdue)
  useEffect(() => {
    if (
      !isAdmin ||
      !emailVerified ||
      dataLoading ||
      orders.length === 0 ||
      !notificationSettings.telegramNotifyDeadline
    ) {
      return;
    }

    const storageKey = 'assigntrack_tg_deadline_sent_v1';
    const now = Date.now();
    let sentMap: Record<string, number> = {};
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) sentMap = JSON.parse(raw) as Record<string, number>;
    } catch {
      sentMap = {};
    }

    // Prune entries older than 72 hours
    for (const [k, ts] of Object.entries(sentMap)) {
      if (typeof ts !== 'number' || now - ts > 72 * 60 * 60 * 1000) {
        delete sentMap[k];
      }
    }

    const alertsToSend: { key: string; line: string }[] = [];
    for (const o of orders) {
      if (o.orderStatus !== 'active') continue;
      const diffMs = o.deadlineAt - now;
      let tier: 'overdue' | 'under_6h' | 'under_24h' | null = null;
      let tierLabel = '';
      if (diffMs <= 0) {
        tier = 'overdue';
        tierLabel = 'QUÁ HẠN';
      } else if (diffMs <= 6 * 60 * 60 * 1000) {
        tier = 'under_6h';
        tierLabel = 'Còn dưới 6 giờ';
      } else if (diffMs <= 24 * 60 * 60 * 1000) {
        tier = 'under_24h';
        tierLabel = 'Sắp hạn (<24h)';
      }

      if (!tier) continue;
      const dedupeKey = `${o.orderCode}:${tier}`;
      if (sentMap[dedupeKey]) continue;

      const badge = evaluateDeadline(o.deadlineAt, now, o.orderStatus);
      alertsToSend.push({
        key: dedupeKey,
        line: `• #${o.orderCode} (${o.subject}) - ${tierLabel} (${badge.countdownText}) · Hạn: ${formatDateTime(
          o.deadlineAt
        )}`,
      });
    }

    if (alertsToSend.length === 0) return;

    alertsToSend.forEach((a) => {
      sentMap[a.key] = now;
    });
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(sentMap));
    } catch {
      // Ignore storage quota issues
    }

    void sendTelegramAdminAlert({
      title: `Cảnh báo Deadline tự động (${alertsToSend.length} đơn)`,
      lines: alertsToSend.slice(0, 12).map((a) => a.line),
    });
  }, [isAdmin, dataLoading, orders, notificationSettings.telegramNotifyDeadline]);

  const handleSignOut = async () => {
    try {
      await signOut(auth);
      onToast('Đã đăng xuất khỏi cổng Điều hành.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Đăng xuất thất bại.');
    }
  };

  const openNewOrder = () => {
    setEditingOrder(null);
    setPrefillInquiry(null);
    setWorkspaceOpen(true);
  };

  const openNewOrderFromInquiry = (inquiry: OrderInquiry) => {
    setEditingOrder(null);
    setPrefillInquiry(inquiry);
    setWorkspaceOpen(true);
  };

  const openEditOrder = (order: OrderRecord) => {
    setEditingOrder(order);
    setPrefillInquiry(null);
    setWorkspaceOpen(true);
  };

  const handleOrderCreatedFromInquiry = (inquiryId: string, orderCode: string) => {
    void updateOrderInquiryStatus({
      inquiryId,
      status: 'converted',
      convertedOrderCode: orderCode,
    }).catch(() => undefined);
  };

  const handleOpenHumanizerForOrder = (code: string) => {
    setWorkspaceOpen(false);
    setHumanizerOrderCode(code);
    setActiveTab('humanizer');
  };

  const handleOpenAiWriterForOrder = (code: string) => {
    setWorkspaceOpen(false);
    setWriterOrderCode(code);
    setActiveTab('ai_writer');
  };

  const rotateOrderDeliverableAttachments = async (
    orderCode: string,
    existingAttachments: AttachmentItem[],
    newLatestItem: AttachmentItem
  ): Promise<AttachmentItem[]> => {
    const isDeliverable = (att: AttachmentItem) =>
      att.category === 'draft' || att.category === 'final';

    const nonDeliverables = existingAttachments.filter((att) => !isDeliverable(att));
    const existingDeliverables = existingAttachments.filter(isDeliverable);

    const activeDeliverables = existingDeliverables
      .filter((att) => !att.isBackup)
      .sort(
        (a, b) =>
          new Date(b.uploadedAt || 0).getTime() -
          new Date(a.uploadedAt || 0).getTime()
      );
    const oldBackups = existingDeliverables.filter((att) => Boolean(att.isBackup));

    const prevLatest = activeDeliverables[0] || null;
    const toPurge: AttachmentItem[] = [
      ...oldBackups,
      ...activeDeliverables.slice(1),
    ];

    // Delete all older backups & superseded drafts from R2
    await Promise.all(
      toPurge
        .filter((att) => att.sourceType === 'upload')
        .map((att) => deleteServerFile(att.fileIdOrUrl).catch(() => undefined))
    );

    let demotedBackup: AttachmentItem | null = null;
    if (prevLatest) {
      const moved =
        prevLatest.sourceType === 'upload'
          ? await moveServerFileToBackup(prevLatest.fileIdOrUrl, orderCode)
          : {};
      demotedBackup = {
        ...prevLatest,
        isBackup: true,
        replacedAt: new Date().toISOString(),
        ...(moved.r2Key ? { r2Key: moved.r2Key } : {}),
      };
    }

    return [
      ...nonDeliverables,
      newLatestItem,
      ...(demotedBackup ? [demotedBackup] : []),
    ];
  };

  const handleAttachHumanizedDocx = async (order: OrderRecord, file: File) => {
    const existingAttachments = order.attachments || [];
    const isStaffActor = effectiveRole === 'staff';

    const uploaded = await uploadFileToServer(file, {
      isLocked: false,
      category: 'draft',
      orderCode: order.orderCode,
      versionRole: 'latest',
    });

    const newItem: AttachmentItem = {
      id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: uploaded.fileName,
      category: 'draft',
      sourceType: 'upload',
      fileIdOrUrl: uploaded.url,
      mimeType: uploaded.mimeType,
      sizeBytes: uploaded.sizeBytes,
      isPaymentLocked: false,
      previewMaxPages: 999,
      uploadedAt: new Date().toISOString(),
      isBackup: false,
      qaStatus: isStaffActor ? 'pending_qa' : 'approved',
      ...(uploaded.r2Key ? { r2Key: uploaded.r2Key } : {}),
    };

    const nextAttachments = isStaffActor
      ? [...existingAttachments, newItem]
      : await rotateOrderDeliverableAttachments(
          order.orderCode,
          existingAttachments,
          newItem
        );

    await saveOrder(
      {
        orderCode: order.orderCode,
        subject: order.subject,
        topic: order.topic,
        wordCount: order.wordCount,
        citationStyle: order.citationStyle,
        outlineAndInstructions: order.outlineAndInstructions,
        rubricNotes: order.rubricNotes,
        deadlineAt: order.deadlineAt,
        internalDeadlineAt: order.internalDeadlineAt,
        sourceInquiryId: order.sourceInquiryId,
        stage: order.stage,
        progressPercent: order.progressPercent,
        publicStatusNote: order.publicStatusNote,
        internalNotes: order.internalNotes,
        orderStatus: order.orderStatus,
        totalAmount: order.totalAmount,
        depositAmount: order.depositAmount,
        paidAmount: order.paidAmount,
        paymentStatus: order.paymentStatus,
        clientId: order.clientId,
        clientDisplayName: order.clientDisplayName,
        assignedStaffUid: order.assignedStaffUid,
        assignedStaffName: order.assignedStaffName,
        staffPayoutAmount: order.staffPayoutAmount || 0,
        staffPayoutStatus: order.staffPayoutStatus === 'paid' ? 'paid' : 'unpaid',
        staffPayoutPaidAt: order.staffPayoutPaidAt || '',
        attachments: nextAttachments,
      },
      bankSettings,
      order.id,
      order.createdAt,
      isStaffActor ? 'staff' : 'admin'
    );
  };

  const handleDeliverDocxToClient = async (
    order: OrderRecord,
    file: File,
    opts: { isDraftOnly: boolean; isLocked: boolean; note: string }
  ) => {
    const existingAttachments = order.attachments || [];
    const isStaffActor = effectiveRole === 'staff';

    const isDraft = opts.isDraftOnly;
    const category: AttachmentCategory = isDraft ? 'draft' : 'final';
    const isPaymentLocked = opts.isLocked;
    const previewMaxPages = isPaymentLocked ? 2 : 999;

    const uploaded = await uploadFileToServer(file, {
      isLocked: isPaymentLocked,
      category,
      previewMaxPages,
      orderCode: order.orderCode,
      versionRole: 'latest',
    });

    const newItem: AttachmentItem = {
      id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: uploaded.fileName,
      category,
      sourceType: 'upload',
      fileIdOrUrl: uploaded.url,
      mimeType: uploaded.mimeType,
      sizeBytes: uploaded.sizeBytes,
      isPaymentLocked,
      previewMaxPages,
      uploadedAt: new Date().toISOString(),
      isBackup: false,
      qaStatus: isStaffActor ? 'pending_qa' : 'approved',
      ...(uploaded.r2Key ? { r2Key: uploaded.r2Key } : {}),
    };

    const nextAttachments = isStaffActor
      ? [...existingAttachments, newItem]
      : await rotateOrderDeliverableAttachments(
          order.orderCode,
          existingAttachments,
          newItem
        );

    let nextStage: OrderStage = order.stage;
    let nextStatus: OrderStatus = order.orderStatus;
    let nextProgress = order.progressPercent;
    let nextNote = order.publicStatusNote;

    if (isStaffActor) {
      nextStage = isDraft ? 'drafting' : 'turnitin_check';
      nextProgress = Math.max(nextProgress, isDraft ? 60 : 80);
      if (opts.note) {
        nextNote = opts.note;
      }
    } else if (isDraft) {
      nextStage = 'drafting';
      nextProgress = Math.max(nextProgress, 60);
      nextNote =
        opts.note ||
        'Đã có bản thảo (Draft). Quý khách vui lòng kiểm tra tiến độ.';
    } else {
      if (order.paymentStatus === 'fully_paid') {
        nextStage = 'delivered_revision';
        nextStatus = 'completed';
        nextProgress = 100;
        nextNote =
          opts.note ||
          'Đã hoàn thành và bàn giao bài hoàn chỉnh cho quý khách.';
      } else {
        nextStage = 'awaiting_final_payment';
        nextStatus = 'active';
        nextProgress = 95;
        nextNote =
          opts.note ||
          'Đã hoàn thành bài. Quý khách vui lòng kiểm tra và hoàn tất thanh toán để tải toàn bộ tài liệu.';
      }
    }

    await saveOrder(
      {
        orderCode: order.orderCode,
        subject: order.subject,
        topic: order.topic,
        wordCount: order.wordCount,
        citationStyle: order.citationStyle,
        outlineAndInstructions: order.outlineAndInstructions,
        rubricNotes: order.rubricNotes,
        deadlineAt: order.deadlineAt,
        internalDeadlineAt: order.internalDeadlineAt,
        sourceInquiryId: order.sourceInquiryId,
        stage: nextStage,
        progressPercent: nextProgress,
        publicStatusNote: nextNote,
        internalNotes: order.internalNotes,
        orderStatus: nextStatus,
        totalAmount: order.totalAmount,
        depositAmount: order.depositAmount,
        paidAmount: order.paidAmount,
        paymentStatus: order.paymentStatus,
        clientId: order.clientId,
        clientDisplayName: order.clientDisplayName,
        assignedStaffUid: order.assignedStaffUid,
        assignedStaffName: order.assignedStaffName,
        staffPayoutAmount: order.staffPayoutAmount || 0,
        staffPayoutStatus:
          order.staffPayoutStatus === 'paid' ? 'paid' : 'unpaid',
        staffPayoutPaidAt: order.staffPayoutPaidAt || '',
        attachments: nextAttachments,
      },
      bankSettings,
      order.id,
      order.createdAt,
      isStaffActor ? 'staff' : 'admin'
    );
  };

  const handleCopyOrderCode = async (orderCode: string) => {
    const ok = await copyTextToClipboard(orderCode);
    if (!ok) {
      onToast('Không thể sao chép mã đơn vào clipboard.');
      return;
    }
    setCopiedOrderCode(orderCode);
    onToast(`Đã sao chép mã đơn #${orderCode}`);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => setCopiedOrderCode(''), 1800);
  };

  const handleQuickCopyZaloMessage = async (order: OrderRecord) => {
    let tpl: ZaloTemplateType = 'handover';
    if (order.paymentStatus === 'unpaid') {
      tpl = 'quote_deposit';
    } else if (order.paymentStatus !== 'fully_paid') {
      tpl = 'final_payment';
    }
    const text = buildClientZaloMessage(tpl, order, bankSettings);
    const ok = await copyTextToClipboard(text);
    if (!ok) {
      onToast('Không thể sao chép tin nhắn Zalo vào clipboard.');
      return;
    }
    onToast(`Đã chép tin nhắn Zalo (${ZALO_TPL_LABELS[tpl]}) cho #${order.orderCode}`);
  };

  const metrics = useMemo(() => {
    const activeOrders = orders.filter((o) => o.orderStatus === 'active');
    const completedCount = orders.filter((o) => o.orderStatus === 'completed').length;
    const urgentCount = activeOrders.filter((o) => {
      const info = evaluateDeadline(
        getEffectiveOrderDeadline(o, isStaff),
        nowMs,
        o.orderStatus
      );
      return info.level === 'urgent' || info.level === 'overdue';
    }).length;
    const openRevisionsCount = revisions.filter((r) => r.status !== 'resolved').length;
    const receivable = isAdmin
      ? orders
          .filter((o) => o.orderStatus !== 'cancelled')
          .reduce((acc, o) => acc + Math.max(0, o.totalAmount - o.paidAmount), 0)
      : 0;
    const pendingQaOrdersCount = orders.filter((o) =>
      (o.attachments || []).some((att) => att.qaStatus === 'pending_qa')
    ).length;

    let staffPaidPayout = 0;
    let staffUnpaidPayout = 0;
    for (const o of orders) {
      if (o.orderStatus === 'cancelled' && (o.staffPayoutAmount || 0) === 0) {
        continue;
      }
      const payout = Math.max(0, o.staffPayoutAmount || 0);
      if (o.staffPayoutStatus === 'paid') {
        staffPaidPayout += payout;
      } else if (o.orderStatus !== 'cancelled') {
        staffUnpaidPayout += payout;
      }
    }

    return {
      activeCount: activeOrders.length,
      completedCount,
      urgentCount,
      openRevisionsCount,
      receivable,
      pendingQaOrdersCount,
      staffPaidPayout,
      staffUnpaidPayout,
    };
  }, [orders, revisions, nowMs, isStaff, isAdmin]);

  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      if (filter === 'active' && o.orderStatus !== 'active') return false;
      if (filter === 'completed' && o.orderStatus !== 'completed') return false;
      if (filter === 'urgent') {
        const info = evaluateDeadline(
          getEffectiveOrderDeadline(o, isStaff),
          nowMs,
          o.orderStatus
        );
        if (info.level !== 'urgent' && info.level !== 'overdue') return false;
      }
      if (filter === 'unpaid_balance') {
        if (o.orderStatus === 'cancelled' || o.paymentStatus === 'fully_paid') {
          return false;
        }
      }
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        o.orderCode.toLowerCase().includes(q) ||
        o.subject.toLowerCase().includes(q) ||
        o.topic.toLowerCase().includes(q) ||
        o.clientDisplayName.toLowerCase().includes(q) ||
        (o.assignedStaffName || '').toLowerCase().includes(q)
      );
    });
  }, [orders, filter, search, nowMs, isStaff]);

  const existingOrderCodes = useMemo(() => orders.map((o) => o.orderCode), [orders]);

  // --- Auth / Verification / Role Gate ---
  if (
    !authReady ||
    (user && profileLoading && !(isBootstrappedOwner && emailVerified)) ||
    !user ||
    !emailVerified ||
    isSuspended ||
    effectiveRole === 'client' ||
    !isTeamMember
  ) {
    return (
      <AdminAuthGate
        user={user}
        emailVerified={emailVerified}
        userProfile={userProfile}
        profileLoading={profileLoading}
        authReady={authReady}
        isBootstrappedOwner={isBootstrappedOwner}
        isSuspended={isSuspended}
        effectiveRole={effectiveRole}
        onSwitchToClientPortal={() => onSwitchToClientPortal()}
        onBackToRoleSelect={onBackToRoleSelect}
        onRefreshProfile={onRefreshProfile}
        onSignOut={handleSignOut}
        onToast={onToast}
      />
    );
  }

  const newInquiriesCount = inquiries.filter((i) => i.status === 'new').length;
  const ordersTabBadge =
    (isAdmin ? newInquiriesCount + metrics.pendingQaOrdersCount : 0) +
    metrics.urgentCount;

  const allNavItems: {
    key: AdminTab;
    label: string;
    icon: typeof LayoutList;
    badge?: number;
    adminOnly?: boolean;
  }[] = [
    {
      key: 'orders',
      label: isStaff ? 'Đơn được giao' : 'Đơn hàng',
      icon: LayoutList,
      badge: ordersTabBadge > 0 ? ordersTabBadge : undefined,
    },
    { key: 'calendar', label: 'Lịch Deadline', icon: Calendar },
    { key: 'ai_writer', label: 'AI Writer Studio', icon: Wand2 },
    { key: 'grader', label: 'Chấm & Sửa bài (AI)', icon: ClipboardCheck },
    { key: 'data_lab', label: 'Khảo sát & Dữ liệu', icon: BarChart3 },
    { key: 'humanizer', label: 'Humanize Word (HIX)', icon: FileText },
    { key: 'clients', label: 'Khách hàng (CRM)', icon: Users, adminOnly: true },
    { key: 'revenue', label: 'Doanh thu & Công CTV', icon: TrendingUp, adminOnly: true },
    { key: 'team', label: 'Nhân sự & Phân quyền', icon: ShieldCheck, adminOnly: true },
    { key: 'settings', label: 'Thanh toán & Cảnh báo', icon: CreditCard, adminOnly: true },
  ];

  const navItems = allNavItems.filter((item) => !item.adminOnly || isAdmin);
  const openRevisions = revisions.filter((r) => r.status !== 'resolved');

  let roleLabel = 'Admin';
  if (effectiveRole === 'owner') {
    roleLabel = 'Chủ hệ thống';
  } else if (effectiveRole === 'staff') {
    roleLabel = 'Nhân sự';
  }

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-[#0F172A] flex">
      {/* Desktop Collapsible Sidebar (240px expanded / 68px icon rail) */}
      <aside
        className={`hidden md:flex md:flex-col md:fixed md:inset-y-0 bg-white border-r border-zinc-200/80 transition-[width] duration-200 ease-out z-30 ${
          sidebarCollapsed ? 'md:w-[68px]' : 'md:w-60'
        }`}
      >
        <div
          className={`h-14 border-b border-zinc-200/80 flex items-center ${
            sidebarCollapsed
              ? 'justify-center px-2'
              : 'justify-between gap-2 px-3.5'
          }`}
        >
          {!sidebarCollapsed && <BrandLogo className="min-w-0" />}
          <button
            type="button"
            onClick={toggleSidebarCollapsed}
            title={
              sidebarCollapsed
                ? 'Mở rộng thanh điều hướng'
                : 'Thu gọn thanh điều hướng'
            }
            aria-label={
              sidebarCollapsed
                ? 'Mở rộng thanh điều hướng'
                : 'Thu gọn thanh điều hướng'
            }
            className="btn-press p-1.5 rounded-lg text-zinc-500 hover:text-[#12489B] hover:bg-blue-50/80 shrink-0"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>
        </div>

        <nav className={`flex-1 space-y-1 ${sidebarCollapsed ? 'p-2' : 'p-3'}`}>
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveTab(item.key)}
                title={sidebarCollapsed ? item.label : undefined}
                className={`btn-press relative w-full flex items-center text-sm font-medium rounded-lg whitespace-nowrap ${
                  sidebarCollapsed
                    ? 'justify-center p-2.5'
                    : 'justify-between gap-2 px-3 py-2'
                } ${
                  active
                    ? 'bg-blue-50 text-[#12489B]'
                    : 'text-zinc-600 hover:bg-zinc-100/80 hover:text-slate-900'
                }`}
              >
                <span
                  className={`flex items-center min-w-0 ${
                    sidebarCollapsed ? 'justify-center' : 'gap-2.5'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  {!sidebarCollapsed && (
                    <span className="truncate">{item.label}</span>
                  )}
                </span>
                {item.badge !== undefined &&
                  (sidebarCollapsed ? (
                    <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#DC2626]" />
                  ) : (
                    <span className="font-mono text-[11px] font-semibold text-[#DC2626] tabular-nums">
                      {item.badge}
                    </span>
                  ))}
              </button>
            );
          })}
        </nav>

        <div
          className={`border-t border-zinc-200/80 space-y-2 ${
            sidebarCollapsed ? 'p-2 flex flex-col items-center' : 'p-3'
          }`}
        >
          {sidebarCollapsed ? (
            <>
              <button
                type="button"
                onClick={() => onSwitchToClientPortal()}
                title="Xem cổng Khách hàng"
                aria-label="Xem cổng Khách hàng"
                className="btn-press p-2 text-zinc-600 bg-zinc-100 hover:bg-zinc-200/80 rounded-lg"
              >
                <ExternalLink className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                title={`Đăng xuất (${user.email})`}
                aria-label="Đăng xuất"
                className="btn-press p-2 text-zinc-400 hover:text-slate-900 hover:bg-zinc-100 rounded-lg"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onSwitchToClientPortal()}
                className="btn-press w-full px-3 py-2 text-xs font-medium text-left text-zinc-700 bg-zinc-100 hover:bg-zinc-200/80 rounded-lg"
              >
                Xem cổng Khách hàng →
              </button>

              <div className="px-2 py-1.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <p className="text-xs font-medium text-slate-800 truncate">
                      {userProfile?.displayName || user.displayName || roleLabel}
                    </p>
                    <span className="text-[9px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-blue-50 text-[#12489B] shrink-0">
                      {roleLabel}
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-500 truncate">
                    {user.email}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleSignOut}
                  aria-label="Đăng xuất"
                  className="btn-press p-1.5 text-zinc-400 hover:text-slate-900 rounded-md shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>
            </>
          )}
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div
          className="modal-backdrop fixed inset-0 z-40 md:hidden bg-slate-950/45 backdrop-blur-[1px]"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div
            className="drawer-panel w-64 h-full bg-white border-r border-zinc-200 p-4 flex flex-col justify-between shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <BrandLogo />
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Đóng menu"
                  className="btn-press p-1 text-zinc-500 hover:text-slate-900"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="space-y-1">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => {
                        setActiveTab(item.key);
                        setMobileMenuOpen(false);
                      }}
                      className={`btn-press w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg ${
                        activeTab === item.key
                          ? 'bg-blue-50 text-[#12489B]'
                          : 'text-zinc-600'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      {item.label}
                    </button>
                  );
                })}
              </nav>
            </div>
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onSwitchToClientPortal();
                }}
                className="btn-press w-full px-3 py-2 text-xs font-medium bg-zinc-100 rounded-lg text-left"
              >
                Xem cổng Khách hàng →
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  void handleSignOut();
                }}
                className="btn-press w-full px-3 py-2 text-xs font-medium text-[#DC2626] bg-red-50 rounded-lg text-left"
              >
                Đăng xuất ({user.email})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div
        className={`flex-1 flex flex-col min-w-0 transition-[padding] duration-200 ease-out ${
          sidebarCollapsed ? 'md:pl-[68px]' : 'md:pl-60'
        }`}
      >
        {/* Translucent Contextual Top Header */}
        <header className="sticky-glass border-b border-zinc-200/80 px-5 h-14 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="btn-press md:hidden p-1.5 text-zinc-600 hover:bg-zinc-100 rounded-lg"
              aria-label="Mở menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={toggleSidebarCollapsed}
              title={
                sidebarCollapsed
                  ? 'Mở rộng thanh điều hướng'
                  : 'Thu gọn thanh điều hướng'
              }
              className="btn-press hidden md:inline-flex p-1.5 text-zinc-500 hover:text-[#12489B] hover:bg-blue-50/80 rounded-lg"
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>
            <span className="text-sm font-semibold text-slate-900 truncate">
              {navItems.find((n) => n.key === activeTab)?.label}
            </span>
          </div>

          {isAdmin && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={toggleSoundAlert}
                title={
                  soundAlertEnabled
                    ? 'Đang bật âm báo khi có phiếu mới / yêu cầu sửa mới (Bấm để tắt)'
                    : 'Đang tắt âm báo (Bấm để bật)'
                }
                aria-label={soundAlertEnabled ? 'Tắt âm báo' : 'Bật âm báo'}
                className={`btn-press inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border whitespace-nowrap ${
                  soundAlertEnabled
                    ? 'bg-blue-50 text-[#12489B] border-blue-200 hover:bg-blue-100'
                    : 'bg-white text-zinc-500 border-zinc-200 hover:bg-zinc-100'
                }`}
              >
                {soundAlertEnabled ? (
                  <Volume2 className="w-3.5 h-3.5" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5" />
                )}
                <span className="hidden sm:inline">
                  {soundAlertEnabled ? 'Âm báo: Bật' : 'Âm báo: Tắt'}
                </span>
              </button>
              <button
                type="button"
                onClick={openNewOrder}
                className="btn-press inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-[#12489B] text-white rounded-lg hover:bg-[#0B2559] whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Tạo đơn mới
              </button>
            </div>
          )}
        </header>

        <main
          className={`p-4 sm:p-5 w-full mx-auto space-y-6 ${
            activeTab === 'ai_writer' ? 'max-w-[1720px]' : 'max-w-6xl'
          }`}
        >
          {activeTab === 'orders' && (
            <>
              {/* Cohesive Operational Strip */}
              {isAdmin ? (
                <div className="bg-white border border-zinc-200 rounded-xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-zinc-200/80">
                  <div className="p-4 sm:px-5">
                    <p className="text-xs text-zinc-500">Đơn đang thực hiện</p>
                    <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                      {metrics.activeCount}
                    </p>
                  </div>
                  <div className="p-4 sm:px-5">
                    <p className="text-xs text-zinc-500">Sắp hạn (&lt;24h) / Quá hạn</p>
                    <p className="text-2xl font-bold font-mono tabular-nums text-[#DC2626] mt-1">
                      {metrics.urgentCount}
                    </p>
                  </div>
                  <div className="p-4 sm:px-5">
                    <p className="text-xs text-zinc-500">Yêu cầu sửa / Chờ duyệt QA</p>
                    <p className="text-2xl font-bold font-mono tabular-nums text-[#12489B] mt-1">
                      {metrics.openRevisionsCount}
                      {metrics.pendingQaOrdersCount > 0 && (
                        <span className="ml-2 text-xs font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-[#D97706] border border-amber-200 align-middle">
                          {metrics.pendingQaOrdersCount} đơn chờ QA
                        </span>
                      )}
                    </p>
                  </div>
                  <div className="p-4 sm:px-5">
                    <p className="text-xs text-zinc-500">Công nợ cần thu</p>
                    <p className="text-2xl font-bold font-mono tabular-nums text-[#D97706] mt-1">
                      {formatVnd(metrics.receivable)}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="bg-white border border-blue-200/80 rounded-xl overflow-hidden">
                  <div className="px-4 sm:px-5 py-2.5 bg-[#0B2559] text-white flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold tracking-wide">
                      Thu nhập & Đơn của tôi
                    </span>
                    <span className="text-[11px] text-blue-100 font-mono">
                      Tổng đã giao: {orders.filter((o) => o.orderStatus !== 'cancelled').length} đơn ({metrics.completedCount} hoàn thành)
                    </span>
                  </div>
                  <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-zinc-200/80">
                    <div className="p-4 sm:px-5">
                      <p className="text-xs text-zinc-500">Đơn đang nhận</p>
                      <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                        {metrics.activeCount}
                      </p>
                    </div>
                    <div className="p-4 sm:px-5">
                      <p className="text-xs text-zinc-500">Sắp tới hạn nộp CTV (&lt;24h)</p>
                      <p className="text-2xl font-bold font-mono tabular-nums text-[#DC2626] mt-1">
                        {metrics.urgentCount}
                      </p>
                    </div>
                    <div className="p-4 sm:px-5">
                      <p className="text-xs text-zinc-500">Thù lao chờ tất toán</p>
                      <p className="text-2xl font-bold font-mono tabular-nums text-[#D97706] mt-1">
                        {formatVnd(metrics.staffUnpaidPayout)}
                      </p>
                    </div>
                    <div className="p-4 sm:px-5">
                      <p className="text-xs text-zinc-500">Thù lao đã duyệt thanh toán</p>
                      <p className="text-2xl font-bold font-mono tabular-nums text-[#16A34A] mt-1">
                        {formatVnd(metrics.staffPaidPayout)}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* Incoming Client Order Inquiries Inbox (Admin Only) */}
              {isAdmin && (
                <OrderInquiriesInbox
                  inquiries={inquiries}
                  onCreateOrderFromInquiry={openNewOrderFromInquiry}
                  onUpdateStatus={async (inquiryId, status, convertedOrderCode) => {
                    await updateOrderInquiryStatus({
                      inquiryId,
                      status,
                      convertedOrderCode,
                    });
                  }}
                  onDelete={deleteOrderInquiry}
                  onToast={onToast}
                />
              )}

              {/* Open Revision Alerts (Admin Only) */}
              {isAdmin && openRevisions.length > 0 && (
                <div className="bg-white border border-amber-200 rounded-xl p-4 space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#D97706]">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>
                      Có {openRevisions.length} yêu cầu chỉnh sửa từ khách hàng cần xử lý
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {openRevisions.slice(0, 5).map((rev) => {
                      const matched = orders.find((o) => o.orderCode === rev.orderCode);
                      return (
                        <button
                          key={rev.id}
                          type="button"
                          onClick={() => matched && openEditOrder(matched)}
                          className="btn-press text-xs bg-amber-50/80 hover:bg-amber-100/80 text-slate-800 border border-amber-200 rounded-lg px-3 py-1.5 text-left"
                        >
                          <span className="font-mono font-semibold">
                            #{rev.orderCode}
                          </span>
                          : {rev.message.slice(0, 60)}
                          {rev.message.length > 60 ? '...' : ''}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Search & Segmented Filters */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative w-full sm:w-80">
                  <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Tìm mã đơn, môn học, chủ đề, người làm..."
                    className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-zinc-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#12489B]/20 focus:border-[#12489B]"
                  />
                </div>

                <div className="flex items-center gap-1 p-1 bg-zinc-100 rounded-lg overflow-x-auto">
                  {(
                    [
                      ['all', 'Tất cả'],
                      ['active', 'Đang làm'],
                      ['urgent', 'Gấp <24h'],
                      ...(isAdmin ? [['unpaid_balance', 'Còn công nợ'] as const] : []),
                      ['completed', 'Hoàn thành'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setFilter(key)}
                      className={`btn-press px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap ${
                        filter === key
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-zinc-600 hover:text-slate-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Orders Data Grid */}
              <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
                {dataLoading ? (
                  <div className="p-6 space-y-3">
                    {[1, 2, 3].map((i) => (
                      <div key={i} className="h-12 bg-zinc-100 rounded-lg" />
                    ))}
                  </div>
                ) : filteredOrders.length === 0 ? (
                  <div className="py-16 px-4 text-center space-y-3">
                    <FileSpreadsheet className="w-7 h-7 text-zinc-400 mx-auto" />
                    <p className="text-sm font-semibold text-slate-900">
                      {isStaff
                        ? 'Bạn chưa được phân công đơn hàng nào'
                        : 'Chưa có đơn hàng nào phù hợp'}
                    </p>
                    <p className="text-xs text-zinc-500 max-w-sm mx-auto leading-relaxed">
                      {isStaff
                        ? 'Khi Admin giao đơn hàng mới cho bạn, đơn sẽ tự động xuất hiện tại đây.'
                        : 'Tạo ticket đơn hàng đầu tiên để theo dõi deadline, tạo mã tra cứu cho khách và quản lý công nợ.'}
                    </p>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={openNewOrder}
                        className="btn-press inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#12489B] text-white rounded-lg hover:bg-[#0B2559]"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Tạo đơn hàng đầu tiên
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="border-b border-zinc-200 bg-zinc-50/80 text-xs font-semibold text-zinc-600">
                          <th className="py-3 px-4">Mã đơn</th>
                          <th className="py-3 px-4">Bài làm & Khách hàng</th>
                          <th className="py-3 px-4">
                            {isStaff ? 'Hạn nộp CTV' : 'Deadline'}
                          </th>
                          <th className="py-3 px-4">Tiến độ</th>
                          {isAdmin ? (
                            <th className="py-3 px-4 text-right">Công nợ (VNĐ)</th>
                          ) : (
                            <th className="py-3 px-4 text-right">Thù lao của tôi</th>
                          )}
                          <th className="py-3 px-4 text-right">Thao tác</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100">
                        {filteredOrders.map((ord) => {
                          const stageMeta = getStageMeta(ord.stage);
                          const rem = Math.max(0, ord.totalAmount - ord.paidAmount);
                          const isCopied = copiedOrderCode === ord.orderCode;
                          const pendingQaCount = (ord.attachments || []).filter(
                            (att) => att.qaStatus === 'pending_qa'
                          ).length;
                          const effectiveDeadline = getEffectiveOrderDeadline(
                            ord,
                            isStaff
                          );
                          const staffPayout = Math.max(0, ord.staffPayoutAmount || 0);
                          return (
                            <tr
                              key={ord.id}
                              onClick={() => openEditOrder(ord)}
                              className="hover-row cursor-pointer"
                            >
                              <td
                                className="py-3 px-4 align-top whitespace-nowrap"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="space-y-1">
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => openEditOrder(ord)}
                                      className="font-mono text-xs font-semibold text-[#12489B] hover:underline"
                                    >
                                      #{ord.orderCode}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleCopyOrderCode(ord.orderCode)}
                                      title="Chép mã đơn hàng"
                                      aria-label={`Chép mã đơn ${ord.orderCode}`}
                                      className="btn-press p-1 text-zinc-400 hover:text-slate-900 rounded"
                                    >
                                      {isCopied ? (
                                        <Check key="check" className="icon-morph w-3.5 h-3.5 text-[#16A34A]" />
                                      ) : (
                                        <Copy key="copy" className="icon-morph w-3.5 h-3.5" />
                                      )}
                                    </button>
                                  </div>
                                  {pendingQaCount > 0 && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-amber-50 text-[#D97706] border border-amber-300">
                                      <span className="w-1.5 h-1.5 rounded-full bg-[#F5B700]" />
                                      {isAdmin
                                        ? `Chờ duyệt QA (${pendingQaCount})`
                                        : `Đang chờ QA (${pendingQaCount})`}
                                    </span>
                                  )}
                                </div>
                              </td>

                              <td className="py-3 px-4 max-w-xs">
                                <p className="font-medium text-slate-900 truncate">
                                  {ord.topic}
                                </p>
                                <p className="text-xs text-zinc-500 truncate mt-0.5">
                                  {ord.clientDisplayName} · {ord.subject} ·{' '}
                                  <span className="font-mono tabular-nums">
                                    {ord.wordCount.toLocaleString('vi-VN')}w
                                  </span>{' '}
                                  · {ord.citationStyle}
                                </p>
                                {ord.assignedStaffName && (
                                  <p className="text-[11px] text-[#12489B] font-medium mt-0.5 truncate">
                                    Phụ trách: {ord.assignedStaffName}
                                  </p>
                                )}
                              </td>

                              <td className="py-3 px-4 whitespace-nowrap">
                                <DeadlineBadge
                                  deadlineAt={effectiveDeadline}
                                  nowMs={nowMs}
                                  orderStatus={ord.orderStatus}
                                  compact
                                />
                                {isAdmin && ord.internalDeadlineAt && ord.internalDeadlineAt > 0 && (
                                  <p className="text-[10.5px] font-mono text-zinc-500 mt-1 flex items-center gap-1">
                                    <Clock className="w-3 h-3 text-[#12489B]" />
                                    CTV: {formatDateTime(ord.internalDeadlineAt)}
                                  </p>
                                )}
                              </td>

                              <td className="py-3 px-4 min-w-[160px]">
                                <div className="flex items-center justify-between text-xs mb-1.5">
                                  <span className="text-zinc-700 truncate">
                                    {stageMeta.step}. {stageMeta.shortLabel}
                                  </span>
                                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                                    {ord.progressPercent}%
                                  </span>
                                </div>
                                <div className="h-1.5 bg-zinc-100 rounded-full overflow-hidden">
                                  <div
                                    className="progress-fill h-full w-full bg-[#12489B]"
                                    style={{ transform: `scaleX(${ord.progressPercent / 100})` }}
                                  />
                                </div>
                              </td>

                              {isAdmin ? (
                                <td className="py-3 px-4 text-right whitespace-nowrap font-mono tabular-nums text-xs">
                                  <div className="font-semibold text-slate-900">
                                    {formatVnd(ord.paidAmount)} / {formatVnd(ord.totalAmount)}
                                  </div>
                                  <div
                                    className={
                                      rem > 0 ? 'text-[#DC2626]' : 'text-[#16A34A]'
                                    }
                                  >
                                    {rem > 0 ? `Thiếu ${formatVnd(rem)}` : 'Đã đủ'}
                                  </div>
                                </td>
                              ) : (
                                <td className="py-3 px-4 text-right whitespace-nowrap font-mono tabular-nums text-xs">
                                  <div className="font-semibold text-slate-900">
                                    {staffPayout > 0 ? formatVnd(staffPayout) : 'Chờ báo công'}
                                  </div>
                                  {staffPayout > 0 && (
                                    <div
                                      className={
                                        ord.staffPayoutStatus === 'paid'
                                          ? 'text-[#16A34A]'
                                          : 'text-[#D97706]'
                                      }
                                    >
                                      {ord.staffPayoutStatus === 'paid'
                                        ? 'Đã thanh toán'
                                        : 'Chờ tất toán'}
                                    </div>
                                  )}
                                </td>
                              )}

                              <td className="py-3 px-4 text-right whitespace-nowrap">
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  {isAdmin && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void handleQuickCopyZaloMessage(ord);
                                      }}
                                      title="Chép nhanh tin nhắn Zalo gửi khách"
                                      aria-label={`Chép tin nhắn Zalo cho đơn ${ord.orderCode}`}
                                      className="btn-press p-1.5 text-zinc-500 hover:text-[#12489B] hover:bg-blue-50 rounded-md"
                                    >
                                      <MessageSquare className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openEditOrder(ord);
                                    }}
                                    className="btn-press px-2.5 py-1 text-xs font-medium text-[#12489B] bg-blue-50 hover:bg-blue-100 rounded-md whitespace-nowrap"
                                  >
                                    Chi tiết
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}

          {activeTab === 'calendar' && (
            <CalendarView
              orders={
                isStaff
                  ? orders.map((o) =>
                      o.internalDeadlineAt && o.internalDeadlineAt > 0
                        ? { ...o, deadlineAt: o.internalDeadlineAt }
                        : o
                    )
                  : orders
              }
              nowMs={nowMs}
              onSelectOrder={openEditOrder}
            />
          )}

          <Suspense
            fallback={
              <div className="bg-white border border-zinc-200 rounded-2xl p-12 flex items-center justify-center">
                <div className="w-6 h-6 rounded-full border-2 border-zinc-200 border-t-[#12489B] animate-spin" />
              </div>
            }
          >
          {activeTab === 'ai_writer' && (
            <AiWriterStudioView
              orders={orders}
              initialOrderCode={writerOrderCode}
              isStaffMode={isStaff}
              pendingDataLabPayload={pendingDataLabPayload}
              onConsumeDataLabPayload={() => setPendingDataLabPayload(null)}
              onAttachDocxToOrder={async (ord, file) => {
                await handleAttachHumanizedDocx(ord, file);
                onToast(`Đã đính kèm bản thảo Word (${file.name}) vào đơn #${ord.orderCode}!`);
              }}
              onDeliverDocxToClient={handleDeliverDocxToClient}
              onSendDocxToHumanizer={(orderCode, file, options) => {
                const autoStart = Boolean(options?.autoStart);
                if (!autoStart) {
                  const url = URL.createObjectURL(file);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = file.name;
                  document.body.appendChild(a);
                  a.click();
                  document.body.removeChild(a);
                  URL.revokeObjectURL(url);
                }
                setHumanizerOrderCode(orderCode);
                setPendingAutoHumanizeJob({
                  id: Date.now(),
                  orderCode,
                  file,
                  autoStart,
                });
                setActiveTab('humanizer');
                onToast(
                  autoStart
                    ? `Humanizing "${file.name}"...`
                    : `Đã mở "${file.name}"!`
                );
              }}
              onToast={onToast}
            />
          )}

          {activeTab === 'grader' && (
            <PaperGraderReviserView onToast={onToast} />
          )}

          {activeTab === 'data_lab' && (
            <DataLabView
              onPushToAiWriter={(payload) => {
                setPendingDataLabPayload(payload);
                setActiveTab('ai_writer');
              }}
              onToast={onToast}
            />
          )}

          {activeTab === 'humanizer' && (
            <WordHumanizerView
              orders={orders}
              initialOrderCode={humanizerOrderCode}
              pendingAutoHumanizeJob={pendingAutoHumanizeJob}
              onConsumePendingAutoHumanizeJob={() =>
                setPendingAutoHumanizeJob(null)
              }
              onAttachDocxToOrder={handleAttachHumanizedDocx}
              onToast={onToast}
            />
          )}

          {activeTab === 'clients' && isAdmin && (
            <ClientsCrmView clients={clients} orders={orders} onToast={onToast} />
          )}

          {activeTab === 'revenue' && isAdmin && (
            <RevenueDashboardView orders={orders} onToast={onToast} />
          )}
          </Suspense>

          {activeTab === 'team' && isAdmin && (
            <TeamManagementView
              currentUserUid={user.uid}
              users={teamUsers}
              invites={teamInvites}
              orders={orders}
              onToast={onToast}
            />
          )}

          {activeTab === 'settings' && isAdmin && (
            <BankSettingsView
              bankSettings={bankSettings}
              notificationSettings={notificationSettings}
              orders={orders}
              onToast={onToast}
            />
          )}
        </main>
      </div>

      <OrderWorkspaceModal
        isOpen={workspaceOpen}
        editingOrder={editingOrder}
        prefillInquiry={prefillInquiry}
        orders={orders}
        clients={clients}
        teamMembers={teamUsers}
        userRole={effectiveRole || 'staff'}
        editorDisplayName={userProfile?.displayName || user.displayName || 'Admin'}
        existingOrderCodes={existingOrderCodes}
        bankSettings={bankSettings}
        nowMs={nowMs}
        onClose={() => {
          setWorkspaceOpen(false);
          setPrefillInquiry(null);
        }}
        onOrderCreatedFromInquiry={handleOrderCreatedFromInquiry}
        onOpenWordHumanizer={handleOpenHumanizerForOrder}
        onOpenAiWriter={handleOpenAiWriterForOrder}
        onToast={onToast}
      />
    </div>
  );
}
