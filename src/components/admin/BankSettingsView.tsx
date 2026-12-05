import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Check,
  Copy,
  QrCode,
  RefreshCw,
  Send,
  ShieldCheck,
} from 'lucide-react';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  TelegramServerStatus,
  fetchTelegramServerStatus,
  saveBankSettings,
  saveNotificationSettings,
  saveOrder,
  sendTelegramAdminAlert,
  sendTelegramTestAlert,
} from '../../services/firestoreService';
import {
  fetchPayPersonalWebhookConfig,
  getAdminAuthHeaders,
  savePayPersonalWebhookConfig,
  testPayPersonalWebhookLive,
} from '../../services/apiClient';
import {
  buildVietQrUrl,
  computePaymentStatus,
  copyTextToClipboard,
  evaluateDeadline,
  formatDateTime,
  formatVnd,
  resolveVietQrBankBin,
} from '../../lib/utils';
import {
  BankSettings,
  NotificationSettings,
  OrderRecord,
} from '../../types/domain';

interface UnmatchedTransactionItem {
  txKey?: string;
  id?: string;
  amount?: number;
  transferAmount?: number;
  gateway?: string;
  referenceCode?: string;
  transactionDate?: string;
  receivedAt?: string;
  content?: string;
  description?: string;
}

const RECONCILED_UNMATCHED_STORAGE_KEY = 'assigntrack_reconciled_unmatched_v1';

interface BankSettingsViewProps {
  bankSettings: BankSettings;
  notificationSettings?: NotificationSettings;
  orders: OrderRecord[];
  onToast: (msg: string) => void;
}

