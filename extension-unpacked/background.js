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

    const liTabs = await chrome.tabs.query({
      url: ['https://www.linkedin.com/jobs/*', 'https://*.linkedin.com/jobs/*'],
    });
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
  const cleaned = String(rawName || 'CV.pdf')
    .replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s_]+|[.\s_]+$/g, '');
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
    autoSubmitApplication,
    resumeAlreadyAttached,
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
        if (node.tagName === 'IFRAME') {
          try {
            if (node.contentDocument) visit(node.contentDocument);
          } catch {
            // Cross-origin iframe
          }
        }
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
      return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity || '1') > 0;
    } catch {
      return true;
    }
  }

  /**
   * Reads ONLY human-visible text across nested ShadowRoots (skipping <style>, <script>, <svg>, <template>),
   * so 40KB+ <style> CSS blocks inside LinkedIn's #interop-outlet Shadow DOM NEVER blind modal detection!
   */
  function getVisibleDeepText(rootEl) {
    const IGNORED_TAGS = new Set(['STYLE', 'SCRIPT', 'NOSCRIPT', 'TEMPLATE', 'SVG']);
    const chunks = [];
    for (const r of collectRoots(rootEl)) {
      let tw;
      try {
        tw = document.createTreeWalker(r, NodeFilter.SHOW_TEXT);
      } catch {
        continue;
      }
      let tn = tw.nextNode();
      while (tn) {
        const val = tn.nodeValue;
        if (val && val.trim()) {
          let skip = false;
          let p = tn.parentElement;
          while (p && p !== rootEl) {
            if (IGNORED_TAGS.has(p.tagName)) {
              skip = true;
              break;
            }
            p = p.parentElement;
          }
          if (!skip) chunks.push(val.trim());
        }
        tn = tw.nextNode();
      }
    }
    return chunks.join(' ').replace(/\s+/g, ' ').trim();
  }

  function getCleanButtonLabel(el) {
    if (!el) return '';
    const raw = (el.innerText || getVisibleDeepText(el) || el.textContent || '')
      .replace(/\s+/g, ' ')
      .trim();
    return raw;
  }

  function findPostSubmitSuccessModal() {
    const candidates = queryAllDeep(
      '.jobs-easy-apply-modal, [data-test-modal-id="easy-apply-modal"], #interop-outlet [role="dialog"], #interop-outlet dialog[open], .artdeco-modal[role="dialog"], dialog[open], [role="dialog"], [aria-modal="true"]',
    );
    for (const el of candidates) {
      if (!isVisible(el)) continue;
      if (el.closest && el.closest('.msg-overlay-conversation-bubble, .global-nav')) continue;
      const txt = ((el.getAttribute('aria-label') || '') + ' ' + getVisibleDeepText(el)).toLowerCase();
      if (
        txt.includes('application sent') ||
        txt.includes('your application was sent') ||
        txt.includes('application submitted')
      ) {
        return el;
      }
    }
    return null;
  }

  function findEasyApplyModal() {
    const candidates = queryAllDeep(
      '.jobs-easy-apply-modal, [data-test-modal-id="easy-apply-modal"], #interop-outlet [role="dialog"], #interop-outlet dialog[open], .artdeco-modal[role="dialog"], dialog[open], [role="dialog"], [aria-modal="true"]',
    );
    for (const el of candidates) {
      if (!isVisible(el)) continue;
      if (el.closest && el.closest('.msg-overlay-conversation-bubble, .global-nav')) continue;
      const quickTxt = ((el.getAttribute('aria-label') || '') + ' ' + getVisibleDeepText(el)).toLowerCase();
      if (
        quickTxt.includes('application sent') ||
        quickTxt.includes('your application was sent') ||
        quickTxt.includes('application submitted')
      ) {
        continue;
      }
      if (
        el.matches?.('.jobs-easy-apply-modal, [data-test-modal-id="easy-apply-modal"]') ||
        el.closest?.('#interop-outlet')
      ) {
        if (!quickTxt.includes('discard application') || candidates.length === 1) {
          if (
            quickTxt.includes('apply') ||
            quickTxt.includes('contact') ||
            quickTxt.includes('resume') ||
            quickTxt.includes('upload') ||
            quickTxt.includes('next') ||
            quickTxt.includes('review') ||
            quickTxt.includes('submit')
          ) {
            return el;
          }
        }
      }
      if (
        quickTxt.includes('apply to ') ||
        quickTxt.includes('easy apply') ||
        quickTxt.includes('upload resume') ||
        quickTxt.includes('upload cv') ||
        quickTxt.includes('resume') ||
        quickTxt.includes('contact info') ||
        quickTxt.includes('review your application') ||
        quickTxt.includes('submit application')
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
      const t = getVisibleDeepText(h);
      const m = t.match(/^Apply to\s+(.+)$/i);
      if (m && m[1]) return m[1].replace(/\s+modal$/i, '').trim();
    }
    const aria = (modal.getAttribute('aria-label') || '').trim();
    const ma = aria.match(/^Apply to\s+(.+)$/i);
    if (ma && ma[1]) return ma[1].replace(/\s+modal$/i, '').trim();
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
          : el.tagName === 'SELECT'
            ? window.HTMLSelectElement.prototype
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
        (labelText.includes('salary') || labelText.includes('compensation') || labelText.includes('remuneration') || labelText.includes('pay')) &&
        fields.salary_expectations
      ) {
        const isNumberInput = ctrl.type === 'number' || ctrl.getAttribute('inputmode') === 'numeric' || ctrl.getAttribute('inputmode') === 'decimal';
        const salVal = isNumberInput
          ? (String(fields.salary_expectations).replace(/,/g, '').match(/\d+/) || [''])[0]
          : fields.salary_expectations;
        if (salVal && setNative(ctrl, salVal)) filledCount++;
      } else if (
        (labelText.includes('notice') || labelText.includes('start date')) &&
        setNative(ctrl, fields.notice_period)
      )
        filledCount++;
      else if (labelText.includes('years') || labelText.includes('how many years') || labelText.includes('experience with') || labelText.includes('experience in')) {
        const digits = String(fields.years_of_experience || '3').match(/\d+/);
        if (setNative(ctrl, digits ? digits[0] : fields.years_of_experience || '3')) filledCount++;
      }
    }

    // Answer common <select> dropdowns (Email/Phone Country Code, Right to Work / Sponsorship) if currently on "Select an option"
    const selects = queryAllDeep('select', modalRoot);
    for (const sel of selects) {
      if (sel.disabled) continue;
      const curVal = String(sel.value || '').trim();
      const curOptText = (sel.options?.[sel.selectedIndex]?.textContent || '').trim().toLowerCase();
      if (curVal && !/^select\b|^choose\b|^--/i.test(curOptText)) continue;

      const rootNode = sel.getRootNode && sel.getRootNode();
      let lbl = '';
      if (sel.id && rootNode && typeof rootNode.querySelector === 'function') {
        try {
          lbl = rootNode.querySelector(`label[for="${CSS.escape(sel.id)}"]`)?.textContent || '';
        } catch {
          // Ignore
        }
      }
      const qText = `${lbl} ${sel.getAttribute('aria-label') || ''}`.replace(/\s+/g, ' ').toLowerCase();
      const optsList = Array.from(sel.options || []).filter((o) => o.value && !/^select\b|^choose\b|^--/i.test((o.textContent || '').trim()));
      if (optsList.length === 0) continue;

      let chosen = null;
      if (qText.includes('email')) {
        chosen = optsList.find((o) => fields.email && (o.textContent || '').includes(fields.email)) || optsList[0];
      } else if (qText.includes('country code') && String(fields.phone || '').startsWith('+44')) {
        chosen = optsList.find((o) => /united kingdom|\+44/i.test(o.textContent || '')) || optsList[0];
      } else if (/sponsorship|visa/i.test(qText) && /right to work|authorized|citizen|no sponsorship/i.test(String(fields.work_authorization || ''))) {
        chosen = optsList.find((o) => /^no\b/i.test((o.textContent || '').trim()));
      } else if (/authorized|legally|right to work|eligible|commute|comfortable|english|proficient/i.test(qText)) {
        chosen = optsList.find((o) => /^yes\b/i.test((o.textContent || '').trim()));
      }
      if (chosen && setNative(sel, chosen.value)) {
        filledCount++;
      }
    }

    // Answer unanswered Yes/No screening radio fieldsets when grounded in Master Profile work authorization / location
    const fieldsets = queryAllDeep('fieldset', modalRoot);
    for (const fs of fieldsets) {
      const radios = queryAllDeep('input[type="radio"]', fs);
      if (radios.length === 0 || radios.some((r) => r.checked)) continue;
      // Never touch resume selection cards here!
      const fsText = getVisibleDeepText(fs).toLowerCase();
      if (fsText.includes('.pdf') || fsText.includes('.docx')) continue;

      let wantYes = null;
      if (/sponsorship|require.*visa/i.test(fsText)) {
        if (/right to work|authorized|uk|no sponsorship/i.test(String(fields.work_authorization || ''))) {
          wantYes = false;
        }
      } else if (/authorized|legally|right to work|eligible to work|commute|relocate|comfortable|driver|english|background check/i.test(fsText)) {
        wantYes = true;
      }
      if (wantYes !== null) {
        const targetRadio = radios.find((r) => {
          const rl = (
            (r.value || '') +
            ' ' +
            (fs.querySelector(`label[for="${CSS.escape(r.id || '')}"]`)?.textContent || r.parentElement?.textContent || '')
          )
            .trim()
            .toLowerCase();
          return wantYes ? /\byes\b/.test(rl) : /\bno\b/.test(rl);
        });
        if (targetRadio) {
          targetRadio.click();
          filledCount++;
        }
      }
    }

    // Uncheck optional "Follow <Company> to stay up to date with their page" marketing checkbox if desired? Keep LinkedIn default untouched unless user prefers, so we don't alter follow preference.
    return filledCount;
  }

  function findVisibleUploadResumeButton(scopeRoot) {
    const els = queryAllDeep(
      'button, label, [role="button"], label[for*="upload-resume" i], [aria-label*="upload resume" i], [aria-label*="upload cv" i]',
      scopeRoot,
    );
    for (const el of els) {
      if (!isVisible(el)) continue;
      const t = (getCleanButtonLabel(el) + ' ' + (el.getAttribute('aria-label') || ''))
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
      if (
        /\bupload\s+resume\b/.test(t) ||
        /\bupload\s+cv\b/.test(t) ||
        /\breplace\s+resume\b/.test(t) ||
        t === 'upload'
      ) {
        return el;
      }
    }
    return null;
  }

  function findResumeFileInputs(scopeRoot) {
    return queryAllDeep('input[type="file"]', scopeRoot).filter((inp) => {
      if (inp.disabled) return false;
      if (inp.closest && inp.closest('.msg-form, .msg-overlay-conversation-bubble')) return false;
      const accept = (inp.getAttribute('accept') || '').toLowerCase();
      if (accept && accept.includes('image') && !accept.includes('pdf') && !accept.includes('doc')) {
        return false;
      }
      const meta = (
        (inp.id || '') +
        ' ' +
        (inp.name || '') +
        ' ' +
        getVisibleDeepText(inp.parentElement || inp)
      ).toLowerCase();
      if (meta.includes('cover letter') && !(inp.id || '').toLowerCase().includes('resume')) {
        return false;
      }
      return true;
    });
  }

  function isOnResumeUploadStep(scopeRoot, visibleModalText) {
    if (findVisibleUploadResumeButton(scopeRoot)) {
      return true;
    }
    const inputs = findResumeFileInputs(scopeRoot);
    if (inputs.length === 0) return false;
    if (isSettingsPage) return true;
    const lower = String(visibleModalText || '').toLowerCase();
    return (
      lower.includes('resume') ||
      lower.includes('curriculum vitae') ||
      lower.includes('upload cv') ||
      lower.includes('.pdf') ||
      lower.includes('.docx')
    );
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
      'button.jobs-apply-button, .jobs-apply-button--top-card button, [data-live-test-job-apply-button], button[aria-label*="Easy Apply" i], button, [role="button"]',
      scope,
    );
    for (const btn of candidates) {
      if (btn.disabled || btn.getAttribute('aria-disabled') === 'true' || !isVisible(btn)) continue;
      if (btn.tagName === 'A' || btn.hasAttribute('href') || btn.closest?.('a[href]')) continue;
      if (btn.closest?.('[class*="upsell"], [class*="premium"], aside')) continue;
      if (isExcludedFromApplyButtonSearch(btn)) continue;
      const txt = (getCleanButtonLabel(btn) + ' ' + (btn.getAttribute('aria-label') || ''))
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

  function findSubmitApplicationButton(modalRoot) {
    const explicitSubmit = queryAllDeep(
      'button[data-easy-apply-submit-button], button[aria-label*="Submit application" i]',
      modalRoot,
    ).find((b) => !b.disabled && b.getAttribute('aria-disabled') !== 'true' && isVisible(b));
    if (explicitSubmit) return explicitSubmit;

    return (
      queryAllDeep('button, [role="button"]:not(a)', modalRoot).find((b) => {
        if (b.disabled || b.getAttribute('aria-disabled') === 'true' || !isVisible(b)) return false;
        if (b.tagName === 'A' || b.hasAttribute('href') || b.closest?.('a, [href]')) return false;
        const clean = getCleanButtonLabel(b).toLowerCase();
        const aria = (b.getAttribute('aria-label') || '').trim().toLowerCase();
        if (/\b(back|previous|dismiss|close|cancel|discard|upload)\b/.test(`${clean} ${aria}`)) {
          return false;
        }
        return (
          /^submit\s+application$/i.test(clean) ||
          clean === 'submit' ||
          aria.includes('submit application')
        );
      }) || null
    );
  }

  function findReviewButton(modalRoot) {
    const explicitReview = queryAllDeep(
      'button[aria-label*="Review your application" i]',
      modalRoot,
    ).find((b) => !b.disabled && b.getAttribute('aria-disabled') !== 'true' && isVisible(b));
    if (explicitReview) return explicitReview;

    return (
      queryAllDeep('button, [role="button"]:not(a)', modalRoot).find((b) => {
        if (b.disabled || b.getAttribute('aria-disabled') === 'true' || !isVisible(b)) return false;
        if (b.tagName === 'A' || b.hasAttribute('href') || b.closest?.('a, [href]')) return false;
        const clean = getCleanButtonLabel(b).toLowerCase();
        const aria = (b.getAttribute('aria-label') || '').trim().toLowerCase();
        if (/\b(back|previous|dismiss|close|cancel|discard|upload|submit)\b/.test(`${clean} ${aria}`)) {
          return false;
        }
        return clean === 'review' || /^review\s+application$/i.test(clean) || aria.includes('review your application');
      }) || null
    );
  }

  function findNextButton(modalRoot) {
    const explicitNext = queryAllDeep(
      'button[data-easy-apply-next-button], button[aria-label*="Continue to next step" i]',
      modalRoot,
    ).find((b) => !b.disabled && b.getAttribute('aria-disabled') !== 'true' && isVisible(b));
    if (explicitNext) return explicitNext;

    return (
      queryAllDeep('button, [role="button"]:not(a)', modalRoot).find((b) => {
        if (b.disabled || b.getAttribute('aria-disabled') === 'true' || !isVisible(b)) return false;
        if (b.tagName === 'A' || b.hasAttribute('href') || b.closest?.('a, [href]')) return false;
        const clean = getCleanButtonLabel(b).toLowerCase();
        const aria = (b.getAttribute('aria-label') || '').trim().toLowerCase();
        const combined = `${clean} ${aria}`.trim();
        if (
          /\b(submit|review|back|previous|dismiss|close|cancel|save|discard|upload)\b/.test(combined)
        ) {
          return false;
        }
        return (
          clean === 'next' ||
          clean === 'continue' ||
          /^next\b/.test(clean) ||
          aria.includes('continue to next step')
        );
      }) || null
    );
  }

  function getVisibleValidationError(modalRoot) {
    const errorEls = queryAllDeep(
      '.artdeco-inline-feedback--error, .fb-dash-form-element__error-field, [data-test-form-element-error-messages], [role="alert"]',
      modalRoot,
    ).filter((e) => {
      if (!isVisible(e)) return false;
      const t = getVisibleDeepText(e);
      return t.length > 2 && !/help us improve/i.test(t);
    });
    return errorEls.length > 0 ? getVisibleDeepText(errorEls[0]).slice(0, 120) : '';
  }

  if (isSettingsPage) {
    return isOnResumeUploadStep(document, getVisibleDeepText(document))
      ? { state: 'ready_for_file_upload', company: 'LinkedIn Saved Resumes', filledCount: 0 }
      : { state: 'no_input_on_settings' };
  }

  // If LinkedIn is showing the post-submit "Application sent" dialog, click "Done" / "Dismiss" cleanly!
  const successModal = findPostSubmitSuccessModal();
  if (successModal) {
    const doneBtn = queryAllDeep(
      'button[aria-label*="Dismiss" i], button.artdeco-modal__dismiss, button',
      successModal,
    ).find((b) => {
      if (b.disabled || !isVisible(b)) return false;
      const t = (getCleanButtonLabel(b) + ' ' + (b.getAttribute('aria-label') || '')).toLowerCase();
      return /\b(done|dismiss|close)\b/.test(t);
    });
    if (doneBtn) {
      dispatchHumanLikeClick(doneBtn);
    }
    return { state: 'application_sent_confirmed' };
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
  const modalText = getVisibleDeepText(modal);

  // Check if our custom Tailored CV PDF is listed in the modal's resume radio list (and make sure its green card is checked!)
  let matchedAttachedFilename = '';
  if (!forceAttach && Array.isArray(checkFilenames)) {
    for (const fn of checkFilenames) {
      if (!fn) continue;
      const stem = String(fn).replace(/\.pdf$/i, '');
      if (modalText.includes(fn) || (stem.length > 6 && modalText.includes(stem))) {
        const radios = queryAllDeep('input[type="radio"]', modal);
        for (const r of radios) {
          const card = r.closest('div, label, li');
          const cardTxt = getVisibleDeepText(card || r);
          if ((cardTxt.includes(fn) || (stem.length > 6 && cardTxt.includes(stem))) && !r.checked) {
            dispatchHumanLikeClick(r);
          }
        }
        matchedAttachedFilename = fn;
        break;
      }
    }
  }

  const isResumeReadyToAdvance = Boolean(matchedAttachedFilename || resumeAlreadyAttached);

  // If our Tailored CV is NOT attached yet and we are on the Resume upload step -> upload it FIRST before ever clicking Next/Review/Submit!
  if (!isResumeReadyToAdvance && isOnResumeUploadStep(modal, modalText)) {
    return { state: 'ready_for_file_upload', company, filledCount };
  }

  const validationErr = getVisibleValidationError(modal);
  if (validationErr) {
    return {
      state: 'needs_user_input',
      errorText: validationErr,
      company,
      filledCount,
      filename: matchedAttachedFilename,
    };
  }

  // AFTER Tailored CV is confirmed attached & selected, automatically advance Next -> Review -> Submit application!
  if (isResumeReadyToAdvance && autoSubmitApplication) {
    const submitBtn = findSubmitApplicationButton(modal);
    if (submitBtn) {
      const coords = dispatchHumanLikeClick(submitBtn);
      return {
        state: 'submitted_application',
        x: coords.x,
        y: coords.y,
        filename: matchedAttachedFilename,
        company,
        filledCount,
      };
    }

    const reviewBtn = findReviewButton(modal);
    if (reviewBtn) {
      const coords = dispatchHumanLikeClick(reviewBtn);
      return {
        state: 'advanced_post_resume',
        buttonClicked: 'Review',
        x: coords.x,
        y: coords.y,
        filename: matchedAttachedFilename,
        company,
        filledCount,
      };
    }

    const postNextBtn = findNextButton(modal);
    if (postNextBtn) {
      const coords = dispatchHumanLikeClick(postNextBtn);
      return {
        state: 'advanced_post_resume',
        buttonClicked: 'Next',
        x: coords.x,
        y: coords.y,
        filename: matchedAttachedFilename,
        company,
        filledCount,
      };
    }
  }

  if (matchedAttachedFilename) {
    return { state: 'already_attached', filename: matchedAttachedFilename, company, filledCount };
  }

  // Pre-Resume step (e.g. Step 1 "Contact info") -> click the blue "Next" button automatically to reach the Resume step!
  if (autoAdvanceStep1) {
    const genericNext = findNextButton(modal);
    if (genericNext) {
      const coords = dispatchHumanLikeClick(genericNext);
      return { state: 'advanced_step_1', x: coords.x, y: coords.y, company, filledCount };
    }
  }

  return { state: 'modal_waiting_for_resume_step', company, filledCount };
}

/**
 * Native Chromium CDP Resume Uploader:
 * 1. Enables Page.setInterceptFileChooserDialog({ enabled: true }) FIRST (so no OS dialog pops up).
 * 2. Clicks LinkedIn's visible "Upload resume" button inside the open Easy Apply modal (both DOM userGesture click + hardware CDP mouse click if needed).
 * 3. Selects the tailored CV PDF into the intercepted file chooser via DOM.setFileInputFiles({ files: [localFilePath], backendNodeId }),
 *    with direct RemoteObjectId / pierced Shadow-DOM nodeId fallback if LinkedIn didn't open a file chooser.
 * 4. Verifies and selects the uploaded Tailored CV radio card in LinkedIn's Resume list!
 */
async function uploadLocalPdfViaNativeCdp(tabId, localFilePath, expectedFilename, isSettingsPage) {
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
    function getVisibleDeepText(rootEl) {
      const IGNORED = new Set(['STYLE', 'SCRIPT', 'NOSCRIPT', 'TEMPLATE', 'SVG']);
      const chunks = [];
      for (const r of collectRoots(rootEl)) {
        try {
          const tw = document.createTreeWalker(r, NodeFilter.SHOW_TEXT);
          let tn = tw.nextNode();
          while (tn) {
            const v = tn.nodeValue;
            if (v && v.trim()) {
              let skip = false;
              let p = tn.parentElement;
              while (p && p !== rootEl) {
                if (IGNORED.has(p.tagName)) { skip = true; break; }
                p = p.parentElement;
              }
              if (!skip) chunks.push(v.trim());
            }
            tn = tw.nextNode();
          }
        } catch {}
      }
      return chunks.join(' ').replace(/\\s+/g, ' ').trim();
    }
    function isVis(el) {
      if (!el) return false;
      const rc = el.getBoundingClientRect();
      if (rc.width === 0 && rc.height === 0) return false;
      const st = window.getComputedStyle(el);
      return st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity || '1') > 0;
    }
    const isSettings = ${Boolean(isSettingsPage)};
    let scope = document;
    if (!isSettings) {
      const modals = queryAllDeep('.jobs-easy-apply-modal, [data-test-modal-id="easy-apply-modal"], #interop-outlet [role="dialog"], #interop-outlet dialog[open], .artdeco-modal[role="dialog"], dialog[open], [role="dialog"], [aria-modal="true"]');
      const found = modals.find((m) => isVis(m) && !m.closest?.('.msg-overlay-conversation-bubble') && /apply|upload|resume|cv|contact|next|review|submit/i.test((m.getAttribute('aria-label') || '') + ' ' + getVisibleDeepText(m)));
      if (found) scope = found;
    }
    function findUploadResumeButton() {
      const candidates = queryAllDeep('button, label, [role="button"], label[for*="upload-resume" i], [aria-label*="upload resume" i], [aria-label*="upload cv" i]', scope);
      return candidates.find((el) => {
        if (!isVis(el)) return false;
        const t = ((el.innerText || getVisibleDeepText(el)) + ' ' + (el.getAttribute('aria-label') || '')).replace(/\\s+/g, ' ').trim().toLowerCase();
        return /\\bupload\\s+resume\\b/.test(t) || /\\bupload\\s+cv\\b/.test(t) || /\\breplace\\s+resume\\b/.test(t) || (!isSettings && t === 'upload');
      }) || null;
    }
    function findResumeInput() {
      const fileInputs = queryAllDeep('input[type="file"]', scope).filter((inp) => {
        if (inp.disabled) return false;
        if (inp.closest && inp.closest('.msg-form, .msg-overlay-conversation-bubble')) return false;
        const accept = (inp.getAttribute('accept') || '').toLowerCase();
        if (accept && accept.includes('image') && !accept.includes('pdf') && !accept.includes('doc')) return false;
        const meta = ((inp.id || '') + ' ' + (inp.name || '') + ' ' + getVisibleDeepText(inp.parentElement || inp)).toLowerCase();
        if (meta.includes('cover letter') && !(inp.id || '').toLowerCase().includes('resume')) return false;
        return true;
      });
      return fileInputs.find((i) => (i.id || '').toLowerCase().includes('resume')) || fileInputs[0] || null;
    }
  `;

  const clickUploadResumeExpr = `(() => {
    ${helperPrelude}
    const btn = findUploadResumeButton();
    if (btn) {
      try { btn.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch {}
      const r = btn.getBoundingClientRect();
      const cx = Math.round(r.left + r.width / 2);
      const cy = Math.round(r.top + r.height / 2);
      btn.click();
      return { clicked: 'upload_button', x: cx, y: cy };
    }
    const inp = findResumeInput();
    if (inp) {
      inp.click();
      return { clicked: 'file_input', id: inp.id || '' };
    }
    return { clicked: null };
  })()`;

  const findDirectInputExpr = `(() => { ${helperPrelude} return findResumeInput(); })()`;

  const selectUploadedRadioExpr = `(() => {
    ${helperPrelude}
    const targetName = ${JSON.stringify(String(expectedFilename || ''))};
    const targetStem = targetName.replace(/\\.pdf$/i, '');
    const modalTxt = getVisibleDeepText(scope);
    const radios = queryAllDeep('input[type="radio"]', scope);
    let selectedMatch = false;
    for (const r of radios) {
      const card = r.closest('div, label, li') || r.parentElement;
      const cardTxt = getVisibleDeepText(card || r);
      if ((targetName && cardTxt.includes(targetName)) || (targetStem && cardTxt.includes(targetStem))) {
        if (!r.checked) {
          r.click();
          const lbl = card?.querySelector?.('label');
          if (lbl && !r.checked) lbl.click();
        }
        selectedMatch = true;
        break;
      }
    }
    const inp = findResumeInput();
    const inputHasFile = Boolean(inp && inp.files && inp.files.length > 0);
    const textHasFile = Boolean((targetName && modalTxt.includes(targetName)) || (targetStem && modalTxt.includes(targetStem)));
    return { confirmed: selectedMatch || inputHasFile || textHasFile, selectedMatch, inputHasFile, textHasFile };
  })()`;

  try {
    await chrome.debugger.attach(target, '1.3');
    attached = true;

    await chrome.debugger.sendCommand(target, 'DOM.enable');
    await chrome.debugger.sendCommand(target, 'Page.enable');
    await chrome.debugger.sendCommand(target, 'Page.setInterceptFileChooserDialog', {
      enabled: true,
    });

    let chooserResolved = false;
    const chooserPromise = new Promise((resolve) => {
      const timer = setTimeout(() => {
        resolve(null);
      }, 1400);

      onEventListener = (source, method, params) => {
        if (source.tabId === tabId && method === 'Page.fileChooserOpened' && params?.backendNodeId) {
          chooserResolved = true;
          clearTimeout(timer);
          resolve(params.backendNodeId);
        }
      };
      chrome.debugger.onEvent.addListener(onEventListener);
    });

    // 1. Click LinkedIn's visible "Upload resume" button inside the modal!
    const clickEval = await chrome.debugger.sendCommand(target, 'Runtime.evaluate', {
      expression: clickUploadResumeExpr,
      returnByValue: true,
      userGesture: true,
    });
    const clickInfo = clickEval?.result?.value;

    let backendNodeId = await Promise.race([
      chooserPromise,
      new Promise((r) => setTimeout(() => r('TRY_HARDWARE_CLICK'), 280)),
    ]);

    // If synthetic .click() on "Upload resume" didn't trigger React's file chooser in #interop-outlet, fire a real hardware CDP mouse click at (x, y)!
    if (backendNodeId === 'TRY_HARDWARE_CLICK') {
      if (!chooserResolved && clickInfo?.x && clickInfo?.y) {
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
      backendNodeId = await Promise.race([
        chooserPromise,
        new Promise((r) => setTimeout(() => r(null), 550)),
      ]);
    }

    let injectedVia = '';

    // 2A. Select tailored CV into the intercepted "Upload resume" file chooser!
    if (backendNodeId && typeof backendNodeId === 'number') {
      await chrome.debugger.sendCommand(target, 'DOM.setFileInputFiles', {
        files: [localFilePath],
        backendNodeId,
      });
      injectedVia = 'upload_button_file_chooser';
    } else {
      // 2B. Direct RemoteObjectId injection onto the modal's <input type="file">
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
        injectedVia = 'direct_object_id';
      } else {
        // 2C. Closed-ShadowRoot Piercing Fallback via DOM.getDocument({ depth: -1, pierce: true })
        const fullDoc = await chrome.debugger.sendCommand(target, 'DOM.getDocument', {
          depth: -1,
          pierce: true,
        });
        const findFileInputBackendId = (node) => {
          if (!node) return null;
          if (node.localName === 'input' && Array.isArray(node.attributes)) {
            let isFile = false;
            let idVal = '';
            let acceptVal = '';
            for (let i = 0; i < node.attributes.length; i += 2) {
              const k = String(node.attributes[i] || '').toLowerCase();
              const v = String(node.attributes[i + 1] || '').toLowerCase();
              if (k === 'type' && v === 'file') isFile = true;
              if (k === 'id') idVal = v;
              if (k === 'accept') acceptVal = v;
            }
            if (
              isFile &&
              !idVal.includes('cover-letter') &&
              (!acceptVal || acceptVal.includes('pdf') || acceptVal.includes('doc'))
            ) {
              return { backendNodeId: node.backendNodeId, isResumeId: idVal.includes('resume') };
            }
          }
          const children = [
            ...(node.children || []),
            ...(node.shadowRoots || []),
            ...(node.contentDocument ? [node.contentDocument] : []),
          ];
          let fallbackMatch = null;
          for (const ch of children) {
            const found = findFileInputBackendId(ch);
            if (found?.isResumeId) return found;
            if (found && !fallbackMatch) fallbackMatch = found;
          }
          return fallbackMatch;
        };
        const pierced = findFileInputBackendId(fullDoc?.root);
        if (pierced?.backendNodeId) {
          await chrome.debugger.sendCommand(target, 'DOM.setFileInputFiles', {
            files: [localFilePath],
            backendNodeId: pierced.backendNodeId,
          });
          injectedVia = 'pierced_shadow_dom';
        }
      }
    }

    if (!injectedVia) {
      return { uploaded: false, reason: 'no_resume_upload_target' };
    }

    // 3. Wait for LinkedIn to attach the PDF into its Resume list & ensure the new Tailored CV radio card is selected!
    for (let attempt = 0; attempt < 4; attempt++) {
      await new Promise((r) => setTimeout(r, 280));
      const checkEval = await chrome.debugger.sendCommand(target, 'Runtime.evaluate', {
        expression: selectUploadedRadioExpr,
        returnByValue: true,
      });
      if (checkEval?.result?.value?.confirmed) {
        break;
      }
    }

    return { uploaded: true, via: injectedVia };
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

function mainWorldScrapeLinkedInJob(opts) {
  const { clickMore = false } = opts || {};
  if (!String(window.location.pathname || '').startsWith('/jobs')) {
    return null;
  }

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

  function isInsideAboutTheCompany(el) {
    if (!el || !el.closest) return false;
    if (
      el.closest(
        '.jobs-company, [data-view-name*="company"], [data-view-name*="upsell"], [data-view-name*="premium"], [class*="upsell"], [class*="premium"]',
      )
    ) {
      return true;
    }
    const sec = el.closest('section, article');
    if (!sec) return false;
    const h = sec.querySelector('h2, h3, h4');
    const ht = (h?.textContent || '').replace(/\s+/g, ' ').trim();
    return /^about the company$/i.test(ht);
  }

  function containsCompanyOrUpsellSection(node) {
    if (!node || !node.querySelectorAll) return false;
    if (
      node.querySelector(
        '.jobs-company, [data-view-name*="company"], [data-view-name*="upsell"], [data-view-name*="premium"]',
      )
    ) {
      return true;
    }
    for (const sh of node.querySelectorAll('h2, h3, h4')) {
      const st = (sh.textContent || '').replace(/\s+/g, ' ').trim();
      if (
        /^(?:about the company|life at\b|meet the hiring team|people you can reach out to|similar jobs|more jobs)/i.test(
          st,
        )
      ) {
        return true;
      }
    }
    return false;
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

  // Locate ONLY the specific "About the job" container without ever widening into "About the company" or Company Life cards!
  let aboutJobContainer = null;
  for (const h of queryAllInRoots('h2, h3, h4, span, div', searchScope)) {
    if (isInsideLeftSearchList(h)) continue;
    if (h.children && h.children.length > 2) continue;
    const ht = (h.textContent || '').replace(/\s+/g, ' ').trim();
    if (/^about the job$/i.test(ht)) {
      let cur = h.parentElement;
      let best = null;
      for (let depth = 0; depth < 3 && cur && cur !== document.body; depth++) {
        if (containsCompanyOrUpsellSection(cur)) break;
        best = cur;
        if (
          cur.matches?.('section, article, .jobs-description, .jobs-description__container') ||
          cur.querySelector?.(
            '#job-details, [data-testid="expandable-text-box"], [data-testid="expandable-text-button"], button.jobs-description__footer-button',
          )
        ) {
          break;
        }
        if (cur === searchScope) break;
        cur = cur.parentElement;
      }
      aboutJobContainer = best;
      break;
    }
  }
  if (!aboutJobContainer) {
    const directDesc = queryAllInRoots(
      '.jobs-description__container, .jobs-description, [data-testid="expandable-text-box"], #job-details',
      searchScope,
    ).find(
      (el) =>
        !isInsideLeftSearchList(el) &&
        !isInsideAboutTheCompany(el) &&
        !containsCompanyOrUpsellSection(el),
    );
    if (directDesc) {
      aboutJobContainer =
        directDesc.id === 'job-details' &&
        directDesc.parentElement &&
        !containsCompanyOrUpsellSection(directDesc.parentElement)
          ? directDesc.parentElement
          : directDesc;
    }
  }

  function isExpandMoreControl(el) {
    if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true' || el.getAttribute('aria-expanded') === 'true') {
      return false;
    }
    // HARD SAFETY BAN: NEVER click any <a> tag, [href], or element nested inside a link!
    if (el.tagName === 'A' || el.hasAttribute('href') || (el.closest && el.closest('a, [href]'))) {
      return false;
    }
    if (isInsideLeftSearchList(el) || isInsideAboutTheCompany(el)) return false;
    if (
      el.closest &&
      el.closest(
        'aside, header, nav, [role="navigation"], .jobs-company, [class*="upsell"], [class*="premium"], [class*="company"], [class*="life"], [data-view-name*="company"], [data-view-name*="upsell"], [data-view-name*="premium"]',
      )
    ) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return false;
    const st = window.getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden') return false;

    const cleanTxt = (el.innerText || el.textContent || '')
      .replace(/[\u00a0\s]+/g, ' ')
      .trim()
      .toLowerCase();
    const aria = (el.getAttribute('aria-label') || '')
      .replace(/[\u00a0\s]+/g, ' ')
      .trim()
      .toLowerCase();

    if (/\bless\b/.test(cleanTxt) || /\bless\b/.test(aria)) return false;
    // Matches in-page "... more", "… more", "...more", "…more", "more", "See more", "Show more", "Read more" buttons ONLY
    if (/^(?:(?:\.{2,3}|…)\s*)?(?:see\s+more|show\s+more|read\s+more|more)$/i.test(cleanTxt)) {
      return true;
    }
    if (/see\s+more\s+description|expand.*description|click\s+to\s+see\s+more/i.test(aria)) {
      return true;
    }
    return false;
  }

  function findAboutJobMoreButton() {
    if (!aboutJobContainer) return null;
    const selector =
      'button[data-testid="expandable-text-button"], [data-testid="expandable-text-button"]:not(a), button.jobs-description__footer-button, button[aria-label*="more description" i], button, span[role="button"]';
    return queryAllInRoots(selector, aboutJobContainer).find(isExpandMoreControl) || null;
  }

  function clickControlInPlace(el) {
    const prevWinX = window.scrollX;
    const prevWinY = window.scrollY;
    const prevPaneTop = detailRoot ? detailRoot.scrollTop : 0;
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
      // Fallback
    }
    el.click();
    try {
      if (detailRoot) detailRoot.scrollTop = prevPaneTop;
      window.scrollTo(prevWinX, prevWinY);
    } catch {
      // Ignore
    }
  }

  let clickedMore = false;
  const initialMoreBtn = findAboutJobMoreButton();
  if (initialMoreBtn && clickMore) {
    clickControlInPlace(initialMoreBtn);
    clickedMore = true;
  }

  function isInvalidScrapedJobTitle(raw) {
    const t = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!t || t.length < 3 || t.length > 120) return true;
    // Reject dates or timestamps mistaken for role titles (e.g. "May 2024", "2023 - Present")
    if (
      /^(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{4}\b/i.test(
        t,
      ) ||
      /^(?:19|20)\d{2}\s*(?:[-–—]|\bto\b)/i.test(t)
    ) {
      return true;
    }
    if (
      /\b(?:gbp|usd|eur|cad|aud)\b/i.test(t) ||
      /[£$€]\s*\d/.test(t) ||
      /\b\d+\s*k?\s*\/?\s*(?:yr|hr|mo|wk|annum)\b/i.test(t) ||
      /\b(?:\/yr|\/hr|\/mo|\/wk|per\s+(?:year|annum|hour|month|day))\b/i.test(t) ||
      /^[\d,.\s\-–—+kK£$€/%a-z]{0,4}\d[\d,.\s\-–—+kK£$€/%]*(?:yr|hr|pa|ote)?$/i.test(t)
    ) {
      return true;
    }
    if (
      /^(apply to |about the (?:job|company)|life at\b|meet the hiring team|how your profile|how you (?:match|fit|compare)|help us improve|give feedback|share feedback|report this job|is this job|are these results|did you find|rate this|tell us|use ai\b|assess (?:your|how)|ai[- ]powered|ask ai\b|am i a good fit|show match|explore how|job search faster|try premium|unlock premium|people you can|similar jobs|more jobs|jobs you might|other jobs|related jobs|people also viewed|top job picks|jobs\b|recommended for you|search results|benefits found|set alert|job alert|create alert|sign in|join now|skip to|notifications\b|messaging\b|resume\b|contact info|easy apply$|save$|saved$|share$|follow$|following$|full[- ]time$|part[- ]time$|contract$|temporary$|permanent$|internship$|hybrid$|remote$|on[- ]site$|actively reviewing|promoted by|responses managed|\d+\+?\s+applicants|\d+\s+(?:minute|hour|day|week|month)s?\s+ago)/i.test(
        t,
      )
    ) {
      return true;
    }
    if (
      /\b(?:help us improve|improve linkedin|use ai to|assess how you fit|with ai|ai-powered job|job search faster|try premium|reactivate premium|hiring team|profile and resume|match details|are these results helpful|report this job|job alert)\b/i.test(
        t,
      )
    ) {
      return true;
    }
    if (/[?!]$/.test(t)) return true;
    if (/^(?:ai|cv|resume|tailored|rolecraft|linkedin)$/i.test(t)) {
      return true;
    }
    return false;
  }

  const isDirectJobViewPage = /^\/jobs\/view\//i.test(window.location.pathname || '');
  const cleanDocTitle = (document.title || '').replace(/^\(\d+\)\s*/, '').trim();
  const titleParts = cleanDocTitle
    .split(/\s+[|–—]\s+|\s+-\s+/)
    .map((s) => s.trim())
    .filter(
      (s) =>
        s &&
        !/^linkedin$/i.test(s) &&
        !/^jobs$/i.test(s) &&
        !/top job picks/i.test(s) &&
        !isInvalidScrapedJobTitle(s),
    );

  let jobTitle = '';

  // 1. On direct /jobs/view/<id>/ pages, LinkedIn's <title> ("Account Manager | Stonor Search | LinkedIn") is 100% canonical!
  if (isDirectJobViewPage && titleParts[0] && !isInvalidScrapedJobTitle(titleParts[0])) {
    jobTitle = titleParts[0];
  }

  // 2. Exact active jobId link
  if (!jobTitle && jobId) {
    const idLinks = queryAllInRoots(
      `a[href*="/jobs/view/"][href*="${jobId}"], [data-job-id="${jobId}"] a, [data-occludable-job-id="${jobId}"] a`,
      document,
    );
    for (const lnk of idLinks) {
      if (
        lnk.closest?.(
          'aside, footer, [class*="feedback"], [class*="survey"], [class*="upsell"], [class*="premium"]',
        )
      ) {
        continue;
      }
      const strong = lnk.querySelector('strong') || lnk;
      const txt = (strong.innerText || strong.textContent || '')
        .split('\n')[0]
        .replace(/\s+/g, ' ')
        .trim();
      if (!isInvalidScrapedJobTitle(txt)) {
        jobTitle = txt;
        break;
      }
    }
  }

  // 3. Explicit LinkedIn job-header selectors & h1 FIRST (before generic a[href*="/jobs/view/"] or h2)
  if (!jobTitle) {
    const titleSelectors = [
      '.job-details-jobs-unified-top-card__job-title',
      '.jobs-unified-top-card__job-title',
      '.top-card-layout__title',
      'h1',
      '.job-details-jobs-unified-top-card__container--two-pane a[href*="/jobs/view/"]',
      'a[href*="/jobs/view/"]',
      'h2',
    ];
    for (const sel of titleSelectors) {
      const candidates = queryAllInRoots(sel, searchScope);
      for (const el of candidates) {
        if (isInsideLeftSearchList(el) || isInsideAboutTheCompany(el)) continue;
        if (
          el.closest?.(
            'aside, footer, [role="banner"], [role="alert"], [class*="premium"], [class*="coach"], [class*="upsell"], [class*="feedback"], [class*="survey"], [class*="similar"], [class*="footer"]',
          )
        ) {
          continue;
        }
        const txt = (el.innerText || el.textContent || '')
          .split('\n')[0]
          .replace(/\s+/g, ' ')
          .trim();
        if (!isInvalidScrapedJobTitle(txt)) {
          jobTitle = txt;
          break;
        }
      }
      if (jobTitle) break;
    }
  }

  let companyName = modalCompany || '';
  if (!companyName && isDirectJobViewPage && titleParts[1]) {
    companyName = titleParts[1];
  }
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
        if (el.getAttribute('href')?.includes('/life')) continue;
        const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (txt && txt.length >= 2 && txt.length <= 80 && !/^(follow|view page|learn more|company logo|see more|show more|\.{2,3}\s*more)$/i.test(txt)) {
          companyName = txt;
          break;
        }
      }
      if (companyName) break;
    }
  }

  // Extract full Job Description strictly from "About the job" (never "About the company")
  let jobDescription = '';
  const descScope = aboutJobContainer || searchScope;
  const descSelectors = [
    '#job-details',
    '.jobs-description__content',
    '.jobs-description-content__text',
    '.jobs-box__html-content',
    '.description__text',
    '[data-testid="expandable-text-box"]',
  ];
  for (const sel of descSelectors) {
    const candidates = queryAllInRoots(sel, descScope);
    for (const el of candidates) {
      if (isInsideLeftSearchList(el) || isInsideAboutTheCompany(el)) continue;
      const txt = (el.innerText || el.textContent || '').trim();
      if (txt.length > jobDescription.length) {
        jobDescription = txt;
      }
    }
    if (jobDescription.length >= 120) break;
  }

  if (jobDescription.length < 100 && aboutJobContainer) {
    const txt = (aboutJobContainer.innerText || aboutJobContainer.textContent || '')
      .replace(/^about the job\s*/i, '')
      .trim();
    if (txt.length > jobDescription.length) {
      jobDescription = txt;
    }
  }

  // Strip trailing "... more" / "… more" / "... less" / "Show less" toggle button label from JD text
  jobDescription = jobDescription
    .replace(/(?:\s*(?:\.{2,3}|…)\s*(?:more|less)|\s*\b(?:show|see)\s+(?:more|less))$/i, '')
    .trim();

  const easyApplyCandidates = queryAllInRoots(
    'button.jobs-apply-button, .jobs-apply-button--top-card button, [data-live-test-job-apply-button], button[aria-label*="Easy Apply" i], button, [role="button"]:not(a)',
    searchScope,
  );
  const hasEasyApplyBtn = easyApplyCandidates.some((btn) => {
    if (btn.disabled || isInsideLeftSearchList(btn)) return false;
    if (btn.tagName === 'A' || btn.hasAttribute('href') || (btn.closest && btn.closest('a, [href]'))) return false;
    if (btn.closest && btn.closest('#search-reusables__filters-bar, .search-reusables__filter-pill-button')) {
      return false;
    }
    const txt = ((btn.textContent || '') + ' ' + (btn.getAttribute('aria-label') || ''))
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
    return /\beasy\s+apply\b/.test(txt) && !/\bfilter\b/.test(txt);
  });

  const stillHasMore = Boolean(findAboutJobMoreButton());
  const finalTitle = jobTitle || (!hasLeftRail ? titleParts[0] : '') || 'LinkedIn Role';
  const finalCompany = companyName || (!hasLeftRail ? titleParts[1] : '') || 'Hiring Company';

  return {
    job_id: jobId,
    job_title: finalTitle,
    company_name: finalCompany,
    job_description: jobDescription,
    has_modal: Boolean(modalCompany),
    has_easy_apply_button: hasEasyApplyBtn,
    clicked_more: clickedMore,
    has_unexpanded_more: stillHasMore,
    jd_expanded: !stillHasMore && jobDescription.length >= 100,
  };
}

const STATE_PRIORITY = {
  submitted_application: 120,
  application_sent_confirmed: 115,
  advanced_post_resume: 110,
  ready_for_file_upload: 100,
  needs_user_input: 98,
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
              autoSubmitApplication: Boolean(p.autoSubmitApplication),
              resumeAlreadyAttached: Boolean(p.resumeAlreadyAttached),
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

        if (
          (best.state === 'advanced_step_1' ||
            best.state === 'advanced_post_resume' ||
            best.state === 'submitted_application') &&
          p.useNativeCdpStepClick &&
          best.x &&
          best.y
        ) {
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

        // 4. Native Chromium CDP upload (Clicks "Upload resume" -> Intercepts chooser -> DOM.setFileInputFiles -> Selects radio card)
        if (dlInfo?.localPath) {
          const expectedName = dlInfo.displayName || p.pdfFilename;
          const cdpRes = await uploadLocalPdfViaNativeCdp(
            tabId,
            dlInfo.localPath,
            expectedName,
            Boolean(p.isSettingsPage),
          );
          if (cdpRes.uploaded) {
            sendResponse({
              ok: true,
              result: {
                state: 'attached',
                method: 'native_cdp',
                via: cdpRes.via,
                filename: expectedName,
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
    (async () => {
      try {
        const ensureExpanded = Boolean(msg?.ensureExpanded);
        const pickBestJob = (results) =>
          (results || [])
            .map((e) => e?.result)
            .find((r) => r && (r.has_modal || (r.company_name && r.company_name !== 'Hiring Company'))) ||
          results?.[0]?.result ||
          null;

        const runScrape = async (opts) => {
          const res = await chrome.scripting.executeScript({
            target: { tabId, allFrames: true },
            world: 'MAIN',
            func: mainWorldScrapeLinkedInJob,
            args: [opts || {}],
          });
          return pickBestJob(res);
        };

        let picked = await runScrape({ clickMore: ensureExpanded });

        if (ensureExpanded && picked?.clicked_more) {
          await new Promise((r) => setTimeout(r, 260));
          const after = await runScrape({ clickMore: false });
          if (after) picked = after;

          if ((picked?.job_description || '').length < 220) {
            await new Promise((r) => setTimeout(r, 180));
            const settled = await runScrape({ clickMore: false });
            if (settled) picked = settled;
          }
        }

        sendResponse({ ok: true, job: picked });
      } catch (err) {
        sendResponse({ ok: false, error: String(err) });
      }
    })();
    return true;
  }

  return false;
});
