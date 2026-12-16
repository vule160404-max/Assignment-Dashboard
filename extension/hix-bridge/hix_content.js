(() => {
  if (window.__ASSIGNTRACK_HIX_CONTENT_VERSION__ === '1.5.0') return;
  window.__ASSIGNTRACK_HIX_CONTENT_VERSION__ = '1.5.0';
  window.__ASSIGNTRACK_HIX_CONTENT_LOADED__ = true;

  let activeRunToken = 0;
  let activeJobId = '';
  let lastCompletedOutputNorm = '';
  const jobs = new Map();

  function pruneOldJobs() {
    if (jobs.size <= 25) return;
    const keys = Array.from(jobs.keys());
    for (let i = 0; i < keys.length - 25; i += 1) {
      if (keys[i] !== activeJobId) {
        jobs.delete(keys[i]);
      }
    }
  }

  function updateJob(jobId, patch) {
    const prev = jobs.get(jobId);
    if (!prev) return;
    jobs.set(jobId, { ...prev, ...patch });
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function normText(str) {
    return String(str || '')
      .normalize('NFC')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function stripDiacritics(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase();
  }

  function isVisible(el, minW = 24, minH = 16, allowZeroOpacity = false) {
    if (!el || !el.isConnected) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') {
      return false;
    }
    if (!allowZeroOpacity && style.opacity === '0') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width >= minW && rect.height >= minH;
  }

  function readInputElementValue(el) {
    if (!el) return '';
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      return el.value || '';
    }
    return el.innerText || el.textContent || '';
  }

  function setNativeTextValue(el, text) {
    el.focus();

    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      const proto =
        el.tagName === 'TEXTAREA'
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
      const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');

      if (descriptor && typeof descriptor.set === 'function') {
        descriptor.set.call(el, '');
      } else {
        el.value = '';
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));

      if (descriptor && typeof descriptor.set === 'function') {
        descriptor.set.call(el, text);
      } else {
        el.value = text;
      }

      try {
        el.dispatchEvent(
          new InputEvent('beforeinput', {
            bubbles: true,
            cancelable: true,
            data: text,
            inputType: 'insertFromPaste',
          })
        );
      } catch {
        // Ignore
      }

      try {
        el.dispatchEvent(
          new InputEvent('input', {
            bubbles: true,
            data: text,
            inputType: 'insertText',
          })
        );
      } catch {
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: ' ' }));
      return;
    }

    // contenteditable / TipTap / Lexical / ProseMirror support
    try {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(el);
      selection.removeAllRanges();
      selection.addRange(range);
      const inserted = document.execCommand('insertText', false, text);
      if (inserted && normText(el.innerText || el.textContent).length > 0) {
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return;
      }
    } catch {
      // Fall through
    }

    el.textContent = text;
    try {
      el.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          data: text,
          inputType: 'insertText',
        })
      );
    } catch {
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function findInputElement() {
    const textareas = Array.from(document.querySelectorAll('textarea')).filter(
      (ta) => isVisible(ta, 60, 40) && !ta.readOnly && !ta.disabled
    );
    if (textareas.length > 0) {
      textareas.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
      return textareas[0];
    }

    const editables = Array.from(
      document.querySelectorAll('[contenteditable="true"], [role="textbox"]')
    ).filter((el) => {
      if (!isVisible(el, 60, 40)) return false;
      if (el.getAttribute('aria-readonly') === 'true') return false;
      if (el.getAttribute('contenteditable') === 'false') return false;
      return true;
    });
    if (editables.length > 0) {
      editables.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
      return editables[0];
    }
    return null;
  }

  function isButtonDisabled(btn) {
    if (!btn || !btn.isConnected) return true;
    if (btn.disabled) return true;
    if (btn.getAttribute('aria-disabled') === 'true') return true;
    const cls = String(btn.className || '').toLowerCase();
    if (cls.includes('cursor-not-allowed') && cls.includes('opacity-50')) return true;
    return false;
  }

  function triggerHumanClick(el) {
    if (!el || !el.isConnected) return;
    try {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } catch {
      // Ignore
    }
    const rect = el.getBoundingClientRect();
    const clientX = rect.left + rect.width / 2;
    const clientY = rect.top + rect.height / 2;
    const eventOpts = { bubbles: true, cancelable: true, view: window, clientX, clientY };

    try {
      el.dispatchEvent(new PointerEvent('pointerdown', eventOpts));
    } catch {
      // Ignore
    }
    el.dispatchEvent(new MouseEvent('mousedown', eventOpts));
    try {
      el.dispatchEvent(new PointerEvent('pointerup', eventOpts));
    } catch {
      // Ignore
    }
    el.dispatchEvent(new MouseEvent('mouseup', eventOpts));
    el.click();
  }

  function findHumanizeButton() {
    const buttons = Array.from(document.querySelectorAll('button, [role="button"]')).filter((btn) =>
      isVisible(btn, 36, 20)
    );

    const exactLabels = new Set([
      'humanize',
      'humanize now',
      'humanize text',
      'humanize ai',
      're-humanize',
      'rehumanize',
      'humanize again',
      'nhân hóa',
      'nhân hoá',
      'nhan hoa',
      'nhân hóa lại',
      'nhân hoá lại',
      'nhan hoa lai',
      'nhân hóa ngay',
      'nhân hóa văn bản',
      'nhân hoá văn bản',
      'bypass ai',
      'rewrite',
      'viết lại',
    ]);

    const exactMatch = buttons.find((btn) => {
      const txt = normText(btn.textContent);
      const ascii = stripDiacritics(txt);
      return exactLabels.has(txt) || exactLabels.has(ascii);
    });
    if (exactMatch) return exactMatch;

    return (
      buttons.find((btn) => {
        const txt = normText(btn.textContent);
        const ascii = stripDiacritics(txt);
        if (
          ascii.includes('detector') ||
          ascii.includes('check for ai') ||
          ascii.includes('kiem tra ai') ||
          ascii.includes('history') ||
          ascii.includes('lich su') ||
          ascii.includes('upgrade') ||
          ascii.includes('nang cap') ||
          ascii.includes('paste') ||
          ascii.includes('dan van ban') ||
          ascii.includes('sample') ||
          ascii.includes('try sample') ||
          ascii.includes('vi du') ||
          ascii.includes('copy') ||
          ascii.includes('sao chep')
        ) {
          return false;
        }
        return (
          ascii.includes('humanize') ||
          ascii.includes('nhan hoa') ||
          ascii.includes('bypass')
        );
      }) || null
    );
  }

  function isElementSelected(el) {
    if (!el) return false;
    if (el.getAttribute('aria-selected') === 'true') return true;
    if (el.getAttribute('aria-pressed') === 'true') return true;
    if (el.getAttribute('aria-checked') === 'true') return true;
    if (el.getAttribute('data-state') === 'active' || el.getAttribute('data-state') === 'checked') {
      return true;
    }
    return false;
  }

  function selectModeIfAvailable(modeName) {
    if (!modeName) return false;
    const normalized = modeName.trim().toLowerCase();
    const aliases = {
      fast: ['fast', 'nhanh'],
      balanced: ['balanced', 'cân bằng', 'can bang'],
      aggressive: ['aggressive', 'mạnh', 'manh', 'tối đa', 'toi da', 'chặt chẽ'],
    };
    const targets = aliases[normalized] || [normalized];

    const candidates = Array.from(
      document.querySelectorAll('button, [role="tab"], [role="radio"], label, [role="option"]')
    ).filter((el) => isVisible(el, 24, 16));

    const match = candidates.find((el) => {
      const txt = normText(el.textContent);
      const ascii = stripDiacritics(txt);
      return targets.some((t) => txt === t || ascii === stripDiacritics(t));
    });
    if (match && !isElementSelected(match)) {
      triggerHumanClick(match);
      return true;
    }
    return false;
  }

  const PLACEHOLDER_OR_LOADING_SNIPPETS = [
    'output will appear',
    'your humanized text will appear',
    'result will appear',
    'ket qua se hien thi',
    'van ban da nhan hoa se hien thi',
    'humanizing...',
    'dang nhan hoa',
    'processing...',
    'dang xu ly',
    'checking ai',
    'dang kiem tra',
    'paste your text',
    'dan van ban cua ban',
    'enter your text',
    'nhap van ban cua ban',
  ];

  const UI_CHROME_LINE_RES = [
    /^\d+\s*(?:words?|chars?|characters?|từ|ký tự|tu|ky tu)\b/i,
    /^(?:\d+\s*\/\s*\d+)$/,
    /^(?:output|result|kết quả|ket qua|humanized|đã nhân hóa|da nhan hoa|ai detector|kiểm tra ai|bypassed|copy|sao chép|sao chep|copied|đã sao chép|share|export|download|re-humanize|nhân hóa lại|clear|xóa)$/i,
    /^\d{1,3}%\s*(?:human|ai|con người|tự nhiên|human-written)/i,
    /^(?:the output seems to be|your text appears|your humanized text|all ai detectors|passed|tất cả các trình|văn bản có vẻ|đầu ra có vẻ|vượt qua)/i,
  ];

  function isBoilerplateOrLoadingText(text) {
    const ascii = stripDiacritics(normText(text));
    if (!ascii || ascii.length < 10) return true;
    return PLACEHOLDER_OR_LOADING_SNIPPETS.some((p) => ascii.includes(p));
  }

  function isProcessingUiVisible(btn) {
    if (btn && btn.isConnected) {
      if (isButtonDisabled(btn)) return true;
      const btnAscii = stripDiacritics(normText(btn.textContent));
      if (
        btnAscii.includes('humanizing') ||
        btnAscii.includes('processing') ||
        btnAscii.includes('generating') ||
        btnAscii.includes('dang nhan hoa') ||
        btnAscii.includes('dang xu ly')
      ) {
        return true;
      }
      if (btn.querySelector('[class*="animate-spin"], [class*="spinner"]')) {
        return true;
      }
    }
    const outputSpinners = document.querySelectorAll(
      '[class*="output"] [class*="animate-spin"], [class*="result"] [class*="animate-spin"]'
    );
    for (const sp of outputSpinners) {
      if (isVisible(sp, 10, 10)) return true;
    }
    return false;
  }

  function cleanExtractedNodeText(node, preserveNewlines = false) {
    if (!node) return '';
    const clone = node.cloneNode(true);
    clone
      .querySelectorAll(
        'button, svg, [role="button"], input, textarea, select, header, footer, nav, [class*="badge"], [class*="counter"]'
      )
      .forEach((n) => n.remove());

    const joinSep = preserveNewlines ? '\n\n' : ' ';
    const pElements = Array.from(clone.querySelectorAll('p'));
    if (pElements.length > 0) {
      const pLines = pElements
        .map((p) => (p.textContent || '').replace(/\s+/g, ' ').trim())
        .filter((line) => {
          if (!line) return false;
          const ascii = stripDiacritics(line);
          if (UI_CHROME_LINE_RES.some((re) => re.test(line) || re.test(ascii))) return false;
          if (PLACEHOLDER_OR_LOADING_SNIPPETS.some((s) => ascii.includes(s))) return false;
          return true;
        });
      const joinedP = pLines.join(joinSep).trim();
      if (joinedP.length >= 12) {
        return joinedP;
      }
    }

    const raw = (clone.innerText || clone.textContent || '').trim();
    if (!raw) return '';

    const cleanLines = raw
      .split(/\r?\n+/)
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter((line) => {
        if (!line) return false;
        const ascii = stripDiacritics(line);
        if (UI_CHROME_LINE_RES.some((re) => re.test(line) || re.test(ascii))) return false;
        if (PLACEHOLDER_OR_LOADING_SNIPPETS.some((s) => ascii.includes(s))) return false;
        return true;
      });

    return cleanLines.join(joinSep).trim();
  }

  function findTwinOutputPanels(inputEl) {
    const panels = [];
    let current = inputEl.parentElement;

    for (let depth = 0; depth < 7 && current && current !== document.body; depth += 1) {
      const parent = current.parentElement;
      if (!parent) break;

      const curRect = current.getBoundingClientRect();
      const siblings = Array.from(parent.children);
      for (const sib of siblings) {
        if (sib === current || sib.contains(inputEl) || inputEl.contains(sib)) continue;
        if (!isVisible(sib, 160, 80, true)) continue;
        if (sib.tagName === 'HEADER' || sib.tagName === 'NAV' || sib.tagName === 'ASIDE') continue;

        const sibRect = sib.getBoundingClientRect();
        const isRight = sibRect.left >= curRect.left + curRect.width * 0.45;
        const isBelow =
          sibRect.top >= curRect.bottom - 15 && Math.abs(sibRect.left - curRect.left) < 120;
        if (isRight || isBelow) {
          panels.push(sib);
        }
      }

      current = parent;
    }

    return panels;
  }

  function readOutputText(inputEl) {
    if (!inputEl || !inputEl.isConnected) return '';
    const inputRect = inputEl.getBoundingClientRect();
    const rawInputVal = readInputElementValue(inputEl);
    const inputNorm = normText(rawInputVal);
    const preserveNewlines = /\r?\n/.test(rawInputVal || '');

    // Strategy 1: Second visible textarea or readonly textbox/contenteditable (allowOpacity=true for background tabs)
    const textareas = Array.from(document.querySelectorAll('textarea')).filter((ta) =>
      isVisible(ta, 60, 40, true)
    );
    const otherTextarea = textareas.find((ta) => ta !== inputEl);
    if (otherTextarea) {
      const val = (otherTextarea.value || '').trim();
      if (val && normText(val) !== inputNorm && !isBoilerplateOrLoadingText(val)) {
        return val;
      }
    }

    const otherEditors = Array.from(
      document.querySelectorAll('[role="textbox"], [contenteditable]')
    ).filter((el) => {
      if (el === inputEl || el.contains(inputEl) || inputEl.contains(el)) return false;
      return isVisible(el, 60, 40, true);
    });
    for (const ed of otherEditors) {
      const txt = cleanExtractedNodeText(ed, preserveNewlines);
      if (txt && normText(txt) !== inputNorm && !isBoilerplateOrLoadingText(txt)) {
        return txt;
      }
    }

    // Strategy 2: Structural Twin-Column Output Panel
    const twinPanels = findTwinOutputPanels(inputEl);
    for (const panel of twinPanels) {
      const innerCandidates = Array.from(
        panel.querySelectorAll(
          '[data-testid*="output"], [data-testid*="result"], [class*="output"], [class*="result"], .prose, .ProseMirror, [class*="overflow-y"]'
        )
      ).filter((n) => isVisible(n, 120, 40, true));

      for (const inner of innerCandidates) {
        const txt = cleanExtractedNodeText(inner, preserveNewlines);
        if (txt && normText(txt) !== inputNorm && !isBoilerplateOrLoadingText(txt)) {
          return txt;
        }
      }

      const panelText = cleanExtractedNodeText(panel, preserveNewlines);
      if (panelText && normText(panelText) !== inputNorm && !isBoilerplateOrLoadingText(panelText)) {
        return panelText;
      }
    }

    // Strategy 3: Output panel anchored to a Copy / Sao chep button
    const copyButtons = Array.from(
      document.querySelectorAll('button, [role="button"]')
    ).filter((btn) => {
      if (!isVisible(btn, 14, 14, true)) return false;
      const txt = stripDiacritics(normText(btn.textContent));
      const aria = stripDiacritics(
        normText(
          `${btn.getAttribute('aria-label') || ''} ${btn.getAttribute('title') || ''} ${
            btn.getAttribute('data-testid') || ''
          }`
        )
      );
      return (
        txt === 'copy' ||
        txt === 'sao chep' ||
        txt.includes('copy text') ||
        aria.includes('copy') ||
        aria.includes('sao chep')
      );
    });

    for (const copyBtn of copyButtons) {
      let ancestor = copyBtn.parentElement;
      for (let depth = 0; depth < 6 && ancestor && ancestor !== document.body; depth += 1) {
        if (ancestor.contains(inputEl)) break;
        const rect = ancestor.getBoundingClientRect();
        if (rect.width >= 160 && rect.height >= 70) {
          const txt = cleanExtractedNodeText(ancestor, preserveNewlines);
          if (
            txt &&
            txt.length >= 12 &&
            normText(txt) !== inputNorm &&
            !isBoilerplateOrLoadingText(txt)
          ) {
            return txt;
          }
        }
        ancestor = ancestor.parentElement;
      }
    }

    // Strategy 4: Global right/below prose or semantic output selector scan
    const candidateSelectors = [
      '[data-testid*="output"]',
      '[data-testid*="result"]',
      '[class*="output"]',
      '[class*="result"]',
      '.prose',
      '.ProseMirror',
    ];

    let bestText = '';
    for (const sel of candidateSelectors) {
      const nodes = Array.from(document.querySelectorAll(sel));
      for (const node of nodes) {
        if (node === inputEl || node.contains(inputEl) || inputEl.contains(node)) continue;
        if (!isVisible(node, 120, 50, true)) continue;
        const rect = node.getBoundingClientRect();
        const isRightOrBelow =
          rect.left >= inputRect.left + 60 || rect.top >= inputRect.bottom - 20;
        if (!isRightOrBelow) continue;

        const txt = cleanExtractedNodeText(node, preserveNewlines);
        if (
          txt &&
          normText(txt) !== inputNorm &&
          !isBoilerplateOrLoadingText(txt) &&
          txt.length > bestText.length
        ) {
          bestText = txt;
        }
      }
    }

    return bestText;
  }

  function detectBlockerBanner(elapsedMs) {
    // Only inspect active modal dialogs & visible alerts (not generic wrapper divs or inline passed widgets)
    const modalNodes = Array.from(
      document.querySelectorAll('[role="dialog"], [aria-modal="true"], [role="alertdialog"]')
    ).filter((el) => isVisible(el, 180, 70));

    const alertToastNodes = Array.from(
      document.querySelectorAll('[role="alert"], [class*="toast"]')
    ).filter((el) => isVisible(el, 150, 36));

    const combinedText = stripDiacritics(
      normText(
        [...modalNodes, ...alertToastNodes].map((n) => n.innerText || n.textContent || '').join(' ')
      )
    );

    const limitSignals = [
      'reached your word limit',
      'exceeded the word limit',
      'upgrade your plan to continue',
      'out of words',
      'insufficient words',
      'het luot tu',
      'vuot qua gioi han tu',
    ];
    if (limitSignals.some((p) => combinedText.includes(p))) {
      return 'WORD_LIMIT_REACHED';
    }

    const minWordsSignals = [
      'at least 50 words',
      'minimum 50 words',
      'minimum of 50 words',
      'toi thieu 50 tu',
      'it nhat 50 tu',
    ];
    if (minWordsSignals.some((p) => combinedText.includes(p))) {
      return 'MIN_WORDS_REQUIRED';
    }

    // Never false-trigger CAPTCHA early or on compact non-blocking inline Turnstile widgets (~300x65)
    if (elapsedMs < 12000) {
      return null;
    }

    const modalText = stripDiacritics(
      normText(modalNodes.map((n) => n.innerText || n.textContent || '').join(' '))
    );
    const captchaPatterns = [
      'verify you are human',
      'complete the captcha',
      'security check',
      'xac minh ban la con nguoi',
      'hoan tat xac minh',
    ];
    if (captchaPatterns.some((p) => modalText.includes(p))) {
      return 'CAPTCHA_REQUIRED';
    }

    // Only flag interactive challenge iframe when inside an open modal dialog or large challenge box (>= 220px tall)
    const blockingIframe = Array.from(
      document.querySelectorAll(
        'iframe[src*="turnstile"], iframe[src*="recaptcha"], iframe[src*="hcaptcha"]'
      )
    ).find((iframe) => {
      if (iframe.closest('.grecaptcha-badge')) return false;
      if (!isVisible(iframe, 220, 120)) return false;
      const rect = iframe.getBoundingClientRect();
      const inModal = Boolean(iframe.closest('[role="dialog"], [aria-modal="true"]'));
      const isLargeChallenge = rect.height >= 220;
      return inModal || isLargeChallenge;
    });

    if (blockingIframe) {
      return 'CAPTCHA_REQUIRED';
    }

    return null;
  }

  let domObserver = null;
  let fallbackTickTimer = null;

  function stopBackgroundWatchers() {
    if (domObserver) {
      domObserver.disconnect();
      domObserver = null;
    }
    if (fallbackTickTimer !== null) {
      clearTimeout(fallbackTickTimer);
      fallbackTickTimer = null;
    }
  }

  function toPublicJobPayload(job) {
    if (!job) {
      return {
        ok: false,
        status: 'error',
        errorCode: 'JOB_NOT_FOUND',
        error: 'Không tìm thấy tác vụ đang chạy trên tab HIX Bypass này.',
      };
    }
    return {
      jobId: job.jobId,
      status: job.status,
      ok: job.ok,
      retryable: Boolean(job.retryable),
      step: job.step,
      outputText: job.outputText,
      errorCode: job.errorCode,
      error: job.error,
    };
  }

  function finishJobSuccess(job, outputText) {
    job.phase = 'done';
    job.status = 'done';
    job.ok = true;
    job.retryable = false;
    job.step = 'Đã lấy kết quả xong, chuẩn bị dán đè...';
    job.outputText = outputText;
    lastCompletedOutputNorm = normText(outputText);
    if (job.jobId === activeJobId) {
      stopBackgroundWatchers();
    }
  }

  function finishJobError(job, errorCode, errorMsg, retryable = false) {
    job.phase = 'error';
    job.status = 'error';
    job.ok = false;
    job.retryable = Boolean(retryable);
    job.errorCode = errorCode;
    job.error = errorMsg;
    if (job.jobId === activeJobId) {
      stopBackgroundWatchers();
    }
  }

  function pasteTextAndEnterWaitingButton(job, now) {
    setNativeTextValue(job.inputEl, job.text);
    job.phase = 'waiting_button';
    job.phaseSince = now;
    job.repastedOnce = false;
  }

  /**
   * Poll-driven + MutationObserver-driven synchronous state machine.
   * Because AssignTrack foreground tab sends POLL_HUMANIZE every ~450ms,
   * calling this inside POLL_HUMANIZE keeps background HIX tabs advancing
   * immediately even when Chrome throttles background setTimeout/rAF timers!
   */
  function advanceAndEvaluateJob(jobId) {
    const job = jobs.get(jobId);
    if (!job) return null;
    if (job.status !== 'running') return job;

    if (job.runToken !== activeRunToken) {
      finishJobError(job, 'CANCELLED', 'Đã tạm dừng thao tác trên tab HIX Bypass.');
      return job;
    }

    const now = Date.now();

    if (job.phase === 'init') {
      const inputEl = findInputElement();
      if (!inputEl) {
        finishJobError(
          job,
          'INPUT_NOT_FOUND',
          'Không tìm thấy ô nhập văn bản trên tab hixbypass.com. Hãy đảm bảo bạn đang mở trang công cụ chính của HIX Bypass (không thu nhỏ cửa sổ trình duyệt).'
        );
        return job;
      }
      job.inputEl = inputEl;
      job.step = 'Đang kiểm tra chế độ & dán văn bản sang HIX Bypass...';
      if (selectModeIfAvailable(job.mode)) {
        job.phase = 'selecting_mode';
        job.phaseSince = now;
        return job;
      }
      pasteTextAndEnterWaitingButton(job, now);
      return job;
    }

    if (job.phase === 'selecting_mode') {
      if (now - job.phaseSince < 120) {
        return job;
      }
      if (!job.inputEl || !job.inputEl.isConnected) {
        job.inputEl = findInputElement();
      }
      if (!job.inputEl) {
        finishJobError(
          job,
          'INPUT_NOT_FOUND',
          'Không tìm thấy ô nhập văn bản trên tab hixbypass.com sau khi đổi chế độ.'
        );
        return job;
      }
      pasteTextAndEnterWaitingButton(job, now);
      return job;
    }

    if (job.phase === 'waiting_button') {
      if (now - job.phaseSince < 180) {
        return job;
      }
      if (!job.inputEl || !job.inputEl.isConnected) {
        job.inputEl = findInputElement();
      }
      if (!job.inputEl) {
        finishJobError(
          job,
          'INPUT_NOT_FOUND',
          'Ô nhập văn bản trên tab hixbypass.com bị mất kết nối.'
        );
        return job;
      }

      if (
        !job.repastedOnce &&
        normText(readInputElementValue(job.inputEl)).length < Math.min(20, job.inputNorm.length)
      ) {
        job.repastedOnce = true;
        setNativeTextValue(job.inputEl, job.text);
        job.phaseSince = now;
        return job;
      }

      const humanizeBtn = findHumanizeButton() || job.humanizeBtn;
      if (!humanizeBtn) {
        if (now - job.phaseSince < 2500) {
          return job;
        }
        finishJobError(
          job,
          'BUTTON_NOT_FOUND',
          'Đã dán văn bản nhưng không tìm thấy nút "Humanize" hoặc "Nhân hóa" trên tab hixbypass.com.'
        );
        return job;
      }

      job.humanizeBtn = humanizeBtn;
      if (isButtonDisabled(humanizeBtn) && now - job.phaseSince < 3000) {
        return job;
      }

      job.prevOutputNorm = normText(readOutputText(job.inputEl));
      job.sawPostClickMutation = false;
      job.postClickLoadingObserved = false;
      job.postClickDomMutated = false;
      job.step = 'Đang bấm nút Humanize / Nhân hóa trên HIX Bypass...';
      triggerHumanClick(humanizeBtn);
      job.phase = 'waiting_output';
      job.startedWaitAt = now;
      job.phaseSince = now;
      job.step = 'Đang chờ HIX Bypass tạo văn bản mới...';
      return job;
    }

    if (job.phase === 'waiting_output') {
      if (!job.inputEl || !job.inputEl.isConnected) {
        job.inputEl = findInputElement() || job.inputEl;
      }
      job.humanizeBtn = findHumanizeButton() || job.humanizeBtn;

      const currentOutput = readOutputText(job.inputEl);
      const normCurrent = normText(currentOutput);
      const stillLoadingUi = isProcessingUiVisible(job.humanizeBtn);
      if (stillLoadingUi) {
        job.postClickLoadingObserved = true;
      }

      const elapsedSinceClick = now - job.startedWaitAt;
      const isDifferentFromPrev =
        Boolean(currentOutput) &&
        normCurrent !== job.prevOutputNorm &&
        normCurrent !== lastCompletedOutputNorm;
      const isDifferentFromInput =
        Boolean(currentOutput) && normCurrent !== job.inputNorm;

      // Require confirmed post-click mutation before accepting any output (prevents stale Chunk N-1 bleed)
      if (
        isDifferentFromPrev &&
        isDifferentFromInput &&
        (elapsedSinceClick >= 350 ||
          job.postClickLoadingObserved ||
          job.postClickDomMutated)
      ) {
        job.sawPostClickMutation = true;
      }

      if (job.sawPostClickMutation && isDifferentFromPrev && isDifferentFromInput) {
        if (currentOutput !== job.lastSeenOutput) {
          job.lastSeenOutput = currentOutput;
          job.lastOutputChangeAt = now;
          job.stablePolls = 0;
          job.step = 'Đang nhận kết quả từ HIX Bypass...';
        } else {
          job.stablePolls += 1;
        }

        const settledMs = now - job.lastOutputChangeAt;
        if (
          (!stillLoadingUi && job.stablePolls >= 2 && settledMs >= 650) ||
          (job.stablePolls >= 5 && settledMs >= 1800)
        ) {
          finishJobSuccess(job, currentOutput);
          return job;
        }

        return job;
      }

      const elapsed = now - job.startedWaitAt;
      const blocker = detectBlockerBanner(elapsed);
      if (blocker === 'WORD_LIMIT_REACHED') {
        finishJobError(
          job,
          'WORD_LIMIT_REACHED',
          'Tài khoản hixbypass.com báo hết lượt từ (Word limit). Vui lòng kiểm tra gói hoặc đăng nhập tài khoản khác.'
        );
        return job;
      }
      if (blocker === 'MIN_WORDS_REQUIRED') {
        finishJobError(
          job,
          'MIN_WORDS_REQUIRED',
          'HIX Bypass yêu cầu tối thiểu 50 từ cho mỗi lượt. Hãy tăng giới hạn từ/lượt lên (~250 từ/lượt).'
        );
        return job;
      }
      if (blocker === 'CAPTCHA_REQUIRED') {
        finishJobError(
          job,
          'CAPTCHA_REQUIRED',
          'HIX Bypass đang yêu cầu xác minh CAPTCHA trên tab này. Vui lòng hoàn tất xác minh rồi bấm Tiếp tục.'
        );
        return job;
      }

      if (
        !job.nudgedStalledClick &&
        elapsed >= 4000 &&
        !stillLoadingUi &&
        !isButtonDisabled(job.humanizeBtn)
      ) {
        job.nudgedStalledClick = true;
        if (normText(readInputElementValue(job.inputEl)) !== job.inputNorm) {
          setNativeTextValue(job.inputEl, job.text);
        }
        job.step = 'Đang kích hoạt lại nút Humanize trên tab...';
        triggerHumanClick(job.humanizeBtn);
        return job;
      }

      if (elapsed >= 75000) {
        const candidate = (job.lastSeenOutput || '').trim();
        const candidateWords = candidate
          ? candidate.split(/\s+/).filter(Boolean).length
          : 0;
        const inputWords = job.text
          ? job.text.trim().split(/\s+/).filter(Boolean).length
          : 0;
        const endsWithTerminal = /[.!?""'”’)\]]$/.test(candidate);

        if (
          job.sawPostClickMutation &&
          candidate &&
          candidateWords >= inputWords * 0.8 &&
          endsWithTerminal
        ) {
          finishJobSuccess(job, candidate);
          return job;
        }

        finishJobError(
          job,
          'TIMEOUT',
          'HIX timeout before full completion',
          true
        );
      }
    }

    return job;
  }

  function scheduleLocalWatchers(jobId) {
    stopBackgroundWatchers();

    if (document.body) {
      let mutScheduled = false;
      domObserver = new MutationObserver(() => {
        const activeJob = jobs.get(jobId);
        if (activeJob && activeJob.phase === 'waiting_output') {
          activeJob.postClickDomMutated = true;
        }
        if (mutScheduled) return;
        mutScheduled = true;
        queueMicrotask(() => {
          mutScheduled = false;
          if (activeJobId === jobId) {
            advanceAndEvaluateJob(jobId);
          }
        });
      });
      domObserver.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    }

    const tick = () => {
      const job = jobs.get(jobId);
      if (!job || job.status !== 'running' || activeJobId !== jobId) {
        stopBackgroundWatchers();
        return;
      }
      advanceAndEvaluateJob(jobId);
      if (job.status === 'running') {
        fallbackTickTimer = setTimeout(tick, 260);
      }
    };
    fallbackTickTimer = setTimeout(tick, 240);
  }

  function startStateMachineJob(jobId, text, mode) {
    const runToken = ++activeRunToken;
    activeJobId = jobId;

    const job = {
      jobId,
      runToken,
      text,
      mode,
      phase: 'init',
      status: 'running',
      ok: true,
      step: 'Đang kết nối tab HIX Bypass...',
      outputText: '',
      errorCode: '',
      error: '',
      inputEl: null,
      humanizeBtn: null,
      inputNorm: normText(text),
      prevOutputNorm: '',
      sawPostClickMutation: false,
      postClickLoadingObserved: false,
      postClickDomMutated: false,
      retryable: false,
      phaseSince: Date.now(),
      startedWaitAt: 0,
      lastSeenOutput: '',
      lastOutputChangeAt: 0,
      stablePolls: 0,
      nudgedStalledClick: false,
      repastedOnce: false,
    };

    jobs.set(jobId, job);
    pruneOldJobs();
    advanceAndEvaluateJob(jobId);
    if (job.status === 'running') {
      scheduleLocalWatchers(jobId);
    }
    return job;
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return false;

    if (message.type === 'ABORT_CURRENT') {
      const targetJobId = message.jobId ? String(message.jobId) : '';
      if (!targetJobId || targetJobId === activeJobId) {
        activeRunToken += 1;
        stopBackgroundWatchers();
        if (activeJobId && jobs.has(activeJobId)) {
          const cur = jobs.get(activeJobId);
          if (cur && cur.status === 'running') {
            finishJobError(cur, 'CANCELLED', 'Đã tạm dừng thao tác.');
          }
        }
      }
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === 'START_HUMANIZE') {
      const jobId = String(message.jobId || `job_${Date.now()}`);
      startStateMachineJob(jobId, String(message.text || ''), String(message.mode || 'Balanced'));
      sendResponse({ ok: true, jobId });
      return false;
    }

    if (message.type === 'POLL_HUMANIZE') {
      const jobId = String(message.jobId || activeJobId || '');
      const updated = jobId ? advanceAndEvaluateJob(jobId) : null;
      sendResponse(toPublicJobPayload(updated));
      return false;
    }

    if (message.type === 'EXECUTE_HUMANIZE') {
      const jobId = String(message.jobId || `job_${Date.now()}`);
      startStateMachineJob(jobId, String(message.text || ''), String(message.mode || 'Balanced'));
      const waitLoop = async () => {
        while (true) {
          const cur = advanceAndEvaluateJob(jobId);
          if (!cur || cur.status !== 'running') {
            return toPublicJobPayload(cur);
          }
          await sleep(260);
        }
      };
      waitLoop()
        .then((payload) => sendResponse(payload))
        .catch((err) =>
          sendResponse({
            ok: false,
            errorCode: 'CONTENT_EXEC_ERROR',
            error: err instanceof Error ? err.message : 'Lỗi thực thi trên tab hixbypass.com.',
          })
        );
      return true;
    }

    return false;
  });
})();
