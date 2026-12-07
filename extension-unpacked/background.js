// RoleCraft Companion Background Service Worker (v0.4.0)
// 1. Downloads the custom JD-tailored CV PDF to the user's Downloads folder (or locates the just-downloaded PDF).
// 2. Uploads that exact downloaded local PDF file into LinkedIn Easy Apply (#interop-outlet Shadow DOM & iframes)
//    using Chromium's native file-chooser interception + DOM.setFileInputFiles (isTrusted: true),
//    with automatic Main-World DataTransfer fallback if DevTools is already attached.

async function injectIntoExistingTabs() {
  try {
    const studioTabs = await chrome.tabs.query({
      url: [
        'https://alexandervartsos.github.io/rolecraft-app/*',
        'http://127.0.0.1/*',
        'http://localhost/*',
      ],
    });
    for (const tab of studioTabs) {
      if (!tab.id) continue;
      chrome.scripting
        .executeScript({ target: { tabId: tab.id }, files: ['bridge.js'] })
        .catch(() => {});
    }

    const liTabs = await chrome.tabs.query({ url: ['https://*.linkedin.com/*'] });
    for (const tab of liTabs) {
      if (!tab.id) continue;
      chrome.scripting
        .insertCSS({ target: { tabId: tab.id }, files: ['content.css'] })
        .catch(() => {});
      chrome.scripting
        .executeScript({ target: { tabId: tab.id }, files: ['content.js'] })
        .catch(() => {});
    }
  } catch {
    // Ignore restricted tabs
  }
}

chrome.runtime.onInstalled.addListener(() => {
  void injectIntoExistingTabs();
});

chrome.runtime.onStartup.addListener(() => {
  void injectIntoExistingTabs();
});

function sanitizePdfFilename(rawName) {
  const cleaned = String(rawName || 'RoleCraft_Tailored_CV.pdf')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
}

function stripUniquifySuffix(name) {
  return String(name || '')
    .replace(/\\/g, '/')
    .split('/')
    .pop()
    .replace(/\s*\(\d+\)(?=\.pdf$)/i, '')
    .toLowerCase();
}

/**
 * Ensures the custom JD-tailored CV PDF is saved in the user's Downloads folder
 * and returns its exact absolute OS path (e.g. C:\Users\...\Downloads\Name_Company_Tailored_CV.pdf).
 */
async function ensureCustomCvDownloadedToDisk(pdfBase64, pdfFilename, forceFreshDownload) {
  const safeName = sanitizePdfFilename(pdfFilename);
  const targetStem = stripUniquifySuffix(safeName);

  // 1. Check if RoleCraft Studio or a recent step ALREADY downloaded this exact PDF in the last 90s
  if (!forceFreshDownload) {
    try {
      const recent = await chrome.downloads.search({
        limit: 12,
        orderBy: ['-startTime'],
      });
      const now = Date.now();
      for (const item of recent || []) {
        const startedMs = item.startTime ? Date.parse(item.startTime) : 0;
        if (now - startedMs > 90 * 1000) continue;
        const itemBase = stripUniquifySuffix(item.filename || '');
        if (!itemBase.endsWith('.pdf')) continue;
        if (itemBase === targetStem) {
          if (item.state === 'complete' && item.exists !== false && item.filename) {
            return { localPath: item.filename, displayName: item.filename.replace(/\\/g, '/').split('/').pop() };
          }
          if (item.state === 'in_progress') {
            const waited = await waitForDownloadComplete(item.id, 3000);
            if (waited) {
              return { localPath: waited, displayName: waited.replace(/\\/g, '/').split('/').pop() };
            }
          }
        }
      }
    } catch {
      // Fall through to fresh download
    }
  }

  if (!pdfBase64) {
    return null;
  }

  // Clean up any older download of this exact filename in the current profile so we avoid "(1).pdf" suffixes
  if (forceFreshDownload) {
    try {
      const prior = await chrome.downloads.search({ limit: 15, orderBy: ['-startTime'] });
      for (const item of prior || []) {
        if (stripUniquifySuffix(item.filename || '') === targetStem && item.state === 'complete') {
          try {
            await chrome.downloads.removeFile(item.id);
          } catch {
            // File already deleted or outside current profile
          }
          try {
            await chrome.downloads.erase({ id: item.id });
          } catch {
            // Ignore
          }
        }
      }
    } catch {
      // Ignore
    }
  }

  // 2. Download the custom JD-tailored CV PDF straight into Downloads (uniquify never prompts or stalls across profiles)
  const dataUrl = `data:application/pdf;base64,${pdfBase64}`;
  const downloadId = await chrome.downloads.download({
    url: dataUrl,
    filename: safeName,
    conflictAction: 'uniquify',
    saveAs: false,
  });

  const completedPath = await waitForDownloadComplete(downloadId, 4500);
  if (!completedPath) {
    return null;
  }
  return {
    localPath: completedPath,
    displayName: completedPath.replace(/\\/g, '/').split('/').pop() || safeName,
  };
}

function waitForDownloadComplete(downloadId, timeoutMs) {
  return new Promise((resolve) => {
    const start = Date.now();
    const timer = setInterval(async () => {
      try {
        const items = await chrome.downloads.search({ id: downloadId });
        const item = items?.[0];
        if (item?.state === 'complete' && item.filename) {
          clearInterval(timer);
          resolve(item.filename);
          return;
        }
        if (item?.state === 'interrupted' || Date.now() - start > timeoutMs) {
          clearInterval(timer);
          resolve(item?.filename || null);
        }
      } catch {
        clearInterval(timer);
        resolve(null);
      }
    }, 120);
  });
}

