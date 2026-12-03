// RoleCraft Companion Background Service Worker (v0.3.0)
// 1. Auto-injects bridge.js & content.js into already-open tabs on install/reload (no tab refresh needed).
// 2. Executes file upload inside LinkedIn's MAIN world across all frames & open ShadowRoots (#interop-outlet).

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

/**
 * Runs inside LinkedIn's MAIN JS world (across top document + all iframes)
 * and pierces every open ShadowRoot (including LinkedIn's #interop-outlet).
 */
function mainWorldLinkedInDriver(opts) {
  const {
    pdfBase64,
    pdfFilename,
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
        if (node.shadowRoot) {
          visit(node.shadowRoot);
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
        // Ignore invalid selector on shadow root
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
      const txt = r === rootEl ? rootEl.textContent || '' : r.textContent || '';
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

  function buildPdfFile(b64, filename) {
    const bin = window.atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new window.File([bytes], filename || 'RoleCraft_Tailored_CV.pdf', {
      type: 'application/pdf',
      lastModified: Date.now(),
    });
  }

  function assignFileToInput(fileInput, file, sig) {
    if (!forceAttach && fileInput.dataset?.rcAttachedSig === sig) {
      return 'already_attached';
    }
    const dt = new window.DataTransfer();
    dt.items.add(file);

    const proto = window.HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'files');
    if (desc && desc.set) {
      desc.set.call(fileInput, dt.files);
    } else {
      fileInput.files = dt.files;
    }

    if (fileInput.dataset) {
      fileInput.dataset.rcAttachedSig = sig;
    }

    fileInput.dispatchEvent(new window.Event('input', { bubbles: true, composed: true }));
    fileInput.dispatchEvent(new window.Event('change', { bubbles: true, composed: true }));
    return 'attached';
  }

  function describeFileInput(inp) {
    const rootNode = inp.getRootNode && inp.getRootNode();
    let forLabel = '';
    if (inp.id && rootNode && typeof rootNode.querySelector === 'function') {
      try {
        const lbl = rootNode.querySelector(`label[for="${CSS.escape(inp.id)}"]`);
        if (lbl) forLabel = lbl.textContent || '';
      } catch {
        // Ignore
      }
    }
    const closestLbl = inp.closest ? inp.closest('label')?.textContent || '' : '';
    const parentTxt = (inp.parentElement?.textContent || '').slice(0, 240);
    const grandTxt = (inp.parentElement?.parentElement?.textContent || '').slice(0, 260);
    return [
      inp.id || '',
      inp.name || '',
      inp.getAttribute('aria-label') || '',
      forLabel,
      closestLbl,
      parentTxt,
      grandTxt,
    ]
      .join(' ')
      .replace(/\s+/g, ' ')
      .toLowerCase();
  }

  function pickBestResumeFileInput(scopeRoot) {
    const allInputs = queryAllDeep('input[type="file"]', scopeRoot);
    let best = null;
    let bestScore = -1;

    allInputs.forEach((inp, idx) => {
      if (inp.disabled) return;
      if (inp.closest && inp.closest('.msg-form, .msg-overlay-conversation-bubble')) return;
      const accept = (inp.getAttribute('accept') || '').toLowerCase();
      if (accept && accept.includes('image') && !accept.includes('pdf') && !accept.includes('doc')) {
        return;
      }

      const meta = describeFileInput(inp);
      // Never inject CV into the "Upload cover letter" input!
      const mentionsCover =
        meta.includes('cover letter') || meta.includes('cover-letter') || meta.includes('cover_letter');
      const idOrLabelHasResume =
        (inp.id || '').toLowerCase().includes('resume') ||
        meta.slice(0, 120).includes('upload resume');

      if (mentionsCover && !idOrLabelHasResume) {
        return;
      }

      let score = 10 - idx;
      if (idOrLabelHasResume) score += 100;
      else if (meta.includes('resume') || meta.includes('cv')) score += 60;
      if (!accept || accept.includes('pdf')) score += 15;

      if (score > bestScore) {
        bestScore = score;
        best = inp;
      }
    });

    return best;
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

  const sig = `${pdfFilename || 'cv.pdf'}:${(pdfBase64 || '').length}`;

  // Case 1: LinkedIn Saved Resumes page (/jobs/application-settings)
  if (isSettingsPage) {
    if (!pdfBase64) return { state: 'no_pdf' };
    const input = pickBestResumeFileInput(document);
    if (input) {
      const file = buildPdfFile(pdfBase64, pdfFilename);
      const st = assignFileToInput(input, file, sig);
      return { state: st, filename: pdfFilename, company: 'LinkedIn Saved Resumes', filledCount: 0 };
    }
    return { state: 'no_input_on_settings' };
  }

  // Case 2: LinkedIn Job Page — Check if Easy Apply modal is open (including inside #interop-outlet ShadowRoot)
  const modal = findEasyApplyModal();
  if (!modal) {
    if (autoOpenEasyApply) {
      const buttons = queryAllDeep(
        'button.jobs-apply-button, .jobs-apply-button--top-card button, button[aria-label*="Easy Apply"], button',
        document,
      );
      const easyBtn = buttons.find((btn) => {
        if (btn.disabled || !isVisible(btn)) return false;
        const txt = ((btn.textContent || '') + ' ' + (btn.getAttribute('aria-label') || '')).toLowerCase();
        return txt.includes('easy apply');
      });
      if (easyBtn) {
        easyBtn.click();
        return { state: 'clicked_easy_apply' };
      }
    }
    return { state: 'no_modal' };
  }

  const company = extractCompanyFromModal(modal);
  const filledCount = fillModalFields(modal);

  if (!pdfBase64) {
    return { state: 'filled_only', company, filledCount };
  }

  const modalText = getDeepText(modal);
  if (!forceAttach && pdfFilename && modalText.includes(pdfFilename)) {
    // Ensure its radio button is selected if listed!
    const radios = queryAllDeep('input[type="radio"]', modal);
    for (const r of radios) {
      const cardTxt = (r.closest('div, label, li')?.textContent || '').trim();
      if (cardTxt.includes(pdfFilename) && !r.checked) {
        r.click();
      }
    }
    return { state: 'already_attached', filename: pdfFilename, company, filledCount };
  }

  // Try direct Shadow-DOM / Light-DOM <input type="file">
  const resumeInput = pickBestResumeFileInput(modal);
  if (resumeInput) {
    const file = buildPdfFile(pdfBase64, pdfFilename);
    const st = assignFileToInput(resumeInput, file, sig);
    return { state: st, filename: pdfFilename, company, filledCount };
  }

  // Fallback for detached <input type="file"> created dynamically when clicking "Upload resume"
  const uploadBtns = queryAllDeep('button, label, [role="button"]', modal).filter((el) => {
    if (!isVisible(el)) return false;
    const t = (el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
    return t === 'upload resume' || t === 'upload cv';
  });

  if (uploadBtns.length > 0) {
    const uploadBtn = uploadBtns[0];
    if (forceAttach || uploadBtn.dataset?.rcInterceptedSig !== sig) {
      if (uploadBtn.dataset) uploadBtn.dataset.rcInterceptedSig = sig;
      const file = buildPdfFile(pdfBase64, pdfFilename);
      const origClick = window.HTMLInputElement.prototype.click;
      let intercepted = false;
      window.HTMLInputElement.prototype.click = function (...args) {
        if (this && this.type === 'file' && !intercepted) {
          intercepted = true;
          assignFileToInput(this, file, sig);
          return;
        }
        return origClick.apply(this, args);
      };
      try {
        uploadBtn.click();
      } finally {
        window.setTimeout(() => {
          window.HTMLInputElement.prototype.click = origClick;
        }, 650);
      }
      if (intercepted) {
        return { state: 'attached', filename: pdfFilename, company, filledCount };
      }
    }
  }

  // If modal is on Step 1 (e.g. Contact Info, 1/5 pages) with no Resume upload control yet, advance once to Step 2
  if (autoAdvanceStep1) {
    const lowerModal = modalText.toLowerCase();
    const isResumeStep = lowerModal.includes('upload resume') || lowerModal.includes('resume*');
    if (!isResumeStep) {
      const nextBtns = queryAllDeep('button', modal);
      const nextBtn = nextBtns.find((b) => {
        if (b.disabled || !isVisible(b)) return false;
        const t = ((b.textContent || '') + ' ' + (b.getAttribute('aria-label') || ''))
          .replace(/\s+/g, ' ')
          .trim()
          .toLowerCase();
        // Never auto-click Submit! Only step 1 "Next" / "Continue to next step"
        if (t.includes('submit') || t.includes('review')) return false;
        return /^next\b/.test(t) || t.includes('continue to next step');
      });
      if (nextBtn) {
        nextBtn.click();
        return { state: 'advanced_step_1', company, filledCount };
      }
    }
  }

  return { state: 'modal_waiting_for_resume_step', company, filledCount };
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

  function queryFirstDeep(selectors) {
    const roots = collectRoots(document);
    for (const sel of selectors) {
      for (const r of roots) {
        try {
          const el = r.querySelector(sel);
          if (el && (el.textContent || '').trim()) return el;
        } catch {
          // Ignore
        }
      }
    }
    return null;
  }

  let modalCompany = '';
  for (const r of collectRoots(document)) {
    try {
      const headings = r.querySelectorAll('[role="dialog"] h1, [role="dialog"] h2, [role="dialog"] h3');
      for (const h of headings) {
        const m = (h.textContent || '').trim().match(/^Apply to\s+(.+)$/i);
        if (m && m[1]) {
          modalCompany = m[1].trim();
          break;
        }
      }
    } catch {
      // Ignore
    }
    if (modalCompany) break;
  }

  // Parse document.title fallback: "(2) Senior Software Engineer | Bitwarden | LinkedIn"
  const cleanDocTitle = (document.title || '').replace(/^\(\d+\)\s*/, '').trim();
  const titleParts = cleanDocTitle
    .split(/\s+[|–—-]\s+/)
    .map((s) => s.trim())
    .filter((s) => s && !/^linkedin$/i.test(s) && !/^jobs$/i.test(s));

  const titleEl = queryFirstDeep([
    '.job-details-jobs-unified-top-card__job-title',
    '.jobs-unified-top-card__job-title',
    '.top-card-layout__title',
    'a[href*="/jobs/view/"] strong',
    'h1',
  ]);

  const companyEl = queryFirstDeep([
    '.job-details-jobs-unified-top-card__company-name',
    '.jobs-unified-top-card__company-name',
    '.topcard__org-name-link',
    '.job-details-jobs-unified-top-card__primary-description-container a[href*="/company/"]',
  ]);

  const descEl = queryFirstDeep([
    '#job-details',
    '.jobs-description__content',
    '.jobs-box__html-content',
    '.description__text',
  ]);

  const rawTitle = (titleEl?.textContent || '').replace(/\s+/g, ' ').trim();
  const jobTitle =
    (rawTitle && !/^apply to\s+/i.test(rawTitle) ? rawTitle : '') ||
    titleParts[0] ||
    'LinkedIn Role';

  const companyName =
    modalCompany ||
    (companyEl?.textContent || '').replace(/\s+/g, ' ').trim() ||
    titleParts[1] ||
    'Hiring Company';

  const jobDescription = (descEl?.innerText || descEl?.textContent || '').trim();

  return {
    job_title: jobTitle,
    company_name: companyName,
    job_description: jobDescription,
    has_modal: Boolean(modalCompany),
  };
}

const STATE_PRIORITY = {
  attached: 100,
  already_attached: 95,
  advanced_step_1: 80,
  clicked_easy_apply: 75,
  filled_only: 60,
  modal_waiting_for_resume_step: 50,
  no_input_on_settings: 20,
  no_modal: 10,
  no_pdf: 0,
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const tabId = sender?.tab?.id;
  if (!tabId) {
    sendResponse({ ok: false, error: 'No sender tab ID' });
    return false;
  }

  if (msg?.action === 'ROLECRAFT_ATTACH_PDF_MAIN_WORLD') {
    chrome.scripting
      .executeScript({
        target: { tabId, allFrames: true },
        world: 'MAIN',
        func: mainWorldLinkedInDriver,
        args: [msg.payload || {}],
      })
      .then((results) => {
        let best = { state: 'no_modal' };
        let bestScore = -1;
        for (const entry of results || []) {
          const r = entry?.result;
          if (!r || !r.state) continue;
          const sc = STATE_PRIORITY[r.state] ?? 1;
          if (sc > bestScore) {
            bestScore = sc;
            best = r;
          }
        }
        sendResponse({ ok: true, result: best });
      })
      .catch((err) => {
        sendResponse({ ok: false, error: String(err) });
      });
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
