import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  FileText,
  Lock,
  Plus,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import {
  deleteOrder,
  deleteServerFile,
  saveClient,
  saveOrder,
  subscribeOrderRevisions,
  updateRevisionStatus,
  uploadFileToServer,
} from '../../services/firestoreService';
import {
  ZaloTemplateType,
  buildClientZaloMessage,
  computePaymentStatus,
  copyTextToClipboard,
  encodeOrderInternalNotes,
  generateOrderCode,
  getOrderServiceMeta,
  getSafeExternalUrl,
  inferOrderServiceKeyFromText,
  normalizeOrderCode,
  parseOrderServiceAndNotes,
} from '../../lib/utils';
import {
  AttachmentCategory,
  AttachmentItem,
  BankSettings,
  CitationStyle,
  CLIENT_TIERS,
  ClientRecord,
  ClientTier,
  FIELD_LIMITS,
  ORDER_SERVICE_OPTIONS,
  ORDER_STAGES,
  OrderInquiry,
  OrderRecord,
  OrderServiceKey,
  OrderStage,
  OrderStatus,
  RevisionRequest,
  StaffPayoutStatus,
  UserProfile,
  UserRole,
} from '../../types/domain';
import { DeadlineBadge } from '../shared/DeadlineBadge';
import { PdfPreviewModal } from '../shared/PdfPreviewModal';
import { OrderAttachmentsTab } from './order/OrderAttachmentsTab';
import { OrderFinanceSidebar } from './order/OrderFinanceSidebar';
import { OrderRevisionsTab } from './order/OrderRevisionsTab';
import { getOrderWorkspaceCloseDecision, hasUnsentRevisionReplies } from './orderWorkspaceClose';

interface OrderWorkspaceModalProps {
  isOpen: boolean;
  editingOrder: OrderRecord | null;
  prefillInquiry?: OrderInquiry | null;
  clients: ClientRecord[];
  teamMembers?: UserProfile[];
  userRole?: UserRole;
  editorDisplayName?: string;
  existingOrderCodes: string[];
  bankSettings: BankSettings;
  nowMs: number;
  onClose: () => void;
  onOrderCreatedFromInquiry?: (inquiryId: string, orderCode: string) => void;
  onOpenWordHumanizer?: (orderCode: string) => void;
  onOpenAiWriter?: (orderCode: string) => void;
  onToast: (msg: string) => void;
}

