(() => {
  const EXT_VERSION = '1.6.0';
  document.documentElement.setAttribute('data-assigntrack-hix-bridge', EXT_VERSION);
  document.documentElement.setAttribute('data-assignmart-hix-bridge', EXT_VERSION);

  if (window.__assigntrackHixBridgeInitialized) {
    return;
  }
  window.__assigntrackHixBridgeInitialized = true;

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    if (!chrome?.runtime?.id) return;
    const payload = event.data;
    if (
      !payload ||
      (payload.source !== 'assigntrack-app' && payload.source !== 'assignmart-app') ||
      !payload.type
    ) {
      return;
    }

    const requestId = payload.requestId || '';

    try {
      chrome.runtime.sendMessage(
        {
          type: payload.type,
          text: payload.text,
          mode: payload.mode,
          jobId: payload.jobId || requestId,
          tabId: typeof payload.tabId === 'number' ? payload.tabId : undefined,
          count: typeof payload.count === 'number' ? payload.count : undefined,
          globalStop: Boolean(payload.globalStop),
          reinject: Boolean(payload.reinject),
          requestId,
        },
        (response) => {
          const runtimeErr = chrome.runtime.lastError;
          if (runtimeErr) {
            window.postMessage(
              {
                source: 'assigntrack-extension',
                requestId,
                ok: false,
                errorCode: 'EXTENSION_RUNTIME_ERROR',
                error: runtimeErr.message || 'Không thể liên lạc với Extension background.',
              },
              window.location.origin
            );
            return;
          }

          window.postMessage(
            {
              source: 'assigntrack-extension',
              requestId,
              ...(response || { ok: false, error: 'Không có phản hồi từ Extension.' }),
            },
            window.location.origin
          );
        }
      );
    } catch (err) {
      window.postMessage(
        {
          source: 'assigntrack-extension',
          requestId,
          ok: false,
          errorCode: 'EXTENSION_CONTEXT_INVALIDATED',
          error:
            err instanceof Error
              ? err.message
              : 'Extension vừa được cập nhật. Vui lòng tải lại trang AssignMart (F5).',
        },
        window.location.origin
      );
    }
  });
})();
