export type CitationStyle = 'APA' | 'Harvard' | 'IEEE' | 'MLA' | 'Chicago' | 'Other';

export type OrderStage =
  | 'quoted'
  | 'research'
  | 'drafting'
  | 'turnitin_check'
  | 'awaiting_final_payment'
  | 'delivered_revision';

export type OrderStatus = 'active' | 'completed' | 'cancelled';

export type PaymentStatus = 'unpaid' | 'deposit_paid' | 'fully_paid';

export type StaffPayoutStatus = 'unpaid' | 'paid';

export type ClientTier = 'new' | 'vip' | 'watchlist';

export type AttachmentCategory = 'brief' | 'turnitin' | 'draft' | 'final';

export type AttachmentSourceType = 'upload' | 'url';

export interface AttachmentItem {
  id: string;
  name: string;
  category: AttachmentCategory;
  sourceType: AttachmentSourceType;
  fileIdOrUrl: string;
  mimeType: string;
  sizeBytes: number;
  isPaymentLocked: boolean;
  previewMaxPages: number;
  turnitinScorePage?: number;
  uploadedAt: string;
  isBackup?: boolean;
  replacedAt?: string;
  r2Key?: string;
}

export type UserRole = 'owner' | 'admin' | 'staff' | 'client';

export type AccountStatus = 'active' | 'suspended';

export type InviteStatus = 'pending' | 'accepted' | 'revoked';

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  phoneNumber?: string;
  role: UserRole;
  status: AccountStatus;
  specialty?: string;
  inviteId?: string;
  savedOrderCodes?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface TeamInvite {
  inviteCode: string;
  email: string;
  displayName: string;
  phoneNumber?: string;
  role: 'admin' | 'staff';
  specialty?: string;
  status: InviteStatus;
  acceptedByUid?: string;
  createdByUid: string;
  createdAt: string;
  updatedAt: string;
}

export interface OrderRecord {
  id: string;
  orderCode: string;
  subject: string;
  topic: string;
  wordCount: number;
  citationStyle: CitationStyle;
  outlineAndInstructions?: string;
  rubricNotes?: string;
  deadlineAt: number;
  stage: OrderStage;
  progressPercent: number;
  publicStatusNote?: string;
  internalNotes?: string;
  orderStatus: OrderStatus;
  totalAmount: number;
  depositAmount: number;
  paidAmount: number;
  paymentStatus: PaymentStatus;
  clientId: string;
  clientDisplayName: string;
  assignedStaffUid?: string;
  assignedStaffName?: string;
  staffPayoutAmount?: number;
  staffPayoutStatus?: StaffPayoutStatus;
  staffPayoutPaidAt?: string;
  attachments: AttachmentItem[];
  createdAt: string;
  updatedAt: string;
}