function toDatetimeLocal(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export function OrderWorkspaceModal({
  isOpen,
  editingOrder,
  prefillInquiry = null,
  clients,
  teamMembers = [],
  userRole = 'admin',
  editorDisplayName = 'Admin',
  existingOrderCodes,
  bankSettings,
  nowMs,
  onClose,
  onOrderCreatedFromInquiry,
  onOpenWordHumanizer,
  onOpenAiWriter,
  onToast,
}: OrderWorkspaceModalProps) {
  const isStaffMode = userRole === 'staff';
  const [activeTab, setActiveTab] = useState<'details' | 'files' | 'chat_revisions'>('details');

  // Form states
  const [orderCode, setOrderCode] = useState('');
  const [clientId, setClientId] = useState('');
  const [assignedStaffUid, setAssignedStaffUid] = useState('');
  const [assignedStaffName, setAssignedStaffName] = useState('');
  const [showNewClientInline, setShowNewClientInline] = useState(false);
  const [newClientName, setNewClientName] = useState('');
  const [newClientZalo, setNewClientZalo] = useState('');
  const [newClientSocialLink, setNewClientSocialLink] = useState('');
  const [newClientSchool, setNewClientSchool] = useState('');
  const [newClientMajor, setNewClientMajor] = useState('');
  const [newClientTier, setNewClientTier] = useState<ClientTier>('new');

  const [serviceType, setServiceType] = useState<OrderServiceKey>('writing');
  const [showMoreClientMeta, setShowMoreClientMeta] = useState(false);
  const [showAdvancedFields, setShowAdvancedFields] = useState(false);

  const [subject, setSubject] = useState('');
  const [topic, setTopic] = useState('');
  const [wordCount, setWordCount] = useState(2000);
  const [citationStyle, setCitationStyle] = useState<CitationStyle>('Other');
  const [deadlineLocal, setDeadlineLocal] = useState('');
  const [outlineAndInstructions, setOutlineAndInstructions] = useState('');
  const [rubricNotes, setRubricNotes] = useState('');

  const [stage, setStage] = useState<OrderStage>('quoted');
  const [progressPercent, setProgressPercent] = useState(10);
  const [publicStatusNote, setPublicStatusNote] = useState('');
  const [internalNotes, setInternalNotes] = useState('');
  const [orderStatus, setOrderStatus] = useState<OrderStatus>('active');

  const [totalAmount, setTotalAmount] = useState(1000000);
  const [depositAmount, setDepositAmount] = useState(500000);
  const [paidAmount, setPaidAmount] = useState(0);
  const [staffPayoutAmount, setStaffPayoutAmount] = useState(0);
  const [staffPayoutStatus, setStaffPayoutStatus] = useState<StaffPayoutStatus>('unpaid');
  const [staffPayoutPaidAt, setStaffPayoutPaidAt] = useState('');
  const [copiedZaloTpl, setCopiedZaloTpl] = useState<ZaloTemplateType | ''>('');

  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [attCategory, setAttCategory] = useState<AttachmentCategory>('brief');
  const [attLocked, setAttLocked] = useState(false);
  const [attAllowClearPreview, setAttAllowClearPreview] = useState(false);
  const [attPreviewPages, setAttPreviewPages] = useState(2);
  const [attTurnitinScorePage, setAttTurnitinScorePage] = useState(1);
  const [externalUrl, setExternalUrl] = useState('');
  const [externalName, setExternalName] = useState('');
  const [uploadingFile, setUploadingFile] = useState(false);

  const [revisions, setRevisions] = useState<RevisionRequest[]>([]);
  const [revReplies, setRevReplies] = useState<Record<string, string>>({});
  const [updatingRevId, setUpdatingRevId] = useState<string | null>(null);
  const [confirmUnsentRevSave, setConfirmUnsentRevSave] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [discardRequest, setDiscardRequest] = useState<{ afterClose?: () => void } | null>(null);
  const [closing, setClosing] = useState(false);
  const [pendingDeleteUrls, setPendingDeleteUrls] = useState<string[]>([]);
  const [unsavedUploadedUrls, setUnsavedUploadedUrls] = useState<string[]>([]);
  const [previewAtt, setPreviewAtt] = useState<AttachmentItem | null>(null);
  const initializedSessionRef = useRef<string>('');
  const initialInquiryUrlsRef = useRef<Set<string>>(new Set());
  const copyTimerRef = useRef<number | null>(null);
  const zaloCopyTimerRef = useRef<number | null>(null);
  const dirtyRef = useRef(false);
  const closingRef = useRef(false);
  const continueEditingRef = useRef<HTMLButtonElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      if (zaloCopyTimerRef.current !== null) {
        window.clearTimeout(zaloCopyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isOpen) {
      initializedSessionRef.current = '';
      initialInquiryUrlsRef.current = new Set();
      setConfirmDelete(false);
      setDiscardRequest(null);
      setConfirmUnsentRevSave(false);
      setPendingDeleteUrls([]);
      setUnsavedUploadedUrls([]);
      setRevReplies({});
      return;
    }

    const sessionKey = editingOrder
      ? editingOrder.id
      : prefillInquiry
      ? `inq_${prefillInquiry.id}`
      : '__new__';
    if (initializedSessionRef.current === sessionKey) {
      return;
    }
    initializedSessionRef.current = sessionKey;
    dirtyRef.current = false;
    setDiscardRequest(null);
    setRevReplies({});
    initialInquiryUrlsRef.current = new Set(
      (!editingOrder && prefillInquiry?.attachments
        ? prefillInquiry.attachments.map((a) => a.fileIdOrUrl)
        : [])
    );

    setActiveTab('details');
    setConfirmDelete(false);
    setConfirmUnsentRevSave(false);
    setPendingDeleteUrls([]);
    setUnsavedUploadedUrls([]);
    setAttAllowClearPreview(false);
    setAttCategory('final');
    setAttLocked(true);
    const existingPreviewAtt = editingOrder?.attachments?.find(
      (a) =>
        !a.isBackup &&
        a.isPaymentLocked &&
        (a.category === 'final' || a.category === 'draft') &&
        typeof a.previewMaxPages === 'number' &&
        a.previewMaxPages >= 1 &&
        a.previewMaxPages < 999
    );
    setAttPreviewPages(
      existingPreviewAtt
        ? Math.min(20, Math.max(1, existingPreviewAtt.previewMaxPages))
        : 2
    );
    setAttTurnitinScorePage(1);
    setExternalUrl('');
    setExternalName('');

    if (editingOrder) {
      const parsedMeta = parseOrderServiceAndNotes(editingOrder);
      setOrderCode(editingOrder.orderCode);
      setClientId(editingOrder.clientId);
      setAssignedStaffUid(editingOrder.assignedStaffUid || '');
      setAssignedStaffName(editingOrder.assignedStaffName || '');
      setServiceType(parsedMeta.serviceType);
      setSubject(editingOrder.subject);
      setTopic(editingOrder.topic);
      setWordCount(editingOrder.wordCount);
      setCitationStyle(editingOrder.citationStyle || 'Other');
      setDeadlineLocal(toDatetimeLocal(editingOrder.deadlineAt));
      setOutlineAndInstructions(editingOrder.outlineAndInstructions || '');
      setRubricNotes(editingOrder.rubricNotes || '');
      setStage(editingOrder.stage);
      setProgressPercent(editingOrder.progressPercent);
      setPublicStatusNote(editingOrder.publicStatusNote || '');
      setInternalNotes(parsedMeta.cleanNotes);
      setOrderStatus(editingOrder.orderStatus);
      setTotalAmount(editingOrder.totalAmount);
      setDepositAmount(editingOrder.depositAmount);
      setPaidAmount(editingOrder.paidAmount);
      setStaffPayoutAmount(editingOrder.staffPayoutAmount || 0);
      setStaffPayoutStatus(editingOrder.staffPayoutStatus === 'paid' ? 'paid' : 'unpaid');
      setStaffPayoutPaidAt(editingOrder.staffPayoutPaidAt || '');
      setAttachments(editingOrder.attachments || []);
      setShowNewClientInline(false);
      setShowMoreClientMeta(false);
      setShowAdvancedFields(
        Boolean(
          editingOrder.rubricNotes?.trim() ||
            editingOrder.publicStatusNote?.trim() ||
            parsedMeta.cleanNotes.trim()
        )
      );
    } else if (prefillInquiry) {
      const contactLower = prefillInquiry.contactInfo.trim().toLowerCase();
      const matchedClient = clients.find(
        (c) =>
          (c.zaloNumber && c.zaloNumber.trim().toLowerCase() === contactLower) ||
          (c.socialLink && c.socialLink.trim().toLowerCase() === contactLower)
      );
      setOrderCode(generateOrderCode(existingOrderCodes));
      if (matchedClient) {
        setClientId(matchedClient.id);
        setShowNewClientInline(false);
        setNewClientName('');
        setNewClientZalo('');
        setNewClientSocialLink('');
      } else {
        setClientId('');
        setShowNewClientInline(true);
        setNewClientName(prefillInquiry.customerName);
        const trimmedContact = prefillInquiry.contactInfo.trim();
        if (/^https?:\/\//i.test(trimmedContact)) {
          setNewClientZalo('');
          setNewClientSocialLink(trimmedContact.slice(0, FIELD_LIMITS.socialLinkMax));
        } else {
          setNewClientZalo(trimmedContact.slice(0, FIELD_LIMITS.zaloMax));
          setNewClientSocialLink('');
        }
      }
      setAssignedStaffUid('');
      setAssignedStaffName('');
      setNewClientSchool('');
      setNewClientMajor('');
      setNewClientTier('new');
      const inferredSvc = inferOrderServiceKeyFromText(prefillInquiry.serviceType);
      setServiceType(inferredSvc);
      setSubject(prefillInquiry.subject);
      setTopic(prefillInquiry.topic);
      setWordCount(
        prefillInquiry.wordCount || (getOrderServiceMeta(inferredSvc).requiresWordCount ? 2000 : 0)
      );
      setCitationStyle('Other');
      setDeadlineLocal(
        toDatetimeLocal(
          prefillInquiry.deadlineAt > Date.now()
            ? prefillInquiry.deadlineAt
            : Date.now() + 3 * 24 * 60 * 60 * 1000
        )
      );
      setOutlineAndInstructions(
        [
          `Dịch vụ đăng ký: ${prefillInquiry.serviceType}`,
          prefillInquiry.notes ? `Ghi chú khách hàng:\n${prefillInquiry.notes}` : '',
        ]
          .filter(Boolean)
          .join('\n\n')
      );
      setRubricNotes('');
      setStage('quoted');
      setProgressPercent(10);
      setPublicStatusNote('');
      setInternalNotes(
        `Tạo từ phiếu đăng ký #${prefillInquiry.inquiryCode} · Liên hệ: ${prefillInquiry.contactInfo}`
      );
      setOrderStatus('active');
      setTotalAmount(1000000);
      setDepositAmount(500000);
      setPaidAmount(0);
      setStaffPayoutAmount(0);
      setStaffPayoutStatus('unpaid');
      setStaffPayoutPaidAt('');
      setAttachments(prefillInquiry.attachments || []);
      setShowMoreClientMeta(false);
      setShowAdvancedFields(false);
    } else {
      setOrderCode(generateOrderCode(existingOrderCodes));
      setClientId(clients[0]?.id || '');
      setAssignedStaffUid('');
      setAssignedStaffName('');
      setShowNewClientInline(clients.length === 0);
      setNewClientName('');
      setNewClientZalo('');
      setNewClientSocialLink('');
      setNewClientSchool('');
      setNewClientMajor('');
      setNewClientTier('new');
      setServiceType('writing');
      setSubject('');
      setTopic('');
      setWordCount(2000);
      setCitationStyle('Other');
      setDeadlineLocal(toDatetimeLocal(Date.now() + 4 * 24 * 60 * 60 * 1000));
      setOutlineAndInstructions('');
      setRubricNotes('');
      setStage('quoted');
      setProgressPercent(10);
      setPublicStatusNote('');
      setInternalNotes('');
      setOrderStatus('active');
      setTotalAmount(1000000);
      setDepositAmount(500000);
      setPaidAmount(0);
      setStaffPayoutAmount(0);
      setStaffPayoutStatus('unpaid');
      setStaffPayoutPaidAt('');
      setAttachments([]);
      setShowMoreClientMeta(false);
      setShowAdvancedFields(false);
    }
  }, [isOpen, editingOrder, prefillInquiry, clients, existingOrderCodes]);

  useEffect(() => {
    if (!isOpen || !editingOrder) {
      setRevisions([]);
      return;
    }
    const unsub = subscribeOrderRevisions(editingOrder.orderCode, (list) => {
      setRevisions(list);
    });
    return () => unsub();
  }, [isOpen, editingOrder]);

  useEffect(() => {
    if (attCategory === 'turnitin') {
      setAttLocked(true);
    }
  }, [attCategory]);

  const closeBusy = saving || uploadingFile || updatingRevId !== null || closing;
  const unsentRevisionReply = hasUnsentRevisionReplies(revisions, revReplies);
  const forceCloseModal = useCallback(async (afterClose?: () => void) => {
    if (closeBusy || closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    if (unsavedUploadedUrls.length > 0) {
      await Promise.allSettled(unsavedUploadedUrls.map((u) => deleteServerFile(u)));
      setUnsavedUploadedUrls([]);
    }
    dirtyRef.current = false;
    setDiscardRequest(null);
    onClose();
    closingRef.current = false;
    setClosing(false);
    afterClose?.();
  }, [closeBusy, onClose, unsavedUploadedUrls]);

  const requestClose = useCallback((afterClose?: () => void) => {
    const decision = getOrderWorkspaceCloseDecision({
      dirty: dirtyRef.current || unsentRevisionReply || Boolean(externalUrl.trim() || externalName.trim()),
      busy: closeBusy || closingRef.current,
      previewOpen: Boolean(previewAtt),
    });
    if (decision === 'confirm') {
      restoreFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setDiscardRequest({ afterClose });
    } else if (decision === 'close') {
      void forceCloseModal(afterClose);
    }
  }, [closeBusy, externalName, externalUrl, forceCloseModal, previewAtt, unsentRevisionReply]);

  const cancelDiscard = useCallback(() => {
    if (closingRef.current) return;
    setDiscardRequest(null);
  }, []);

  useEffect(() => {
    if (discardRequest) {
      continueEditingRef.current?.focus();
    } else if (isOpen) {
      restoreFocusRef.current?.focus();
      restoreFocusRef.current = null;
    } else {
      restoreFocusRef.current = null;
    }
  }, [discardRequest, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !previewAtt) {
        if (discardRequest) cancelDiscard();
        else requestClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cancelDiscard, discardRequest, isOpen, previewAtt, requestClose]);

  if (!isOpen) return null;

  const paymentStatus = computePaymentStatus(totalAmount, paidAmount);
  const openRevisionsCount = revisions.filter((r) => r.status !== 'resolved').length;

  const handleStageSelect = (newStage: OrderStage) => {
    dirtyRef.current = true;
    setStage(newStage);
    const meta = ORDER_STAGES.find((s) => s.key === newStage);
    if (meta && progressPercent < meta.defaultPercent) {
      setProgressPercent(meta.defaultPercent);
    }
  };

  const handleUploadAttachment = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (closeBusy || closingRef.current) return;
    const file = e.target.files?.[0];
    if (!file) return;
    if (attachments.length >= FIELD_LIMITS.attachmentsMax) {
      onToast(`Tối đa ${FIELD_LIMITS.attachmentsMax} tệp cho mỗi đơn.`);
      return;
    }
    setUploadingFile(true);
    try {
      const effectiveAttLocked = attCategory === 'turnitin' ? true : attLocked;
      const shouldLock =
        (attCategory === 'draft' ||
          attCategory === 'final' ||
          attCategory === 'turnitin') &&
        effectiveAttLocked;
      const previewPages =
        attCategory === 'turnitin'
          ? 3
          : shouldLock && !(attAllowClearPreview && !isStaffMode)
            ? Math.min(20, Math.max(1, attPreviewPages))
            : 999;
      const scorePage =
        attCategory === 'turnitin' ? Math.max(1, attTurnitinScorePage) : undefined;
      const uploaded = await uploadFileToServer(file, {
        isLocked: shouldLock && paymentStatus !== 'fully_paid',
        category: attCategory,
        previewMaxPages: previewPages,
        turnitinScorePage: scorePage,
        orderCode: normalizeOrderCode(orderCode) || undefined,
        versionRole:
          attCategory === 'draft' || attCategory === 'final'
            ? 'latest'
            : 'attachment',
      });
      const item: AttachmentItem = {
        id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: uploaded.fileName.slice(0, 240),
        category: attCategory,
        sourceType: 'upload',
        fileIdOrUrl: uploaded.url.slice(0, 1000),
        mimeType: uploaded.mimeType,
        sizeBytes: uploaded.sizeBytes,
        isPaymentLocked: shouldLock,
        previewMaxPages: previewPages,
        ...(scorePage !== undefined ? { turnitinScorePage: scorePage } : {}),
        uploadedAt: new Date().toISOString(),
        isBackup: false,
        ...(uploaded.r2Key ? { r2Key: uploaded.r2Key } : {}),
      };
      if (attCategory === 'draft' || attCategory === 'final') {
        const nowIso = new Date().toISOString();
        const purgedUrls: string[] = [];
        setAttachments((prev) => {
          const others = prev.filter((a) => a.category !== attCategory);
          const sameCat = prev.filter((a) => a.category === attCategory);
          const activeSame = sameCat
            .filter((a) => !a.isBackup)
            .sort(
              (a, b) =>
                new Date(b.uploadedAt || 0).getTime() -
                new Date(a.uploadedAt || 0).getTime()
            );
          const oldBackups = sameCat.filter((a) => Boolean(a.isBackup));
          const prevLatest = activeSame[0] || null;
          const toPurge = [...oldBackups, ...activeSame.slice(1)];
          toPurge.forEach((p) => {
            if (
              p.sourceType === 'upload' &&
              p.fileIdOrUrl.startsWith('/api/files/') &&
              !initialInquiryUrlsRef.current.has(p.fileIdOrUrl)
            ) {
              purgedUrls.push(p.fileIdOrUrl);
            }
          });
          const demoted = prevLatest
            ? [{ ...prevLatest, isBackup: true, replacedAt: nowIso }]
            : [];
          return [...others, item, ...demoted];
        });
        if (purgedUrls.length > 0) {
          setPendingDeleteUrls((prev) => [...prev, ...purgedUrls]);
        }
      } else {
        setAttachments((prev) => [...prev, item]);
      }
      setUnsavedUploadedUrls((prev) => [...prev, uploaded.url]);
      dirtyRef.current = true;
      onToast('Đã tải tệp lên thành công.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Tải tệp thất bại.');
    } finally {
      setUploadingFile(false);
      e.target.value = '';
    }
  };

  const handleAddExternalUrl = () => {
    if (!externalUrl.trim()) return;
    const safeUrl = getSafeExternalUrl(externalUrl);
    if (!safeUrl || (!safeUrl.startsWith('http://') && !safeUrl.startsWith('https://'))) {
      onToast('Liên kết ngoài không hợp lệ. Chỉ chấp nhận đường dẫn http:// hoặc https://.');
      return;
    }
    if (attachments.length >= FIELD_LIMITS.attachmentsMax) {
      onToast(`Tối đa ${FIELD_LIMITS.attachmentsMax} tệp cho mỗi đơn.`);
      return;
    }
    const effectiveAttLocked = attCategory === 'turnitin' ? true : attLocked;
    const shouldLock =
      (attCategory === 'draft' ||
        attCategory === 'final' ||
        attCategory === 'turnitin') &&
      effectiveAttLocked;
    const item: AttachmentItem = {
      id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: (externalName.trim() || safeUrl).slice(0, 240),
      category: attCategory,
      sourceType: 'url',
      fileIdOrUrl: safeUrl.slice(0, 1000),
      mimeType: 'text/uri-list',
      sizeBytes: 0,
      isPaymentLocked: shouldLock,
      previewMaxPages:
        attCategory === 'turnitin'
          ? 3
          : shouldLock && !(attAllowClearPreview && !isStaffMode)
            ? Math.min(20, Math.max(1, attPreviewPages))
            : 999,
      ...(attCategory === 'turnitin'
        ? { turnitinScorePage: Math.max(1, attTurnitinScorePage) }
        : {}),
      uploadedAt: new Date().toISOString(),
    };
    setAttachments((prev) => [...prev, item]);
    dirtyRef.current = true;
    setExternalUrl('');
    setExternalName('');
    onToast('Đã thêm liên kết tài liệu.');
  };

  const handleRemoveAttachment = (att: AttachmentItem) => {
    if (isStaffMode && att.isPaymentLocked) {
      onToast('Chỉ Admin mới có quyền xóa tài liệu đang khóa thanh toán.');
      return;
    }
    setAttachments((prev) => prev.filter((a) => a.id !== att.id));
    dirtyRef.current = true;
    if (
      att.sourceType === 'upload' &&
      att.fileIdOrUrl.startsWith('/api/files/') &&
      !initialInquiryUrlsRef.current.has(att.fileIdOrUrl)
    ) {
      setPendingDeleteUrls((prev) => [...prev, att.fileIdOrUrl]);
    }
  };

  const handleToggleLock = (attId: string) => {
    dirtyRef.current = true;
    setAttachments((prev) =>
      prev.map((a) => {
        if (a.id !== attId) return a;
        if (isStaffMode && a.isPaymentLocked) {
          onToast('Chỉ Admin mới có quyền mở khóa tải xuống.');
          return a;
        }
        if (isStaffMode && a.category === 'brief') {
          onToast('Tài liệu đề bài (brief) luôn mở để tra cứu.');
          return a;
        }
        return { ...a, isPaymentLocked: !a.isPaymentLocked };
      })
    );
  };

  const handleChangeDefaultPreviewPages = (pages: number) => {
    dirtyRef.current = true;
    const clamped = Math.min(20, Math.max(1, Math.round(pages) || 1));
    setAttPreviewPages(clamped);
    setAttachments((prev) =>
      prev.map((a) => {
        if (
          !a.isBackup &&
          a.isPaymentLocked &&
          (a.category === 'draft' || a.category === 'final') &&
          (a.previewMaxPages || 2) < 999
        ) {
          return { ...a, previewMaxPages: clamped };
        }
        return a;
      })
    );
  };

  const handleChangeAttachmentPreviewPages = (attId: string, pages: number) => {
    dirtyRef.current = true;
    const clamped = Math.min(20, Math.max(1, Math.round(pages) || 1));
    setAttachments((prev) =>
      prev.map((a) => (a.id === attId ? { ...a, previewMaxPages: clamped } : a))
    );
    setAttPreviewPages(clamped);
  };

  const handleToggleClearPreview = (attId: string) => {
    if (isStaffMode) {
      onToast('Chỉ Admin mới có quyền cho phép xem rõ toàn bộ bản nháp.');
      return;
    }
    const fallbackPages = Math.min(20, Math.max(1, attPreviewPages || 2));
    dirtyRef.current = true;
    setAttachments((prev) =>
      prev.map((a) => {
        if (a.id !== attId) return a;
        const currentlyClear = (a.previewMaxPages || 2) >= 999;
        return {
          ...a,
          previewMaxPages: currentlyClear ? fallbackPages : 999,
        };
      })
    );
  };

  const handleSave = async (e?: React.FormEvent, bypassUnsentRevWarning = false) => {
    e?.preventDefault();
    if (closeBusy || closingRef.current) return;
    const normCode = normalizeOrderCode(orderCode).slice(0, 32);
    if (!normCode || normCode.length < 4) {
      setActiveTab('details');
      onToast('Mã đơn hàng phải có ít nhất 4 ký tự (chữ in hoa, số, dấu -).');
      return;
    }
    const activeServiceMeta = getOrderServiceMeta(serviceType);
    const requiresExplicitSubject = serviceType === 'writing' || serviceType === 'thesis';
    if (!topic.trim() || (requiresExplicitSubject && !subject.trim())) {
      setActiveTab('details');
      onToast(
        requiresExplicitSubject
          ? 'Vui lòng nhập Tên môn học và Chủ đề.'
          : 'Vui lòng nhập Chủ đề / Yêu cầu đơn hàng.'
      );
      return;
    }
    const resolvedSubject = (
      subject.trim() || activeServiceMeta.defaultSubject
    ).slice(0, FIELD_LIMITS.subjectMax);

    if (unsentRevisionReply && !bypassUnsentRevWarning) {
      setConfirmUnsentRevSave(true);
      return;
    }
    setConfirmUnsentRevSave(false);

    setSaving(true);
    try {
      let resolvedClientId = clientId;
      let resolvedClientName =
        clients.find((c) => c.id === clientId)?.displayName ||
        (clientId === editingOrder?.clientId || !clientId
          ? editingOrder?.clientDisplayName
          : '') ||
        '';

      if (!isStaffMode) {
        if (showNewClientInline) {
          if (!newClientName.trim()) {
            setActiveTab('details');
            onToast('Vui lòng nhập tên khách hàng mới.');
            setSaving(false);
            return;
          }
          const combinedSchoolMajor = [newClientSchool.trim(), newClientMajor.trim()]
            .filter(Boolean)
            .join(' · ')
            .slice(0, FIELD_LIMITS.schoolMax);
          resolvedClientId = await saveClient({
            displayName: newClientName.trim(),
            zaloNumber: newClientZalo.trim(),
            schoolMajor: combinedSchoolMajor,
            tier: newClientTier,
            socialLink: newClientSocialLink.trim(),
            notes: '',
          });
          resolvedClientName = newClientName.trim();
          // Prevent creating duplicate CRM client if saveOrder fails and admin retries
          setClientId(resolvedClientId);
          setShowNewClientInline(false);
        } else if (!resolvedClientId) {
          setActiveTab('details');
          onToast('Vui lòng chọn hoặc tạo khách hàng.');
          setSaving(false);
          return;
        }
      }

      const deadlineMs = new Date(deadlineLocal).getTime();
      if (!Number.isFinite(deadlineMs) || deadlineMs <= 0) {
        setActiveTab('details');
        onToast('Deadline không hợp lệ.');
        setSaving(false);
        return;
      }

      const { paymentSync } = await saveOrder(
        {
          orderCode: normCode,
          subject: resolvedSubject,
          topic: topic.trim(),
          wordCount: Math.min(500000, Math.max(0, Number(wordCount) || 0)),
          citationStyle: editingOrder ? citationStyle : 'Other',
          outlineAndInstructions: outlineAndInstructions.trim(),
          rubricNotes: rubricNotes.trim(),
          deadlineAt: deadlineMs,
          stage,
          progressPercent,
          publicStatusNote: publicStatusNote.trim(),
          internalNotes: encodeOrderInternalNotes(serviceType, internalNotes),
          orderStatus,
          totalAmount: Math.max(0, Number(totalAmount) || 0),
          depositAmount: Math.max(0, Number(depositAmount) || 0),
          paidAmount: Math.max(0, Number(paidAmount) || 0),
          paymentStatus,
          clientId: resolvedClientId,
          clientDisplayName: resolvedClientName,
          assignedStaffUid,
          assignedStaffName,
          staffPayoutAmount: Math.max(0, Number(staffPayoutAmount) || 0),
          staffPayoutStatus,
          staffPayoutPaidAt:
            staffPayoutStatus === 'paid'
              ? staffPayoutPaidAt || new Date().toISOString()
              : '',
          attachments,
        },
        bankSettings,
        editingOrder?.id,
        editingOrder?.createdAt,
        isStaffMode ? 'staff' : 'admin'
      );

      if (pendingDeleteUrls.length > 0) {
        const remainingUrls = new Set(attachments.map((a) => a.fileIdOrUrl));
        const toDelete = pendingDeleteUrls.filter((u) => !remainingUrls.has(u));
        await Promise.allSettled(toDelete.map((u) => deleteServerFile(u)));
      }
      setPendingDeleteUrls([]);
      setUnsavedUploadedUrls([]);

      if (!editingOrder && prefillInquiry && onOrderCreatedFromInquiry) {
        onOrderCreatedFromInquiry(prefillInquiry.id, normCode);
      }

      onToast(
        paymentSync.ok
          ? (editingOrder ? `Đã cập nhật đơn #${normCode}` : `Đã tạo đơn mới #${normCode}`)
          : `Đã lưu đơn #${normCode}. Chưa đồng bộ thanh toán; hãy mở lại đơn này để lưu lại.`
      );
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Lưu đơn hàng thất bại.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteOrder = async () => {
    if (!editingOrder || closeBusy || closingRef.current) return;
    setSaving(true);
    try {
      await deleteOrder(editingOrder);
      if (unsavedUploadedUrls.length > 0) {
        await Promise.allSettled(unsavedUploadedUrls.map((u) => deleteServerFile(u)));
        setUnsavedUploadedUrls([]);
      }
      onToast(`Đã xóa đơn #${editingOrder.orderCode}`);
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Xóa đơn thất bại.');
    } finally {
      setSaving(false);
      setConfirmDelete(false);
    }
  };

  const handleCopyOrderCode = async () => {
    const code = normalizeOrderCode(orderCode);
    const ok = await copyTextToClipboard(code);
    if (!ok) {
      onToast('Không thể sao chép mã đơn vào clipboard.');
      return;
    }
    setCopiedCode(true);
    onToast(`Đã sao chép mã đơn #${code}`);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => setCopiedCode(false), 1800);
  };

  const handleCopyZaloTemplate = async (template: ZaloTemplateType) => {
    const resolvedClientDisplay =
      (showNewClientInline
        ? newClientName.trim()
        : clients.find((c) => c.id === clientId)?.displayName) ||
      (clientId === editingOrder?.clientId || !clientId
        ? editingOrder?.clientDisplayName
        : '') ||
      'bạn';
    const deadlineMs = new Date(deadlineLocal).getTime();
    const message = buildClientZaloMessage(
      template,
      {
        orderCode: normalizeOrderCode(orderCode) || 'ORDER',
        subject: subject.trim() || 'Assignment',
        topic: topic.trim() || 'Bài làm',
        wordCount: Math.max(0, Number(wordCount) || 0),
        deadlineAt: Number.isFinite(deadlineMs) && deadlineMs > 0 ? deadlineMs : Date.now(),
        totalAmount: Math.max(0, Number(totalAmount) || 0),
        depositAmount: Math.max(0, Number(depositAmount) || 0),
        paidAmount: Math.max(0, Number(paidAmount) || 0),
        progressPercent,
        clientDisplayName: resolvedClientDisplay,
      },
      bankSettings
    );
    const ok = await copyTextToClipboard(message);
    if (!ok) {
      onToast('Không thể sao chép mẫu tin nhắn vào clipboard.');
      return;
    }
    setCopiedZaloTpl(template);
    const labelMap: Record<ZaloTemplateType, string> = {
      quote_deposit: 'Báo giá & Mời cọc',
      final_payment: 'Nhắc tất toán',
      handover: 'Bàn giao Final',
    };
    onToast(`Đã chép mẫu tin "${labelMap[template]}" cho #${normalizeOrderCode(orderCode)}`);
    if (zaloCopyTimerRef.current !== null) {
      window.clearTimeout(zaloCopyTimerRef.current);
    }
    zaloCopyTimerRef.current = window.setTimeout(() => {
      setCopiedZaloTpl((prev) => (prev === template ? '' : prev));
    }, 1800);
  };

  const handleUpdateRev = async (rev: RevisionRequest, status: RevisionRequest['status']) => {
    if (closeBusy || closingRef.current) return;
    const submittedDraft = revReplies[rev.id];
    setUpdatingRevId(rev.id);
    try {
      const trimmedReply = (submittedDraft ?? rev.adminReply ?? '').trim().slice(0, FIELD_LIMITS.revisionReplyMax);
      await updateRevisionStatus({
        orderCode: rev.orderCode,
        revisionId: rev.id,
        status,
        adminReply: trimmedReply,
      });
      setRevisions((prev) => prev.map((r) => r.id === rev.id ? { ...r, status, adminReply: trimmedReply } : r));
      setRevReplies((prev) => {
        if (submittedDraft === undefined || prev[rev.id] !== submittedDraft) return prev;
        const next = { ...prev };
        delete next[rev.id];
        return next;
      });
      onToast('Đã cập nhật trạng thái yêu cầu sửa.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Cập nhật thất bại.');
    } finally {
      setUpdatingRevId(null);
    }
  };

  const inputCls =
    'w-full px-3 py-2 text-sm bg-zinc-50 border border-zinc-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#12489B]/20 focus:border-[#12489B]';

  const submitLabel = (() => {
    if (saving) return 'Đang lưu...';
    return editingOrder ? 'Lưu thay đổi & Đồng bộ' : 'Tạo đơn & Sinh mã theo dõi';
  })();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="order-workspace-heading"
      className="modal-backdrop fixed inset-0 z-40 bg-slate-950/50 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5"
    >
      <div
        className="modal-panel bg-white border border-zinc-200 rounded-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden shadow-[0_24px_60px_rgb(15,23,42,0.22)]"
        inert={Boolean(discardRequest)}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-zinc-200/80 bg-zinc-50/80 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <h2 id="order-workspace-heading" className="text-base font-bold text-slate-900">
              {editingOrder ? `Đơn #${editingOrder.orderCode}` : 'Tạo đơn hàng mới'}
            </h2>
            {editingOrder && (
              <DeadlineBadge
                deadlineAt={new Date(deadlineLocal).getTime() || editingOrder.deadlineAt}
                nowMs={nowMs}
                orderStatus={orderStatus}
                compact
              />
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {editingOrder && onOpenAiWriter && (
              <button
                type="button"
                onClick={() => {
                  const code = editingOrder.orderCode;
                  requestClose(() => onOpenAiWriter(code));
                }}
                disabled={closeBusy}
                className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#12489B] hover:bg-[#0B2559] text-white rounded-lg whitespace-nowrap shadow-2xs"
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>Mở AI Writer Studio</span>
              </button>
            )}
            {editingOrder && onOpenWordHumanizer && (
              <button
                type="button"
                onClick={() => {
                  const code = editingOrder.orderCode;
                  requestClose(() => onOpenWordHumanizer(code));
                }}
                disabled={closeBusy}
                className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-50 border border-blue-200 hover:bg-blue-100 text-[#12489B] rounded-lg whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Humanize bài Word</span>
              </button>
            )}
            {editingOrder && (
              <button
                type="button"
                onClick={handleCopyOrderCode}
                className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-zinc-200 hover:bg-zinc-100 text-slate-800 rounded-lg whitespace-nowrap"
              >
                {copiedCode ? (
                  <>
                    <Check key="check" className="icon-morph w-3.5 h-3.5 text-[#16A34A]" />
                    <span>Đã chép mã</span>
                  </>
                ) : (
                  <>
                    <Copy key="copy" className="icon-morph w-3.5 h-3.5" />
                    <span>Chép mã đơn</span>
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => requestClose()}
              disabled={closeBusy}
              aria-label="Đóng"
              className="btn-press p-1.5 text-zinc-500 hover:text-slate-900 hover:bg-zinc-200/70 rounded-lg"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Workspace Tabs */}
        <div className="px-6 border-b border-zinc-200/80 bg-white flex items-center gap-6 text-sm overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab('details')}
            className={`py-3 border-b-2 font-medium transition-colors whitespace-nowrap ${
              activeTab === 'details'
                ? 'border-[#12489B] text-[#12489B]'
                : 'border-transparent text-zinc-500 hover:text-slate-900'
            }`}
          >
            Thông tin & Tiến độ / Công nợ
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('files')}
            className={`py-3 border-b-2 font-medium transition-colors whitespace-nowrap ${
              activeTab === 'files'
                ? 'border-[#12489B] text-[#12489B]'
                : 'border-transparent text-zinc-500 hover:text-slate-900'
            }`}
          >
            Tài liệu & Khóa file ({attachments.length})
          </button>
          {editingOrder && (
            <button
              type="button"
              onClick={() => setActiveTab('chat_revisions')}
              className={`py-3 border-b-2 font-medium transition-colors whitespace-nowrap ${
                activeTab === 'chat_revisions'
                  ? 'border-[#12489B] text-[#12489B]'
                  : 'border-transparent text-zinc-500 hover:text-slate-900'
              }`}
            >
              Chat 48h & Yêu cầu sửa ({openRevisionsCount})
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {activeTab !== 'chat_revisions' && (
            <form
              id="order-workspace-form"
              onSubmit={handleSave}
              onChange={() => {
                dirtyRef.current = true;
              }}
              className="space-y-6"
            >
              {activeTab === 'details' && (
            <div className="space-y-4">
              {isStaffMode && (
                <div className="bg-blue-50/70 border border-blue-200 rounded-xl px-4 py-2.5 text-xs text-[#12489B]">
                  <span className="font-semibold">Chế độ Nhân sự:</span> Bạn có thể cập nhật giai đoạn, tiến độ (%), ghi chú, tải tệp đính kèm, chat 48h và phản hồi yêu cầu sửa. Thông tin đề bài, giá tiền và khách hàng do Admin quản lý.
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Left 7 cols: Streamlined service, specs & client */}
              <div className="lg:col-span-7 space-y-4">
                {/* 1. Service Type Selector */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900">
                      Loại dịch vụ
                    </span>
                    <span className="text-[11px] text-zinc-400">
                      Dùng để thống kê doanh thu
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {ORDER_SERVICE_OPTIONS.map((opt) => {
                      const active = serviceType === opt.key;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          disabled={isStaffMode}
                          onClick={() => {
                            dirtyRef.current = true;
                            setServiceType(opt.key);
                            if (!editingOrder) {
                              if (!opt.requiresWordCount && wordCount === 2000) {
                                setWordCount(0);
                              } else if (opt.requiresWordCount && wordCount === 0) {
                                setWordCount(2000);
                              }
                            }
                          }}
                          className={`btn-press px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-all disabled:opacity-60 ${
                            active
                              ? 'bg-[#12489B] text-white border-[#12489B] shadow-2xs'
                              : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50 hover:border-zinc-300'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 2. Core Order Specs: Topic + WordCount outside, Subject, Deadline, Code */}
                <div className="border border-zinc-200 rounded-xl p-4 space-y-3.5 bg-white">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                    <div className="sm:col-span-8">
                      <label className="block text-xs font-medium text-zinc-700 mb-1">
                        Chủ đề / Yêu cầu *
                      </label>
                      <input
                        type="text"
                        required
                        disabled={isStaffMode}
                        maxLength={FIELD_LIMITS.topicMax}
                        value={topic}
                        onChange={(e) => setTopic(e.target.value)}
                        placeholder={getOrderServiceMeta(serviceType).topicPlaceholder}
                        className={`${inputCls} disabled:opacity-70`}
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <label className="block text-xs font-medium text-zinc-700 mb-1">
                        Số từ (Words)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={500000}
                        disabled={isStaffMode}
                        value={wordCount}
                        onChange={(e) => setWordCount(Number(e.target.value))}
                        placeholder="0"
                        className={`${inputCls} font-mono font-semibold tabular-nums text-[#12489B] disabled:opacity-70`}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                    <div className="sm:col-span-5">
                      <label className="block text-xs font-medium text-zinc-700 mb-1">
                        Môn học / Lĩnh vực
                        {serviceType === 'writing' || serviceType === 'thesis' ? ' *' : ''}
                      </label>
                      <input
                        type="text"
                        required={serviceType === 'writing' || serviceType === 'thesis'}
                        disabled={isStaffMode}
                        maxLength={FIELD_LIMITS.subjectMax}
                        value={subject}
                        onChange={(e) => setSubject(e.target.value)}
                        placeholder={
                          serviceType === 'writing' || serviceType === 'thesis'
                            ? 'VD: Strategic Management'
                            : getOrderServiceMeta(serviceType).defaultSubject
                        }
                        className={`${inputCls} disabled:opacity-70`}
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <label className="block text-xs font-medium text-zinc-700 mb-1">
                        Deadline
                      </label>
                      <input
                        type="datetime-local"
                        required
                        disabled={isStaffMode}
                        value={deadlineLocal}
                        onChange={(e) => setDeadlineLocal(e.target.value)}
                        className={`${inputCls} font-mono text-xs disabled:opacity-70`}
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-xs font-medium text-zinc-700 mb-1">
                        Mã đơn
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={32}
                        disabled={Boolean(editingOrder) || isStaffMode}
                        value={orderCode}
                        onChange={(e) => setOrderCode(e.target.value.toUpperCase())}
                        className={`${inputCls} font-mono text-xs uppercase disabled:opacity-70`}
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-700 mb-1">
                      Đề bài / Brief &amp; Quy cách (trích dẫn theo đề bài)
                    </label>
                    <textarea
                      rows={2}
                      disabled={isStaffMode}
                      maxLength={FIELD_LIMITS.outlineMax}
                      value={outlineAndInstructions}
                      onChange={(e) => setOutlineAndInstructions(e.target.value)}
                      placeholder="Ghi ngắn gọn đề bài, chuẩn trích dẫn theo brief (nếu có) hoặc yêu cầu cụ thể..."
                      className={`${inputCls} disabled:opacity-70`}
                    />
                  </div>
                </div>

                {/* 3. Compact Client & Staff Assignment Block */}
                {!isStaffMode ? (() => {
                  const activeStaffMembers = teamMembers.filter(
                    (m) =>
                      m.status === 'active' &&
                      (m.role === 'staff' || m.role === 'admin' || m.role === 'owner')
                  );
                  const assignedStaffMissingFromActive =
                    Boolean(assignedStaffUid) &&
                    !activeStaffMembers.some((m) => m.uid === assignedStaffUid);

                  return (
                    <div className="border border-zinc-200 rounded-xl p-3.5 bg-zinc-50/60 space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                        <div>
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <label className="text-xs font-semibold text-slate-900">
                              Khách hàng
                            </label>
                            <button
                              type="button"
                              onClick={() => setShowNewClientInline((v) => !v)}
                              className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#12489B] hover:underline"
                            >
                              <Plus className="w-3 h-3" />
                              {showNewClientInline ? 'Chọn có sẵn' : 'Khách mới'}
                            </button>
                          </div>
                          {!showNewClientInline ? (
                            <select
                              value={clientId}
                              onChange={(e) => setClientId(e.target.value)}
                              className="w-full px-3 py-2 text-sm bg-white border border-zinc-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#12489B]/20 focus:border-[#12489B]"
                            >
                              <option value="">-- Chọn khách hàng --</option>
                              {clients.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.displayName} {c.zaloNumber ? `(${c.zaloNumber})` : ''}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              type="text"
                              placeholder="Tên / Nickname khách *"
                              value={newClientName}
                              onChange={(e) => setNewClientName(e.target.value)}
                              className="w-full px-3 py-2 text-sm bg-white border border-zinc-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#12489B]/20 focus:border-[#12489B]"
                            />
                          )}
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-slate-900 mb-1">
                            Phụ trách (CTV / Admin)
                          </label>
                          <select
                            value={assignedStaffUid}
                            onChange={(e) => {
                              const uid = e.target.value;
                              const matched = teamMembers.find((m) => m.uid === uid);
                              setAssignedStaffUid(uid);
                              setAssignedStaffName(matched ? matched.displayName : '');
                            }}
                            className="w-full px-3 py-2 text-sm bg-white border border-zinc-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#12489B]/20 focus:border-[#12489B]"
                          >
                            <option value="">-- Admin tự xử lý --</option>
                            {assignedStaffMissingFromActive && (
                              <option value={assignedStaffUid}>
                                {assignedStaffName || 'CTV ngừng HĐ'} (Ngừng HĐ)
                              </option>
                            )}
                            {activeStaffMembers.map((m) => (
                              <option key={m.uid} value={m.uid}>
                                {m.displayName} ({m.role === 'staff' ? 'CTV' : 'Admin'})
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      {showNewClientInline && (
                        <div className="space-y-2.5 pt-1 border-t border-zinc-200/70">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <input
                              type="text"
                              placeholder="Số Zalo (VD: 0912345678)"
                              value={newClientZalo}
                              onChange={(e) => setNewClientZalo(e.target.value)}
                              className="w-full px-3 py-1.5 text-xs bg-white border border-zinc-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#12489B]/20 focus:border-[#12489B]"
                            />
                            <button
                              type="button"
                              onClick={() => setShowMoreClientMeta((v) => !v)}
                              className="inline-flex items-center justify-between px-3 py-1.5 text-xs text-zinc-600 bg-white border border-zinc-200 rounded-lg hover:bg-zinc-50"
                            >
                              <span>Trường / Ngành / Phân loại (tùy chọn)</span>
                              <ChevronDown
                                className={`w-3.5 h-3.5 transition-transform ${
                                  showMoreClientMeta ? 'rotate-180' : ''
                                }`}
                              />
                            </button>
                          </div>

                          {showMoreClientMeta && (
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                              <input
                                type="text"
                                placeholder="Trường học (NEU, RMIT...)"
                                value={newClientSchool}
                                onChange={(e) => setNewClientSchool(e.target.value)}
                                className="w-full px-2.5 py-1.5 text-xs bg-white border border-zinc-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#12489B]/20 focus:border-[#12489B]"
                              />
                              <input
                                type="text"
                                placeholder="Ngành học"
                                value={newClientMajor}
                                onChange={(e) => setNewClientMajor(e.target.value)}
                                className="w-full px-2.5 py-1.5 text-xs bg-white border border-zinc-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#12489B]/20 focus:border-[#12489B]"
                              />
                              <select
                                value={newClientTier}
                                onChange={(e) => setNewClientTier(e.target.value as ClientTier)}
                                className="w-full px-2.5 py-1.5 text-xs bg-white border border-zinc-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#12489B]/20 focus:border-[#12489B]"
                              >
                                {CLIENT_TIERS.map((t) => (
                                  <option key={t.key} value={t.key}>
                                    {t.label}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })() : (
                  <div className="border border-zinc-200 rounded-xl px-4 py-2.5 bg-zinc-50/60 flex items-center justify-between text-xs">
                    <span className="font-medium text-zinc-600">Khách hàng:</span>
                    <span className="font-semibold text-slate-900">
                      {editingOrder?.clientDisplayName || 'Khách hàng'}
                    </span>
                  </div>
                )}

                {/* 4. Collapsible Secondary Notes (Rubric, Public Note, Internal Note) */}
                <div className="border border-zinc-200 rounded-xl overflow-hidden bg-white">
                  <button
                    type="button"
                    onClick={() => setShowAdvancedFields((v) => !v)}
                    className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-medium text-zinc-700 hover:bg-zinc-50 transition-colors"
                  >
                    <span>
                      Rubric &amp; Ghi chú thêm
                      {(rubricNotes || publicStatusNote || internalNotes) && (
                        <span className="ml-1.5 text-[#12489B] font-semibold">• Đã nhập</span>
                      )}
                    </span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 text-zinc-400 transition-transform ${
                        showAdvancedFields || isStaffMode ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  {(showAdvancedFields || isStaffMode) && (
                    <div className="px-4 pb-4 pt-2 border-t border-zinc-100 space-y-3">
                      {!isStaffMode && (
                        <div>
                          <label className="block text-[11px] font-medium text-zinc-600 mb-1">
                            Yêu cầu đặc biệt / Rubric
                          </label>
                          <textarea
                            rows={2}
                            maxLength={FIELD_LIMITS.rubricMax}
                            value={rubricNotes}
                            onChange={(e) => setRubricNotes(e.target.value)}
                            placeholder="VD: Turnitin < 15%, AI 0%, dùng ít nhất 12 peer-reviewed journals..."
                            className={inputCls}
                          />
                        </div>
                      )}
                      <div className={`grid grid-cols-1 ${!isStaffMode ? 'sm:grid-cols-2' : ''} gap-3`}>
                        <div>
                          <label className="block text-[11px] font-medium text-zinc-600 mb-1">
                            Ghi chú công khai (khách thấy)
                          </label>
                          <input
                            type="text"
                            maxLength={FIELD_LIMITS.publicNoteMax}
                            value={publicStatusNote}
                            onChange={(e) => setPublicStatusNote(e.target.value)}
                            placeholder="VD: Đang xử lý phần phân tích..."
                            className={inputCls}
                          />
                        </div>
                        {!isStaffMode && (
                          <div>
                            <label className="block text-[11px] font-medium text-zinc-600 mb-1">
                              Ghi chú nội bộ (chỉ Admin)
                            </label>
                            <input
                              type="text"
                              maxLength={FIELD_LIMITS.internalNoteMax - 24}
                              value={internalNotes}
                              onChange={(e) => setInternalNotes(e.target.value)}
                              placeholder="Ghi chú riêng cho bạn..."
                              className={inputCls}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Right 5 cols: Compact Pipeline + Finance */}
              <div className="lg:col-span-5 space-y-4">
                <div className="border border-zinc-200 rounded-xl p-4 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900">
                      Tiến độ thực hiện
                    </h3>
                    <div
                      role="group"
                      aria-label="Trạng thái đơn hàng"
                      className="inline-flex items-center rounded-lg bg-zinc-100 p-0.5 border border-zinc-200"
                    >
                      {(
                        [
                          { id: 'active', label: 'Đang làm', activeCls: 'bg-white text-[#12489B] shadow-xs' },
                          { id: 'completed', label: 'Hoàn thành', activeCls: 'bg-emerald-600 text-white shadow-xs' },
                          { id: 'cancelled', label: 'Đã hủy', activeCls: 'bg-rose-600 text-white shadow-xs' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={isStaffMode}
                          onClick={() => {
                            dirtyRef.current = true;
                            setOrderStatus(opt.id);
                            if (opt.id === 'completed') {
                              setProgressPercent(100);
                            }
                          }}
                          className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-all disabled:opacity-60 ${
                            orderStatus === opt.id
                              ? opt.activeCls
                              : 'text-zinc-600 hover:text-slate-900'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {!isStaffMode &&
                    orderStatus === 'completed' &&
                    paymentStatus === 'fully_paid' && (
                      <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-[11px] text-amber-900 leading-relaxed">
                        <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-700" />
                        <span>
                          Đã chọn <strong>Hoàn thành</strong> + <strong>Thanh toán đủ</strong>: sau khi bấm{' '}
                          <strong>Lưu thay đổi</strong>, mã đơn sẽ tự động <strong>khóa tra cứu</strong> trên cổng khách và chuyển vào danh sách{' '}
                          <strong>Đã hoàn thành</strong>.
                        </span>
                      </div>
                    )}

                  <div className="grid grid-cols-2 gap-1.5">
                    {ORDER_STAGES.map((st) => (
                      <button
                        key={st.key}
                        type="button"
                        onClick={() => handleStageSelect(st.key)}
                        className={`btn-press text-left px-2.5 py-1.5 text-xs rounded-lg border flex items-center justify-between gap-1 ${
                          stage === st.key
                            ? 'bg-blue-50 border-[#12489B] text-[#12489B] font-semibold'
                            : 'bg-white border-zinc-200 text-zinc-700 hover:bg-zinc-50'
                        }`}
                      >
                        <span className="truncate">
                          {st.step}. {st.shortLabel}
                        </span>
                        {stage === st.key && <Check className="w-3 h-3 shrink-0" />}
                      </button>
                    ))}
                  </div>

                  <div className="pt-2 border-t border-zinc-100 space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-zinc-700">
                        Tiến độ ({progressPercent}%)
                      </span>
                      <span className="font-mono font-bold text-[#12489B] tabular-nums">
                        {progressPercent}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={10}
                      max={100}
                      step={5}
                      value={progressPercent}
                      onChange={(e) => {
                        dirtyRef.current = true;
                        setProgressPercent(Number(e.target.value));
                      }}
                      className="w-full accent-[#12489B]"
                    />
                  </div>
                </div>

                {/* Finance, CTV Payout & 1-Tap Zalo Templates (Admin Only) */}
                {!isStaffMode && (
                  <OrderFinanceSidebar
                    totalAmount={totalAmount}
                    depositAmount={depositAmount}
                    paidAmount={paidAmount}
                    staffPayoutAmount={staffPayoutAmount}
                    staffPayoutStatus={staffPayoutStatus}
                    staffPayoutPaidAt={staffPayoutPaidAt}
                    copiedZaloTpl={copiedZaloTpl}
                    onChangeTotalAmount={(value) => {
                      dirtyRef.current = true;
                      setTotalAmount(value);
                    }}
                    onChangeDepositAmount={(value) => {
                      dirtyRef.current = true;
                      setDepositAmount(value);
                    }}
                    onChangePaidAmount={(value) => {
                      dirtyRef.current = true;
                      setPaidAmount(value);
                    }}
                    onMarkFullyPaid={() => {
                      dirtyRef.current = true;
                      setPaidAmount(totalAmount);
                      setAttachments((prev) =>
                        prev.map((a) => ({ ...a, isPaymentLocked: false }))
                      );
                      onToast(
                        orderStatus === 'completed'
                          ? 'Đã đánh dấu thanh toán đủ & mở khóa tệp — bấm Lưu để khóa tra cứu và chuyển vào Đã hoàn thành.'
                          : 'Đã đánh dấu thanh toán đủ & mở khóa toàn bộ tệp (bấm Lưu để đồng bộ).'
                      );
                    }}
                    onConfirmDepositStageCheck={() => {
                      if (stage === 'quoted') handleStageSelect('research');
                    }}
                    onChangeStaffPayoutAmount={(value) => {
                      dirtyRef.current = true;
                      setStaffPayoutAmount(value);
                    }}
                    onChangeStaffPayoutStatus={(status, paidAt) => {
                      dirtyRef.current = true;
                      setStaffPayoutStatus(status);
                      setStaffPayoutPaidAt(paidAt);
                    }}
                    onCopyZaloTemplate={(tpl) => void handleCopyZaloTemplate(tpl)}
                  />
                )}
              </div>
              </div>
            </div>
          )}

          {activeTab === 'files' && (
            <OrderAttachmentsTab
              attachments={attachments}
              attCategory={attCategory}
              attLocked={attLocked}
              attAllowClearPreview={attAllowClearPreview}
              attPreviewPages={attPreviewPages}
              attTurnitinScorePage={attTurnitinScorePage}
              externalUrl={externalUrl}
              externalName={externalName}
              uploadingFile={uploadingFile}
              isStaffMode={isStaffMode}
              onChangeCategory={setAttCategory}
              onChangeLocked={setAttLocked}
              onChangeAllowClearPreview={setAttAllowClearPreview}
              onChangePreviewPages={handleChangeDefaultPreviewPages}
              onChangeTurnitinScorePage={setAttTurnitinScorePage}
              onChangeExternalName={setExternalName}
              onChangeExternalUrl={setExternalUrl}
              onUploadAttachment={handleUploadAttachment}
              onAddExternalUrl={handleAddExternalUrl}
              onPreviewAttachment={setPreviewAtt}
              onToggleLock={handleToggleLock}
              onToggleClearPreview={handleToggleClearPreview}
              onChangeAttachmentPreviewPages={handleChangeAttachmentPreviewPages}
              onRemoveAttachment={handleRemoveAttachment}
            />
          )}
            </form>
          )}

          {activeTab === 'chat_revisions' && editingOrder && (
            <OrderRevisionsTab
              orderCode={editingOrder.orderCode}
              editorDisplayName={editorDisplayName}
              revisions={revisions}
              revReplies={revReplies}
              updatingRevId={updatingRevId}
              onChangeReply={(revId, value) => {
                setRevReplies((prev) => ({
                  ...prev,
                  [revId]: value,
                }));
              }}
              onUpdateRevision={(rev, status) => void handleUpdateRev(rev, status)}
            />
          )}
        </div>

        {confirmUnsentRevSave && (
          <div className="px-6 py-2.5 bg-amber-50 border-t border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-amber-900 font-medium">
              Bạn đang có phản hồi yêu cầu sửa chưa bấm gửi. Vẫn lưu đơn và đóng?
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setConfirmUnsentRevSave(false);
                  setActiveTab('chat_revisions');
                }}
                className="btn-press px-2.5 py-1 font-semibold text-amber-900 bg-white border border-amber-300 rounded-md hover:bg-amber-100"
              >
                Quay lại gửi
              </button>
              <button
                type="button"
                onClick={() => void handleSave(undefined, true)}
                className="btn-press px-2.5 py-1 font-semibold bg-[#12489B] text-white rounded-md hover:bg-[#0B2559]"
              >
                Vẫn lưu &amp; đóng
              </button>
            </div>
          </div>
        )}

        {/* Pinned Footer Bar */}
        <div className="px-6 py-3.5 border-t border-zinc-200/80 bg-zinc-50/70 flex flex-wrap items-center justify-between gap-3 shrink-0">
          {editingOrder && !isStaffMode ? (
            <div className="flex items-center gap-2">
              {!confirmDelete ? (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  disabled={saving}
                  className="btn-press inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#DC2626] hover:bg-red-50 border border-red-200 rounded-lg"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Xóa đơn
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={handleDeleteOrder}
                    disabled={closeBusy}
                    className="btn-press inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#DC2626] text-white hover:bg-red-700 rounded-lg"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Xác nhận xóa vĩnh viễn
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    disabled={saving}
                    className="btn-press px-3 py-2 text-xs font-medium text-zinc-600 hover:text-slate-900"
                  >
                    Hủy
                  </button>
                </>
              )}
            </div>
          ) : (
            <div />
          )}

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => requestClose()}
              disabled={closeBusy}
              className="btn-press px-4 py-2 text-sm font-medium text-zinc-600 hover:text-slate-900"
            >
              Đóng
            </button>
            <button
              type={activeTab === 'chat_revisions' ? 'button' : 'submit'}
              form={activeTab === 'chat_revisions' ? undefined : 'order-workspace-form'}
              onClick={activeTab === 'chat_revisions' ? () => void handleSave() : undefined}
              disabled={closeBusy}
              className="btn-press px-5 py-2 text-sm font-medium bg-[#12489B] text-white rounded-lg hover:bg-[#0B2559] disabled:opacity-45"
            >
              {submitLabel}
            </button>
          </div>
        </div>
      </div>

      {discardRequest && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="order-discard-heading"
          aria-describedby="order-discard-description"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/35 p-4"
          onKeyDown={(e) => {
            if (e.key !== 'Tab') return;
            const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
            if (buttons.length === 0) return;
            if ((e.shiftKey && document.activeElement === buttons[0]) ||
                (!e.shiftKey && document.activeElement === buttons[buttons.length - 1])) {
              e.preventDefault();
              (e.shiftKey ? buttons[buttons.length - 1] : buttons[0]).focus();
            }
          }}
        >
          <div className="w-full max-w-md rounded-xl border border-zinc-200 bg-white p-5 shadow-2xl">
            <h2 id="order-discard-heading" className="text-base font-bold text-slate-900">
              Bỏ thay đổi chưa lưu?
            </h2>
            <p id="order-discard-description" className="mt-2 text-sm leading-6 text-zinc-600">
              Nội dung anh vừa nhập sẽ bị xóa nếu đóng workspace lúc này.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                ref={continueEditingRef}
                onClick={cancelDiscard}
                disabled={closing}
                className="btn-press rounded-lg px-3.5 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-100"
              >
                Tiếp tục chỉnh sửa
              </button>
              <button
                type="button"
                onClick={() => void forceCloseModal(discardRequest.afterClose)}
                disabled={closeBusy}
                className="btn-press rounded-lg bg-[#B42318] px-3.5 py-2 text-sm font-semibold text-white hover:bg-[#912018]"
              >
                Bỏ thay đổi
              </button>
            </div>
          </div>
        </div>
      )}

      <PdfPreviewModal
        attachment={previewAtt}
        isFullyPaid={paymentStatus === 'fully_paid'}
        isAdmin={true}
        onClose={() => setPreviewAtt(null)}
      />
    </div>
  );
}
