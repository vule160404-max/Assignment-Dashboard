const HIX_URL_PATTERNS = [
  'https://hixbypass.com/*',
  'https://*.hixbypass.com/*',
  'https://bypass.hix.ai/*',
  'https://*.hix.ai/*',
];

const APP_URL_PATTERNS = [
  'http://localhost/*',
  'http://127.0.0.1/*',
  'https://assignmart.forum/*',
  'https://*.assignmart.forum/*',
  'https://assigntrack.site/*',
  'https://*.assigntrack.site/*',
  'https://*.netlify.app/*',
  'https://*.run.app/*',
  'https://*.vercel.app/*',
  'https://*.pages.dev/*',
  'https://*.web.app/*',
  'https://*.firebaseapp.com/*',
];

function isAllowedOriginUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (
      parsed.protocol === 'chrome-extension:' &&
      chrome?.runtime?.id &&
      host === chrome.runtime.id.toLowerCase()
    ) {
      return true;
    }
    if (
      parsed.protocol === 'http:' &&
      (host === 'localhost' || host === '127.0.0.1')
    ) {
      return true;
    }
    if (parsed.protocol !== 'https:') return false;
    return (
      host === 'assignmart.forum' ||
      host.endsWith('.assignmart.forum') ||
      host === 'assigntrack.site' ||
      host.endsWith('.assigntrack.site') ||
      host.endsWith('.netlify.app') ||
      host.endsWith('.run.app') ||
      host.endsWith('.vercel.app') ||
      host.endsWith('.pages.dev') ||
      host.endsWith('.web.app') ||
      host.endsWith('.firebaseapp.com') ||
      host === 'hixbypass.com' ||
      host.endsWith('.hixbypass.com') ||
      host === 'bypass.hix.ai' ||
      host.endsWith('.hix.ai')
    );
  } catch (_err) {
    return false;
  }
}

async function autoInjectExistingTabs() {
  try {
    const appTabs = await chrome.tabs.query({ url: APP_URL_PATTERNS });
    for (const tab of appTabs || []) {
      if (typeof tab.id === 'number' && !tab.discarded) {
        chrome.scripting
          .executeScript({
            target: { tabId: tab.id },
            files: ['bridge.js'],
          })
          .catch(() => undefined);
      }
    }
  } catch (_err) {
    // Ignore tab query errors
  }
}

chrome.runtime.onInstalled.addListener(() => {
  autoInjectExistingTabs();
});

chrome.runtime.onStartup.addListener(() => {
  autoInjectExistingTabs();
});

/** Track which HIX tab currently runs which jobId with timestamp TTL (prevents stale locks on reload) */
const busyTabJobs = new Map();
const jobToTabMap = new Map();
const JOB_TTL_MS = 120000;

function isTabBusy(tabId) {
  const entry = busyTabJobs.get(tabId);
  if (!entry) return false;
  if (Date.now() - entry.startedAt > JOB_TTL_MS) {
    busyTabJobs.delete(tabId);
    return false;
  }
  return true;
}

chrome.tabs.onRemoved.addListener((closedTabId) => {
  busyTabJobs.delete(closedTabId);
  for (const [jId, tId] of jobToTabMap.entries()) {
    if (tId === closedTabId) {
      jobToTabMap.delete(jId);
    }
  }
});

async function queryHixTabsSorted() {
  const tabs = await chrome.tabs.query({ url: HIX_URL_PATTERNS });
  if (!tabs || tabs.length === 0) return [];
  return [...tabs].sort((a, b) => {
    if ((a.windowId || 0) !== (b.windowId || 0)) {
      return (a.windowId || 0) - (b.windowId || 0);
    }
    return (a.index || 0) - (b.index || 0);
  });
}

function releaseTabJob(tabId, jobId) {
  if (typeof tabId === 'number') {
    const cur = busyTabJobs.get(tabId);
    if (!jobId || cur?.jobId === jobId) {
      busyTabJobs.delete(tabId);
    }
  }
  if (jobId) {
    jobToTabMap.delete(jobId);
  }
}

