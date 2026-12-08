(() => {
  if (window.__rolecraftContentLoadedV12) return;
  window.__rolecraftContentLoadedV12 = true;

  // Clean up any older v0.3-v0.8.0 widget DOM if extension was reloaded live
  const legacyRoot = document.getElementById('rolecraft-ext-root');
  if (legacyRoot) {
    legacyRoot.remove();
  }

  const SERVER_BASE = 'http://127.0.0.1:8080';
  let minimized = false;
  let busy = false;
  let handsFreeEnabled = true;
  let autoSubmitEnabled = true;
  let syncedCandidateName = '';
  let statusTone = 'ok';
  let statusText =
    'Auto-Pilot ON: Scans full JD behind "... more", then Easy Apply → Next → Upload CV → Submit application.';
  let cachedPackage = null;
  let studioLatestDraft = null;
  let scrapedJobCache = null;
  let activeJobKey = '';
  let activeJobSwitchedAt = Date.now();
  let pdfAttachedSignature = '';
  let applicationSubmittedSignature = '';
  let autoOpenArmed = false;
  let autoOpenAttempts = 0;
  let autoAdvanceAttempts = 0;
  let postResumeAdvanceAttempts = 0;
  let attachInFlight = false;
  let autoBuildInFlight = false;
  let roleTitleOverride = '';
  let companyNameOverride = '';
  let showRoleEditor = false;
  const autoTriggeredJobKeys = new Set();
  const expandedMoreJobKeys = new Set();
  const submittedJobKeys = new Set();

  const STOP_WORDS = new Set([
    'the', 'and', 'for', 'with', 'that', 'this', 'from', 'your', 'you', 'will', 'are', 'our',
    'have', 'has', 'not', 'but', 'all', 'can', 'who', 'what', 'when', 'where', 'how', 'why',
    'into', 'over', 'across', 'within', 'their', 'they', 'them', 'role', 'team', 'work', 'working',
    'experience', 'years', 'looking', 'join', 'company', 'ability', 'strong', 'skills', 'using',
    'including', 'preferred', 'required', 'must', 'plus', 'bonus', 'about', 'responsibilities',
  ]);

  function isInvalidScrapedJobTitle(raw) {
    const t = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!t || t.length < 3 || t.length > 120) return true;
    // Reject dates / timestamps mistaken for role titles (e.g. "May 2024", "2023 - Present")
    if (
      /^(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{4}\b/i.test(
        t,
      ) ||
      /^(?:19|20)\d{2}\s*(?:[-–—]|\bto\b)/i.test(t)
    ) {
      return true;
    }
    // Reject salary / compensation pills (e.g. "40K GBP/yr - 48K GBP/yr", "£40,000 - £48,000/yr")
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
      /^(apply to |about the (?:job|company)|life at\b|meet the hiring team|how your profile|how you (?:match|fit|compare)|help us improve|give feedback|share feedback|report this job|is this job|are these results|did you find|rate this|tell us|use ai\b|assess (?:your|how)|ai[- ]powered|ask ai\b|am i a good fit|show match|explore how|job search faster|try premium|unlock premium|people you can|similar jobs|more jobs|jobs you might|other jobs|related jobs|people also viewed|top job picks|jobs\b|recommended for you|search results|benefits found|set alert|job alert|create alert|sign in|join now|skip to|notifications\b|messaging\b|resume\b|contact info|easy apply$|save$|saved$|share$|follow$|following$|linkedin role$|target role$|full[- ]time$|part[- ]time$|contract$|temporary$|permanent$|internship$|hybrid$|remote$|on[- ]site$|actively reviewing|promoted by|responses managed|\d+\+?\s+applicants|\d+\s+(?:minute|hour|day|week|month)s?\s+ago)/i.test(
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

  function normStr(s) {
    return String(s || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  function extractJobIdFromHref(href) {
    const viewM = String(href || '').match(/\/jobs\/view\/(?:[^/?#]*?-)?(\d{7,15})/);
    if (viewM && viewM[1]) return viewM[1];
    const curM = String(href || '').match(/[?&]currentJobId=(\d{7,15})/);
    if (curM && curM[1]) return curM[1];
    return '';
  }

  function computeJobKey(job) {
    if (!job) return '';
    const id = job.job_id || extractJobIdFromHref(window.location.href);
    const t = normStr(job.job_title);
    const c = normStr(job.company_name);
    if (id) return `id:${id}`;
    return `tc:${t}::${c}`;
  }

  /**
   * Strict guard so an old CV from a previous job is NEVER displayed or uploaded when viewing a different job on LinkedIn!
   */
  function doesDraftMatchActiveJob(draft, job) {
    if (!draft || !draft.pdf_base64 || !job) return false;
    if (Date.now() - (draft.stagedAt || 0) > 25 * 60 * 1000) return false;

    const pageJobId = job.job_id || extractJobIdFromHref(window.location.href);
    const draftJobId = String(draft.job_id || extractJobIdFromHref(draft.job_url || '')).trim();

    if (draftJobId && pageJobId) {
      return draftJobId === pageJobId;
    }
    if (draftJobId && !pageJobId) {
      return false;
    }

    const dComp = normStr(draft.company_name);
    const pComp = normStr(job.company_name);
    if (!dComp || !pComp || pComp === 'hiring company') {
      return false;
    }
    if (dComp !== pComp) {
      return false;
    }

    const dTitle = normStr(draft.job_title);
    const pTitle = normStr(job.job_title);
    if (!dTitle || !pTitle || pTitle === 'linkedin role') return true;
    return dTitle === pTitle || dTitle.includes(pTitle) || pTitle.includes(dTitle);
  }

  function collectRootsLocal(startRoot) {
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
        if (n.tagName === 'IFRAME') {
          try {
            if (n.contentDocument) visit(n.contentDocument);
          } catch {
            // Cross-origin iframe
          }
        }
        n = walker.nextNode();
      }
    }
    visit(startRoot || document);
    return roots;
  }

  function queryAllDeepLocal(selector, startRoot) {
    const out = [];
    for (const r of collectRootsLocal(startRoot)) {
      try {
        const list = r.querySelectorAll(selector);
        for (const el of list) out.push(el);
      } catch {
        // Ignore
      }
    }
    return out;
  }

  /**
   * Reads human-visible text across open ShadowRoots while skipping <style>, <script>, <svg>, <template>,
   * so large <style> CSS blocks inside #interop-outlet NEVER hide the open Easy Apply modal!
   */
  function getVisibleDeepTextLocal(rootEl) {
    const IGNORED = new Set(['STYLE', 'SCRIPT', 'NOSCRIPT', 'TEMPLATE', 'SVG']);
    const chunks = [];
    for (const r of collectRootsLocal(rootEl)) {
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
            if (IGNORED.has(p.tagName)) {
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

  function isInsideLeftSearchListLocal(el) {
    if (!el || !el.closest) return false;
    return Boolean(
      el.closest(
        '.scaffold-layout__list, .jobs-search-results-list, .jobs-search-two-pane__results, [role="dialog"], nav, header',
      ),
    );
  }

  function hasVisibleEasyApplyModalLocal() {
    const dialogs = queryAllDeepLocal(
      '.jobs-easy-apply-modal, [data-test-modal-id="easy-apply-modal"], #interop-outlet [role="dialog"], #interop-outlet dialog[open], .artdeco-modal[role="dialog"], dialog[open], [role="dialog"], [aria-modal="true"]',
    );
    return dialogs.some((el) => {
      if (el.closest && el.closest('.msg-overlay-conversation-bubble, .global-nav')) return false;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return false;
      const txt = (
        (el.getAttribute('aria-label') || '') +
        ' ' +
        getVisibleDeepTextLocal(el)
      ).toLowerCase();
      return (
        txt.includes('apply to ') ||
        txt.includes('easy apply') ||
        txt.includes('upload resume') ||
        txt.includes('upload cv') ||
        txt.includes('resume') ||
        txt.includes('contact info') ||
        txt.includes('review your application') ||
        txt.includes('submit application') ||
        txt.includes('application sent') ||
        txt.includes('your application was sent')
      );
    });
  }

  function scrapeActiveJobLocal() {
    const jobId = extractJobIdFromHref(window.location.href);

    let modalCompany = '';
    const dialogHeadings = queryAllDeepLocal('[role="dialog"] h1, [role="dialog"] h2, [role="dialog"] h3');
    for (const h of dialogHeadings) {
      const m = getVisibleDeepTextLocal(h).match(/^Apply to\s+(.+)$/i);
      if (m && m[1]) {
        modalCompany = m[1].replace(/\s+modal$/i, '').trim();
        break;
      }
    }

    // Target ONLY LinkedIn's right-hand active job detail pane so left-rail list cards never pollute the title!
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
      const found = queryAllDeepLocal(sel, document).find((el) => getVisibleDeepTextLocal(el).length > 40);
      if (found) {
        detailRoot = found;
        break;
      }
    }
    const hasLeftRail =
      queryAllDeepLocal('.scaffold-layout__list, .jobs-search-results-list', document).length > 0;
    const scope = detailRoot || (!hasLeftRail ? document.querySelector('main') || document : document);

    const isDirectJobViewPage = /^\/jobs\/view\//i.test(window.location.pathname || '');
    const cleanDocTitle = (document.title || '').replace(/^\(\d+\)\s*/, '').trim();
    const docParts = cleanDocTitle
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

    let domTitle = '';

    // 1. On direct /jobs/view/<id>/ pages, LinkedIn's <title> ("Account Manager | Stonor Search | LinkedIn") is 100% canonical!
    if (isDirectJobViewPage && docParts[0] && !isInvalidScrapedJobTitle(docParts[0])) {
      domTitle = docParts[0];
    }

    // 2. Exact active jobId link (matches both /jobs/view/12345 and slugged /jobs/view/role-name-12345/)
    if (!domTitle && jobId) {
      for (const lnk of queryAllDeepLocal(
        `a[href*="/jobs/view/"][href*="${jobId}"], [data-job-id="${jobId}"] a, [data-occludable-job-id="${jobId}"] a`,
        document,
      )) {
        if (
          lnk.closest?.(
            'aside, footer, [class*="feedback"], [class*="survey"], [class*="upsell"], [class*="premium"]',
          )
        ) {
          continue;
        }
        const strong = lnk.querySelector('strong') || lnk;
        const t = (strong.innerText || strong.textContent || '')
          .split('\n')[0]
          .replace(/\s+/g, ' ')
          .trim();
        if (!isInvalidScrapedJobTitle(t)) {
          domTitle = t;
          break;
        }
      }
    }

    // 3. Explicit LinkedIn job-title selectors & h1 FIRST (before generic links or h2 inside the right detail pane)
    if (!domTitle) {
      for (const sel of [
        '.job-details-jobs-unified-top-card__job-title',
        '.jobs-unified-top-card__job-title',
        '.top-card-layout__title',
        'h1',
        '.job-details-jobs-unified-top-card__container--two-pane a[href*="/jobs/view/"]',
        'a[href*="/jobs/view/"]',
        'h2',
      ]) {
        for (const el of queryAllDeepLocal(sel, scope)) {
          if (isInsideLeftSearchListLocal(el)) continue;
          if (
            el.closest?.(
              'aside, footer, [role="banner"], [role="alert"], [class*="premium"], [class*="coach"], [class*="upsell"], [class*="feedback"], [class*="survey"], [class*="similar"], [class*="footer"]',
            )
          ) {
            continue;
          }
          const t = (el.innerText || el.textContent || '')
            .split('\n')[0]
            .replace(/\s+/g, ' ')
            .trim();
          if (!isInvalidScrapedJobTitle(t)) {
            domTitle = t;
            break;
          }
        }
        if (domTitle) break;
      }
    }

    let domComp = isDirectJobViewPage && docParts[1] ? docParts[1] : '';
    if (!domComp) {
      for (const sel of [
        '.job-details-jobs-unified-top-card__company-name',
        '.jobs-unified-top-card__company-name',
        '.topcard__org-name-link',
        'a[href*="/company/"]',
        'a[href*="/school/"]',
      ]) {
        for (const el of queryAllDeepLocal(sel, scope)) {
          if (isInsideLeftSearchListLocal(el)) continue;
          if (el.getAttribute('href')?.includes('/life')) continue;
          const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
          if (
            t &&
            t.length >= 2 &&
            t.length <= 80 &&
            !/^(follow|view page|learn more|company logo|see more|show more|\.{2,3}\s*more)$/i.test(t)
          ) {
            domComp = t;
            break;
          }
        }
        if (domComp) break;
      }
    }

    const isInsideAboutCompanyLocal = (el) => {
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
      return /^about the company$/i.test((h?.textContent || '').replace(/\s+/g, ' ').trim());
    };

    const containsCompanyOrUpsellLocal = (node) => {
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
    };

    let aboutJobBox = null;
    for (const h of queryAllDeepLocal('h2, h3, h4, span, div', scope)) {
      if (isInsideLeftSearchListLocal(h)) continue;
      if (h.children && h.children.length > 2) continue;
      const ht = (h.textContent || '').replace(/\s+/g, ' ').trim();
      if (/^about the job$/i.test(ht)) {
        let cur = h.parentElement;
        let best = null;
        for (let depth = 0; depth < 3 && cur && cur !== document.body; depth++) {
          if (containsCompanyOrUpsellLocal(cur)) break;
          best = cur;
          if (
            cur.matches?.('section, article, .jobs-description, .jobs-description__container') ||
            cur.querySelector?.(
              '#job-details, [data-testid="expandable-text-box"], [data-testid="expandable-text-button"], button.jobs-description__footer-button',
            )
          ) {
            break;
          }
          if (cur === scope) break;
          cur = cur.parentElement;
        }
        aboutJobBox = best;
        break;
      }
    }
    if (!aboutJobBox) {
      aboutJobBox =
        queryAllDeepLocal(
          '.jobs-description__container, .jobs-description, [data-testid="expandable-text-box"], #job-details',
          scope,
        ).find(
          (el) =>
            !isInsideLeftSearchListLocal(el) &&
            !isInsideAboutCompanyLocal(el) &&
            !containsCompanyOrUpsellLocal(el),
        ) || null;
    }

    let domDesc = '';
    const descScope = aboutJobBox || scope;
    for (const sel of [
      '#job-details',
      '.jobs-description__content',
      '.jobs-description-content__text',
      '.jobs-box__html-content',
      '.description__text',
      '[data-testid="expandable-text-box"]',
    ]) {
      for (const el of queryAllDeepLocal(sel, descScope)) {
        if (isInsideLeftSearchListLocal(el) || isInsideAboutCompanyLocal(el)) continue;
        const t = (el.innerText || el.textContent || '').trim();
        if (t.length > domDesc.length) domDesc = t;
      }
      if (domDesc.length >= 120) break;
    }

    if (domDesc.length < 100 && aboutJobBox) {
      const t = (aboutJobBox.innerText || aboutJobBox.textContent || '').replace(/^about the job\s*/i, '').trim();
      if (t.length > domDesc.length) {
        domDesc = t;
      }
    }

    domDesc = domDesc
      .replace(/(?:\s*(?:\.{2,3}|…)\s*(?:more|less)|\s*\b(?:show|see)\s+(?:more|less))$/i, '')
      .trim();

    const cacheMatchesId =
      scrapedJobCache && (!jobId || !scrapedJobCache.job_id || scrapedJobCache.job_id === jobId);

    let jobTitle =
      roleTitleOverride.trim() ||
      domTitle ||
      (cacheMatchesId && scrapedJobCache?.job_title && !isInvalidScrapedJobTitle(scrapedJobCache.job_title)
        ? scrapedJobCache.job_title
        : '') ||
      (!hasLeftRail ? docParts[0] : '') ||
      'LinkedIn Role';

    let companyName =
      companyNameOverride.trim() ||
      modalCompany ||
      domComp ||
      (cacheMatchesId && scrapedJobCache?.company_name && scrapedJobCache.company_name !== 'Hiring Company'
        ? scrapedJobCache.company_name
        : '') ||
      (!hasLeftRail ? docParts[1] : '') ||
      'Hiring Company';

    const jobDescription =
      (domDesc.length >= (cacheMatchesId ? (scrapedJobCache?.job_description || '').length : 0)
        ? domDesc
        : scrapedJobCache?.job_description || '') || `${jobTitle} at ${companyName}`;

    // Natural-language fallback from JD prose if LinkedIn SDUI omitted header class names
    if (isInvalidScrapedJobTitle(jobTitle) && jobDescription.length > 40) {
      const m = jobDescription.match(
        /\b(?:looking|searching|hiring|recruiting)\s+for\s+(?:an?|our\s+next)\s+([A-Z][A-Za-z0-9/&,\- ]{2,52}?)(?=\s+to\s+(?:join|lead|drive|manage|own|build|look|grow|support)|\s+who\b|\s+at\s+|[.,!])/i,
      );
      if (m && m[1] && !isInvalidScrapedJobTitle(m[1])) jobTitle = m[1].trim();
    }
    if (companyName === 'Hiring Company' && jobDescription.length > 40) {
      const cm =
        jobDescription.match(/(?:^|\n)\s*([A-Z][A-Za-z0-9&.'-]{1,30})\s+Values\s*:/m) ||
        jobDescription.match(/\bportfolio\s+of\s+([A-Z][A-Za-z0-9&.'-]{1,28})\s+customers\b/);
      if (cm && cm[1]) companyName = cm[1].trim();
    }

    return {
      job_id: jobId,
      job_title: jobTitle,
      company_name: companyName,
      location: '',
      job_url: jobId ? `https://www.linkedin.com/jobs/view/${jobId}` : window.location.href.split('?')[0],
      job_description: jobDescription,
    };
  }

  function hasRealEasyApplyButtonLocal() {
    if (scrapedJobCache?.has_easy_apply_button) return true;
    const detailRoots = queryAllDeepLocal(
      '.jobs-search__job-details--wrapper, .jobs-search__job-details, .scaffold-layout__detail, .jobs-details__main-content, .job-view-layout, .jobs-unified-top-card',
      document,
    );
    const scope = detailRoots[0] || document;
    const btns = queryAllDeepLocal(
      'button.jobs-apply-button, .jobs-apply-button--top-card button, [data-live-test-job-apply-button], button[aria-label*="Easy Apply" i], button, [role="button"]:not(a)',
      scope,
    );
    return btns.some((btn) => {
      if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') return false;
      if (btn.tagName === 'A' || btn.hasAttribute('href') || (btn.closest && btn.closest('a, [href]'))) return false;
      const r = btn.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return false;
      if (isInsideLeftSearchListLocal(btn)) return false;
      if (btn.closest && btn.closest('#search-reusables__filters-bar, .search-reusables__filter-pill-button')) {
        return false;
      }
      const txt = ((btn.textContent || '') + ' ' + (btn.getAttribute('aria-label') || ''))
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
      return /\beasy\s+apply\b/.test(txt) && !/\bfilter\b/.test(txt);
    });
  }

  function selectNextEasyApplyJobInList() {
    const cards = queryAllDeepLocal(
      '.scaffold-layout__list [data-job-id], .jobs-search-results-list [data-job-id], .scaffold-layout__list li.jobs-search-results__list-item, .job-card-container',
      document,
    );
    if (cards.length === 0) return false;
    const currentId = extractJobIdFromHref(window.location.href);
    let currentIdx = cards.findIndex((c) => {
      const cid = c.getAttribute('data-job-id') || extractJobIdFromHref(c.querySelector('a')?.href || '');
      return (
        (currentId && cid === currentId) ||
        c.classList.contains('jobs-search-results-list__list-item--active') ||
        c.getAttribute('aria-current') === 'page'
      );
    });
    for (let offset = 1; offset <= cards.length; offset++) {
      const idx = (currentIdx + offset) % cards.length;
      const card = cards[idx];
      const txt = (card.textContent || '').replace(/\s+/g, ' ').toLowerCase();
      if (/\bapplied\b/.test(txt)) continue;
      if (txt.includes('easy apply') || offset === cards.length) {
        const nextId =
          card.getAttribute('data-job-id') || extractJobIdFromHref(card.querySelector('a')?.href || '');
        if (nextId) {
          autoTriggeredJobKeys.delete(`id:${nextId}`);
        }
        try {
          card.scrollIntoView({ block: 'center', behavior: 'smooth' });
        } catch {
          // Ignore
        }
        const clickable = card.querySelector('a[href*="/jobs/view/"], a') || card;
        clickable.click();
        return true;
      }
    }
    return false;
  }

  function syncActiveJobState() {
    const rawId = extractJobIdFromHref(window.location.href);
    if (rawId && activeJobKey && activeJobKey.startsWith('id:') && activeJobKey !== `id:${rawId}`) {
      roleTitleOverride = '';
      companyNameOverride = '';
      showRoleEditor = false;
    }
    const job = scrapeActiveJobLocal();
    const nextKey = computeJobKey(job);
    if (nextKey && activeJobKey && nextKey !== activeJobKey) {
      // User switched to a DIFFERENT job on LinkedIn -> immediately drop old job's CV & overrides!
      roleTitleOverride = '';
      companyNameOverride = '';
      showRoleEditor = false;
      cachedPackage = null;
      pdfAttachedSignature = '';
      applicationSubmittedSignature = '';
      autoOpenArmed = false;
      autoOpenAttempts = 0;
      autoAdvanceAttempts = 0;
      postResumeAdvanceAttempts = 0;
      activeJobSwitchedAt = Date.now();
      statusTone = 'ok';
      statusText = handsFreeEnabled
        ? `Auto-Pilot reading "${job.job_title}" JD — Easy Apply → Next → Upload CV${autoSubmitEnabled ? ' → Submit application' : ''}…`
        : `✓ Read JD for ${job.job_title} at ${job.company_name} — click below to Easy Apply & upload your CV.`;
    }
    if (nextKey && !activeJobKey) {
      activeJobSwitchedAt = Date.now();
    }
    if (nextKey) {
      activeJobKey = nextKey;
    }
    return job;
  }

  async function refreshMainWorldJobScrape(ensureExpanded = false) {
    if (!window.location.pathname.startsWith('/jobs')) {
      return syncActiveJobState();
    }
    try {
      const resp = await chrome.runtime.sendMessage({
        action: 'ROLECRAFT_SCRAPE_JOB_MAIN_WORLD',
        ensureExpanded: Boolean(ensureExpanded),
      });
      if (resp?.ok && resp.job) {
        scrapedJobCache = resp.job;
      }
    } catch {
      // Fallback handled locally
    }
    return syncActiveJobState();
  }

  function base64ToUint8Array(b64) {
    const bin = window.atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }

  function uint8ArrayToBase64(bytes) {
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return window.btoa(binary);
  }

  const EXT_DATE_RANGE_RE =
    /\b((?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(?:19|20)\d{2}|(?:19|20)\d{2})\s*(?:[-–—]|\bto\b)\s*((?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(?:19|20)\d{2}|(?:19|20)\d{2}|Present|Current|To\s+date|Now)\b/i;

  const EXT_DANGLING_RE =
    /\b(with|and|or|to|for|in|of|on|by|from|into|across|through|during|between|within|under|over|as|at|a|an|the|inform|fielding|handling|ensuring|driving|managing|building|supporting|leading|delivering|improving|reducing|growing|maintaining|working|including|that|which|who)\s*[,;.]*$/i;

  const EXT_DOMAIN_SKILLS = [
    ['Key Account Management', ['key account', 'key accounts', 'account manager', 'account management', 'high-value accounts', 'existing accounts']],
    ['B2B Sales & Business Development', ['b2b sales', 'new business', 'business development', 'sales team', 'hitting targets']],
    ['Territory & Portfolio Growth', ['territory', 'growing accounts', 'grow accounts', 'growing relationships', 'portfolio of']],
    ['Client Relationship Management', ['customer relationships', 'client relationships', 'trusted contact', 'primary point of contact', 'client status meetings', 'site visits']],
    ['Multi-Level Stakeholder Engagement', ['relationships at every level', 'site managers to directors', 'stakeholder management', 'leadership decisions', 'executive stakeholders']],
    ['Commercial Negotiation & Acumen', ['negotiation', 'commercial skills', 'commercial acumen', 'persuasive', 'pricing']],
    ['Contract Renewals, Upsell & Expansion', ['renewal', 'renewals', 'upsell', 'cross-sell', 'account expansion', 'net retention']],
    ['Proactive Issue Resolution & Retention', ['resolving issues', 'issue resolution', 'fielding and resolving', 'turning challenges into stronger relationships', 'retention']],
    ['Cross-Functional Operations Coordination', ['internal transport', 'workshop', 'customer support', 'end-to-end', 'timeliness', 'what we promise is what we deliver', 'cross-functional']],
    ['CRM, Pipeline & Activity Reporting', ['pipeline', 'account activity', 'accurate records', 'performance-tracking', 'identify trends', 'crm', 'salesforce', 'hubspot']],
    ['Commercial & Billing Operations', ['billing operations', 'financial process', 'invoicing', 'revenue']],
    ['SLA & Service Governance', ['sla', 'service delivery', 'service level', 'qbr', 'quarterly business review', 'governance']],
    ['ServiceNow & ITSM Platforms', ['servicenow', 'itsm', 'itil', 'itom', 'cmdb']],
    ['SaaS & Enterprise Software', ['saas', 'enterprise software', 'software solutions', 'digital transformation', 'cloud platform']],
    ['Multi-Account Organisation', ['juggle several accounts', 'high daily volume', 'attention to detail', 'good organisation']],
    ['Project & Programme Management', ['project management', 'programme management', 'prince2', 'pmp', 'pmo', 'delivery manager']],
    ['Operations & Supply Chain', ['operations manager', 'supply chain', 'procurement', 'logistics', 'lean', 'operational efficiency']],
    ['Business Analysis & Process Improvement', ['business analysis', 'requirements gathering', 'process improvement', 'business productivity', 'reduced errors']],
    ['Financial Analysis & FP&A', ['financial modelling', 'fp&a', 'forecasting', 'budgeting', 'p&l']],
    ['Data Analytics & BI Reporting', ['power bi', 'tableau', 'looker', 'business intelligence', 'kpi']],
    ['Product Management', ['product management', 'product roadmap', 'product owner', 'product strategy']],
    ['Agile / Scrum', ['agile', 'scrum', 'kanban', 'jira']],
    ['Python', ['python', 'fastapi', 'django']],
    ['TypeScript', ['typescript']],
    ['JavaScript', ['javascript']],
    ['React', ['react', 'next.js']],
    ['Rust', ['rust', 'tokio', 'axum']],
    ['SQL & Databases', ['sql', 'postgresql', 'postgres', 'sqlite', 'mysql']],
    ['Cloud & DevOps (AWS / Azure / GCP)', ['aws', 'azure', 'gcp', 'docker', 'kubernetes', 'terraform', 'ci/cd']],
  ];

  function healCvMarkdownForLinkedIn(rawInput) {
    if (!rawInput || !String(rawInput).trim()) return '';
    const pre = String(rawInput)
      .replace(/\0/g, '')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .replace(/,?\s*(?:achieving|delivering|resulting\s+in)?\s*\[ADD\s+METRIC:[\s\S]*?\]\.?/gi, '')
      .replace(/\[(?:ADD\s+METRIC|INSERT\s+METRIC|TODO|PLACEHOLDER)[^\]]*\]\.?/gi, '')
      .replace(/\s*Grounded strictly in canonical Master CV achievements\.?/gi, '')
      .replace(/\bGBP\s+(\d[\d,.]*(?:\s*(?:k|m|bn|million|billion))?)\b/gi, '£$1');

    const normalizeSec = (ln) => {
      const c = ln.replace(/^\*\*|\*\*$/g, '').replace(/^#{1,3}\s*/, '').replace(/:$/, '').trim();
      if (!c || c.length > 52) return null;
      if (/^(?:employment\s+experience|professional\s+experience|work\s+experience|employment\s+history|work\s+history|experience)$/i.test(c))
        return '## Professional Experience';
      if (/^(?:executive\s+summary|professional\s+summary|personal\s+statement|profile|summary)$/i.test(c))
        return '## Executive Summary';
      if (/^(?:core\s+competencies|core\s+skills|key\s+skills|technical\s+skills|skills)$/i.test(c))
        return '## Core Competencies';
      if (/^(?:education|qualifications|academic\s+background)$/i.test(c))
        return '## Education';
      return null;
    };

    const isCompanyLine = (ln) => {
      const t = (ln || '').trim();
      if (!t || t.length > 52 || /^[-*•▪◦#]/.test(t) || EXT_DATE_RANGE_RE.test(t) || /[.!?;]$/.test(t) || /@|https?:\/\//i.test(t) || normalizeSec(t))
        return false;
      const w = t.split(/\s+/);
      return w.length >= 1 && w.length <= 6 && /^[A-Z0-9]/.test(t);
    };

    const norm = pre.split('\n').map((raw) => {
      const l = raw.replace(/\s+/g, ' ').trim();
      if (!l) return '';
      if (!l.startsWith('# ') && !l.startsWith('### ')) {
        const sh = normalizeSec(l);
        if (sh) return sh;
      }
      if (/^[-*•▪◦]\s+/.test(l)) return `- ${l.replace(/^[-*•▪◦]\s+/, '').trim()}`;
      return l;
    });

    const joined = [];
    for (let i = 0; i < norm.length; i++) {
      let curr = norm[i];
      if (!curr) {
        if (joined.length > 0 && joined[joined.length - 1] !== '') joined.push('');
        continue;
      }
      if (curr.startsWith('- ')) {
        while (i + 1 < norm.length) {
          const next = norm[i + 1];
          if (!next || next.startsWith('- ') || next.startsWith('#') || normalizeSec(next) || EXT_DATE_RANGE_RE.test(next))
            break;
          const body = curr.slice(2).trim();
          const startsLower = /^[a-z]/.test(next);
          const endsDangling = EXT_DANGLING_RE.test(body);
          const lacksPunct = !/[.!?]$/.test(body) && !isCompanyLine(next);
          if (startsLower || endsDangling || lacksPunct) {
            const left = endsDangling ? curr.replace(/[,;.]+\s*$/, '').trimEnd() : curr.trimEnd();
            curr = `${left} ${next}`;
            i++;
          } else {
            break;
          }
        }
        let cleanBody = curr
          .slice(2)
          .replace(/\s*[-–—]\s*(?:directly\s+)?comparable\s+to\b.*$/i, '')
          .replace(/[,;:]+$/, '')
          .trim();
        if (cleanBody) {
          if (!/[.!?]$/.test(cleanBody)) cleanBody += '.';
          cleanBody = cleanBody.charAt(0).toUpperCase() + cleanBody.slice(1);
          joined.push(`- ${cleanBody}`);
        }
        continue;
      }
      if (!curr.startsWith('#')) {
        curr = curr.replace(/\s*[-–—]\s*(?:directly\s+)?comparable\s+to\b.*$/i, '').trim();
      }
      if (curr) joined.push(curr);
    }

    const structured = [];
    let inExp = false;
    for (let i = 0; i < joined.length; i++) {
      const line = joined[i];
      if (!line) {
        structured.push('');
        continue;
      }
      if (line.startsWith('## ')) {
        inExp = /experience|employment|history/i.test(line);
        structured.push(line);
        continue;
      }
      if (inExp && !line.startsWith('- ') && !line.startsWith('# ')) {
        const stripped = line.replace(/^#{3,4}\s*/, '').replace(/^\*\*|\*\*$/g, '').trim();
        const dm = stripped.match(EXT_DATE_RANGE_RE);
        if (dm && stripped.length <= 115) {
          const dateStr = dm[0].trim();
          const before = stripped.slice(0, dm.index || 0).replace(/[|—–,-]+\s*$/, '').trim();
          const after = stripped
            .slice((dm.index || 0) + dm[0].length)
            .replace(/^[|—–,-]+\s*/, '')
            .trim();
          const titleOnLine = before || after;
          const nextL = (joined[i + 1] || '').trim();
          const afterNext = joined[i + 2] || '';
          if (!titleOnLine && nextL && !nextL.startsWith('- ') && !nextL.startsWith('#')) {
            structured.push(`### ${nextL} (${dateStr})`);
            i++;
            continue;
          }
          if (titleOnLine && isCompanyLine(nextL) && (afterNext.startsWith('- ') || afterNext === '')) {
            structured.push(`### ${titleOnLine} — ${nextL} (${dateStr})`);
            i++;
            continue;
          }
          structured.push(`### ${titleOnLine && !/[—–|()]/.test(stripped) ? `${titleOnLine} (${dateStr})` : stripped}`);
          continue;
        }
      }
      structured.push(line);
    }
    return structured.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  function compileSimplePdfBase64(markdown) {
    const healed = healCvMarkdownForLinkedIn(markdown);
    const esc = (s) => {
      let out = '';
      for (const ch of String(s || '')) {
        if (ch === '\\' || ch === '(' || ch === ')') out += '\\' + ch;
        else if (ch === '£') out += '\\243';
        else if (ch === '•' || ch === '·') out += '\\225';
        else if (ch === '–') out += '\\226';
        else if (ch === '—') out += '\\227';
        else if (ch === '‘' || ch === '’') out += "'";
        else if (ch === '“' || ch === '”') out += '"';
        else if (ch === '€') out += '\\200';
        else {
          const code = ch.charCodeAt(0);
          if (code >= 0x20 && code <= 0x7e) out += ch;
          else if (code >= 0xa0 && code <= 0xff) out += '\\' + code.toString(8).padStart(3, '0');
          else out += ' ';
        }
      }
      return out;
    };

    const pages = [['0.11 0.15 0.22 rg', '0.80 0.84 0.90 RG', '0.65 w']];
    let y = 752;
    for (const raw of healed.split(/\r?\n/)) {
      const rawTrim = raw.trim();
      const t = rawTrim.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*]+)\*/g, '$1');
      if (!t) {
        y -= 6;
        continue;
      }
      const isH1 = rawTrim.startsWith('# ');
      const isH2 = rawTrim.startsWith('## ');
      const isH3 = rawTrim.startsWith('### ');
      const isBold = rawTrim.startsWith('**') && rawTrim.endsWith('**');
      const isBullet = /^[-*•]\s+/.test(rawTrim);
      const size = isH1 ? 16.5 : isH2 ? 10.5 : isH3 ? 10.3 : 9.8;
      const font = isH1 || isH2 || isH3 || isBold ? '/F2' : '/F1';
      const cleanLine = isH1
        ? t.slice(2)
        : isH2
          ? t.slice(3).toUpperCase()
          : isH3
            ? t.slice(4)
            : isBullet
              ? t.replace(/^[-*•]\s+/, '')
              : t;
      if (isH2 || isH3) y -= isH2 ? 6 : 3;
      const words = cleanLine.split(/\s+/);
      let line = '';
      const wrapped = [];
      const maxLen = isBullet ? 84 : 88;
      for (const w of words) {
        if ((line + ' ' + w).trim().length <= maxLen) line = (line + ' ' + w).trim();
        else {
          if (line) wrapped.push(line);
          line = w;
        }
      }
      if (line) wrapped.push(line);
      wrapped.forEach((wl, idx) => {
        y -= size + (idx === 0 ? 4 : 2.5);
        if (y < 52) {
          pages.push(['0.11 0.15 0.22 rg', '0.80 0.84 0.90 RG', '0.65 w']);
          y = 748;
        }
        const x = isBullet ? (idx === 0 ? 50 : 61) : 48;
        const txt = isBullet && idx === 0 ? `•  ${wl}` : wl;
        pages[pages.length - 1].push(`BT ${font} ${size} Tf ${x} ${y.toFixed(1)} Td (${esc(txt)}) Tj ET`);
        if (isH2 && idx === wrapped.length - 1) {
          const ry = y - 3.5;
          pages[pages.length - 1].push(`48 ${ry.toFixed(1)} m 564 ${ry.toFixed(1)} l S`);
          y -= 4;
        }
      });
    }

    const objs = [];
    const add = (b) => {
      objs.push(b);
      return objs.length;
    };
    const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const pagesId = add('');
    const pids = [];
    for (const ops of pages) {
      const stream = ops.join('\n');
      const cid = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
      pids.push(
        add(
          `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${cid} 0 R >>`,
        ),
      );
    }
    objs[pagesId - 1] = `<< /Type /Pages /Kids [${pids.map((i) => `${i} 0 R`).join(' ')}] /Count ${pids.length} >>`;
    const cat = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
    let pdf = '%PDF-1.4\n';
    const offs = [0];
    objs.forEach((b, idx) => {
      offs.push(pdf.length);
      pdf += `${idx + 1} 0 obj\n${b}\nendobj\n`;
    });
    const xref = pdf.length;
    pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i < offs.length; i++) pdf += `${String(offs[i]).padStart(10, '0')} 00000 n \n`;
    pdf += `trailer\n<< /Size ${objs.length + 1} /Root ${cat} 0 R >>\nstartxref\n${xref}\n%%EOF`;
    return uint8ArrayToBase64(new TextEncoder().encode(pdf));
  }

  function buildJobSpecificPdfFilename(fullName, jobTitle, companyName) {
    const cleanCompany = (s, maxLen) =>
      String(s || '')
        .replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .replace(/^[.\s_]+|[.\s_]+$/g, '')
        .slice(0, maxLen)
        .trim();

    const compactUserName =
      String(fullName || syncedCandidateName || 'Candidate')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((part) => part.replace(/[^a-zA-Z0-9]/g, ''))
        .filter(Boolean)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join('') || 'Candidate';

    const validComp =
      companyName &&
      !/^(hiring company|hiring organization|target company|linkedin|rolecraft|ai)$/i.test(
        String(companyName).trim(),
      )
        ? cleanCompany(companyName, 36)
        : '';

    const validRole =
      jobTitle && !isInvalidScrapedJobTitle(jobTitle) ? cleanCompany(jobTitle, 36) : '';

    // Format strictly as "<Company Name>_<UserName>_CV.pdf" (e.g. "Stonor search_AlexanderVartsos_CV.pdf")
    if (validComp) {
      return `${validComp}_${compactUserName}_CV.pdf`;
    }
    if (validRole) {
      return `${validRole}_${compactUserName}_CV.pdf`;
    }
    return `${compactUserName}_CV.pdf`;
  }

  /**
   * Reads the scraped LinkedIn Job Description and builds a custom ATS-optimised CV PDF
   * specifically tailored to THIS Job Title, Company, and Job Description (100% truthful).
   */
  function tailorMasterCvToJobDescription(profile, job) {
    const fullName = (profile.full_name || 'Candidate').trim();
    const nameParts = fullName.split(/\s+/);
    const firstName = nameParts[0] || '';
    const lastName = nameParts.slice(1).join(' ') || '';

    const healedMaster = healCvMarkdownForLinkedIn(profile.master_cv_text || '');
    const healedSummary = healCvMarkdownForLinkedIn(profile.summary || '').replace(/\n+/g, ' ').trim();

    const roleTitle = (
      job.job_title && !isInvalidScrapedJobTitle(job.job_title)
        ? job.job_title
        : profile.headline && !isInvalidScrapedJobTitle(profile.headline)
          ? profile.headline
          : 'Account & Operations Specialist'
    ).trim();
    const companyClean =
      job.company_name &&
      !/^(hiring company|hiring organization|target company|linkedin|rolecraft|ai)$/i.test(
        String(job.company_name).trim(),
      )
        ? job.company_name.trim()
        : '';

    const jdText = `${roleTitle}\n${job.job_description || ''}`;
    const jdLower = jdText.toLowerCase();
    const isCommercial =
      /\b(account manager|key account|sales|business development|territory|customer relationships|commercial|pipeline|site visits|negotiation)\b/.test(
        jdLower,
      );
    const isHealthcareTarget = /\b(nhs|clinical|hospital|patient|medical|healthcare)\b/.test(jdLower);

    const jdTokens = new Set(
      jdLower
        .split(/[^a-z0-9+#.-]+/)
        .filter((t) => t.length >= 4 && !STOP_WORDS.has(t)),
    );

    const profileCorpusLower = `${profile.headline || ''}\n${healedSummary}\n${(profile.core_skills || []).join(', ')}\n${healedMaster}`.toLowerCase();
    const evidencedDomainSkills = [];
    const jdRequiredSkills = [];
    const jdMatchedDomainSkills = [];

    for (const [label, aliases] of EXT_DOMAIN_SKILLS) {
      const inProfile = aliases.some((a) => profileCorpusLower.includes(a));
      const inJd = aliases.some((a) => jdLower.includes(a));
      if (inJd) {
        jdRequiredSkills.push(label);
      }
      if (inProfile) {
        evidencedDomainSkills.push(label);
        if (inJd) {
          jdMatchedDomainSkills.push(label);
        }
      }
    }

    const prioritizedSkills = [];
    const pushSkill = (sk) => {
      const clean = String(sk || '').trim();
      if (!clean) return;
      const cl = clean.toLowerCase();
      if (
        isCommercial &&
        /\b(rust|tokio|axum|docker|kubernetes|terraform|ci\/cd|graphql)\b/i.test(clean) &&
        !jdLower.includes(cl)
      ) {
        return;
      }
      if (
        prioritizedSkills.some((x) => {
          const xl = x.toLowerCase();
          return xl === cl || (cl.length >= 10 && xl.includes(cl));
        })
      ) {
        return;
      }
      prioritizedSkills.push(clean);
    };

    for (const sk of jdMatchedDomainSkills) pushSkill(sk);
    for (const sk of Array.isArray(profile.core_skills) ? profile.core_skills : []) {
      const sl = String(sk).toLowerCase();
      if (jdLower.includes(sl) || sl.split(/\W+/).some((w) => w.length >= 4 && jdTokens.has(w))) {
        pushSkill(sk);
      }
    }
    for (const sk of evidencedDomainSkills) pushSkill(sk);
    for (const sk of Array.isArray(profile.core_skills) ? profile.core_skills : []) pushSkill(sk);

    const orderedSkills = prioritizedSkills.slice(0, 12);

    // Parse & deduplicate metrics by numeric value (so "£8m" and "£8,000,000" NEVER appear twice, and currency is never mislabelled as "quality/efficiency gains"!)
    const parseCurrencyValue = (m) => {
      const numPart = parseFloat(m.replace(/[£$€,\s]/g, ''));
      if (!Number.isFinite(numPart)) return NaN;
      if (/\b(?:bn|billion)\b/i.test(m) || /bn$/i.test(m)) return numPart * 1e9;
      if (/\b(?:m|million)\b/i.test(m) || /m$/i.test(m)) return numPart * 1e6;
      if (/\bk\b/i.test(m) || /k$/i.test(m)) return numPart * 1e3;
      return numPart;
    };

    const rawMetrics =
      healedMaster.match(/(?:£|\$|€)\s*\d[\d,.]*(?:\s*(?:k|m|bn|million|billion))?|\b\d+(?:\.\d+)?%(?=\s|[.,;:)]|$)/gi) || [];
    const currencyMetrics = [];
    const percentMetrics = [];

    for (const m of rawMetrics) {
      const n = m.replace(/\s+/g, ' ').trim();
      if (/^[£$€]/.test(n)) {
        const val = parseCurrencyValue(n);
        const dupIdx = currencyMetrics.findIndex((x) => {
          const xv = parseCurrencyValue(x);
          return (
            x.toLowerCase() === n.toLowerCase() ||
            (Number.isFinite(val) && Number.isFinite(xv) && Math.abs(val - xv) <= Math.max(1, val * 0.01))
          );
        });
        if (dupIdx === -1) {
          currencyMetrics.push(n);
        } else if (n.length < currencyMetrics[dupIdx].length) {
          // Prefer compact human-readable form like "£8m" over "£8,000,000"
          currencyMetrics[dupIdx] = n;
        }
      } else if (/%$/.test(n)) {
        if (!percentMetrics.some((x) => x.toLowerCase() === n.toLowerCase())) {
          percentMetrics.push(n);
        }
      }
    }

    const verifiedMetrics = [...currencyMetrics, ...percentMetrics];

    // Extract most recent role title from Master CV while stripping dates/employers and rejecting pure date headings ("### May 2024 - To date")!
    const sanitizeExtractedRoleTitle = (raw) => {
      const cleaned = String(raw || '')
        .replace(EXT_DATE_RANGE_RE, '')
        .replace(
          /\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(?:19|20)\d{2}\b/gi,
          '',
        )
        .replace(/\b(?:19|20)\d{2}\b/g, '')
        .replace(/\b(?:to\s+date|present|current)\b/gi, '')
        .split(/\s+[—–|-]\s+|\s*\(/)[0]
        .replace(/[|—–,()-]+\s*$/, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (
        !cleaned ||
        cleaned.length < 3 ||
        cleaned.length > 60 ||
        /^(?:role|position|title|job|candidate)$/i.test(cleaned) ||
        isInvalidScrapedJobTitle(cleaned) ||
        !/[A-Za-z]{3,}/.test(cleaned)
      ) {
        return '';
      }
      return cleaned;
    };

    let recentRoleTitle = '';
    for (const ln of healedMaster.split('\n')) {
      if (ln.startsWith('### ')) {
        const candidate = sanitizeExtractedRoleTitle(ln.slice(4));
        if (candidate) {
          recentRoleTitle = candidate;
          break;
        }
      }
    }
    if (!recentRoleTitle) {
      recentRoleTitle =
        sanitizeExtractedRoleTitle((profile.headline || '').split('|')[0]) ||
        (roleTitle && !isInvalidScrapedJobTitle(roleTitle) ? roleTitle : 'Account Manager');
    }

    // Strip duplicate top H1/headline/summary/skills blocks from healedMaster
    const rawCvLines = healedMaster.split('\n');
    const bodyInputLines = [];
    let skipSec = false;
    for (let idx = 0; idx < rawCvLines.length; idx++) {
      const ln = rawCvLines[idx];
      if (idx < 4 && (ln.startsWith('# ') || (ln.startsWith('**') && ln.endsWith('**')))) continue;
      if (idx < 5 && !ln.startsWith('#') && !ln.startsWith('- ') && (/@/.test(ln) || /•/.test(ln))) continue;
      if (ln.startsWith('## ')) {
        skipSec = /^##\s+(?:Executive\s+Summary|Professional\s+Summary|Summary|Core\s+Competencies|Core\s+Skills|Skills)\b/i.test(ln);
        if (!skipSec) bodyInputLines.push(ln);
        continue;
      }
      if (!skipSec) bodyInputLines.push(ln);
    }

    const reorderedLines = [];
    let bulletGroup = [];

    function flushBullets() {
      if (bulletGroup.length === 0) return;
      bulletGroup
        .map((origLine, origIdx) => {
          const lower = origLine.toLowerCase();
          let score = 0;
          for (const tk of jdTokens) {
            if (lower.includes(tk)) score += 3;
          }
          if (/[£$€]\s*\d/.test(origLine)) score += 24;
          if (/\b\d+(?:\.\d+)?%/.test(origLine)) score += 18;
          if (isCommercial && /\b(client|customer|account performance|resolving issues|status meetings|satisfaction)\b/.test(lower)) {
            score += 16;
          }
          let polished = origLine;
          if (isCommercial && /^-\s+Served as primary point of contact\b/i.test(polished)) {
            polished = polished.replace(/^-\s+Served as primary point of contact\b/i, '- Acted as trusted primary account contact');
          } else if (/^-\s+Responsible for\b/i.test(polished)) {
            polished = polished.replace(/^-\s+Responsible for\b/i, '- Owned and delivered');
          }
          if (!isHealthcareTarget && /\bfor both patients and doctors\b/i.test(polished)) {
            polished = polished.replace(
              /\bfor both patients and doctors\b/i,
              'across senior decision-makers and frontline stakeholders (doctors and patients)',
            );
          }
          return { line: polished, score, origIdx };
        })
        .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.origIdx - b.origIdx))
        .forEach((item) => reorderedLines.push(item.line));
      bulletGroup = [];
    }

    for (const line of bodyInputLines) {
      if (line.startsWith('- ')) {
        bulletGroup.push(line);
      } else {
        flushBullets();
        reorderedLines.push(line);
      }
    }
    flushBullets();

    const highlightSkills = orderedSkills.slice(0, 3).join(', ');
    const topCurrency = currencyMetrics[0] || '';
    const topPercent = percentMetrics[0] || '';
    const metricClause =
      topCurrency && topPercent
        ? `, including ${topCurrency} in annual account operations and ${topPercent} process improvements`
        : topCurrency
          ? `, including ${topCurrency} in annual commercial and account operations`
          : topPercent
            ? `, delivering ${topPercent} measured process and quality improvements`
            : '';

    const execSummary = isCommercial
      ? `Experienced ${recentRoleTitle} with a proven track record managing high-value client relationships and end-to-end commercial operations${metricClause}. Trusted primary point of contact skilled in leading regular account reviews, engaging stakeholders from frontline teams to senior decision-makers, resolving issues swiftly to protect retention, and coordinating internal delivery teams so every client commitment is met on time. Brings structured CRM and pipeline discipline alongside proactive commercial drive to grow ${companyClean ? `${companyClean}'s` : 'key'} client accounts in the ${roleTitle} role.`
      : `Experienced ${recentRoleTitle} aligned to the ${roleTitle} role${companyClean ? ` at ${companyClean}` : ''}, bringing proven ownership across ${highlightSkills || 'end-to-end delivery and stakeholder management'}${metricClause}. Skilled in driving cross-functional accountability, resolving operational challenges proactively, and maintaining clear performance reporting.`;

    const contacts = [
      profile.location,
      profile.email,
      profile.phone,
      profile.links?.linkedin,
      profile.links?.github,
      profile.links?.portfolio,
    ]
      .filter(Boolean)
      .join(' • ');

    // Clean, executive top subtitle (ONLY the target role title — no pipe-stuffed keyword bar at the very top!)
    const bannerHeadline = roleTitle;

    const skillsBlock =
      orderedSkills.length > 0 ? `\n## Core Competencies\n${orderedSkills.join(' • ')}\n` : '';
    const bodyJoined = reorderedLines.join('\n').trim();
    const bodyCleaned = /^##\s+/m.test(bodyJoined)
      ? bodyJoined
      : `## Professional Experience\n${bodyJoined}`;

    const md = `# ${fullName}\n**${bannerHeadline}**\n${contacts}\n\n## Professional Summary\n${execSummary}\n${skillsBlock}\n${bodyCleaned}`;
    const safeFile = buildJobSpecificPdfFilename(fullName, roleTitle, companyClean);

    // Compute accurate multi-factor ATS Match Score across 100% of the expanded Job Description
    const tailoredLower = md.toLowerCase();
    const significantJdTokens = Array.from(jdTokens).filter((t) => t.length >= 5);
    const matchedTokenCount = significantJdTokens.filter((t) => tailoredLower.includes(t)).length;
    const tokenRatio =
      significantJdTokens.length > 0
        ? Math.min(1, matchedTokenCount / Math.max(8, Math.min(30, significantJdTokens.length)))
        : 0.65;
    const domainRatio =
      jdRequiredSkills.length > 0
        ? jdMatchedDomainSkills.length / jdRequiredSkills.length
        : orderedSkills.length > 0
          ? 0.72
          : 0.55;
    const metricBonus = verifiedMetrics.length >= 2 ? 9 : verifiedMetrics.length === 1 ? 6 : 0;
    const matchScore = Math.min(
      96,
      Math.max(46, Math.round(38 + domainRatio * 34 + tokenRatio * 18 + metricBonus)),
    );

    return {
      application_id: '',
      job_id: job.job_id || '',
      job_key: computeJobKey(job),
      jd_chars_read: (job.job_description || '').length,
      jd_expanded: Boolean(job.jd_expanded !== false),
      match_score: matchScore,
      matching_skills: jdMatchedDomainSkills,
      missing_keywords: jdRequiredSkills.filter((s) => !jdMatchedDomainSkills.includes(s)).slice(0, 5),
      company_name: companyClean || job.company_name,
      job_title: roleTitle,
      pdf_filename: safeFile,
      pdf_base64: compileSimplePdfBase64(md),
      cover_letter: `Dear ${companyClean ? `${companyClean} Hiring` : 'Hiring'} Team,\n\nI am writing to apply for the ${roleTitle} position${
        companyClean ? ` at ${companyClean}` : ''
      }. Drawing on my track record as an ${recentRoleTitle} across ${highlightSkills || 'client relationship ownership and commercial delivery'}${metricClause}, I focus on building trusted multi-level stakeholder relationships, resolving challenges swiftly, and ensuring every customer commitment is delivered accurately and on time.\n\nSincerely,\n${fullName}`,
      executive_summary: execSummary,
      fields: {
        full_name: fullName,
        first_name: firstName,
        last_name: lastName,
        email: profile.email || '',
        phone: profile.phone || '',
        location: profile.location || '',
        linkedin: profile.links?.linkedin || '',
        github: profile.links?.github || '',
        portfolio: profile.links?.portfolio || '',
        website: profile.links?.website || '',
        notice_period: profile.common_answers?.notice_period || '',
        salary_expectations: profile.common_answers?.salary_expectations || '',
        work_authorization: profile.common_answers?.work_authorization || '',
        years_of_experience: profile.common_answers?.years_of_experience || '',
      },
      question_answers: [],
    };
  }

  async function tryDirectGeminiTailorInExtension(profile, job, aiSettings, fallbackPkg) {
    const apiKey = String(aiSettings?.apiKeyOverride || '').trim();
    if (!apiKey || !job?.job_description || job.job_description.length < 80) return null;
    const model = String(aiSettings?.model || 'gemini-2.5-flash').trim();
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 9500);
      const prompt = `Act as an elite Hiring-Manager CV Strategist & 2026 ATS Optimizer. Using ONLY truthful facts, employers, dates, and metrics from this Master CV, draft a publication-ready Tailored Markdown CV and Cover Letter for "${job.job_title}" at "${job.company_name}".
CRITICAL RULES:
1. Bridge transferable commercial/operational/stakeholder context clearly so the hiring manager immediately sees relevance to their day-to-day responsibilities — NEVER leave stale "- comparable to ..." notes.
2. NEVER insert bracketed placeholders like [ADD METRIC: ...] or robotic meta-commentary.
3. Format tailored_cv_markdown cleanly with # ${profile.full_name}, **Target Role Headline**, contact line, ## Executive Summary, ## Core Competencies, ## Professional Experience (with ### Role — Company (Dates)), ## Education.

LinkedIn Job Description:
${job.job_description.slice(0, 12000)}

Candidate Master CV (${profile.full_name}, ${profile.email}, ${profile.phone}, ${profile.location}, skills: ${(profile.core_skills || []).join(', ')}):
${healCvMarkdownForLinkedIn(profile.master_cv_text || '')}

Return JSON with keys: executive_summary, tailored_cv_markdown, cover_letter.`;

      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.15, responseMimeType: 'application/json' },
          }),
          signal: controller.signal,
        },
      );
      window.clearTimeout(timer);
      if (!resp.ok) return null;
      const data = await resp.json();
      const parts = data?.candidates?.[0]?.content?.parts || [];
      const textPart = parts.find((p) => !p.thought && p.text)?.text || '';
      if (!textPart) return null;
      const parsed = JSON.parse(textPart.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim());
      if (!parsed?.tailored_cv_markdown) return null;
      const healedMd = healCvMarkdownForLinkedIn(parsed.tailored_cv_markdown);
      return {
        ...fallbackPkg,
        executive_summary: parsed.executive_summary || fallbackPkg.executive_summary,
        cover_letter: parsed.cover_letter || fallbackPkg.cover_letter,
        pdf_base64: compileSimplePdfBase64(healedMd),
      };
    } catch {
      return null;
    }
  }

  /**
   * Clicks "... more" AT MOST ONCE per job to expand & scan 100% of the active LinkedIn Job Description,
   * computes an accurate full-JD ATS score, and generates the tailored CV (<Company Name>_<UserName>_CV.pdf).
   * When `forceFreshGeneration` is true, bypasses any cached Studio draft and creates a brand-new Tailored CV directly from the live JD!
   */
  async function createOptimisedAtsCvForActiveJob(opts = {}) {
    const forceFreshGeneration = Boolean(opts?.forceFreshGeneration);
    const preJob = syncActiveJobState();
    const preKey = computeJobKey(preJob);
    if (forceFreshGeneration && preKey) {
      expandedMoreJobKeys.delete(preKey);
    }
    const shouldExpandMore = !preKey || !expandedMoreJobKeys.has(preKey);
    if (preKey) {
      expandedMoreJobKeys.add(preKey);
    }

    let job = await refreshMainWorldJobScrape(shouldExpandMore);
    if ((job.job_description || '').length < 220) {
      await new Promise((r) => window.setTimeout(r, 240));
      job = await refreshMainWorldJobScrape(false);
    }
    if (roleTitleOverride.trim()) {
      job = { ...job, job_title: roleTitleOverride.trim() };
    }
    if (companyNameOverride.trim()) {
      job = { ...job, company_name: companyNameOverride.trim() };
    }

    const stored = await new Promise((resolve) =>
      chrome.storage.local.get(
        ['rolecraftLatestDraft', 'rolecraftMasterProfile', 'rolecraftAiSettings', 'rolecraftStudioUrl'],
        resolve,
      ),
    );

    // 1. Only reuse a Studio draft if NOT forcing fresh generation AND it explicitly matches THIS exact job_id / job_title + company
    if (
      !forceFreshGeneration &&
      !roleTitleOverride.trim() &&
      !companyNameOverride.trim() &&
      doesDraftMatchActiveJob(stored?.rolecraftLatestDraft, job)
    ) {
      return {
        ...stored.rolecraftLatestDraft,
        job_id: job.job_id || stored.rolecraftLatestDraft.job_id || '',
        job_key: computeJobKey(job),
        jd_chars_read: (job.job_description || '').length,
      };
    }

    // 2. Try local RoleCraft Rust server only if user runs local desktop RoleCraft or hasn't synced Browser Studio yet
    const studioUrl = String(stored?.rolecraftStudioUrl || '');
    const hasSyncedBrowserProfile = Boolean(
      stored?.rolecraftMasterProfile?.master_cv_text || stored?.rolecraftMasterProfile?.full_name,
    );
    const shouldTryLocalRustServer =
      !hasSyncedBrowserProfile ||
      studioUrl.startsWith('http://127.0.0.1') ||
      studioUrl.startsWith('http://localhost');

    if (shouldTryLocalRustServer) {
      try {
        const controller = new AbortController();
        const t = window.setTimeout(() => controller.abort(), 850);
        const resp = await fetch(`${SERVER_BASE}/api/extension/prepare-easy-apply`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...job, form_questions: [] }),
          signal: controller.signal,
        });
        window.clearTimeout(t);
        if (resp.ok) {
          const serverPkg = await resp.json();
          return {
            ...serverPkg,
            job_id: job.job_id || '',
            job_key: computeJobKey(job),
            jd_chars_read: (job.job_description || '').length,
            pdf_filename: buildJobSpecificPdfFilename(
              serverPkg.fields?.full_name || stored?.rolecraftMasterProfile?.full_name || 'Candidate',
              job.job_title,
              job.company_name,
            ),
          };
        }
      } catch {
        // Standalone Browser Studio mode
      }
    }

    // 3. Build directly from synced Master CV + scraped LinkedIn Job Description!
    const profile = stored?.rolecraftMasterProfile;
    if (!profile?.master_cv_text && !profile?.full_name) {
      throw new Error(
        'Open RoleCraft Browser Studio once in another tab to sync your Master CV, then click Create New Tailored CV!',
      );
    }

    const localPkg = tailorMasterCvToJobDescription(profile, job);
    const aiUpgraded = await tryDirectGeminiTailorInExtension(
      profile,
      job,
      stored?.rolecraftAiSettings,
      localPkg,
    );
    return aiUpgraded || localPkg;
  }

  function packageSignature(pkg) {
    if (!pkg || !pkg.pdf_base64) return '';
    return `${pkg.pdf_filename || 'cv.pdf'}:${pkg.pdf_base64.length}`;
  }

  async function executeDownloadAndUploadStep(pkg, opts = {}) {
    if (!pkg || !pkg.pdf_base64 || attachInFlight) return null;
    attachInFlight = true;
    try {
      const isSettingsPage = window.location.pathname.includes('/jobs/application-settings');
      const resp = await chrome.runtime.sendMessage({
        action: 'ROLECRAFT_DOWNLOAD_AND_UPLOAD_CV',
        payload: {
          pdfBase64: pkg.pdf_base64,
          pdfFilename: pkg.pdf_filename || 'Tailored_CV.pdf',
          fields: pkg.fields || {},
          questionAnswers: pkg.question_answers || [],
          coverLetter: pkg.cover_letter || '',
          autoOpenEasyApply: Boolean(opts.autoOpenEasyApply),
          useNativeCdpEasyApplyClick: Boolean(opts.useNativeCdpEasyApplyClick),
          useNativeCdpStepClick: Boolean(opts.useNativeCdpStepClick),
          autoAdvanceStep1: Boolean(opts.autoAdvanceStep1),
          autoSubmitApplication: Boolean(opts.autoSubmitApplication),
          resumeAlreadyAttached: Boolean(opts.resumeAlreadyAttached),
          isSettingsPage,
          forceAttach: Boolean(opts.forceAttach),
          ensureDownloadNow: Boolean(opts.ensureDownloadNow),
          forceFreshDownload: Boolean(opts.forceFreshDownload),
          onlyWhenReadyToUpload: opts.onlyWhenReadyToUpload !== false,
        },
      });
      if (resp?.ok && resp.result) {
        return resp.result;
      }
    } catch {
      // Ignore transient wake error
    } finally {
      attachInFlight = false;
    }
    return null;
  }

  function handleDriverResult(pkg, res) {
    if (!res || res.state === 'busy') return;
    const sig = packageSignature(pkg);
    const shownName = res.filename || res.downloadedFilename || pkg.pdf_filename;

    if (res.state === 'submitted_application' || res.state === 'application_sent_confirmed') {
      pdfAttachedSignature = sig;
      applicationSubmittedSignature = sig;
      if (pkg.job_key) {
        submittedJobKeys.add(pkg.job_key);
      }
      autoOpenArmed = false;
      autoOpenAttempts = 0;
      autoAdvanceAttempts = 0;
      postResumeAdvanceAttempts = 0;
      chrome.storage.local.remove('rolecraftPendingDraft');
      statusTone = 'ok';
      statusText = `✓ Submitted application with "${shownName}"!`;
      renderWidget();
      return;
    }

    if (res.state === 'advanced_post_resume') {
      pdfAttachedSignature = sig;
      autoOpenArmed = false;
      postResumeAdvanceAttempts += 1;
      statusTone = 'ok';
      statusText = `✓ Clicked ${res.buttonClicked || 'Next'} — advancing to Submit application with "${shownName}"…`;
      renderWidget();
      return;
    }

    if (res.state === 'needs_user_input') {
      autoOpenArmed = false;
      statusTone = '';
      statusText = `Paused before Submit — answer LinkedIn's required field (${res.errorText || 'check modal'}), then RoleCraft will finish submitting "${shownName}"!`;
      renderWidget();
      return;
    }

    if (res.state === 'attached' || res.state === 'already_attached') {
      pdfAttachedSignature = sig;
      autoOpenArmed = false;
      autoOpenAttempts = 0;
      autoAdvanceAttempts = 0;
      chrome.storage.local.remove('rolecraftPendingDraft');
      statusTone = 'ok';
      statusText = autoSubmitEnabled
        ? `✓ Selected "${shownName}" — clicking Submit application…`
        : `✓ Selected "${shownName}" in LinkedIn Upload resume! Review & click Submit when ready.`;
      renderWidget();
      return;
    }

    if (res.state === 'clicked_easy_apply') {
      autoOpenAttempts += 1;
      if (autoOpenAttempts >= 4) {
        autoOpenArmed = false;
      }
      autoAdvanceAttempts = 0;
      postResumeAdvanceAttempts = 0;
      statusTone = 'ok';
      statusText = `✓ Opened Easy Apply — clicking Next → Upload resume${autoSubmitEnabled ? ' → Submit application' : ''} for "${shownName}"…`;
      renderWidget();
      return;
    }

    if (res.state === 'advanced_step_1') {
      autoOpenArmed = false;
      autoAdvanceAttempts += 1;
      statusTone = 'ok';
      statusText = `✓ Clicked Next — clicking Upload resume${autoSubmitEnabled ? ' → Submit application' : ''} for "${shownName}"…`;
      renderWidget();
      return;
    }

    if (res.state === 'modal_waiting_for_resume_step') {
      autoOpenArmed = false;
      statusTone = 'ok';
      statusText = `✓ CV "${shownName}" ready — selects automatically on Upload resume step!`;
      renderWidget();
    }
  }

  /**
   * User-requested "Create New Tailored CV for This Role" button action:
   * Force-rescans the full JD (discarding any stale cached CV), generates & downloads a brand-new
   * <Company>_<UserName>_CV.pdf tailored cleanly to this role, and immediately attaches it if Easy Apply is open!
   */
  async function runCreateNewTailoredCvForJob() {
    if (busy) return;
    busy = true;
    cachedPackage = null;
    pdfAttachedSignature = '';
    applicationSubmittedSignature = '';
    postResumeAdvanceAttempts = 0;
    statusTone = '';
    statusText =
      'Re-scanning full Job Description & creating a brand-new Tailored CV for this role…';
    renderWidget();

    try {
      await new Promise((resolve) =>
        chrome.storage.local.remove(['rolecraftPendingDraft', 'rolecraftLatestDraft'], resolve),
      );
      studioLatestDraft = null;

      const pkg = await createOptimisedAtsCvForActiveJob({ forceFreshGeneration: true });
      cachedPackage = pkg;
      autoTriggeredJobKeys.add(pkg.job_key || computeJobKey(syncActiveJobState()));

      const modalOpen = hasVisibleEasyApplyModalLocal();
      const res = await executeDownloadAndUploadStep(pkg, {
        autoOpenEasyApply: false,
        useNativeCdpEasyApplyClick: false,
        useNativeCdpStepClick: modalOpen,
        autoAdvanceStep1: modalOpen,
        autoSubmitApplication: false,
        resumeAlreadyAttached: false,
        forceAttach: true,
        ensureDownloadNow: true,
        forceFreshDownload: true,
        onlyWhenReadyToUpload: false,
      });

      if (
        res &&
        (res.state === 'attached' ||
          res.state === 'already_attached' ||
          res.state === 'advanced_step_1' ||
          res.state === 'submitted_application')
      ) {
        handleDriverResult(pkg, res);
      } else {
        statusTone = 'ok';
        statusText = `✓ Created & downloaded fresh Tailored CV "${pkg.pdf_filename}" (${pkg.match_score}% ATS for ${pkg.job_title})! Click Easy Apply below to upload & submit.`;
      }
    } catch (err) {
      statusTone = 'err';
      statusText = err instanceof Error ? err.message : 'Could not create new tailored CV.';
    } finally {
      busy = false;
      renderWidget();
    }
  }

  async function runReadJdCreateAtsCvAndUpload() {
    if (busy) return;
    busy = true;
    pdfAttachedSignature = '';
    applicationSubmittedSignature = '';
    postResumeAdvanceAttempts = 0;
    statusTone = '';
    statusText =
      'Step 1/2: Clicking "... more" & scanning full Job Description for accurate ATS score & tailored CV…';
    renderWidget();

    try {
      const currentJob = syncActiveJobState();
      if (currentJob) {
        autoTriggeredJobKeys.add(computeJobKey(currentJob));
      }
      // Step 1: Click "... more", wait for full JD expansion, compute accurate ATS score & build Company_YourName_CV.pdf!
      const pkg = await createOptimisedAtsCvForActiveJob();
      cachedPackage = pkg;
      autoOpenArmed = true;
      autoOpenAttempts = 0;
      autoAdvanceAttempts = 0;
      postResumeAdvanceAttempts = 0;
      statusTone = 'ok';
      statusText = `Step 2/2: Full JD scanned (${(pkg.jd_chars_read || 0).toLocaleString()} chars · ${pkg.match_score}% ATS) — Easy Apply → Next → Upload CV${autoSubmitEnabled ? ' → Submit application' : ''}…`;
      renderWidget();

      // Step 2: Now click Easy Apply -> Next -> Upload resume -> Select Company_YourName_CV.pdf (-> Submit application)!
      const res = await executeDownloadAndUploadStep(pkg, {
        autoOpenEasyApply: true,
        useNativeCdpEasyApplyClick: false,
        useNativeCdpStepClick: false,
        autoAdvanceStep1: true,
        autoSubmitApplication: autoSubmitEnabled,
        resumeAlreadyAttached: false,
        forceAttach: true,
        ensureDownloadNow: true,
        forceFreshDownload: true,
        onlyWhenReadyToUpload: false,
      });

      if (!res || res.state === 'no_modal') {
        statusTone = 'ok';
        statusText = res?.hasEasyApplyButton
          ? `Full JD scanned (${pkg.match_score}% ATS) — opening Easy Apply → Next → Upload resume${autoSubmitEnabled ? ' → Submit application' : ''} for "${pkg.pdf_filename}"…`
          : `✓ Full JD scanned (${pkg.match_score}% ATS) & downloaded "${pkg.pdf_filename}"! (External apply role — attach from your Downloads folder.)`;
        if (!res?.hasEasyApplyButton) {
          autoOpenArmed = false;
        }
      } else {
        handleDriverResult(pkg, res);
      }
    } catch (err) {
      statusTone = 'err';
      statusText = err instanceof Error ? err.message : 'Could not tailor & upload CV.';
    } finally {
      busy = false;
      renderWidget();
    }
  }

  function downloadCachedPdf() {
    if (!cachedPackage) return;
    const bytes = base64ToUint8Array(cachedPackage.pdf_base64);
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = cachedPackage.pdf_filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  // Continuous Auto-Pilot watcher (every 600ms):
  // 1. Tracks when the user selects any LinkedIn job (clearing old job drafts immediately).
  // 2. Automatically clicks Easy Apply -> Next -> Upload resume -> Selects Company_YourName_CV.pdf -> Submit application!
  window.setInterval(async () => {
    const onJobsSurface =
      window.location.pathname.startsWith('/jobs') || hasVisibleEasyApplyModalLocal();
    const rootEl = document.getElementById('rolecraft-ext-root');
    if (!onJobsSurface) {
      if (rootEl) rootEl.style.display = 'none';
      return;
    }
    if (rootEl && rootEl.style.display === 'none') {
      rootEl.style.display = '';
    }

    const prevKey = activeJobKey;
    const currentJob = syncActiveJobState();
    const currentKey = computeJobKey(currentJob);
    if (activeJobKey !== prevKey) {
      renderWidget();
    }

    const modalOpen = hasVisibleEasyApplyModalLocal();
    const isSettingsPage = window.location.pathname.includes('/jobs/application-settings');
    if (modalOpen && autoOpenArmed) {
      autoOpenArmed = false;
    }

    const pkgMatchesCurrentJob = isSettingsPage
      ? Boolean(cachedPackage?.pdf_base64)
      : Boolean(cachedPackage?.pdf_base64 && cachedPackage.job_key === currentKey);

    // Hands-Free Auto-Click Easy Apply trigger (fires at most ONCE per selected job so closing/submitting a modal never loops!)
    const jdReadyForHandsFree =
      (currentJob.job_description || '').length >= 120 ||
      Date.now() - activeJobSwitchedAt >= 1200;

    if (
      handsFreeEnabled &&
      !isSettingsPage &&
      !modalOpen &&
      !busy &&
      !autoBuildInFlight &&
      !autoOpenArmed &&
      currentKey &&
      !autoTriggeredJobKeys.has(currentKey) &&
      !submittedJobKeys.has(currentKey) &&
      jdReadyForHandsFree &&
      hasRealEasyApplyButtonLocal()
    ) {
      autoTriggeredJobKeys.add(currentKey);
      void runReadJdCreateAtsCvAndUpload();
      return;
    }

    // If user manually opened Easy Apply (even with Hands-Free OFF), immediately build the role-labelled CV and run Next -> Upload resume (-> Submit application)!
    if (
      modalOpen &&
      !isSettingsPage &&
      !pkgMatchesCurrentJob &&
      !submittedJobKeys.has(currentKey) &&
      !busy &&
      !autoBuildInFlight
    ) {
      autoBuildInFlight = true;
      autoTriggeredJobKeys.add(currentKey);
      statusTone = 'ok';
      statusText = `Reading "${currentJob.job_title}" JD — clicking Next → Upload resume${autoSubmitEnabled ? ' → Submit application' : ''}…`;
      renderWidget();
      try {
        const freshPkg = await createOptimisedAtsCvForActiveJob();
        cachedPackage = freshPkg;
        pdfAttachedSignature = '';
        applicationSubmittedSignature = '';
        autoAdvanceAttempts = 0;
        postResumeAdvanceAttempts = 0;
        renderWidget();
      } catch (err) {
        statusTone = 'err';
        statusText = err instanceof Error ? err.message : 'Sync Master CV in RoleCraft Studio first.';
        renderWidget();
      } finally {
        autoBuildInFlight = false;
      }
    }

    if (!cachedPackage?.pdf_base64) return;
    if (!isSettingsPage && cachedPackage.job_key && cachedPackage.job_key !== currentKey) {
      return;
    }

    // If opening the Easy Apply modal revealed the real Company Name ("Apply to <Company>"), upgrade the CV filename before uploading!
    if (
      modalOpen &&
      !isSettingsPage &&
      !pdfAttachedSignature &&
      currentJob.company_name &&
      currentJob.company_name !== 'Hiring Company' &&
      (!cachedPackage.company_name || cachedPackage.company_name === 'Hiring Company')
    ) {
      cachedPackage = {
        ...cachedPackage,
        company_name: currentJob.company_name,
        pdf_filename: buildJobSpecificPdfFilename(
          cachedPackage.fields?.full_name,
          currentJob.job_title,
          currentJob.company_name,
        ),
      };
    }

    if (!modalOpen && !isSettingsPage && !autoOpenArmed) {
      if (pdfAttachedSignature || autoAdvanceAttempts > 0 || postResumeAdvanceAttempts > 0) {
        pdfAttachedSignature = '';
        autoAdvanceAttempts = 0;
        postResumeAdvanceAttempts = 0;
      }
      return;
    }

    const sig = packageSignature(cachedPackage);
    const cvAlreadyAttached = pdfAttachedSignature === sig;
    const appAlreadySubmitted = applicationSubmittedSignature === sig;

    if (cvAlreadyAttached && !autoOpenArmed) {
      // Stop once we either submitted (and dismissed any post-submit confirmation dialog) OR if Auto-Submit is turned OFF!
      if (!autoSubmitEnabled || isSettingsPage || postResumeAdvanceAttempts >= 12) {
        return;
      }
      if (appAlreadySubmitted && !modalOpen) {
        return;
      }
    }

    const shouldAdvancePreResumeSteps =
      modalOpen && !isSettingsPage && !cvAlreadyAttached && autoAdvanceAttempts < 6;
    const shouldAdvanceAndSubmitPostResume =
      modalOpen && !isSettingsPage && cvAlreadyAttached && autoSubmitEnabled && postResumeAdvanceAttempts < 12;

    const res = await executeDownloadAndUploadStep(cachedPackage, {
      autoOpenEasyApply: autoOpenArmed,
      useNativeCdpEasyApplyClick: autoOpenArmed && autoOpenAttempts >= 1,
      useNativeCdpStepClick:
        (shouldAdvancePreResumeSteps && autoAdvanceAttempts >= 1) ||
        (shouldAdvanceAndSubmitPostResume && postResumeAdvanceAttempts >= 1),
      autoAdvanceStep1: shouldAdvancePreResumeSteps,
      autoSubmitApplication: autoSubmitEnabled && !isSettingsPage,
      resumeAlreadyAttached: cvAlreadyAttached,
      forceAttach: false,
      ensureDownloadNow: false,
      onlyWhenReadyToUpload: true,
    });
    handleDriverResult(cachedPackage, res);
  }, 600);

  function normalizeIncomingDraftFilename(draft, currentJob) {
    if (!draft) return draft;
    const roleForName =
      currentJob?.job_title && !isInvalidScrapedJobTitle(currentJob.job_title)
        ? currentJob.job_title
        : draft.job_title;
    const compForName =
      currentJob?.company_name && currentJob.company_name !== 'Hiring Company'
        ? currentJob.company_name
        : draft.company_name;
    return {
      ...draft,
      pdf_filename: buildJobSpecificPdfFilename(
        draft.fields?.full_name || 'Candidate',
        roleForName,
        compForName,
      ),
    };
  }

  function loadInitialDraftsAndCheckAutoAttach() {
    const params = new URLSearchParams(window.location.search);
    const wantsAutoAttach = params.get('rc_auto_attach') === '1';
    const wantsSyncResumes =
      params.get('rc_sync_cv') === '1' ||
      window.location.pathname.includes('/jobs/application-settings');

    const currentJob = syncActiveJobState();

    chrome.storage.local.get(
      [
        'rolecraftPendingDraft',
        'rolecraftLatestDraft',
        'rolecraftHandsFreeEasyApply',
        'rolecraftAutoSubmitEasyApply',
        'rolecraftMasterProfile',
      ],
      (res) => {
        if (res?.rolecraftMasterProfile?.full_name) {
          syncedCandidateName = String(res.rolecraftMasterProfile.full_name).trim();
        }
        if (typeof res?.rolecraftHandsFreeEasyApply === 'boolean') {
          handsFreeEnabled = res.rolecraftHandsFreeEasyApply;
        }
        if (typeof res?.rolecraftAutoSubmitEasyApply === 'boolean') {
          autoSubmitEnabled = res.rolecraftAutoSubmitEasyApply;
        }
        studioLatestDraft = res?.rolecraftLatestDraft || null;
        const pending = res?.rolecraftPendingDraft;

        const pendingMatches =
          pending?.pdf_base64 &&
          (wantsSyncResumes || doesDraftMatchActiveJob(pending, currentJob));

        if (pendingMatches) {
          const jobKey = computeJobKey(currentJob);
          autoTriggeredJobKeys.add(jobKey);
          const normalized = normalizeIncomingDraftFilename(pending, currentJob);
          cachedPackage = {
            ...normalized,
            job_key: jobKey,
          };
          pdfAttachedSignature = '';
          applicationSubmittedSignature = '';
          minimized = false;

          if (wantsSyncResumes || wantsAutoAttach || pending.autoOpenEasyApply) {
            autoOpenArmed = !wantsSyncResumes;
            autoOpenAttempts = 0;
            autoAdvanceAttempts = 0;
            postResumeAdvanceAttempts = 0;
            statusTone = 'ok';
            statusText = wantsSyncResumes
              ? `Uploading "${cachedPackage.pdf_filename}" into your LinkedIn Saved Resumes…`
              : `Easy Apply → Next → Upload resume${autoSubmitEnabled ? ' → Submit application' : ''} for "${cachedPackage.pdf_filename}"…`;
            renderWidget();
            void executeDownloadAndUploadStep(cachedPackage, {
              autoOpenEasyApply: autoOpenArmed,
              autoAdvanceStep1: !wantsSyncResumes,
              autoSubmitApplication: !wantsSyncResumes && autoSubmitEnabled,
              resumeAlreadyAttached: false,
              forceAttach: true,
              ensureDownloadNow: true,
              onlyWhenReadyToUpload: false,
            }).then((r) => handleDriverResult(cachedPackage, r));
            return;
          }
        } else if (doesDraftMatchActiveJob(studioLatestDraft, currentJob)) {
          const normalized = normalizeIncomingDraftFilename(studioLatestDraft, currentJob);
          cachedPackage = {
            ...normalized,
            job_key: computeJobKey(currentJob),
          };
          statusTone = 'ok';
          statusText = `✓ CV "${cachedPackage.pdf_filename}" ready — Easy Apply → Next → Upload resume${autoSubmitEnabled ? ' → Submit application' : ''}!`;
        }

        renderWidget();
      },
    );
  }

  if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes.rolecraftMasterProfile?.newValue?.full_name) {
        syncedCandidateName = String(changes.rolecraftMasterProfile.newValue.full_name).trim();
        renderWidget();
      }
      if (changes.rolecraftHandsFreeEasyApply !== undefined) {
        handsFreeEnabled = changes.rolecraftHandsFreeEasyApply.newValue !== false;
        renderWidget();
      }
      if (changes.rolecraftAutoSubmitEasyApply !== undefined) {
        autoSubmitEnabled = changes.rolecraftAutoSubmitEasyApply.newValue !== false;
        renderWidget();
      }

      const newDraft =
        changes.rolecraftPendingDraft?.newValue || changes.rolecraftLatestDraft?.newValue;
      if (!newDraft?.pdf_base64) return;

      studioLatestDraft = newDraft;
      const currentJob = syncActiveJobState();
      const isSettingsPage = window.location.pathname.includes('/jobs/application-settings');
      if (!isSettingsPage && !doesDraftMatchActiveJob(newDraft, currentJob)) {
        return;
      }

      const jobKey = computeJobKey(currentJob);
      autoTriggeredJobKeys.add(jobKey);
      const normalized = normalizeIncomingDraftFilename(newDraft, currentJob);
      cachedPackage = {
        ...normalized,
        job_key: jobKey,
      };
      pdfAttachedSignature = '';
      applicationSubmittedSignature = '';
      minimized = false;
      autoOpenArmed = !isSettingsPage;
      autoOpenAttempts = 0;
      autoAdvanceAttempts = 0;
      postResumeAdvanceAttempts = 0;
      statusTone = 'ok';
      statusText = `Easy Apply → Next → Upload resume${autoSubmitEnabled ? ' → Submit application' : ''} for "${cachedPackage.pdf_filename}"…`;
      renderWidget();

      void executeDownloadAndUploadStep(cachedPackage, {
        autoOpenEasyApply: autoOpenArmed,
        autoAdvanceStep1: !isSettingsPage,
        autoSubmitApplication: !isSettingsPage && autoSubmitEnabled,
        resumeAlreadyAttached: false,
        forceAttach: true,
        ensureDownloadNow: true,
        onlyWhenReadyToUpload: false,
      }).then((r) => handleDriverResult(cachedPackage, r));
    });
  }

  function renderWidget() {
    const onJobsSurface =
      window.location.pathname.startsWith('/jobs') || hasVisibleEasyApplyModalLocal();
    let root = document.getElementById('rolecraft-ext-root');
    if (!onJobsSurface) {
      if (root) root.style.display = 'none';
      return;
    }
    if (!root) {
      root = document.createElement('div');
      root.id = 'rolecraft-ext-root';
      document.body.appendChild(root);
    }
    root.style.display = '';

    if (minimized) {
      root.innerHTML = `
        <button id="rc-expand-btn" class="rc-ext-pill-collapsed" type="button">
          <span class="rc-ext-badge">RC</span>
          <span>RoleCraft Auto-Pilot ${handsFreeEnabled ? 'ON' : 'OFF'}</span>
        </button>
      `;
      document.getElementById('rc-expand-btn').onclick = () => {
        minimized = false;
        renderWidget();
      };
      return;
    }

    const activeJob = scrapeActiveJobLocal();
    const isSettingsPage = window.location.pathname.includes('/jobs/application-settings');
    const hasListCards =
      queryAllDeepLocal('.scaffold-layout__list [data-job-id], .job-card-container', document)
        .length > 1;
    const currentJobKey = computeJobKey(activeJob);
    const activePkg =
      cachedPackage && (isSettingsPage || cachedPackage.job_key === currentJobKey)
        ? cachedPackage
        : null;

    const previewFilename =
      activePkg?.pdf_filename ||
      buildJobSpecificPdfFilename(syncedCandidateName, activeJob.job_title, activeJob.company_name);

    const jdChars = Math.max(
      (activeJob.job_description || '').length,
      activePkg?.jd_chars_read || 0,
    );
    const jdBadgeText =
      jdChars > 100
        ? `✓ Full JD (${jdChars.toLocaleString()} chars)${activePkg?.match_score ? ` · ${activePkg.match_score}% ATS` : ''} · ${previewFilename}`
        : 'Expanding "... more" & scanning full Job Description…';

    // Preserve user's focus inside the inline Role/Company editor when the 600ms watcher ticks!
    if (showRoleEditor && root.contains(document.activeElement)) {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') {
        return;
      }
    }

    const escAttr = (s) =>
      String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

    root.innerHTML = `
      <div class="rc-ext-card">
        <div class="rc-ext-header">
          <div class="rc-ext-brand">
            <span class="rc-ext-badge">RC</span>
            <span>RoleCraft LinkedIn Auto-Pilot v0.9.0</span>
          </div>
          <button id="rc-min-btn" class="rc-ext-min-btn" type="button">—</button>
        </div>
        <div class="rc-ext-body">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
            <div class="rc-ext-role" style="flex:1;" title="${escAttr(activeJob.job_title)} · ${escAttr(activeJob.company_name)}">
              ${escAttr(activeJob.job_title)} · ${escAttr(activeJob.company_name)}
            </div>
            ${
              !isSettingsPage
                ? `<button id="rc-edit-role-btn" type="button" style="background:none;border:1px solid #d0d7de;border-radius:4px;padding:2px 6px;font-size:10.5px;font-weight:600;color:#495869;cursor:pointer;flex-shrink:0;" title="Edit Target Role Title or Company Name">${showRoleEditor ? 'Close' : '✎ Edit Role'}</button>`
                : ''
            }
          </div>

          ${
            !isSettingsPage && showRoleEditor
              ? `
            <div style="display:flex;flex-direction:column;gap:5px;background:#f7f8fa;border:1px solid #dfe4ea;border-radius:6px;padding:7px 8px;">
              <input id="rc-role-input" type="text" value="${escAttr(roleTitleOverride || activeJob.job_title)}" placeholder="Target Job Title (e.g. Account Manager)" style="width:100%;box-sizing:border-box;padding:5px 7px;border:1px solid #c4cdd6;border-radius:4px;font-size:11.5px;" />
              <input id="rc-comp-input" type="text" value="${escAttr(companyNameOverride || activeJob.company_name)}" placeholder="Company Name (e.g. Stonor Search)" style="width:100%;box-sizing:border-box;padding:5px 7px;border:1px solid #c4cdd6;border-radius:4px;font-size:11.5px;" />
            </div>
          `
              : ''
          }

          <div style="font-size:11px;color:#0f7043;font-weight:600;margin:-2px 0 4px 0;word-break:break-all;">
            ${isSettingsPage ? 'LinkedIn Saved Resumes Page' : escAttr(jdBadgeText)}
          </div>

          ${
            !isSettingsPage
              ? `
            <label style="display:flex;align-items:center;justify-content:space-between;background:#f7f8fa;border:1px solid #dfe4ea;border-radius:6px;padding:5px 9px;font-size:11.5px;font-weight:600;cursor:pointer;">
              <span>Auto-Click Easy Apply → Next → Upload CV</span>
              <input id="rc-handsfree-toggle" type="checkbox" ${handsFreeEnabled ? 'checked' : ''} />
            </label>

            <label style="display:flex;align-items:center;justify-content:space-between;background:#eef6ff;border:1px solid #bfd8f6;border-radius:6px;padding:5px 9px;margin-bottom:2px;font-size:11.5px;font-weight:600;color:#0a4b94;cursor:pointer;">
              <span>🚀 Auto-Click Submit Application</span>
              <input id="rc-autosubmit-toggle" type="checkbox" ${autoSubmitEnabled ? 'checked' : ''} />
            </label>

            <button id="rc-create-new-cv-btn" class="rc-ext-btn rc-ext-btn-success" type="button" ${busy || autoBuildInFlight ? 'disabled' : ''} title="Re-scan the full Job Description and create & download a fresh Tailored CV specifically for this role">
              ${
                busy || autoBuildInFlight
                  ? 'Creating Fresh Tailored CV…'
                  : '✨ Create New Tailored CV for This Role'
              }
            </button>

            <button id="rc-tailor-fill-btn" class="rc-ext-btn rc-ext-btn-primary" type="button" ${busy || autoBuildInFlight ? 'disabled' : ''}>
              ${
                busy || autoBuildInFlight
                  ? 'Uploading CV & Submitting…'
                  : autoSubmitEnabled
                    ? '⚡ Easy Apply → Upload CV → Submit Application'
                    : '⚡ Easy Apply → Next → Upload Tailored CV'
              }
            </button>
          `
              : ''
          }

          ${
            !isSettingsPage && hasListCards
              ? `
            <button id="rc-next-job-btn" class="rc-ext-btn rc-ext-btn-secondary" type="button" ${busy ? 'disabled' : ''} title="Select the next unapplied Easy Apply job in LinkedIn's left list and automatically tailor, upload & submit your CV">
              ⏭ Next Easy Apply Role → Auto-Apply
            </button>
          `
              : ''
          }

          ${
            activePkg
              ? `
            <div class="rc-ext-row">
              <button id="rc-fill-step-btn" class="rc-ext-btn rc-ext-btn-secondary" type="button" title="Upload ${escAttr(activePkg.pdf_filename)} and click Submit application">
                🚀 Upload &amp; Submit
              </button>
              <button id="rc-dl-pdf-btn" class="rc-ext-btn rc-ext-btn-secondary" type="button">
                Download .PDF
              </button>
            </div>
          `
              : ''
          }

          <div class="rc-ext-status ${statusTone}">${escAttr(statusText)}</div>
        </div>
      </div>
    `;

    document.getElementById('rc-min-btn').onclick = () => {
      minimized = true;
      renderWidget();
    };

    const editRoleBtn = document.getElementById('rc-edit-role-btn');
    if (editRoleBtn) {
      editRoleBtn.onclick = () => {
        showRoleEditor = !showRoleEditor;
        renderWidget();
      };
    }

    const roleInp = document.getElementById('rc-role-input');
    if (roleInp) {
      roleInp.oninput = () => {
        roleTitleOverride = roleInp.value;
      };
    }
    const compInp = document.getElementById('rc-comp-input');
    if (compInp) {
      compInp.oninput = () => {
        companyNameOverride = compInp.value;
      };
    }

    const hfToggle = document.getElementById('rc-handsfree-toggle');
    if (hfToggle) {
      hfToggle.onchange = () => {
        handsFreeEnabled = Boolean(hfToggle.checked);
        chrome.storage.local.set({ rolecraftHandsFreeEasyApply: handsFreeEnabled });
        if (handsFreeEnabled) {
          autoTriggeredJobKeys.delete(currentJobKey);
        }
        renderWidget();
      };
    }

    const asToggle = document.getElementById('rc-autosubmit-toggle');
    if (asToggle) {
      asToggle.onchange = () => {
        autoSubmitEnabled = Boolean(asToggle.checked);
        chrome.storage.local.set({ rolecraftAutoSubmitEasyApply: autoSubmitEnabled });
        if (autoSubmitEnabled) {
          postResumeAdvanceAttempts = 0;
        }
        renderWidget();
      };
    }

    const createNewCvBtn = document.getElementById('rc-create-new-cv-btn');
    if (createNewCvBtn) {
      createNewCvBtn.onclick = () => {
        const rEl = document.getElementById('rc-role-input');
        const cEl = document.getElementById('rc-comp-input');
        if (rEl && rEl.value.trim()) roleTitleOverride = rEl.value.trim();
        if (cEl && cEl.value.trim()) companyNameOverride = cEl.value.trim();
        showRoleEditor = false;
        void runCreateNewTailoredCvForJob();
      };
    }

    const tailorBtn = document.getElementById('rc-tailor-fill-btn');
    if (tailorBtn) {
      tailorBtn.onclick = () => {
        const rEl = document.getElementById('rc-role-input');
        const cEl = document.getElementById('rc-comp-input');
        if (rEl && rEl.value.trim()) roleTitleOverride = rEl.value.trim();
        if (cEl && cEl.value.trim()) companyNameOverride = cEl.value.trim();
        showRoleEditor = false;
        submittedJobKeys.delete(currentJobKey);
        void runReadJdCreateAtsCvAndUpload();
      };
    }

    const nextJobBtn = document.getElementById('rc-next-job-btn');
    if (nextJobBtn) {
      nextJobBtn.onclick = () => {
        const moved = selectNextEasyApplyJobInList();
        if (moved) {
          handsFreeEnabled = true;
          chrome.storage.local.set({ rolecraftHandsFreeEasyApply: true });
          statusTone = 'ok';
          statusText = `Selected next Easy Apply role — Easy Apply → Upload CV${autoSubmitEnabled ? ' → Submit application' : ''}…`;
          renderWidget();
        }
      };
    }

    const stepBtn = document.getElementById('rc-fill-step-btn');
    if (stepBtn) {
      stepBtn.onclick = () => {
        if (!activePkg) return;
        autoAdvanceAttempts = 0;
        postResumeAdvanceAttempts = 0;
        applicationSubmittedSignature = '';
        const cvAlreadyOn = pdfAttachedSignature === packageSignature(activePkg);
        void executeDownloadAndUploadStep(activePkg, {
          autoOpenEasyApply: true,
          autoAdvanceStep1: true,
          autoSubmitApplication: true,
          resumeAlreadyAttached: cvAlreadyOn,
          useNativeCdpStepClick: true,
          forceAttach: !cvAlreadyOn,
          ensureDownloadNow: !cvAlreadyOn,
          onlyWhenReadyToUpload: cvAlreadyOn,
        }).then((r) => handleDriverResult(activePkg, r));
      };
    }

    const dlBtn = document.getElementById('rc-dl-pdf-btn');
    if (dlBtn) dlBtn.onclick = downloadCachedPdf;
  }

  if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (msg?.action === 'ROLECRAFT_CREATE_NEW_TAILORED_CV') {
        minimized = false;
        runCreateNewTailoredCvForJob().then(() => sendResponse({ ok: true }));
        return true;
      }
      if (msg?.action === 'ROLECRAFT_TRIGGER_AUTOFILL') {
        minimized = false;
        runReadJdCreateAtsCvAndUpload().then(() => sendResponse({ ok: true }));
        return true;
      }
      return false;
    });
  }

  function scheduleStaggeredScrapes() {
    if (!window.location.pathname.startsWith('/jobs')) return;
    for (const delay of [0, 350, 950, 1800]) {
      window.setTimeout(() => {
        if (!window.location.pathname.startsWith('/jobs')) return;
        void refreshMainWorldJobScrape(false).then(renderWidget);
      }, delay);
    }
  }

  let prevHref = window.location.href;
  window.setInterval(() => {
    if (window.location.href !== prevHref) {
      prevHref = window.location.href;
      roleTitleOverride = '';
      companyNameOverride = '';
      showRoleEditor = false;
      scrapedJobCache = null;
      cachedPackage = null;
      pdfAttachedSignature = '';
      applicationSubmittedSignature = '';
      autoOpenArmed = false;
      autoOpenAttempts = 0;
      autoAdvanceAttempts = 0;
      postResumeAdvanceAttempts = 0;
      if (window.location.pathname.startsWith('/jobs')) {
        scheduleStaggeredScrapes();
        loadInitialDraftsAndCheckAutoAttach();
      } else {
        renderWidget();
      }
    }
  }, 600);

  if (window.location.pathname.startsWith('/jobs')) {
    scheduleStaggeredScrapes();
    loadInitialDraftsAndCheckAutoAttach();
  }
})();
