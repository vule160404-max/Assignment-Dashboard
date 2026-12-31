import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { User, signOut } from 'firebase/auth';
import {
  AlertCircle,
  BarChart3,
  Bot,
  Calendar,
  Check,
  ClipboardCheck,
  Copy,
  CreditCard,
  ExternalLink,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  LayoutList,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  TrendingUp,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import { getDeadlineAlert } from '../../lib/deadlineAlert';
import { sortRevisionsNewestFirst } from '../../lib/revisionTimeline';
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
  subscribeOrderRevisions,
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
  canonicalizePaymentOrderCode,
  copyTextToClipboard,
  evaluateDeadline,
  formatDateTime,
  formatVnd,
  parseOrderServiceAndNotes,
} from '../../lib/utils';
import { isUrgentActiveOrder } from '../../lib/deadlineAlert';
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
import { AdminOrderProgress } from './order/AdminOrderProgress';
import { TeamManagementView } from './TeamManagementView';
import type { PendingAutoHumanizeJob } from './WordHumanizerView';

const Assistant = lazy(()=>import('./KnowledgeAssistant'));
const Office = lazy(()=>import('./hq/Office'));
const DispatchRoomView = lazy(() =>
  import('./dispatchRoom/DispatchRoomView').then((m) => ({
    default: m.DispatchRoomView,
  }))
);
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
const ClientIntegrityCheckerView = lazy(() =>
  import('../client/ClientIntegrityCheckerView').then((m) => ({
    default: m.ClientIntegrityCheckerView,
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
const HEAVY_ADMIN_TABS: ReadonlySet<AdminTab> = new Set([
  'dispatch_room',
  'ai_writer',
  'grader',
  'data_lab',
  'humanizer',
  'checker',
]);
const VALID_ADMIN_TABS: AdminTab[] = [
  'orders',
  'calendar',
  'dispatch_room',
  'ai_writer',
  'grader',
  'data_lab',
  'humanizer',
  'checker',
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
  onOpenAccountSettings?: () => void;
  onRefreshProfile: () => Promise<void>;
  onToast: (msg: string) => void;
}

export function shouldCollapseAdminSidebar(
  savedValue: string | null,
  viewportWidth: number | undefined
): boolean {
  if (savedValue === '1') return true;
  if (savedValue === '0') return false;
  return typeof viewportWidth === 'number' && viewportWidth < 1100;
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
  onOpenAccountSettings,
  onRefreshProfile,
  onToast,
}: AdminPortalViewProps) {
  const [activeTab, setActiveTabState] = useState<AdminTab>(resolveInitialAdminTab);
  const [visitedHeavyTabs, setVisitedHeavyTabs] = useState<Set<AdminTab>>(() =>
    HEAVY_ADMIN_TABS.has(activeTab) ? new Set([activeTab]) : new Set()
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return shouldCollapseAdminSidebar(
        localStorage.getItem('assigntrack_admin_sidebar_collapsed_v1'),
        typeof window === 'undefined' ? undefined : window.innerWidth
      );
    } catch {
      return typeof window !== 'undefined' && window.innerWidth < 1100;
    }
  });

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
    if (!HEAVY_ADMIN_TABS.has(activeTab)) return;
    setVisitedHeavyTabs((prev) => {
      if (prev.has(activeTab)) return prev;
      const next = new Set(prev);
      next.add(activeTab);
      return next;
    });
  }, [activeTab]);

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

  // Orders filter & search (default to active queue; completed orders live in "Đã hoàn thành")
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<OrderFilter>('active');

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
  const [showLegacy,setShowLegacy] = useState(false);
  const syncedNotifKeyRef = useRef('');

  const isSuspended = userProfile?.status === 'suspended';
  const isBootstrappedOwner = Boolean(
    user && emailVerified && !isSuspended && userProfile?.role === 'owner'
  );

  let effectiveRole = userProfile?.role || null;
  if (isBootstrappedOwner) {
    effectiveRole = 'owner';
  }

  const isAdmin =
    !isSuspended && (effectiveRole === 'owner' || effectiveRole === 'admin');
  const isStaff = !isSuspended && effectiveRole === 'staff';
  const isTeamMember = isAdmin || isStaff;

  const ordersRef = useRef(orders);
  ordersRef.current = orders;
  const bankSettingsRef = useRef(bankSettings);
  bankSettingsRef.current = bankSettings;
  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;
  const hasOrders = orders.length > 0;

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
      activeTab !== 'dispatch_room' &&
      activeTab !== 'ai_writer' &&
      activeTab !== 'grader' &&
      activeTab !== 'data_lab' &&
      activeTab !== 'humanizer' &&
      activeTab !== 'checker'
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
    let salesOrders: OrderRecord[] | undefined;
    let salesInquiries: OrderInquiry[] | undefined;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const publishSales = (retry = false) => {
      if (effectiveRole !== 'owner' || stopped || !salesOrders) return;
      clearTimeout(timer);
      timer = setTimeout(async () => {
        try {
          const { snapshot } = await import('../../lib/salesSnapshot');
          const { getAdminAuthHeaders } = await import('../../services/apiClient');
          const headers = await getAdminAuthHeaders();
          if (stopped || !salesOrders) return;
          const response = await fetch('/api/assistant/assistant', {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'sales', sales: snapshot(salesOrders, Date.now(), salesInquiries) }),
          });
          if (!response.ok && response.status !== 409) throw Error();
        } catch {
          if (!retry) publishSales(true);
          else console.warn('Chưa đồng bộ đơn hàng cho trợ lý.');
        }
      }, retry ? 2000 : 300);
    };
    const unsubOrders = subscribeOrders({ uid: user.uid, isAdmin }, (list) => {
      setOrders(list);
      salesOrders = list;
      publishSales();
      setDataLoading(false);
    });

    if (!isAdmin) {
      setClients([]);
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
    const unsubRevs = subscribeAllRevisionsAdmin((list) => setRevisions(list));
    const unsubInquiries = subscribeOrderInquiriesAdmin((list) => {
      setInquiries(list);
      salesInquiries = list;
      publishSales();
    });
    const unsubUsers = subscribeAllUsersAdmin((list) => setTeamUsers(list));
    const unsubInvites = subscribeTeamInvitesAdmin((list) => setTeamInvites(list));

    return () => {
      stopped = true;
      clearTimeout(timer);
      unsubOrders();
      unsubClients();
      unsubBank();
      unsubNotif();
      unsubRevs();
      unsubInquiries();
      unsubUsers();
      unsubInvites();
    };
  }, [authReady, profileLoading, user, emailVerified, isTeamMember, isAdmin, effectiveRole]);

  // Staff revision subscriptions across assigned orders (collectionGroup is admin-only)
  const assignedOrderCodesKey = useMemo(
    () =>
      !isAdmin && isStaff
        ? orders
            .map((o) => o.orderCode)
            .filter(Boolean)
            .sort()
            .join(',')
        : '',
    [isAdmin, isStaff, orders]
  );

  useEffect(() => {
    if (!authReady || profileLoading || !user || !emailVerified || !isTeamMember) {
      setRevisions([]);
      return;
    }
    if (isAdmin || !isStaff) return;

    const codes = assignedOrderCodesKey
      ? Array.from(new Set(assignedOrderCodesKey.split(',').filter(Boolean)))
      : [];
    if (codes.length === 0) {
      setRevisions([]);
      return;
    }

    const byOrder = new Map<string, RevisionRequest[]>();
    const emitMerged = () => {
      const merged: RevisionRequest[] = [];
      for (const list of byOrder.values()) {
        merged.push(...list);
      }
      setRevisions(sortRevisionsNewestFirst(merged));
    };

    const unsubs = codes.map((code) =>
      subscribeOrderRevisions(code, (list) => {
        byOrder.set(code, list);
        emitMerged();
      })
    );
    return () => {
      unsubs.forEach((u) => u());
    };
  }, [
    authReady,
    profileLoading,
    user,
    emailVerified,
    isTeamMember,
    isAdmin,
    isStaff,
    assignedOrderCodesKey,
  ]);

  // Auto-reconcile Pay Personal confirmed payments into Firestore orders & unlock files
  useEffect(() => {
    if (
      !authReady ||
      profileLoading ||
      !user ||
      !emailVerified ||
      !isAdmin ||
      !hasOrders
    ) {
      return;
    }
    let cancelled = false;
    const syncLedger = async () => {
      const currentOrders = ordersRef.current;
      if (currentOrders.length === 0) return;
      const ledger = await fetchPayPersonalLedger();
      if (cancelled) return;
      const canonicalLedger = new Map<string, (typeof ledger)[string]>();
      for (const [rawKey, val] of Object.entries(ledger)) {
        if (!val) continue;
        const fromEntry = canonicalizePaymentOrderCode(val.orderCode || rawKey);
        if (fromEntry) canonicalLedger.set(fromEntry, val);
        const fromKey = canonicalizePaymentOrderCode(rawKey);
        if (fromKey && !canonicalLedger.has(fromKey)) {
          canonicalLedger.set(fromKey, val);
        }
      }

      for (const ord of currentOrders) {
        if (ord.orderStatus === 'cancelled') continue;
        const entry =
          ledger[ord.orderCode] ||
          canonicalLedger.get(canonicalizePaymentOrderCode(ord.orderCode));
        if (!entry || !entry.paidConfirmed) continue;

        const transitioningToFullyPaid = ord.paymentStatus !== 'fully_paid';
        if (!transitioningToFullyPaid) {
          continue;
        }

        const awaitingFinal = ord.stage === 'awaiting_final_payment';

        try {
          const { paymentSync } = await saveOrder(
            {
              ...ord,
              paymentStatus: 'fully_paid',
              paidAmount: Math.max(ord.paidAmount || 0, ord.totalAmount || 0),
              ...(awaitingFinal
                ? {
                    stage: 'delivered_revision' as const,
                    progressPercent: 100,
                  }
                : {}),
              attachments: (ord.attachments || []).map((att) => ({
                ...att,
                isPaymentLocked: false,
              })),
            },
            bankSettingsRef.current,
            ord.id,
            ord.createdAt,
            'admin'
          );
          onToastRef.current(
            paymentSync.ok
              ? `Pay Personal đã tự động xác nhận thanh toán & mở khóa đơn #${ord.orderCode}!`
              : `Đã lưu thanh toán đơn #${ord.orderCode}. Chưa xác nhận đồng bộ; hãy kiểm tra lại đơn.`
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
  }, [authReady, profileLoading, user, emailVerified, isAdmin, hasOrders]);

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
    const now = nowMs;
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
      const alert = getDeadlineAlert(o, now);
      if (!alert) continue;
      const { tier, label: tierLabel } = alert;
      const dedupeKey = `${o.orderCode}:${tier}`;
      if (sentMap[dedupeKey]) continue;

      const badge = evaluateDeadline(o.deadlineAt, now, o.orderStatus);
      alertsToSend.push({
        key: dedupeKey,
        line: `• #${o.orderCode} (${o.subject}) — ${tierLabel} (${badge.countdownText}) · Hạn: ${formatDateTime(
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
  }, [isAdmin, emailVerified, dataLoading, orders, notificationSettings.telegramNotifyDeadline, nowMs]);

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

  const planDeliverableRotation = (
    orderCode: string,
    existingAttachments: AttachmentItem[],
    newLatestItem: AttachmentItem
  ): {
    nextAttachments: AttachmentItem[];
    applyServerCleanup: () => Promise<void>;
  } => {
    const isSameCategory = (att: AttachmentItem) =>
      att.category === newLatestItem.category;

    const otherAttachments = existingAttachments.filter((att) => !isSameCategory(att));
    const sameCategoryItems = existingAttachments.filter(isSameCategory);

    const activeItems = sameCategoryItems
      .filter((att) => !att.isBackup)
      .sort(
        (a, b) =>
          new Date(b.uploadedAt || 0).getTime() -
          new Date(a.uploadedAt || 0).getTime()
      );
    const oldBackups = sameCategoryItems.filter((att) => Boolean(att.isBackup));

    const prevLatest = activeItems[0] || null;
    const toPurge: AttachmentItem[] = [
      ...oldBackups,
      ...activeItems.slice(1),
    ];

    const demotedBackup: AttachmentItem | null = prevLatest
      ? {
          ...prevLatest,
          isBackup: true,
          replacedAt: new Date().toISOString(),
        }
      : null;

    const nextAttachments = [
      ...otherAttachments,
      newLatestItem,
      ...(demotedBackup ? [demotedBackup] : []),
    ];

    const applyServerCleanup = async () => {
      await Promise.allSettled([
        ...toPurge
          .filter((att) => att.sourceType === 'upload')
          .map((att) => deleteServerFile(att.fileIdOrUrl).catch(() => undefined)),
        ...(prevLatest && prevLatest.sourceType === 'upload'
          ? [
              moveServerFileToBackup(prevLatest.fileIdOrUrl, orderCode).catch(
                () => undefined
              ),
            ]
          : []),
      ]);
    };

    return { nextAttachments, applyServerCleanup };
  };

  const handleAttachHumanizedDocx = async (order: OrderRecord, file: File) => {
    const existingAttachments = order.attachments || [];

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
      ...(uploaded.r2Key ? { r2Key: uploaded.r2Key } : {}),
    };

    const { nextAttachments, applyServerCleanup } = planDeliverableRotation(
      order.orderCode,
      existingAttachments,
      newItem
    );

    try {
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
        effectiveRole === 'staff' ? 'staff' : 'admin'
      );
    } catch (err) {
      await deleteServerFile(uploaded.url).catch(() => undefined);
      throw err;
    }

    await applyServerCleanup();
  };

  const handleDeliverDocxToClient = async (
    order: OrderRecord,
    file: File,
    opts: { isDraftOnly: boolean; isLocked: boolean; note: string }
  ) => {
    const existingAttachments = order.attachments || [];

    const isDraft = opts.isDraftOnly;
    const category: AttachmentCategory = isDraft ? 'draft' : 'final';
    const isPaymentLocked = opts.isLocked;
    const previewMaxPages = isPaymentLocked ? 3 : 999;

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
      ...(uploaded.r2Key ? { r2Key: uploaded.r2Key } : {}),
    };

    const { nextAttachments, applyServerCleanup } = planDeliverableRotation(
      order.orderCode,
      existingAttachments,
      newItem
    );

    let nextStage: OrderStage = order.stage;
    let nextStatus: OrderStatus = order.orderStatus;
    let nextProgress = order.progressPercent;
    let nextNote = order.publicStatusNote;

    if (isDraft) {
      nextStage = 'drafting';
      nextProgress = Math.max(nextProgress, 60);
      nextNote =
        opts.note ||
        'Đã có bản thảo (Draft). Quý khách vui lòng kiểm tra tiến độ.';
    } else {
      if (order.paymentStatus === 'fully_paid') {
        nextStage = 'delivered_revision';
        nextStatus = order.orderStatus === 'cancelled' ? 'cancelled' : 'active';
        nextProgress = 100;
        nextNote =
          opts.note ||
          'Đã bàn giao bài hoàn chỉnh. Vui lòng tải xuống các tài liệu đã mở khóa.';
      } else {
        nextStage = 'awaiting_final_payment';
        nextStatus = 'active';
        nextProgress = 95;
        nextNote =
          opts.note ||
          'Đã hoàn thành bài. Quý khách vui lòng kiểm tra và hoàn tất thanh toán để tải toàn bộ tài liệu.';
      }
    }

    try {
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
        effectiveRole === 'staff' ? 'staff' : 'admin'
      );
    } catch (err) {
      await deleteServerFile(uploaded.url).catch(() => undefined);
      throw err;
    }

    await applyServerCleanup();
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
    const urgentCount = activeOrders.filter((o) => isUrgentActiveOrder(o, nowMs)).length;
    const unpaidBalanceCount = orders.filter(
      (o) => o.orderStatus !== 'cancelled' && o.paymentStatus !== 'fully_paid'
    ).length;
    const openRevisionsCount = revisions.filter((r) => r.status !== 'resolved').length;
    const receivable = orders
      .filter((o) => o.orderStatus !== 'cancelled')
      .reduce((acc, o) => acc + Math.max(0, o.totalAmount - o.paidAmount), 0);

    return {
      activeCount: activeOrders.length,
      completedCount,
      urgentCount,
      unpaidBalanceCount,
      openRevisionsCount,
      receivable,
    };
  }, [orders, revisions, nowMs]);

  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      if (filter === 'active' && o.orderStatus !== 'active') return false;
      if (filter === 'completed' && o.orderStatus !== 'completed') return false;
      if (filter === 'urgent') {
        const info = evaluateDeadline(o.deadlineAt, nowMs, o.orderStatus);
        if (info.level !== 'urgent' && info.level !== 'overdue') return false;
      }
      if (filter === 'unpaid_balance') {
        if (o.orderStatus === 'cancelled' || o.paymentStatus === 'fully_paid') {
          return false;
        }
      }
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      const { serviceMeta } = parseOrderServiceAndNotes(o);
      return (
        o.orderCode.toLowerCase().includes(q) ||
        o.subject.toLowerCase().includes(q) ||
        o.topic.toLowerCase().includes(q) ||
        o.clientDisplayName.toLowerCase().includes(q) ||
        (o.assignedStaffName || '').toLowerCase().includes(q) ||
        serviceMeta.label.toLowerCase().includes(q)
      );
    });
  }, [orders, filter, search, nowMs]);

  const hiddenCompletedMatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q || filter === 'completed' || filter === 'all') return 0;
    return orders.filter(
      (o) =>
        o.orderStatus === 'completed' &&
        (o.orderCode.toLowerCase().includes(q) ||
          o.subject.toLowerCase().includes(q) ||
          o.topic.toLowerCase().includes(q) ||
          o.clientDisplayName.toLowerCase().includes(q) ||
          (o.assignedStaffName || '').toLowerCase().includes(q) ||
          parseOrderServiceAndNotes(o).serviceMeta.label.toLowerCase().includes(q))
    ).length;
  }, [orders, filter, search]);

  const existingOrderCodes = useMemo(() => orders.map((o) => o.orderCode), [orders]);

  const assignedOrderCodeSet = useMemo(
    () => new Set(orders.map((o) => o.orderCode)),
    [orders]
  );
  const openRevisions = useMemo(
    () =>
      revisions.filter(
        (r) =>
          r.status !== 'resolved' &&
          (isAdmin || assignedOrderCodeSet.has(r.orderCode))
      ),
    [revisions, isAdmin, assignedOrderCodeSet]
  );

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
    (isAdmin ? newInquiriesCount : 0) + metrics.urgentCount + openRevisions.length;

  const allNavItems: {
    key: AdminTab;
    label: string;
    icon: typeof LayoutList;
    badge?: number;
    adminOnly?: boolean;
    group: string;
  }[] = [
    {
      key: 'orders',
      label: isStaff ? 'Đơn được giao' : 'Đơn hàng',
      icon: LayoutList,
      badge: ordersTabBadge > 0 ? ordersTabBadge : undefined,
      group: 'Vận hành',
    },
    { key: 'calendar', label: 'Lịch Deadline', icon: Calendar, group: 'Vận hành' },
    { key: 'dispatch_room', label: 'Trợ lý tri thức', icon: Bot, group: 'AI & Công cụ' },
    { key: 'ai_writer', label: 'AI Writer Studio', icon: Wand2, group: 'AI & Công cụ' },
    { key: 'grader', label: 'Chấm & Sửa bài (AI)', icon: ClipboardCheck, group: 'AI & Công cụ' },
    { key: 'data_lab', label: 'Prompt khảo sát', icon: BarChart3, group: 'AI & Công cụ' },
    { key: 'humanizer', label: 'Humanize Word (HIX)', icon: FileText, group: 'AI & Công cụ' },
    { key: 'checker', label: 'Check AI & Turnitin', icon: FileCheck2, group: 'AI & Công cụ' },
    { key: 'clients', label: 'Khách hàng (CRM)', icon: Users, adminOnly: true, group: 'Quản trị' },
    { key: 'revenue', label: 'Doanh thu & Công CTV', icon: TrendingUp, adminOnly: true, group: 'Quản trị' },
    { key: 'team', label: 'Nhân sự & Phân quyền', icon: ShieldCheck, adminOnly: true, group: 'Quản trị' },
    { key: 'settings', label: 'Thanh toán & Cảnh báo', icon: CreditCard, adminOnly: true, group: 'Quản trị' },
  ];

  const navItems = allNavItems.filter((item) => !item.adminOnly || isAdmin);

  let roleLabel = 'Admin';
  if (effectiveRole === 'owner') {
    roleLabel = 'Chủ hệ thống';
  } else if (effectiveRole === 'staff') {
    roleLabel = 'Nhân sự';
  }

  return (
    <div className="min-h-screen bg-[#F5F8FE] text-[#0A162E] flex">
      {/* Desktop Collapsible Sidebar (248px expanded / 68px icon rail) */}
      <aside
        className={`hidden md:flex md:flex-col md:fixed md:inset-y-0 bg-white border-r border-[#DCE5FA] shadow-[4px_0_24px_-16px_rgba(11,37,89,0.08)] transition-[width] duration-200 ease-out z-30 ${
          sidebarCollapsed ? 'md:w-[68px]' : 'md:w-[248px]'
        }`}
      >
        <div
          className={`h-14 border-b border-[#E8EFFC] flex items-center ${
            sidebarCollapsed
              ? 'justify-center px-2'
              : 'justify-between gap-2 px-4'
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
            className="btn-press p-1.5 rounded-lg text-slate-500 hover:text-[#1D4ED8] hover:bg-[#EEF4FF] shrink-0"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>
        </div>

        <nav className={`flex-1 overflow-y-auto space-y-1 ${sidebarCollapsed ? 'p-2' : 'p-3'}`}>
          {navItems.map((item, idx) => {
            const Icon = item.icon;
            const active = activeTab === item.key;
            const prevGroup = idx > 0 ? navItems[idx - 1]?.group : null;
            const showGroupHeader = !sidebarCollapsed && item.group !== prevGroup;
            return (
              <div key={item.key}>
                {showGroupHeader && (
                  <div
                    className={`px-3 text-[10px] font-bold uppercase tracking-wider text-slate-400 ${
                      idx === 0 ? 'pt-0.5 pb-1' : 'pt-3 pb-1'
                    }`}
                  >
                    {item.group}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => setActiveTab(item.key)}
                  title={sidebarCollapsed ? item.label : undefined}
                  className={`btn-press relative w-full flex items-center text-[13px] font-semibold rounded-xl whitespace-nowrap transition-colors ${
                    sidebarCollapsed
                      ? 'justify-center p-2.5'
                      : 'justify-between gap-2 px-3 py-2'
                  } ${
                    active
                      ? 'bg-[#EEF4FF] text-[#1D4ED8] shadow-[inset_3px_0_0_0_#1D4ED8]'
                      : 'text-[#36415C] hover:bg-[#F5F8FE] hover:text-[#0B2559]'
                  }`}
                >
                  <span
                    className={`flex items-center min-w-0 ${
                      sidebarCollapsed ? 'justify-center' : 'gap-2.5'
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#1D4ED8]' : 'text-slate-400'}`} />
                    {!sidebarCollapsed && (
                      <span className="truncate">{item.label}</span>
                    )}
                  </span>
                  {item.badge !== undefined &&
                    (sidebarCollapsed ? (
                      <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#DC2626]" />
                    ) : (
                      <span className="rounded-full bg-rose-50 px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-[#DC2626] tabular-nums">
                        {item.badge}
                      </span>
                    ))}
                </button>
              </div>
            );
          })}
        </nav>

        <div
          className={`border-t border-[#E8EFFC] space-y-2 ${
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
                className="btn-press p-2 text-slate-600 bg-[#F5F8FE] hover:bg-[#EEF4FF] hover:text-[#1D4ED8] rounded-lg"
              >
                <ExternalLink className="w-4 h-4" />
              </button>
              {onOpenAccountSettings && (
                <button
                  type="button"
                  onClick={onOpenAccountSettings}
                  title="Cài đặt tài khoản cá nhân"
                  aria-label="Cài đặt tài khoản cá nhân"
                  className="btn-press p-2 text-slate-500 hover:text-[#1D4ED8] hover:bg-[#EEF4FF] rounded-lg"
                >
                  <Settings className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={handleSignOut}
                title={`Đăng xuất (${user.email})`}
                aria-label="Đăng xuất"
                className="btn-press p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onSwitchToClientPortal()}
                className="btn-press w-full px-3 py-2 text-xs font-semibold text-left text-[#0B2559] bg-[#F3F7FE] border border-[#DCE5FA] hover:bg-[#E8F1FE] rounded-xl flex items-center justify-between"
              >
                <span>Xem cổng Khách hàng</span>
                <ExternalLink className="w-3.5 h-3.5 text-[#12489B]" />
              </button>

              <div className="rounded-xl border border-[#E5ECF9] bg-[#F8FAFF] px-2.5 py-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-7 h-7 rounded-lg bg-[#0B2559] text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                    {(userProfile?.displayName || user.displayName || roleLabel).charAt(0).toUpperCase()}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <p className="text-xs font-bold text-[#0A162E] truncate">
                        {userProfile?.displayName || user.displayName || roleLabel}
                      </p>
                      <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-[#E8F1FE] text-[#12489B] shrink-0">
                        {roleLabel}
                      </span>
                    </div>
                    <p className="text-[10.5px] text-slate-500 truncate font-mono">
                      {user.email}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-0.5 shrink-0">
                  {onOpenAccountSettings && (
                    <button
                      type="button"
                      onClick={onOpenAccountSettings}
                      title="Cài đặt tài khoản cá nhân"
                      aria-label="Cài đặt tài khoản cá nhân"
                      className="btn-press p-1.5 text-slate-400 hover:text-[#1D4ED8] hover:bg-white rounded-lg shrink-0"
                    >
                      <Settings className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleSignOut}
                    aria-label="Đăng xuất"
                    className="btn-press p-1.5 text-slate-400 hover:text-rose-600 hover:bg-white rounded-lg shrink-0"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                  </button>
                </div>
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
            className="drawer-panel w-72 max-w-[85vw] h-full bg-white border-r border-zinc-200 p-4 flex flex-col justify-between shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-col min-h-0 flex-1 space-y-3">
              <div className="flex items-center justify-between shrink-0">
                <BrandLogo />
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Đóng menu"
                  className="btn-press p-1.5 text-zinc-500 hover:text-slate-900 rounded-lg"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="flex-1 overflow-y-auto space-y-1 pr-1">
                {navItems.map((item, idx) => {
                  const Icon = item.icon;
                  const active = activeTab === item.key;
                  const prevGroup = idx > 0 ? navItems[idx - 1]?.group : null;
                  const showGroupHeader = item.group !== prevGroup;
                  return (
                    <div key={item.key}>
                      {showGroupHeader && (
                        <div
                          className={`px-3 text-[10px] font-bold uppercase tracking-wider text-slate-400 ${
                            idx === 0 ? 'pt-0.5 pb-1' : 'pt-3 pb-1'
                          }`}
                        >
                          {item.group}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTab(item.key);
                          setMobileMenuOpen(false);
                        }}
                        className={`btn-press w-full flex items-center justify-between gap-2 px-3 py-2 text-sm font-medium rounded-lg ${
                          active
                            ? 'bg-[#EEF4FF] text-[#1D4ED8] font-semibold'
                            : 'text-zinc-600 hover:bg-zinc-50'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <Icon className="w-4 h-4 shrink-0" />
                          <span className="truncate">{item.label}</span>
                        </span>
                        {item.badge !== undefined && (
                          <span className="rounded-full bg-rose-50 px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-[#DC2626] tabular-nums shrink-0">
                            {item.badge}
                          </span>
                        )}
                      </button>
                    </div>
                  );
                })}
              </nav>
            </div>
            <div className="space-y-2 pt-3 border-t border-zinc-100 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onSwitchToClientPortal();
                }}
                className="btn-press w-full px-3 py-2 text-xs font-semibold text-[#0B2559] bg-[#F3F7FE] border border-[#DCE5FA] rounded-lg text-left flex items-center justify-between"
              >
                <span>Xem cổng Khách hàng</span>
                <ExternalLink className="w-3.5 h-3.5 text-[#12489B]" />
              </button>
              {onOpenAccountSettings && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onOpenAccountSettings();
                  }}
                  className="btn-press w-full px-3 py-2 text-xs font-medium text-slate-700 bg-zinc-100 hover:bg-zinc-200 rounded-lg text-left flex items-center gap-2"
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span>Cài đặt tài khoản cá nhân</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  void handleSignOut();
                }}
                className="btn-press w-full px-3 py-2 text-xs font-medium text-[#DC2626] bg-red-50 rounded-lg text-left truncate"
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
          sidebarCollapsed ? 'md:pl-[68px]' : 'md:pl-[248px]'
        }`}
      >
        {/* Translucent Contextual Top Header */}
        <header className="bg-white/90 backdrop-blur-md border-b border-[#DCE5FA] px-5 h-14 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="btn-press md:hidden p-1.5 text-slate-600 hover:bg-[#F3F7FE] rounded-lg"
              aria-label="Mở menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 min-w-0">
              <span className="hidden sm:inline text-xs font-medium text-slate-400">
                AssignMart Điều hành /
              </span>
              <span className="text-sm font-bold text-[#0A162E] truncate">
                {navItems.find((n) => n.key === activeTab)?.label}
              </span>
            </div>
          </div>

          {isAdmin && (
            <button
              type="button"
              onClick={openNewOrder}
              className="btn-press inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-[#0B2559] text-white rounded-xl hover:bg-[#1D4ED8] shadow-[0_4px_12px_rgba(11,37,89,0.18)] whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Tạo đơn mới
            </button>
          )}
        </header>

        <main
          className={`p-4 sm:p-6 w-full mx-auto space-y-6 am-page-enter ${
            activeTab === 'ai_writer' || activeTab === 'dispatch_room'
              ? 'max-w-[1720px]'
              : activeTab === 'grader' ||
                  activeTab === 'data_lab' ||
                  activeTab === 'humanizer' ||
                  activeTab === 'checker'
                ? 'max-w-[1440px]'
                : 'max-w-6xl'
          }`}
        >
          {activeTab === 'orders' && (
            <>
              {/* Elevated Operational KPI Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div className="am-card-hover bg-white border border-[#E5ECF9] rounded-2xl p-4 shadow-[0_6px_20px_-14px_rgba(11,37,89,0.12)] flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium text-slate-500">Đơn đang thực hiện</p>
                    <p className="text-2xl font-bold font-mono tabular-nums text-[#0A162E] mt-1.5">
                      {metrics.activeCount}
                    </p>
                  </div>
                  <span className="w-9 h-9 rounded-xl bg-[#EEF4FF] text-[#1D4ED8] flex items-center justify-center shrink-0">
                    <LayoutList className="w-4 h-4" />
                  </span>
                </div>

                <div className="am-card-hover bg-white border border-[#E5ECF9] rounded-2xl p-4 shadow-[0_6px_20px_-14px_rgba(11,37,89,0.12)] flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium text-slate-500">Sắp hạn (&lt;24h) / Quá hạn</p>
                    <p className="text-2xl font-bold font-mono tabular-nums text-[#DC2626] mt-1.5">
                      {metrics.urgentCount}
                    </p>
                  </div>
                  <span className="w-9 h-9 rounded-xl bg-rose-50 text-[#DC2626] flex items-center justify-center shrink-0">
                    <AlertCircle className="w-4 h-4" />
                  </span>
                </div>

                {isAdmin ? (
                  <>
                    <div className="am-card-hover bg-white border border-[#E5ECF9] rounded-2xl p-4 shadow-[0_6px_20px_-14px_rgba(11,37,89,0.12)] flex items-start justify-between gap-3">
                      <div>
                        <p className="text-xs font-medium text-slate-500">Yêu cầu sửa chưa xong</p>
                        <p className="text-2xl font-bold font-mono tabular-nums text-[#1D4ED8] mt-1.5">
                          {metrics.openRevisionsCount}
                        </p>
                      </div>
                      <span className="w-9 h-9 rounded-xl bg-[#EEF4FF] text-[#1D4ED8] flex items-center justify-center shrink-0">
                        <MessageSquare className="w-4 h-4" />
                      </span>
                    </div>

                    <div className="am-card-hover bg-white border border-[#E5ECF9] rounded-2xl p-4 shadow-[0_6px_20px_-14px_rgba(11,37,89,0.12)] flex items-start justify-between gap-3">
                      <div>
                        <p className="text-xs font-medium text-slate-500">Công nợ cần thu</p>
                        <p className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-[#D97706] mt-1.5 whitespace-nowrap">
                          {formatVnd(metrics.receivable)}
                        </p>
                      </div>
                      <span className="w-9 h-9 rounded-xl bg-amber-50 text-[#D97706] flex items-center justify-center shrink-0">
                        <CreditCard className="w-4 h-4" />
                      </span>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="am-card-hover bg-white border border-[#E5ECF9] rounded-2xl p-4 shadow-[0_6px_20px_-14px_rgba(11,37,89,0.12)] flex items-start justify-between gap-3">
                      <div>
                        <p className="text-xs font-medium text-slate-500">Đơn đã hoàn thành</p>
                        <p className="text-2xl font-bold font-mono tabular-nums text-[#16A34A] mt-1.5">
                          {metrics.completedCount}
                        </p>
                      </div>
                      <span className="w-9 h-9 rounded-xl bg-emerald-50 text-[#16A34A] flex items-center justify-center shrink-0">
                        <Check className="w-4 h-4" />
                      </span>
                    </div>

                    <div className="am-card-hover bg-white border border-[#E5ECF9] rounded-2xl p-4 shadow-[0_6px_20px_-14px_rgba(11,37,89,0.12)] flex items-start justify-between gap-3">
                      <div>
                        <p className="text-xs font-medium text-slate-500">Tổng đơn được phân công</p>
                        <p className="text-2xl font-bold font-mono tabular-nums text-[#1D4ED8] mt-1.5">
                          {orders.length}
                        </p>
                      </div>
                      <span className="w-9 h-9 rounded-xl bg-[#EEF4FF] text-[#1D4ED8] flex items-center justify-center shrink-0">
                        <ClipboardCheck className="w-4 h-4" />
                      </span>
                    </div>
                  </>
                )}
              </div>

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
                  onDelete={(inquiryId, attachments) =>
                    deleteOrderInquiry(inquiryId, attachments, orders)
                  }
                  onToast={onToast}
                />
              )}

              {/* Open Revision Alerts (Admin & Assigned Staff) */}
              {openRevisions.length > 0 && (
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
                    aria-label="Tìm kiếm đơn hàng"
                    className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-zinc-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#12489B]/20 focus:border-[#12489B]"
                  />
                </div>

                <div className="flex items-center gap-1 p-1 bg-zinc-100 rounded-lg overflow-x-auto">
                  {(
                    [
                      ['active', 'Đang làm', metrics.activeCount],
                      ['urgent', 'Gấp <24h', metrics.urgentCount],
                      ...(isAdmin
                        ? ([
                            ['unpaid_balance', 'Còn công nợ', metrics.unpaidBalanceCount],
                          ] as const)
                        : []),
                      ['completed', 'Đã hoàn thành', metrics.completedCount],
                      ['all', 'Tất cả', orders.length],
                    ] as const
                  ).map(([key, label, count]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setFilter(key)}
                      className={`btn-press inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                        filter === key
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-zinc-600 hover:text-slate-900'
                      }`}
                    >
                      <span>{label}</span>
                      <span
                        className={`text-[10px] font-mono tabular-nums px-1.5 py-0.2 rounded-full ${
                          filter === key
                            ? key === 'completed'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-blue-50 text-[#12489B]'
                            : 'bg-zinc-200/80 text-zinc-600'
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {hiddenCompletedMatches > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2 text-xs text-emerald-900">
                  <span>
                    Có <strong>{hiddenCompletedMatches}</strong> đơn khớp từ khóa nằm trong danh sách{' '}
                    <strong>Đã hoàn thành</strong>.
                  </span>
                  <button
                    type="button"
                    onClick={() => setFilter('completed')}
                    className="font-semibold text-emerald-700 hover:underline"
                  >
                    Xem danh sách Đã hoàn thành →
                  </button>
                </div>
              )}

              {/* Orders Data Grid */}
              <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
                {dataLoading ? (
                  <div className="p-6 space-y-3">
                    {[1, 2, 3].map((i) => (
                      <div key={i} className="h-12 bg-zinc-100 rounded-lg animate-pulse" />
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
                          <th className="py-3 px-4">Deadline</th>
                          <th className="py-3 px-4">Tiến độ</th>
                          {isAdmin && <th className="py-3 px-4 text-right">Công nợ (VNĐ)</th>}
                          <th className="py-3 px-4 text-right">Thao tác</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100">
                        {filteredOrders.map((ord) => {
                          const { serviceMeta } = parseOrderServiceAndNotes(ord);
                          const rem = Math.max(0, ord.totalAmount - ord.paidAmount);
                          const isCopied = copiedOrderCode === ord.orderCode;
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
                                {ord.orderStatus === 'completed' &&
                                  ord.paymentStatus === 'fully_paid' && (
                                    <span className="mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-100 border border-zinc-200 text-[10px] font-medium text-zinc-600">
                                      <Lock className="w-2.5 h-2.5 text-zinc-500" />
                                      Đã khóa tra cứu
                                    </span>
                                  )}
                              </td>

                              <td className="py-3 px-4 max-w-xs">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span
                                    className={`shrink-0 px-1.5 py-0.5 text-[10px] font-semibold rounded border ${serviceMeta.badgeClass}`}
                                  >
                                    {serviceMeta.shortLabel}
                                  </span>
                                  <p className="font-medium text-slate-900 truncate">
                                    {ord.topic}
                                  </p>
                                </div>
                                <p className="text-xs text-zinc-500 truncate mt-0.5">
                                  {ord.clientDisplayName} · {ord.subject}
                                  {ord.wordCount > 0 && (
                                    <>
                                      {' · '}
                                      <span className="font-mono tabular-nums">
                                        {ord.wordCount.toLocaleString('vi-VN')}w
                                      </span>
                                    </>
                                  )}
                                </p>
                                {ord.assignedStaffName && (
                                  <p className="text-[11px] text-[#12489B] font-medium mt-0.5 truncate">
                                    Phụ trách: {ord.assignedStaffName}
                                  </p>
                                )}
                              </td>

                              <td className="py-3 px-4 whitespace-nowrap">
                                <DeadlineBadge
                                  deadlineAt={ord.deadlineAt}
                                  nowMs={nowMs}
                                  orderStatus={ord.orderStatus}
                                  compact
                                />
                              </td>

                              <td className="py-3 px-4 min-w-[160px]">
                                <AdminOrderProgress order={ord} />
                              </td>

                              {isAdmin && (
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
              orders={orders}
              nowMs={nowMs}
              onSelectOrder={openEditOrder}
            />
          )}

          {visitedHeavyTabs.has('ai_writer') && (
            <div
              className={activeTab === 'ai_writer' ? 'block' : 'hidden'}
              aria-hidden={activeTab !== 'ai_writer'}
            >
              <Suspense
                fallback={
                  <div className="bg-white border border-zinc-200 rounded-2xl p-12 flex items-center justify-center">
                    <div className="w-6 h-6 rounded-full border-2 border-zinc-200 border-t-[#12489B] animate-spin" />
                  </div>
                }
              >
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
                      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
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
              </Suspense>
            </div>
          )}

          {visitedHeavyTabs.has('dispatch_room') && (
            <div
              className={activeTab === 'dispatch_room' ? 'block' : 'hidden'}
              aria-hidden={activeTab !== 'dispatch_room'}
            >
              <Suspense
                fallback={
                  <div className="bg-white border border-zinc-200 rounded-2xl p-12 flex items-center justify-center">
                    <div className="w-6 h-6 rounded-full border-2 border-zinc-200 border-t-[#12489B] animate-spin" />
                  </div>
                }
              >
                {effectiveRole === 'owner' && <Assistant key={user?.uid} />}
              <details className="mt-5" onToggle={e=>{if(e.currentTarget.open)setShowLegacy(true)}}><summary className="cursor-pointer">Công cụ nghiệp vụ và lịch sử điều phối</summary>{showLegacy && (isAdmin ? <Office clients={clients} orders={orders} go={setActiveTab}>
                  <DispatchRoomView
                  orders={orders}
                  onOpenDataLab={() => setActiveTab('data_lab')}
                  onOpenAiWriter={() => setActiveTab('ai_writer')}
                  onToast={onToast}
                />
                </Office> : (<DispatchRoomView
                  orders={orders}
                  onOpenDataLab={() => setActiveTab('data_lab')}
                  onOpenAiWriter={() => setActiveTab('ai_writer')}
                  onToast={onToast}
                />))}</details>
              </Suspense>
            </div>
          )}

          {visitedHeavyTabs.has('grader') && (
            <div
              className={activeTab === 'grader' ? 'block' : 'hidden'}
              aria-hidden={activeTab !== 'grader'}
            >
              <Suspense
                fallback={
                  <div className="bg-white border border-zinc-200 rounded-2xl p-12 flex items-center justify-center">
                    <div className="w-6 h-6 rounded-full border-2 border-zinc-200 border-t-[#12489B] animate-spin" />
                  </div>
                }
              >
                <PaperGraderReviserView onToast={onToast} />
              </Suspense>
            </div>
          )}

          {visitedHeavyTabs.has('data_lab') && (
            <div
              className={activeTab === 'data_lab' ? 'block' : 'hidden'}
              aria-hidden={activeTab !== 'data_lab'}
            >
              <Suspense
                fallback={
                  <div className="bg-white border border-zinc-200 rounded-2xl p-12 flex items-center justify-center">
                    <div className="w-6 h-6 rounded-full border-2 border-zinc-200 border-t-[#12489B] animate-spin" />
                  </div>
                }
              >
                <DataLabView />
              </Suspense>
            </div>
          )}

          {visitedHeavyTabs.has('humanizer') && (
            <div
              className={activeTab === 'humanizer' ? 'block' : 'hidden'}
              aria-hidden={activeTab !== 'humanizer'}
            >
              <Suspense
                fallback={
                  <div className="bg-white border border-zinc-200 rounded-2xl p-12 flex items-center justify-center">
                    <div className="w-6 h-6 rounded-full border-2 border-zinc-200 border-t-[#12489B] animate-spin" />
                  </div>
                }
              >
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
              </Suspense>
            </div>
          )}

          {visitedHeavyTabs.has('checker') && (
            <div
              className={activeTab === 'checker' ? 'block' : 'hidden'}
              aria-hidden={activeTab !== 'checker'}
            >
              <Suspense
                fallback={
                  <div className="bg-white border border-zinc-200 rounded-2xl p-12 flex items-center justify-center">
                    <div className="w-6 h-6 rounded-full border-2 border-zinc-200 border-t-[#12489B] animate-spin" />
                  </div>
                }
              >
                <ClientIntegrityCheckerView
                  currentUser={user}
                  userProfile={userProfile}
                  isAdminTab
                  onToast={onToast}
                />
              </Suspense>
            </div>
          )}

          <Suspense
            fallback={
              <div className="bg-white border border-zinc-200 rounded-2xl p-12 flex items-center justify-center">
                <div className="w-6 h-6 rounded-full border-2 border-zinc-200 border-t-[#12489B] animate-spin" />
              </div>
            }
          >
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
              currentUserRole={effectiveRole || 'admin'}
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
