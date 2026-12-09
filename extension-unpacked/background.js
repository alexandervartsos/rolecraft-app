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
    checkCoverLetterFilenames,
    hasCoverLetterPdf,
    coverLetterAlreadyAttached,
    fields,
    questionAnswers,
    customQa,
    profileContext,
    attemptedQuestionKeys,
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

  const normQuestionKey = (s) =>
    String(s || '')
      .replace(/\brequired\b|\*/gi, ' ')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();

  function getControlLabelText(ctrl) {
    if (!ctrl) return '';
    const rootNode = ctrl.getRootNode && ctrl.getRootNode();
    let lblText = '';
    if (ctrl.id && rootNode && typeof rootNode.querySelector === 'function') {
      try {
        lblText = rootNode.querySelector(`label[for="${CSS.escape(ctrl.id)}"]`)?.textContent || '';
      } catch {
        // Ignore
      }
    }
    const ariaLabelledBy = ctrl.getAttribute?.('aria-labelledby') || '';
    if (!lblText && ariaLabelledBy && rootNode && typeof rootNode.querySelector === 'function') {
      for (const partId of ariaLabelledBy.split(/\s+/).filter(Boolean)) {
        try {
          const refEl = rootNode.querySelector(`#${CSS.escape(partId)}`);
          if (refEl?.textContent) lblText += ' ' + refEl.textContent;
        } catch {
          // Ignore
        }
      }
    }
    const wrapperLabel =
      ctrl.closest?.('label')?.textContent ||
      ctrl
        .closest?.('.fb-dash-form-element, .artdeco-text-input, .jobs-easy-apply-form-element, div')
        ?.querySelector?.('label, .fb-dash-form-element__label')?.textContent ||
      '';
    return (
      lblText ||
      wrapperLabel ||
      ctrl.getAttribute?.('aria-label') ||
      ctrl.getAttribute?.('placeholder') ||
      ''
    )
      .replace(/\s+/g, ' ')
      .trim();
  }

  function findMatchingQaAnswer(rawLabel) {
    const labelKey = normQuestionKey(rawLabel);
    if (!labelKey || labelKey.length < 3) return null;
    const allQa = [
      ...(Array.isArray(questionAnswers) ? questionAnswers : []),
      ...(Array.isArray(customQa) ? customQa : []),
    ];
    for (const qa of allQa) {
      if (!qa || qa.answer === undefined || qa.answer === null || String(qa.answer).trim() === '') {
        continue;
      }
      const qKey = normQuestionKey(qa.question);
      if (!qKey) continue;
      if (
        qKey === labelKey ||
        (qKey.length >= 6 && (labelKey.includes(qKey) || qKey.includes(labelKey)))
      ) {
        return String(qa.answer).trim();
      }
      const qTokens = qKey.split(' ').filter((t) => t.length >= 4);
      if (qTokens.length >= 3) {
        const hits = qTokens.filter((t) => labelKey.includes(t)).length;
        if (hits / qTokens.length >= 0.75) {
          return String(qa.answer).trim();
        }
      }
    }
    return null;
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
      if (desc && desc.set) desc.set.call(el, String(val));
      else el.value = String(val);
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
      const rawLabel = getControlLabelText(ctrl);
      const labelText = (
        rawLabel +
        ' ' +
        (ctrl.getAttribute('aria-label') || '') +
        ' ' +
        (ctrl.getAttribute('placeholder') || '')
      )
        .replace(/\s+/g, ' ')
        .toLowerCase();

      const isNumberInput =
        ctrl.type === 'number' ||
        ctrl.getAttribute('inputmode') === 'numeric' ||
        ctrl.getAttribute('inputmode') === 'decimal';

      const qaAns = findMatchingQaAnswer(rawLabel || labelText);
      if (qaAns && (!ctrl.value || !ctrl.value.trim())) {
        const valToSet = isNumberInput
          ? (qaAns.replace(/,/g, '').match(/\d+(?:\.\d+)?/) || ['0'])[0]
          : qaAns;
        if (setNative(ctrl, valToSet)) filledCount++;
        continue;
      }

      if (ctrl.tagName === 'TEXTAREA' && (labelText.includes('cover letter') || labelText.includes('additional information'))) {
        if (coverLetter && (!ctrl.value || !ctrl.value.trim()) && setNative(ctrl, coverLetter)) {
          filledCount++;
        }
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
        (labelText.includes('current title') || labelText.includes('job title') || labelText.includes('most recent title')) &&
        setNative(ctrl, profileContext?.recentRoleTitle || fields.headline)
      )
        filledCount++;
      else if (
        (labelText.includes('current company') || labelText.includes('current employer')) &&
        setNative(ctrl, profileContext?.recentCompany)
      )
        filledCount++;
      else if (
        labelText.includes('salary') ||
        labelText.includes('compensation') ||
        labelText.includes('remuneration') ||
        labelText.includes('pay') ||
        labelText.includes('ote')
      ) {
        const rawSal = String(fields.salary_expectations || '').trim();
        let salDigits = '';
        const kMatch = rawSal.replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*k\b/i);
        if (kMatch) {
          salDigits = String(Math.round(parseFloat(kMatch[1]) * 1000));
        } else {
          salDigits = (rawSal.replace(/,/g, '').match(/\d+/) || [''])[0];
        }
        const salVal = isNumberInput ? salDigits || '45000' : rawSal || 'Competitive';
        if (salVal && setNative(ctrl, salVal)) filledCount++;
      } else if (labelText.includes('notice') || labelText.includes('start date')) {
        const rawNotice = String(fields.notice_period || '4 weeks').trim();
        const noticeVal = isNumberInput
          ? (rawNotice.match(/\d+/) || ['4'])[0]
          : rawNotice;
        if (setNative(ctrl, noticeVal)) filledCount++;
      } else if (
        labelText.includes('years') ||
        labelText.includes('how many years') ||
        labelText.includes('experience with') ||
        labelText.includes('experience in')
      ) {
        const digits = String(fields.years_of_experience || '5').match(/\d+/);
        if (setNative(ctrl, digits ? digits[0] : '5')) filledCount++;
      }
    }

    // Answer <select> dropdowns (saved/AI QA match first, then profile-grounded heuristics)
    const selects = queryAllDeep('select', modalRoot);
    for (const sel of selects) {
      if (sel.disabled) continue;
      const curVal = String(sel.value || '').trim();
      const curOptText = (sel.options?.[sel.selectedIndex]?.textContent || '').trim().toLowerCase();
      if (curVal && !/^select\b|^choose\b|^--/i.test(curOptText)) continue;

      const rawLabel = getControlLabelText(sel);
      const qText = `${rawLabel} ${sel.getAttribute('aria-label') || ''}`.replace(/\s+/g, ' ').toLowerCase();
      const optsList = Array.from(sel.options || []).filter(
        (o) => o.value && !/^select\b|^choose\b|^--/i.test((o.textContent || '').trim()),
      );
      if (optsList.length === 0) continue;

      let chosen = null;
      const qaAns = findMatchingQaAnswer(rawLabel || qText);
      if (qaAns) {
        const ansKey = normQuestionKey(qaAns);
        chosen =
          optsList.find((o) => normQuestionKey(o.textContent) === ansKey || normQuestionKey(o.value) === ansKey) ||
          optsList.find((o) => {
            const ok = normQuestionKey(o.textContent);
            return ok && ansKey && (ok.includes(ansKey) || ansKey.includes(ok));
          }) ||
          null;
      }

      if (!chosen) {
        if (qText.includes('email')) {
          chosen = optsList.find((o) => fields.email && (o.textContent || '').includes(fields.email)) || optsList[0];
        } else if (qText.includes('country code') && String(fields.phone || '').startsWith('+44')) {
          chosen = optsList.find((o) => /united kingdom|\+44/i.test(o.textContent || '')) || optsList[0];
        } else if (
          /sponsorship|visa/i.test(qText) &&
          /right to work|authorized|citizen|uk|no sponsorship/i.test(String(fields.work_authorization || ''))
        ) {
          chosen = optsList.find((o) => /^no\b/i.test((o.textContent || '').trim()));
        } else if (/english|language|proficiency/i.test(qText)) {
          chosen =
            optsList.find((o) => /native|bilingual|fluent|full professional|professional|advanced|c2|c1/i.test(o.textContent || '')) ||
            optsList.find((o) => /^yes\b/i.test((o.textContent || '').trim()));
        } else if (/degree|education|qualification|bachelor|university/i.test(qText)) {
          chosen =
            optsList.find((o) => /bachelor|degree|master|undergraduate|^yes\b/i.test(o.textContent || '')) || null;
        } else if (/authorized|legally|right to work|eligible|commute|comfortable|proficient|hybrid|on-site|onsite|driver|background check/i.test(qText)) {
          chosen = optsList.find((o) => /^yes\b/i.test((o.textContent || '').trim()));
        }
      }

      if (chosen && setNative(sel, chosen.value)) {
        filledCount++;
      }
    }

    // Answer unanswered screening radio fieldsets (saved/AI QA match first, then profile-grounded heuristics)
    const fieldsets = queryAllDeep('fieldset', modalRoot);
    for (const fs of fieldsets) {
      const radios = queryAllDeep('input[type="radio"]', fs);
      if (radios.length === 0 || radios.some((r) => r.checked)) continue;
      // Never touch resume selection cards here!
      const fsText = getVisibleDeepText(fs);
      const fsLower = fsText.toLowerCase();
      if (fsLower.includes('.pdf') || fsLower.includes('.docx')) continue;

      const legendText = (fs.querySelector('legend')?.textContent || fsText).replace(/\s+/g, ' ').trim();
      const getRadioLabel = (r) => {
        let lbl = '';
        if (r.id) {
          try {
            lbl = fs.querySelector(`label[for="${CSS.escape(r.id)}"]`)?.textContent || '';
          } catch {
            // Ignore
          }
        }
        return ((lbl || r.closest?.('label')?.textContent || r.parentElement?.textContent || '') + ' ' + (r.value || ''))
          .replace(/\s+/g, ' ')
          .trim();
      };

      let targetRadio = null;
      const qaAns = findMatchingQaAnswer(legendText);
      if (qaAns) {
        const ansKey = normQuestionKey(qaAns);
        targetRadio =
          radios.find((r) => {
            const rk = normQuestionKey(getRadioLabel(r));
            const vk = normQuestionKey(r.value);
            return rk === ansKey || vk === ansKey;
          }) ||
          radios.find((r) => {
            const rk = normQuestionKey(getRadioLabel(r));
            return rk && ansKey && (rk.includes(ansKey) || ansKey.includes(rk));
          }) ||
          null;
      }

      if (!targetRadio) {
        let wantYes = null;
        if (/sponsorship|require.*visa/i.test(fsLower)) {
          if (/right to work|authorized|uk|citizen|no sponsorship/i.test(String(fields.work_authorization || ''))) {
            wantYes = false;
          }
        } else if (
          /authorized|legally|right to work|eligible|commute|relocate|comfortable|driver|english|background check|hybrid|on-site|onsite/i.test(
            fsLower,
          )
        ) {
          wantYes = true;
        }
        if (wantYes !== null) {
          targetRadio = radios.find((r) => {
            const rl = getRadioLabel(r).toLowerCase();
            return wantYes ? /\byes\b/.test(rl) : /\bno\b/.test(rl);
          });
        }
      }

      if (targetRadio) {
        targetRadio.click();
        if (!targetRadio.checked && targetRadio.id) {
          try {
            fs.querySelector(`label[for="${CSS.escape(targetRadio.id)}"]`)?.click();
          } catch {
            // Ignore
          }
        }
        filledCount++;
      }
    }

    // Check required consent / terms / privacy / accuracy confirmation checkboxes (never touch optional "Follow <Company>" checkboxes)
    const checkboxes = queryAllDeep('input[type="checkbox"]', modalRoot);
    for (const chk of checkboxes) {
      if (chk.disabled || chk.checked) continue;
      const isReq = chk.required || chk.getAttribute('aria-required') === 'true';
      const lbl = getControlLabelText(chk).toLowerCase();
      if (/follow\b.*stay up to date/i.test(lbl)) continue;
      if (isReq && /confirm|agree|acknowledge|consent|privacy|terms|accurate|truthful|certify|understand/i.test(lbl)) {
        chk.click();
        filledCount++;
      }
    }

    return filledCount;
  }

  function extractUnansweredScreeningQuestions(modalRoot) {
    const attemptedSet = new Set(
      (Array.isArray(attemptedQuestionKeys) ? attemptedQuestionKeys : []).map((k) => normQuestionKey(k)),
    );
    const out = [];
    const seenKeys = new Set();

    // 1. Unselected <select> dropdowns
    for (const sel of queryAllDeep('select', modalRoot)) {
      if (sel.disabled || !isVisible(sel)) continue;
      const curVal = String(sel.value || '').trim();
      const curOptText = (sel.options?.[sel.selectedIndex]?.textContent || '').trim().toLowerCase();
      if (curVal && !/^select\b|^choose\b|^--/i.test(curOptText)) continue;
      const question = getControlLabelText(sel);
      const key = normQuestionKey(question);
      if (!key || key.length < 3 || seenKeys.has(key) || attemptedSet.has(key)) continue;
      const options = Array.from(sel.options || [])
        .filter((o) => o.value && !/^select\b|^choose\b|^--/i.test((o.textContent || '').trim()))
        .map((o) => (o.textContent || o.value || '').replace(/\s+/g, ' ').trim())
        .filter(Boolean);
      if (options.length === 0) continue;
      seenKeys.add(key);
      out.push({ key, kind: 'select', question, options });
    }

    // 2. Unchecked non-resume <fieldset> radio groups
    for (const fs of queryAllDeep('fieldset', modalRoot)) {
      if (!isVisible(fs)) continue;
      const radios = queryAllDeep('input[type="radio"]', fs).filter((r) => !r.disabled);
      if (radios.length === 0 || radios.some((r) => r.checked)) continue;
      const fsText = getVisibleDeepText(fs);
      if (/\.pdf\b|\.docx\b/i.test(fsText)) continue;
      const legend = (fs.querySelector('legend')?.textContent || fsText).replace(/\s+/g, ' ').trim();
      const key = normQuestionKey(legend);
      if (!key || key.length < 3 || seenKeys.has(key) || attemptedSet.has(key)) continue;
      const options = radios
        .map((r) => {
          let lbl = '';
          if (r.id) {
            try {
              lbl = fs.querySelector(`label[for="${CSS.escape(r.id)}"]`)?.textContent || '';
            } catch {
              // Ignore
            }
          }
          return (lbl || r.closest?.('label')?.textContent || r.value || '').replace(/\s+/g, ' ').trim();
        })
        .filter(Boolean);
      if (options.length === 0) continue;
      seenKeys.add(key);
      out.push({ key, kind: 'radio', question: legend, options });
    }

    // 3. Empty required <input> and <textarea> screening fields
    const textControls = queryAllDeep(
      'input:not([type="hidden"]):not([type="file"]):not([type="checkbox"]):not([type="radio"]), textarea',
      modalRoot,
    );
    for (const ctrl of textControls) {
      if (ctrl.disabled || ctrl.readOnly || !isVisible(ctrl)) continue;
      if (ctrl.value && String(ctrl.value).trim().length > 0) continue;
      const question = getControlLabelText(ctrl);
      const isReq =
        ctrl.required ||
        ctrl.getAttribute('aria-required') === 'true' ||
        /\*|\brequired\b/i.test(question) ||
        Boolean(ctrl.closest?.('[data-test-form-element-required="true"], .fb-dash-form-element'));
      if (!isReq) continue;
      const key = normQuestionKey(question);
      if (!key || key.length < 3 || seenKeys.has(key) || attemptedSet.has(key)) continue;
      const isNum =
        ctrl.type === 'number' ||
        ctrl.getAttribute('inputmode') === 'numeric' ||
        ctrl.getAttribute('inputmode') === 'decimal';
      const kind = ctrl.tagName === 'TEXTAREA' ? 'textarea' : isNum ? 'number' : 'text';
      seenKeys.add(key);
      out.push({ key, kind, question, options: [] });
    }

    return out;
  }

  function isCoverLetterMeta(inp) {
    if (!inp) return false;
    const rootNode = inp.getRootNode && inp.getRootNode();
    let lbl = '';
    if (inp.id && rootNode && typeof rootNode.querySelector === 'function') {
      try {
        lbl = rootNode.querySelector(`label[for="${CSS.escape(inp.id)}"]`)?.textContent || '';
      } catch {
        // Ignore
      }
    }
    const ownMeta = (
      (inp.id || '') +
      ' ' +
      (inp.name || '') +
      ' ' +
      (inp.getAttribute('aria-label') || '') +
      ' ' +
      lbl
    ).toLowerCase();
    if (/resume|\bcv\b/.test(ownMeta) && !/cover[\s_-]*letter/.test(ownMeta)) {
      return false;
    }
    if (/cover[\s_-]*letter/.test(ownMeta)) {
      return true;
    }
    const parentText = getVisibleDeepText(inp.parentElement || inp).toLowerCase();
    return /cover[\s_-]*letter/.test(parentText) && !/\bupload\s+resume\b/.test(parentText);
  }

  function findVisibleUploadResumeButton(scopeRoot) {
    const els = queryAllDeep(
      'button, label, [role="button"], label[for*="upload-resume" i], [aria-label*="upload resume" i], [aria-label*="upload cv" i]',
      scopeRoot,
    );
    for (const el of els) {
      if (!isVisible(el)) continue;
      const forAttr = (el.getAttribute('for') || '').toLowerCase();
      const t = (getCleanButtonLabel(el) + ' ' + (el.getAttribute('aria-label') || '') + ' ' + forAttr)
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
      if (/cover[\s_-]*letter/.test(t)) continue;
      if (
        /\bupload\s+resume\b/.test(t) ||
        /\bupload\s+cv\b/.test(t) ||
        /\breplace\s+resume\b/.test(t) ||
        getCleanButtonLabel(el).trim().toLowerCase() === 'upload'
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
      if (isCoverLetterMeta(inp)) {
        return false;
      }
      return true;
    });
  }

  function findVisibleUploadCoverLetterButton(scopeRoot) {
    const els = queryAllDeep(
      'button, label, [role="button"], label[for*="cover-letter" i], label[for*="cover_letter" i], [aria-label*="cover letter" i]',
      scopeRoot,
    );
    for (const el of els) {
      if (!isVisible(el)) continue;
      const forAttr = (el.getAttribute('for') || '').toLowerCase();
      const t = (getCleanButtonLabel(el) + ' ' + (el.getAttribute('aria-label') || '') + ' ' + forAttr)
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
      if (
        /\b(?:upload|replace)\s+cover[\s_-]*letter\b/.test(t) ||
        /cover[\s_-]*letter/.test(forAttr)
      ) {
        return el;
      }
    }
    return null;
  }

  function findCoverLetterFileInputs(scopeRoot) {
    return queryAllDeep('input[type="file"]', scopeRoot).filter((inp) => {
      if (inp.disabled) return false;
      if (inp.closest && inp.closest('.msg-form, .msg-overlay-conversation-bubble')) return false;
      const accept = (inp.getAttribute('accept') || '').toLowerCase();
      if (accept && accept.includes('image') && !accept.includes('pdf') && !accept.includes('doc')) {
        return false;
      }
      return isCoverLetterMeta(inp);
    });
  }

  function isOnCoverLetterUploadStep(scopeRoot) {
    if (isSettingsPage) return false;
    if (findVisibleUploadCoverLetterButton(scopeRoot)) return true;
    return findCoverLetterFileInputs(scopeRoot).length > 0;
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

  // 1. If our Tailored CV is NOT attached yet and we are on the Resume upload step -> upload CV FIRST!
  if (!isResumeReadyToAdvance && isOnResumeUploadStep(modal, modalText)) {
    return { state: 'ready_for_file_upload', company, filledCount };
  }

  // 2. If the step ALSO (or exclusively) asks for a Cover Letter upload, attach <Company>_<UserName>_CoverLetter.pdf automatically!
  if (hasCoverLetterPdf && !isSettingsPage && isOnCoverLetterUploadStep(modal)) {
    const clInputs = findCoverLetterFileInputs(modal);
    const clInputHasFile = clInputs.some((inp) => inp.files && inp.files.length > 0);
    const clTextMatched =
      Array.isArray(checkCoverLetterFilenames) &&
      checkCoverLetterFilenames.some((cfn) => {
        if (!cfn) return false;
        const cStem = String(cfn).replace(/\.pdf$/i, '');
        return modalText.includes(cfn) || (cStem.length > 6 && modalText.includes(cStem));
      });
    const isCoverLetterAttached = Boolean(
      coverLetterAlreadyAttached || clInputHasFile || clTextMatched,
    );
    if (!isCoverLetterAttached) {
      return {
        state: 'ready_for_cover_letter_upload',
        company,
        filledCount,
        filename: matchedAttachedFilename,
      };
    }
  }

  // 3. Before clicking Next / Review / Submit, check if any unfamiliar employer screening questions remain unanswered so AI / Master-CV Solver can answer them truthfully!
  const unansweredQuestions = extractUnansweredScreeningQuestions(modal);
  if (unansweredQuestions.length > 0) {
    return {
      state: 'needs_ai_answers',
      unansweredQuestions,
      company,
      filledCount,
      filename: matchedAttachedFilename,
    };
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

  // 4. AFTER Tailored CV (& Cover Letter + screening questions) are confirmed ready, automatically advance Next -> Review -> Submit application!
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
 * Native Chromium CDP Document Uploader (supports both 'resume' and 'cover_letter'):
 * 1. Enables Page.setInterceptFileChooserDialog({ enabled: true }) FIRST (so no OS dialog pops up).
 * 2. Clicks LinkedIn's visible "Upload resume" or "Upload cover letter" button inside the open Easy Apply modal.
 * 3. Selects the tailored PDF into the intercepted file chooser via DOM.setFileInputFiles({ files: [localFilePath], backendNodeId }),
 *    with direct RemoteObjectId / pierced Shadow-DOM nodeId fallback if LinkedIn didn't open a file chooser.
 * 4. Verifies attachment (and selects the uploaded Tailored CV radio card when docKind === 'resume')!
 */
async function uploadLocalPdfViaNativeCdp(
  tabId,
  localFilePath,
  expectedFilename,
  isSettingsPage,
  docKind = 'resume',
) {
  const target = { tabId };
  let attached = false;
  let onEventListener = null;
  const isCoverLetterDoc = docKind === 'cover_letter';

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
    const wantCoverLetter = ${Boolean(isCoverLetterDoc)};
    let scope = document;
    if (!isSettings) {
      const modals = queryAllDeep('.jobs-easy-apply-modal, [data-test-modal-id="easy-apply-modal"], #interop-outlet [role="dialog"], #interop-outlet dialog[open], .artdeco-modal[role="dialog"], dialog[open], [role="dialog"], [aria-modal="true"]');
      const found = modals.find((m) => isVis(m) && !m.closest?.('.msg-overlay-conversation-bubble') && /apply|upload|resume|cover|cv|contact|next|review|submit/i.test((m.getAttribute('aria-label') || '') + ' ' + getVisibleDeepText(m)));
      if (found) scope = found;
    }
    function isCoverInput(inp) {
      const rNode = inp.getRootNode && inp.getRootNode();
      let lbl = '';
      if (inp.id && rNode && typeof rNode.querySelector === 'function') {
        try { lbl = rNode.querySelector('label[for="' + CSS.escape(inp.id) + '"]')?.textContent || ''; } catch {}
      }
      const own = ((inp.id || '') + ' ' + (inp.name || '') + ' ' + (inp.getAttribute('aria-label') || '') + ' ' + lbl).toLowerCase();
      if (/resume|\\bcv\\b/.test(own) && !/cover[\\s_-]*letter/.test(own)) return false;
      if (/cover[\\s_-]*letter/.test(own)) return true;
      const pTxt = getVisibleDeepText(inp.parentElement || inp).toLowerCase();
      return /cover[\\s_-]*letter/.test(pTxt) && !/\\bupload\\s+resume\\b/.test(pTxt);
    }
    function findTargetUploadButton() {
      if (wantCoverLetter) {
        const candidates = queryAllDeep('button, label, [role="button"], label[for*="cover-letter" i], label[for*="cover_letter" i], [aria-label*="cover letter" i]', scope);
        return candidates.find((el) => {
          if (!isVis(el)) return false;
          const forA = (el.getAttribute('for') || '').toLowerCase();
          const t = ((el.innerText || getVisibleDeepText(el)) + ' ' + (el.getAttribute('aria-label') || '') + ' ' + forA).replace(/\\s+/g, ' ').trim().toLowerCase();
          return /\\b(?:upload|replace)\\s+cover[\\s_-]*letter\\b/.test(t) || /cover[\\s_-]*letter/.test(forA);
        }) || null;
      }
      const candidates = queryAllDeep('button, label, [role="button"], label[for*="upload-resume" i], [aria-label*="upload resume" i], [aria-label*="upload cv" i]', scope);
      return candidates.find((el) => {
        if (!isVis(el)) return false;
        const forA = (el.getAttribute('for') || '').toLowerCase();
        const rawLbl = (el.innerText || getVisibleDeepText(el)).replace(/\\s+/g, ' ').trim().toLowerCase();
        const t = (rawLbl + ' ' + (el.getAttribute('aria-label') || '') + ' ' + forA).replace(/\\s+/g, ' ').trim().toLowerCase();
        if (/cover[\\s_-]*letter/.test(t)) return false;
        return /\\bupload\\s+resume\\b/.test(t) || /\\bupload\\s+cv\\b/.test(t) || /\\breplace\\s+resume\\b/.test(t) || (!isSettings && rawLbl === 'upload');
      }) || null;
    }
    function findTargetInput() {
      const fileInputs = queryAllDeep('input[type="file"]', scope).filter((inp) => {
        if (inp.disabled) return false;
        if (inp.closest && inp.closest('.msg-form, .msg-overlay-conversation-bubble')) return false;
        const accept = (inp.getAttribute('accept') || '').toLowerCase();
        if (accept && accept.includes('image') && !accept.includes('pdf') && !accept.includes('doc')) return false;
        return wantCoverLetter ? isCoverInput(inp) : !isCoverInput(inp);
      });
      if (wantCoverLetter) {
        return fileInputs.find((i) => /cover[\\s_-]*letter/i.test(i.id || '')) || fileInputs[0] || null;
      }
      return fileInputs.find((i) => (i.id || '').toLowerCase().includes('resume')) || fileInputs[0] || null;
    }
  `;

  const clickUploadBtnExpr = `(() => {
    ${helperPrelude}
    const btn = findTargetUploadButton();
    if (btn) {
      try { btn.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch {}
      const r = btn.getBoundingClientRect();
      const cx = Math.round(r.left + r.width / 2);
      const cy = Math.round(r.top + r.height / 2);
      btn.click();
      return { clicked: 'upload_button', x: cx, y: cy };
    }
    const inp = findTargetInput();
    if (inp) {
      inp.click();
      return { clicked: 'file_input', id: inp.id || '' };
    }
    return { clicked: null };
  })()`;

  const findDirectInputExpr = `(() => { ${helperPrelude} return findTargetInput(); })()`;

  const verifyUploadedDocExpr = `(() => {
    ${helperPrelude}
    const targetName = ${JSON.stringify(String(expectedFilename || ''))};
    const targetStem = targetName.replace(/\\.pdf$/i, '');
    const modalTxt = getVisibleDeepText(scope);
    let selectedMatch = false;
    if (!wantCoverLetter) {
      const radios = queryAllDeep('input[type="radio"]', scope);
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
    }
    const inp = findTargetInput();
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

    // 1. Click LinkedIn's visible "Upload resume" or "Upload cover letter" button inside the modal!
    const clickEval = await chrome.debugger.sendCommand(target, 'Runtime.evaluate', {
      expression: clickUploadBtnExpr,
      returnByValue: true,
      userGesture: true,
    });
    const clickInfo = clickEval?.result?.value;

    let backendNodeId = await Promise.race([
      chooserPromise,
      new Promise((r) => setTimeout(() => r('TRY_HARDWARE_CLICK'), 280)),
    ]);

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

    // 2A. Select tailored PDF into the intercepted file chooser!
    if (backendNodeId && typeof backendNodeId === 'number') {
      await chrome.debugger.sendCommand(target, 'DOM.setFileInputFiles', {
        files: [localFilePath],
        backendNodeId,
      });
      injectedVia = 'upload_button_file_chooser';
    } else {
      // 2B. Direct RemoteObjectId injection onto the modal's target <input type="file">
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
            let nameVal = '';
            let acceptVal = '';
            for (let i = 0; i < node.attributes.length; i += 2) {
              const k = String(node.attributes[i] || '').toLowerCase();
              const v = String(node.attributes[i + 1] || '').toLowerCase();
              if (k === 'type' && v === 'file') isFile = true;
              if (k === 'id') idVal = v;
              if (k === 'name') nameVal = v;
              if (k === 'accept') acceptVal = v;
            }
            const combinedMeta = `${idVal} ${nameVal}`;
            const hasCoverId = /cover[\s_-]*letter/.test(combinedMeta);
            const matchesKind = isCoverLetterDoc ? hasCoverId : !hasCoverId;
            if (
              isFile &&
              matchesKind &&
              (!acceptVal || acceptVal.includes('pdf') || acceptVal.includes('doc'))
            ) {
              return {
                backendNodeId: node.backendNodeId,
                isPreferredId: isCoverLetterDoc ? hasCoverId : idVal.includes('resume'),
              };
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
            if (found?.isPreferredId) return found;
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
      return { uploaded: false, reason: `no_${docKind}_upload_target` };
    }

    // 3. Wait for LinkedIn to attach the PDF & ensure Resume radio card is selected when docKind === 'resume'
    for (let attempt = 0; attempt < 4; attempt++) {
      await new Promise((r) => setTimeout(r, 260));
      const checkEval = await chrome.debugger.sendCommand(target, 'Runtime.evaluate', {
        expression: verifyUploadedDocExpr,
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
  const { pdfBase64, pdfFilename, isSettingsPage, docKind = 'resume' } = opts || {};
  if (!pdfBase64) return { uploaded: false };
  const wantCover = docKind === 'cover_letter';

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
    const own = ((inp.id || '') + ' ' + (inp.name || '') + ' ' + (inp.getAttribute('aria-label') || '')).toLowerCase();
    const pTxt = (inp.parentElement?.textContent || '').toLowerCase();
    const isCover =
      /cover[\s_-]*letter/.test(own) ||
      (!/resume|\bcv\b/.test(own) && /cover[\s_-]*letter/.test(pTxt));
    return wantCover ? isCover : !isCover;
  });

  const targetInput = wantCover
    ? filtered.find((i) => /cover[\s_-]*letter/i.test(i.id || '')) || filtered[0]
    : filtered.find((i) => (i.id || '').toLowerCase().includes('resume')) || filtered[0];
  if (!targetInput) return { uploaded: false };

  const bin = window.atob(pdfBase64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const file = new window.File([bytes], pdfFilename || 'RoleCraft_Tailored_Document.pdf', {
    type: 'application/pdf',
    lastModified: Date.now(),
  });
  const dt = new window.DataTransfer();
  dt.items.add(file);
  const desc = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'files');
  if (desc && desc.set) desc.set.call(targetInput, dt.files);
  else targetInput.files = dt.files;

  targetInput.dispatchEvent(new window.Event('input', { bubbles: true, composed: true }));
  targetInput.dispatchEvent(new window.Event('change', { bubbles: true, composed: true }));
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

  const stripVerifiedBadge = (s) =>
    String(s || '')
      .replace(/\s+with\s+verification$/i, '')
      .replace(/\s+/g, ' ')
      .trim();

  const isDirectJobViewPage = /^\/jobs\/view\//i.test(window.location.pathname || '');
  const cleanDocTitle = (document.title || '').replace(/^\(\d+\)\s*/, '').trim();
  const titleParts = cleanDocTitle
    .split(/\s+[|–—]\s+|\s+-\s+/)
    .map((s) => stripVerifiedBadge(s))
    .filter(
      (s) =>
        s &&
        !/^linkedin$/i.test(s) &&
        !/^jobs$/i.test(s) &&
        !/top job picks/i.test(s) &&
        !isInvalidScrapedJobTitle(s),
    );

  let jobTitle = '';

  // 1. On direct /jobs/view/<id>/ pages, LinkedIn's <title> ("Senior Account Executive | Neko London | LinkedIn") is 100% canonical!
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
      const txt = stripVerifiedBadge((strong.innerText || strong.textContent || '').split('\n')[0]);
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
        const txt = stripVerifiedBadge((el.innerText || el.textContent || '').split('\n')[0]);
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

  // Extract top-card location & attribute pills (e.g. "35K GBP/yr + Bonus", "✓ Hybrid", "✓ Full-time")
  let location = '';
  for (const el of queryAllInRoots(
    '.job-details-jobs-unified-top-card__primary-description-container .tvm__text, .jobs-unified-top-card__bullet, .topcard__flavor--bullet',
    searchScope,
  )) {
    if (isInsideLeftSearchList(el)) continue;
    const t = (el.textContent || '').replace(/^[·•\s]+|[·•\s]+$/g, '').replace(/\s+/g, ' ').trim();
    if (
      t.length >= 3 &&
      t.length <= 68 &&
      t !== companyName &&
      !/\b(?:ago|applicants|clicked|promoted|reposted|managed|reviewing)\b/i.test(t)
    ) {
      location = t;
      break;
    }
  }

  let salaryIndication = '';
  let workMode = '';
  let employmentType = '';
  const pillEls = queryAllInRoots(
    '.job-details-preferences-and-skills__pill, .job-details-jobs-unified-top-card__job-insight, .jobs-unified-top-card__job-insight, button.job-details-preferences-and-skills__pill, li.job-details-jobs-unified-top-card__job-insight',
    searchScope,
  );
  for (const pel of pillEls) {
    if (isInsideLeftSearchList(pel) || isInsideAboutTheCompany(pel)) continue;
    const pt = (pel.innerText || pel.textContent || '')
      .replace(/^[✓✔·•\s]+/, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!pt || pt.length > 90) continue;
    if (!workMode && /^(?:Hybrid|Remote|On-site)$/i.test(pt)) {
      workMode = pt.charAt(0).toUpperCase() + pt.slice(1).toLowerCase();
    } else if (!employmentType && /^(?:Full-time|Part-time|Contract|Temporary|Internship)$/i.test(pt)) {
      employmentType = pt.charAt(0).toUpperCase() + pt.slice(1).toLowerCase();
    } else if (
      !salaryIndication &&
      (/\b(?:GBP|USD|EUR|CAD|AUD)\b/i.test(pt) || /[£$€]\s*\d/.test(pt) || /\b\d{2,3}\s*[kK]\s*\/?\s*(?:yr|hr|pa)\b/i.test(pt))
    ) {
      salaryIndication = pt;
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
    location,
    work_mode: workMode,
    salary_indication: salaryIndication,
    employment_type: employmentType,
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
  ready_for_cover_letter_upload: 99,
  needs_ai_answers: 98.5,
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

function decodeHtmlEntitiesBg(raw) {
  return String(raw || '')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, code) => {
      const n = parseInt(code, 10);
      return Number.isFinite(n) ? String.fromCharCode(n) : ' ';
    });
}

function stripTagsCollapseBg(html) {
  return decodeHtmlEntitiesBg(String(html || '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function htmlToStructuredTextBg(html) {
  const withBreaks = String(html || '')
    .replace(/<\/?(?:p|div|li|br|h[1-6]|ul|ol|section|tr)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntitiesBg(withBreaks)
    .split('\n')
    .map((ln) => ln.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

function parseLinkedInSearchCardsHtmlBg(html, maxItems) {
  const stubs = [];
  const seen = new Set();
  const cardBlocks = String(html || '').split(/(?=<li\b)/i);
  for (const block of cardBlocks) {
    if (stubs.length >= maxItems) break;
    const urnM = block.match(/data-entity-urn="[^"]*?jobPosting:(\d{7,15})"/i);
    const hrefM = block.match(/href="([^"]*?\/jobs\/view\/[^"]*)"/i);
    let jobId = urnM?.[1] || '';
    if (!jobId && hrefM?.[1]) {
      const idM = hrefM[1].match(/\/jobs\/view\/(?:[^/?#"]*?-)?(\d{7,15})/);
      if (idM?.[1]) jobId = idM[1];
    }
    if (!jobId || seen.has(jobId)) continue;

    const titleM =
      block.match(/class="[^"]*base-search-card__title[^"]*"[^>]*>([\s\S]*?)<\/h3>/i) ||
      block.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i);
    const compM =
      block.match(/class="[^"]*base-search-card__subtitle[^"]*"[^>]*>([\s\S]*?)<\/h4>/i) ||
      block.match(/<h4[^>]*>([\s\S]*?)<\/h4>/i);
    const locM = block.match(
      /class="[^"]*job-search-card__location[^"]*"[^>]*>([\s\S]*?)<\/span>/i,
    );
    const timeM = block.match(/<time([^>]*)>([\s\S]*?)<\/time>/i);
    const isoM = timeM?.[1]?.match(/datetime="([^"]+)"/i);

    const jobTitle = stripTagsCollapseBg(titleM?.[1] || '').replace(/\s+with\s+verification$/i, '').trim();
    const companyName = stripTagsCollapseBg(compM?.[1] || '');
    if (!jobTitle || !companyName) continue;

    seen.add(jobId);
    stubs.push({
      job_id: jobId,
      job_title: jobTitle,
      company_name: companyName,
      location: stripTagsCollapseBg(locM?.[1] || '') || 'United Kingdom',
      posted_at: stripTagsCollapseBg(timeM?.[2] || '') || 'Recently posted',
      posted_iso: isoM?.[1] || '',
      job_url: `https://www.linkedin.com/jobs/view/${jobId}`,
    });
  }
  return stubs;
}

function parseLinkedInDetailHtmlBg(html, fallbackStub, forcedEasyApply) {
  const s = String(html || '');
  const tcTitleM =
    s.match(/class="[^"]*(?:topcard__title|top-card-layout__title)[^"]*"[^>]*>([\s\S]*?)<\/h[12]>/i);
  const tcCompM =
    s.match(/class="[^"]*topcard__org-name-link[^"]*"[^>]*>([\s\S]*?)<\/a>/i) ||
    s.match(/class="[^"]*topcard__flavor[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
  const tcLocM = s.match(/class="[^"]*topcard__flavor--bullet[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
  const tcSalM = s.match(/class="[^"]*(?:compensation__salary|salary)[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
  const descM = s.match(
    /class="[^"]*show-more-less-html__markup[^"]*"[^>]*>([\s\S]*?)<\/div>/i,
  );

  let seniority = '';
  let employmentType = '';
  const critBlocks = s.split(/class="[^"]*description__job-criteria-item[^"]*"/i);
  for (let i = 1; i < critBlocks.length; i++) {
    const hdrM = critBlocks[i].match(
      /description__job-criteria-subheader[^>]*>([\s\S]*?)<\/h3>/i,
    );
    const valM = critBlocks[i].match(
      /description__job-criteria-text[^>]*>([\s\S]*?)<\/span>/i,
    );
    const hdr = stripTagsCollapseBg(hdrM?.[1] || '').toLowerCase();
    const val = stripTagsCollapseBg(valM?.[1] || '');
    if (hdr.includes('seniority') && val) seniority = val;
    else if (hdr.includes('employment') && val) employmentType = val;
  }

  const lower = s.toLowerCase();
  const hasExternalApplyUrl = /id="applyurl"/i.test(s);
  const detectedEasy =
    !hasExternalApplyUrl &&
    (lower.includes('easy apply') ||
      lower.includes('onsiteapply') ||
      lower.includes('apply-button--default'));

  const title =
    stripTagsCollapseBg(tcTitleM?.[1] || '').replace(/\s+with\s+verification$/i, '').trim() ||
    fallbackStub.job_title;
  const company = stripTagsCollapseBg(tcCompM?.[1] || '') || fallbackStub.company_name;
  const location = stripTagsCollapseBg(tcLocM?.[1] || '') || fallbackStub.location;
  const salary = stripTagsCollapseBg(tcSalM?.[1] || '');
  const description = htmlToStructuredTextBg(descM?.[1] || '');

  let workMode = '';
  const headText = `${title}\n${description.slice(0, 1400)}`;
  if (/\bhybrid\b/i.test(headText)) workMode = 'Hybrid';
  else if (/\b(?:fully\s+remote|100%\s+remote|remote[- ]first|work\s+from\s+home|\bremote\b)/i.test(headText))
    workMode = 'Remote';
  else if (/\b(?:on[- ]site|office[- ]based|5\s+days\s+in\s+(?:the\s+)?office)\b/i.test(headText))
    workMode = 'On-site';

  return {
    job_id: fallbackStub.job_id,
    job_title: title,
    company_name: company,
    location,
    work_mode: workMode,
    salary_indication: salary,
    employment_type: employmentType,
    seniority,
    posted_at: fallbackStub.posted_at,
    posted_iso: fallbackStub.posted_iso,
    job_url: `https://www.linkedin.com/jobs/view/${fallbackStub.job_id}`,
    easy_apply: Boolean(forcedEasyApply || detectedEasy),
    categories: [],
    description: description.slice(0, 3800),
    synced_at: new Date().toISOString(),
  };
}

async function fetchTextWithTimeoutBg(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      method: 'GET',
      credentials: 'omit',
      headers: { 'Accept-Language': 'en-GB,en-US;q=0.9,en;q=0.8' },
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    return await resp.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function runLiveLinkedInGuestSearchInBackground(payload) {
  const rawKw = String(payload?.keywords || '')
    .split(/\s+\bOR\b\s+|[,;|]+/)[0]
    .replace(/(?:^|\s)-\S+/g, ' ')
    .replace(/"/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (rawKw.length < 2) return [];

  const location = String(payload?.location || 'United Kingdom').trim() || 'United Kingdom';
  const startOffset = Number(payload?.page_offset) || 0;
  const maxTotal = Math.min(40, Math.max(10, Number(payload?.limit) || 25));
  const easyApplyOnly = Boolean(payload?.easy_apply_only);

  const buildSearchUrl = (offset) => {
    const params = new URLSearchParams();
    params.set('keywords', rawKw);
    params.set('location', location);
    params.set('start', String(offset));
    if (payload?.work_mode === 'on_site') params.set('f_WT', '1');
    else if (payload?.work_mode === 'remote') params.set('f_WT', '2');
    else if (payload?.work_mode === 'hybrid') params.set('f_WT', '3');

    if (payload?.recency === 'past_24_hours') params.set('f_TPR', 'r86400');
    else if (payload?.recency === 'past_week') params.set('f_TPR', 'r604800');
    else if (payload?.recency === 'past_month') params.set('f_TPR', 'r2592000');

    const expMap = {
      internship: '1',
      entry_level: '2',
      associate: '3',
      mid_senior: '4',
      director: '5',
      executive: '6',
    };
    if (payload?.experience_level && expMap[payload.experience_level]) {
      params.set('f_E', expMap[payload.experience_level]);
    }
    if (easyApplyOnly) {
      params.set('f_AL', 'true');
    }
    return `https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?${params.toString()}`;
  };

  const stubs = [];
  const seenIds = new Set();
  for (const offset of [startOffset, startOffset + 25]) {
    if (stubs.length >= maxTotal) break;
    const html = await fetchTextWithTimeoutBg(buildSearchUrl(offset), 3200);
    if (!html) break;
    const cards = parseLinkedInSearchCardsHtmlBg(html, maxTotal - stubs.length);
    if (cards.length === 0) break;
    for (const c of cards) {
      if (!seenIds.has(c.job_id)) {
        seenIds.add(c.job_id);
        stubs.push(c);
      }
    }
    if (cards.length < 10) break;
  }

  if (stubs.length === 0) return [];

  // Load any previously cached live posts so already-enriched jobs finish in 0ms!
  const stored = await new Promise((resolve) =>
    chrome.storage.local.get(['rolecraftLiveLinkedInPosts'], resolve),
  );
  const existingPosts = Array.isArray(stored?.rolecraftLiveLinkedInPosts)
    ? stored.rolecraftLiveLinkedInPosts
    : [];
  const cachedById = new Map();
  for (const ep of existingPosts) {
    if (ep?.job_id && ep?.description && ep.description.length >= 100) {
      cachedById.set(String(ep.job_id), ep);
    }
  }

  const results = new Array(stubs.length);
  let uncachedFetched = 0;
  const MAX_UNCACHED_DETAIL_FETCHES = 12;

  const workers = Array.from({ length: Math.min(4, stubs.length) }, async (_, workerIdx) => {
    for (let idx = workerIdx; idx < stubs.length; idx += 4) {
      const stub = stubs[idx];
      const cached = cachedById.get(stub.job_id);
      if (cached) {
        results[idx] = {
          ...cached,
          posted_at: stub.posted_at || cached.posted_at,
          easy_apply: Boolean(easyApplyOnly || cached.easy_apply),
        };
        continue;
      }

      if (uncachedFetched < MAX_UNCACHED_DETAIL_FETCHES) {
        uncachedFetched += 1;
        const detailHtml = await fetchTextWithTimeoutBg(
          `https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${stub.job_id}`,
          2600,
        );
        if (detailHtml) {
          results[idx] = parseLinkedInDetailHtmlBg(detailHtml, stub, easyApplyOnly);
          continue;
        }
      }

      results[idx] = {
        job_id: stub.job_id,
        job_title: stub.job_title,
        company_name: stub.company_name,
        location: stub.location,
        work_mode: '',
        salary_indication: '',
        employment_type: '',
        seniority: '',
        posted_at: stub.posted_at,
        posted_iso: stub.posted_iso,
        job_url: stub.job_url,
        easy_apply: easyApplyOnly,
        categories: [],
        description: '',
        synced_at: new Date().toISOString(),
      };
    }
  });

  await Promise.all(workers);
  const finalJobs = results.filter(Boolean);

  // Persist enriched live postings into rolecraftLiveLinkedInPosts for Studio caching
  const freshEnriched = finalJobs.filter((j) => j.description && j.description.length >= 100);
  if (freshEnriched.length > 0) {
    const freshIds = new Set(freshEnriched.map((j) => String(j.job_id)));
    const merged = [
      ...freshEnriched,
      ...existingPosts.filter((p) => p && !freshIds.has(String(p.job_id))),
    ].slice(0, 200);
    chrome.storage.local.set({ rolecraftLiveLinkedInPosts: merged });
  }

  return finalJobs;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.action === 'ROLECRAFT_LIVE_LINKEDIN_SEARCH') {
    (async () => {
      try {
        const jobs = await runLiveLinkedInGuestSearchInBackground(msg.payload || {});
        sendResponse({ ok: true, jobs });
      } catch (err) {
        sendResponse({ ok: false, jobs: [], error: String(err) });
      }
    })();
    return true;
  }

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
              checkCoverLetterFilenames: [p.coverLetterFilename].filter(Boolean),
              hasCoverLetterPdf: Boolean(p.coverLetterPdfBase64),
              coverLetterAlreadyAttached: Boolean(p.coverLetterAlreadyAttached),
              fields: p.fields || {},
              questionAnswers: p.questionAnswers || [],
              customQa: p.customQa || [],
              profileContext: p.profileContext || {},
              attemptedQuestionKeys: p.attemptedQuestionKeys || [],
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

        // Handle optional/required Cover Letter PDF Upload when requested by the Easy Apply modal!
        if (best.state === 'ready_for_cover_letter_upload' && p.coverLetterPdfBase64) {
          const clFilename = p.coverLetterFilename || 'CoverLetter.pdf';
          const clDlInfo = await ensureCustomCvDownloadedToDisk(
            p.coverLetterPdfBase64,
            clFilename,
            Boolean(p.forceFreshDownload),
          );
          const expectedClName = clDlInfo?.displayName || clFilename;

          if (clDlInfo?.localPath) {
            const clCdpRes = await uploadLocalPdfViaNativeCdp(
              tabId,
              clDlInfo.localPath,
              expectedClName,
              false,
              'cover_letter',
            );
            if (clCdpRes.uploaded) {
              sendResponse({
                ok: true,
                result: {
                  state: 'cover_letter_attached',
                  method: 'native_cdp',
                  via: clCdpRes.via,
                  coverLetterFilename: expectedClName,
                  filename: dlInfo?.displayName || p.pdfFilename,
                  company: best.company || '',
                  filledCount: best.filledCount || 0,
                },
              });
              return;
            }
          }

          const clDtResults = await chrome.scripting.executeScript({
            target: { tabId, allFrames: true },
            world: 'MAIN',
            func: mainWorldDataTransferFallback,
            args: [
              {
                pdfBase64: p.coverLetterPdfBase64,
                pdfFilename: expectedClName,
                isSettingsPage: false,
                docKind: 'cover_letter',
              },
            ],
          });
          const clDtUploaded = (clDtResults || []).some((e) => e?.result?.uploaded);
          sendResponse({
            ok: true,
            result: {
              state: clDtUploaded ? 'cover_letter_attached' : 'already_attached',
              method: 'datatransfer_fallback',
              coverLetterFilename: expectedClName,
              filename: dlInfo?.displayName || p.pdfFilename,
              company: best.company || '',
              filledCount: best.filledCount || 0,
            },
          });
          return;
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
            'resume',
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
              docKind: 'resume',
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