/**
 * Inspects LinkedIn DOM across all frames & open ShadowRoots (#interop-outlet),
 * fills text fields, opens Easy Apply / advances Step 1 if needed, and checks if the Resume step is visible.
 */
function mainWorldInspectAndPrepare(opts) {
  const {
    checkFilenames,
    fields,
    questionAnswers,
    coverLetter,
    autoOpenEasyApply,
    autoAdvanceStep1,
    isSettingsPage,
    forceAttach,
  } = opts || {};

  function collectRoots(startRoot) {
    const roots = [];
    const seen = new Set();
    function visit(root) {
      if (!root || seen.has(root)) return;
      seen.add(root);
      roots.push(root);
      let walker;
      try {
        walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      } catch {
        return;
      }
      let node = walker.nextNode();
      while (node) {
        if (node.shadowRoot) visit(node.shadowRoot);
        node = walker.nextNode();
      }
    }
    visit(startRoot || document);
    return roots;
  }

  function queryAllDeep(selector, startRoot) {
    const out = [];
    for (const r of collectRoots(startRoot)) {
      try {
        const list = r.querySelectorAll(selector);
        for (const el of list) out.push(el);
      } catch {
        // Ignore
      }
    }
    return out;
  }

  function isVisible(el) {
    if (!el) return false;
    try {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return false;
      const style = window.getComputedStyle(el);
      return style.visibility !== 'hidden' && style.display !== 'none';
    } catch {
      return true;
    }
  }

  function getDeepText(rootEl) {
    const chunks = [];
    for (const r of collectRoots(rootEl)) {
      const txt = r.textContent || '';
      if (txt) chunks.push(txt);
    }
    return chunks.join(' ').replace(/\s+/g, ' ').trim();
  }

  function findEasyApplyModal() {
    const candidates = queryAllDeep(
      '.jobs-easy-apply-modal, [data-test-modal-id="easy-apply-modal"], [role="dialog"], [aria-modal="true"]',
    );
    for (const el of candidates) {
      if (!isVisible(el)) continue;
      const txt = (
        (el.getAttribute('aria-label') || '') +
        ' ' +
        getDeepText(el).slice(0, 1800)
      ).toLowerCase();
      if (
        txt.includes('apply to ') ||
        txt.includes('easy apply') ||
        txt.includes('upload resume') ||
        txt.includes('resume*') ||
        txt.includes('contact info') ||
        txt.includes('review your application') ||
        txt.includes('submit application')
      ) {
        return el;
      }
    }
    return null;
  }

  function extractCompanyFromModal(modal) {
    if (!modal) return '';
    const headings = queryAllDeep('h1, h2, h3, [role="heading"]', modal);
    for (const h of headings) {
      const t = (h.textContent || '').replace(/\s+/g, ' ').trim();
      const m = t.match(/^Apply to\s+(.+)$/i);
      if (m && m[1]) return m[1].trim();
    }
    const aria = (modal.getAttribute('aria-label') || '').trim();
    const ma = aria.match(/^Apply to\s+(.+)$/i);
    if (ma && ma[1]) return ma[1].trim();
    return '';
  }

  function fillModalFields(modalRoot) {
    if (!fields) return 0;
    let filledCount = 0;
    const setNative = (el, val) => {
      if (!el || val === undefined || val === null || val === '') return false;
      const proto =
        el.tagName === 'TEXTAREA'
          ? window.HTMLTextAreaElement.prototype
          : window.HTMLInputElement.prototype;
      const desc = Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && desc.set) desc.set.call(el, val);
      else el.value = val;
      el.dispatchEvent(new window.Event('input', { bubbles: true, composed: true }));
      el.dispatchEvent(new window.Event('change', { bubbles: true, composed: true }));
      el.dispatchEvent(new window.Event('blur', { bubbles: true, composed: true }));
      return true;
    };

    const controls = queryAllDeep(
      'input:not([type="hidden"]):not([type="file"]):not([type="checkbox"]):not([type="radio"]), textarea',
      modalRoot,
    );
    for (const ctrl of controls) {
      if (ctrl.disabled || ctrl.readOnly) continue;
      const rootNode = ctrl.getRootNode && ctrl.getRootNode();
      let lblText = '';
      if (ctrl.id && rootNode && typeof rootNode.querySelector === 'function') {
        try {
          lblText = rootNode.querySelector(`label[for="${CSS.escape(ctrl.id)}"]`)?.textContent || '';
        } catch {
          // Ignore
        }
      }
      const labelText = (
        lblText +
        ' ' +
        (ctrl.closest?.('label')?.textContent || '') +
        ' ' +
        (ctrl.getAttribute('aria-label') || '') +
        ' ' +
        (ctrl.getAttribute('placeholder') || '')
      )
        .replace(/\s+/g, ' ')
        .toLowerCase();

      if (ctrl.tagName === 'TEXTAREA' && (labelText.includes('cover letter') || labelText.includes('summary'))) {
        if (coverLetter && (!ctrl.value || !ctrl.value.trim()) && setNative(ctrl, coverLetter)) {
          filledCount++;
        }
        continue;
      }

      const matchedQa = (questionAnswers || []).find((qa) => {
        const qLower = String(qa.question || '').toLowerCase().slice(0, 36);
        return qLower.length > 5 && labelText.includes(qLower);
      });
      if (matchedQa && (!ctrl.value || !ctrl.value.trim())) {
        if (setNative(ctrl, matchedQa.answer)) filledCount++;
        continue;
      }

      if (ctrl.value && ctrl.value.trim().length > 0) continue;
      if (labelText.includes('first name') && setNative(ctrl, fields.first_name)) filledCount++;
      else if (labelText.includes('last name') && setNative(ctrl, fields.last_name)) filledCount++;
      else if ((labelText.includes('full name') || labelText.trim() === 'name') && setNative(ctrl, fields.full_name))
        filledCount++;
      else if (labelText.includes('email') && setNative(ctrl, fields.email)) filledCount++;
      else if ((labelText.includes('phone') || labelText.includes('mobile')) && setNative(ctrl, fields.phone))
        filledCount++;
      else if ((labelText.includes('city') || labelText.includes('location')) && setNative(ctrl, fields.location))
        filledCount++;
      else if (labelText.includes('linkedin') && setNative(ctrl, fields.linkedin)) filledCount++;
      else if (labelText.includes('github') && setNative(ctrl, fields.github)) filledCount++;
      else if (
        (labelText.includes('portfolio') || labelText.includes('website')) &&
        setNative(ctrl, fields.portfolio || fields.website)
      )
        filledCount++;
      else if (
        (labelText.includes('salary') || labelText.includes('compensation')) &&
        setNative(ctrl, fields.salary_expectations)
      )
        filledCount++;
      else if (
        (labelText.includes('notice') || labelText.includes('start date')) &&
        setNative(ctrl, fields.notice_period)
      )
        filledCount++;
      else if (labelText.includes('years of experience')) {
        const digits = String(fields.years_of_experience || '').match(/\d+/);
        if (setNative(ctrl, digits ? digits[0] : fields.years_of_experience)) filledCount++;
      }
    }
    return filledCount;
  }

  function hasResumeUploadTarget(scopeRoot) {
    const inputs = queryAllDeep('input[type="file"]', scopeRoot).filter((inp) => {
      if (inp.disabled) return false;
      if (inp.closest && inp.closest('.msg-form, .msg-overlay-conversation-bubble')) return false;
      const accept = (inp.getAttribute('accept') || '').toLowerCase();
      if (accept && accept.includes('image') && !accept.includes('pdf') && !accept.includes('doc')) {
        return false;
      }
      const meta = ((inp.id || '') + ' ' + (inp.name || '') + ' ' + (inp.parentElement?.textContent || '')).toLowerCase();
      if (meta.includes('cover letter') && !(inp.id || '').toLowerCase().includes('resume')) {
        return false;
      }
      return true;
    });
    if (inputs.length > 0) return true;

    const uploadButtons = queryAllDeep('button, label, [role="button"]', scopeRoot).filter((el) => {
      if (!isVisible(el)) return false;
      const t = (el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
      return t === 'upload resume' || t === 'upload cv' || t === 'upload';
    });
    return uploadButtons.length > 0;
  }

  function isExcludedFromApplyButtonSearch(el) {
    if (!el || !el.closest) return false;
    if (
      el.closest(
        '#search-reusables__filters-bar, .search-reusables__filter-pill-button, .jobs-search-box, .scaffold-layout__list, .jobs-search-results-list, .jobs-search-two-pane__results, [role="dialog"], header, nav',
      )
    ) {
      return true;
    }
    const aria = (el.getAttribute('aria-label') || '').toLowerCase();
    return aria.includes('filter');
  }

  function findRealEasyApplyButton() {
    const detailRoots = queryAllDeep(
      '.jobs-search__job-details--wrapper, .jobs-search__job-details, .scaffold-layout__detail, .jobs-details__main-content, .job-view-layout, .jobs-unified-top-card, .job-details-jobs-unified-top-card__container--two-pane',
      document,
    );
    const scope = detailRoots.find((r) => isVisible(r)) || document;
    const candidates = queryAllDeep(
      'button.jobs-apply-button, .jobs-apply-button--top-card button, [data-live-test-job-apply-button], button[aria-label*="Easy Apply" i], a[aria-label*="Easy Apply" i], button, [role="button"]',
      scope,
    );
    for (const btn of candidates) {
      if (btn.disabled || btn.getAttribute('aria-disabled') === 'true' || !isVisible(btn)) continue;
      if (isExcludedFromApplyButtonSearch(btn)) continue;
      const txt = ((btn.textContent || '') + ' ' + (btn.getAttribute('aria-label') || ''))
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
      if (/\beasy\s+apply\b/.test(txt) && !/\bfilter\b/.test(txt)) {
        return btn;
      }
    }
    return null;
  }

  function dispatchHumanLikeClick(el) {
    try {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } catch {
      // Ignore
    }
    const rect = el.getBoundingClientRect();
    const cx = Math.round(rect.left + rect.width / 2);
    const cy = Math.round(rect.top + rect.height / 2);
    const evInit = { bubbles: true, cancelable: true, composed: true, clientX: cx, clientY: cy, button: 0 };
    try {
      el.dispatchEvent(new window.PointerEvent('pointerdown', evInit));
      el.dispatchEvent(new window.MouseEvent('mousedown', evInit));
      el.dispatchEvent(new window.PointerEvent('pointerup', evInit));
      el.dispatchEvent(new window.MouseEvent('mouseup', evInit));
    } catch {
      // Fallback to standard click
    }
    el.click();
    return { x: cx, y: cy };
  }

  if (isSettingsPage) {
    return hasResumeUploadTarget(document)
      ? { state: 'ready_for_file_upload', company: 'LinkedIn Saved Resumes', filledCount: 0 }
      : { state: 'no_input_on_settings' };
  }

  const modal = findEasyApplyModal();
  if (!modal) {
    const easyBtn = findRealEasyApplyButton();
    if (autoOpenEasyApply && easyBtn) {
      const coords = dispatchHumanLikeClick(easyBtn);
      return { state: 'clicked_easy_apply', x: coords.x, y: coords.y };
    }
    return { state: 'no_modal', hasEasyApplyButton: Boolean(easyBtn) };
  }

  const company = extractCompanyFromModal(modal);
  const filledCount = fillModalFields(modal);
  const modalText = getDeepText(modal);

  // Check if our custom PDF is ALREADY listed in the modal's resume radio list
  if (!forceAttach && Array.isArray(checkFilenames)) {
    for (const fn of checkFilenames) {
      if (fn && modalText.includes(fn)) {
        const radios = queryAllDeep('input[type="radio"]', modal);
        for (const r of radios) {
          const cardTxt = (r.closest('div, label, li')?.textContent || '').trim();
          if (cardTxt.includes(fn) && !r.checked) {
            r.click();
          }
        }
        return { state: 'already_attached', filename: fn, company, filledCount };
      }
    }
  }

  if (hasResumeUploadTarget(modal)) {
    return { state: 'ready_for_file_upload', company, filledCount };
  }

  if (autoAdvanceStep1) {
    const lowerModal = modalText.toLowerCase();
    const isResumeStep = lowerModal.includes('upload resume') || lowerModal.includes('resume*');
    const errorEls = queryAllDeep('.artdeco-inline-feedback--error, .fb-dash-form-element__error-field', modal).filter(
      (e) => isVisible(e) && (e.textContent || '').trim().length > 2,
    );
    if (!isResumeStep && errorEls.length === 0) {
      const nextBtns = queryAllDeep('button', modal);
      const nextBtn = nextBtns.find((b) => {
        if (b.disabled || !isVisible(b)) return false;
        const t = ((b.textContent || '') + ' ' + (b.getAttribute('aria-label') || ''))
          .replace(/\s+/g, ' ')
          .trim()
          .toLowerCase();
        if (t.includes('submit') || t.includes('review')) return false;
        return /^next\b/.test(t) || t.includes('continue to next step');
      });
      if (nextBtn) {
        dispatchHumanLikeClick(nextBtn);
        return { state: 'advanced_step_1', company, filledCount };
      }
    }
  }

  return { state: 'modal_waiting_for_resume_step', company, filledCount };
}

