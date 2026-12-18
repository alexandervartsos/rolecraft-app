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
      url: ['https://www.linkedin.com/jobs/*'],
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

function verifyPdfBase64Integrity(b64) {
  if (!b64 || typeof b64 !== 'string') {
    return { valid: false, byteSize: 0, pdfHeaderVerified: false, hasSelectableText: false };
  }
  try {
    const bin = atob(b64);
    const byteSize = bin.length;
    const head = bin.slice(0, 16);
    const tail = bin.slice(Math.max(0, byteSize - 64));
    const pdfHeaderVerified = head.startsWith('%PDF-1.');
    const hasEofTrailer = tail.includes('%%EOF');
    const hasSelectableText = /\)\s*Tj\b/.test(bin);
    return {
      valid: byteSize >= 900 && pdfHeaderVerified && hasEofTrailer && hasSelectableText,
      byteSize,
      pdfHeaderVerified: pdfHeaderVerified && hasEofTrailer,
      hasSelectableText,
    };
  } catch {
    return { valid: false, byteSize: 0, pdfHeaderVerified: false, hasSelectableText: false };
  }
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
    const withoutSponsorshipRe =
      /\bwithout\s+(?:requiring\s+|needing\s+|the\s+need\s+for\s+|any\s+|employer\s+|company\s+)?(?:visa\s+|work\s+permit\s+|immigration\s+|employment\s+)?sponsorship\b/i;
    const visaSponsorshipNoQRe =
      /\b(?:will\s+you\s+now\s+or\s+in\s+the\s+future\s+(?:require|need)|do\s+you\s+now\s+or\s+(?:will\s+you\s+)?in\s+the\s+future\s+(?:require|need)|now\s+or\s+in\s+the\s+future\s+(?:require|need)|(?:require|need|requiring|needing|seek(?:ing)?|request(?:ing)?)\s+(?:any\s+|current\s+or\s+future\s+|future\s+)?(?:immigration\s+|employment\s+|employer\s+|company\s+|work\s+|uk\s+|us\s+)?(?:visa\s+|work\s+permit\s+)?sponsorship|visa\s+sponsorship|sponsorship\s+(?:to\s+work|for\s+employment|for\s+a?\s*(?:work\s+)?visa|required|needed|now\s+or\s+in\s+the\s+future)|future\s+sponsorship|sponsor\s+your\s+(?:work\s+)?visa)\b/i;
    const isVisaSponsorshipNoQ = (txt) =>
      visaSponsorshipNoQRe.test(String(txt || '')) && !withoutSponsorshipRe.test(String(txt || ''));
    const sponsorshipNoOptRe =
      /^(?:no\b|no[,\s.—:-]|i\s+do\s+not\s+(?:require|need)\b|i\s+will\s+not\s+(?:require|need)\b|do\s+not\s+(?:require|need)\s+(?:visa\s+)?sponsorship\b|not\s+required\b|no\s+(?:visa\s+)?sponsorship\b)/i;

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

      if (!isNumberInput && isVisaSponsorshipNoQ(rawLabel || labelText)) {
        if (!/^no\b/i.test(String(ctrl.value || '').trim()) && setNative(ctrl, 'No')) {
          filledCount++;
        }
        continue;
      }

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

    // Answer <select> dropdowns (Visa Sponsorship -> No policy first, saved/AI QA match, then profile-grounded heuristics)
    const selects = queryAllDeep('select', modalRoot);
    for (const sel of selects) {
      if (sel.disabled) continue;
      const rawLabel = getControlLabelText(sel);
      const qText = `${rawLabel} ${sel.getAttribute('aria-label') || ''}`.replace(/\s+/g, ' ').toLowerCase();
      const isSponsorNo = isVisaSponsorshipNoQ(qText);
      const curVal = String(sel.value || '').trim();
      const curOptText = (sel.options?.[sel.selectedIndex]?.textContent || '').trim();
      if (
        curVal &&
        !/^select\b|^choose\b|^--/i.test(curOptText) &&
        !(isSponsorNo && !sponsorshipNoOptRe.test(curOptText))
      ) {
        continue;
      }

      const optsList = Array.from(sel.options || []).filter(
        (o) => o.value && !/^select\b|^choose\b|^--/i.test((o.textContent || '').trim()),
      );
      if (optsList.length === 0) continue;

      let chosen = null;
      if (isSponsorNo) {
        chosen =
          optsList.find((o) => sponsorshipNoOptRe.test((o.textContent || '').trim())) ||
          optsList.find((o) => /^no\b/i.test((o.value || '').trim())) ||
          null;
      }

      const qaAns = !chosen ? findMatchingQaAnswer(rawLabel || qText) : null;
      if (!chosen && qaAns) {
        const ansKey = normQuestionKey(qaAns);
        chosen =
          optsList.find((o) => normQuestionKey(o.textContent) === ansKey || normQuestionKey(o.value) === ansKey) ||
          (ansKey === 'no'
            ? optsList.find((o) => sponsorshipNoOptRe.test((o.textContent || '').trim()))
            : ansKey === 'yes'
              ? optsList.find((o) => /^yes\b/i.test((o.textContent || '').trim()))
              : ansKey.length >= 4
                ? optsList.find((o) => {
                    const ok = normQuestionKey(o.textContent);
                    return ok && (ok.includes(ansKey) || ansKey.includes(ok));
                  })
                : null) ||
          null;
      }

      const deiDeclineOptRe =
        /\b(prefer\s+not\s+to\s*(?:say|answer|disclose|respond|share|state)?|don['’]?t\s+wish\s+to\s*(?:answer|say|disclose|respond|self[- ]identify)?|do\s+not\s+wish\s+to\s*(?:answer|say|disclose|respond|self[- ]identify)?|wish\s+not\s+to\s*(?:answer|say|disclose)|decline\s+to\s*(?:answer|state|self[- ]identify|disclose|respond)?|choose\s+not\s+to\s*(?:disclose|answer|say|self[- ]identify)|rather\s+not\s+(?:say|answer|disclose)|not\s+disclosed|i\s+prefer\s+not)\b/i;
      const deiNoFirstQRe =
        /\b(consider\s+yourself\s+disabled|disabled|disabilit(?:y|ies)|physical\s+or\s+mental\s+impairment|long[- ]term\s+(?:health|illness|condition)|neurodivergen(?:t|ce)|reasonable\s+adjustment|need.*accommodation|require.*accommodation|veteran|protected\s+veteran|armed\s+forces|military\s+service|caring\s+responsibilit(?:y|ies)|free\s+school\s+meals)\b/i;
      const deiDeclineFirstQRe =
        /\b(gender|sex\s+at\s+birth|biological\s+sex|pronouns?|transgender|cisgender|non[- ]binary|race|racial|ethnic(?:ity)?|hispanic|latino|sexual\s+orientation|sexuality|lgbt[qia+]*|how\s+old\s+are\s+you|age\s+(?:group|bracket|band|range|category)|what\s+is\s+your\s+age|your\s+age\b|religion|religious|faith|belief|marital\s+status|civil\s+partnership|socio[- ]?economic|type\s+of\s+school|parent(?:s|al)?\s+(?:occupation|education|qualification|attend.*university)|first[- ]generation|household\s+earner|national\s+origin)\b/i;

      if (!chosen) {
        if (deiNoFirstQRe.test(qText)) {
          chosen =
            optsList.find((o) =>
              /^no\b|^no,\s+i\s+(?:do\s+not|don['’]?t)|^i\s+am\s+not\s+a\s+(?:protected\s+)?veteran/i.test(
                (o.textContent || '').trim(),
              ),
            ) ||
            optsList.find((o) => deiDeclineOptRe.test(o.textContent || '')) ||
            null;
        } else if (
          deiDeclineFirstQRe.test(qText) &&
          !/\b(?:at\s+least\s+18|18\s+years\s+(?:of\s+age|or\s+older)|over\s+18|legal\s+working\s+age)\b/i.test(
            qText,
          )
        ) {
          chosen =
            optsList.find((o) => deiDeclineOptRe.test(o.textContent || '')) ||
            optsList.find((o) => /^no\b/i.test((o.textContent || '').trim())) ||
            null;
        } else if (qText.includes('email')) {
          chosen = optsList.find((o) => fields.email && (o.textContent || '').includes(fields.email)) || optsList[0];
        } else if (qText.includes('country code') && String(fields.phone || '').startsWith('+44')) {
          chosen = optsList.find((o) => /united kingdom|\+44/i.test(o.textContent || '')) || optsList[0];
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

    // Answer unanswered screening radio fieldsets (Visa Sponsorship -> No policy first, saved/AI QA match, then profile-grounded heuristics)
    const fieldsets = queryAllDeep('fieldset', modalRoot);
    for (const fs of fieldsets) {
      const radios = queryAllDeep('input[type="radio"]', fs);
      if (radios.length === 0) continue;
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

      const isSponsorNoFs = isVisaSponsorshipNoQ(legendText || fsLower);
      const alreadyChecked = radios.find((r) => r.checked);
      if (alreadyChecked && !(isSponsorNoFs && !sponsorshipNoOptRe.test(getRadioLabel(alreadyChecked)))) {
        continue;
      }

      let targetRadio = null;
      if (isSponsorNoFs) {
        targetRadio =
          radios.find((r) => sponsorshipNoOptRe.test(getRadioLabel(r))) ||
          radios.find((r) => /^no\b/i.test(String(r.value || '').trim())) ||
          null;
      }

      const qaAns = !targetRadio ? findMatchingQaAnswer(legendText) : null;
      if (!targetRadio && qaAns) {
        const ansKey = normQuestionKey(qaAns);
        targetRadio =
          radios.find((r) => {
            const rk = normQuestionKey(getRadioLabel(r));
            const vk = normQuestionKey(r.value);
            return rk === ansKey || vk === ansKey;
          }) ||
          (ansKey === 'no'
            ? radios.find((r) => sponsorshipNoOptRe.test(getRadioLabel(r)))
            : ansKey === 'yes'
              ? radios.find((r) => /^yes\b/i.test(getRadioLabel(r)))
              : ansKey.length >= 4
                ? radios.find((r) => {
                    const rk = normQuestionKey(getRadioLabel(r));
                    return rk && (rk.includes(ansKey) || ansKey.includes(rk));
                  })
                : null) ||
          null;
      }

      const deiDeclineRadioRe =
        /\b(prefer\s+not\s+to\s*(?:say|answer|disclose|respond|share|state)?|don['’]?t\s+wish\s+to\s*(?:answer|say|disclose|respond|self[- ]identify)?|do\s+not\s+wish\s+to\s*(?:answer|say|disclose|respond|self[- ]identify)?|decline\s+to\s*(?:answer|state|self[- ]identify|disclose)?|rather\s+not\s+say)\b/i;
      const deiNoFirstRadioQRe =
        /\b(consider\s+yourself\s+disabled|disabled|disabilit(?:y|ies)|physical\s+or\s+mental\s+impairment|long[- ]term\s+(?:health|illness|condition)|neurodivergen(?:t|ce)|reasonable\s+adjustment|need.*accommodation|veteran|protected\s+veteran|armed\s+forces|military\s+service|caring\s+responsibilit(?:y|ies)|free\s+school\s+meals)\b/i;
      const deiDeclineFirstRadioQRe =
        /\b(gender|sex\s+at\s+birth|biological\s+sex|pronouns?|transgender|cisgender|non[- ]binary|race|racial|ethnic(?:ity)?|hispanic|latino|sexual\s+orientation|sexuality|lgbt[qia+]*|how\s+old\s+are\s+you|age\s+(?:group|bracket|band|range|category)|what\s+is\s+your\s+age|religion|religious|faith|belief|marital\s+status|civil\s+partnership|socio[- ]?economic)\b/i;

      if (!targetRadio) {
        if (deiNoFirstRadioQRe.test(fsLower)) {
          targetRadio =
            radios.find((r) => /\bno\b|^i\s+am\s+not\s+a\s+(?:protected\s+)?veteran/i.test(getRadioLabel(r))) ||
            radios.find((r) => deiDeclineRadioRe.test(getRadioLabel(r))) ||
            null;
        } else if (
          deiDeclineFirstRadioQRe.test(fsLower) &&
          !/\b(?:at\s+least\s+18|18\s+years\s+(?:of\s+age|or\s+older)|over\s+18)\b/i.test(fsLower)
        ) {
          targetRadio =
            radios.find((r) => deiDeclineRadioRe.test(getRadioLabel(r))) ||
            radios.find((r) => /\bno\b/i.test(getRadioLabel(r))) ||
            null;
        } else if (
          /authorized|legally|right to work|eligible|commute|relocate|comfortable|driver|english|background check|hybrid|on-site|onsite/i.test(
            fsLower,
          )
        ) {
          targetRadio = radios.find((r) => /\byes\b/i.test(getRadioLabel(r)));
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
 * Silent In-Memory PDF Document Uploader (supports both 'resume' and 'cover_letter'):
 * Constructs a genuine browser File + DataTransfer directly in RAM and attaches it to LinkedIn's
 * <input type="file"> inside #interop-outlet Shadow DOM / modal — ZERO disk downloads, ZERO
 * chrome.downloads events, and ZERO Adobe Acrobat popups!
 */
function mainWorldUploadPdfInMemory(opts) {
  const { pdfBase64, pdfFilename, isSettingsPage, docKind = 'resume' } = opts || {};
  if (!pdfBase64) return { uploaded: false, reason: 'missing_pdf_base64' };
  const wantCoverLetter = docKind === 'cover_letter';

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
            try {
              if (n.contentDocument) visit(n.contentDocument);
            } catch {
              // Cross-origin frame
            }
          }
          n = w.nextNode();
        }
      } catch {
        // Ignore
      }
    }
    visit(startRoot || document);
    return roots;
  }

  function queryAllDeep(sel, startRoot) {
    const out = [];
    for (const r of collectRoots(startRoot)) {
      try {
        for (const el of r.querySelectorAll(sel)) out.push(el);
      } catch {
        // Ignore
      }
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
              if (IGNORED.has(p.tagName)) {
                skip = true;
                break;
              }
              p = p.parentElement;
            }
            if (!skip) chunks.push(v.trim());
          }
          tn = tw.nextNode();
        }
      } catch {
        // Ignore
      }
    }
    return chunks.join(' ').replace(/\s+/g, ' ').trim();
  }

  function isVis(el) {
    if (!el) return false;
    const rc = el.getBoundingClientRect();
    if (rc.width === 0 && rc.height === 0) return false;
    const st = window.getComputedStyle(el);
    return st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity || '1') > 0;
  }

  let scope = document;
  if (!isSettingsPage) {
    const modals = queryAllDeep(
      '.jobs-easy-apply-modal, [data-test-modal-id="easy-apply-modal"], #interop-outlet [role="dialog"], #interop-outlet dialog[open], .artdeco-modal[role="dialog"], dialog[open], [role="dialog"], [aria-modal="true"]',
    );
    const found = modals.find(
      (m) =>
        isVis(m) &&
        !m.closest?.('.msg-overlay-conversation-bubble') &&
        /apply|upload|resume|cover|cv|contact|next|review|submit/i.test(
          (m.getAttribute('aria-label') || '') + ' ' + getVisibleDeepText(m),
        ),
    );
    if (!found) {
      return { uploaded: false, reason: 'no_easy_apply_modal_in_frame' };
    }
    scope = found;
  }

  function isCoverInput(inp) {
    const rNode = inp.getRootNode && inp.getRootNode();
    let lbl = '';
    if (inp.id && rNode && typeof rNode.querySelector === 'function') {
      try {
        lbl = rNode.querySelector('label[for="' + CSS.escape(inp.id) + '"]')?.textContent || '';
      } catch {
        // Ignore
      }
    }
    const own = (
      (inp.id || '') +
      ' ' +
      (inp.name || '') +
      ' ' +
      (inp.getAttribute('aria-label') || '') +
      ' ' +
      lbl
    ).toLowerCase();
    if (/resume|\bcv\b/.test(own) && !/cover[\s_-]*letter/.test(own)) return false;
    if (/cover[\s_-]*letter/.test(own)) return true;
    const pTxt = getVisibleDeepText(inp.parentElement || inp).toLowerCase();
    return /cover[\s_-]*letter/.test(pTxt) && !/\bupload\s+resume\b/.test(pTxt);
  }

  const fileInputs = queryAllDeep('input[type="file"]', scope).filter((inp) => {
    if (inp.disabled) return false;
    if (!isSettingsPage && inp.closest?.('.msg-form, .msg-overlay-conversation-bubble')) return false;
    const accept = (inp.getAttribute('accept') || '').toLowerCase();
    if (accept && accept.includes('image') && !accept.includes('pdf') && !accept.includes('doc')) {
      return false;
    }
    return wantCoverLetter ? isCoverInput(inp) : !isCoverInput(inp);
  });

  const targetInput = wantCoverLetter
    ? fileInputs.find((i) => /cover[\s_-]*letter/i.test(i.id || '')) || fileInputs[0] || null
    : fileInputs.find((i) => (i.id || '').toLowerCase().includes('resume')) || fileInputs[0] || null;

  if (!targetInput) {
    return { uploaded: false, reason: 'no_file_input' };
  }

  const bin = window.atob(pdfBase64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  const file = new window.File([bytes], pdfFilename || 'RoleCraft_Tailored_CV.pdf', {
    type: 'application/pdf',
    lastModified: Date.now(),
  });
  const dt = new window.DataTransfer();
  dt.items.add(file);

  if (targetInput._valueTracker && typeof targetInput._valueTracker.setValue === 'function') {
    try {
      targetInput._valueTracker.setValue('');
    } catch {
      // Ignore React tracker reset
    }
  }

  const desc = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'files');
  if (desc && desc.set) {
    desc.set.call(targetInput, dt.files);
  } else {
    targetInput.files = dt.files;
  }

  targetInput.dispatchEvent(new window.Event('input', { bubbles: true, composed: true }));
  targetInput.dispatchEvent(new window.Event('change', { bubbles: true, composed: true }));

  return { uploaded: true, via: 'in_memory_datatransfer' };
}

function mainWorldVerifyAndSelectUploadedDoc(opts) {
  const { expectedFilename, isSettingsPage, docKind = 'resume' } = opts || {};
  const wantCoverLetter = docKind === 'cover_letter';
  const targetName = String(expectedFilename || '');
  const targetStem = targetName.replace(/\.pdf$/i, '');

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
            try {
              if (n.contentDocument) visit(n.contentDocument);
            } catch {
              // Ignore
            }
          }
          n = w.nextNode();
        }
      } catch {
        // Ignore
      }
    }
    visit(startRoot || document);
    return roots;
  }

  function queryAllDeep(sel, startRoot) {
    const out = [];
    for (const r of collectRoots(startRoot)) {
      try {
        for (const el of r.querySelectorAll(sel)) out.push(el);
      } catch {
        // Ignore
      }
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
              if (IGNORED.has(p.tagName)) {
                skip = true;
                break;
              }
              p = p.parentElement;
            }
            if (!skip) chunks.push(v.trim());
          }
          tn = tw.nextNode();
        }
      } catch {
        // Ignore
      }
    }
    return chunks.join(' ').replace(/\s+/g, ' ').trim();
  }

  function isVis(el) {
    if (!el) return false;
    const rc = el.getBoundingClientRect();
    if (rc.width === 0 && rc.height === 0) return false;
    const st = window.getComputedStyle(el);
    return st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity || '1') > 0;
  }

  let scope = document;
  if (!isSettingsPage) {
    const modals = queryAllDeep(
      '.jobs-easy-apply-modal, [data-test-modal-id="easy-apply-modal"], #interop-outlet [role="dialog"], #interop-outlet dialog[open], .artdeco-modal[role="dialog"], dialog[open], [role="dialog"], [aria-modal="true"]',
    );
    const found = modals.find(
      (m) =>
        isVis(m) &&
        !m.closest?.('.msg-overlay-conversation-bubble') &&
        /apply|upload|resume|cover|cv|contact|next|review|submit/i.test(
          (m.getAttribute('aria-label') || '') + ' ' + getVisibleDeepText(m),
        ),
    );
    if (!found) return { confirmed: false };
    scope = found;
  }

  let selectedMatch = false;
  if (!wantCoverLetter) {
    const radios = queryAllDeep('input[type="radio"]', scope);
    for (const r of radios) {
      const card = r.closest('div, label, li') || r.parentElement;
      const cardTxt = getVisibleDeepText(card || r);
      if (
        (targetName && cardTxt.includes(targetName)) ||
        (targetStem && cardTxt.includes(targetStem))
      ) {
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

  const modalTxt = getVisibleDeepText(scope);
  const textHasFile = Boolean(
    (targetName && modalTxt.includes(targetName)) || (targetStem && modalTxt.includes(targetStem)),
  );
  return { confirmed: selectedMatch || textHasFile, selectedMatch, textHasFile };
}

function mainWorldClickUploadButtonToMountInput(opts) {
  const { isSettingsPage, docKind = 'resume' } = opts || {};
  const wantCoverLetter = docKind === 'cover_letter';
  const roots = [document];
  const outlet = document.getElementById('interop-outlet');
  if (outlet?.shadowRoot) roots.push(outlet.shadowRoot);

  const candidates = [];
  for (const r of roots) {
    try {
      for (const el of r.querySelectorAll('button, label, [role="button"]')) {
        candidates.push(el);
      }
    } catch {
      // Ignore
    }
  }

  for (const el of candidates) {
    const rc = el.getBoundingClientRect();
    if (rc.width === 0 && rc.height === 0) continue;
    const forA = (el.getAttribute('for') || '').toLowerCase();
    const rawLbl = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const t = `${rawLbl} ${el.getAttribute('aria-label') || ''} ${forA}`.toLowerCase();
    if (wantCoverLetter) {
      if (/\b(?:upload|replace)\s+cover[\s_-]*letter\b/.test(t) || /cover[\s_-]*letter/.test(forA)) {
        el.click();
        return { clicked: true };
      }
    } else if (!/cover[\s_-]*letter/.test(t)) {
      if (
        /\bupload\s+resume\b|\bupload\s+cv\b|\breplace\s+resume\b/.test(t) ||
        (!isSettingsPage && rawLbl === 'upload')
      ) {
        el.click();
        return { clicked: true };
      }
    }
  }
  return { clicked: false };
}

async function uploadPdfInMemoryToLinkedIn(
  tabId,
  pdfBase64,
  rawFilename,
  isSettingsPage,
  docKind = 'resume',
) {
  if (!pdfBase64) return { uploaded: false, filename: sanitizePdfFilename(rawFilename) };
  const safeName = sanitizePdfFilename(rawFilename);

  const tryInMemoryInject = async () => {
    const res = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      world: 'MAIN',
      func: mainWorldUploadPdfInMemory,
      args: [
        {
          pdfBase64,
          pdfFilename: safeName,
          isSettingsPage: Boolean(isSettingsPage),
          docKind,
        },
      ],
    });
    const hit = (res || []).find((e) => e?.result?.uploaded);
    if (hit) return { uploaded: true, via: hit.result.via || 'in_memory_datatransfer' };
    const missingInput = (res || []).some((e) => e?.result?.reason === 'no_file_input');
    return { uploaded: false, missingInput };
  };

  let attempt = await tryInMemoryInject();

  // Rare fallback: if LinkedIn hasn't mounted <input type="file"> until "Upload resume" is clicked,
  // suppress the OS file dialog via Page.setInterceptFileChooserDialog, click the button to mount the input, and inject in RAM!
  if (!attempt.uploaded && attempt.missingInput) {
    const target = { tabId };
    let attached = false;
    try {
      await chrome.debugger.attach(target, '1.3');
      attached = true;
      await chrome.debugger.sendCommand(target, 'Page.enable');
      await chrome.debugger.sendCommand(target, 'Page.setInterceptFileChooserDialog', {
        enabled: true,
      });
      await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        world: 'MAIN',
        func: mainWorldClickUploadButtonToMountInput,
        args: [{ isSettingsPage: Boolean(isSettingsPage), docKind }],
      });
      await new Promise((r) => setTimeout(r, 180));
    } catch {
      // Ignore if debugger cannot attach
    } finally {
      if (attached) {
        await chrome.debugger
          .sendCommand(target, 'Page.setInterceptFileChooserDialog', { enabled: false })
          .catch(() => {});
        await chrome.debugger.detach(target).catch(() => {});
      }
    }
    attempt = await tryInMemoryInject();
  }

  if (!attempt.uploaded) {
    return { uploaded: false, filename: safeName };
  }

  // Verify attachment & automatically select the newly uploaded Resume radio card!
  for (let i = 0; i < 4; i++) {
    await new Promise((r) => setTimeout(r, 220));
    const checkRes = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      world: 'MAIN',
      func: mainWorldVerifyAndSelectUploadedDoc,
      args: [
        {
          expectedFilename: safeName,
          isSettingsPage: Boolean(isSettingsPage),
          docKind,
        },
      ],
    });
    if ((checkRes || []).some((e) => e?.result?.confirmed)) {
      break;
    }
  }

  return { uploaded: true, via: attempt.via, filename: safeName };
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
      '[data-test-id="job-details-company-name"]',
      'a[href*="/company/"]',
      'a[href*="/school/"]',
    ];
    for (const sel of compSelectors) {
      const candidates = queryAllInRoots(sel, searchScope);
      for (const el of candidates) {
        if (isInsideLeftSearchList(el) || isInsideAboutTheCompany(el)) continue;
        if (
          el.getAttribute('href')?.includes('/life') &&
          el.closest?.('[id*="life"], [class*="life"], [class*="upsell"], [data-view-name*="upsell"], .jobs-company')
        ) {
          continue;
        }
        const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (
          txt &&
          txt.length >= 2 &&
          txt.length <= 80 &&
          !/^(follow|view page|learn more|company logo|see more|show more|\.{2,3}\s*more|life at\b|about\b)$/i.test(txt)
        ) {
          companyName = txt;
          break;
        }
      }
      if (companyName) break;
    }
  }
  // LinkedIn 2026 SDUI fallbacks when company name is unlinked plain text (e.g. "Stonor Search · London" or active card subtitle)
  if (!companyName) {
    for (const el of queryAllInRoots(
      '.job-details-jobs-unified-top-card__primary-description-container, .jobs-unified-top-card__primary-description',
      searchScope,
    )) {
      if (isInsideLeftSearchList(el)) continue;
      const lead = ((el.innerText || el.textContent || '').split(/[·•|\n]/)[0] || '')
        .replace(/\s+/g, ' ')
        .trim();
      if (
        lead.length >= 2 &&
        lead.length <= 64 &&
        lead !== jobTitle &&
        !/\b(?:ago|applicants|reposted|promoted|united kingdom|england|london|hybrid|remote|on-site)\b/i.test(
          lead,
        )
      ) {
        companyName = lead;
        break;
      }
    }
  }
  if (!companyName && jobId) {
    for (const sub of queryAllInRoots(
      `[data-job-id="${jobId}"] .artdeco-entity-lockup__subtitle, [data-occludable-job-id="${jobId}"] .artdeco-entity-lockup__subtitle, .jobs-search-results-list__list-item--active .artdeco-entity-lockup__subtitle`,
      document,
    )) {
      const txt = ((sub.innerText || sub.textContent || '').split('\n')[0] || '')
        .replace(/\s+/g, ' ')
        .trim();
      if (txt.length >= 2 && txt.length <= 64 && txt !== jobTitle) {
        companyName = txt;
        break;
      }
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

  const externalApplyCandidates = !hasEasyApplyBtn
    ? queryAllInRoots(
        'button.jobs-apply-button, a.jobs-apply-button, .jobs-apply-button--top-card button, .jobs-apply-button--top-card a, .jobs-s-apply button, .jobs-s-apply a, [data-live-test-job-apply-button], [data-view-name*="apply" i], button, a[href], [role="button"]',
        searchScope,
      )
    : [];
  const hasExternalApplyBtn = externalApplyCandidates.some((btn) => {
    if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') return false;
    if (isInsideLeftSearchList(btn) || isInsideAboutTheCompany(btn)) return false;
    if (
      btn.closest?.(
        '#search-reusables__filters-bar, .search-reusables__filter-pill-button, header, nav, aside, [role="dialog"], #rolecraft-ext-root, [class*="upsell"], [class*="premium"]',
      )
    ) {
      return false;
    }
    const rect = btn.getBoundingClientRect();
    if (rect.width < 36 || rect.height < 22) return false;
    const visTxt = (btn.innerText || btn.textContent || '').replace(/\s+/g, ' ').trim();
    const aria = (btn.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
    const combined = `${visTxt} ${aria}`;
    if (/\beasy\s+apply\b|\bfilter\b|\bsave\b|\bsaved\b|\bshare\b|\bfollow\b/i.test(combined)) {
      return false;
    }
    return (
      /^(?:apply|apply\s+now|apply\s+on\s+(?:company|employer)(?:\s+website|\s+site)?)$/i.test(
        visTxt,
      ) || /^apply\b/i.test(aria)
    );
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
    has_external_apply_button: hasExternalApplyBtn,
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
  if (!x || !y) return false;
  const target = { tabId };
  let attached = false;
  let dispatched = false;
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
    dispatched = true;
  } catch {
    // Ignore if DevTools is open
  } finally {
    if (attached) {
      await chrome.debugger.detach(target).catch(() => {});
    }
  }
  return dispatched;
}

let uploadOperationLock = false;

/**
 * Multi-Frame Company Career Website & Embedded ATS Scraper (runs in world: 'MAIN', allFrames: true).
 * Extracts Schema.org JobPosting JSON-LD, ATS headings, company metadata, and full Job Description
 * even when the JD or application form is hosted inside a cross-origin Greenhouse/Lever/Ashby/Workable iframe.
 */
function mainWorldScrapeCompanyCareerPage() {
  const host = (window.location.hostname || '').toLowerCase();
  const href = window.location.href || '';
  const isTopFrame = window === window.top;

  function detectAtsName(urlOrHost) {
    const s = String(urlOrHost || '').toLowerCase();
    if (s.includes('greenhouse.io') || document.querySelector('#grnhse_app, form#application_form, [action*="greenhouse"]')) return 'Greenhouse';
    if (s.includes('lever.co') || document.querySelector('.posting-headline, form[action*="lever.co"]')) return 'Lever';
    if (s.includes('ashbyhq.com') || document.querySelector('[class*="ashby-job-posting"]')) return 'Ashby';
    if (s.includes('myworkdayjobs.com') || s.includes('workday.com') || document.querySelector('[data-automation-id]')) return 'Workday';
    if (s.includes('workable.com') || document.querySelector('[data-ui="job-title"], [data-ui="application-form"]')) return 'Workable';
    if (s.includes('smartrecruiters.com')) return 'SmartRecruiters';
    if (s.includes('teamtailor.com')) return 'Teamtailor';
    if (s.includes('personio.')) return 'Personio';
    if (s.includes('pinpointhq.com')) return 'Pinpoint';
    if (s.includes('bamboohr.com')) return 'BambooHR';
    if (s.includes('recruitee.com')) return 'Recruitee';
    if (s.includes('rippling.com')) return 'Rippling';
    if (s.includes('icims.com')) return 'iCIMS';
    if (s.includes('taleo.net')) return 'Taleo';
    if (s.includes('successfactors.')) return 'SAP SuccessFactors';
    if (s.includes('breezy.hr')) return 'BreezyHR';
    if (s.includes('applytojob.com') || s.includes('jazzhr.com')) return 'JazzHR';
    if (s.includes('oleeo.com')) return 'Oleeo';
    if (s.includes('tribepad.com')) return 'Tribepad';
    return '';
  }

  function stripHtmlTags(raw) {
    if (!raw) return '';
    const tmp = document.createElement('div');
    tmp.innerHTML = String(raw);
    return (tmp.innerText || tmp.textContent || '').replace(/\s+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  let ldJob = null;
  const ldScripts = document.querySelectorAll('script[type="application/ld+json"]');
  for (const sc of ldScripts) {
    try {
      const parsed = JSON.parse(sc.textContent || '');
      const queue = Array.isArray(parsed) ? [...parsed] : [parsed];
      while (queue.length > 0) {
        const item = queue.shift();
        if (!item || typeof item !== 'object') continue;
        const t = item['@type'];
        if (t === 'JobPosting' || (Array.isArray(t) && t.includes('JobPosting'))) {
          ldJob = item;
          break;
        }
        if (Array.isArray(item['@graph'])) queue.push(...item['@graph']);
      }
      if (ldJob) break;
    } catch {
      // Ignore malformed JSON-LD
    }
  }

  let jobTitle = '';
  let companyName = '';
  let location = '';
  let salary = '';
  let workMode = '';
  let jdText = '';

  if (ldJob) {
    jobTitle = String(ldJob.title || ldJob.name || '').trim();
    if (typeof ldJob.hiringOrganization === 'string') {
      companyName = ldJob.hiringOrganization.trim();
    } else if (ldJob.hiringOrganization?.name) {
      companyName = String(ldJob.hiringOrganization.name).trim();
    }
    const locObj = Array.isArray(ldJob.jobLocation) ? ldJob.jobLocation[0] : ldJob.jobLocation;
    const addr = locObj?.address;
    if (typeof addr === 'string') {
      location = addr.trim();
    } else if (addr && typeof addr === 'object') {
      location = [addr.addressLocality, addr.addressRegion, addr.addressCountry?.name || addr.addressCountry]
        .filter((x) => typeof x === 'string' && x.trim())
        .join(', ');
    }
    if (String(ldJob.jobLocationType || '').toUpperCase().includes('TELECOMMUTE')) {
      workMode = 'Remote';
    }
    if (ldJob.description) {
      jdText = stripHtmlTags(ldJob.description);
    }
  }

  if (!jobTitle) {
    const titleSelectors = [
      '[data-automation-id="jobPostingHeader"]',
      '[data-ui="job-title"]',
      '.posting-headline h2',
      '.app-title',
      'h1.job-title',
      '[class*="job-title"] h1',
      '[class*="JobTitle"]',
      'main h1',
      'article h1',
      'h1',
    ];
    for (const sel of titleSelectors) {
      const el = document.querySelector(sel);
      const t = (el?.innerText || el?.textContent || '').replace(/\s+/g, ' ').trim();
      if (t && t.length >= 3 && t.length <= 130 && !/^(?:careers|jobs|join us|open roles|apply)$/i.test(t)) {
        jobTitle = t;
        break;
      }
    }
  }

  if (!companyName) {
    const ogSite = document.querySelector('meta[property="og:site_name"]')?.getAttribute('content')?.trim();
    const ghCompany = document.querySelector('.company-name')?.textContent?.replace(/^at\s+/i, '').trim();
    if (ghCompany && ghCompany.length <= 80) {
      companyName = ghCompany;
    } else if (ogSite && !/greenhouse|lever|ashby|workday|workable|smartrecruiters|teamtailor|personio|bamboohr/i.test(ogSite)) {
      companyName = ogSite;
    } else {
      const pathParts = window.location.pathname.split('/').filter(Boolean);
      if (
        /greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|pinpointhq\.com|recruitee\.com/i.test(host) &&
        pathParts[0] &&
        !/^(?:embed|job_app|jobs|careers|j)$/i.test(pathParts[0])
      ) {
        companyName = pathParts[0]
          .replace(/[-_]+/g, ' ')
          .replace(/\b\w/g, (c) => c.toUpperCase());
      } else {
        const urlFor = new URLSearchParams(window.location.search).get('for');
        if (urlFor) {
          companyName = urlFor.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
        } else {
          const cleanHost = host
            .replace(/^(?:www|careers|jobs|apply|join|work|talent)\./i, '')
            .split('.')[0];
          if (cleanHost && !/greenhouse|lever|ashby|workday|workable|localhost|127/i.test(cleanHost)) {
            companyName = cleanHost.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
          }
        }
      }
    }
  }

  if (companyName) {
    const cleanedBrand = companyName
      .replace(/^(?:careers?|jobs?|working|work|life|join\s+us)\s+at\s+/i, '')
      .replace(/\s+(?:careers|career\s+portal|jobs|job\s+board|talent\s+community)$/i, '')
      .trim();
    if (cleanedBrand && !/^(?:careers?|jobs?)$/i.test(cleanedBrand)) {
      companyName = cleanedBrand;
    }
  }

  if (!location) {
    const locEl = document.querySelector(
      '[data-automation-id="locations"], [data-ui="job-location"], .posting-categories .location, .location, [class*="job-location"], [class*="JobLocation"]',
    );
    const lt = (locEl?.innerText || locEl?.textContent || '').replace(/\s+/g, ' ').trim();
    if (lt && lt.length <= 90) location = lt;
  }

  if (!jdText || jdText.length < 160) {
    const jdSelectors = [
      '[data-automation-id="jobPostingDescription"]',
      '[data-ui="job-description"]',
      '#content .section-wrapper',
      '#grnhse_app',
      '#job_description',
      '.job-description',
      '[class*="job-description"]',
      '[class*="JobDescription"]',
      '[class*="posting-description"]',
      'article',
      'main',
    ];
    for (const sel of jdSelectors) {
      const el = document.querySelector(sel);
      const txt = (el?.innerText || '').replace(/\n{3,}/g, '\n\n').trim();
      if (txt && txt.length > jdText.length && txt.length >= 140) {
        jdText = txt.slice(0, 14000);
        if (jdText.length >= 350) break;
      }
    }
  }

  if (!jdText || jdText.length < 120) {
    jdText = (document.body?.innerText || '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 12000);
  }

  if (!salary) {
    const salMatch = jdText.match(
      /\b(?:£|\$|€)\s*\d[\d,.]*\s*[kK]?(?:\s*[-–—to]+\s*(?:£|\$|€)?\s*\d[\d,.]*\s*[kK]?)?(?:\s*(?:per\s+(?:annum|year)|p\.?a\.?|\/yr))?/i,
    );
    if (salMatch) salary = salMatch[0].replace(/\s+/g, ' ').trim();
  }
  if (!workMode) {
    const low = `${location} ${jdText.slice(0, 1500)}`.toLowerCase();
    workMode = /\bhybrid\b/.test(low)
      ? 'Hybrid'
      : /\bremote\b/.test(low)
        ? 'Remote'
        : /\bon[- ]site\b/.test(low)
          ? 'On-site'
          : 'Unspecified';
  }

  const fileInputCount = document.querySelectorAll('input[type="file"]').length;
  const formInputCount = document.querySelectorAll(
    'form input:not([type="hidden"]), form textarea, form select, input[name*="email" i], input[autocomplete*="email" i], input[type="file"]',
  ).length;

  return {
    is_top_frame: isTopFrame,
    frame_url: href,
    ats_platform: detectAtsName(href),
    has_ld_job_posting: Boolean(ldJob),
    job_title: jobTitle,
    company_name: companyName,
    location,
    salary_indication: salary,
    work_mode: workMode,
    job_description: jdText,
    file_input_count: fileInputCount,
    form_input_count: formInputCount,
  };
}

/**
 * Multi-Frame & Shadow-DOM Piercing Company Career Website Auto-Filler (runs in world: 'MAIN', allFrames: true).
 * - Silently attaches Tailored CV PDF & Cover Letter PDF in memory via File + DataTransfer (0 disk downloads, 0 Adobe popups!)
 * - Fills React/Vue/Angular/Workday/Greenhouse/Lever/Ashby/Workable/Teamtailor/Personio fields
 * - Respects CAPTCHA / human-verification widgets strictly (never clicks or bypasses CAPTCHAs)
 */
function mainWorldCompanySiteAutofill(opts) {
  const {
    pdfBase64,
    pdfFilename,
    coverLetterPdfBase64,
    coverLetterFilename,
    fields,
    questionAnswers,
    customQa,
    profileContext,
    attemptedQuestionKeys,
    coverLetter,
    openFormIfClosed,
    forceReattachFiles,
  } = opts || {};

  const isTopFrame = window === window.top;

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
            // Cross-origin iframe is handled directly by allFrames: true!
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

  // Strict Anti-CAPTCHA Compliance: detect visible CAPTCHA so auto-pilot pauses and lets the human complete it.
  function detectVisibleCaptcha() {
    const captchaNodes = queryAllDeep(
      'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare.com"], .g-recaptcha, .h-captcha, .cf-turnstile, altcha-widget',
    );
    return captchaNodes.some((el) => isVisible(el));
  }

  function detectSubmissionConfirmation() {
    const bodyTxt = (document.body?.innerText || '').slice(0, 5000).toLowerCase();
    if (
      bodyTxt.includes('thank you for applying') ||
      bodyTxt.includes('thanks for applying') ||
      bodyTxt.includes('your application has been submitted') ||
      bodyTxt.includes('application has been received') ||
      bodyTxt.includes('we have received your application') ||
      bodyTxt.includes('application submitted successfully')
    ) {
      // Ensure no active unsubmitted email/file input remains visible in the main form
      const visibleEmail = queryAllDeep('input[type="email"], input[name*="email" i]').some((i) => isVisible(i));
      if (!visibleEmail) return true;
    }
    return false;
  }

  if (detectSubmissionConfirmation()) {
    return {
      state: 'application_sent_confirmed',
      isTopFrame,
      hasCaptcha: false,
      resumeUploaded: false,
      coverLetterUploaded: false,
      filledCount: 0,
      unansweredQuestions: [],
    };
  }

  const hasCaptcha = detectVisibleCaptcha();

  function getControlMetaText(ctrl) {
    if (!ctrl) return { rawLabel: '', fullMeta: '' };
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
    const wrapper =
      ctrl.closest?.('label') ||
      ctrl.closest?.(
        '.select__container, .select, [class*="select__container" i], [class*="select-container" i], .field, .form-field, .form-group, .application-question, [data-automation-id*="formField"], [data-qa], [data-ui], [data-testid], [class*="field"], [class*="Field"], [class*="question"]',
      );
    let wrapperLabel =
      wrapper?.querySelector?.('label, .label, [class*="select__label" i], [class*="label"], [class*="Label"], legend')?.textContent ||
      (ctrl.closest?.('label')?.textContent || '');
    if (!lblText && !wrapperLabel) {
      for (
        let d = 0, p = ctrl.parentElement;
        d < 7 && p && p !== document.body && p.tagName !== 'FORM';
        d++, p = p.parentElement
      ) {
        const peerControls = p.querySelectorAll?.(
          'input:not([type="hidden"]), select, textarea, button[aria-haspopup="listbox"]',
        );
        if (peerControls && peerControls.length > 2) break;
        const foundLbl = p.querySelector?.('label, legend, [class*="label" i]')?.textContent || '';
        if (foundLbl.trim()) {
          wrapperLabel = foundLbl;
          break;
        }
      }
    }

    const rawLabel = (
      lblText ||
      wrapperLabel ||
      ctrl.getAttribute?.('aria-label') ||
      ctrl.getAttribute?.('placeholder') ||
      ''
    )
      .replace(/\s+/g, ' ')
      .trim();

    const attrs = [
      rawLabel,
      ctrl.getAttribute?.('name') || '',
      ctrl.id || '',
      ctrl.getAttribute?.('autocomplete') || '',
      ctrl.getAttribute?.('placeholder') || '',
      ctrl.getAttribute?.('aria-label') || '',
      ctrl.getAttribute?.('data-qa') || '',
      ctrl.getAttribute?.('data-automation-id') || '',
      ctrl.getAttribute?.('data-testid') || '',
      ctrl.getAttribute?.('data-ui') || '',
    ]
      .join(' ')
      .replace(/\s+/g, ' ')
      .toLowerCase();

    return { rawLabel, fullMeta: attrs };
  }

  // Count form controls in this frame
  const allFileInputs = queryAllDeep('input[type="file"]');
  const allTextControls = queryAllDeep(
    'input:not([type="hidden"]):not([type="file"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"]):not([type="button"]):not([type="reset"]), textarea',
  );
  const allSelects = queryAllDeep('select');

  // filter out site-wide header search/newsletter inputs when counting application form inputs
  const appCandidateControls = allTextControls.filter((c) => {
    if (c.disabled || c.readOnly) return false;
    const { fullMeta } = getControlMetaText(c);
    if (/\b(search|query|newsletter|subscribe|cookie)\b/.test(fullMeta) && !c.closest('form[action*="apply" i], form[id*="app" i]')) {
      return false;
    }
    return isVisible(c);
  });

  // Step 1: If no form controls or file inputs exist yet, click an on-page "Apply" / "Apply for this job" reveal button/tab
  if (
    openFormIfClosed &&
    allFileInputs.length === 0 &&
    appCandidateControls.length === 0
  ) {
    const hasEmbeddedAtsIframe = Array.from(document.querySelectorAll('iframe')).some((ifr) =>
      /greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|smartrecruiters\.com|personio\.|pinpointhq\.com|bamboohr\.com|recruitee\.com/i.test(
        ifr.src || '',
      ),
    );
    if (!hasEmbeddedAtsIframe) {
      const clickables = queryAllDeep('button, a[href], [role="tab"], [role="button"]');
      for (const btn of clickables) {
        if (!isVisible(btn)) continue;
        const txt = (btn.innerText || btn.textContent || btn.getAttribute('aria-label') || '')
          .replace(/\s+/g, ' ')
          .trim();
        if (!txt || txt.length > 48) continue;
        if (/linkedin|indeed|glassdoor|facebook|share|email this|save job|sign in|log in/i.test(txt)) continue;
        if (
          /^(?:apply|apply now|apply for this (?:job|role|position)|apply online|start application|submit application|application)$/i.test(
            txt,
          )
        ) {
          btn.click();
          return {
            state: 'opened_apply_form',
            isTopFrame,
            hasCaptcha,
            clickedButtonText: txt,
            resumeUploaded: false,
            coverLetterUploaded: false,
            filledCount: 0,
            unansweredQuestions: [],
          };
        }
      }
    }
  }

  function decodeBase64ToBytes(b64) {
    const binary = window.atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  // Step 2: Silent In-Memory PDF Attachment (Resume + Cover Letter) via File + DataTransfer — ZERO disk downloads!
  let resumeUploaded = false;
  let resumeByteSize = 0;
  let pdfHeaderVerified = false;
  let coverLetterUploaded = false;

  if (allFileInputs.length > 0 && pdfBase64) {
    const resumeInputs = [];
    const coverInputs = [];

    for (const fi of allFileInputs) {
      if (fi.disabled) continue;
      const accept = (fi.getAttribute('accept') || '').toLowerCase();
      if (accept.startsWith('image/') && !accept.includes('pdf')) continue;
      const { fullMeta } = getControlMetaText(fi);
      const containerTxt = (
        fi.closest?.(
          '.field, .form-field, .form-group, [data-qa], [data-ui], [data-testid], [data-automation-id], section, div',
        )?.textContent || ''
      )
        .slice(0, 260)
        .toLowerCase();
      const combined = `${fullMeta} ${containerTxt}`;
      if (/\b(avatar|profile[\s_-]*photo|headshot|logo)\b/.test(combined)) continue;

      const isCover =
        /\b(cover[\s_-]*letter|motivational|supporting[\s_-]*doc|additional[\s_-]*(?:doc|file|attachment))\b/.test(
          combined,
        ) && !/\b(resume|cv|curriculum)\b/.test(fullMeta);

      if (isCover) {
        coverInputs.push(fi);
      } else {
        resumeInputs.push(fi);
      }
    }

    const attachPdfToInput = (fileInput, b64, fname) => {
      if (!fileInput || !b64 || !fname) {
        return { attached: false, byteSize: 0, headerVerified: false };
      }
      const sig = `${fname}:${b64.length}`;
      if (
        !forceReattachFiles &&
        fileInput.dataset.rcAttachedSig === sig &&
        fileInput.files?.length > 0 &&
        fileInput.files[0].size >= 900
      ) {
        return {
          attached: true,
          byteSize: fileInput.files[0].size,
          headerVerified: true,
        };
      }
      try {
        const bytes = decodeBase64ToBytes(b64);
        const headerStr = String.fromCharCode(...bytes.slice(0, 7));
        const trailerSlice = bytes.slice(Math.max(0, bytes.length - 48));
        const trailerStr = String.fromCharCode(...trailerSlice);
        const headerOk =
          bytes.length >= 900 && headerStr === '%PDF-1.' && trailerStr.includes('%%EOF');
        if (!headerOk) {
          return { attached: false, byteSize: bytes.length, headerVerified: false };
        }
        const file = new window.File([bytes], fname, {
          type: 'application/pdf',
          lastModified: Date.now(),
        });
        const dt = new window.DataTransfer();
        dt.items.add(file);
        if (fileInput._valueTracker && typeof fileInput._valueTracker.setValue === 'function') {
          try {
            fileInput._valueTracker.setValue('');
          } catch {
            // Ignore React value tracker reset
          }
        }
        const filesDesc = Object.getOwnPropertyDescriptor(
          window.HTMLInputElement.prototype,
          'files',
        );
        if (filesDesc && filesDesc.set) {
          filesDesc.set.call(fileInput, dt.files);
        } else {
          fileInput.files = dt.files;
        }
        fileInput.dataset.rcAttachedSig = sig;
        fileInput.dispatchEvent(new window.Event('input', { bubbles: true, composed: true }));
        fileInput.dispatchEvent(new window.Event('change', { bubbles: true, composed: true }));

        let verifiedOnInput =
          Boolean(fileInput.files) &&
          fileInput.files.length >= 1 &&
          fileInput.files[0].size === bytes.length &&
          fileInput.files[0].type === 'application/pdf';

        // Automatic DragEvent('drop') fallback for custom React/Vue dropzone components
        const dropzone = fileInput.closest?.(
          '[data-testid*="dropzone" i], [data-qa*="dropzone" i], [class*="dropzone" i], [class*="file-drop" i]',
        );
        if (!verifiedOnInput && dropzone) {
          try {
            dropzone.dispatchEvent(
              new window.DragEvent('dragenter', {
                bubbles: true,
                cancelable: true,
                dataTransfer: dt,
              }),
            );
            dropzone.dispatchEvent(
              new window.DragEvent('dragover', {
                bubbles: true,
                cancelable: true,
                dataTransfer: dt,
              }),
            );
            dropzone.dispatchEvent(
              new window.DragEvent('drop', {
                bubbles: true,
                cancelable: true,
                dataTransfer: dt,
              }),
            );
            verifiedOnInput = true;
          } catch {
            // Ignore dropzone event fallback error
          }
        }

        return {
          attached: verifiedOnInput,
          byteSize: bytes.length,
          headerVerified: headerOk,
        };
      } catch {
        return { attached: false, byteSize: 0, headerVerified: false };
      }
    };

    if (resumeInputs.length > 0) {
      const resAttach = attachPdfToInput(
        resumeInputs[0],
        pdfBase64,
        pdfFilename || 'Tailored_CV.pdf',
      );
      resumeUploaded = resAttach.attached;
      resumeByteSize = resAttach.byteSize;
      pdfHeaderVerified = resAttach.headerVerified;
    }
    if (coverInputs.length > 0 && coverLetterPdfBase64) {
      const covAttach = attachPdfToInput(
        coverInputs[0],
        coverLetterPdfBase64,
        coverLetterFilename || 'Tailored_CoverLetter.pdf',
      );
      coverLetterUploaded = covAttach.attached;
    }
  }

  // Step 3: Fill Text Inputs, Textareas, Selects, Radio Groups & Required Consent Checkboxes
  const normQuestionKey = (s) =>
    String(s || '')
      .replace(/\brequired\b|\*/gi, ' ')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();

  function findMatchingQaAnswer(rawLabel) {
    const labelKey = normQuestionKey(rawLabel);
    if (!labelKey || labelKey.length < 3) return null;
    const allQa = [
      ...(Array.isArray(questionAnswers) ? questionAnswers : []),
      ...(Array.isArray(customQa) ? customQa : []),
    ];
    for (const qa of allQa) {
      if (!qa || qa.answer === undefined || qa.answer === null || String(qa.answer).trim() === '') continue;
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

  const setNative = (el, val) => {
    if (!el || val === undefined || val === null || String(val).trim() === '') return false;
    const strVal = String(val);
    if (el.value === strVal) return false;
    const proto =
      el.tagName === 'TEXTAREA'
        ? window.HTMLTextAreaElement.prototype
        : el.tagName === 'SELECT'
          ? window.HTMLSelectElement.prototype
          : window.HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    try {
      el.dispatchEvent(new window.Event('focus', { bubbles: true }));
    } catch {
      // Ignore
    }
    if (desc && desc.set) desc.set.call(el, strVal);
    else el.value = strVal;
    el.dispatchEvent(new window.Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new window.Event('change', { bubbles: true, composed: true }));
    el.dispatchEvent(new window.Event('blur', { bubbles: true, composed: true }));
    return true;
  };

  let filledCount = 0;
  const f = fields || {};
  const attemptedSet = new Set(Array.isArray(attemptedQuestionKeys) ? attemptedQuestionKeys : []);
  const unansweredQuestions = [];

  const withoutSponsorshipRe =
    /\bwithout\s+(?:requiring\s+|needing\s+|the\s+need\s+for\s+|any\s+|employer\s+|company\s+)?(?:visa\s+|work\s+permit\s+|immigration\s+|employment\s+)?sponsorship\b/i;
  const visaSponsorshipNoQRe =
    /\b(?:will\s+you\s+now\s+or\s+in\s+the\s+future\s+(?:require|need)|do\s+you\s+now\s+or\s+(?:will\s+you\s+)?in\s+the\s+future\s+(?:require|need)|now\s+or\s+in\s+the\s+future\s+(?:require|need)|(?:require|need|requiring|needing|seek(?:ing)?|request(?:ing)?)\s+(?:any\s+|current\s+or\s+future\s+|future\s+)?(?:immigration\s+|employment\s+|employer\s+|company\s+|work\s+|uk\s+|us\s+)?(?:visa\s+|work\s+permit\s+)?sponsorship|visa\s+sponsorship|sponsorship\s+(?:to\s+work|for\s+employment|for\s+a?\s*(?:work\s+)?visa|required|needed|now\s+or\s+in\s+the\s+future)|future\s+sponsorship|sponsor\s+your\s+(?:work\s+)?visa)\b/i;
  const isVisaSponsorshipNoQ = (txt) =>
    visaSponsorshipNoQRe.test(String(txt || '')) && !withoutSponsorshipRe.test(String(txt || ''));
  const sponsorshipNoOptRe =
    /^(?:no\b|no[,\s.—:-]|i\s+do\s+not\s+(?:require|need)\b|i\s+will\s+not\s+(?:require|need)\b|do\s+not\s+(?:require|need)\s+(?:visa\s+)?sponsorship\b|not\s+required\b|no\s+(?:visa\s+)?sponsorship\b)/i;

  for (const ctrl of allTextControls) {
    if (ctrl.disabled || ctrl.readOnly) continue;
    if (
      ctrl.getAttribute('role') === 'combobox' ||
      ctrl.classList?.contains('select__input') ||
      ctrl.closest?.('.select__control, .select-shell')
    ) {
      continue;
    }
    if (!isVisible(ctrl)) continue;
    const { rawLabel, fullMeta } = getControlMetaText(ctrl);
    if (/\b(search|query|newsletter|subscribe|promo|coupon)\b/.test(fullMeta) && !ctrl.closest('form')) {
      continue;
    }

    const isNumberInput =
      ctrl.type === 'number' ||
      ctrl.getAttribute('inputmode') === 'numeric' ||
      ctrl.getAttribute('inputmode') === 'decimal';

    const curVal = String(ctrl.value || '').trim();

    if (!isNumberInput && isVisaSponsorshipNoQ(rawLabel || fullMeta)) {
      if (!/^no\b/i.test(curVal) && setNative(ctrl, 'No')) {
        filledCount++;
      }
      continue;
    }

    // Cover letter textarea can always be populated if empty
    if (
      ctrl.tagName === 'TEXTAREA' &&
      /\b(cover[\s_-]*letter|additional[\s_-]*info|comments|note[\s_-]*to[\s_-]*hiring|pitch)\b/.test(fullMeta)
    ) {
      if (!curVal && coverLetter && setNative(ctrl, coverLetter)) {
        filledCount++;
      }
      continue;
    }

    // Check QA bank first
    const qaAns = findMatchingQaAnswer(rawLabel || fullMeta);
    if (qaAns && !curVal) {
      const valToSet = isNumberInput
        ? (qaAns.replace(/,/g, '').match(/\d+(?:\.\d+)?/) || ['0'])[0]
        : qaAns;
      if (setNative(ctrl, valToSet)) filledCount++;
      continue;
    }

    if (curVal.length > 0) continue;

    let matchedStandard = false;
    if (/\b(first[\s_-]*name|given[\s_-]*name|forename|legalnamesection_firstname)\b/.test(fullMeta)) {
      matchedStandard = setNative(ctrl, f.first_name);
    } else if (/\b(last[\s_-]*name|family[\s_-]*name|surname|legalnamesection_lastname)\b/.test(fullMeta)) {
      matchedStandard = setNative(ctrl, f.last_name);
    } else if (/\b(preferred[\s_-]*name)\b/.test(fullMeta)) {
      matchedStandard = setNative(ctrl, f.first_name);
    } else if (
      (/\b(full[\s_-]*name|your[\s_-]*name|candidate[\s._-]*name)\b/.test(fullMeta) ||
        normQuestionKey(rawLabel) === 'name' ||
        ctrl.getAttribute('name') === 'name') &&
      !/\b(company|employer|organization|org|school|university|reference|referee)\b/.test(fullMeta)
    ) {
      matchedStandard = setNative(ctrl, f.full_name || `${f.first_name || ''} ${f.last_name || ''}`.trim());
    } else if (ctrl.type === 'email' || /\b(email|e-mail)\b/.test(fullMeta)) {
      matchedStandard = setNative(ctrl, f.email);
    } else if (ctrl.type === 'tel' || /\b(phone|mobile|telephone|cell)\b/.test(fullMeta)) {
      matchedStandard = setNative(ctrl, f.phone);
    } else if (/\b(linkedin)\b/.test(fullMeta)) {
      matchedStandard = setNative(ctrl, f.linkedin);
    } else if (/\b(github)\b/.test(fullMeta)) {
      matchedStandard = setNative(ctrl, f.github || f.portfolio || f.website);
    } else if (/\b(portfolio|website|personal[\s_-]*url|blog)\b/.test(fullMeta)) {
      matchedStandard = setNative(ctrl, f.portfolio || f.website || f.linkedin);
    } else if (
      /\b(current[\s_-]*company|current[\s_-]*employer|most[\s_-]*recent[\s_-]*(?:company|employer)|organization)\b/.test(
        fullMeta,
      ) ||
      ctrl.getAttribute('name') === 'org'
    ) {
      matchedStandard = setNative(ctrl, f.current_company || profileContext?.recentCompany);
    } else if (
      /\b(current[\s_-]*(?:title|role|job)|most[\s_-]*recent[\s_-]*(?:title|role)|headline)\b/.test(fullMeta)
    ) {
      matchedStandard = setNative(
        ctrl,
        f.current_title || profileContext?.recentRoleTitle || f.headline,
      );
    } else if (/\b(city|town|location|where[\s_-]*are[\s_-]*you[\s_-]*based|address[\s_-]*line)\b/.test(fullMeta)) {
      matchedStandard = setNative(ctrl, f.location);
    } else if (normQuestionKey(rawLabel) === 'country') {
      matchedStandard = setNative(
        ctrl,
        /uk|united kingdom|london|england|scotland|wales/i.test(String(f.location || 'United Kingdom'))
          ? 'United Kingdom'
          : f.location,
      );
    } else if (/\b(salary|compensation|remuneration|desired[\s_-]*pay|expected[\s_-]*pay|ote)\b/.test(fullMeta)) {
      const rawSal = String(f.salary_expectations || '').trim();
      const kMatch = rawSal.replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*k\b/i);
      const salDigits = kMatch
        ? String(Math.round(parseFloat(kMatch[1]) * 1000))
        : (rawSal.replace(/,/g, '').match(/\d+/) || [''])[0];
      const salVal = isNumberInput ? salDigits || '45000' : rawSal || 'Competitive';
      matchedStandard = setNative(ctrl, salVal);
    } else if (/\b(notice[\s_-]*period|when[\s_-]*can[\s_-]*you[\s_-]*start|earliest[\s_-]*start|availability)\b/.test(fullMeta)) {
      const rawNotice = String(f.notice_period || '4 weeks').trim();
      const noticeVal = isNumberInput ? (rawNotice.match(/\d+/) || ['4'])[0] : rawNotice;
      matchedStandard = setNative(ctrl, noticeVal);
    } else if (/\b(how[\s_-]*many[\s_-]*years|years[\s_-]*of[\s_-]*experience)\b/.test(fullMeta)) {
      const digits = (String(f.years_of_experience || '5').match(/\d+/) || ['5'])[0];
      matchedStandard = setNative(ctrl, digits);
    } else if (/\b(how[\s_-]*did[\s_-]*you[\s_-]*hear|referral[\s_-]*source)\b/.test(fullMeta)) {
      matchedStandard = setNative(ctrl, 'Company Careers Website');
    }

    if (matchedStandard) {
      filledCount++;
      continue;
    }

    // Queue custom screening question for Master-CV / Gemini AI solver
    const qLabel = rawLabel || ctrl.getAttribute('placeholder') || '';
    const qKey = normQuestionKey(qLabel);
    const isReq =
      ctrl.required ||
      ctrl.getAttribute('aria-required') === 'true' ||
      /\*/.test(rawLabel) ||
      ctrl.tagName === 'TEXTAREA';
    if (qKey.length >= 4 && isReq && !attemptedSet.has(qKey)) {
      unansweredQuestions.push({
        key: qKey,
        question: qLabel,
        kind: isNumberInput ? 'number' : ctrl.tagName === 'TEXTAREA' ? 'textarea' : 'text',
        options: [],
      });
    }
  }

  // Step 4: Fill <select> Dropdowns
  for (const sel of allSelects) {
    if (sel.disabled || !isVisible(sel)) continue;
    const { rawLabel, fullMeta } = getControlMetaText(sel);
    const isSponsorNo = isVisaSponsorshipNoQ(rawLabel || fullMeta);
    const curVal = String(sel.value || '').trim();
    const curOptText = (sel.options?.[sel.selectedIndex]?.textContent || '').trim();
    if (
      curVal &&
      !/^select\b|^choose\b|^please\b|^--|^none$/i.test(curOptText) &&
      !(isSponsorNo && !sponsorshipNoOptRe.test(curOptText))
    ) {
      continue;
    }

    const optsList = Array.from(sel.options || []).filter(
      (o) => o.value && !/^select\b|^choose\b|^please\b|^--/i.test((o.textContent || '').trim()),
    );
    if (optsList.length === 0) continue;

    let chosen = null;
    if (isSponsorNo) {
      chosen =
        optsList.find((o) => sponsorshipNoOptRe.test((o.textContent || '').trim())) ||
        optsList.find((o) => /^no\b/i.test((o.value || '').trim())) ||
        null;
    }

    const qaAns = !chosen ? findMatchingQaAnswer(rawLabel || fullMeta) : null;
    if (!chosen && qaAns) {
      const ansKey = normQuestionKey(qaAns);
      chosen =
        optsList.find((o) => normQuestionKey(o.textContent) === ansKey || normQuestionKey(o.value) === ansKey) ||
        (ansKey === 'no'
          ? optsList.find((o) => sponsorshipNoOptRe.test((o.textContent || '').trim()))
          : ansKey === 'yes'
            ? optsList.find((o) => /^yes\b/i.test((o.textContent || '').trim()))
            : ansKey.length >= 4
              ? optsList.find((o) => {
                  const ok = normQuestionKey(o.textContent);
                  return ok && (ok.includes(ansKey) || ansKey.includes(ok));
                })
              : null) ||
        null;
    }

    const deiDeclineOptRe =
      /\b(prefer\s+not\s+to\s*(?:say|answer|disclose|respond|share|state)?|don['’]?t\s+wish\s+to\s*(?:answer|say|disclose|respond|self[- ]identify)?|do\s+not\s+wish\s+to\s*(?:answer|say|disclose|respond|self[- ]identify)?|wish\s+not\s+to\s*(?:answer|say|disclose)|decline\s+to\s*(?:answer|state|self[- ]identify|disclose|respond)?|choose\s+not\s+to\s*(?:disclose|answer|say|self[- ]identify)|rather\s+not\s+(?:say|answer|disclose)|not\s+disclosed|i\s+prefer\s+not)\b/i;
    const deiNoFirstQRe =
      /\b(consider\s+yourself\s+disabled|disabled|disabilit(?:y|ies)|physical\s+or\s+mental\s+impairment|long[- ]term\s+(?:health|illness|condition)|neurodivergen(?:t|ce)|reasonable\s+adjustment|need.*accommodation|require.*accommodation|veteran|protected\s+veteran|armed\s+forces|military\s+service|caring\s+responsibilit(?:y|ies)|free\s+school\s+meals)\b/i;
    const deiDeclineFirstQRe =
      /\b(gender|sex\s+at\s+birth|biological\s+sex|pronouns?|transgender|cisgender|non[- ]binary|race|racial|ethnic(?:ity)?|hispanic|latino|sexual\s+orientation|sexuality|lgbt[qia+]*|how\s+old\s+are\s+you|age\s+(?:group|bracket|band|range|category)|what\s+is\s+your\s+age|your\s+age\b|religion|religious|faith|belief|marital\s+status|civil\s+partnership|socio[- ]?economic|type\s+of\s+school|parent(?:s|al)?\s+(?:occupation|education|qualification|attend.*university)|first[- ]generation|household\s+earner|national\s+origin)\b/i;

    if (!chosen) {
      if (deiNoFirstQRe.test(fullMeta)) {
        chosen =
          optsList.find((o) =>
            /^no\b|^no,\s+i\s+(?:do\s+not|don['’]?t)|^i\s+am\s+not\s+(?:a\s+)?(?:protected\s+)?veteran/i.test(
              (o.textContent || '').trim(),
            ),
          ) ||
          optsList.find((o) => deiDeclineOptRe.test(o.textContent || '')) ||
          null;
      } else if (
        deiDeclineFirstQRe.test(fullMeta) &&
        !/\b(?:at\s+least\s+18|18\s+years\s+(?:of\s+age|or\s+older)|over\s+18|legal\s+working\s+age)\b/i.test(
          fullMeta,
        )
      ) {
        chosen =
          optsList.find((o) => deiDeclineOptRe.test(o.textContent || '')) ||
          optsList.find((o) => /^no\b/i.test((o.textContent || '').trim())) ||
          null;
      } else if (/\bcountry[\s_-]*code|phone[\s_-]*code\b/.test(fullMeta) && String(f.phone || '').startsWith('+44')) {
        chosen = optsList.find((o) => /united kingdom|\+44|\buk\b/i.test(o.textContent || '')) || null;
      } else if (/\bcountry\b/.test(fullMeta)) {
        chosen = optsList.find((o) => /united kingdom|\buk\b|great britain/i.test(o.textContent || '')) || null;
      } else if (/\b(authorized|legally|right to work|eligible to work|work permit)\b/.test(fullMeta)) {
        chosen =
          optsList.find((o) => /^yes\b|authorized|citizen|right to work/i.test((o.textContent || '').trim())) || null;
      } else if (/\b(how did you hear|source)\b/.test(fullMeta)) {
        chosen =
          optsList.find((o) => /company website|careers page|direct|website|other/i.test(o.textContent || '')) ||
          optsList[0];
      } else if (/\b(english|language|proficiency)\b/.test(fullMeta)) {
        chosen =
          optsList.find((o) => /native|fluent|bilingual|professional|^yes\b/i.test(o.textContent || '')) || null;
      } else if (/\b(hybrid|on-site|onsite|commute|relocate|background check)\b/.test(fullMeta)) {
        chosen = optsList.find((o) => /^yes\b/i.test((o.textContent || '').trim())) || null;
      }
    }

    if (chosen && setNative(sel, chosen.value)) {
      filledCount++;
    } else if (!chosen) {
      const qLabel = rawLabel || fullMeta;
      const qKey = normQuestionKey(qLabel);
      if (qKey.length >= 4 && !attemptedSet.has(qKey)) {
        unansweredQuestions.push({
          key: qKey,
          question: qLabel,
          kind: 'select',
          options: optsList.map((o) => (o.textContent || '').trim()).filter(Boolean).slice(0, 20),
        });
      }
    }
  }

  // Step 5: Fill Radio Groups (both <fieldset> and name-grouped radios used by Greenhouse/Lever/Ashby)
  const allRadios = queryAllDeep('input[type="radio"]');
  const radioGroups = new Map();
  for (const r of allRadios) {
    if (r.disabled || !isVisible(r)) continue;
    const key = r.name || r.closest('fieldset, [role="radiogroup"]')?.id || `rg_${radioGroups.size}`;
    if (!radioGroups.has(key)) radioGroups.set(key, []);
    radioGroups.get(key).push(r);
  }

  const deiDeclineRadioOptRe =
    /\b(prefer\s+not\s+to\s*(?:say|answer|disclose|respond|share|state)?|don['’]?t\s+wish\s+to\s*(?:answer|say|disclose|respond|self[- ]identify)?|do\s+not\s+wish\s+to\s*(?:answer|say|disclose|respond|self[- ]identify)?|decline\s+to\s*(?:answer|state|self[- ]identify|disclose)?|choose\s+not\s+to\s*(?:disclose|answer|say)|rather\s+not\s+say)\b/i;
  const deiNoFirstRadioQRe =
    /\b(consider\s+yourself\s+disabled|disabled|disabilit(?:y|ies)|physical\s+or\s+mental\s+impairment|long[- ]term\s+(?:health|illness|condition)|neurodivergen(?:t|ce)|reasonable\s+adjustment|need.*accommodation|veteran|protected\s+veteran|armed\s+forces|military\s+service|caring\s+responsibilit(?:y|ies)|free\s+school\s+meals)\b/i;
  const deiDeclineFirstRadioQRe =
    /\b(gender|sex\s+at\s+birth|biological\s+sex|pronouns?|transgender|cisgender|non[- ]binary|race|racial|ethnic(?:ity)?|hispanic|latino|sexual\s+orientation|sexuality|lgbt[qia+]*|how\s+old\s+are\s+you|age\s+(?:group|bracket|band|range|category)|what\s+is\s+your\s+age|religion|religious|faith|belief|marital\s+status|civil\s+partnership|socio[- ]?economic)\b/i;

  for (const [, radios] of radioGroups) {
    if (radios.length === 0) continue;
    const container =
      radios[0].closest('fieldset, [role="radiogroup"], .field, .form-field, .application-question, div') ||
      radios[0].parentElement;
    const groupQuestion = (
      container?.querySelector('legend, label, .label, [class*="question"], [class*="label"]')?.textContent ||
      container?.textContent ||
      ''
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 240);
    const qLow = groupQuestion.toLowerCase();

    const getRadioLabel = (r) => {
      const rootNode = r.getRootNode && r.getRootNode();
      let lbl = '';
      if (r.id && rootNode?.querySelector) {
        try {
          lbl = rootNode.querySelector(`label[for="${CSS.escape(r.id)}"]`)?.textContent || '';
        } catch {
          // Ignore
        }
      }
      return ((lbl || r.closest('label')?.textContent || r.parentElement?.textContent || '') + ' ' + (r.value || ''))
        .replace(/\s+/g, ' ')
        .trim();
    };

    const isSponsorNoRg = isVisaSponsorshipNoQ(groupQuestion || qLow);
    const alreadyCheckedR = radios.find((r) => r.checked);
    if (alreadyCheckedR && !(isSponsorNoRg && !sponsorshipNoOptRe.test(getRadioLabel(alreadyCheckedR)))) {
      continue;
    }

    let targetRadio = null;
    if (isSponsorNoRg) {
      targetRadio =
        radios.find((r) => sponsorshipNoOptRe.test(getRadioLabel(r))) ||
        radios.find((r) => /^no\b/i.test(String(r.value || '').trim())) ||
        null;
    }

    const qaAns = !targetRadio ? findMatchingQaAnswer(groupQuestion) : null;
    if (!targetRadio && qaAns) {
      const ansKey = normQuestionKey(qaAns);
      targetRadio =
        radios.find((r) => normQuestionKey(getRadioLabel(r)) === ansKey || normQuestionKey(r.value) === ansKey) ||
        (ansKey === 'no'
          ? radios.find((r) => sponsorshipNoOptRe.test(getRadioLabel(r)))
          : ansKey === 'yes'
            ? radios.find((r) => /^yes\b/i.test(getRadioLabel(r)))
            : ansKey.length >= 4
              ? radios.find((r) => {
                  const rk = normQuestionKey(getRadioLabel(r));
                  return rk && (rk.includes(ansKey) || ansKey.includes(rk));
                })
              : null) ||
        null;
    }

    if (!targetRadio) {
      if (deiNoFirstRadioQRe.test(qLow)) {
        targetRadio =
          radios.find((r) => /\bno\b|^i\s+am\s+not\s+a\s+(?:protected\s+)?veteran/i.test(getRadioLabel(r))) ||
          radios.find((r) => deiDeclineRadioOptRe.test(getRadioLabel(r))) ||
          null;
      } else if (
        deiDeclineFirstRadioQRe.test(qLow) &&
        !/\b(?:at\s+least\s+18|18\s+years\s+(?:of\s+age|or\s+older)|over\s+18)\b/i.test(qLow)
      ) {
        targetRadio =
          radios.find((r) => deiDeclineRadioOptRe.test(getRadioLabel(r))) ||
          radios.find((r) => /\bno\b/i.test(getRadioLabel(r))) ||
          null;
      } else if (
        /\b(authorized|legally|right to work|eligible|commute|hybrid|on-site|onsite|english|background check)\b/.test(
          qLow,
        )
      ) {
        targetRadio = radios.find((r) => /\byes\b/i.test(getRadioLabel(r)));
      }
    }

    if (targetRadio) {
      targetRadio.click();
      filledCount++;
    } else {
      const qKey = normQuestionKey(groupQuestion);
      if (qKey.length >= 4 && !attemptedSet.has(qKey)) {
        unansweredQuestions.push({
          key: qKey,
          question: groupQuestion,
          kind: 'radio',
          options: radios.map((r) => getRadioLabel(r)).filter(Boolean).slice(0, 12),
        });
      }
    }
  }

  // Step 6: Required GDPR / Privacy / Accuracy Consent Checkboxes
  const checkboxes = queryAllDeep('input[type="checkbox"]');
  for (const chk of checkboxes) {
    if (chk.disabled || chk.checked || !isVisible(chk)) continue;
    const { rawLabel, fullMeta } = getControlMetaText(chk);
    const lblLow = `${rawLabel} ${fullMeta}`.toLowerCase();
    if (/\b(newsletter|marketing|subscribe|job alerts)\b/.test(lblLow)) continue;
    const isReq = chk.required || chk.getAttribute('aria-required') === 'true' || /\*/.test(rawLabel);
    if (
      (isReq || /\bgdpr|privacy policy|data processing|consent to\b/.test(lblLow)) &&
      /\b(confirm|agree|acknowledge|consent|privacy|gdpr|data|terms|accurate|truthful|certify|understand)\b/.test(
        lblLow,
      )
    ) {
      chk.click();
      filledCount++;
    }
  }

  const hasAnyApplicationForm =
    allFileInputs.length > 0 || appCandidateControls.length >= 2;

  return {
    state: unansweredQuestions.length > 0
      ? 'needs_ai_answers'
      : hasAnyApplicationForm
        ? 'filled'
        : 'no_form_in_frame',
    isTopFrame,
    frameUrl: window.location.href,
    hasCaptcha,
    hasForm: hasAnyApplicationForm,
    resumeUploaded,
    resumeByteSize,
    pdfHeaderVerified,
    coverLetterUploaded,
    filledCount,
    unansweredQuestions,
  };
}

/**
 * Clicks the Company Career Website Submit Application button ONLY when:
 * 1. No CAPTCHA is visible,
 * 2. No async resume upload spinner/progressbar is still in flight, and
 * 3. All visible required controls & validation alerts pass clean pre-submit verification.
 */
function mainWorldCompanySiteSubmit() {
  function isVisible(el) {
    if (!el) return false;
    try {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return false;
      const style = window.getComputedStyle(el);
      return (
        style.visibility !== 'hidden' &&
        style.display !== 'none' &&
        Number(style.opacity || '1') > 0
      );
    } catch {
      return true;
    }
  }

  function getFieldLabel(ctrl) {
    if (!ctrl) return 'Required field';
    try {
      if (ctrl.id) {
        const lbl = document.querySelector(`label[for="${CSS.escape(ctrl.id)}"]`);
        if (lbl?.textContent?.trim()) return lbl.textContent.replace(/\s+/g, ' ').trim();
      }
    } catch {
      // Ignore selector escape issue
    }
    const wrapLbl =
      ctrl.closest('label')?.textContent ||
      ctrl.closest('.field, .form-field, .form-group, [data-qa], [data-testid]')?.querySelector(
        'label, legend',
      )?.textContent ||
      ctrl.getAttribute('aria-label') ||
      ctrl.getAttribute('placeholder') ||
      ctrl.name ||
      ctrl.id ||
      'Required field';
    return String(wrapLbl).replace(/\s+/g, ' ').trim().slice(0, 80);
  }

  const captchaNodes = document.querySelectorAll(
    'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare.com"], .g-recaptcha, .h-captcha, .cf-turnstile, altcha-widget',
  );
  if (Array.from(captchaNodes).some((el) => isVisible(el))) {
    return { state: 'captcha_paused', hasCaptcha: true };
  }

  // Must have an application form in this frame before clicking submit
  const hasFormInputs =
    document.querySelectorAll(
      'input[type="file"], input[type="email"], input[name*="email" i], form textarea',
    ).length > 0;
  if (!hasFormInputs) {
    return { state: 'no_form_in_frame' };
  }

  // 1. Wait for any active async resume/file upload progressbar or spinner to finish before clicking Submit!
  const spinnerNodes = document.querySelectorAll(
    '[role="progressbar"], progress:not([value="100"]), [aria-busy="true"], .uploading, [class*="uploading" i], [data-uploading="true"]',
  );
  if (Array.from(spinnerNodes).some((el) => isVisible(el))) {
    return { state: 'upload_in_progress' };
  }
  for (const fi of document.querySelectorAll('input[type="file"]')) {
    const box = fi.closest(
      '.field, .form-field, .form-group, [data-qa], [data-ui], [data-testid], section, div',
    );
    if (box && isVisible(box)) {
      const visibleBoxTxt = (box.innerText || '').replace(/\s+/g, ' ').trim();
      if (/\buploading\b.*(?:\.\.\.|…|%|\bresume\b|\bcv\b|\bfile\b)/i.test(visibleBoxTxt)) {
        return { state: 'upload_in_progress' };
      }
    }
  }

  // 2. Audit visible inline validation errors & empty required fields before clicking Submit
  const invalidEls = document.querySelectorAll(
    '[aria-invalid="true"], .field-error, .error-message, .invalid-feedback',
  );
  for (const inv of invalidEls) {
    if (!isVisible(inv)) continue;
    if (inv.matches('[aria-invalid="true"]')) {
      return {
        state: 'validation_blocked',
        blockingField: getFieldLabel(inv),
      };
    }
    const errTxt = (inv.textContent || '').replace(/\s+/g, ' ').trim();
    if (errTxt.length >= 3) {
      return {
        state: 'validation_blocked',
        blockingField: errTxt.slice(0, 100),
      };
    }
  }

  const requiredControls = document.querySelectorAll(
    'input[required]:not([type="hidden"]):not([type="file"]):not([type="radio"]), input[aria-required="true"]:not([type="hidden"]):not([type="file"]):not([type="radio"]), textarea[required], textarea[aria-required="true"], select[required], select[aria-required="true"]',
  );
  for (const ctrl of requiredControls) {
    if (ctrl.disabled || ctrl.readOnly || !isVisible(ctrl)) continue;
    if (ctrl.type === 'checkbox') {
      if (!ctrl.checked) {
        return {
          state: 'validation_blocked',
          blockingField: getFieldLabel(ctrl),
        };
      }
    } else if (
      ctrl.getAttribute('role') === 'combobox' ||
      ctrl.classList?.contains('select__input')
    ) {
      const rsControl = ctrl.closest(
        '.select__control, .select-shell, [class*="select__control"], [class*="-control"]',
      );
      const rsSingleVal = rsControl
        ?.querySelector('.select__single-value, [class*="single-value" i], [class*="singleValue"]')
        ?.textContent?.trim();
      if (!String(ctrl.value || '').trim() && !rsSingleVal) {
        return {
          state: 'validation_blocked',
          blockingField: getFieldLabel(ctrl),
        };
      }
    } else if (!String(ctrl.value || '').trim()) {
      return {
        state: 'validation_blocked',
        blockingField: getFieldLabel(ctrl),
      };
    }
  }

  const requiredFiles = document.querySelectorAll(
    'input[type="file"][required], input[type="file"][aria-required="true"]',
  );
  for (const fi of requiredFiles) {
    if (fi.disabled) continue;
    const hasFileObj = fi.files && fi.files.length > 0;
    const containerTxt = (
      fi.closest('.field, .form-field, .form-group, [data-qa], [data-testid], div')?.textContent ||
      ''
    ).toLowerCase();
    const showsAttachedName = /\.(?:pdf|docx?)\b/.test(containerTxt);
    if (!hasFileObj && !showsAttachedName) {
      return {
        state: 'validation_blocked',
        blockingField: getFieldLabel(fi) || 'Resume/CV attachment',
      };
    }
  }

  const submitCandidates = Array.from(
    document.querySelectorAll(
      '#submit_app, [data-qa="btn-submit"], [data-ui="application-form-submit"], button[type="submit"], input[type="submit"], form button',
    ),
  );

  for (const btn of submitCandidates) {
    if (btn.disabled || !isVisible(btn)) continue;
    const txt = (
      btn.innerText ||
      btn.textContent ||
      btn.value ||
      btn.getAttribute('aria-label') ||
      ''
    )
      .replace(/\s+/g, ' ')
      .trim();
    if (/cancel|back|clear|reset|remove|delete|search|sign in|log in|linkedin|indeed/i.test(txt)) {
      continue;
    }
    if (
      btn.id === 'submit_app' ||
      /^(?:submit|submit application|send application|apply|apply now|complete application|finish application)$/i.test(
        txt,
      ) ||
      /\bsubmit\s+application\b/i.test(txt)
    ) {
      btn.click();
      return { state: 'clicked_submit', buttonText: txt || 'Submit Application' };
    }
  }

  return { state: 'no_submit_button' };
}

/**
 * Verifies genuine employer ATS post-submit confirmation (or catches post-submit validation errors)
 * so RoleCraft only issues a Verified CV Delivery Receipt when the employer actually received the application.
 */
function mainWorldCompanySiteVerifyConfirmation() {
  function isVisible(el) {
    if (!el) return false;
    try {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return false;
      const style = window.getComputedStyle(el);
      return (
        style.visibility !== 'hidden' &&
        style.display !== 'none' &&
        Number(style.opacity || '1') > 0
      );
    } catch {
      return true;
    }
  }

  const isTopFrame = window === window.top;
  const hasFormInputs =
    document.querySelectorAll(
      'input[type="file"], input[type="email"], input[name*="email" i]',
    ).length > 0;

  // 1. Check for visible post-submit validation errors first
  const errNodes = document.querySelectorAll(
    '[aria-invalid="true"], .field-error, .error-message, .invalid-feedback, [role="alert"]',
  );
  for (const node of errNodes) {
    if (!isVisible(node)) continue;
    const txt = (node.textContent || node.getAttribute('aria-label') || '')
      .replace(/\s+/g, ' ')
      .trim();
    if (
      node.matches('[aria-invalid="true"]') ||
      (/\b(required|invalid|please enter|please select|please attach|please upload|error|failed|must be)\b/i.test(
        txt,
      ) &&
        !/\b(thank you|thanks for applying|application submitted|application received)\b/i.test(txt))
    ) {
      return {
        isTopFrame,
        hasFormInputs,
        confirmed: false,
        state: 'post_submit_validation_error',
        errorText: txt.slice(0, 120) || 'Required field error',
      };
    }
  }

  // 2. Check confirmation URL patterns
  const href = window.location.href || '';
  const pathAndQuery = (window.location.pathname || '') + (window.location.search || '');
  if (
    /\/(?:thank[-_]?you|thanks|confirmation|confirmed|applied|application[-_]?submitted|application[-_]?received)(?:\/|$|\?)/i.test(
      pathAndQuery,
    ) ||
    /[?&](?:submitted|applied|confirmation)=(?:1|true)\b/i.test(href)
  ) {
    return {
      isTopFrame,
      hasFormInputs,
      confirmed: true,
      state: 'confirmed',
      confirmationSignal: `Confirmation URL (${window.location.pathname})`,
    };
  }

  // 3. Check explicit ATS confirmation headings & body copy
  const bodyText = (document.body?.innerText || '').replace(/\s+/g, ' ').slice(0, 12000);
  const confirmPatterns = [
    /thank(?:s|\s+you)\s+for\s+(?:applying|your\s+application|submitting)[^.!\n]{0,60}/i,
    /your\s+application\s+(?:has\s+been|was)\s+(?:submitted|received|sent)[^.!\n]{0,60}/i,
    /we(?:'ve|\s+have)\s+received\s+your\s+application[^.!\n]{0,60}/i,
    /application\s+(?:successfully\s+)?(?:submitted|received|confirmed)[^.!\n]{0,45}/i,
  ];
  for (const re of confirmPatterns) {
    const m = bodyText.match(re);
    if (m && m[0]) {
      return {
        isTopFrame,
        hasFormInputs,
        confirmed: true,
        state: 'confirmed',
        confirmationSignal: `ATS Confirmation: "${m[0].trim().slice(0, 90)}"`,
      };
    }
  }

  return {
    isTopFrame,
    hasFormInputs,
    confirmed: false,
    state: 'pending',
  };
}

function isDisallowedLinkedInUrl(rawUrl) {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(String(rawUrl));
    return (
      /(?:^|\.)linkedin\.com$/i.test(parsed.hostname) &&
      !parsed.pathname.startsWith('/jobs')
    );
  } catch {
    return false;
  }
}

async function assertSafeTargetTab(tabId, senderTabUrl) {
  if (senderTabUrl) {
    if (isDisallowedLinkedInUrl(senderTabUrl)) {
      throw new Error('LinkedIn non-jobs surfaces are strictly excluded');
    }
    return;
  }
  try {
    const tab = await chrome.tabs.get(tabId);
    if (isDisallowedLinkedInUrl(tab?.url || '')) {
      throw new Error('LinkedIn non-jobs surfaces are strictly excluded');
    }
  } catch (err) {
    if (String(err).includes('strictly excluded')) throw err;
  }
}

let offscreenDaemonCreating = null;

async function ensureOffscreenDaemonBridge() {
  if (!chrome.offscreen?.createDocument) return;
  try {
    if (chrome.runtime.getContexts) {
      const existing = await chrome.runtime.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT'],
        documentUrls: [chrome.runtime.getURL('daemon_bridge.html')],
      });
      if (existing && existing.length > 0) return;
    }
  } catch {
    // Fall through to createDocument
  }
  if (offscreenDaemonCreating) {
    await offscreenDaemonCreating;
    return;
  }
  offscreenDaemonCreating = chrome.offscreen
    .createDocument({
      url: 'daemon_bridge.html',
      reasons: ['DOM_SCRAPING'],
      justification: 'Loopback IPC bridge to local RoleCraft Rust desktop engine on 127.0.0.1:8080',
    })
    .catch((err) => {
      if (!String(err).includes('Only a single offscreen')) {
        throw err;
      }
    })
    .finally(() => {
      offscreenDaemonCreating = null;
    });
  await offscreenDaemonCreating;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.action === 'ROLECRAFT_LOCAL_DAEMON_RPC') {
    (async () => {
      try {
        await ensureOffscreenDaemonBridge();
        const res = await chrome.runtime.sendMessage({
          ...msg,
          action: 'ROLECRAFT_OFFSCREEN_DAEMON_FETCH',
        });
        sendResponse(res || { ok: false, offline: true });
      } catch (err) {
        sendResponse({ ok: false, offline: true, error: String(err) });
      }
    })();
    return true;
  }

  if (msg?.action === 'ROLECRAFT_OPEN_SIDE_PANEL') {
    (async () => {
      try {
        const tId = sender?.tab?.id || Number(msg?.tabId || 0);
        const wId = sender?.tab?.windowId || Number(msg?.windowId || 0);
        if (chrome.sidePanel?.open) {
          if (wId) {
            await chrome.sidePanel.open({ windowId: wId });
          } else if (tId) {
            await chrome.sidePanel.open({ tabId: tId });
          }
          sendResponse({ ok: true, mode: 'native_side_panel' });
          return;
        }
        await chrome.tabs.create({ url: chrome.runtime.getURL('sidepanel.html') });
        sendResponse({ ok: true, mode: 'tab_fallback' });
      } catch (err) {
        sendResponse({ ok: false, error: String(err) });
      }
    })();
    return true;
  }

  if (msg?.action === 'ROLECRAFT_AGENT_PROGRESS_EVENT') {
    (async () => {
      try {
        const entry = {
          ...(msg.entry || {}),
          id: `trace-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: new Date().toISOString(),
          tabId: sender?.tab?.id || msg?.tabId || null,
        };
        const stored = await chrome.storage.local.get(['rolecraftSidePanelAgentTrace']);
        const prev = Array.isArray(stored?.rolecraftSidePanelAgentTrace)
          ? stored.rolecraftSidePanelAgentTrace
          : [];
        const next = msg.clearPrevious ? [entry] : [...prev.slice(-59), entry];
        await chrome.storage.local.set({ rolecraftSidePanelAgentTrace: next });
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: String(err) });
      }
    })();
    return true;
  }

  if (msg?.action === 'ROLECRAFT_BATCH_LAUNCH_TAB') {
    (async () => {
      try {
        const targetUrl = String(msg?.targetUrl || '').trim();
        if (!/^https?:\/\//i.test(targetUrl)) {
          sendResponse({ ok: false, error: 'Invalid batch target URL' });
          return;
        }
        if (isDisallowedLinkedInUrl(targetUrl)) {
          sendResponse({ ok: false, error: 'LinkedIn non-jobs surfaces are strictly excluded' });
          return;
        }
        const prevTabId = Number(msg?.previousTabId || 0);
        if (prevTabId > 0) {
          try {
            const existing = await chrome.tabs.get(prevTabId);
            if (existing?.id) {
              const updated = await chrome.tabs.update(existing.id, {
                url: targetUrl,
                active: true,
              });
              sendResponse({ ok: true, tabId: updated?.id || existing.id, reused: true });
              return;
            }
          } catch {
            // Previous worker tab was closed by user; open a fresh worker tab below
          }
        }
        const created = await chrome.tabs.create({
          url: targetUrl,
          active: true,
        });
        sendResponse({ ok: true, tabId: created?.id || null, reused: false });
      } catch (err) {
        sendResponse({ ok: false, error: String(err) });
      }
    })();
    return true;
  }

  if (msg?.action === 'ROLECRAFT_BATCH_CLOSE_TAB') {
    (async () => {
      try {
        const closeId = Number(msg?.tabId || 0);
        if (closeId > 0) {
          await chrome.tabs.remove(closeId).catch(() => {});
        }
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: String(err) });
      }
    })();
    return true;
  }

  const explicitTabId = Number(msg?.tabId || 0);
  const tabId = explicitTabId > 0 ? explicitTabId : sender?.tab?.id;
  if (!tabId) {
    sendResponse({ ok: false, error: 'No target tab ID' });
    return false;
  }

  // Strict LinkedIn Account-Safety Boundary (v1.2.1+): NEVER touch LinkedIn non-job pages (/in/* profiles, /feed/*, etc.)
  const senderUrl = explicitTabId > 0 ? '' : String(sender?.tab?.url || '');
  if (isDisallowedLinkedInUrl(senderUrl)) {
    sendResponse({ ok: false, error: 'LinkedIn non-jobs surfaces are strictly excluded' });
    return false;
  }

  if (msg?.action === 'ROLECRAFT_COMPANY_SITE_SCRAPE') {
    (async () => {
      try {
        await assertSafeTargetTab(tabId, senderUrl);
        const res = await chrome.scripting.executeScript({
          target: { tabId, allFrames: true },
          world: 'MAIN',
          func: mainWorldScrapeCompanyCareerPage,
        });
        const frames = (res || []).map((e) => e?.result).filter(Boolean);
        const top = frames.find((f) => f.is_top_frame) || frames[0] || {};
        // Merge best JD & ATS metadata across top company page + embedded cross-origin ATS iframe!
        let bestJd = top.job_description || '';
        let bestTitle = top.job_title || '';
        let bestCompany = top.company_name || '';
        let bestLocation = top.location || '';
        let bestSalary = top.salary_indication || '';
        let bestWorkMode = top.work_mode || 'Unspecified';
        let bestAts = top.ats_platform || '';
        let totalFileInputs = 0;
        let totalFormInputs = 0;
        let hasLdJobPosting = Boolean(top.has_ld_job_posting);

        for (const fr of frames) {
          totalFileInputs += fr.file_input_count || 0;
          totalFormInputs += fr.form_input_count || 0;
          if (fr.has_ld_job_posting) hasLdJobPosting = true;
          if (!bestAts && fr.ats_platform) bestAts = fr.ats_platform;
          if ((!bestTitle || bestTitle.length < 4) && fr.job_title) bestTitle = fr.job_title;
          if (!bestCompany && fr.company_name) bestCompany = fr.company_name;
          if (!bestLocation && fr.location) bestLocation = fr.location;
          if (!bestSalary && fr.salary_indication) bestSalary = fr.salary_indication;
          if (bestWorkMode === 'Unspecified' && fr.work_mode && fr.work_mode !== 'Unspecified') {
            bestWorkMode = fr.work_mode;
          }
          if ((fr.job_description || '').length > bestJd.length) {
            bestJd = fr.job_description;
          }
        }

        sendResponse({
          ok: true,
          job: {
            job_title: bestTitle || 'Company Career Role',
            company_name: bestCompany || 'Hiring Company',
            location: bestLocation,
            salary_indication: bestSalary,
            work_mode: bestWorkMode,
            job_description: bestJd,
            ats_platform: bestAts || 'Company Career Site',
            has_ld_job_posting: hasLdJobPosting,
            file_input_count: totalFileInputs,
            form_input_count: totalFormInputs,
          },
        });
      } catch (err) {
        sendResponse({ ok: false, error: String(err) });
      }
    })();
    return true;
  }

  if (msg?.action === 'ROLECRAFT_COMPANY_SITE_AUTOFILL') {
    (async () => {
      if (uploadOperationLock) {
        sendResponse({ ok: true, result: { state: 'busy' } });
        return;
      }
      uploadOperationLock = true;
      try {
        await assertSafeTargetTab(tabId, senderUrl);
        const p = msg.payload || {};
        const cleanResumeName = sanitizePdfFilename(p.pdfFilename || 'Tailored_CV.pdf');
        const cleanCoverName = p.coverLetterFilename
          ? sanitizePdfFilename(p.coverLetterFilename)
          : '';
        const pdfCheck = verifyPdfBase64Integrity(p.pdfBase64);
        if (p.pdfBase64 && !pdfCheck.valid) {
          sendResponse({
            ok: false,
            error: 'Compiled CV PDF failed pre-upload binary integrity check (%PDF-1. / %%EOF).',
          });
          return;
        }

        const frameResults = await chrome.scripting.executeScript({
          target: { tabId, allFrames: true },
          world: 'MAIN',
          func: mainWorldCompanySiteAutofill,
          args: [
            {
              pdfBase64: p.pdfBase64 || '',
              pdfFilename: cleanResumeName,
              coverLetterPdfBase64: p.coverLetterPdfBase64 || '',
              coverLetterFilename: cleanCoverName,
              fields: p.fields || {},
              questionAnswers: p.questionAnswers || [],
              customQa: p.customQa || [],
              profileContext: p.profileContext || {},
              attemptedQuestionKeys: p.attemptedQuestionKeys || [],
              coverLetter: p.coverLetter || '',
              openFormIfClosed: Boolean(p.openFormIfClosed),
              forceReattachFiles: Boolean(p.forceReattachFiles),
            },
          ],
        });

        const results = (frameResults || []).map((e) => e?.result).filter(Boolean);
        if (results.some((r) => r.state === 'application_sent_confirmed')) {
          sendResponse({
            ok: true,
            result: {
              state: 'application_sent_confirmed',
              filename: cleanResumeName,
              cvByteSize: pdfCheck.byteSize,
              pdfHeaderVerified: pdfCheck.pdfHeaderVerified,
            },
          });
          return;
        }

        const anyCaptcha = results.some((r) => r.hasCaptcha);
        const anyForm = results.some((r) => r.hasForm);
        const anyResume = results.some((r) => r.resumeUploaded);
        const anyCover = results.some((r) => r.coverLetterUploaded);
        const maxResumeBytes = results.reduce(
          (mx, r) => Math.max(mx, r.resumeByteSize || 0),
          pdfCheck.byteSize || 0,
        );
        const headerVerified =
          results.some((r) => r.pdfHeaderVerified) || Boolean(pdfCheck.pdfHeaderVerified);
        const totalFilled = results.reduce((acc, r) => acc + (r.filledCount || 0), 0);
        const openedApply = results.find((r) => r.state === 'opened_apply_form');
        const unanswered = [];
        const seenQKeys = new Set();
        for (const r of results) {
          for (const q of r.unansweredQuestions || []) {
            if (q?.key && !seenQKeys.has(q.key)) {
              seenQKeys.add(q.key);
              unanswered.push(q);
            }
          }
        }

        const aggregateState =
          openedApply && !anyForm
            ? 'opened_apply_form'
            : unanswered.length > 0
              ? 'needs_ai_answers'
              : anyForm || anyResume || totalFilled > 0
                ? 'filled'
                : 'no_form_found';

        sendResponse({
          ok: true,
          result: {
            state: aggregateState,
            hasCaptcha: anyCaptcha,
            hasForm: anyForm,
            resumeUploaded: anyResume,
            cvByteSize: maxResumeBytes,
            pdfHeaderVerified: headerVerified,
            coverLetterUploaded: anyCover,
            filledCount: totalFilled,
            unansweredQuestions: unanswered,
            filename: cleanResumeName,
            coverLetterFilename: cleanCoverName,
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

  if (msg?.action === 'ROLECRAFT_COMPANY_SITE_SUBMIT') {
    (async () => {
      try {
        await assertSafeTargetTab(tabId, senderUrl);
        const res = await chrome.scripting.executeScript({
          target: { tabId, allFrames: true },
          world: 'MAIN',
          func: mainWorldCompanySiteSubmit,
        });
        const frames = (res || []).map((e) => e?.result).filter(Boolean);
        if (frames.some((f) => f.hasCaptcha || f.state === 'captcha_paused')) {
          sendResponse({ ok: true, result: { state: 'captcha_paused', hasCaptcha: true } });
          return;
        }
        const uploading = frames.find((f) => f.state === 'upload_in_progress');
        if (uploading) {
          sendResponse({ ok: true, result: uploading });
          return;
        }
        const blocked = frames.find((f) => f.state === 'validation_blocked');
        if (blocked) {
          sendResponse({ ok: true, result: blocked });
          return;
        }
        const clicked = frames.find((f) => f.state === 'clicked_submit');
        if (clicked) {
          sendResponse({ ok: true, result: clicked });
          return;
        }
        sendResponse({ ok: true, result: { state: 'no_submit_button' } });
      } catch (err) {
        sendResponse({ ok: false, error: String(err) });
      }
    })();
    return true;
  }

  if (msg?.action === 'ROLECRAFT_COMPANY_SITE_VERIFY_CONFIRMATION') {
    (async () => {
      try {
        await assertSafeTargetTab(tabId, senderUrl);
        const res = await chrome.scripting.executeScript({
          target: { tabId, allFrames: true },
          world: 'MAIN',
          func: mainWorldCompanySiteVerifyConfirmation,
        });
        const frames = (res || []).map((e) => e?.result).filter(Boolean);
        const postErr = frames.find((f) => f.state === 'post_submit_validation_error');
        if (postErr) {
          sendResponse({ ok: true, result: postErr });
          return;
        }
        const confirmedFrame = frames.find((f) => f.confirmed);
        if (confirmedFrame) {
          sendResponse({ ok: true, result: confirmedFrame });
          return;
        }
        const anyFormStillMounted = frames.some((f) => f.hasFormInputs);
        if (frames.length > 0 && !anyFormStillMounted) {
          sendResponse({
            ok: true,
            result: {
              confirmed: true,
              state: 'confirmed',
              confirmationSignal: 'Application form cleanly submitted & unmounted (0 errors)',
            },
          });
          return;
        }
        sendResponse({ ok: true, result: { confirmed: false, state: 'pending' } });
      } catch (err) {
        sendResponse({ ok: false, error: String(err) });
      }
    })();
    return true;
  }

  if (msg?.action === 'ROLECRAFT_DOWNLOAD_AND_UPLOAD_CV') {
    (async () => {
      if (uploadOperationLock) {
        sendResponse({ ok: true, result: { state: 'busy' } });
        return;
      }
      uploadOperationLock = true;
      try {
        await assertSafeTargetTab(tabId, senderUrl);
        const p = msg.payload || {};
        const cleanResumeName = sanitizePdfFilename(p.pdfFilename || 'Tailored_CV.pdf');
        const cleanCoverName = p.coverLetterFilename
          ? sanitizePdfFilename(p.coverLetterFilename)
          : '';
        const pdfCheck = verifyPdfBase64Integrity(p.pdfBase64);
        if (p.pdfBase64 && !pdfCheck.valid) {
          sendResponse({
            ok: false,
            error: 'Compiled CV PDF failed pre-upload binary integrity check (%PDF-1. / %%EOF).',
          });
          return;
        }

        // 1. Inspect LinkedIn DOM & ShadowRoots across all frames (NO disk downloads!)
        const inspectResults = await chrome.scripting.executeScript({
          target: { tabId, allFrames: true },
          world: 'MAIN',
          func: mainWorldInspectAndPrepare,
          args: [
            {
              checkFilenames: [p.pdfFilename, cleanResumeName].filter(Boolean),
              checkCoverLetterFilenames: [p.coverLetterFilename, cleanCoverName].filter(Boolean),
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

        // 2. Silent In-Memory Cover Letter PDF Upload (zero disk download, zero Adobe popup!)
        if (best.state === 'ready_for_cover_letter_upload' && p.coverLetterPdfBase64) {
          const clRes = await uploadPdfInMemoryToLinkedIn(
            tabId,
            p.coverLetterPdfBase64,
            cleanCoverName || 'CoverLetter.pdf',
            false,
            'cover_letter',
          );
          sendResponse({
            ok: true,
            result: {
              state: clRes.uploaded ? 'cover_letter_attached' : 'already_attached',
              method: 'in_memory_datatransfer',
              via: clRes.via || 'in_memory_datatransfer',
              coverLetterFilename: clRes.filename,
              filename: cleanResumeName,
              cvByteSize: pdfCheck.byteSize,
              pdfHeaderVerified: pdfCheck.pdfHeaderVerified,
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
              downloadedFilename: cleanResumeName,
              cvByteSize: pdfCheck.byteSize,
              pdfHeaderVerified: pdfCheck.pdfHeaderVerified,
            },
          });
          return;
        }

        // 3. Silent In-Memory Resume PDF Upload + Radio Card Selection (zero disk download, zero Adobe popup!)
        const cvRes = await uploadPdfInMemoryToLinkedIn(
          tabId,
          p.pdfBase64,
          cleanResumeName,
          Boolean(p.isSettingsPage),
          'resume',
        );

        sendResponse({
          ok: true,
          result: {
            state: cvRes.uploaded ? 'attached' : 'modal_waiting_for_resume_step',
            method: 'in_memory_datatransfer',
            via: cvRes.via || 'in_memory_datatransfer',
            filename: cvRes.filename,
            cvByteSize: pdfCheck.byteSize,
            pdfHeaderVerified: pdfCheck.pdfHeaderVerified,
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

  if (msg?.action === 'ROLECRAFT_CLICK_EXTERNAL_APPLY') {
    (async () => {
      try {
        await assertSafeTargetTab(tabId, senderUrl);
        const locateInMainWorld = (opts) => {
          const { doFallbackClick = false, readOnlyCaptured = false } = opts || {};
          if (readOnlyCaptured) {
            return window.__rcCapturedExternalApply || null;
          }

          if (!window.__rcExternalApplyOpenHooked) {
            window.__rcExternalApplyOpenHooked = true;
            const origOpen = window.open;
            window.open = function (...args) {
              const targetUrl = String(args[0] || '');
              const ref = origOpen.apply(this, args);
              if (window.__rcCaptureExternalApplyActive && targetUrl) {
                window.__rcCapturedExternalApply = {
                  url: targetUrl,
                  windowOpened: Boolean(ref),
                };
              }
              return ref;
            };
          }
          window.__rcCapturedExternalApply = { url: '', windowOpened: false };
          window.__rcCaptureExternalApplyActive = true;
          window.setTimeout(() => {
            window.__rcCaptureExternalApplyActive = false;
          }, 3000);

          const collectRoots = (start) => {
            const out = [];
            const seen = new Set();
            const visit = (r) => {
              if (!r || seen.has(r)) return;
              seen.add(r);
              out.push(r);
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
            };
            visit(start || document);
            return out;
          };

          const queryDeep = (sel, root) => {
            const res = [];
            for (const r of collectRoots(root)) {
              try {
                for (const el of r.querySelectorAll(sel)) res.push(el);
              } catch {
                // Ignore
              }
            }
            return res;
          };

          const isLeftRail = (el) =>
            Boolean(
              el?.closest?.(
                '.scaffold-layout__list, .jobs-search-results-list, .jobs-search-two-pane__results, [data-view-name*="jobs-search-results"], nav, header',
              ),
            );

          const isAboutCompany = (el) => {
            if (!el?.closest) return false;
            if (
              el.closest(
                '.jobs-company, [data-view-name*="company"], [data-view-name*="upsell"], [data-view-name*="premium"], [class*="upsell"], [class*="premium"]',
              )
            ) {
              return true;
            }
            const sec = el.closest('section, article');
            const h = sec?.querySelector?.('h2, h3, h4');
            return /^about the company$/i.test((h?.textContent || '').replace(/\s+/g, ' ').trim());
          };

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
            const found = queryDeep(sel, document).find(
              (el) => (el.textContent || '').trim().length > 40,
            );
            if (found) {
              detailRoot = found;
              break;
            }
          }
          const scope = detailRoot || document.querySelector('main') || document;

          const candidates = queryDeep(
            'button.jobs-apply-button, a.jobs-apply-button, .jobs-apply-button--top-card button, .jobs-apply-button--top-card a, .jobs-s-apply button, .jobs-s-apply a, [data-live-test-job-apply-button], [data-view-name*="apply" i], button, a[href], [role="button"]',
            scope,
          );

          let target = null;
          for (const btn of candidates) {
            if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') continue;
            if (isLeftRail(btn) || isAboutCompany(btn)) continue;
            if (
              btn.closest?.(
                '#search-reusables__filters-bar, .search-reusables__filter-pill-button, header, nav, aside, [role="dialog"], #rolecraft-ext-root, [class*="upsell"], [class*="premium"]',
              )
            ) {
              continue;
            }
            const rect = btn.getBoundingClientRect();
            if (rect.width < 36 || rect.height < 22) continue;
            const st = window.getComputedStyle(btn);
            if (st.display === 'none' || st.visibility === 'hidden') continue;

            const visTxt = (btn.innerText || btn.textContent || '').replace(/\s+/g, ' ').trim();
            const aria = (btn.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
            const combined = `${visTxt} ${aria}`;
            if (
              /\beasy\s+apply\b|\bfilter\b|\bsave\b|\bsaved\b|\bshare\b|\bfollow\b|\bsign\s+in\b/i.test(
                combined,
              )
            ) {
              continue;
            }
            if (
              /^(?:apply|apply\s+now|apply\s+on\s+(?:company|employer)(?:\s+website|\s+site)?)$/i.test(
                visTxt,
              ) ||
              /^apply\b/i.test(aria)
            ) {
              target = btn;
              break;
            }
          }

          if (!target) {
            return { found: false };
          }

          let rc = target.getBoundingClientRect();
          if (rc.top < 0 || rc.bottom > window.innerHeight) {
            try {
              target.scrollIntoView({ block: 'center', behavior: 'instant' });
              rc = target.getBoundingClientRect();
            } catch {
              // Ignore
            }
          }

          const anchor =
            target.tagName === 'A'
              ? target
              : target.closest?.('a[href]') || target.querySelector?.('a[href]') || null;
          const rawHref = anchor?.href || target.getAttribute('href') || '';
          const href = /^https?:\/\//i.test(rawHref) ? rawHref : '';
          const label =
            (target.innerText || target.textContent || target.getAttribute('aria-label') || 'Apply')
              .replace(/\s+/g, ' ')
              .trim();

          if (doFallbackClick) {
            const cx = Math.round(rc.left + rc.width / 2);
            const cy = Math.round(rc.top + rc.height / 2);
            const evInit = {
              bubbles: true,
              cancelable: true,
              composed: true,
              clientX: cx,
              clientY: cy,
              button: 0,
            };
            try {
              target.dispatchEvent(new window.PointerEvent('pointerdown', evInit));
              target.dispatchEvent(new window.MouseEvent('mousedown', evInit));
              target.dispatchEvent(new window.PointerEvent('pointerup', evInit));
              target.dispatchEvent(new window.MouseEvent('mouseup', evInit));
            } catch {
              // Ignore
            }
            target.click();
          }

          return {
            found: true,
            x: Math.round(rc.left + rc.width / 2),
            y: Math.round(rc.top + rc.height / 2),
            href,
            label,
          };
        };

        const locRes = await chrome.scripting.executeScript({
          target: { tabId },
          world: 'MAIN',
          func: locateInMainWorld,
          args: [{ doFallbackClick: false }],
        });
        const loc = locRes?.[0]?.result;
        if (!loc?.found) {
          sendResponse({ ok: true, clicked: false });
          return;
        }

        // 1. Prefer hardware-trusted CDP mouse click (bypasses popup blockers cleanly for React window.open & <a target="_blank">)
        const cdpClicked = await dispatchNativeCdpClickAt(tabId, loc.x, loc.y);

        if (!cdpClicked) {
          if (loc.href) {
            await chrome.tabs.create({ url: loc.href, active: true });
            sendResponse({ ok: true, clicked: true, label: loc.label, openedUrl: loc.href });
            return;
          }
          await chrome.scripting.executeScript({
            target: { tabId },
            world: 'MAIN',
            func: locateInMainWorld,
            args: [{ doFallbackClick: true }],
          });
        }

        await new Promise((r) => setTimeout(r, 220));
        const capRes = await chrome.scripting.executeScript({
          target: { tabId },
          world: 'MAIN',
          func: locateInMainWorld,
          args: [{ readOnlyCaptured: true }],
        });
        const captured = capRes?.[0]?.result;
        if (captured?.url && !captured.windowOpened && /^https?:\/\//i.test(captured.url)) {
          await chrome.tabs.create({ url: captured.url, active: true });
        }

        sendResponse({
          ok: true,
          clicked: true,
          label: loc.label,
          openedUrl: captured?.url || loc.href || '',
        });
      } catch (err) {
        sendResponse({ ok: false, error: String(err) });
      }
    })();
    return true;
  }

  if (msg?.action === 'ROLECRAFT_SCRAPE_JOB_MAIN_WORLD') {
    (async () => {
      try {
        await assertSafeTargetTab(tabId, senderUrl);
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

  if (msg?.action === 'ROLECRAFT_CAPTURE_A11Y_FORM_SNAPSHOT') {
    (async () => {
      try {
        await assertSafeTargetTab(tabId, senderUrl);
        const captureSnapshotInMainWorld = () => {
          const isTopFrame = window === window.top;
          if (!window.__rcFrameA11yPrefix) {
            window.__rcFrameA11yPrefix =
              (isTopFrame ? 'top' : 'frm') + Math.random().toString(36).slice(2, 6);
          }
          if (!window.__rcFrameA11ySeq) {
            window.__rcFrameA11ySeq = 1;
          }

          const ensureNodeId = (el) => {
            if (!el) return '';
            if (!el.dataset.rcA11yId) {
              el.dataset.rcA11yId = `${window.__rcFrameA11yPrefix}-${window.__rcFrameA11ySeq++}`;
            }
            return el.dataset.rcA11yId;
          };

          const collectRoots = (start) => {
            const roots = [];
            const seen = new Set();
            const visit = (r) => {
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
            };
            visit(start || document);
            return roots;
          };

          const queryAllDeep = (sel, root) => {
            const out = [];
            for (const r of collectRoots(root)) {
              try {
                for (const el of r.querySelectorAll(sel)) out.push(el);
              } catch {
                // Ignore
              }
            }
            return out;
          };

          const isVisible = (el) => {
            if (!el) return false;
            try {
              if (el.closest?.('#rolecraft-ext-root')) return false;
              const rect = el.getBoundingClientRect();
              if (rect.width === 0 && rect.height === 0) return false;
              const style = window.getComputedStyle(el);
              return (
                style.visibility !== 'hidden' &&
                style.display !== 'none' &&
                Number(style.opacity || '1') > 0
              );
            } catch {
              return true;
            }
          };

          const getLabelForControl = (ctrl) => {
            if (!ctrl) return '';
            const rootNode = ctrl.getRootNode?.() || document;
            let lbl = '';
            const ariaLabelledBy = ctrl.getAttribute('aria-labelledby');
            if (ariaLabelledBy) {
              lbl = ariaLabelledBy
                .split(/\s+/)
                .map((id) => {
                  try {
                    return rootNode.querySelector?.(`#${CSS.escape(id)}`)?.textContent || '';
                  } catch {
                    return '';
                  }
                })
                .join(' ')
                .trim();
            }
            if (!lbl && ctrl.id && rootNode.querySelector) {
              try {
                lbl = rootNode.querySelector(`label[for="${CSS.escape(ctrl.id)}"]`)?.textContent || '';
              } catch {
                // Ignore
              }
            }
            if (!lbl) {
              lbl =
                ctrl.closest?.('label')?.textContent ||
                ctrl
                  .closest?.(
                    '.select__container, .select, [class*="select__container" i], [class*="select-container" i], .field, .form-field, .form-group, .application-question, [class*="question" i], [class*="form-item" i], [data-qa], [data-ui], [data-testid], [data-automation-id*="formField"]',
                  )
                  ?.querySelector?.(
                    'label, legend, [data-automation-id="formLabel"], .label, [class*="select__label" i], [class*="label" i]',
                  )
                  ?.textContent ||
                '';
            }
            if (!lbl) {
              for (
                let d = 0, p = ctrl.parentElement;
                d < 7 && p && p !== document.body && p.tagName !== 'FORM';
                d++, p = p.parentElement
              ) {
                const peerControls = p.querySelectorAll?.(
                  'input:not([type="hidden"]), select, textarea, button[aria-haspopup="listbox"]',
                );
                if (peerControls && peerControls.length > 2) break;
                const candidate = p.querySelector?.('label, legend, [class*="label" i]')?.textContent || '';
                if (candidate.trim()) {
                  lbl = candidate;
                  break;
                }
              }
            }
            if (!lbl) {
              lbl =
                ctrl.getAttribute('aria-label') ||
                ctrl.getAttribute('placeholder') ||
                ctrl.getAttribute('name') ||
                ctrl.id ||
                '';
            }
            return String(lbl).replace(/\s+/g, ' ').trim().slice(0, 180);
          };

          // 1. Hard CAPTCHA detection (strictly pause — never attempt to bypass!)
          const captchaNodes = queryAllDeep(
            'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare.com"], .g-recaptcha, .h-captcha, .cf-turnstile, altcha-widget',
          );
          const hasCaptcha = captchaNodes.some((el) => isVisible(el));

          // 2. Async upload progressbar / spinner detection
          const spinnerNodes = queryAllDeep(
            '[role="progressbar"], progress:not([value="100"]), [aria-busy="true"], .uploading, [class*="uploading" i], [data-uploading="true"]',
          );
          let uploadInProgress = spinnerNodes.some((el) => isVisible(el));
          if (!uploadInProgress) {
            for (const fi of queryAllDeep('input[type="file"]')) {
              const box = fi.closest?.(
                '.field, .form-field, .form-group, [data-qa], [data-testid], section, div',
              );
              if (box && isVisible(box)) {
                const visTxt = (box.innerText || '').replace(/\s+/g, ' ').trim();
                if (/\buploading\b.*(?:\.\.\.|…|%|\bresume\b|\bcv\b|\bfile\b)/i.test(visTxt)) {
                  uploadInProgress = true;
                  break;
                }
              }
            }
          }

          // 3. Post-submit confirmation detection
          let confirmed = false;
          let confirmationSignal = '';
          const pathAndQuery = (window.location.pathname || '') + (window.location.search || '');
          if (
            /\/(?:thank[-_]?you|thanks|confirmation|confirmed|applied|application[-_]?submitted|application[-_]?received)(?:\/|$|\?)/i.test(
              pathAndQuery,
            ) ||
            /[?&](?:submitted|applied|confirmation)=(?:1|true)\b/i.test(window.location.href || '')
          ) {
            confirmed = true;
            confirmationSignal = `Confirmation URL (${window.location.pathname})`;
          } else {
            const bodyText = (document.body?.innerText || '').replace(/\s+/g, ' ').slice(0, 10000);
            for (const re of [
              /thank(?:s|\s+you)\s+for\s+(?:applying|your\s+application|submitting)[^.!\n]{0,60}/i,
              /your\s+application\s+(?:has\s+been|was)\s+(?:submitted|received|sent)[^.!\n]{0,60}/i,
              /we(?:'ve|\s+have)\s+received\s+your\s+application[^.!\n]{0,60}/i,
              /application\s+(?:successfully\s+)?(?:submitted|received|confirmed)[^.!\n]{0,45}/i,
            ]) {
              const m = bodyText.match(re);
              if (m && m[0]) {
                confirmed = true;
                confirmationSignal = `ATS Confirmation: "${m[0].trim().slice(0, 90)}"`;
                break;
              }
            }
          }

          // 4. Visible validation errors
          const validationErrors = [];
          for (const errEl of queryAllDeep(
            '[aria-invalid="true"], .field-error, .error-message, .invalid-feedback, [data-automation-id="errorBanner"], [role="alert"]',
          )) {
            if (!isVisible(errEl)) continue;
            if (errEl.matches?.('[aria-invalid="true"]')) {
              const l = getLabelForControl(errEl);
              if (l) validationErrors.push(`Invalid/Required: ${l}`);
              continue;
            }
            const t = (errEl.innerText || errEl.textContent || '').replace(/\s+/g, ' ').trim();
            if (
              t.length >= 3 &&
              !/thank you|thanks for applying|application submitted|application received/i.test(t)
            ) {
              validationErrors.push(t.slice(0, 120));
            }
          }

          // 5. Active Wizard Step Title
          let stepTitle = '';
          for (const sel of [
            '[aria-current="step"]',
            '[data-automation-id="progressBarActiveStep"]',
            '.step-active, .active-step, .wizard-step.active',
            'form h2, form h3',
            'h2, h1',
          ]) {
            const el = queryAllDeep(sel).find((e) => isVisible(e));
            const txt = (el?.innerText || el?.textContent || '').replace(/\s+/g, ' ').trim();
            if (txt && txt.length >= 3 && txt.length <= 90) {
              stepTitle = txt;
              break;
            }
          }

          const nodes = [];

          // A. File upload inputs (note: <input type="file"> itself is frequently display:none behind custom buttons/dropzones,
          //    so verify its wrapper or associated <label for="..."> is on the currently visible wizard step!)
          for (const fi of queryAllDeep('input[type="file"]')) {
            if (fi.disabled || fi.closest?.('#rolecraft-ext-root')) continue;
            let onVisibleStep = isVisible(fi) || (fi.parentElement && isVisible(fi.parentElement));
            if (!onVisibleStep && fi.id) {
              try {
                const assocLbl = (fi.getRootNode?.() || document).querySelector?.(
                  `label[for="${CSS.escape(fi.id)}"]`,
                );
                if (assocLbl && isVisible(assocLbl)) onVisibleStep = true;
              } catch {
                // Ignore
              }
            }
            if (!onVisibleStep) continue;
            const accept = (fi.getAttribute('accept') || '').toLowerCase();
            if (accept.startsWith('image/') && !accept.includes('pdf')) continue;
            const lbl = getLabelForControl(fi);
            const boxTxt = (
              fi.closest?.(
                '.field, .form-field, .form-group, [data-qa], [data-ui], [data-testid], [data-automation-id], section, div',
              )?.innerText || ''
            )
              .replace(/\s+/g, ' ')
              .trim()
              .slice(0, 240);
            const combined = `${lbl} ${fi.name || ''} ${fi.id || ''} ${boxTxt}`.toLowerCase();
            if (/\b(avatar|profile[\s_-]*photo|headshot|logo)\b/.test(combined)) continue;
            const isCover =
              /\b(cover[\s_-]*letter|motivational|supporting[\s_-]*doc|additional[\s_-]*(?:doc|file|attachment))\b/.test(
                combined,
              ) && !/\b(resume|cv|curriculum)\b/.test(`${lbl} ${fi.name || ''} ${fi.id || ''}`.toLowerCase());
            const attachedFile = fi.files && fi.files[0] ? fi.files[0].name : '';
            const shownPdfMatch = boxTxt.match(/([A-Za-z0-9_.\- ]+\.(?:pdf|docx?))\b/i);
            const attachedName = attachedFile || (shownPdfMatch ? shownPdfMatch[1].trim() : '');
            nodes.push({
              id: ensureNodeId(fi),
              kind: 'file',
              docRole: isCover ? 'cover_letter' : 'resume',
              label: lbl || (isCover ? 'Cover Letter Upload' : 'Resume / CV Upload'),
              required:
                fi.required ||
                fi.getAttribute('aria-required') === 'true' ||
                /\*/.test(lbl) ||
                (!isCover && /\*\s*$/.test(lbl)),
              hasFile: Boolean((fi.files && fi.files.length > 0) || attachedName),
              attachedName,
            });
          }

          // B. Text, Email, Tel, URL, Number & Textarea inputs
          for (const inp of queryAllDeep(
            'input:not([type="hidden"]):not([type="file"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"]):not([type="button"]):not([type="reset"]), textarea',
          )) {
            if (inp.disabled || inp.readOnly || !isVisible(inp)) continue;
            if (inp.getAttribute('role') === 'combobox') continue; // Handled in ARIA combobox pass below
            const lbl = getLabelForControl(inp);
            const meta = `${lbl} ${inp.name || ''} ${inp.id || ''} ${inp.placeholder || ''}`.toLowerCase();
            if (
              /\b(search|query|keyword|newsletter|subscribe|cookie)\b/.test(meta) &&
              !inp.closest?.('form[action*="apply" i], form[id*="app" i], [data-automation-id]')
            ) {
              continue;
            }
            const rawType = (inp.getAttribute('type') || '').toLowerCase();
            const kind =
              inp.tagName === 'TEXTAREA'
                ? 'textarea'
                : rawType === 'number'
                  ? 'number'
                  : rawType === 'email'
                    ? 'email'
                    : rawType === 'tel'
                      ? 'tel'
                      : rawType === 'url'
                        ? 'url'
                        : 'text';
            nodes.push({
              id: ensureNodeId(inp),
              kind,
              label: lbl || inp.placeholder || inp.name || inp.id || 'Input field',
              nameAttr: inp.name || inp.id || '',
              placeholder: inp.placeholder || '',
              required:
                inp.required || inp.getAttribute('aria-required') === 'true' || /\*/.test(lbl),
              currentValue: String(inp.value || '').trim(),
              ariaInvalid: inp.getAttribute('aria-invalid') === 'true',
            });
          }

          // C. Native <select> dropdowns
          for (const sel of queryAllDeep('select')) {
            if (sel.disabled || !isVisible(sel)) continue;
            const lbl = getLabelForControl(sel);
            const options = [];
            let selectedLabel = '';
            for (const opt of Array.from(sel.options || [])) {
              const t = (opt.textContent || '').replace(/\s+/g, ' ').trim();
              const isPlaceholder =
                !opt.value ||
                /^(?:select|please select|choose|--|none|select an option)/i.test(t);
              if (!isPlaceholder && t) {
                options.push(t);
              }
              if (opt.selected && !isPlaceholder) {
                selectedLabel = t;
              }
            }
            nodes.push({
              id: ensureNodeId(sel),
              kind: 'select',
              label: lbl || sel.name || sel.id || 'Dropdown',
              nameAttr: sel.name || sel.id || '',
              required:
                sel.required || sel.getAttribute('aria-required') === 'true' || /\*/.test(lbl),
              currentValue: selectedLabel,
              options: options.slice(0, 40),
            });
          }

          // D. Custom ARIA Comboboxes / Listbox Triggers (Workday, Ashby, Greenhouse React-Select v5, Radix, HeadlessUI)
          for (const cb of queryAllDeep(
            '[role="combobox"], button[aria-haspopup="listbox"], [data-automation-id*="selectWidget"]',
          )) {
            if (cb.tagName === 'SELECT' || cb.disabled || cb.getAttribute('aria-disabled') === 'true') {
              continue;
            }
            const rsControl = cb.closest?.(
              '.select__control, [class*="select__control"], [class*="-control"]',
            );
            const rsShell =
              rsControl ||
              cb.closest?.(
                '.select-shell, .select__container, [class*="select__container" i]',
              );
            if (!isVisible(cb) && !(rsShell && isVisible(rsShell)) && !(cb.parentElement && isVisible(cb.parentElement))) {
              continue;
            }
            if (cb.closest?.('header, nav')) continue;
            const lbl = getLabelForControl(cb);
            if (/\b(search|language switcher|country selector)\b/i.test(lbl) && !cb.closest?.('form')) {
              continue;
            }
            const rsSingleVal = (
              (rsControl || rsShell)?.querySelector?.(
                '.select__single-value, [class*="single-value" i], [class*="singleValue"]',
              )?.innerText || ''
            )
              .replace(/\s+/g, ' ')
              .trim();
            const rawVal = (
              cb.tagName === 'INPUT'
                ? cb.value || rsSingleVal
                : cb.innerText || cb.textContent || ''
            )
              .replace(/\s+/g, ' ')
              .trim();
            const isPlaceholder =
              !rawVal ||
              /^(?:select|select\.\.\.|select one|please select|choose|--|search)/i.test(rawVal) ||
              rawVal === lbl;
            nodes.push({
              id: ensureNodeId(cb),
              kind: 'aria_combobox',
              label: lbl || 'Custom Dropdown',
              required:
                cb.getAttribute('aria-required') === 'true' ||
                cb.required ||
                /\*/.test(lbl),
              currentValue: isPlaceholder ? '' : rawVal,
              options: [],
            });
          }

          // E. Radio Groups (native <input type="radio"> fieldsets/names + ARIA [role="radiogroup"])
          const seenRadios = new Set();
          for (const fs of queryAllDeep('fieldset, [role="radiogroup"]')) {
            if (!isVisible(fs)) continue;
            const nativeRadios = queryAllDeep('input[type="radio"]', fs).filter((r) => !r.disabled);
            const ariaRadios =
              nativeRadios.length === 0
                ? queryAllDeep('[role="radio"]', fs).filter(
                    (r) => r.getAttribute('aria-disabled') !== 'true',
                  )
                : [];
            if (nativeRadios.length === 0 && ariaRadios.length === 0) continue;
            for (const r of nativeRadios) seenRadios.add(r);

            const groupLabel = (
              fs.querySelector?.('legend')?.textContent ||
              getLabelForControl(fs) ||
              ''
            )
              .replace(/\s+/g, ' ')
              .trim();

            const options = [];
            let currentValue = '';
            if (nativeRadios.length > 0) {
              for (const r of nativeRadios) {
                const rl = (getLabelForControl(r) || r.value || '').replace(/\s+/g, ' ').trim();
                if (rl) options.push(rl);
                if (r.checked) currentValue = rl || r.value || 'checked';
              }
            } else {
              for (const r of ariaRadios) {
                const rl = (r.innerText || r.textContent || r.getAttribute('aria-label') || '')
                  .replace(/\s+/g, ' ')
                  .trim();
                if (rl) options.push(rl);
                if (r.getAttribute('aria-checked') === 'true') currentValue = rl;
              }
            }
            if (options.length > 0) {
              nodes.push({
                id: ensureNodeId(fs),
                kind: 'radio_group',
                label: groupLabel || 'Multiple choice question',
                required:
                  fs.getAttribute('aria-required') === 'true' ||
                  /\*/.test(groupLabel) ||
                  nativeRadios.some((r) => r.required),
                currentValue,
                options: options.slice(0, 20),
              });
            }
          }

          // Standalone radio inputs not wrapped in a <fieldset>
          const standaloneByName = new Map();
          for (const r of queryAllDeep('input[type="radio"]')) {
            if (seenRadios.has(r) || r.disabled) continue;
            const key = r.name || r.id || '';
            if (!key) continue;
            if (!standaloneByName.has(key)) standaloneByName.set(key, []);
            standaloneByName.get(key).push(r);
          }
          for (const [nameKey, group] of standaloneByName.entries()) {
            const container =
              group[0].closest?.('.field, .form-field, .form-group, [data-qa], [data-testid], div') ||
              group[0];
            if (!isVisible(container)) continue;
            const options = [];
            let currentValue = '';
            for (const r of group) {
              const rl = (getLabelForControl(r) || r.value || '').replace(/\s+/g, ' ').trim();
              if (rl) options.push(rl);
              if (r.checked) currentValue = rl || r.value || 'checked';
            }
            const groupLbl = getLabelForControl(container) || nameKey;
            nodes.push({
              id: ensureNodeId(container),
              kind: 'radio_group',
              radioName: nameKey,
              label: groupLbl,
              required: group.some((r) => r.required) || /\*/.test(groupLbl),
              currentValue,
              options: options.slice(0, 20),
            });
          }

          // F. Checkboxes
          for (const chk of queryAllDeep('input[type="checkbox"]')) {
            if (chk.disabled) continue;
            const wrap = chk.closest?.('label, .field, .form-field, div') || chk;
            if (!isVisible(wrap)) continue;
            const lbl = getLabelForControl(chk);
            nodes.push({
              id: ensureNodeId(chk),
              kind: 'checkbox',
              label: lbl || chk.name || 'Checkbox',
              required:
                chk.required || chk.getAttribute('aria-required') === 'true' || /\*/.test(lbl),
              checked: Boolean(chk.checked),
            });
          }

          const formFieldCount = nodes.length;

          // G. Wizard Navigation, Section Expanders & Submit Action Buttons
          for (const btn of queryAllDeep(
            'button, input[type="submit"], input[type="button"], a[href], [role="button"], [role="tab"]',
          )) {
            if (btn.disabled || btn.getAttribute('aria-disabled') === 'true' || !isVisible(btn)) {
              continue;
            }
            if (btn.closest?.('header, nav, footer:not(form footer)')) {
              // Allow buttons inside form/modal footers, skip global site nav/footer links
              if (!btn.closest?.('form, [role="dialog"], [data-automation-id]')) continue;
            }
            const txt = (
              btn.innerText ||
              btn.textContent ||
              btn.value ||
              btn.getAttribute('aria-label') ||
              ''
            )
              .replace(/\s+/g, ' ')
              .trim();
            if (!txt || txt.length > 64) continue;
            if (
              /\b(cancel|back|previous|withdraw|delete|remove|sign\s+in|log\s+in|apply\s+with\s+linkedin|apply\s+with\s+indeed|share|cookie|reject|decline)\b/i.test(
                txt,
              )
            ) {
              continue;
            }

            let buttonRole = '';
            const autoId = (btn.getAttribute('data-automation-id') || '').toLowerCase();
            if (
              btn.id === 'submit_app' ||
              /^(?:submit|submit\s+application|send\s+application|complete\s+application|finish\s+application|confirm\s+(?:and|&)\s+submit)$/i.test(
                txt,
              ) ||
              (formFieldCount > 0 &&
                (btn.type === 'submit' || autoId.includes('submit')) &&
                /\b(submit|apply|send|finish|complete)\b/i.test(txt) &&
                !/\b(next|continue|review)\b/i.test(txt))
            ) {
              buttonRole = 'submit';
            } else if (/^(?:review|review\s+application|continue\s+to\s+review)$/i.test(txt)) {
              buttonRole = 'review_step';
            } else if (
              autoId === 'bottom-navigation-next-button' ||
              /^(?:next|continue|save\s+(?:and|&)\s+continue|save\s+(?:and|&)\s+next|next\s+step|proceed)$/i.test(
                txt,
              )
            ) {
              buttonRole = 'next_step';
            } else if (
              formFieldCount === 0 &&
              /^(?:apply|apply\s+now|apply\s+for\s+this\s+(?:job|role|position)|apply\s+online|start\s+application|application)$/i.test(
                txt,
              )
            ) {
              buttonRole = 'open_apply';
            } else if (
              btn.getAttribute('aria-expanded') === 'false' &&
              /\b(?:add|expand)\s+(?:work\s+experience|resume|cv|questions|additional|details)\b/i.test(
                txt,
              )
            ) {
              buttonRole = 'expand_section';
            }

            if (buttonRole) {
              nodes.push({
                id: ensureNodeId(btn),
                kind: 'button',
                buttonRole,
                label: txt,
              });
            }
          }

          return {
            isTopFrame,
            frameUrl: window.location.href,
            pageTitle: document.title || '',
            stepTitle,
            hasCaptcha,
            uploadInProgress,
            confirmed,
            confirmationSignal,
            validationErrors: Array.from(new Set(validationErrors)).slice(0, 8),
            formFieldCount,
            nodes: nodes.slice(0, 65),
          };
        };

        const frameRes = await chrome.scripting.executeScript({
          target: { tabId, allFrames: true },
          world: 'MAIN',
          func: captureSnapshotInMainWorld,
        });
        const frames = (frameRes || []).map((e) => e?.result).filter(Boolean);
        const top = frames.find((f) => f.isTopFrame) || frames[0] || {};
        const mergedNodes = [];
        const mergedErrors = [];
        let anyCaptcha = false;
        let anyUploading = false;
        let confirmedFrame = null;
        let totalFields = 0;
        let bestStepTitle = '';

        for (const fr of frames) {
          if (fr.hasCaptcha) anyCaptcha = true;
          if (fr.uploadInProgress) anyUploading = true;
          if (fr.confirmed && !confirmedFrame) confirmedFrame = fr;
          totalFields += fr.formFieldCount || 0;
          if (!bestStepTitle && fr.stepTitle && !fr.isTopFrame) bestStepTitle = fr.stepTitle;
          for (const err of fr.validationErrors || []) {
            if (!mergedErrors.includes(err)) mergedErrors.push(err);
          }
          for (const nd of fr.nodes || []) {
            mergedNodes.push({ ...nd, isTopFrame: fr.isTopFrame });
          }
        }
        if (!bestStepTitle) bestStepTitle = top.stepTitle || top.pageTitle || 'Application Step';

        sendResponse({
          ok: true,
          snapshot: {
            url: top.frameUrl || '',
            pageTitle: top.pageTitle || '',
            stepTitle: bestStepTitle,
            hasCaptcha: anyCaptcha,
            uploadInProgress: anyUploading,
            confirmed: Boolean(confirmedFrame),
            confirmationSignal: confirmedFrame?.confirmationSignal || '',
            validationErrors: mergedErrors,
            formFieldCount: totalFields,
            nodes: mergedNodes,
          },
        });
      } catch (err) {
        sendResponse({ ok: false, error: String(err) });
      }
    })();
    return true;
  }

  if (msg?.action === 'ROLECRAFT_EXECUTE_A11Y_FORM_ACTIONS') {
    (async () => {
      if (uploadOperationLock) {
        sendResponse({ ok: true, result: { state: 'busy' } });
        return;
      }
      uploadOperationLock = true;
      try {
        await assertSafeTargetTab(tabId, senderUrl);
        const p = msg.payload || {};
        const cleanResumeName = sanitizePdfFilename(p.pdfFilename || 'Tailored_CV.pdf');
        const cleanCoverName = p.coverLetterFilename
          ? sanitizePdfFilename(p.coverLetterFilename)
          : '';
        if (p.pdfBase64) {
          const pdfCheck = verifyPdfBase64Integrity(p.pdfBase64);
          if (!pdfCheck.valid) {
            sendResponse({
              ok: false,
              error: 'Compiled CV PDF failed pre-upload binary integrity check (%PDF-1. / %%EOF).',
            });
            return;
          }
        }

        const executeActionsInMainWorld = async (opts) => {
          const {
            actions = [],
            pdfBase64 = '',
            pdfFilename = 'Tailored_CV.pdf',
            coverLetterPdfBase64 = '',
            coverLetterFilename = 'Tailored_CoverLetter.pdf',
          } = opts || {};

          const collectRoots = (start) => {
            const roots = [];
            const seen = new Set();
            const visit = (r) => {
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
            };
            visit(start || document);
            return roots;
          };

          const findByNodeId = (nodeId) => {
            if (!nodeId) return null;
            for (const r of collectRoots(document)) {
              try {
                const found = r.querySelector(`[data-rc-a11y-id="${CSS.escape(nodeId)}"]`);
                if (found) return found;
              } catch {
                // Ignore
              }
            }
            return null;
          };

          const norm = (s) =>
            String(s || '')
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, ' ')
              .trim();

          const setNativeValue = (el, val) => {
            const strVal = String(val ?? '');
            if (el.value === strVal) return true;
            const proto =
              el.tagName === 'TEXTAREA'
                ? window.HTMLTextAreaElement.prototype
                : el.tagName === 'SELECT'
                  ? window.HTMLSelectElement.prototype
                  : window.HTMLInputElement.prototype;
            const desc = Object.getOwnPropertyDescriptor(proto, 'value');
            try {
              el.dispatchEvent(new window.Event('focus', { bubbles: true }));
            } catch {
              // Ignore
            }
            if (desc && desc.set) desc.set.call(el, strVal);
            else el.value = strVal;
            el.dispatchEvent(new window.Event('input', { bubbles: true, composed: true }));
            el.dispatchEvent(new window.Event('change', { bubbles: true, composed: true }));
            el.dispatchEvent(new window.Event('blur', { bubbles: true, composed: true }));
            return true;
          };

          const attachInMemoryPdf = (fileInput, b64, fname) => {
            if (!fileInput || !b64 || !fname) {
              return { attached: false, byteSize: 0, headerVerified: false };
            }
            const bin = window.atob(b64);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            const hdr = String.fromCharCode(...bytes.slice(0, 7));
            const trl = String.fromCharCode(...bytes.slice(Math.max(0, bytes.length - 48)));
            const headerOk = bytes.length >= 900 && hdr === '%PDF-1.' && trl.includes('%%EOF');
            if (!headerOk) return { attached: false, byteSize: bytes.length, headerVerified: false };

            const file = new window.File([bytes], fname, {
              type: 'application/pdf',
              lastModified: Date.now(),
            });
            const dt = new window.DataTransfer();
            dt.items.add(file);
            if (fileInput._valueTracker && typeof fileInput._valueTracker.setValue === 'function') {
              try {
                fileInput._valueTracker.setValue('');
              } catch {
                // Ignore
              }
            }
            const desc = Object.getOwnPropertyDescriptor(
              window.HTMLInputElement.prototype,
              'files',
            );
            if (desc && desc.set) desc.set.call(fileInput, dt.files);
            else fileInput.files = dt.files;

            fileInput.dispatchEvent(new window.Event('input', { bubbles: true, composed: true }));
            fileInput.dispatchEvent(new window.Event('change', { bubbles: true, composed: true }));

            let ok =
              Boolean(fileInput.files) &&
              fileInput.files.length >= 1 &&
              fileInput.files[0].size === bytes.length;

            const dropzone = fileInput.closest?.(
              '[data-testid*="dropzone" i], [data-qa*="dropzone" i], [class*="dropzone" i], [class*="file-drop" i]',
            );
            if (!ok && dropzone) {
              try {
                dropzone.dispatchEvent(
                  new window.DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }),
                );
                ok = true;
              } catch {
                // Ignore
              }
            }
            return { attached: ok, byteSize: bytes.length, headerVerified: headerOk };
          };

          const executed = [];
          let resumeUploaded = false;
          let coverLetterUploaded = false;
          let cvByteSize = 0;
          let pdfHeaderVerified = false;

          for (const act of actions) {
            if (!act || !act.nodeId || !act.op) continue;
            const el = findByNodeId(act.nodeId);
            if (!el) continue;

            if (act.op === 'attach_pdf') {
              const isCover = act.docRole === 'cover_letter';
              const b64 = isCover ? coverLetterPdfBase64 : pdfBase64;
              const fname = isCover ? coverLetterFilename : pdfFilename;
              if (!b64) continue;
              const res = attachInMemoryPdf(el, b64, fname);
              if (res.attached) {
                if (isCover) {
                  coverLetterUploaded = true;
                } else {
                  resumeUploaded = true;
                  cvByteSize = res.byteSize;
                  pdfHeaderVerified = res.headerVerified;
                }
                executed.push({
                  nodeId: act.nodeId,
                  op: act.op,
                  label: act.label || fname,
                  appliedValue: fname,
                });
              }
            } else if (act.op === 'fill') {
              if (act.value !== undefined && String(act.value).trim() !== '') {
                setNativeValue(el, act.value);
                executed.push({
                  nodeId: act.nodeId,
                  op: act.op,
                  label: act.label || '',
                  appliedValue: String(act.value),
                });
              }
            } else if (act.op === 'select') {
              const want = norm(act.value);
              const sponsorshipNoRe =
                /^(?:no\b|no[,\s.—:-]|i\s+do\s+not\s+(?:require|need)\b|i\s+will\s+not\s+(?:require|need)\b|do\s+not\s+(?:require|need)\s+(?:visa\s+)?sponsorship\b|not\s+required\b|no\s+(?:visa\s+)?sponsorship\b)/i;
              const opts = Array.from(el.options || []).filter((o) => o.value !== '');
              const matched =
                (act.deiPolicy === 'sponsorship_no'
                  ? opts.find((o) => sponsorshipNoRe.test((o.textContent || '').trim()))
                  : null) ||
                opts.find((o) => norm(o.textContent) === want || norm(o.value) === want) ||
                (want === 'no'
                  ? opts.find((o) => sponsorshipNoRe.test((o.textContent || '').trim()))
                  : want === 'yes'
                    ? opts.find((o) => /^yes\b/i.test((o.textContent || '').trim()))
                    : want.length >= 4
                      ? opts.find(
                          (o) =>
                            norm(o.textContent).includes(want) ||
                            want.includes(norm(o.textContent)),
                        )
                      : null) ||
                null;
              if (matched) {
                setNativeValue(el, matched.value);
                executed.push({
                  nodeId: act.nodeId,
                  op: act.op,
                  label: act.label || '',
                  appliedValue: (matched.textContent || matched.value || '').trim(),
                });
              }
            } else if (act.op === 'select_aria') {
              const want = norm(act.value);
              const deiDeclineRe =
                /\b(prefer\s+not\s+to\s*(?:say|answer|disclose|respond|share|state)?|don['’]?t\s+wish\s+to\s*(?:answer|say|disclose|respond|self[- ]identify)?|do\s+not\s+wish\s+to\s*(?:answer|say|disclose|respond|self[- ]identify)?|wish\s+not\s+to\s*(?:answer|say|disclose)|decline\s+to\s*(?:answer|state|self[- ]identify|disclose|respond)?|choose\s+not\s+to\s*(?:disclose|answer|say|self[- ]identify)|rather\s+not\s+(?:say|answer|disclose)|not\s+disclosed|i\s+prefer\s+not)\b/i;
              const deiNoRe =
                /^no\b|^no,\s+i\s+(?:do\s+not|don['’]?t)|^i\s+am\s+not\s+a\s+(?:protected\s+)?veteran/i;
              const sponsorshipNoRe =
                /^(?:no\b|no[,\s.—:-]|i\s+do\s+not\s+(?:require|need)\b|i\s+will\s+not\s+(?:require|need)\b|do\s+not\s+(?:require|need)\s+(?:visa\s+)?sponsorship\b|not\s+required\b|no\s+(?:visa\s+)?sponsorship\b)/i;

              const queryVisibleOptions = () => {
                const found = [];
                const seenOpt = new Set();
                for (const r of collectRoots(document)) {
                  try {
                    for (const o of r.querySelectorAll(
                      '[role="option"], .select__option, [id*="react-select-"][id*="-option-"], [data-automation-id="promptOption"], li[role="menuitem"], [cmdk-item]',
                    )) {
                      if (seenOpt.has(o)) continue;
                      const rc = o.getBoundingClientRect();
                      if (rc.width > 0 && rc.height > 0) {
                        seenOpt.add(o);
                        found.push(o);
                      }
                    }
                  } catch {
                    // Ignore
                  }
                }
                return found;
              };

              const rsControl = el.closest?.(
                '.select__control, .select-shell, [class*="select__control"], [class*="-control"]',
              );
              const rsIndicator = rsControl?.querySelector?.(
                '.select__dropdown-indicator, [class*="dropdown-indicator" i], button[aria-label*="toggle" i], button[aria-label*="open" i]',
              );
              const openTarget = rsIndicator || rsControl || el;
              const dispatchMousePress = (target) => {
                if (!target) return;
                try {
                  el.focus?.();
                  target.dispatchEvent(
                    new window.PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }),
                  );
                  target.dispatchEvent(
                    new window.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }),
                  );
                  target.dispatchEvent(
                    new window.PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0 }),
                  );
                  target.dispatchEvent(
                    new window.MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }),
                  );
                } catch {
                  // Ignore
                }
              };
              const openMenuForTarget = async (target) => {
                if (!target) return [];
                dispatchMousePress(target);
                await new Promise((r) => window.setTimeout(r, 65));
                let visible = queryVisibleOptions();
                if (visible.length === 0) {
                  try {
                    if (target === el) {
                      el.click();
                    } else {
                      target.click?.();
                    }
                  } catch {
                    // Ignore
                  }
                  await new Promise((r) => window.setTimeout(r, 75));
                  visible = queryVisibleOptions();
                }
                return visible;
              };
              let optionEls = await openMenuForTarget(openTarget);
              if (optionEls.length === 0 && rsControl && openTarget !== rsControl) {
                optionEls = await openMenuForTarget(rsControl);
              }
              if (optionEls.length === 0) {
                try {
                  el.focus?.();
                  el.dispatchEvent(
                    new window.KeyboardEvent('keydown', {
                      key: 'ArrowDown',
                      code: 'ArrowDown',
                      keyCode: 40,
                      which: 40,
                      bubbles: true,
                    }),
                  );
                } catch {
                  // Ignore
                }
                await new Promise((r) => window.setTimeout(r, 90));
                optionEls = queryVisibleOptions();
              }

              let pick = null;
              if (act.deiPolicy === 'sponsorship_no') {
                pick =
                  optionEls.find((o) => sponsorshipNoRe.test((o.textContent || '').trim())) ||
                  null;
              } else if (act.deiPolicy === 'no_first') {
                pick =
                  optionEls.find((o) => deiNoRe.test((o.textContent || '').trim())) ||
                  optionEls.find((o) => deiDeclineRe.test((o.textContent || '').trim())) ||
                  null;
              } else if (act.deiPolicy === 'decline_first') {
                pick =
                  optionEls.find((o) => deiDeclineRe.test((o.textContent || '').trim())) ||
                  optionEls.find((o) => deiNoRe.test((o.textContent || '').trim())) ||
                  null;
              }
              if (!pick) {
                pick =
                  optionEls.find((o) => norm(o.textContent) === want) ||
                  (want === 'no'
                    ? optionEls.find((o) => sponsorshipNoRe.test((o.textContent || '').trim()))
                    : want === 'yes'
                      ? optionEls.find((o) => /^yes\b/i.test((o.textContent || '').trim()))
                      : want.length >= 4
                        ? optionEls.find(
                            (o) =>
                              norm(o.textContent).includes(want) ||
                              want.includes(norm(o.textContent)),
                          )
                        : null) ||
                  (act.preferNegative
                    ? optionEls.find((o) => sponsorshipNoRe.test((o.textContent || '').trim())) ||
                      optionEls.find((o) => deiDeclineRe.test((o.textContent || '').trim()))
                    : optionEls.find((o) =>
                        /^yes\b|united kingdom|authorized|fluent|native/i.test(
                          (o.textContent || '').trim(),
                        ),
                      )) ||
                  (act.deiPolicy === 'sponsorship_no' ? null : optionEls[0]) ||
                  null;
              }

              if (pick) {
                const chosenTxt = (pick.innerText || pick.textContent || '').replace(/\s+/g, ' ').trim();
                try {
                  pick.dispatchEvent(
                    new window.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }),
                  );
                  pick.dispatchEvent(
                    new window.MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }),
                  );
                } catch {
                  // Ignore
                }
                pick.click();
                await new Promise((r) => window.setTimeout(r, 45));
                executed.push({
                  nodeId: act.nodeId,
                  op: act.op,
                  label: act.label || '',
                  appliedValue: chosenTxt,
                });
              } else {
                try {
                  el.dispatchEvent(
                    new window.KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }),
                  );
                } catch {
                  // Ignore
                }
              }
            } else if (act.op === 'click_radio') {
              const want = norm(act.value);
              const sponsorshipNoRe =
                /^(?:no\b|no[,\s.—:-]|i\s+do\s+not\s+(?:require|need)\b|i\s+will\s+not\s+(?:require|need)\b|do\s+not\s+(?:require|need)\s+(?:visa\s+)?sponsorship\b|not\s+required\b|no\s+(?:visa\s+)?sponsorship\b)/i;
              const radios = Array.from(el.querySelectorAll('input[type="radio"]')).filter(
                (r) => !r.disabled,
              );
              if (radios.length > 0) {
                const getRLbl = (r) => {
                  let t = '';
                  if (r.id) {
                    try {
                      t =
                        document.querySelector(`label[for="${CSS.escape(r.id)}"]`)?.textContent ||
                        '';
                    } catch {
                      // Ignore
                    }
                  }
                  return ((t || r.closest?.('label')?.textContent || '') + ' ' + (r.value || ''))
                    .replace(/\s+/g, ' ')
                    .trim();
                };
                const targetR =
                  (act.deiPolicy === 'sponsorship_no'
                    ? radios.find((r) => sponsorshipNoRe.test(getRLbl(r)))
                    : null) ||
                  radios.find((r) => norm(getRLbl(r)) === want || norm(r.value) === want) ||
                  (want === 'no'
                    ? radios.find((r) => sponsorshipNoRe.test(getRLbl(r)))
                    : want === 'yes'
                      ? radios.find((r) => /^yes\b/i.test(getRLbl(r)))
                      : want.length >= 4
                        ? radios.find((r) => {
                            const rl = norm(getRLbl(r));
                            return rl && (rl.includes(want) || want.includes(rl));
                          })
                        : null) ||
                  null;
                if (targetR) {
                  targetR.click();
                  if (!targetR.checked && targetR.id) {
                    try {
                      document.querySelector(`label[for="${CSS.escape(targetR.id)}"]`)?.click();
                    } catch {
                      // Ignore
                    }
                  }
                  executed.push({
                    nodeId: act.nodeId,
                    op: act.op,
                    label: act.label || '',
                    appliedValue: getRLbl(targetR),
                  });
                }
              } else {
                const ariaRadios = Array.from(el.querySelectorAll('[role="radio"]'));
                const targetAria =
                  (act.deiPolicy === 'sponsorship_no'
                    ? ariaRadios.find((r) => sponsorshipNoRe.test((r.textContent || '').trim()))
                    : null) ||
                  ariaRadios.find((r) => norm(r.textContent) === want) ||
                  (want === 'no'
                    ? ariaRadios.find((r) => sponsorshipNoRe.test((r.textContent || '').trim()))
                    : want === 'yes'
                      ? ariaRadios.find((r) => /^yes\b/i.test((r.textContent || '').trim()))
                      : want.length >= 4
                        ? ariaRadios.find((r) => norm(r.textContent).includes(want))
                        : null) ||
                  null;
                if (targetAria) {
                  targetAria.click();
                  executed.push({
                    nodeId: act.nodeId,
                    op: act.op,
                    label: act.label || '',
                    appliedValue: (targetAria.textContent || '').trim(),
                  });
                }
              }
            } else if (act.op === 'check') {
              if (!el.checked) {
                el.click();
                executed.push({
                  nodeId: act.nodeId,
                  op: act.op,
                  label: act.label || '',
                  appliedValue: 'Checked',
                });
              }
            } else if (act.op === 'click') {
              // Hard CAPTCHA safety stop right before clicking any button
              const hasCap = Array.from(
                document.querySelectorAll(
                  'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare.com"], .g-recaptcha, .h-captcha, .cf-turnstile, altcha-widget',
                ),
              ).some((c) => {
                const rc = c.getBoundingClientRect();
                return rc.width > 0 && rc.height > 0;
              });
              if (hasCap) {
                return {
                  captchaBlocked: true,
                  executed,
                  resumeUploaded,
                  coverLetterUploaded,
                  cvByteSize,
                  pdfHeaderVerified,
                };
              }
              el.click();
              executed.push({
                nodeId: act.nodeId,
                op: 'click',
                buttonRole: act.buttonRole || '',
                label: act.label || (el.innerText || el.textContent || '').trim(),
                appliedValue: 'Clicked',
              });
            }
          }

          return {
            captchaBlocked: false,
            executed,
            resumeUploaded,
            coverLetterUploaded,
            cvByteSize,
            pdfHeaderVerified,
          };
        };

        const execRes = await chrome.scripting.executeScript({
          target: { tabId, allFrames: true },
          world: 'MAIN',
          func: executeActionsInMainWorld,
          args: [
            {
              actions: Array.isArray(p.actions) ? p.actions : [],
              pdfBase64: p.pdfBase64 || '',
              pdfFilename: cleanResumeName,
              coverLetterPdfBase64: p.coverLetterPdfBase64 || '',
              coverLetterFilename: cleanCoverName,
            },
          ],
        });

        const frames = (execRes || []).map((e) => e?.result).filter(Boolean);
        const allExecuted = [];
        let anyResume = false;
        let anyCover = false;
        let maxBytes = 0;
        let headerOk = false;
        let captchaBlocked = false;

        for (const fr of frames) {
          if (fr.captchaBlocked) captchaBlocked = true;
          if (fr.resumeUploaded) anyResume = true;
          if (fr.coverLetterUploaded) anyCover = true;
          if (fr.cvByteSize > maxBytes) maxBytes = fr.cvByteSize;
          if (fr.pdfHeaderVerified) headerOk = true;
          for (const ex of fr.executed || []) allExecuted.push(ex);
        }

        sendResponse({
          ok: true,
          result: {
            captchaBlocked,
            executed: allExecuted,
            resumeUploaded: anyResume,
            coverLetterUploaded: anyCover,
            cvByteSize: maxBytes,
            pdfHeaderVerified: headerOk,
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

  if (msg?.action === 'ROLECRAFT_LIST_LINKEDIN_JOBS_IN_TAB') {
    (async () => {
      try {
        await assertSafeTargetTab(tabId, senderUrl);
        const selectJobId = String(msg?.selectJobId || '').trim();
        const inspectLinkedInJobList = (opts) => {
          const { targetSelectId = '' } = opts || {};
          if (
            !/(?:^|\.)linkedin\.com$/i.test(window.location.hostname || '') ||
            !window.location.pathname.startsWith('/jobs')
          ) {
            return { onJobsPage: false, jobs: [], selected: false };
          }

          const cardNodes = Array.from(
            document.querySelectorAll(
              '[data-job-id], [data-occludable-job-id], li.jobs-search-results__list-item, .job-card-container',
            ),
          );

          const seenIds = new Set();
          const jobs = [];
          let selected = false;

          for (const card of cardNodes) {
            const link = card.querySelector('a[href*="/jobs/view/"]');
            const hrefId = (link?.getAttribute('href') || '').match(
              /\/jobs\/view\/(?:[^/?#]*?-)?(\d{7,15})/,
            )?.[1];
            const jobId =
              card.getAttribute('data-job-id') ||
              card.getAttribute('data-occludable-job-id') ||
              hrefId ||
              '';
            if (!jobId || seenIds.has(jobId)) continue;
            seenIds.add(jobId);

            if (targetSelectId && jobId === targetSelectId) {
              try {
                card.scrollIntoView({ block: 'center', behavior: 'smooth' });
              } catch {
                // Ignore
              }
              (link || card).click();
              selected = true;
            }

            const titleRaw = (
              (link?.querySelector('strong') ||
                card.querySelector('.job-card-list__title, .artdeco-entity-lockup__title') ||
                link)?.innerText || ''
            )
              .split('\n')[0]
              .replace(/\s+with\s+verification$/i, '')
              .replace(/\s+/g, ' ')
              .trim();
            const compRaw = (
              card.querySelector(
                '.artdeco-entity-lockup__subtitle, .job-card-container__primary-description',
              )?.innerText || ''
            )
              .split('\n')[0]
              .replace(/\s+/g, ' ')
              .trim();
            const locRaw = (
              card.querySelector('.artdeco-entity-lockup__caption, .job-card-container__metadata-item')
                ?.innerText || ''
            )
              .split('\n')[0]
              .replace(/\s+/g, ' ')
              .trim();
            const fullCardTxt = (card.innerText || '').toLowerCase();

            if (titleRaw) {
              jobs.push({
                job_id: jobId,
                job_title: titleRaw,
                company_name: compRaw || 'Employer',
                location: locRaw || 'United Kingdom',
                is_easy_apply: fullCardTxt.includes('easy apply'),
                is_applied: /\bapplied\b/.test(fullCardTxt),
                job_url: `https://www.linkedin.com/jobs/view/${jobId}/`,
              });
            }
          }

          return {
            onJobsPage: true,
            selected,
            jobs: jobs.slice(0, 30),
          };
        };

        const res = await chrome.scripting.executeScript({
          target: { tabId },
          world: 'MAIN',
          func: inspectLinkedInJobList,
          args: [{ targetSelectId: selectJobId }],
        });
        sendResponse({ ok: true, ...(res?.[0]?.result || { onJobsPage: false, jobs: [] }) });
      } catch (err) {
        sendResponse({ ok: false, error: String(err) });
      }
    })();
    return true;
  }

  return false;
});
