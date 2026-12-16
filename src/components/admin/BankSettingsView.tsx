import { useCallback, useEffect, useState } from 'react';
import { Bell, Check, Copy, QrCode, RefreshCw, Send, ShieldCheck, Wallet } from 'lucide-react';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  TelegramServerStatus,
  fetchTelegramServerStatus,
  saveBankSettings,
  saveNotificationSettings,
  sendTelegramAdminAlert,
  sendTelegramTestAlert,
} from '../../services/firestoreService';
import {
  PayPersonalWebhookEventDto,
  fetchPayPersonalWebhookConfig,
  fetchPayPersonalWebhookEvents,
  fetchPayPersonalWebhookSecret,
  savePayPersonalWebhookConfig,
  testPayPersonalWebhookLive,
} from '../../services/apiClient';
import { adminCreditCustomerWallet } from '../../services/walletClient';
import { NAPAS_BANKS } from '../../lib/napasBanks';
import { buildVietQrUrl, copyTextToClipboard, evaluateDeadline, formatDateTime, resolveVietQrBankBin } from '../../lib/utils';
import {
  BankSettings,
  NotificationSettings,
  OrderRecord,
} from '../../types/domain';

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
  const [qrMode, setQrMode] = useState<'vietqr_dynamic' | 'uploaded_default'>(
    bankSettings.qrMode === 'uploaded_default' ? 'uploaded_default' : 'vietqr_dynamic'
  );
  const [uploadedQrUrl, setUploadedQrUrl] = useState(bankSettings.uploadedQrUrl || '');
  const [bankName, setBankName] = useState(bankSettings.bankName || '');
  const [accountNumber, setAccountNumber] = useState(bankSettings.accountNumber || '');
  const [accountName, setAccountName] = useState(bankSettings.accountName || '');
  const [vietqrBankBin, setVietqrBankBin] = useState(bankSettings.vietqrBankBin || '');
  const [savingAll, setSavingAll] = useState(false);

  // Pay Personal + Google Apps Script Webhook (1-time permanent setup)
  const [ppEnabled, setPpEnabled] = useState(true);
  const [ppSecretKey, setPpSecretKey] = useState('');
  const [ppHasSavedSecret, setPpHasSavedSecret] = useState(false);
  const [ppPrefixes, setPpPrefixes] = useState('ASG, AS, DH, ORD, PAY, TT');
  const [testingPp, setTestingPp] = useState(false);
  const [ppTestOrderCode, setPpTestOrderCode] = useState('');
  const [copiedField, setCopiedField] = useState('');
  const [showGasCode, setShowGasCode] = useState(false);
  const [webhookEvents, setWebhookEvents] = useState<PayPersonalWebhookEventDto[]>([]);
  const [loadingEvents, setLoadingEvents] = useState(false);

  // Admin Wallet Credit
  const [creditTarget, setCreditTarget] = useState('');
  const [creditAmount, setCreditAmount] = useState('50000');
  const [creditNote, setCreditNote] = useState('Nạp ví thủ công bởi Admin');
  const [creditingWallet, setCreditingWallet] = useState(false);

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

  const webhookUrl = (() => {
    if (typeof window === 'undefined') {
      return 'https://assignmart.forum/api/payments/pay-personal-webhook';
    }
    const host = window.location.hostname.toLowerCase();
    // Always use canonical non-redirecting apex assignmart.forum in production so GAS UrlFetchApp POST never hits a 308 redirect
    if (
      host === 'assignmart.forum' ||
      host === 'www.assignmart.forum' ||
      host === 'assigntrack.site' ||
      host === 'www.assigntrack.site'
    ) {
      return 'https://assignmart.forum/api/payments/pay-personal-webhook';
    }
    return `${window.location.origin}/api/payments/pay-personal-webhook`;
  })();

  const buildAppsScriptCode = (rawSecret: string) => {
    const escaped = (rawSecret || 'NHAP_SECRET_KEY_CUA_BAN').replace(
      /['\\]/g,
      '\\$&'
    );
    return `// Google Apps Script v2: Đọc Email biến động số dư Gmail & bắn thẳng về AssignMart (Hỗ trợ cả mở khóa Đơn ASG & nạp Ví NAPxxxxxx)
// Cách cập nhật: script.google.com -> Mở dự án -> Xóa code cũ -> Dán code mới này -> Lưu (Ctrl+S) -> Chọn hàm resetRecentProcessedEmails() bấm Chạy 1 lần (hoặc setupTrigger() nếu cài mới)

const WEBHOOK_URL = '${webhookUrl}';
const SECRET_KEY = '${escaped}';
const PROCESSED_LABEL = 'AssignMart_Paid';
const PROCESSED_IDS_PROP = 'ASSIGNMART_PROCESSED_MSG_IDS_V2';
const MAX_TRACKED_MSG_IDS = 250;

function getProcessedMsgIds_() {
  try {
    const raw = PropertiesService.getScriptProperties().getProperty(PROCESSED_IDS_PROP);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    return [];
  }
}

function saveProcessedMsgIds_(ids) {
  const trimmed = ids.slice(-MAX_TRACKED_MSG_IDS);
  PropertiesService.getScriptProperties().setProperty(PROCESSED_IDS_PROP, JSON.stringify(trimmed));
}

const TRUSTED_BANK_DOMAINS = [
  'vietcombank.com.vn','mbbank.com.vn','techcombank.com.vn','acb.com.vn','bidv.com.vn',
  'vietinbank.vn','vpbank.com.vn','tpb.vn','tpbank.com.vn','sacombank.com.vn','agribank.com.vn',
  'vib.com.vn','hdbank.com.vn','ocb.com.vn','msb.com.vn','shb.com.vn','eximbank.com.vn',
  'seabank.com.vn','cake.vn','timo.vn','bvbank.net.vn','vietcapitalbank.com.vn',
  'lpbank.com.vn','namabank.com.vn','shinhan.com.vn','abbank.vn','abb.com.vn',
  'kienlongbank.com','pvcombank.com.vn','bacabank.vn','vietbank.com.vn',
  'ncb-bank.vn','vietabank.com.vn','baovietbank.vn','pgbank.com.vn','woori.com.vn'
];

function isTrustedBankEmail_(msg) {
  const from = String(msg.getFrom() || '').toLowerCase();
  const domainMatch = TRUSTED_BANK_DOMAINS.some(function(d) {
    return from.indexOf('@' + d) !== -1 || from.indexOf('.' + d) !== -1;
  });
  if (!domainMatch) return false;
  // Scan up to 30KB of headers so long Gmail/Exchange Received chains never truncate Authentication-Results
  const raw = String(msg.getRawContent() || '').slice(0, 30000).toLowerCase();
  return (
    raw.indexOf('dkim=pass') !== -1 ||
    raw.indexOf('spf=pass') !== -1 ||
    raw.indexOf('dmarc=pass') !== -1 ||
    raw.indexOf('arc=pass') !== -1
  );
}

function detectTransferDirection_(text) {
  const lower = String(text || '').toLowerCase();
  const hasCredit = /(?:\\+\\s*\\d[\\d.,]*\\s*(?:vnd|vnđ|đ)|ghi\\s*có|tiền\\s*vào|nhận\\s*tiền|nhận\\s*được|cộng\\s*tiền)/i.test(lower);
  if (hasCredit) return 'in';
  const hasDebit = /(?:ghi\\s*nợ|trừ\\s*tiền|rút\\s*tiền|chuyển\\s*tiền\\s*(?:nhanh\\s*)?(?:đến|đi|tới|ra\\s*ngoài)|thanh\\s*toán\\s*ra|-\\s*\\d[\\d.,]{3,}\\s*(?:vnd|vnđ|đ))/i.test(lower);
  if (hasDebit) return 'out';
  return 'in';
}

function toAsciiJson_(obj) {
  // Escape non-ASCII Unicode to \\uXXXX so UrlFetchApp never corrupts Vietnamese UTF-8 bytes during HMAC verification
  return JSON.stringify(obj).replace(/[\\u007F-\\uFFFF]/g, function(ch) {
    return '\\\\u' + ('0000' + ch.charCodeAt(0).toString(16)).slice(-4);
  });
}

function hmacHex_(message, key) {
  const sigBytes = Utilities.computeHmacSha256Signature(
    message,
    key,
    Utilities.Charset.UTF_8
  );
  return sigBytes.map(function(b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

function checkBankEmails() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return;
  try {
    let label = GmailApp.getUserLabelByName(PROCESSED_LABEL);
    if (!label) label = GmailApp.createLabel(PROCESSED_LABEL);

    let processedIds = getProcessedMsgIds_();
    const processedSet = new Set(processedIds);

    // Keep Gmail search query concise (avoid 35-domain OR overflow in Gmail search parser); domain auth runs in isTrustedBankEmail_
    const query = 'newer_than:3d (VND OR VNĐ OR "số dư" OR "giao dịch" OR "biến động" OR "chuyển khoản" OR "ghi có" OR "nhận tiền" OR "Cake" OR "VietQR")';
    const threads = GmailApp.search(query, 0, 25);

    for (const thread of threads) {
      const messages = thread.getMessages();
      let allSucceededInThread = true;

      for (const msg of messages) {
        const msgId = msg.getId();
        if (processedSet.has(msgId)) continue;
        if (!isTrustedBankEmail_(msg)) {
          processedSet.add(msgId);
          processedIds.push(msgId);
          continue;
        }

        const plainBody = msg.getPlainBody() || msg.getBody().replace(/<[^>]+>/g, ' ');
        const direction = detectTransferDirection_(msg.getSubject() + ' ' + plainBody);
        if (direction === 'out') {
          processedSet.add(msgId);
          processedIds.push(msgId);
          saveProcessedMsgIds_(processedIds);
          continue;
        }

        const payloadObj = {
          source: 'google_apps_script_v2',
          messageId: msgId,
          transferType: direction,
          from: msg.getFrom(),
          subject: msg.getSubject(),
          emailBody: plainBody,
          transactionDate: msg.getDate().toISOString()
        };
        const serialized = toAsciiJson_(payloadObj);
        const ts = String(Math.floor(Date.now() / 1000));
        const sigHex = hmacHex_(ts + '.' + serialized, SECRET_KEY);
        const msgSigHex = hmacHex_(ts + '.' + msgId, SECRET_KEY);

        const resp = UrlFetchApp.fetch(WEBHOOK_URL, {
          method: 'post',
          contentType: 'application/json; charset=utf-8',
          headers: {
            'X-SePay-Timestamp': ts,
            'X-SePay-Signature': 'sha256=' + sigHex,
            'X-AssignMart-Msg-Sig': 'sha256=' + msgSigHex
          },
          payload: serialized,
          followRedirects: true,
          muteHttpExceptions: true
        });
        const code = resp.getResponseCode();
        Logger.log(msg.getSubject() + ' => ' + code + ' ' + resp.getContentText());

        if (code >= 200 && code < 300) {
          processedSet.add(msgId);
          processedIds.push(msgId);
          processedIds = processedIds.slice(-MAX_TRACKED_MSG_IDS);
          saveProcessedMsgIds_(processedIds);
          msg.star();
        } else {
          allSucceededInThread = false;
        }
      }

      if (allSucceededInThread && messages.length > 0) {
        thread.addLabel(label);
      }
    }
  } finally {
    lock.releaseLock();
  }
}

// Chạy hàm này 1 lần nếu muốn quét bù ngay toàn bộ giao dịch ngân hàng trong 2 ngày gần nhất
function resetRecentProcessedEmails() {
  PropertiesService.getScriptProperties().deleteProperty(PROCESSED_IDS_PROP);
  PropertiesService.getScriptProperties().deleteProperty('ASSIGNTRACK_PROCESSED_MSG_IDS');
  checkBankEmails();
}

function setupTrigger() {
  ScriptApp.getProjectTriggers().forEach(function(t) {
    if (t.getHandlerFunction() === 'checkBankEmails') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('checkBankEmails').timeBased().everyMinutes(1).create();
  checkBankEmails();
}`;
  };

  const generatedAppsScriptCode = buildAppsScriptCode(ppSecretKey);

  useEffect(() => {
    setQrMode(
      bankSettings.qrMode === 'uploaded_default' ? 'uploaded_default' : 'vietqr_dynamic'
    );
    setUploadedQrUrl(bankSettings.uploadedQrUrl || '');
    setBankName(bankSettings.bankName || '');
    setAccountNumber(bankSettings.accountNumber || '');
    setAccountName(bankSettings.accountName || '');
    setVietqrBankBin(bankSettings.vietqrBankBin || '');
  }, [bankSettings]);

  const loadWebhookEvents = useCallback(async () => {
    setLoadingEvents(true);
    try {
      const list = await fetchPayPersonalWebhookEvents();
      setWebhookEvents(list);
    } finally {
      setLoadingEvents(false);
    }
  }, []);

  useEffect(() => {
    void fetchPayPersonalWebhookConfig().then((cfg) => {
      if (!cfg) return;
      setPpEnabled(cfg.enabled);
      setPpSecretKey(cfg.secretKey || '');
      setPpHasSavedSecret(Boolean(cfg.hasSecretKey || cfg.secretKey));
      if (Array.isArray(cfg.codePrefixes) && cfg.codePrefixes.length > 0) {
        setPpPrefixes(cfg.codePrefixes.join(', '));
      }
    });
    void loadWebhookEvents();
  }, [loadWebhookEvents]);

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

  useEffect(() => {
    void checkTelegramConnection();
  }, [checkTelegramConnection]);

  const handleSaveAll = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAll(true);
    const binFromName = resolveVietQrBankBin(bankName);
    const binFromInput = resolveVietQrBankBin(vietqrBankBin);
    const savedOldBin = resolveVietQrBankBin(bankSettings.bankName || '');
    const resolvedBin =
      binFromName && (!binFromInput || (bankName.trim() !== (bankSettings.bankName || '').trim() && binFromInput === savedOldBin))
        ? binFromName
        : binFromInput || binFromName;
    if (resolvedBin && resolvedBin !== vietqrBankBin) {
      setVietqrBankBin(resolvedBin);
    }
    try {
      await Promise.all([
        saveBankSettings(
          {
            qrMode,
            uploadedQrUrl: uploadedQrUrl.trim(),
            bankName,
            accountNumber: accountNumber.trim().replace(/\s+/g, ''),
            accountName,
            vietqrBankBin: resolvedBin || vietqrBankBin.trim(),
            vietqrTemplate: bankSettings?.vietqrTemplate || 'compact2',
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
      if (ppSecretKey.trim()) setPpHasSavedSecret(true);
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
    const prev = {
      telegramNotifyRevision: tgNotifyRevision,
      telegramNotifyMessage: tgNotifyMessage,
      telegramNotifyDeadline: tgNotifyDeadline,
    };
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
      setTgNotifyRevision(prev.telegramNotifyRevision);
      setTgNotifyMessage(prev.telegramNotifyMessage);
      setTgNotifyDeadline(prev.telegramNotifyDeadline);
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
    <div className="max-w-3xl space-y-5">
      <div>
        <h2 className="text-lg font-bold text-slate-900">
          Cài đặt Thanh toán Tự động (VietQR · Pay Personal · Telegram)
        </h2>
        <p className="text-xs text-zinc-500 mt-0.5">
          Thiết lập 1 lần duy nhất: VietQR tự động nhúng số tiền &amp; mã đơn, Pay Personal / Google Apps Script tự xác nhận hoàn thành và mở khóa tải bài.
        </p>
      </div>

      <form onSubmit={handleSaveAll} className="space-y-5">
        {/* 1. Tài khoản ngân hàng & VietQR tự động */}
        <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-zinc-100">
            <div className="flex items-center gap-2">
              <QrCode className="w-4 h-4 text-[#12489B]" />
              <h3 className="text-sm font-semibold text-slate-900">
                1. Tài khoản nhận tiền (VietQR Động tự động theo đơn)
              </h3>
            </div>
            <div className="inline-flex rounded-lg bg-zinc-100 p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setQrMode('vietqr_dynamic')}
                className={`px-2.5 py-1 rounded-md transition-colors ${
                  qrMode === 'vietqr_dynamic'
                    ? 'bg-white text-[#12489B] shadow-xs'
                    : 'text-zinc-600 hover:text-slate-900'
                }`}
              >
                VietQR động
              </button>
              <button
                type="button"
                onClick={() => setQrMode('uploaded_default')}
                className={`px-2.5 py-1 rounded-md transition-colors ${
                  qrMode === 'uploaded_default'
                    ? 'bg-white text-[#12489B] shadow-xs'
                    : 'text-zinc-600 hover:text-slate-900'
                }`}
              >
                Ảnh QR tĩnh
              </button>
            </div>
          </div>

          {qrMode === 'uploaded_default' && (
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">
                URL ảnh mã QR tĩnh (fallback nếu không dùng VietQR động)
              </label>
              <input
                type="url"
                value={uploadedQrUrl}
                onChange={(e) => setUploadedQrUrl(e.target.value)}
                placeholder="https://..."
                className="w-full px-3 py-2 text-sm bg-zinc-50 border border-zinc-200 rounded-lg focus:outline-none focus:border-[#12489B]"
              />
            </div>
          )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-zinc-700 mb-1">
              Chọn nhanh Ngân hàng NAPAS (42 ngân hàng · Tự điền mã BIN VietQR)
            </label>
            <select
              value={
                NAPAS_BANKS.find(
                  (b) =>
                    b.bin === vietqrBankBin.trim() ||
                    b.shortName.toLowerCase() === bankName.trim().toLowerCase()
                )?.bin || ''
              }
              onChange={(e) => {
                const hit = NAPAS_BANKS.find((b) => b.bin === e.target.value);
                if (hit) {
                  setBankName(hit.shortName);
                  setVietqrBankBin(hit.bin);
                }
              }}
              className="w-full px-3 py-2 text-sm bg-zinc-50 border border-zinc-200 rounded-lg focus:outline-none focus:border-[#12489B]"
            >
              <option value="">-- Chọn từ danh sách 42 ngân hàng NAPAS --</option>
              {NAPAS_BANKS.map((b) => (
                <option key={b.bin} value={b.bin}>
                  {b.shortName} ({b.code} · BIN {b.bin}) — {b.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-700 mb-1">
              Tên ngân hàng
            </label>
            <input
              type="text"
              value={bankName}
              onChange={(e) => {
                const nextName = e.target.value;
                setBankName(nextName);
                const autoBin = resolveVietQrBankBin(nextName);
                if (autoBin) {
                  setVietqrBankBin(autoBin);
                }
              }}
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
                onClick={async () => {
                  const ok = await copyTextToClipboard(webhookUrl);
                  if (!ok) {
                    onToast('Không thể sao chép Webhook URL.');
                    return;
                  }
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
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="block font-medium text-zinc-700">
                  Secret Key (HMAC-SHA256)
                </label>
                {ppHasSavedSecret && !ppSecretKey && (
                  <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                    <ShieldCheck className="w-3 h-3" />
                    Đã lưu Secret Key trên server
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={ppSecretKey}
                  onChange={(e) => setPpSecretKey(e.target.value)}
                  placeholder={
                    ppHasSavedSecret
                      ? 'Đã ẩn để bảo mật — nhập mới nếu muốn đổi...'
                      : 'Bấm Tạo mã...'
                  }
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
                onClick={async () => {
                  try {
                    let activeSecret = ppSecretKey.trim();
                    if (activeSecret) {
                      await savePayPersonalWebhookConfig({
                        enabled: ppEnabled,
                        authType: 'hmac',
                        secretKey: activeSecret,
                        codePrefixes: ppPrefixes
                          .split(',')
                          .map((s) => s.trim().toUpperCase())
                          .filter(Boolean),
                      });
                      setPpHasSavedSecret(true);
                    } else {
                      activeSecret = await fetchPayPersonalWebhookSecret();
                      setPpSecretKey(activeSecret);
                      setPpHasSavedSecret(true);
                    }
                    const copied = await copyTextToClipboard(buildAppsScriptCode(activeSecret));
                    if (!copied) {
                      onToast('Không thể sao chép code Google Apps Script vào clipboard.');
                      return;
                    }
                    setCopiedField('gas');
                    window.setTimeout(() => setCopiedField(''), 1800);
                    onToast(
                      'Đã copy Code Google Apps Script v2 (đã gắn sẵn Secret Key thật & domain assignmart.forum)!'
                    );
                  } catch (err) {
                    onToast(
                      err instanceof Error
                        ? err.message
                        : 'Không thể lấy Secret Key để tạo code GAS.'
                    );
                  }
                }}
                className="btn-press px-3 py-1.5 font-bold bg-[#12489B] hover:bg-[#0B2559] text-white rounded-lg inline-flex items-center gap-1.5"
              >
                {copiedField === 'gas' ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
                <span>Copy Code Google Apps Script (Tự nhúng Key)</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  if (!showGasCode && !ppSecretKey.trim()) {
                    try {
                      const s = await fetchPayPersonalWebhookSecret();
                      setPpSecretKey(s);
                      setPpHasSavedSecret(true);
                    } catch {
                      // ignore
                    }
                  }
                  setShowGasCode((v) => !v);
                }}
                className="btn-press px-2.5 py-1.5 font-semibold bg-zinc-100 hover:bg-zinc-200 text-slate-700 rounded-lg"
              >
                {showGasCode ? 'Ẩn code' : 'Xem code'}
              </button>
            </div>
          </div>

          {showGasCode && (
            <pre className="p-3 rounded-lg bg-slate-900 text-emerald-300 text-[10.5px] font-mono overflow-x-auto max-h-[240px] leading-relaxed">
              {generatedAppsScriptCode}
            </pre>
          )}
        </div>
      </div>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={savingAll}
          className="btn-press px-6 py-2.5 text-sm font-semibold bg-[#12489B] text-white rounded-lg hover:bg-[#0B2559] disabled:opacity-45"
        >
          {savingAll ? 'Đang lưu...' : 'Lưu cài đặt Ngân hàng & Webhook'}
        </button>
      </div>
      </form>

      {/* 2.2 Live Webhook Test & Diagnostics (Outside Settings Form) */}
      <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-3.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-zinc-100">
          <span className="text-sm font-semibold text-slate-900">
            Kiểm tra &amp; Nhật ký Tín hiệu Webhook ({webhookEvents.length})
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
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
                const targetCode = ppTestOrderCode.trim() || 'ASG-TEST-DEMO';
                setTestingPp(true);
                try {
                  const res = await testPayPersonalWebhookLive({
                    orderCode: targetCode,
                    amount: 500000,
                    dryRun: true,
                  });
                  if (!res.ok) throw new Error(res.error || 'Test webhook thất bại.');
                  onToast(
                    res.dryRun
                      ? `Test dry-run thành công mã #${targetCode} (không ghi sổ cái thật)!`
                      : `Test thành công đơn #${targetCode}! (${res.paidConfirmed ? 'Đã mở khóa tự động' : 'Đã ghi nhận'})`
                  );
                  void loadWebhookEvents();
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
            <button
              type="button"
              disabled={loadingEvents}
              onClick={() => void loadWebhookEvents()}
              className="btn-press inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-100 hover:bg-zinc-200 text-[11px] font-medium text-slate-700"
            >
              <RefreshCw className={`w-3 h-3 ${loadingEvents ? 'animate-spin' : ''}`} />
              <span>Làm mới log</span>
            </button>
          </div>
        </div>
        {webhookEvents.length === 0 ? (
          <p className="text-[11px] text-zinc-500">
            Chưa có tín hiệu nào được ghi nhận. Hãy bấm &ldquo;Copy Code Google Apps Script (Tự nhúng Key)&rdquo; rồi dán cập nhật lên script.google.com và chạy hàm <code className="font-mono">resetRecentProcessedEmails()</code>.
          </p>
        ) : (
          <div className="max-h-44 overflow-y-auto divide-y divide-zinc-100 rounded-lg border border-zinc-200 bg-zinc-50/60 px-3 text-[11px]">
            {webhookEvents.slice(0, 12).map((ev) => (
              <div key={ev.id} className="py-1.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`px-1.5 py-0.5 rounded font-mono font-bold text-[10px] ${
                      ev.httpStatus === 200 &&
                      (ev.outcome === 'wallet_topup' ||
                        ev.outcome === 'order_unlocked' ||
                        ev.outcome === 'dry_run')
                        ? 'bg-emerald-100 text-emerald-800'
                        : ev.httpStatus >= 400
                        ? 'bg-rose-100 text-rose-800'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {ev.httpStatus} · {ev.outcome}
                  </span>
                  {ev.code && (
                    <span className="font-mono font-bold text-[#0B2559]">#{ev.code}</span>
                  )}
                  {typeof ev.amount === 'number' && ev.amount > 0 && (
                    <span className="font-mono text-emerald-700 font-semibold">
                      +{ev.amount.toLocaleString('vi-VN')}đ
                    </span>
                  )}
                  <span className="text-zinc-600 truncate">{ev.detail}</span>
                </div>
                <span className="font-mono text-[10px] text-zinc-400 shrink-0">
                  {formatDateTime(Date.parse(ev.at) || Date.now())}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 2.5 Admin Wallet Credit */}
      <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-3.5">
        <div className="flex items-center gap-2">
          <Wallet className="w-4 h-4 text-[#12489B]" />
          <h3 className="text-sm font-semibold text-slate-900">
            Cộng / Điều chỉnh Số dư Ví Khách hàng
          </h3>
        </div>
        <p className="text-xs text-zinc-500">
          Dùng khi khách chuyển khoản sai nội dung <code className="font-mono">NAPxxxxxx</code> hoặc cần cộng bù lượt Check AI Turnitin.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
          <input
            type="text"
            value={creditTarget}
            onChange={(e) => setCreditTarget(e.target.value)}
            placeholder="Mã nạp ví khách (VD: NAP123456)..."
            className="px-3 py-2 font-mono uppercase bg-zinc-50 border border-zinc-200 rounded-lg"
          />
          <input
            type="number"
            min={1000}
            step={1000}
            value={creditAmount}
            onChange={(e) => setCreditAmount(e.target.value)}
            placeholder="Số tiền (VNĐ)"
            className="px-3 py-2 font-mono bg-zinc-50 border border-zinc-200 rounded-lg"
          />
          <input
            type="text"
            value={creditNote}
            onChange={(e) => setCreditNote(e.target.value)}
            placeholder="Ghi chú giao dịch..."
            className="px-3 py-2 bg-zinc-50 border border-zinc-200 rounded-lg"
          />
        </div>
        <div className="flex justify-end">
          <button
            type="button"
            disabled={creditingWallet || !creditTarget.trim()}
            onClick={async () => {
              const amt = Number(creditAmount);
              if (!Number.isFinite(amt) || amt <= 0) {
                onToast('Số tiền cộng ví phải lớn hơn 0.');
                return;
              }
              setCreditingWallet(true);
              try {
                const res = await adminCreditCustomerWallet({
                  topupCode: creditTarget.trim().toUpperCase(),
                  amount: amt,
                  note: creditNote.trim() || 'Admin cộng ví thủ công',
                });
                onToast(
                  `Đã cộng ${amt.toLocaleString('vi-VN')}đ cho ${res.email || res.topupCode}. Số dư mới: ${res.balance.toLocaleString('vi-VN')}đ`
                );
                setCreditTarget('');
              } catch (err) {
                onToast(err instanceof Error ? err.message : 'Không thể cộng ví khách.');
              } finally {
                setCreditingWallet(false);
              }
            }}
            className="btn-press px-4 py-2 text-xs font-semibold bg-[#0B2559] hover:bg-[#12489B] text-white rounded-lg disabled:opacity-45"
          >
            {creditingWallet ? 'Đang xử lý...' : 'Cộng số dư Ví'}
          </button>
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
    </div>
  );
}