async function pickTargetHixTab(requestedTabId, excludeBusy = false) {
  const tabs = await queryHixTabsSorted();
  if (tabs.length === 0) return null;

  if (typeof requestedTabId === 'number') {
    return tabs.find((t) => t.id === requestedTabId) || null;
  }

  if (excludeBusy) {
    const idleActive = tabs.find(
      (t) => t.active && !t.discarded && typeof t.id === 'number' && !isTabBusy(t.id)
    );
    if (idleActive) return idleActive;
    const idleLoaded = tabs.find(
      (t) => !t.discarded && typeof t.id === 'number' && !isTabBusy(t.id)
    );
    if (idleLoaded) return idleLoaded;
    const idleAny = tabs.find((t) => typeof t.id === 'number' && !isTabBusy(t.id));
    if (idleAny) return idleAny;
  }

  const activeTab = tabs.find((t) => t.active);
  return activeTab || tabs[0];
}

async function sendToHixTabWithAutoInject(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch (_err) {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['hix_content.js'],
    });
    return await chrome.tabs.sendMessage(tabId, message);
  }
}

function handleBridgeMessage(message, sender, sendResponse) {
  if (!message || !message.type) {
    return false;
  }
  const senderUrl = sender?.url || sender?.tab?.url || '';
  if (senderUrl && !isAllowedOriginUrl(senderUrl)) {
    sendResponse({ ok: false, error: 'Origin không được phép kết nối AssignMart HIX Bridge.' });
    return false;
  }

  if (message.type === 'PING' || message.type === 'CHECK_HIX_TAB') {
    (async () => {
      if (message.reinject) {
        await autoInjectExistingTabs();
      }
      const [tabs, appTabs] = await Promise.all([
        queryHixTabsSorted(),
        chrome.tabs.query({ url: APP_URL_PATTERNS }).catch(() => []),
      ]);
      const primary = tabs.find((t) => t.active) || tabs[0] || null;
      sendResponse({
        ok: true,
        extensionReady: true,
        extensionVersion: chrome.runtime.getManifest?.().version || '1.6.0',
        appTabOpen: (appTabs || []).length > 0,
        appTabCount: (appTabs || []).length,
        hixTabOpen: tabs.length > 0,
        hixTabTitle: primary?.title || '',
        hixTabUrl: primary?.url || '',
        hixTabs: tabs
          .filter((t) => typeof t.id === 'number')
          .map((t) => ({
            tabId: t.id,
            title: t.title || 'HIX Bypass',
            url: t.url || '',
            active: Boolean(t.active),
          })),
      });
    })().catch((err) => {
      sendResponse({
        ok: false,
        extensionReady: true,
        hixTabOpen: false,
        hixTabs: [],
        error: err instanceof Error ? err.message : 'Lỗi kiểm tra tab HIX Bypass.',
      });
    });
    return true;
  }

  if (message.type === 'OPEN_HIX_TABS') {
    const requested = Math.min(8, Math.max(1, Math.floor(Number(message.count) || 2)));
    (async () => {
      const opened = [];
      for (let i = 0; i < requested; i += 1) {
        const created = await chrome.tabs.create({
          url: 'https://hixbypass.com/',
          active: false,
        });
        if (created && typeof created.id === 'number') {
          chrome.tabs.update(created.id, { autoDiscardable: false }).catch(() => undefined);
          opened.push({
            tabId: created.id,
            title: created.title || 'HIX Bypass',
            url: created.url || 'https://hixbypass.com/',
            active: false,
          });
        }
      }
      sendResponse({
        ok: true,
        openedCount: opened.length,
        opened,
      });
    })().catch((err) => {
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : 'Không thể mở thêm tab hixbypass.com.',
      });
    });
    return true;
  }

  if (message.type === 'START_HUMANIZE' || message.type === 'HUMANIZE_CHUNK') {
    (async () => {
      const requestedTabId = typeof message.tabId === 'number' ? message.tabId : undefined;
      const tab = await pickTargetHixTab(requestedTabId, true);

      if (!tab || typeof tab.id !== 'number') {
        sendResponse({
          ok: false,
          errorCode: 'NO_HIX_TAB',
          error:
            requestedTabId !== undefined
              ? 'Tab HIX Bypass được chọn cho bài này đã bị đóng. Vui lòng chọn tab HIX Bypass khác hoặc mở thêm tab.'
              : 'Chưa tìm thấy tab hixbypass.com đang mở. Vui lòng mở và đăng nhập hixbypass.com trong Chrome rồi thử lại.',
        });
        return;
      }

      const jobId = String(message.jobId || message.requestId || `job_${Date.now()}`);
      busyTabJobs.set(tab.id, { jobId, startedAt: Date.now() });
      jobToTabMap.set(jobId, tab.id);
      chrome.tabs.update(tab.id, { autoDiscardable: false }).catch(() => undefined);

      const targetMsgType =
        message.type === 'START_HUMANIZE' ? 'START_HUMANIZE' : 'EXECUTE_HUMANIZE';

      const resp = await sendToHixTabWithAutoInject(tab.id, {
        type: targetMsgType,
        text: String(message.text || ''),
        mode: String(message.mode || 'Balanced'),
        jobId,
        requestId: message.requestId || '',
      });

      if (!resp || !resp.ok) {
        releaseTabJob(tab.id, jobId);
      }

      sendResponse(
        resp
          ? { ...resp, tabId: tab.id }
          : { ok: false, tabId: tab.id, error: 'Tab HIX Bypass không phản hồi.' }
      );
    })().catch((err) => {
      sendResponse({
        ok: false,
        errorCode: 'TAB_COMMUNICATION_FAILED',
        error:
          err instanceof Error
            ? err.message
            : 'Không thể giao tiếp với tab hixbypass.com. Hãy F5 lại tab HIX Bypass.',
      });
    });
    return true;
  }

  if (message.type === 'POLL_HUMANIZE') {
    (async () => {
      const jobId = String(message.jobId || message.requestId || '');
      const boundTabId =
        typeof message.tabId === 'number' ? message.tabId : jobToTabMap.get(jobId);

      const tab = await pickTargetHixTab(boundTabId, false);
      if (!tab || typeof tab.id !== 'number') {
        releaseTabJob(boundTabId, jobId);
        sendResponse({
          ok: false,
          status: 'error',
          errorCode: 'NO_HIX_TAB',
          error: 'Tab hixbypass.com đang chạy bài này đã bị đóng.',
        });
        return;
      }
      if (tab.discarded) {
        releaseTabJob(tab.id, jobId);
        sendResponse({
          ok: false,
          status: 'error',
          errorCode: 'TAB_DISCARDED',
          error: 'Tab hixbypass.com đã bị trình duyệt cho ngủ đông (Memory Saver). Hãy mở lại tab đó rồi bấm Tiếp tục.',
        });
        return;
      }

      const resp = await sendToHixTabWithAutoInject(tab.id, {
        type: 'POLL_HUMANIZE',
        jobId,
      });

      if (resp && (resp.status === 'done' || resp.status === 'error')) {
        releaseTabJob(tab.id, jobId);
      }

      sendResponse(
        resp
          ? { ...resp, tabId: tab.id }
          : {
              ok: false,
              status: 'error',
              tabId: tab.id,
              error: 'Tab HIX Bypass không phản hồi trạng thái.',
            }
      );
    })().catch((err) => {
      sendResponse({
        ok: false,
        status: 'error',
        errorCode: 'TAB_COMMUNICATION_FAILED',
        error:
          err instanceof Error
            ? err.message
            : 'Mất kết nối tới tab hixbypass.com.',
      });
    });
    return true;
  }

  if (message.type === 'CANCEL_HUMANIZE') {
    const jobId = message.jobId ? String(message.jobId) : '';
    const requestedTabId =
      typeof message.tabId === 'number'
        ? message.tabId
        : jobId
          ? jobToTabMap.get(jobId)
          : undefined;
    const isGlobalStop = Boolean(message.globalStop);

    (async () => {
      if (typeof requestedTabId === 'number') {
        releaseTabJob(requestedTabId, jobId);
        await chrome.tabs
          .sendMessage(requestedTabId, { type: 'ABORT_CURRENT', jobId: jobId || undefined })
          .catch(() => undefined);
      } else if (isGlobalStop) {
        const tabs = await queryHixTabsSorted();
        await Promise.all(
          tabs
            .filter((t) => typeof t.id === 'number')
            .map((t) => {
              releaseTabJob(t.id, jobId);
              return chrome.tabs
                .sendMessage(t.id, { type: 'ABORT_CURRENT', jobId: jobId || undefined })
                .catch(() => undefined);
            })
        );
      }
    })().finally(() => {
      sendResponse({ ok: true });
    });
    return true;
  }

  return false;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) =>
  handleBridgeMessage(message, sender, sendResponse)
);

if (chrome.runtime.onMessageExternal) {
  chrome.runtime.onMessageExternal.addListener((message, sender, sendResponse) =>
    handleBridgeMessage(message, sender, sendResponse)
  );
}