export function BankSettingsView({
  bankSettings,
  notificationSettings = DEFAULT_NOTIFICATION_SETTINGS,
  orders,
  onToast,
}: BankSettingsViewProps) {
  const [bankName, setBankName] = useState(bankSettings.bankName || '');
  const [accountNumber, setAccountNumber] = useState(bankSettings.accountNumber || '');
  const [accountName, setAccountName] = useState(bankSettings.accountName || '');
  const [vietqrBankBin, setVietqrBankBin] = useState(bankSettings.vietqrBankBin || '');
  const [savingAll, setSavingAll] = useState(false);

  // Pay Personal + Google Apps Script Webhook (1-time permanent setup)
  const [ppEnabled, setPpEnabled] = useState(true);
  const [ppSecretKey, setPpSecretKey] = useState('');
  const [ppPrefixes, setPpPrefixes] = useState('ASG, AS, DH, ORD, PAY, TT');
  const [testingPp, setTestingPp] = useState(false);
  const [ppTestOrderCode, setPpTestOrderCode] = useState('');
  const [copiedField, setCopiedField] = useState('');
  const [showGasCode, setShowGasCode] = useState(false);

  // Unmatched transactions from /api/payments/ledger
  const [unmatchedTransactions, setUnmatchedTransactions] = useState<
    UnmatchedTransactionItem[]
  >([]);
  const [loadingUnmatched, setLoadingUnmatched] = useState(false);
  const [assignTargetByTxKey, setAssignTargetByTxKey] = useState<
    Record<string, string>
  >({});
  const [reconcilingTxKey, setReconcilingTxKey] = useState('');
  const [reconciledMap, setReconciledMap] = useState<Record<string, string>>(
    () => {
      try {
        const raw = window.localStorage.getItem(RECONCILED_UNMATCHED_STORAGE_KEY);
        return raw ? (JSON.parse(raw) as Record<string, string>) : {};
      } catch {
        return {};
      }
    }
  );

  // Telegram Bot notification preferences
  const [tgStatus, setTgStatus] = useState<TelegramServerStatus | null>(null);
  const [checkingTg, setCheckingTg] = useState(false);
  const [tgTestError, setTgTestError] = useState('');
  const [tgNotifyRevision, setTgNotifyRevision] = useState(
    notificationSettings.telegramNotifyRevision
  );
  const [tgNotifyMessage, setTgNotifyMessage] = useState(
    notificationSettings.telegramNotifyMessage
  );
  const [tgNotifyDeadline, setTgNotifyDeadline] = useState(
    notificationSettings.telegramNotifyDeadline
  );
  const [testingTg, setTestingTg] = useState(false);
  const [sendingDigest, setSendingDigest] = useState(false);

  const webhookUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/payments/pay-personal-webhook`
      : '/api/payments/pay-personal-webhook';

  const generatedAppsScriptCode = `// Google Apps Script: Đọc Email biến động số dư Gmail & bắn thẳng về AssignTrack
// Cách cài (chỉ làm 1 lần): script.google.com -> Dự án mới -> Dán code -> Lưu -> Chạy setupTrigger()

const WEBHOOK_URL = '${webhookUrl}';
const SECRET_KEY = '${ppSecretKey || 'NHAP_SECRET_KEY_CUA_BAN'}';
const PROCESSED_LABEL = 'AssignTrack_Paid';

function checkBankEmails() {
  let label = GmailApp.getUserLabelByName(PROCESSED_LABEL);
  if (!label) label = GmailApp.createLabel(PROCESSED_LABEL);

  const query = 'newer_than:1d -label:' + PROCESSED_LABEL + ' (biến động OR "số dư" OR "giao dịch" OR "chuyển khoản" OR "VND" OR "VNĐ")';
  const threads = GmailApp.search(query, 0, 20);

  for (const thread of threads) {
    const messages = thread.getMessages();
    for (const msg of messages) {
      const payloadObj = {
        source: 'google_apps_script',
        messageId: msg.getId(),
        from: msg.getFrom(),
        subject: msg.getSubject(),
        emailBody: msg.getPlainBody() || msg.getBody().replace(/<[^>]+>/g, ' '),
        transactionDate: msg.getDate().toISOString()
      };
      const serialized = JSON.stringify(payloadObj);
      const ts = String(Math.floor(Date.now() / 1000));
      const sigBytes = Utilities.computeHmacSha256Signature(ts + '.' + serialized, SECRET_KEY);
      const sigHex = sigBytes.map(b => ('0' + (b & 0xff).toString(16)).slice(-2)).join('');

      const resp = UrlFetchApp.fetch(WEBHOOK_URL, {
        method: 'post',
        contentType: 'application/json',
        headers: {
          'Content-Type': 'application/json',
          'X-SePay-Timestamp': ts,
          'X-SePay-Signature': 'sha256=' + sigHex
        },
        payload: serialized,
        muteHttpExceptions: true
      });
      Logger.log(msg.getSubject() + ' => ' + resp.getResponseCode() + ' ' + resp.getContentText());
    }
    thread.addLabel(label);
  }
}

function setupTrigger() {
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === 'checkBankEmails') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('checkBankEmails').timeBased().everyMinutes(1).create();
  checkBankEmails();
}`;

  useEffect(() => {
    setBankName(bankSettings.bankName || '');
    setAccountNumber(bankSettings.accountNumber || '');
    setAccountName(bankSettings.accountName || '');
    setVietqrBankBin(bankSettings.vietqrBankBin || '');
  }, [bankSettings]);

  useEffect(() => {
    void fetchPayPersonalWebhookConfig().then((cfg) => {
      if (!cfg) return;
      setPpEnabled(cfg.enabled);
      setPpSecretKey(cfg.secretKey || '');
      if (Array.isArray(cfg.codePrefixes) && cfg.codePrefixes.length > 0) {
        setPpPrefixes(cfg.codePrefixes.join(', '));
      }
    });
  }, []);

  useEffect(() => {
    setTgNotifyRevision(notificationSettings.telegramNotifyRevision);
    setTgNotifyMessage(notificationSettings.telegramNotifyMessage);
    setTgNotifyDeadline(notificationSettings.telegramNotifyDeadline);
  }, [notificationSettings]);

  const checkTelegramConnection = useCallback(async () => {
    setCheckingTg(true);
    try {
      const res = await fetchTelegramServerStatus();
      setTgStatus(res);
    } catch (err) {
      setTgStatus({
        configured: false,
        error:
          err instanceof Error
            ? err.message
            : 'Không thể kết nối tới API kiểm tra Telegram.',
      });
    } finally {
      setCheckingTg(false);
    }
  }, []);

  const loadUnmatchedTransactions = useCallback(async () => {
    setLoadingUnmatched(true);
    try {
      const headers = await getAdminAuthHeaders();
      const res = await fetch('/api/payments/ledger', { headers });
      if (!res.ok) {
        setUnmatchedTransactions([]);
        return;
      }
      const json = (await res.json().catch(() => ({}))) as {
        unmatchedTransactions?: unknown;
        ledger?: Record<string, unknown>;
      };
      const rawList = Array.isArray(json.unmatchedTransactions)
        ? json.unmatchedTransactions
        : Array.isArray(json.ledger?.unmatchedTransactions)
          ? (json.ledger?.unmatchedTransactions as unknown[])
          : [];
      setUnmatchedTransactions(rawList as UnmatchedTransactionItem[]);
    } catch {
      setUnmatchedTransactions([]);
    } finally {
      setLoadingUnmatched(false);
    }
  }, []);

  useEffect(() => {
    void checkTelegramConnection();
    void loadUnmatchedTransactions();
  }, [checkTelegramConnection, loadUnmatchedTransactions]);

  const handleAssignUnmatchedTxToOrder = async (
    tx: UnmatchedTransactionItem,
    txKey: string
  ) => {
    const targetOrderId = assignTargetByTxKey[txKey];
    if (!targetOrderId) {
      onToast('Vui lòng chọn đơn hàng cần cộng khoản chuyển khoản này.');
      return;
    }
    const ord = orders.find((o) => o.id === targetOrderId);
    if (!ord) {
      onToast('Không tìm thấy đơn hàng đã chọn.');
      return;
    }
    const txAmount = Math.max(0, Math.round(Number(tx.amount ?? tx.transferAmount ?? 0)));
    if (txAmount <= 0) {
      onToast('Số tiền giao dịch không hợp lệ.');
      return;
    }

    setReconcilingTxKey(txKey);
    try {
      const nextPaid = (ord.paidAmount || 0) + txAmount;
      const nextPaymentStatus = computePaymentStatus(ord.totalAmount || 0, nextPaid);
      const isNowFullyPaid = nextPaymentStatus === 'fully_paid';
      const depositMet =
        nextPaid > 0 && nextPaid >= (ord.depositAmount > 0 ? ord.depositAmount : 1);
      const hasApprovedFinal = (ord.attachments || []).some(
        (att) =>
          att.category === 'final' &&
          !att.isBackup &&
          att.qaStatus !== 'pending_qa' &&
          att.qaStatus !== 'rejected'
      );

      let nextStage = ord.stage;
      let nextOrderStatus = ord.orderStatus;
      let nextProgress = ord.progressPercent;

      if (ord.stage === 'quoted' && depositMet) {
        nextStage = 'research';
        nextProgress = Math.max(nextProgress, 25);
      }
      if (
        isNowFullyPaid &&
        (ord.stage === 'awaiting_final_payment' || hasApprovedFinal)
      ) {
        nextStage = 'delivered_revision';
        nextOrderStatus = 'completed';
        nextProgress = 100;
      }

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

      const nextReconciled = { ...reconciledMap, [txKey]: ord.orderCode };
      setReconciledMap(nextReconciled);
      try {
        window.localStorage.setItem(
          RECONCILED_UNMATCHED_STORAGE_KEY,
          JSON.stringify(nextReconciled)
        );
      } catch {
        // ignore
      }
      onToast(
        `Đã cộng +${formatVnd(txAmount)} vào đơn #${ord.orderCode} (${
          isNowFullyPaid ? 'Đã đủ tiền' : 'Cọc / 1 phần'
        }).`
      );
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Không thể gán giao dịch vào đơn.'
      );
    } finally {
      setReconcilingTxKey('');
    }
  };

  const handleSaveAll = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAll(true);
    const resolvedBin = resolveVietQrBankBin(vietqrBankBin || bankName);
    if (resolvedBin && resolvedBin !== vietqrBankBin) {
      setVietqrBankBin(resolvedBin);
    }
    try {
      await Promise.all([
        saveBankSettings(
          {
            qrMode: 'vietqr_dynamic',
            uploadedQrUrl: '',
            bankName,
            accountNumber: accountNumber.trim().replace(/\s+/g, ''),
            accountName,
            vietqrBankBin: resolvedBin || vietqrBankBin.trim(),
            vietqrTemplate: 'compact2',
          },
          orders
        ),
        savePayPersonalWebhookConfig({
          enabled: ppEnabled,
          authType: 'hmac',
          secretKey: ppSecretKey.trim(),
          codePrefixes: ppPrefixes
            .split(',')
            .map((s) => s.trim().toUpperCase())
            .filter(Boolean),
        }),
      ]);
      onToast('Đã lưu cài đặt thanh toán VietQR & Pay Personal!');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Lưu cài đặt thất bại.');
    } finally {
      setSavingAll(false);
    }
  };

  const handleToggleNotifPref = async (
    field: 'revision' | 'message' | 'deadline',
    value: boolean
  ) => {
    const next = {
      telegramNotifyRevision: field === 'revision' ? value : tgNotifyRevision,
      telegramNotifyMessage: field === 'message' ? value : tgNotifyMessage,
      telegramNotifyDeadline: field === 'deadline' ? value : tgNotifyDeadline,
    };
    setTgNotifyRevision(next.telegramNotifyRevision);
    setTgNotifyMessage(next.telegramNotifyMessage);
    setTgNotifyDeadline(next.telegramNotifyDeadline);
    try {
      await saveNotificationSettings(next);
      onToast('Đã lưu tùy chọn thông báo Telegram.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Không thể lưu tùy chọn Telegram.');
    }
  };

  const handleTestTelegram = async () => {
    setTestingTg(true);
    setTgTestError('');
    try {
      await sendTelegramTestAlert();
      onToast('Đã gửi tin nhắn thử nghiệm tới Telegram của bạn.');
      void checkTelegramConnection();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gửi tin test Telegram thất bại.';
      setTgTestError(msg);
      onToast(msg);
    } finally {
      setTestingTg(false);
    }
  };

  const handleSendDeadlineDigest = async () => {
    setSendingDigest(true);
    try {
      const urgentOrders = orders
        .filter((o) => o.orderStatus === 'active')
        .map((o) => ({ order: o, deadline: evaluateDeadline(o.deadlineAt, Date.now(), o.orderStatus) }))
        .filter(({ deadline }) => deadline.level === 'due_soon' || deadline.level === 'urgent' || deadline.level === 'overdue');

      const lines =
        urgentOrders.length === 0
          ? ['Hiện tại không có đơn hàng nào quá hạn hoặc sắp đến hạn trong 24 giờ tới.']
          : urgentOrders.slice(0, 10).map(
              ({ order, deadline }) =>
                `#${order.orderCode} · ${order.subject} (${deadline.label} · Hạn: ${formatDateTime(order.deadlineAt)})`
            );

      const res = await sendTelegramAdminAlert({
        title: `Tổng hợp Deadline khẩn (${urgentOrders.length} đơn)`,
        lines,
      });
      if (!res.ok) {
        throw new Error(res.error || 'Không thể gửi tổng hợp Deadline qua Telegram.');
      }
      onToast(
        urgentOrders.length > 0
          ? `Đã gửi tổng hợp ${urgentOrders.length} đơn sắp hạn lên Telegram.`
          : 'Đã gửi báo cáo (hiện không có đơn khẩn) lên Telegram.'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gửi tổng hợp Telegram thất bại.');
    } finally {
      setSendingDigest(false);
    }
  };

  const resolvedPreviewBin = resolveVietQrBankBin(vietqrBankBin || bankName);
  const previewVietQr =
    resolvedPreviewBin && accountNumber
      ? buildVietQrUrl({
          bankBin: resolvedPreviewBin,
          accountNumber,
          template: 'compact2',
          amount: 500000,
          addInfo: 'THANH TOAN ASG2026001',
          accountName,
        })
      : '';

  return (
    <form onSubmit={handleSaveAll} className="max-w-3xl space-y-5">
      <div>
        <h2 className="text-lg font-bold text-slate-900">
          Cài đặt Thanh toán Tự động (VietQR · Pay Personal · Telegram)
        </h2>
        <p className="text-xs text-zinc-500 mt-0.5">
          Thiết lập 1 lần duy nhất: VietQR tự động nhúng số tiền &amp; mã đơn, Pay Personal / Google Apps Script tự xác nhận hoàn thành và mở khóa tải bài.
        </p>
      </div>

      {/* 1. Tài khoản ngân hàng & VietQR tự động */}
      <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2 pb-2.5 border-b border-zinc-100">
          <QrCode className="w-4 h-4 text-[#12489B]" />
          <h3 className="text-sm font-semibold text-slate-900">
            1. Tài khoản nhận tiền (VietQR Động tự động theo đơn)
          </h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label className="block text-xs font-medium text-zinc-700 mb-1">
              Tên ngân hàng
            </label>
            <input
              type="text"
              value={bankName}
              onChange={(e) => setBankName(e.target.value)}
              placeholder="VD: MBBank / Vietcombank / ACB"
              className="w-full px-3 py-2 text-sm bg-zinc-50 border border-zinc-200 rounded-lg focus:outline-none focus:border-[#12489B]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-700 mb-1">
              Mã Ngân hàng / BIN VietQR
            </label>
            <input
              type="text"
              value={vietqrBankBin}
              onChange={(e) => setVietqrBankBin(e.target.value)}
              placeholder="VD: MB, VCB, TCB, ACB hoặc 970422"
              className="w-full px-3 py-2 text-sm font-mono bg-zinc-50 border border-zinc-200 rounded-lg focus:outline-none focus:border-[#12489B]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-700 mb-1">
              Số tài khoản
            </label>
            <input
              type="text"
              value={accountNumber}
              onChange={(e) => setAccountNumber(e.target.value)}
              placeholder="VD: 1029384756"
              className="w-full px-3 py-2 text-sm font-mono bg-zinc-50 border border-zinc-200 rounded-lg focus:outline-none focus:border-[#12489B]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-700 mb-1">
              Tên chủ tài khoản
            </label>
            <input
              type="text"
              value={accountName}
              onChange={(e) => setAccountName(e.target.value)}
              placeholder="VD: NGUYEN VAN A"
              className="w-full px-3 py-2 text-sm uppercase bg-zinc-50 border border-zinc-200 rounded-lg focus:outline-none focus:border-[#12489B]"
            />
          </div>
        </div>

        {previewVietQr && (
          <div className="flex items-center gap-4 pt-2 border-t border-zinc-100">
            <img
              src={previewVietQr}
              alt="VietQR Preview"
              className="w-24 h-24 object-contain rounded-lg border border-zinc-200 bg-white p-1 shrink-0"
            />
            <p className="text-xs text-zinc-600 leading-relaxed">
              Mã VietQR sẽ tự động nhúng đúng <strong>số tiền cần trả</strong> và{' '}
              <strong>nội dung mã đơn</strong> (VD: <code className="font-mono">THANH TOAN ASG2026001</code>) cho từng khách hàng.
            </p>
          </div>
        )}
      </div>

      {/* 2. Pay Personal & Google Apps Script Auto-Unlock */}
      <div className="bg-white border border-emerald-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-zinc-100">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-700" />
            <h3 className="text-sm font-semibold text-slate-900">
              2. Pay Personal &amp; Google Apps Script (Tự xác nhận &amp; Mở khóa bài)
            </h3>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={ppEnabled}
              onChange={(e) => setPpEnabled(e.target.checked)}
              className="w-4 h-4 accent-emerald-600"
            />
            <span>{ppEnabled ? 'Đang bật tự động' : 'Đang tắt'}</span>
          </label>
        </div>

        <div className="space-y-3 text-xs">
          <div>
            <label className="block font-medium text-zinc-700 mb-1">
              Webhook URL (Dán vào Pay Personal hoặc Google Apps Script)
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={webhookUrl}
                className="flex-1 px-3 py-2 font-mono bg-zinc-50 border border-zinc-200 rounded-lg text-slate-800"
              />
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(webhookUrl);
                  setCopiedField('url');
                  window.setTimeout(() => setCopiedField(''), 1500);
                  onToast('Đã copy Webhook URL!');
                }}
                className="btn-press px-3 py-2 font-semibold bg-zinc-100 hover:bg-zinc-200 text-slate-800 rounded-lg inline-flex items-center gap-1"
              >
                {copiedField === 'url' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>Copy</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-zinc-700 mb-1">
                Secret Key (HMAC-SHA256)
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={ppSecretKey}
                  onChange={(e) => setPpSecretKey(e.target.value)}
                  placeholder="Bấm Tạo mã..."
                  className="flex-1 px-3 py-2 font-mono bg-zinc-50 border border-zinc-200 rounded-lg"
                />
                <button
                  type="button"
                  onClick={() => {
                    const bytes = new Uint8Array(20);
                    crypto.getRandomValues(bytes);
                    setPpSecretKey(Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(''));
                  }}
                  className="btn-press px-2.5 py-2 font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-lg hover:bg-emerald-100 shrink-0"
                >
                  Tạo mã
                </button>
              </div>
            </div>

            <div>
              <label className="block font-medium text-zinc-700 mb-1">
                Tiền tố mã đơn nhận diện
              </label>
              <input
                type="text"
                value={ppPrefixes}
                onChange={(e) => setPpPrefixes(e.target.value)}
                placeholder="ASG, AS, DH, ORD"
                className="w-full px-3 py-2 font-mono bg-zinc-50 border border-zinc-200 rounded-lg"
              />
            </div>
          </div>

          <div className="pt-2 border-t border-zinc-100 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(generatedAppsScriptCode);
                  setCopiedField('gas');
                  window.setTimeout(() => setCopiedField(''), 1500);
                  onToast('Đã copy toàn bộ code Google Apps Script!');
                }}
                className="btn-press px-3 py-1.5 font-bold bg-[#12489B] hover:bg-[#0B2559] text-white rounded-lg inline-flex items-center gap-1.5"
              >
                {copiedField === 'gas' ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
                <span>Copy Code Google Apps Script</span>
              </button>
              <button
                type="button"
                onClick={() => setShowGasCode((v) => !v)}
                className="btn-press px-2.5 py-1.5 font-semibold bg-zinc-100 hover:bg-zinc-200 text-slate-700 rounded-lg"
              >
                {showGasCode ? 'Ẩn code' : 'Xem code'}
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={ppTestOrderCode}
                onChange={(e) => setPpTestOrderCode(e.target.value)}
                placeholder="Mã đơn test..."
                className="px-2.5 py-1.5 font-mono bg-zinc-50 border border-zinc-200 rounded-lg w-36"
              />
              <button
                type="button"
                disabled={testingPp}
                onClick={async () => {
                  const targetCode = ppTestOrderCode.trim() || orders[0]?.orderCode || 'ASG2026001';
                  setTestingPp(true);
                  try {
                    const res = await testPayPersonalWebhookLive({ orderCode: targetCode, amount: 500000 });
                    if (!res.ok) throw new Error(res.error || 'Test webhook thất bại.');
                    onToast(`Test thành công đơn #${targetCode}! (${res.paidConfirmed ? 'Đã mở khóa tự động' : 'Đã ghi nhận'})`);
                  } catch (err) {
                    onToast(err instanceof Error ? err.message : 'Lỗi test webhook.');
                  } finally {
                    setTestingPp(false);
                  }
                }}
                className="btn-press px-3 py-1.5 font-semibold bg-slate-800 hover:bg-slate-900 text-white rounded-lg disabled:opacity-50"
              >
                {testingPp ? 'Đang bắn...' : 'Bắn tín hiệu Test'}
              </button>
            </div>
          </div>

          {showGasCode && (
            <pre className="p-3 rounded-lg bg-slate-900 text-emerald-300 text-[10.5px] font-mono overflow-x-auto max-h-[240px] leading-relaxed">
              {generatedAppsScriptCode}
            </pre>
          )}

          {/* Unmatched Transactions Queue */}
          <div className="pt-3 border-t border-zinc-100 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle
                  className={`w-4 h-4 ${
                    unmatchedTransactions.length > 0
                      ? 'text-[#D97706]'
                      : 'text-zinc-400'
                  }`}
                />
                <span className="text-xs font-semibold text-slate-900">
                  Giao dịch chưa khớp mã đơn (unmatchedTransactions)
                </span>
                <span
                  className={`px-2 py-0.5 text-[11px] font-mono font-semibold rounded-full border ${
                    unmatchedTransactions.length > 0
                      ? 'bg-amber-50 text-[#D97706] border-amber-200'
                      : 'bg-zinc-100 text-zinc-600 border-zinc-200'
                  }`}
                >
                  {unmatchedTransactions.length}
                </span>
              </div>
              <button
                type="button"
                disabled={loadingUnmatched}
                onClick={() => void loadUnmatchedTransactions()}
                className="btn-press inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-zinc-100 hover:bg-zinc-200 text-slate-700 rounded-md disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3 h-3 ${loadingUnmatched ? 'animate-spin' : ''}`}
                />
                <span>Làm mới sổ cái</span>
              </button>
            </div>

            {unmatchedTransactions.length === 0 ? (
              <p className="text-xs text-zinc-500 bg-zinc-50 border border-zinc-200/80 rounded-lg px-3 py-2.5">
                Hiện chưa có giao dịch chuyển khoản nào bị lệch hoặc thiếu mã đơn trong sổ cái Pay Personal.
              </p>
            ) : (
              <div className="divide-y divide-amber-200/70 border border-amber-200 rounded-xl bg-amber-50/40 overflow-hidden">
                {unmatchedTransactions.map((tx, idx) => {
                  const txKey =
                    tx.txKey ||
                    tx.id ||
                    tx.referenceCode ||
                    `unmatched_${idx}_${tx.amount ?? tx.transferAmount ?? 0}`;
                  const amount = Math.max(
                    0,
                    Math.round(Number(tx.amount ?? tx.transferAmount ?? 0))
                  );
                  const rawContent =
                    (tx.content || tx.description || '').trim() ||
                    'Không rõ nội dung chuyển khoản';
                  const rawTime = tx.transactionDate || tx.receivedAt || '';
                  const parsedMs = rawTime ? new Date(rawTime).getTime() : NaN;
                  const timeLabel = Number.isFinite(parsedMs)
                    ? formatDateTime(parsedMs)
                    : rawTime || 'Vừa nhận';
                  const assignedCode = reconciledMap[txKey];
                  const candidateOrders = orders.filter(
                    (o) =>
                      o.orderStatus !== 'cancelled' &&
                      o.paymentStatus !== 'fully_paid'
                  );

                  return (
                    <div
                      key={txKey}
                      className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-xs font-bold text-[#16A34A] tabular-nums">
                            +{formatVnd(amount)}
                          </span>
                          <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-white border border-zinc-200 text-slate-700">
                            {tx.gateway || 'Ngân hàng'}
                          </span>
                          <span className="text-[11px] font-mono text-zinc-500">
                            {timeLabel}
                          </span>
                          {tx.referenceCode && (
                            <span className="text-[11px] font-mono text-zinc-500">
                              Ref: {tx.referenceCode}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <p className="text-xs text-slate-800 font-mono break-all">
                            {rawContent}
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              void copyTextToClipboard(rawContent);
                              onToast('Đã chép nội dung chuyển khoản.');
                            }}
                            title="Chép nội dung chuyển khoản"
                            className="btn-press p-1 text-zinc-500 hover:text-slate-900 rounded shrink-0"
                          >
                            <Copy className="w-3 h-3" />
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {assignedCode ? (
                          <span className="px-2.5 py-1 text-[11px] font-semibold rounded-md bg-emerald-50 text-[#16A34A] border border-emerald-200">
                            Đã cộng vào #{assignedCode}
                          </span>
                        ) : (
                          <>
                            <select
                              value={assignTargetByTxKey[txKey] || ''}
                              onChange={(e) =>
                                setAssignTargetByTxKey((prev) => ({
                                  ...prev,
                                  [txKey]: e.target.value,
                                }))
                              }
                              className="px-2 py-1.5 text-xs bg-white border border-zinc-200 rounded-lg max-w-[190px]"
                            >
                              <option value="">Chọn đơn gán tay...</option>
                              {candidateOrders.map((o) => (
                                <option key={o.id} value={o.id}>
                                  #{o.orderCode} · {o.clientDisplayName}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={reconcilingTxKey === txKey}
                              onClick={() =>
                                void handleAssignUnmatchedTxToOrder(tx, txKey)
                              }
                              className="btn-press px-2.5 py-1.5 text-xs font-semibold bg-[#12489B] text-white hover:bg-[#0B2559] rounded-lg disabled:opacity-50 whitespace-nowrap"
                            >
                              {reconcilingTxKey === txKey
                                ? 'Đang gán...'
                                : 'Cộng vào đơn'}
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 3. Telegram Bot Alerts */}
      <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-[#12489B]" />
            <h3 className="text-sm font-semibold text-slate-900">
              3. Cảnh báo tự động qua Telegram Bot
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <span className={`text-xs font-medium ${tgStatus?.configured && tgStatus.botReachable ? 'text-[#16A34A]' : 'text-[#D97706]'}`}>
              {checkingTg
                ? 'Đang kiểm tra...'
                : tgStatus?.configured && tgStatus.botReachable
                ? `Đã kết nối @${tgStatus.botUsername || 'Bot'}`
                : 'Chưa kết nối Telegram'}
            </span>
            <button
              type="button"
              disabled={checkingTg}
              onClick={() => void checkTelegramConnection()}
              className="btn-press p-1.5 bg-zinc-100 hover:bg-zinc-200 rounded-md"
            >
              <RefreshCw className={`w-3 h-3 ${checkingTg ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        <div className="space-y-2 text-xs">
          <label className="flex items-center gap-2 text-slate-800 cursor-pointer">
            <input type="checkbox" checked={tgNotifyRevision} onChange={(e) => handleToggleNotifPref('revision', e.target.checked)} className="w-4 h-4 accent-[#12489B]" />
            <span>Báo ngay khi khách gửi Yêu cầu chỉnh sửa (Revision)</span>
          </label>
          <label className="flex items-center gap-2 text-slate-800 cursor-pointer">
            <input type="checkbox" checked={tgNotifyMessage} onChange={(e) => handleToggleNotifPref('message', e.target.checked)} className="w-4 h-4 accent-[#12489B]" />
            <span>Báo ngay khi khách nhắn tin trong Chat 48h</span>
          </label>
          <label className="flex items-center gap-2 text-slate-800 cursor-pointer">
            <input type="checkbox" checked={tgNotifyDeadline} onChange={(e) => handleToggleNotifPref('deadline', e.target.checked)} className="w-4 h-4 accent-[#12489B]" />
            <span>Tự nhắc đơn sắp hạn (&lt;24h, &lt;6h)</span>
          </label>
        </div>

        {tgTestError && (
          <p className="text-xs text-[#DC2626] bg-red-50 border border-red-200 px-3 py-2 rounded-lg">{tgTestError}</p>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-zinc-100">
          <button type="button" disabled={testingTg} onClick={handleTestTelegram} className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#0F172A] text-white rounded-lg hover:bg-slate-800 disabled:opacity-45">
            <Send className="w-3.5 h-3.5" />
            <span>{testingTg ? 'Đang gửi...' : 'Test Telegram'}</span>
          </button>
          <button type="button" disabled={sendingDigest} onClick={handleSendDeadlineDigest} className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-50 text-[#12489B] border border-blue-200 rounded-lg hover:bg-blue-100 disabled:opacity-45">
            <Bell className="w-3.5 h-3.5" />
            <span>{sendingDigest ? 'Đang gửi...' : 'Gửi tổng hợp Deadline'}</span>
          </button>
        </div>
      </div>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={savingAll}
          className="btn-press px-6 py-2.5 text-sm font-semibold bg-[#12489B] text-white rounded-lg hover:bg-[#0B2559] disabled:opacity-45"
        >
          {savingAll ? 'Đang lưu...' : 'Lưu toàn bộ cài đặt (1 lần)'}
        </button>
      </div>
    </form>
  );
}