/**
 * Native Chromium CDP File Injection (DOM.setFileInputFiles)!
 * 1. Fast Path: Resolves the Resume <input type="file"> RemoteObjectId directly inside Easy Apply (#interop-outlet Shadow DOM / iframes)
 *    and calls DOM.setFileInputFiles({ files: [localFilePath], objectId }) — requires ZERO file-chooser dialog or user gesture!
 * 2. Lazy-Input Fallback: Intercepts file chooser, clicks "Upload resume", and injects via backendNodeId or newly mounted objectId.
 */
async function uploadLocalPdfViaNativeCdp(tabId, localFilePath, isSettingsPage) {
  const target = { tabId };
  let attached = false;
  let onEventListener = null;

  const helperPrelude = `
    function collectRoots(startRoot) {
      const roots = [];
      const seen = new Set();
      function visit(r) {
        if (!r || seen.has(r)) return;
        seen.add(r);
        roots.push(r);
        try {
          const w = document.createTreeWalker(r, NodeFilter.SHOW_ELEMENT);
          let n = w.nextNode();
          while (n) {
            if (n.shadowRoot) visit(n.shadowRoot);
            if (n.tagName === 'IFRAME') {
              try { if (n.contentDocument) visit(n.contentDocument); } catch {}
            }
            n = w.nextNode();
          }
        } catch {}
      }
      visit(startRoot || document);
      return roots;
    }
    function queryAllDeep(sel, startRoot) {
      const out = [];
      for (const r of collectRoots(startRoot)) {
        try { for (const el of r.querySelectorAll(sel)) out.push(el); } catch {}
      }
      return out;
    }
    function getDeepText(rootEl) {
      const chunks = [];
      for (const r of collectRoots(rootEl)) {
        const txt = r.textContent || '';
        if (txt) chunks.push(txt);
      }
      return chunks.join(' ').replace(/\\s+/g, ' ').trim();
    }
    function isVis(el) {
      if (!el) return false;
      const rc = el.getBoundingClientRect();
      if (rc.width === 0 && rc.height === 0) return false;
      const st = window.getComputedStyle(el);
      return st.visibility !== 'hidden' && st.display !== 'none';
    }
    const isSettings = ${Boolean(isSettingsPage)};
    let scope = document;
    if (!isSettings) {
      const modals = queryAllDeep('.jobs-easy-apply-modal, [data-test-modal-id="easy-apply-modal"], [role="dialog"], [aria-modal="true"]');
      const found = modals.find((m) => isVis(m) && /apply to |easy apply|upload resume|resume\\*/i.test((m.getAttribute('aria-label') || '') + ' ' + getDeepText(m).slice(0, 1800)));
      if (found) scope = found;
    }
    function findResumeInput() {
      const fileInputs = queryAllDeep('input[type="file"]', scope).filter((inp) => {
        if (inp.disabled) return false;
        if (inp.closest && inp.closest('.msg-form, .msg-overlay-conversation-bubble')) return false;
        const accept = (inp.getAttribute('accept') || '').toLowerCase();
        if (accept && accept.includes('image') && !accept.includes('pdf') && !accept.includes('doc')) return false;
        const meta = ((inp.id || '') + ' ' + (inp.name || '') + ' ' + (inp.parentElement?.textContent || '')).toLowerCase();
        if (meta.includes('cover letter') && !(inp.id || '').toLowerCase().includes('resume')) return false;
        return true;
      });
      return fileInputs.find((i) => (i.id || '').toLowerCase().includes('resume')) || fileInputs[0] || null;
    }
  `;

  const findDirectInputExpr = `(() => { ${helperPrelude} return findResumeInput(); })()`;

  const clickUploadButtonExpr = `(() => {
    ${helperPrelude}
    const direct = findResumeInput();
    if (direct) {
      direct.click();
      return { clicked: 'input', id: direct.id || '' };
    }
    const btns = queryAllDeep('button, label, [role="button"]', scope).filter((el) => {
      if (!isVis(el)) return false;
      const t = (el.textContent || '').replace(/\\s+/g, ' ').trim().toLowerCase();
      return t === 'upload resume' || t === 'upload cv' || (isSettings && t.includes('upload resume'));
    });
    if (btns[0]) {
      const r = btns[0].getBoundingClientRect();
      btns[0].click();
      return { clicked: 'button', x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    }
    return { clicked: null };
  })()`;

  try {
    await chrome.debugger.attach(target, '1.3');
    attached = true;

    await chrome.debugger.sendCommand(target, 'DOM.enable');

    // Fast Path 1: Direct RemoteObjectId injection onto the <input type="file"> node (works automatically with zero user-gesture timeout!)
    const directEval = await chrome.debugger.sendCommand(target, 'Runtime.evaluate', {
      expression: findDirectInputExpr,
      returnByValue: false,
    });
    const directObjectId =
      directEval?.result?.subtype === 'node' ? directEval.result.objectId : null;

    if (directObjectId) {
      await chrome.debugger.sendCommand(target, 'DOM.setFileInputFiles', {
        files: [localFilePath],
        objectId: directObjectId,
      });
      await new Promise((r) => setTimeout(r, 320));
      return { uploaded: true, via: 'direct_object_id' };
    }

    // Fallback Path 2: Lazy-mounted file input — intercept file chooser, click "Upload resume", and inject via backendNodeId or newly mounted input
    await chrome.debugger.sendCommand(target, 'Page.enable');
    await chrome.debugger.sendCommand(target, 'Page.setInterceptFileChooserDialog', {
      enabled: true,
    });

    const chooserPromise = new Promise((resolve) => {
      const timer = setTimeout(() => {
        resolve(null);
      }, 2200);

      onEventListener = (source, method, params) => {
        if (source.tabId === tabId && method === 'Page.fileChooserOpened' && params?.backendNodeId) {
          clearTimeout(timer);
          resolve(params.backendNodeId);
        }
      };
      chrome.debugger.onEvent.addListener(onEventListener);
    });

    const evalRes = await chrome.debugger.sendCommand(target, 'Runtime.evaluate', {
      expression: clickUploadButtonExpr,
      returnByValue: true,
      userGesture: true,
    });

    const clickInfo = evalRes?.result?.value;
    let backendNodeId = await Promise.race([
      chooserPromise,
      new Promise((r) => setTimeout(() => r('CHECK_COORD'), 420)),
    ]);

    if (backendNodeId === 'CHECK_COORD') {
      // Check if clicking "Upload resume" mounted an <input type="file"> into the DOM
      const mountedEval = await chrome.debugger.sendCommand(target, 'Runtime.evaluate', {
        expression: findDirectInputExpr,
        returnByValue: false,
      });
      const mountedObjectId =
        mountedEval?.result?.subtype === 'node' ? mountedEval.result.objectId : null;
      if (mountedObjectId) {
        await chrome.debugger.sendCommand(target, 'DOM.setFileInputFiles', {
          files: [localFilePath],
          objectId: mountedObjectId,
        });
        await new Promise((r) => setTimeout(r, 320));
        return { uploaded: true, via: 'mounted_object_id' };
      }

      if (clickInfo?.x && clickInfo?.y) {
        await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {
          type: 'mousePressed',
          x: clickInfo.x,
          y: clickInfo.y,
          button: 'left',
          clickCount: 1,
        });
        await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {
          type: 'mouseReleased',
          x: clickInfo.x,
          y: clickInfo.y,
          button: 'left',
          clickCount: 1,
        });
      }
      backendNodeId = await chooserPromise;
    }

    if (!backendNodeId || typeof backendNodeId !== 'number') {
      return { uploaded: false, reason: 'chooser_not_opened' };
    }

    await chrome.debugger.sendCommand(target, 'DOM.setFileInputFiles', {
      files: [localFilePath],
      backendNodeId,
    });

    await new Promise((r) => setTimeout(r, 320));
    return { uploaded: true, via: 'file_chooser' };
  } catch (err) {
    return { uploaded: false, reason: String(err) };
  } finally {
    if (onEventListener) {
      chrome.debugger.onEvent.removeListener(onEventListener);
    }
    if (attached) {
      await chrome.debugger
        .sendCommand(target, 'Page.setInterceptFileChooserDialog', { enabled: false })
        .catch(() => {});
      await chrome.debugger.detach(target).catch(() => {});
    }
  }
}

