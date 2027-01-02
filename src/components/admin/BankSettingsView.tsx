import { StatusBadge, WorkspaceHeader, WorkspaceLoading } from './shared/AdminWorkspacePrimitives';
import { useCallback, useEffect, useState } from 'react';
import { Bell, Check, Copy, QrCode, RefreshCw, Send, ShieldCheck, Unlock, Wallet } from 'lucide-react';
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
  PayPersonalWebhookEventDto,
  adminConfirmOrderPayment,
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
  const [lastSave, setLastSave] = useState<string | null>(null);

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

  // Admin Emergency Order Unlock (1-click)
  const [unlockOrderCode, setUnlockOrderCode] = useState('');
  const [unlockNote, setUnlockNote] = useState('Admin xác nhận thanh toán & mở khóa trực tiếp');
  const [unlockingOrder, setUnlockingOrder] = useState(false);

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
    return `// Google Apps Script v3 (Zero-Quota-Waste): Đọc Email biến động số dư qua Gmail REST API v1 (hoặc GmailApp fallback) & bắn thẳng về AssignMart
// Cách cài/cập nhật: script.google.com -> Mở dự án -> Bật "Dịch vụ (+)" -> chọn "Gmail API" (Gmail v1) -> Dán code này vào Mã.gs -> Lưu (Ctrl+S) -> Chạy resetRecentProcessedEmails() 1 lần

const WEBHOOK_URL = '${webhookUrl}';
const SECRET_KEY = '${escaped}';
const PROCESSED_LABEL = 'AssignMart_Paid';
const PROCESSED_IDS_PROP = 'ASSIGNMART_PROCESSED_MSG_IDS_V2';
const LAST_SCAN_EPOCH_PROP = 'ASSIGNMART_LAST_SCAN_EPOCH_V3';
const QUOTA_COOLDOWN_PROP = 'ASSIGNMART_QUOTA_COOLDOWN_UNTIL_V3';
const MAX_TRACKED_MSG_IDS = 300;
const OVERLAP_WINDOW_SEC = 300; // 5 phút gối đầu an toàn

const TRUSTED_BANK_DOMAINS = [
  'vietcombank.com.vn','mbbank.com.vn','techcombank.com.vn','acb.com.vn','bidv.com.vn',
  'vietinbank.vn','icb.com.vn','vpbank.com.vn','tpb.vn','tpbank.com.vn','sacombank.com.vn',
  'agribank.com.vn','vib.com.vn','hdbank.com.vn','ocb.com.vn','msb.com.vn','shb.com.vn',
  'eximbank.com.vn','seabank.com.vn','cake.vn','timo.vn','bvbank.net.vn',
  'vietcapitalbank.com.vn','lpbank.com.vn','lienvietpostbank.com.vn','namabank.com.vn',
  'shinhan.com.vn','abbank.vn','abb.com.vn','kienlongbank.com','pvcombank.com.vn',
  'bacabank.vn','vietbank.com.vn','ncb-bank.vn','vietabank.com.vn','baovietbank.vn',
  'pgbank.com.vn','woori.com.vn','hsbc.com.vn','uobgroup.com','cimb.com','sc.com',
  'momo.vn','zalopay.vn','vnpay.vn'
];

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

function isTrustedBankSender_(fromStr, authHeaderBlob) {
  const from = String(fromStr || '').toLowerCase();
  const domainMatch = TRUSTED_BANK_DOMAINS.some(function(d) {
    return from.indexOf('@' + d) !== -1 || from.indexOf('.' + d) !== -1;
  });
  if (!domainMatch) return false;
  const auth = String(authHeaderBlob || '').toLowerCase();
  if (!auth) return true;
  return (
    auth.indexOf('dkim=pass') !== -1 ||
    auth.indexOf('spf=pass') !== -1 ||
    auth.indexOf('dmarc=pass') !== -1 ||
    auth.indexOf('arc=pass') !== -1
  );
}

function detectTransferDirection_(text) {
  const lower = String(text || '').toLowerCase();
  const hasCredit = /(?:\\+\\s*(?:(?:vn[đd]|đ)\\s*)?\\d[\\d.,]{2,}|ghi\\s*có|tiền\\s*vào|nhận\\s*tiền|nhận\\s*được|cộng\\s*tiền)/i.test(lower);
  if (hasCredit) return 'in';
  const hasDebit = /(?:ghi\\s*nợ|trích\\s*nợ|trừ\\s*tiền|rút\\s*tiền|thu\\s*phí|nạp\\s*thẻ|mua\\s*(?:mã\\s*)?thẻ|thanh\\s*toán\\s*(?:ra|hóa\\s*đơn|dịch\\s*vụ|thẻ|khoản\\s*vay)|chuyển\\s*tiền\\s*(?:nhanh\\s*)?(?:đến|đi|tới|ra\\s*ngoài|liên\\s*ngân\\s*hàng)|-\\s*(?:(?:vn[đd]|đ)\\s*)?\\d[\\d.,]{2,})/i.test(lower);
  if (hasDebit) return 'out';
  return 'in';
}

function stripHtmlToText_(html) {
  if (!html) return '';
  return String(html)
    .replace(/<style[\\s\\S]*?<\\/style>/gi, ' ')
    .replace(/<script[\\s\\S]*?<\\/script>/gi, ' ')
    .replace(/<br\\s*\\/?>/gi, '\\n')
    .replace(/<\\/(?:p|div|tr|li|td|th|h[1-6])>/gi, '\\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&#43;|&#x2b;/gi, '+')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \\t]+/g, ' ')
    .replace(/\\n{3,}/g, '\\n\\n')
    .trim();
}

function decodeBase64UrlUtf8_(data) {
  if (!data) return '';
  try {
    if (Array.isArray(data)) {
      return Utilities.newBlob(data).getDataAsString('UTF-8');
    }
    const raw = String(data).replace(/\\s+/g, '');
    try {
      const bytesWeb = Utilities.base64DecodeWebSafe(raw, Utilities.Charset.UTF_8);
      return Utilities.newBlob(bytesWeb).getDataAsString('UTF-8');
    } catch (e1) {
      let normalized = raw.replace(/-/g, '+').replace(/_/g, '/');
      while (normalized.length % 4 !== 0) normalized += '=';
      const bytesStd = Utilities.base64Decode(normalized);
      return Utilities.newBlob(bytesStd).getDataAsString('UTF-8');
    }
  } catch (err) {
    Logger.log('decodeBase64UrlUtf8_ failed: ' + err);
    return '';
  }
}

function extractRestPayloadBody_(payload) {
  const plainParts = [];
  const htmlParts = [];
  function walk(part) {
    if (!part) return;
    const mime = String(part.mimeType || '').toLowerCase();
    if (part.body && part.body.data) {
      if (mime === 'text/plain') {
        plainParts.push(decodeBase64UrlUtf8_(part.body.data));
      } else if (mime === 'text/html') {
        htmlParts.push(stripHtmlToText_(decodeBase64UrlUtf8_(part.body.data)));
      }
    }
    if (Array.isArray(part.parts)) {
      for (let i = 0; i < part.parts.length; i++) {
        walk(part.parts[i]);
      }
    }
  }
  walk(payload);
  const plain = plainParts.join('\\n').trim();
  const htmlText = htmlParts.join('\\n').trim();
  if (plain && htmlText && htmlText.length > plain.length + 40) {
    return plain + '\\n' + htmlText;
  }
  return plain || htmlText;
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

function listCandidateMessagesViaRest_(query, maxResults) {
  // 1) Advanced Gmail Service (uses Gmail REST API 1B/day quota, NOT GmailApp built-in quota)
  if (typeof Gmail !== 'undefined' && Gmail.Users && Gmail.Users.Messages) {
    const res = Gmail.Users.Messages.list('me', { q: query, maxResults: maxResults });
    return { mode: 'advanced_gmail', ids: (res && res.messages ? res.messages.map(function(m) { return m.id; }) : []) };
  }
  // 2) Direct Gmail REST API via UrlFetchApp + OAuth token
  const url = 'https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=' + maxResults + '&q=' + encodeURIComponent(query);
  const resp = UrlFetchApp.fetch(url, {
    method: 'get',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true
  });
  if (resp.getResponseCode() === 200) {
    const json = JSON.parse(resp.getContentText() || '{}');
    return { mode: 'rest_urlfetch', ids: (json.messages || []).map(function(m) { return m.id; }) };
  }
  return null;
}

function fetchMessageDetailViaRest_(mode, msgId) {
  let msg = null;
  if (mode === 'advanced_gmail') {
    msg = Gmail.Users.Messages.get('me', msgId, { format: 'full' });
  } else {
    const url = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/' + encodeURIComponent(msgId) + '?format=full';
    const resp = UrlFetchApp.fetch(url, {
      method: 'get',
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
      muteHttpExceptions: true
    });
    if (resp.getResponseCode() !== 200) return null;
    msg = JSON.parse(resp.getContentText() || '{}');
  }
  if (!msg || !msg.payload) return null;
  const headers = msg.payload.headers || [];
  let from = '';
  let subject = '';
  let dateStr = '';
  const authHeaders = [];
  for (let i = 0; i < headers.length; i++) {
    const h = headers[i];
    const name = String(h.name || '').toLowerCase();
    if (name === 'from') from = h.value || '';
    else if (name === 'subject') subject = h.value || '';
    else if (name === 'date') dateStr = h.value || '';
    else if (name === 'authentication-results' || name === 'arc-authentication-results') {
      authHeaders.push(h.value || '');
    }
  }
  const tsMs = Number(msg.internalDate) || Date.parse(dateStr) || Date.now();
  const decodedBody = extractRestPayloadBody_(msg.payload);
  return {
    id: msgId,
    from: from,
    subject: subject,
    authBlob: authHeaders.join('\\n'),
    body: decodedBody || String(msg.snippet || ''),
    dateIso: new Date(tsMs).toISOString()
  };
}

function sendMessageToWebhook_(item) {
  const payloadObj = {
    source: 'google_apps_script_v3',
    messageId: item.id,
    transferType: 'in',
    from: item.from,
    subject: item.subject,
    emailBody: item.body,
    transactionDate: item.dateIso
  };
  const serialized = toAsciiJson_(payloadObj);
  const ts = String(Math.floor(Date.now() / 1000));
  const sigHex = hmacHex_(ts + '.' + serialized, SECRET_KEY);
  const msgSigHex = hmacHex_(ts + '.' + item.id, SECRET_KEY);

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
  Logger.log(item.subject + ' => ' + code + ' ' + resp.getContentText());
  return code;
}

function checkBankEmails() {
  const props = PropertiesService.getScriptProperties();
  const nowSec = Math.floor(Date.now() / 1000);
  const cooldownUntil = Number(props.getProperty(QUOTA_COOLDOWN_PROP) || 0);
  if (cooldownUntil > nowSec) {
    return;
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return;
  try {
    let processedIds = getProcessedMsgIds_();
    const processedSet = new Set(processedIds);
    const markProcessed = function(id) {
      if (!processedSet.has(id)) {
        processedSet.add(id);
        processedIds.push(id);
        processedIds = processedIds.slice(-MAX_TRACKED_MSG_IDS);
        saveProcessedMsgIds_(processedIds);
      }
    };

    const lastScanSec = Number(props.getProperty(LAST_SCAN_EPOCH_PROP) || 0);
    const afterSec = lastScanSec > 0 ? Math.max(0, lastScanSec - OVERLAP_WINDOW_SEC) : (nowSec - 2 * 86400);
    const query = 'after:' + afterSec + ' -from:me (VND OR VNĐ OR "số dư" OR "giao dịch" OR "biến động" OR "chuyển khoản" OR "ghi có" OR "nhận tiền" OR "Cake" OR "VietQR")';

    let restListed = null;
    try {
      restListed = listCandidateMessagesViaRest_(query, 20);
    } catch (restErr) {
      Logger.log('REST Gmail path unavailable, falling back: ' + restErr);
    }

    if (restListed) {
      let hadTransientError = false;
      for (let i = 0; i < restListed.ids.length; i++) {
        const msgId = restListed.ids[i];
        if (processedSet.has(msgId)) continue;
        const item = fetchMessageDetailViaRest_(restListed.mode, msgId);
        if (!item) {
          hadTransientError = true;
          continue;
        }
        if (!isTrustedBankSender_(item.from, item.authBlob)) {
          markProcessed(msgId);
          continue;
        }
        const direction = detectTransferDirection_(item.subject + '\\n' + item.body);
        if (direction === 'out') {
          markProcessed(msgId);
          continue;
        }
        const code = sendMessageToWebhook_(item);
        // Mark processed on 2xx AND terminal 400/422 so non-payment bank emails never loop every minute
        if ((code >= 200 && code < 300) || code === 400 || code === 422) {
          markProcessed(msgId);
        } else {
          hadTransientError = true;
        }
      }
      if (!hadTransientError) {
        props.setProperty(LAST_SCAN_EPOCH_PROP, String(nowSec));
      }
      return;
    }

    // Minimal GmailApp fallback (1 search call when idle; never touches labels when 0 results)
    const threads = GmailApp.search(query + ' -label:' + PROCESSED_LABEL, 0, 10);
    if (threads.length === 0) {
      props.setProperty(LAST_SCAN_EPOCH_PROP, String(nowSec));
      return;
    }
    let hadTransientFallbackErr = false;
    for (let t = 0; t < threads.length; t++) {
      const messages = threads[t].getMessages();
      for (let m = 0; m < messages.length; m++) {
        const msg = messages[m];
        const msgId = msg.getId();
        if (processedSet.has(msgId)) continue;
        const rawHead = String(msg.getRawContent() || '').slice(0, 30000);
        if (!isTrustedBankSender_(msg.getFrom(), rawHead)) {
          markProcessed(msgId);
          continue;
        }
        const plain = msg.getPlainBody() || '';
        const htmlText = stripHtmlToText_(msg.getBody() || '');
        const body = (plain && htmlText && htmlText.length > plain.length + 40) ? (plain + '\\n' + htmlText) : (plain || htmlText);
        const direction = detectTransferDirection_(msg.getSubject() + '\\n' + body);
        if (direction === 'out') {
          markProcessed(msgId);
          continue;
        }
        const code = sendMessageToWebhook_({
          id: msgId,
          from: msg.getFrom(),
          subject: msg.getSubject(),
          body: body,
          dateIso: msg.getDate().toISOString()
        });
        if ((code >= 200 && code < 300) || code === 400 || code === 422) {
          markProcessed(msgId);
        } else {
          hadTransientFallbackErr = true;
        }
      }
    }
    if (!hadTransientFallbackErr) {
      props.setProperty(LAST_SCAN_EPOCH_PROP, String(nowSec));
    }
  } catch (err) {
    const msg = String(err || '');
    Logger.log('checkBankEmails error: ' + msg);
    if (msg.indexOf('quá nhiều lần') !== -1 || msg.indexOf('too many times') !== -1) {
      props.setProperty(QUOTA_COOLDOWN_PROP, String(nowSec + 1800));
    }
  } finally {
    lock.releaseLock();
  }
}

// Chạy hàm này 1 lần nếu muốn quét bù ngay toàn bộ giao dịch ngân hàng trong 48 giờ gần nhất
function resetRecentProcessedEmails() {
  const props = PropertiesService.getScriptProperties();
  props.deleteProperty(PROCESSED_IDS_PROP);
  props.deleteProperty('ASSIGNTRACK_PROCESSED_MSG_IDS');
  props.deleteProperty(LAST_SCAN_EPOCH_PROP);
  props.deleteProperty(QUOTA_COOLDOWN_PROP);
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
      setLastSave(new Date().toLocaleTimeString('vi-VN'));
      onToast('Đã lưu cài đặt thanh toán.');
    } catch (err) {
      setLastSave('');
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
    <div className="min-w-0 space-y-5 tabular-nums [&_input]:min-w-0 [&_select]:min-w-0">
      <WorkspaceHeader title="Thanh toán và cảnh báo" description="Thiết lập tài khoản nhận tiền, xác nhận giao dịch và thông báo Telegram." />

      <form onSubmit={handleSaveAll} className="grid min-w-0 gap-4 xl:grid-cols-2">
        {/* 1. Tài khoản ngân hàng & VietQR tự động */}
        <div className="min-w-0 space-y-4 rounded-xl border border-slate-200/80 bg-white p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-zinc-100">
            <div className="flex items-center gap-2">
              <QrCode className="w-4 h-4 text-[#12489B]" />
              <h3 className="text-sm font-semibold text-slate-900">
                Tài khoản nhận tiền
              </h3>
            </div>
            <div className="inline-flex max-w-full flex-wrap rounded-lg bg-slate-100 p-1 text-xs font-medium">
              <button
                type="button"
                onClick={() => setQrMode('vietqr_dynamic')}
                aria-pressed={qrMode === 'vietqr_dynamic'}
                className={`px-2.5 py-1.5 rounded-md transition-colors ${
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
                aria-pressed={qrMode === 'uploaded_default'}
                className={`px-2.5 py-1.5 rounded-md transition-colors ${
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
                Đường dẫn ảnh QR tĩnh
              </label>
              <input
                type="url"
                value={uploadedQrUrl}
                onChange={(e) => setUploadedQrUrl(e.target.value)}
                placeholder="https://..."
                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#12489B]"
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
              className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#12489B]"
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
              className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#12489B]"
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
              className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#12489B]"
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
              className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#12489B]"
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
              className="w-full px-3 py-2 text-sm uppercase bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#12489B]"
            />
          </div>
        </div>

        {previewVietQr && (
          <div className="flex flex-wrap items-center gap-4 border-t border-slate-100 pt-3 [&_p]:min-w-0 [&_p]:flex-[1_1_12rem]">
            <img
              src={previewVietQr}
              alt="VietQR Preview"
              className="w-24 h-24 object-contain rounded-lg border border-slate-200 bg-white p-1 shrink-0"
            />
            <p className="text-xs text-zinc-600 leading-relaxed">
              VietQR tự điền số tiền cần trả và mã đơn, ví dụ <code className="font-mono">THANH TOAN ASG2026001</code>.
            </p>
          </div>
        )}
      </div>

      {/* 2. Pay Personal & Google Apps Script Auto-Unlock */}
      <div className="min-w-0 space-y-4 rounded-xl border border-slate-200/80 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-zinc-100">
          <div className="flex items-center gap-2">
            <ShieldCheck className="size-4 text-slate-500" />
            <h3 className="text-sm font-semibold text-slate-900">
              Tự động xác nhận thanh toán
            </h3>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={ppEnabled}
              onChange={(e) => setPpEnabled(e.target.checked)}
              className="w-4 h-4 accent-[#12489B]"
            />
            <span>{ppEnabled ? 'Đang bật' : 'Đang tắt'}</span>
          </label>
        </div>

        <div className="space-y-3 text-xs">
          <div>
            <label className="block font-medium text-zinc-700 mb-1">
              Địa chỉ webhook cho Pay Personal hoặc Google Apps Script
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={webhookUrl}
                className="flex-1 px-3 py-2 font-mono bg-white border border-slate-200 rounded-lg text-slate-800"
              />
              <button
                type="button"
                onClick={async () => {
                  const ok = await copyTextToClipboard(webhookUrl);
                  if (!ok) {
                    onToast('Không thể sao chép địa chỉ webhook.');
                    return;
                  }
                  setCopiedField('url');
                  window.setTimeout(() => setCopiedField(''), 1500);
                  onToast('Đã sao chép địa chỉ webhook.');
                }}
                className="btn-press px-3 py-2 font-semibold bg-zinc-100 hover:bg-zinc-200 text-slate-800 rounded-lg inline-flex items-center gap-1"
              >
                {copiedField === 'url' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>Sao chép</span>
              </button>
            </div>
          </div>

          <div className="grid min-w-0 grid-cols-1 gap-3 [&>div]:min-w-0">
            <div>
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                <label className="block font-medium text-zinc-700">
                  Khóa bí mật (HMAC-SHA256)
                </label>
                {ppHasSavedSecret && !ppSecretKey && (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                    <ShieldCheck className="w-3 h-3" />
                    Đã lưu trên máy chủ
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
                      ? 'Đã ẩn khóa. Nhập khóa mới nếu muốn thay đổi.'
                      : 'Nhập khóa hoặc chọn Tạo mã'
                  }
                  className="flex-1 px-3 py-2 font-mono bg-white border border-slate-200 rounded-lg"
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
                Tiền tố mã đơn
              </label>
              <input
                type="text"
                value={ppPrefixes}
                onChange={(e) => setPpPrefixes(e.target.value)}
                placeholder="ASG, AS, DH, ORD"
                className="w-full px-3 py-2 font-mono bg-white border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <div className="pt-2 border-t border-zinc-100 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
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
                      onToast('Không thể sao chép mã Google Apps Script.');
                      return;
                    }
                    setCopiedField('gas');
                    window.setTimeout(() => setCopiedField(''), 1800);
                    onToast(
                      'Đã sao chép mã Google Apps Script kèm khóa bí mật.'
                    );
                  } catch (err) {
                    onToast(
                      err instanceof Error
                        ? err.message
                        : 'Không thể lấy khóa bí mật để tạo mã Google Apps Script.'
                    );
                  }
                }}
                className="btn-press inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 font-medium text-slate-800 hover:bg-slate-50"
              >
                {copiedField === 'gas' ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                <span>Sao chép Google Apps Script kèm khóa</span>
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
                aria-expanded={showGasCode}
                className="btn-press rounded-lg px-2.5 py-2 font-medium text-slate-700 hover:bg-slate-100"
              >
                {showGasCode ? 'Ẩn mã' : 'Xem mã'}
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

      <div className="col-span-full flex flex-wrap items-center justify-end gap-3">
        <div role="status" className="text-xs text-slate-600">
          {savingAll ? 'Đang lưu cài đặt…' : lastSave === null ? null : lastSave ? (
            <StatusBadge tone="success">Lần lưu gần nhất lúc {lastSave}</StatusBadge>
          ) : <StatusBadge tone="danger">Lưu không thành công</StatusBadge>}
        </div>
        <button
          type="submit"
          disabled={savingAll}
          className="btn-press px-6 py-2.5 text-sm font-semibold bg-[#12489B] text-white rounded-lg hover:bg-[#0B2559] disabled:opacity-45"
        >
          {savingAll ? 'Đang lưu…' : 'Lưu cài đặt thanh toán'}
        </button>
      </div>
      </form>

      {/* 2.2 Live Webhook Test & Diagnostics (Outside Settings Form) */}
      <details className="min-w-0 rounded-xl border border-slate-200/80 bg-white text-xs">
        <summary className="cursor-pointer px-4 py-4 text-sm font-semibold text-slate-900 sm:px-5">
          Kiểm tra và nhật ký webhook ({webhookEvents.length})
        </summary>
        <div className="space-y-3 border-t border-slate-100 p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={ppTestOrderCode}
              onChange={(e) => setPpTestOrderCode(e.target.value)}
              aria-label="Mã đơn kiểm tra"
              placeholder="Mã đơn kiểm tra"
              className="px-2.5 py-1.5 font-mono bg-white border border-slate-200 rounded-lg w-36"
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
                  if (!res.ok) throw new Error(res.error || 'Kiểm tra webhook thất bại.');
                  onToast(
                    res.dryRun
                      ? `Đã kiểm tra đơn #${targetCode}. Không ghi nhận giao dịch thật.`
                      : `Đã kiểm tra đơn #${targetCode}. ${res.paidConfirmed ? 'Đã mở khóa tự động.' : 'Đã ghi nhận.'}`
                  );
                  void loadWebhookEvents();
                } catch (err) {
                  onToast(err instanceof Error ? err.message : 'Không thể kiểm tra webhook.');
                } finally {
                  setTestingPp(false);
                }
              }}
              className="btn-press px-3 py-1.5 font-semibold bg-slate-800 hover:bg-slate-900 text-white rounded-lg disabled:opacity-50"
            >
              {testingPp ? 'Đang kiểm tra…' : 'Gửi thử'}
            </button>
            <button
              type="button"
              disabled={loadingEvents}
              onClick={() => void loadWebhookEvents()}
              className="btn-press inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-100 hover:bg-zinc-200 text-xs font-medium text-slate-700"
            >
              <RefreshCw className={`w-3 h-3 ${loadingEvents ? 'animate-spin' : ''}`} />
              <span>Làm mới nhật ký</span>
            </button>
          </div>
          {loadingEvents && !webhookEvents.length ? (
            <WorkspaceLoading label="Đang tải nhật ký" />
          ) : webhookEvents.length === 0 ? (
            <p className="text-xs text-slate-600">
              Chưa có giao dịch. Bạn có thể gửi thử để kiểm tra kết nối.
            </p>
          ) : (
            <div className="max-h-72 divide-y divide-slate-100 overflow-y-auto text-xs">
              {webhookEvents.map((ev) => (
                <div key={ev.id} className="py-1.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2 [overflow-wrap:anywhere]">
                    <span
                      className={`px-1.5 py-0.5 rounded font-mono font-bold text-xs ${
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
                      {ev.httpStatus} · {ev.outcome === 'wallet_topup' ? 'Đã nạp ví' : ev.outcome === 'order_unlocked' ? 'Đã mở khóa' : ev.outcome === 'dry_run' ? 'Kiểm tra thử' : ev.outcome}
                    </span>
                    {ev.code && (
                      <span className="font-mono font-bold text-[#0B2559]">#{ev.code}</span>
                    )}
                    {typeof ev.amount === 'number' && ev.amount > 0 && (
                      <span className="font-mono text-emerald-700 font-semibold">
                        +{ev.amount.toLocaleString('vi-VN')}đ
                      </span>
                    )}
                    <span className="whitespace-pre-wrap text-slate-600">{ev.detail}</span>
                  </div>
                  <span className="shrink-0 text-xs text-slate-500">
                    {formatDateTime(Date.parse(ev.at) || Date.now())}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </details>

      {/* 2.4 Admin 1-Click Emergency Order Unlock */}
      <details className="rounded-xl border border-slate-200/80 bg-white">
        <summary className="cursor-pointer px-4 py-4 text-sm font-semibold text-slate-900 sm:px-5">
          Xác nhận và mở khóa đơn thủ công
        </summary>
        <div className="space-y-3.5 border-t border-slate-100 p-4 sm:p-5">
          <p className="text-xs text-slate-500">
            Dùng khi khách chuyển khoản sai hoặc thiếu mã đơn. Xác nhận sẽ ghi nhận thanh toán đủ và mở quyền tải bài.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
            <select
              value={unlockOrderCode}
              onChange={(e) => setUnlockOrderCode(e.target.value)}
              className="px-3 py-2 font-mono bg-white border border-slate-200 rounded-lg"
            >
              <option value="">Chọn đơn chưa thanh toán đủ</option>
              {orders
                .filter((o) => o.orderStatus !== 'cancelled' && o.paymentStatus !== 'fully_paid')
                .map((o) => {
                  const rem = Math.max(0, (o.totalAmount || 0) - (o.paidAmount || 0));
                  return (
                    <option key={o.id} value={o.orderCode}>
                      #{o.orderCode} · {o.clientDisplayName} (Thiếu {rem.toLocaleString('vi-VN')}đ)
                    </option>
                  );
                })}
            </select>
            <input
              type="text"
              value={unlockOrderCode}
              onChange={(e) => setUnlockOrderCode(e.target.value.toUpperCase())}
              placeholder="Hoặc nhập mã đơn"
              className="px-3 py-2 font-mono uppercase bg-white border border-slate-200 rounded-lg"
            />
            <input
              type="text"
              value={unlockNote}
              onChange={(e) => setUnlockNote(e.target.value)}
              placeholder="Ghi chú xác nhận"
              className="px-3 py-2 bg-white border border-slate-200 rounded-lg"
            />
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              disabled={unlockingOrder || unlockOrderCode.trim().length < 4}
              onClick={async () => {
                const targetCode = unlockOrderCode.trim().toUpperCase();
                setUnlockingOrder(true);
                try {
                  const matchedOrder = orders.find(
                    (o) =>
                      o.orderCode.toUpperCase() === targetCode ||
                      o.orderCode.replace(/[^A-Z0-9]/gi, '').toUpperCase() ===
                        targetCode.replace(/[^A-Z0-9]/gi, '').toUpperCase()
                  );
                  const resolvedCode = matchedOrder?.orderCode || targetCode;
                  const remaining = matchedOrder
                    ? Math.max(0, (matchedOrder.totalAmount || 0) - (matchedOrder.paidAmount || 0))
                    : 0;
                  await adminConfirmOrderPayment({
                    orderCode: resolvedCode,
                    amount: remaining,
                    note: unlockNote.trim() || 'Admin xác nhận mở khóa trực tiếp',
                  });
                  if (matchedOrder) {
                    const alreadyDelivered =
                      matchedOrder.stage === 'delivered_revision' &&
                      matchedOrder.progressPercent >= 100;
                    await saveOrder(
                      {
                        ...matchedOrder,
                        paymentStatus: 'fully_paid',
                        paidAmount: Math.max(
                          matchedOrder.paidAmount || 0,
                          matchedOrder.totalAmount || 0
                        ),
                        ...(alreadyDelivered ? { orderStatus: 'completed' as const } : {}),
                        attachments: (matchedOrder.attachments || []).map((att) => ({
                          ...att,
                          isPaymentLocked: false,
                        })),
                      },
                      bankSettings,
                      matchedOrder.id,
                      matchedOrder.createdAt,
                      'admin'
                    );
                  }
                  onToast(
                    `Đã xác nhận thanh toán đủ & mở khóa tải bài ngay cho đơn #${resolvedCode}!`
                  );
                  setUnlockOrderCode('');
                  void loadWebhookEvents();
                } catch (err) {
                  onToast(
                    err instanceof Error ? err.message : 'Không thể mở khóa đơn hàng.'
                  );
                } finally {
                  setUnlockingOrder(false);
                }
              }}
              className="btn-press inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-45"
            >
              <Unlock className="w-3.5 h-3.5" />
              <span>{unlockingOrder ? 'Đang mở khóa…' : 'Xác nhận đã thanh toán và mở khóa'}</span>
            </button>
          </div>
        </div>
      </details>

      {/* 2.5 Admin Wallet Credit */}
      <details className="rounded-xl border border-slate-200/80 bg-white">
        <summary className="cursor-pointer px-4 py-4 text-sm font-semibold text-slate-900 sm:px-5">
          Cộng tiền vào ví khách hàng
        </summary>
        <div className="space-y-3.5 border-t border-slate-100 p-4 sm:p-5">
          <p className="text-xs text-slate-500">
            Dùng khi khách ghi sai mã nạp ví hoặc cần cộng bù lượt kiểm tra AI và Turnitin.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
            <input
              type="text"
              value={creditTarget}
              onChange={(e) => setCreditTarget(e.target.value)}
              placeholder="Mã nạp ví, ví dụ NAP123456"
              className="px-3 py-2 font-mono uppercase bg-white border border-slate-200 rounded-lg"
            />
            <input
              type="number"
              min={1000}
              step={1000}
              value={creditAmount}
              onChange={(e) => setCreditAmount(e.target.value)}
              placeholder="Số tiền (VNĐ)"
              className="px-3 py-2 font-mono bg-white border border-slate-200 rounded-lg"
            />
            <input
              type="text"
              value={creditNote}
              onChange={(e) => setCreditNote(e.target.value)}
              placeholder="Ghi chú giao dịch"
              className="px-3 py-2 bg-white border border-slate-200 rounded-lg"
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
              className="btn-press inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-45"
            >
              <Wallet className="size-4" />{creditingWallet ? 'Đang xử lý…' : 'Cộng tiền vào ví'}
            </button>
          </div>
        </div>
      </details>

      {/* 3. Telegram Bot Alerts */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-[#12489B]" />
            <h3 className="text-sm font-semibold text-slate-900">
              Cảnh báo qua Telegram
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <span className={`text-xs font-medium ${tgStatus?.configured && tgStatus.botReachable ? 'text-emerald-700' : 'text-amber-800'}`}>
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
              aria-label="Kiểm tra lại kết nối Telegram"
              className="btn-press rounded-md p-2 hover:bg-slate-100"
            >
              <RefreshCw className={`w-3 h-3 ${checkingTg ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        <div className="space-y-2 text-xs">
          <label className="flex items-center gap-2 text-slate-800 cursor-pointer">
            <input type="checkbox" checked={tgNotifyRevision} onChange={(e) => handleToggleNotifPref('revision', e.target.checked)} className="w-4 h-4 accent-[#12489B]" />
            <span>Khi khách yêu cầu chỉnh sửa</span>
          </label>
          <label className="flex items-center gap-2 text-slate-800 cursor-pointer">
            <input type="checkbox" checked={tgNotifyMessage} onChange={(e) => handleToggleNotifPref('message', e.target.checked)} className="w-4 h-4 accent-[#12489B]" />
            <span>Khi khách nhắn tin trong phiên trao đổi 48 giờ</span>
          </label>
          <label className="flex items-center gap-2 text-slate-800 cursor-pointer">
            <input type="checkbox" checked={tgNotifyDeadline} onChange={(e) => handleToggleNotifPref('deadline', e.target.checked)} className="w-4 h-4 accent-[#12489B]" />
            <span>Khi còn dưới 24 giờ hoặc 6 giờ trước hạn giao</span>
          </label>
        </div>

        {tgTestError && (
          <p className="text-xs text-[#DC2626] bg-red-50 border border-red-200 px-3 py-2 rounded-lg">{tgTestError}</p>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-zinc-100">
          <button type="button" disabled={testingTg} onClick={handleTestTelegram} className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#0F172A] text-white rounded-lg hover:bg-slate-800 disabled:opacity-45">
            <Send className="w-3.5 h-3.5" />
            <span>{testingTg ? 'Đang gửi…' : 'Gửi tin nhắn thử'}</span>
          </button>
          <button type="button" disabled={sendingDigest} onClick={handleSendDeadlineDigest} className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-50 text-[#12489B] border border-blue-200 rounded-lg hover:bg-blue-100 disabled:opacity-45">
            <Bell className="w-3.5 h-3.5" />
            <span>{sendingDigest ? 'Đang gửi…' : 'Gửi tổng hợp hạn giao'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