export interface ClientRecord {
  id: string;
  displayName: string;
  zaloNumber?: string;
  socialLink?: string;
  schoolMajor?: string;
  tier: ClientTier;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface BankSettings {
  qrMode: 'uploaded_default' | 'vietqr_dynamic';
  uploadedQrUrl?: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
  vietqrBankBin?: string;
  vietqrTemplate?: 'compact2' | 'compact' | 'qr_only' | 'print';
  updatedAt: string;
}

export interface NotificationSettings {
  telegramNotifyRevision: boolean;
  telegramNotifyMessage: boolean;
  telegramNotifyDeadline: boolean;
  updatedAt: string;
}

export interface TrackingPortalRecord {
  orderId: string;
  orderCode: string;
  subject: string;
  topic: string;
  wordCount: number;
  citationStyle: CitationStyle;
  outlineAndInstructions?: string;
  rubricNotes?: string;
  deadlineAt: number;
  stage: OrderStage;
  progressPercent: number;
  publicStatusNote?: string;
  orderStatus: OrderStatus;
  totalAmount: number;
  depositAmount: number;
  paidAmount: number;
  paymentStatus: PaymentStatus;
  attachments: AttachmentItem[];
  bankSnapshot: {
    qrMode: 'uploaded_default' | 'vietqr_dynamic';
    uploadedQrUrl: string;
    bankName: string;
    accountNumber: string;
    accountName: string;
    vietqrBankBin: string;
    vietqrTemplate: 'compact2' | 'compact' | 'qr_only' | 'print';
  };
  updatedAt: string;
}

export interface OrderMessage {
  id: string;
  orderCode: string;
  senderRole: 'admin' | 'client';
  senderName: string;
  body: string;
  createdAtMs: number;
  expiresAtMs: number;
  createdAt: string;
}

export interface RevisionRequest {
  id: string;
  orderCode: string;
  message: string;
  status: 'open' | 'in_progress' | 'resolved';
  adminReply?: string;
  createdAt: string;
  updatedAt: string;
}

export const CHAT_TTL_MS = 48 * 60 * 60 * 1000; // 48 hours

export const ORDER_CODE_PATTERN = /^[A-Z0-9-]+$/;

export const FIELD_LIMITS = {
  orderCodeMax: 32,
  subjectMax: 120,
  topicMax: 240,
  outlineMax: 4000,
  rubricMax: 4000,
  publicNoteMax: 1000,
  internalNoteMax: 2000,
  clientNameMax: 120,
  zaloMax: 40,
  socialLinkMax: 300,
  schoolMax: 160,
  clientNotesMax: 2000,
  messageBodyMax: 1000,
  senderNameMax: 60,
  revisionMessageMax: 1500,
  revisionReplyMax: 1000,
  attachmentsMax: 20,
  emailMax: 160,
  displayNameMax: 120,
  phoneMax: 30,
  specialtyMax: 160,
  inviteCodeMax: 32,
  savedOrdersMax: 50,
} as const;

export const ORDER_STAGES: {
  key: OrderStage;
  step: number;
  label: string;
  shortLabel: string;
  defaultPercent: number;
}[] = [
  {
    key: 'quoted',
    step: 1,
    label: 'Đã nhận yêu cầu & Báo giá',
    shortLabel: 'Báo giá',
    defaultPercent: 10,
  },
  {
    key: 'research',
    step: 2,
    label: 'Đã cọc / Đang nghiên cứu tài liệu',
    shortLabel: 'Nghiên cứu',
    defaultPercent: 25,
  },
  {
    key: 'drafting',
    step: 3,
    label: 'Đang viết bản nháp',
    shortLabel: 'Viết nháp',
    defaultPercent: 55,
  },
  {
    key: 'turnitin_check',
    step: 4,
    label: 'Kiểm tra đạo văn & AI (Turnitin)',
    shortLabel: 'Turnitin / AI',
    defaultPercent: 80,
  },
  {
    key: 'awaiting_final_payment',
    step: 5,
    label: 'Hoàn thành - Chờ thanh toán nốt',
    shortLabel: 'Chờ thanh toán',
    defaultPercent: 95,
  },
  {
    key: 'delivered_revision',
    step: 6,
    label: 'Đã bàn giao & Bảo hành chỉnh sửa',
    shortLabel: 'Bàn giao',
    defaultPercent: 100,
  },
];

export const CITATION_STYLES: CitationStyle[] = [
  'APA',
  'Harvard',
  'IEEE',
  'MLA',
  'Chicago',
  'Other',
];

export const CLIENT_TIERS: { key: ClientTier; label: string }[] = [
  { key: 'new', label: 'Khách mới' },
  { key: 'vip', label: 'Khách quen / VIP' },
  { key: 'watchlist', label: 'Cần lưu ý / Hay nợ' },
];

export type OrderInquiryStatus = 'new' | 'converted' | 'archived';

export interface OrderInquiry {
  id: string;
  inquiryCode: string;
  customerName: string;
  contactInfo: string;
  serviceType: string;
  subject: string;
  topic: string;
  wordCount: number;
  citationStyle: CitationStyle;
  deadlineAt: number;
  notes?: string;
  attachments?: AttachmentItem[];
  status: OrderInquiryStatus;
  convertedOrderCode?: string;
  createdAt: string;
  updatedAt: string;
}

export type OrderServiceKey =
  | 'writing'
  | 'reduce_ai'
  | 'reduce_plagiarism'
  | 'slide'
  | 'data_code'
  | 'thesis'
  | 'edit_format'
  | 'other';

export interface OrderServiceOption {
  key: OrderServiceKey;
  label: string;
  shortLabel: string;
  defaultSubject: string;
  topicPlaceholder: string;
  requiresWordCount: boolean;
  badgeClass: string;
}

export const ORDER_SERVICE_OPTIONS: ReadonlyArray<OrderServiceOption> = [
  {
    key: 'writing',
    label: 'Viết bài / Essay',
    shortLabel: 'Viết bài',
    defaultSubject: 'Assignment / Essay',
    topicPlaceholder: "VD: Porter's Five Forces Analysis of VinFast",
    requiresWordCount: true,
    badgeClass: 'bg-blue-50 text-[#12489B] border-blue-200',
  },
  {
    key: 'reduce_ai',
    label: 'Hạ AI',
    shortLabel: 'Hạ AI',
    defaultSubject: 'Dịch vụ Hạ AI',
    topicPlaceholder: 'VD: Hạ AI báo cáo Macroeconomics 3.200 từ xuống 0%',
    requiresWordCount: true,
    badgeClass: 'bg-violet-50 text-violet-700 border-violet-200',
  },
  {
    key: 'reduce_plagiarism',
    label: 'Hạ đạo văn',
    shortLabel: 'Hạ đạo văn',
    defaultSubject: 'Giảm đạo văn Turnitin',
    topicPlaceholder: 'VD: Giảm đạo văn báo cáo từ 40% xuống dưới 15%',
    requiresWordCount: true,
    badgeClass: 'bg-teal-50 text-teal-700 border-teal-200',
  },
  {
    key: 'slide',
    label: 'Làm Slide',
    shortLabel: 'Làm Slide',
    defaultSubject: 'Thiết kế Slide thuyết trình',
    topicPlaceholder: 'VD: Thiết kế 15 slide PowerPoint báo cáo Marketing Plan',
    requiresWordCount: false,
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  {
    key: 'data_code',
    label: 'Chạy dữ liệu / Code',
    shortLabel: 'Dữ liệu / Code',
    defaultSubject: 'Phân tích dữ liệu / Code',
    topicPlaceholder: 'VD: Chạy SPSS Cronbach Alpha + EFA + Hồi quy (n=250)',
    requiresWordCount: false,
    badgeClass: 'bg-cyan-50 text-cyan-800 border-cyan-200',
  },
  {
    key: 'thesis',
    label: 'Luận văn / NCKH',
    shortLabel: 'Luận văn / NCKH',
    defaultSubject: 'Luận văn / Khóa luận',
    topicPlaceholder: 'VD: Khóa luận tốt nghiệp QTKD (12.000 từ + SPSS)',
    requiresWordCount: true,
    badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  },
  {
    key: 'edit_format',
    label: 'Sửa bài / Format',
    shortLabel: 'Sửa / Format',
    defaultSubject: 'Chỉnh sửa & Format Word',
    topicPlaceholder: 'VD: Format mục lục + tài liệu tham khảo & sửa theo góp ý GV',
    requiresWordCount: false,
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  {
    key: 'other',
    label: 'Dịch vụ khác',
    shortLabel: 'Khác',
    defaultSubject: 'Hỗ trợ học thuật',
    topicPlaceholder: 'VD: Case study / Bảng tính Excel / Hỗ trợ thuyết trình',
    requiresWordCount: false,
    badgeClass: 'bg-zinc-100 text-zinc-700 border-zinc-200',
  },
];

export const ORDER_INQUIRY_SERVICES: string[] = [
  'Viết mới Assignment / Essay / Report',
  'Luận văn / Dissertation / Khóa luận',
  'Giảm tỷ lệ đạo văn & AI (Humanize)',
  'Chỉnh sửa / Proofreading / Format trích dẫn',
  'Dịch vụ học thuật khác',
];