/** Fallback Main-World DataTransfer injection if chrome.debugger cannot attach (e.g. F12 DevTools open) */
function mainWorldDataTransferFallback(opts) {
  const { pdfBase64, pdfFilename, isSettingsPage } = opts || {};
  if (!pdfBase64) return { uploaded: false };

  function collectRoots(startRoot) {
    const roots = [];
    const seen = new Set();
    function visit(r) {
      if (!r || seen.has(r)) return;
      seen.add(r);
      roots.push(r);
      try {
        const w = document.createTreeWalker(r, NodeFilter.SHOW_ELEMENT);
        let n = w.nextNode();
        while (n) {
          if (n.shadowRoot) visit(n.shadowRoot);
          n = w.nextNode();
        }
      } catch {
        // Ignore
      }
    }
    visit(startRoot || document);
    return roots;
  }

  const allInputs = [];
  for (const r of collectRoots(document)) {
    try {
      for (const el of r.querySelectorAll('input[type="file"]')) allInputs.push(el);
    } catch {
      // Ignore
    }
  }

  const filtered = allInputs.filter((inp) => {
    if (inp.disabled) return false;
    if (!isSettingsPage && inp.closest?.('.msg-form, .msg-overlay-conversation-bubble')) return false;
    const meta = ((inp.id || '') + ' ' + (inp.name || '') + ' ' + (inp.parentElement?.textContent || '')).toLowerCase();
    if (meta.includes('cover letter') && !(inp.id || '').toLowerCase().includes('resume')) return false;
    return true;
  });

  const resumeInput =
    filtered.find((i) => (i.id || '').toLowerCase().includes('resume')) || filtered[0];
  if (!resumeInput) return { uploaded: false };

  const bin = window.atob(pdfBase64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const file = new window.File([bytes], pdfFilename || 'RoleCraft_Tailored_CV.pdf', {
    type: 'application/pdf',
    lastModified: Date.now(),
  });
  const dt = new window.DataTransfer();
  dt.items.add(file);
  const desc = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'files');
  if (desc && desc.set) desc.set.call(resumeInput, dt.files);
  else resumeInput.files = dt.files;

  resumeInput.dispatchEvent(new window.Event('input', { bubbles: true, composed: true }));
  resumeInput.dispatchEvent(new window.Event('change', { bubbles: true, composed: true }));
  return { uploaded: true };
}

function mainWorldScrapeLinkedInJob() {
  function collectRoots(startRoot) {
    const roots = [];
    const seen = new Set();
    function visit(root) {
      if (!root || seen.has(root)) return;
      seen.add(root);
      roots.push(root);
      let walker;
      try {
        walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      } catch {
        return;
      }
      let n = walker.nextNode();
      while (n) {
        if (n.shadowRoot) visit(n.shadowRoot);
        n = walker.nextNode();
      }
    }
    visit(startRoot || document);
    return roots;
  }

  function queryAllInRoots(selector, startRoot) {
    const out = [];
    for (const r of collectRoots(startRoot)) {
      try {
        for (const el of r.querySelectorAll(selector)) out.push(el);
      } catch {
        // Ignore
      }
    }
    return out;
  }

  function isInsideLeftSearchList(el) {
    if (!el || !el.closest) return false;
    return Boolean(
      el.closest(
        '.scaffold-layout__list, .jobs-search-results-list, .jobs-search-two-pane__results, [role="dialog"], nav, header',
      ),
    );
  }

  const href = String(window.location.href || '');
  const viewM = href.match(/\/jobs\/view\/(?:[^/?#]*?-)?(\d{7,15})/);
  const curM = href.match(/[?&]currentJobId=(\d{7,15})/);
  const jobId = (viewM && viewM[1]) || (curM && curM[1]) || '';

  let modalCompany = '';
  for (const h of queryAllInRoots('[role="dialog"] h1, [role="dialog"] h2, [role="dialog"] h3', document)) {
    const m = (h.textContent || '').replace(/\s+/g, ' ').trim().match(/^Apply to\s+(.+)$/i);
    if (m && m[1]) {
      modalCompany = m[1].replace(/\s+modal$/i, '').trim();
      break;
    }
  }

  // Locate the active RIGHT-HAND job detail pane so we never scrape an unselected card in the left list!
  const detailSelectors = [
    '.jobs-search__job-details--wrapper',
    '.jobs-search__job-details',
    '.scaffold-layout__detail',
    '.jobs-details__main-content',
    '.job-view-layout',
    '.jobs-details',
    '[data-view-name*="job-detail"]',
  ];
  let detailRoot = null;
  for (const sel of detailSelectors) {
    const found = queryAllInRoots(sel, document).find((el) => (el.textContent || '').trim().length > 40);
    if (found) {
      detailRoot = found;
      break;
    }
  }
  const hasLeftRail = queryAllInRoots('.scaffold-layout__list, .jobs-search-results-list', document).length > 0;
  const searchScope = detailRoot || (!hasLeftRail ? document.querySelector('main') || document : document);

  // Safely expand collapsed "...more" inside the job description pane so 100% of the JD is read
  const expandBtns = queryAllInRoots(
    'button.jobs-description__footer-button, button[aria-label*="see more description"], [data-testid="expandable-text-button"]',
    searchScope,
  );
  for (const b of expandBtns) {
    if (isInsideLeftSearchList(b)) continue;
    const bt = (b.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
    if ((bt === 'more' || bt === '…more' || bt === '...more' || bt === 'see more' || bt === 'show more') && b.getAttribute('aria-expanded') !== 'true') {
      try {
        b.click();
      } catch {
        // Ignore
      }
    }
  }

  const INVALID_TITLE_RE =
    /^(apply to |about the job$|meet the hiring team|how your profile|people you can|similar jobs|top job picks|jobs\b|recommended for you|search results)/i;

  let jobTitle = '';
  const titleSelectors = [
    '.job-details-jobs-unified-top-card__job-title',
    '.jobs-unified-top-card__job-title',
    '.top-card-layout__title',
    'h1',
    'h2',
  ];
  for (const sel of titleSelectors) {
    const candidates = queryAllInRoots(sel, searchScope);
    for (const el of candidates) {
      if (isInsideLeftSearchList(el)) continue;
      const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (txt && txt.length >= 3 && txt.length <= 120 && !INVALID_TITLE_RE.test(txt)) {
        jobTitle = txt;
        break;
      }
    }
    if (jobTitle) break;
  }

  // If URL has currentJobId and detail pane used a custom SDUI link without h1/h2, match active card by exact jobId
  if (!jobTitle && jobId) {
    const idLinks = queryAllInRoots(`a[href*="/jobs/view/${jobId}"], [data-job-id="${jobId}"] a`, document);
    for (const lnk of idLinks) {
      const strong = lnk.querySelector('strong') || lnk;
      const txt = (strong.textContent || '').replace(/\s+/g, ' ').trim();
      if (txt && txt.length >= 3 && txt.length <= 120 && !INVALID_TITLE_RE.test(txt)) {
        jobTitle = txt.split('\n')[0].trim();
        break;
      }
    }
  }

  let companyName = modalCompany || '';
  if (!companyName) {
    const compSelectors = [
      '.job-details-jobs-unified-top-card__company-name',
      '.jobs-unified-top-card__company-name',
      '.topcard__org-name-link',
      'a[href*="/company/"]',
      'a[href*="/school/"]',
    ];
    for (const sel of compSelectors) {
      const candidates = queryAllInRoots(sel, searchScope);
      for (const el of candidates) {
        if (isInsideLeftSearchList(el)) continue;
        const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (txt && txt.length >= 2 && txt.length <= 80 && !/^(follow|view page|learn more|company logo)$/i.test(txt)) {
          companyName = txt;
          break;
        }
      }
      if (companyName) break;
    }
  }

  // Extract full Job Description from either #job-details OR LinkedIn 2026 SDUI "About the job" section
  let jobDescription = '';
  const descSelectors = [
    '#job-details',
    '.jobs-description__content',
    '.jobs-description-content__text',
    '.jobs-box__html-content',
    '.description__text',
    '[data-testid="expandable-text-box"]',
  ];
  for (const sel of descSelectors) {
    const candidates = queryAllInRoots(sel, searchScope);
    for (const el of candidates) {
      if (isInsideLeftSearchList(el)) continue;
      const txt = (el.innerText || el.textContent || '').trim();
      if (txt.length > jobDescription.length) {
        jobDescription = txt;
      }
    }
    if (jobDescription.length >= 120) break;
  }

  if (jobDescription.length < 100) {
    const headings = queryAllInRoots('h2, h3, h4, span, div', searchScope);
    for (const h of headings) {
      if (isInsideLeftSearchList(h)) continue;
      const ht = (h.textContent || '').replace(/\s+/g, ' ').trim();
      if (/^about the job$/i.test(ht)) {
        const container = h.closest('section, article') || h.parentElement?.parentElement || h.parentElement;
        const txt = (container?.innerText || container?.textContent || '')
          .replace(/^about the job\s*/i, '')
          .trim();
        if (txt.length > jobDescription.length) {
          jobDescription = txt;
          break;
        }
      }
    }
  }

  const cleanDocTitle = (document.title || '').replace(/^\(\d+\)\s*/, '').trim();
  const titleParts = cleanDocTitle
    .split(/\s+[|–—-]\s+/)
    .map((s) => s.trim())
    .filter((s) => s && !/^linkedin$/i.test(s) && !/^jobs$/i.test(s) && !/top job picks/i.test(s));

  const easyApplyCandidates = queryAllInRoots(
    'button.jobs-apply-button, .jobs-apply-button--top-card button, [data-live-test-job-apply-button], button[aria-label*="Easy Apply" i], a[aria-label*="Easy Apply" i], button, [role="button"]',
    searchScope,
  );
  const hasEasyApplyBtn = easyApplyCandidates.some((btn) => {
    if (btn.disabled || isInsideLeftSearchList(btn)) return false;
    if (btn.closest && btn.closest('#search-reusables__filters-bar, .search-reusables__filter-pill-button')) {
      return false;
    }
    const txt = ((btn.textContent || '') + ' ' + (btn.getAttribute('aria-label') || ''))
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
    return /\beasy\s+apply\b/.test(txt) && !/\bfilter\b/.test(txt);
  });

  const finalTitle = jobTitle || (!hasLeftRail ? titleParts[0] : '') || 'LinkedIn Role';
  const finalCompany = companyName || (!hasLeftRail ? titleParts[1] : '') || 'Hiring Company';

  return {
    job_id: jobId,
    job_title: finalTitle,
    company_name: finalCompany,
    job_description: jobDescription,
    has_modal: Boolean(modalCompany),
    has_easy_apply_button: hasEasyApplyBtn,
  };
}

const STATE_PRIORITY = {
  ready_for_file_upload: 100,
  already_attached: 95,
  advanced_step_1: 80,
  clicked_easy_apply: 75,
  modal_waiting_for_resume_step: 50,
  no_input_on_settings: 20,
  no_modal: 10,
};

async function dispatchNativeCdpClickAt(tabId, x, y) {
  if (!x || !y) return;
  const target = { tabId };
  let attached = false;
  try {
    await chrome.debugger.attach(target, '1.3');
    attached = true;
    await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x,
      y,
      button: 'left',
      clickCount: 1,
    });
    await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x,
      y,
      button: 'left',
      clickCount: 1,
    });
  } catch {
    // Ignore if DevTools is open
  } finally {
    if (attached) {
      await chrome.debugger.detach(target).catch(() => {});
    }
  }
}

let uploadOperationLock = false;

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const tabId = sender?.tab?.id;
  if (!tabId) {
    sendResponse({ ok: false, error: 'No sender tab ID' });
    return false;
  }

  if (msg?.action === 'ROLECRAFT_DOWNLOAD_AND_UPLOAD_CV') {
    (async () => {
      if (uploadOperationLock) {
        sendResponse({ ok: true, result: { state: 'busy' } });
        return;
      }
      uploadOperationLock = true;
      try {
        const p = msg.payload || {};
        // 1. Download custom CV to Downloads (or locate the just-downloaded custom CV file)
        let dlInfo = null;
        if (p.ensureDownloadNow || p.onlyWhenReadyToUpload === false) {
          dlInfo = await ensureCustomCvDownloadedToDisk(
            p.pdfBase64,
            p.pdfFilename,
            Boolean(p.forceFreshDownload),
          );
        }

        // 2. Inspect LinkedIn DOM & ShadowRoots across all frames
        const inspectResults = await chrome.scripting.executeScript({
          target: { tabId, allFrames: true },
          world: 'MAIN',
          func: mainWorldInspectAndPrepare,
          args: [
            {
              checkFilenames: [p.pdfFilename, dlInfo?.displayName].filter(Boolean),
              fields: p.fields || {},
              questionAnswers: p.questionAnswers || [],
              coverLetter: p.coverLetter || '',
              autoOpenEasyApply: Boolean(p.autoOpenEasyApply),
              autoAdvanceStep1: Boolean(p.autoAdvanceStep1),
              isSettingsPage: Boolean(p.isSettingsPage),
              forceAttach: Boolean(p.forceAttach),
            },
          ],
        });

        let best = { state: 'no_modal' };
        let bestScore = -1;
        for (const entry of inspectResults || []) {
          const r = entry?.result;
          if (!r || !r.state) continue;
          const sc = STATE_PRIORITY[r.state] ?? 1;
          if (sc > bestScore) {
            bestScore = sc;
            best = r;
          }
        }

        if (best.state === 'clicked_easy_apply' && p.useNativeCdpEasyApplyClick && best.x && best.y) {
          await dispatchNativeCdpClickAt(tabId, best.x, best.y);
        }

        if (best.state !== 'ready_for_file_upload') {
          sendResponse({
            ok: true,
            result: {
              ...best,
              downloadedFilename: dlInfo?.displayName || p.pdfFilename,
            },
          });
          return;
        }

        // 3. Ensure custom CV PDF is on disk right before native CDP upload
        if (!dlInfo) {
          dlInfo = await ensureCustomCvDownloadedToDisk(
            p.pdfBase64,
            p.pdfFilename,
            Boolean(p.forceFreshDownload),
          );
        }

        // 4. Native Chromium CDP upload (Page.setInterceptFileChooserDialog -> DOM.setFileInputFiles)
        if (dlInfo?.localPath) {
          const cdpRes = await uploadLocalPdfViaNativeCdp(
            tabId,
            dlInfo.localPath,
            Boolean(p.isSettingsPage),
          );
          if (cdpRes.uploaded) {
            sendResponse({
              ok: true,
              result: {
                state: 'attached',
                method: 'native_cdp',
                filename: dlInfo.displayName || p.pdfFilename,
                company: best.company || '',
                filledCount: best.filledCount || 0,
              },
            });
            return;
          }
        }

        // 5. Fallback to Main-World DataTransfer if DevTools is open on the tab
        const dtResults = await chrome.scripting.executeScript({
          target: { tabId, allFrames: true },
          world: 'MAIN',
          func: mainWorldDataTransferFallback,
          args: [
            {
              pdfBase64: p.pdfBase64,
              pdfFilename: dlInfo?.displayName || p.pdfFilename,
              isSettingsPage: Boolean(p.isSettingsPage),
            },
          ],
        });

        const dtUploaded = (dtResults || []).some((e) => e?.result?.uploaded);
        sendResponse({
          ok: true,
          result: {
            state: dtUploaded ? 'attached' : 'modal_waiting_for_resume_step',
            method: 'datatransfer_fallback',
            filename: dlInfo?.displayName || p.pdfFilename,
            company: best.company || '',
            filledCount: best.filledCount || 0,
          },
        });
      } catch (err) {
        sendResponse({ ok: false, error: String(err) });
      } finally {
        uploadOperationLock = false;
      }
    })();
    return true;
  }

  if (msg?.action === 'ROLECRAFT_SCRAPE_JOB_MAIN_WORLD') {
    chrome.scripting
      .executeScript({
        target: { tabId, allFrames: true },
        world: 'MAIN',
        func: mainWorldScrapeLinkedInJob,
      })
      .then((results) => {
        const picked =
          (results || [])
            .map((e) => e?.result)
            .find((r) => r && (r.has_modal || (r.company_name && r.company_name !== 'Hiring Company'))) ||
          results?.[0]?.result ||
          null;
        sendResponse({ ok: true, job: picked });
      })
      .catch((err) => {
        sendResponse({ ok: false, error: String(err) });
      });
    return true;
  }

  return false;
});
