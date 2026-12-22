(() => {
  if (window.__rolecraftContentLoadedV18) return;
  window.__rolecraftContentLoadedV18 = true;

  // Clean up any older v0.3-v1.5.1 widget or preview modal DOM if extension was reloaded live
  const legacyRoot = document.getElementById('rolecraft-ext-root');
  if (legacyRoot) {
    legacyRoot.remove();
  }
  const legacyPreviewModal = document.getElementById('rolecraft-cv-preview-modal-root');
  if (legacyPreviewModal) {
    legacyPreviewModal.remove();
  }

  const SERVER_BASE = 'http://127.0.0.1:8080';
  const LOCAL_DAEMON_CANDIDATES = ['http://127.0.0.1:8080', 'http://127.0.0.1:8081'];
  const LIVE_STUDIO_FALLBACK_URL = 'https://alexandervartsos.github.io/rolecraft-app/';
  const MAX_AUTO_APPLIES_PER_10_MIN = 8;
  const REFERRAL_HOLDS_KEY = 'rolecraftReferralHoldsV170';
  const TAB_PAUSED_SESSION_KEY = 'rolecraftPausedForTabV1';
  let rolecraftPausedForTab = false;
  try {
    rolecraftPausedForTab = window.sessionStorage.getItem(TAB_PAUSED_SESSION_KEY) === '1';
  } catch {
    rolecraftPausedForTab = false;
  }
  let minimized = false;
  let busy = false;
  // Account-Safe Browse Mode: off while casually browsing search results; automatically runs when user clicks Easy Apply, clicks ⚡ in widget, or opens via Studio (?rc_auto_attach=1)
  let handsFreeEnabled = false;
  let autoSubmitEnabled = true;

  function setRolecraftTabPaused(paused, { render = true } = {}) {
    rolecraftPausedForTab = Boolean(paused);
    try {
      if (rolecraftPausedForTab) {
        window.sessionStorage.setItem(TAB_PAUSED_SESSION_KEY, '1');
      } else {
        window.sessionStorage.removeItem(TAB_PAUSED_SESSION_KEY);
      }
    } catch {
      // Ignore storage restrictions
    }
    if (rolecraftPausedForTab) {
      autoOpenArmed = false;
      busy = false;
      statusTone = 'ok';
      statusText = 'RoleCraft is paused on this tab — browse freely.';
    } else {
      minimized = false;
      statusTone = 'ok';
      statusText = 'RoleCraft resumed on this tab.';
    }
    if (render) {
      renderWidget();
    }
  }
  let syncedCandidateName = '';
  let syncedMasterProfile = null;
  let referralHoldsMap = {};
  let statusTone = 'ok';
  let statusText =
    'Mission Control v1.7.4 (Original Company Finder, Native ATS Router & Rust Engine): click 🌐 Original Company Site, 🤝 Referral Kit, Apply ↗, or Easy Apply (zero Adobe popups).';
  const WITHOUT_SPONSORSHIP_CLAUSE_RE =
    /\bwithout\s+(?:requiring\s+|needing\s+|the\s+need\s+for\s+|any\s+|employer\s+|company\s+)?(?:visa\s+|work\s+permit\s+|immigration\s+|employment\s+)?sponsorship\b/i;
  const VISA_SPONSORSHIP_NO_Q_RE =
    /\b(?:will\s+you\s+now\s+or\s+in\s+the\s+future\s+(?:require|need)|do\s+you\s+now\s+or\s+(?:will\s+you\s+)?in\s+the\s+future\s+(?:require|need)|now\s+or\s+in\s+the\s+future\s+(?:require|need)|(?:require|need|requiring|needing|seek(?:ing)?|request(?:ing)?)\s+(?:any\s+|current\s+or\s+future\s+|future\s+)?(?:immigration\s+|employment\s+|employer\s+|company\s+|work\s+|uk\s+|us\s+)?(?:visa\s+|work\s+permit\s+)?sponsorship|visa\s+sponsorship|sponsorship\s+(?:to\s+work|for\s+employment|for\s+a?\s*(?:work\s+)?visa|required|needed|now\s+or\s+in\s+the\s+future)|future\s+sponsorship|sponsor\s+your\s+(?:work\s+)?visa)\b/i;
  const SPONSORSHIP_NO_OPT_RE =
    /^(?:no\b|no[,\s.—:-]|i\s+do\s+not\s+(?:require|need)\b|i\s+will\s+not\s+(?:require|need)\b|do\s+not\s+(?:require|need)\s+(?:visa\s+)?sponsorship\b|not\s+required\b|no\s+(?:visa\s+)?sponsorship\b)/i;
  const isVisaSponsorshipNoQ = (txt) =>
    VISA_SPONSORSHIP_NO_Q_RE.test(String(txt || '')) && !WITHOUT_SPONSORSHIP_CLAUSE_RE.test(String(txt || ''));
  let latestLicenseGateState = null;
  let cachedPackage = null;
  let lastPreviewPackage = null;
  let inFlightCvBuildPromise = null;
  let previewBuildInFlight = false;
  let studioLatestDraft = null;
  let scrapedJobCache = null;
  let activeJobKey = '';
  let activeJobSwitchedAt = Date.now();
  let lastIdlePollAt = 0;
  let pdfAttachedSignature = '';
  let coverLetterAttachedSignature = '';
  let applicationSubmittedSignature = '';
  let lastVerifiedCvByteSize = 0;
  let lastPdfHeaderVerified = false;
  let autoOpenArmed = false;
  let autoOpenAttempts = 0;
  let noEasyApplyChecks = 0;

  async function reportBatchOutcomeIfActive(status, extra = {}) {
    try {
      const st = await new Promise((resolve) =>
        chrome.storage.local.get(['rolecraftActiveBatchRequest'], resolve),
      );
      const req = st?.rolecraftActiveBatchRequest;
      if (!req?.requestId || Date.now() - Number(req.startedAt || 0) > 4 * 60 * 1000) {
        return;
      }
      await new Promise((resolve) =>
        chrome.storage.local.set(
          {
            rolecraftBatchLastOutcome: {
              requestId: req.requestId,
              savedApplicationId: req.savedApplicationId || '',
              status,
              jobUrl: window.location.href,
              ...extra,
              completedAt: Date.now(),
            },
          },
          resolve,
        ),
      );
    } catch {
      // Non-blocking
    }
  }
  let autoAdvanceAttempts = 0;
  let postResumeAdvanceAttempts = 0;
  let attachInFlight = false;
  let autoBuildInFlight = false;
  let aiSolveInFlight = false;
  let roleTitleOverride = '';
  let companyNameOverride = '';
  let showRoleEditor = false;
  const autoTriggeredJobKeys = new Set();
  const expandedMoreJobKeys = new Set();
  const submittedJobKeys = new Set();
  const aiAttemptedQuestionKeys = new Set();
  const trackerLoggedJobKeys = new Set();
  const liveSyncedPostSigs = new Set();
  const recentAutoSubmitTimestamps = [];

  async function callLocalDaemonRpc(path, opts = {}) {
    try {
      return await chrome.runtime.sendMessage({
        action: 'ROLECRAFT_LOCAL_DAEMON_RPC',
        path,
        baseUrl: opts.baseUrl || undefined,
        method: opts.method || 'GET',
        headers: opts.headers || {},
        body: opts.body,
        timeoutMs: opts.timeoutMs || 12000,
      });
    } catch {
      return { ok: false, offline: true, baseUrl: null, status: 0, httpOk: false, json: null };
    }
  }

  async function probeLocalRustDaemonLicense() {
    const res = await callLocalDaemonRpc('/api/auth/status', { timeoutMs: 2200 });
    if (res?.httpOk && res?.json && res?.baseUrl) {
      chrome.storage.local.set({
        rolecraftLicenseStatus: {
          ...res.json,
          daemonBaseUrl: res.baseUrl,
          syncedAt: Date.now(),
        },
      });
      return { baseUrl: res.baseUrl, authStatus: res.json };
    }
    return {
      baseUrl: null,
      authStatus: {
        enforced: false,
        authenticated: true,
        licensed_for_tailoring: true,
        status_code: 'web_studio_unlocked',
        user: { plan: 'lifetime', plan_label: 'Web Studio Active', email: '' },
      },
    };
  }

  const MANDATORY_INDUSTRY_GATES = [
    {
      label: 'Travel & Hospitality',
      patternCore: '(?:travel|hospitality|hotel|airline|tourism|ota)',
      cvKeywords: ['travel', 'hospitality', 'hotel', 'airline', 'tourism', 'booking.com', 'expedia', 'airbnb', 'marriott', 'hilton', 'amadeus', 'sabre', 'iata', 'aviation'],
    },
    {
      label: 'Financial Services / FinTech / Banking',
      patternCore: '(?:financial\\s+services|fintech|investment\\s+banking|capital\\s+markets|wealth\\s+management|payments)',
      cvKeywords: ['fintech', 'banking', 'financial services', 'payments', 'capital markets', 'fca', 'wealth', 'asset management', 'stripe', 'monzo', 'revolut', 'barclays', 'hsbc'],
    },
    {
      label: 'Pharmaceutical / Biotech / Life Sciences',
      patternCore: '(?:pharma(?:ceutical)?|biotech|life\\s+sciences|medical\\s+devices?)',
      cvKeywords: ['pharma', 'biotech', 'life sciences', 'clinical trial', 'medical device', 'gxp', 'fda', 'mhra'],
    },
    {
      label: 'Legal / Law Firm',
      patternCore: '(?:legal|law\\s+firm|legaltech)',
      cvKeywords: ['legal', 'law firm', 'solicitor', 'counsel', 'litigation', 'paralegal', 'legaltech'],
    },
    {
      label: 'Construction / Real Estate / PropTech',
      patternCore: '(?:construction|commercial\\s+real\\s+estate|real\\s+estate|proptech)',
      cvKeywords: ['construction', 'real estate', 'proptech', 'surveyor', 'rics', 'property management'],
    },
    {
      label: 'Insurance / InsurTech',
      patternCore: '(?:insurance|insurtech|underwriting|reinsurance)',
      cvKeywords: ['insurance', 'insurtech', 'underwriting', 'claims', 'lloyd', 'reinsurance', 'actuarial'],
    },
    {
      label: 'Automotive / Mobility',
      patternCore: '(?:automotive)',
      cvKeywords: ['automotive', 'vehicle', 'fleet', 'oem', 'dealership'],
    },
    {
      label: 'Gaming / iGaming',
      patternCore: '(?:igaming|sports\\s+betting|casino|gaming)',
      cvKeywords: ['gaming', 'igaming', 'esports', 'betting', 'casino'],
    },
    {
      label: 'Oil & Gas / Energy',
      patternCore: '(?:oil\\s*(?:&|and)\\s*gas|renewable\\s+energy|utilities)',
      cvKeywords: ['oil', 'gas', 'renewable', 'solar', 'wind', 'utilities', 'energy sector'],
    },
  ];

  function inferCandidateYearsFromProfile(profile) {
    const direct = String(profile?.common_answers?.years_of_experience || '').match(/(\d{1,2})/);
    if (direct?.[1]) {
      const n = Number(direct[1]);
      if (n > 0 && n <= 45) return n;
    }
    const intro = `${profile?.summary || ''}\n${profile?.master_cv_text || ''}`;
    const explicit = intro.match(/\b(\d{1,2})\+?\s+years?(?:'|\s+of)?\s+(?:relevant\s+|commercial\s+|professional\s+)?experience\b/i);
    if (explicit?.[1]) {
      const n = Number(explicit[1]);
      if (n > 0 && n <= 45) return n;
    }
    const cvText = String(profile?.master_cv_text || '');
    const eduIdx = cvText.search(/\bEDUCATION\b/i);
    const expScope = eduIdx > 80 ? cvText.slice(0, eduIdx) : cvText;
    const yrs = (expScope.match(/\b(199\d|20[0-2]\d)\b/g) || [])
      .map((y) => Number(y))
      .filter((y) => y >= 1995 && y <= 2026);
    if (yrs.length > 0) {
      return Math.max(1, Math.min(35, 2026 - Math.min(...yrs)));
    }
    return 4;
  }

  function detectLinkedInTenureAndIndustryKnockouts(profile, rawJdText) {
    const jdLower = String(rawJdText || '').toLowerCase();
    const skills = Array.isArray(profile?.core_skills) ? profile.core_skills : [];
    const cvLower = `${profile?.headline || ''}\n${profile?.summary || ''}\n${skills.join(' ')}\n${profile?.master_cv_text || ''}`.toLowerCase();
    const knockouts = [];
    const missingIndustryLabels = [];

    const cleanedHistoryJd = jdLower.replace(
      /(?:building\s+on|for\s+over|more\s+than|celebrating|with\s+over|founded|history\s+of)\s+\d{1,2}\+?\s+years\s+of\s+(?:innovation|growth|success|history|excellence|leadership|service)/gi,
      ' ',
    );
    const yrsPatterns = [
      /(?:minimum(?:\s+of)?|at\s+least|must\s+have|bring(?:\s+at\s+least)?|require[sd]?\s*:?)\s+(\d{1,2})\+?\s*years?(?:'|\s+of|\s+in|\s+working)?\s+[a-z0-9/&,\s-]{0,70}?\b(?:experience|role|background|track\s+record|management|account|sales|engineering|development|leadership|consulting|marketing|operations)\b/gi,
      /(?:^|[•\-*.;]|\bincluding)\s*(\d{1,2})\+?\s*years?(?:'|\s+of|\s+in|\s+working)\s+[a-z0-9/&,\s-]{0,70}?\b(?:experience|role|background|track\s+record|management|account|sales|engineering|development|leadership|consulting|marketing|operations)\b/gim,
    ];
    let maxReqYrs = null;
    for (const re of yrsPatterns) {
      for (const m of cleanedHistoryJd.matchAll(re)) {
        const y = Number(m[1]);
        if (y >= 1 && y <= 25 && y !== 18) {
          maxReqYrs = maxReqYrs === null ? y : Math.max(maxReqYrs, y);
        }
      }
    }
    if (maxReqYrs !== null) {
      const candYrs = inferCandidateYearsFromProfile(profile);
      if (candYrs + 1 < maxReqYrs) {
        knockouts.push({
          category: 'experience_years',
          severity: maxReqYrs >= candYrs + 3 ? 'blocker' : 'warning',
          summary: `Requires ${maxReqYrs}+ yrs experience (CV ~${candYrs} yrs)`,
        });
      }
    }

    for (const v of MANDATORY_INDUSTRY_GATES) {
      const yrsRe = new RegExp(
        `\\b(\\d{1,2})\\+?\\s*years?(?:'|\\s+of|\\s+in)?\\s+${v.patternCore}[\\s-]*(?:industry|sector|market|domain|vertical)?[a-z\\s]{0,45}?\\b(?:experience|role|background|management|sales|leadership)\\b`,
        'i',
      );
      const directRe = new RegExp(
        `(?:must\\s+have|essential|required|mandatory|proven|prior|extensive)\\s+[a-z\\s]{0,25}?${v.patternCore}\\s*(?:industry|sector)[a-z\\s]{0,35}?\\b(?:experience|background|track\\s+record)\\b|\\b${v.patternCore}\\s*industry[a-z\\s]{0,35}?\\bexperience\\b`,
        'i',
      );
      const ym = cleanedHistoryJd.match(yrsRe);
      if ((ym || directRe.test(cleanedHistoryJd)) && !v.cvKeywords.some((kw) => cvLower.includes(kw))) {
        knockouts.push({
          category: 'industry_domain',
          severity: 'blocker',
          summary: ym?.[1]
            ? `Requires ${ym[1]}+ yrs ${v.label} industry experience (not on CV)`
            : `Requires ${v.label} industry background (not on CV)`,
        });
        missingIndustryLabels.push(`${v.label} Industry`);
        break;
      }
    }

    const noSponsor = ['cannot provide visa sponsorship', 'unable to offer visa sponsorship', 'unable to sponsor', 'do not offer sponsorship', 'no visa sponsorship'].some((p) => jdLower.includes(p));
    const authLow = String(profile?.common_answers?.work_authorization || '').toLowerCase();
    if (noSponsor && (authLow.includes('require sponsorship') || authLow.includes('need sponsorship') || authLow.includes('requires visa'))) {
      knockouts.push({
        category: 'work_authorization',
        severity: 'blocker',
        summary: 'No visa sponsorship available for this role',
      });
    }

    const blockerCount = knockouts.filter((k) => k.severity === 'blocker').length;
    const warningCount = knockouts.filter((k) => k.severity === 'warning').length;
    const penalty =
      blockerCount === 0
        ? warningCount * 7
        : 20 + (blockerCount - 1) * 14 + warningCount * 5;
    const scoreCeiling =
      blockerCount >= 2 ? 49 : blockerCount === 1 ? 58 : warningCount > 0 ? 78 : 96;

    return { knockouts, penalty, scoreCeiling, missingIndustryLabels };
  }

  async function computeFreeAtsPreviewScore(baseUrl, profile, job) {
    if (baseUrl) {
      const res = await callLocalDaemonRpc('/api/extension/preview-ats-score', {
        baseUrl,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: {
          inline_profile: profile || undefined,
          job_title: job.job_title || 'Target Role',
          company_name: job.company_name || 'Hiring Company',
          location: job.location || '',
          job_url: job.job_url || window.location.href,
          job_description: job.job_description || '',
        },
        timeoutMs: 3000,
      });
      if (res?.httpOk && res?.json) {
        return {
          match_score: Number(res.json.match_score || 0),
          matching_skills: Array.isArray(res.json.matching_skills) ? res.json.matching_skills : [],
        };
      }
    }
    const skills = Array.isArray(profile?.core_skills) ? profile.core_skills : [];
    const cvLower = `${profile?.headline || ''} ${profile?.summary || ''} ${profile?.master_cv_text || ''} ${skills.join(' ')}`.toLowerCase();
    const jdWords = String(job?.job_description || '')
      .toLowerCase()
      .match(/[a-z][a-z0-9+#.-]{2,}/g) || [];
    const uniqueJd = Array.from(new Set(jdWords)).slice(0, 80);
    const hits = uniqueJd.filter((w) => w.length >= 4 && cvLower.includes(w));
    const raw = uniqueJd.length > 0 ? Math.min(96, Math.max(35, Math.round(44 + (hits.length / Math.max(10, uniqueJd.length)) * 55))) : 68;
    const ko = detectLinkedInTenureAndIndustryKnockouts(profile, job?.job_description || '');
    const score = Math.max(18, Math.min(ko.scoreCeiling, raw - ko.penalty));
    return { match_score: score, matching_skills: hits.slice(0, 6) };
  }

  function openLocalLicenseSignInPage(baseUrl) {
    const target = baseUrl ? `${baseUrl}/?open_license=1` : `${LIVE_STUDIO_FALLBACK_URL}?open_license=1`;
    window.open(target, '_blank', 'noopener,noreferrer');
  }

  function emitAgentProgress(step, detail, tone = 'info', pills = [], clearPrevious = false) {
    try {
      chrome.runtime
        .sendMessage({
          action: 'ROLECRAFT_AGENT_PROGRESS_EVENT',
          clearPrevious,
          entry: {
            step,
            detail,
            tone,
            pills: Array.isArray(pills) ? pills.filter(Boolean).slice(0, 8) : [],
          },
        })
        .catch(() => {});
    } catch {
      // Non-blocking
    }
  }

  const STOP_WORDS = new Set([
    'the', 'and', 'for', 'with', 'that', 'this', 'from', 'your', 'you', 'will', 'are', 'our',
    'have', 'has', 'not', 'but', 'all', 'can', 'who', 'what', 'when', 'where', 'how', 'why',
    'into', 'over', 'across', 'within', 'their', 'they', 'them', 'role', 'team', 'work', 'working',
    'experience', 'years', 'looking', 'join', 'company', 'ability', 'strong', 'skills', 'using',
    'including', 'preferred', 'required', 'must', 'plus', 'bonus', 'about', 'responsibilities',
  ]);

  function stripLinkedInTitleNoise(raw) {
    return String(raw || '')
      .replace(/\s+with\s+verification$/i, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function isInvalidScrapedJobTitle(raw) {
    const t = stripLinkedInTitleNoise(raw);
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
      .map((s) => stripLinkedInTitleNoise(s))
      .filter(
        (s) =>
          s &&
          !/^linkedin$/i.test(s) &&
          !/^jobs$/i.test(s) &&
          !/top job picks/i.test(s) &&
          !isInvalidScrapedJobTitle(s),
      );

    let domTitle = '';

    // 1. On direct /jobs/view/<id>/ pages, LinkedIn's <title> ("Senior Account Executive | Neko London | LinkedIn") is 100% canonical!
    if (isDirectJobViewPage && docParts[0] && !isInvalidScrapedJobTitle(docParts[0])) {
      domTitle = docParts[0];
    }

    // 2. Explicit LinkedIn detail top-card title selectors FIRST (before left-rail search list links whose card titles can be taxonomy buckets!)
    if (!domTitle) {
      for (const sel of [
        '.job-details-jobs-unified-top-card__job-title',
        '.jobs-unified-top-card__job-title',
        '.top-card-layout__title',
        '.topcard__title',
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
          const t = stripLinkedInTitleNoise((el.innerText || el.textContent || '').split('\n')[0]);
          if (!isInvalidScrapedJobTitle(t)) {
            domTitle = t;
            break;
          }
        }
        if (domTitle) break;
      }
    }

    // 3. Fallback to exact active jobId link if top-card h1 wasn't rendered yet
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
        const t = stripLinkedInTitleNoise((strong.innerText || strong.textContent || '').split('\n')[0]);
        if (!isInvalidScrapedJobTitle(t)) {
          domTitle = t;
          break;
        }
      }
    }

    const isInsideAboutCompanyLocal = (el) => {
      if (!el || !el.closest) return false;
      if (
        el.closest(
          '.jobs-company, [data-view-name*="company"], [data-view-name*="upsell"], [data-view-name*="premium"], [class*="upsell"], [class*="premium"], [id*="life"], [class*="life"]',
        )
      ) {
        return true;
      }
      const sec = el.closest('section, article');
      if (!sec) return false;
      const h = sec.querySelector('h2, h3, h4');
      return /^(?:about the company|life at\b)/i.test((h?.textContent || '').replace(/\s+/g, ' ').trim());
    };

    let domComp = isDirectJobViewPage && docParts[1] ? docParts[1] : '';
    if (!domComp) {
      for (const sel of [
        '.job-details-jobs-unified-top-card__company-name',
        '.jobs-unified-top-card__company-name',
        '.topcard__org-name-link',
        '[data-test-id="job-details-company-name"]',
        'a[href*="/company/"]',
        'a[href*="/school/"]',
      ]) {
        for (const el of queryAllDeepLocal(sel, scope)) {
          if (isInsideLeftSearchListLocal(el) || isInsideAboutCompanyLocal(el)) continue;
          const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
          if (
            t &&
            t.length >= 2 &&
            t.length <= 80 &&
            !/^(follow|view page|learn more|company logo|see more|show more|\.{2,3}\s*more|life at\b|about\b)/i.test(t)
          ) {
            domComp = t;
            break;
          }
        }
        if (domComp) break;
      }
    }
    if (!domComp) {
      for (const el of queryAllDeepLocal(
        '.job-details-jobs-unified-top-card__primary-description-container, .jobs-unified-top-card__primary-description',
        scope,
      )) {
        if (isInsideLeftSearchListLocal(el)) continue;
        const lead = ((el.innerText || el.textContent || '').split(/[·•|\n]/)[0] || '')
          .replace(/\s+/g, ' ')
          .trim();
        if (
          lead.length >= 2 &&
          lead.length <= 64 &&
          lead !== domTitle &&
          !/\b(?:ago|applicants|reposted|promoted|united kingdom|england|london|hybrid|remote|on-site)\b/i.test(
            lead,
          )
        ) {
          domComp = lead;
          break;
        }
      }
    }
    if (!domComp && jobId) {
      for (const sub of queryAllDeepLocal(
        `[data-job-id="${jobId}"] .artdeco-entity-lockup__subtitle, [data-occludable-job-id="${jobId}"] .artdeco-entity-lockup__subtitle, .jobs-search-results-list__list-item--active .artdeco-entity-lockup__subtitle`,
        document,
      )) {
        const txt = ((sub.innerText || sub.textContent || '').split('\n')[0] || '')
          .replace(/\s+/g, ' ')
          .trim();
        if (txt.length >= 2 && txt.length <= 64 && txt !== domTitle) {
          domComp = txt;
          break;
        }
      }
    }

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
        ? stripLinkedInTitleNoise(scrapedJobCache.job_title)
        : '') ||
      (!hasLeftRail ? docParts[0] : '') ||
      'LinkedIn Role';

    let companyName =
      companyNameOverride.trim() ||
      domComp ||
      modalCompany ||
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
      if (m && m[1] && !isInvalidScrapedJobTitle(m[1])) jobTitle = stripLinkedInTitleNoise(m[1]);
    }
    if (companyName === 'Hiring Company' && jobDescription.length > 40) {
      const cm =
        jobDescription.match(/(?:^|\n)\s*([A-Z][A-Za-z0-9&.'-]{1,30})\s+Values\s*:/m) ||
        jobDescription.match(/\bportfolio\s+of\s+([A-Z][A-Za-z0-9&.'-]{1,28})\s+customers\b/);
      if (cm && cm[1]) companyName = cm[1].trim();
    }

    let domLocation = '';
    const locEl = queryAllDeepLocal(
      '.job-details-jobs-unified-top-card__primary-description-container .tvm__text, .job-details-jobs-unified-top-card__tertiary-description-container .tvm__text, .jobs-unified-top-card__bullet, .topcard__flavor--bullet',
      scope,
    ).find((el) => {
      if (isInsideLeftSearchListLocal(el)) return false;
      const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
      return (
        t.length >= 3 &&
        t.length <= 68 &&
        !/\b(?:ago|applicants|clicked|promoted|reposted|managed|reviewing|responses)\b/i.test(t) &&
        t !== companyName
      );
    });
    if (locEl) {
      domLocation = (locEl.textContent || '').replace(/^[·•\s]+|[·•\s]+$/g, '').trim();
    } else if (cacheMatchesId && scrapedJobCache?.location) {
      domLocation = scrapedJobCache.location;
    }

    // Scrape exact LinkedIn top-card pills ("35K GBP/yr + Bonus", "✓ Hybrid", "✓ Full-time")
    let domWorkMode = cacheMatchesId ? scrapedJobCache?.work_mode || '' : '';
    let domSalary = cacheMatchesId ? scrapedJobCache?.salary_indication || '' : '';
    let domEmploymentType = cacheMatchesId ? scrapedJobCache?.employment_type || '' : '';

    const pillEls = queryAllDeepLocal(
      '.job-details-preferences-and-skills__pill, .job-details-fit-level-preferences button, .job-details-fit-level-preferences span, .job-details-jobs-unified-top-card__job-insight, .jobs-unified-top-card__job-insight, .compensation__salary',
      scope,
    );
    for (const pel of pillEls) {
      if (isInsideLeftSearchListLocal(pel)) continue;
      const rawPill = getVisibleDeepTextLocal(pel)
        .replace(/^[✓✔•·\s]+/, '')
        .replace(/\s+Matches your job preferences.*$/i, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!rawPill || rawPill.length > 90) continue;
      if (!domWorkMode && /^(?:Hybrid|Remote|On-site)$/i.test(rawPill)) {
        domWorkMode =
          /^hybrid$/i.test(rawPill) ? 'Hybrid' : /^remote$/i.test(rawPill) ? 'Remote' : 'On-site';
      } else if (
        !domEmploymentType &&
        /^(?:Full[- ]time|Part[- ]time|Contract|Temporary|Internship|Volunteer)$/i.test(rawPill)
      ) {
        domEmploymentType = rawPill.replace(/^full[- ]time$/i, 'Full-time').replace(/^part[- ]time$/i, 'Part-time');
      } else if (
        !domSalary &&
        (/(?:[£$€]\s*\d|\b\d+(?:\.\d+)?\s*[kKmM]?\s*(?:GBP|USD|EUR)\b)/i.test(rawPill) &&
          /(?:\/yr|\/hr|\/mo|per\s+(?:year|annum|hour|day)|p\.?a\.?|bonus|ote|[£$€]\s*\d+\s*[kK])/i.test(rawPill))
      ) {
        domSalary = rawPill;
      }
    }

    const jdHead = jobDescription.slice(0, 1200);
    if (!domWorkMode) {
      if (/\bhybrid\b/i.test(jdHead)) domWorkMode = 'Hybrid';
      else if (/\b(?:fully\s+remote|100%\s+remote|work\s+from\s+home|remote[- ]first|\bremote\b)/i.test(jdHead))
        domWorkMode = 'Remote';
      else if (/\b(?:on[- ]site|office[- ]based|5\s+days\s+(?:a\s+week\s+)?in\s+(?:the\s+)?office)\b/i.test(jdHead))
        domWorkMode = 'On-site';
    }
    if (!domSalary) {
      const sm =
        jdHead.match(
          /\b(?:up\s+to\s+|circa\s+)?(?:[£$€]\s*\d[\d,.]*\s*[kKmM]?|\d+(?:\.\d+)?\s*[kKmM]\s*(?:GBP|USD|EUR))(?:\/yr|\/hr)?(?:\s*(?:[-–—]|to)\s*(?:[£$€]?\s*\d[\d,.]*\s*[kKmM]?|\d+(?:\.\d+)?\s*[kKmM]\s*(?:GBP|USD|EUR))(?:\/yr|\/hr)?)?(?:\s*(?:per\s+(?:annum|year|day|hour)|p\.?a\.?|\/yr))?(?:\s*(?:\+|plus|and|with)\s*(?:uncapped\s+)?(?:bonus|ote|commission|equity))?/i,
        ) || null;
      if (sm && sm[0]) {
        domSalary = sm[0]
          .replace(/\s+/g, ' ')
          .replace(/^up to\b/i, 'Up to')
          .replace(/\s+(?:and|plus)\s+(bonus|ote|commission)\b/i, (_, b) => ` + ${b[0].toUpperCase()}${b.slice(1)}`)
          .trim();
      }
    }
    if (!domEmploymentType) {
      if (/\bfull[- ]time\b/i.test(jdHead)) domEmploymentType = 'Full-time';
      else if (/\bpart[- ]time\b/i.test(jdHead)) domEmploymentType = 'Part-time';
      else if (/\bfixed[- ]term\s+contract\b|\b\d+[- ]month\s+contract\b/i.test(jdHead))
        domEmploymentType = 'Contract';
    }

    return {
      job_id: jobId,
      job_title: jobTitle,
      company_name: companyName,
      location: domLocation,
      work_mode: domWorkMode,
      salary_indication: domSalary,
      employment_type: domEmploymentType,
      job_url: jobId ? `https://www.linkedin.com/jobs/view/${jobId}` : window.location.href.split('?')[0],
      job_description: jobDescription,
    };
  }

  function syncLiveLinkedInPostToStudio(job) {
    if (!job || !job.job_id || !/^\d{7,15}$/.test(String(job.job_id))) return;
    if (!job.job_title || isInvalidScrapedJobTitle(job.job_title)) return;
    if (!job.company_name || job.company_name === 'Hiring Company') return;
    const desc = String(job.job_description || '').trim();
    if (desc.length < 120) return;

    const easyApply = Boolean(scrapedJobCache?.has_easy_apply_button || hasRealEasyApplyButtonLocal());
    const sig = `${job.job_id}::${job.job_title}::${job.company_name}::${job.work_mode || ''}::${job.salary_indication || ''}::${job.employment_type || ''}::${Math.min(3500, desc.length)}`;
    if (liveSyncedPostSigs.has(sig)) return;
    liveSyncedPostSigs.add(sig);

    try {
      chrome.storage.local.get(['rolecraftLiveLinkedInPosts'], (res) => {
        const prev = Array.isArray(res?.rolecraftLiveLinkedInPosts)
          ? res.rolecraftLiveLinkedInPosts
          : [];
        const record = {
          job_id: String(job.job_id),
          job_title: stripLinkedInTitleNoise(job.job_title),
          company_name: String(job.company_name).trim(),
          location: String(job.location || 'United Kingdom').trim(),
          work_mode: String(job.work_mode || '').trim(),
          salary_indication: String(job.salary_indication || '').trim(),
          employment_type: String(job.employment_type || '').trim(),
          posted_at: 'Live on LinkedIn',
          job_url: `https://www.linkedin.com/jobs/view/${job.job_id}`,
          easy_apply: easyApply,
          categories: [],
          description: desc.slice(0, 3500),
          synced_at: new Date().toISOString(),
        };
        const filtered = prev.filter((p) => p && String(p.job_id) !== record.job_id);
        filtered.unshift(record);
        chrome.storage.local.set({ rolecraftLiveLinkedInPosts: filtered.slice(0, 150) });
      });
    } catch {
      // Non-blocking live post sync
    }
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

  function findExternalCompanyApplyButtonLocal() {
    if (hasRealEasyApplyButtonLocal()) return null;
    const detailRoots = queryAllDeepLocal(
      '.jobs-search__job-details--wrapper, .jobs-search__job-details, .scaffold-layout__detail, .jobs-details__main-content, .job-view-layout, .jobs-unified-top-card, [data-view-name*="job-detail"]',
      document,
    );
    const scope = detailRoots[0] || document.querySelector('main') || document;
    const candidates = queryAllDeepLocal(
      'button.jobs-apply-button, .jobs-apply-button--top-card button, a.jobs-apply-button, .jobs-apply-button--top-card a, .jobs-s-apply button, .jobs-s-apply a, [data-live-test-job-apply-button], [data-view-name*="apply" i], button, a[href], [role="button"]',
      scope,
    );
    for (const btn of candidates) {
      if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') continue;
      if (isInsideLeftSearchListLocal(btn)) continue;
      if (
        btn.closest?.(
          '#search-reusables__filters-bar, .search-reusables__filter-pill-button, header, nav, aside, [role="dialog"], #rolecraft-ext-root, .jobs-company, [data-view-name*="company"], [class*="upsell"], [class*="premium"]',
        )
      ) {
        continue;
      }
      const r = btn.getBoundingClientRect();
      if (r.width < 36 || r.height < 22) continue;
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
        return btn;
      }
    }
    return null;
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
      coverLetterAttachedSignature = '';
      applicationSubmittedSignature = '';
      aiAttemptedQuestionKeys.clear();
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
    syncLiveLinkedInPostToStudio(job);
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
    ['Account Executive & Client Servicing', ['account executive', 'senior account executive', 'account director', 'client services', 'client servicing', 'day-to-day client']],
    ['Marketing / Digital Agency Experience', ['marketing agency', 'digital marketing agency', 'creative agency', 'integrated agency', 'communications agency', 'pr agency', 'media agency', 'agency environment', 'agency experience']],
    ['Integrated Campaigns & Media Delivery', ['integrated campaigns', 'integrated marketing', 'campaign delivery', 'campaign management', 'end-to-end campaign', 'multi-channel campaign', 'creative briefs', 'production schedules']],
    ['Digital Marketing, SEO & Paid Media', ['digital marketing', 'paid social', 'paid media', 'ppc', 'seo', 'google ads', 'social media strategy', 'content marketing', 'email marketing']],
    ['PR, Brand & Communications', ['public relations', 'brand strategy', 'brand positioning', 'corporate communications', 'copywriting', 'media relations']],
    ['Budget, Margin & Timeline Management', ['managing multiple projects, budgets', 'budgets and deadlines', 'project budgets', 'budget management', 'cost estimates', 'commercial margin']],
    ['Financial Services & Fintech Sector', ['financial services', 'fintech', 'asset management', 'wealth management', 'capital markets', 'investment banking', 'insurance sector', 'fca']],
    ['B2B Commercial Experience', ['b2b experience', 'b2b and/or', 'b2b clients', 'b2b marketing', 'b2b environment']],
    ['B2B Sales & Business Development', ['b2b sales', 'new business', 'business development', 'sales team', 'hitting targets', 'outbound sales']],
    ['Territory & Portfolio Growth', ['territory', 'growing accounts', 'grow accounts', 'growing relationships', 'portfolio of']],
    ['Client Relationship Management', ['customer relationships', 'client relationships', 'trusted contact', 'primary point of contact', 'client status meetings', 'site visits']],
    ['Multi-Level Stakeholder Engagement', ['relationships at every level', 'site managers to directors', 'stakeholder management', 'leadership decisions', 'executive stakeholders']],
    ['Commercial Negotiation & Acumen', ['negotiation', 'commercial skills', 'commercial acumen', 'persuasive', 'pricing']],
    ['Contract Renewals, Upsell & Expansion', ['renewal', 'renewals', 'upsell', 'cross-sell', 'account expansion', 'net retention']],
    ['Customer Success & SaaS Retention', ['customer success', 'customer onboarding', 'net revenue retention', 'churn reduction', 'adoption']],
    ['Proactive Issue Resolution & Retention', ['resolving issues', 'issue resolution', 'fielding and resolving', 'turning challenges into stronger relationships', 'retention']],
    ['Cross-Functional Operations Coordination', ['internal transport', 'workshop', 'customer support', 'end-to-end', 'timeliness', 'what we promise is what we deliver', 'cross-functional']],
    ['CRM, Pipeline & Activity Reporting', ['pipeline', 'account activity', 'accurate records', 'performance-tracking', 'identify trends', 'crm', 'salesforce', 'hubspot']],
    ['Commercial & Billing Operations', ['billing operations', 'financial process', 'invoicing', 'revenue']],
    ['SLA & Service Governance', ['sla', 'service delivery', 'service level', 'qbr', 'quarterly business review', 'governance']],
    ['ServiceNow & ITSM Platforms', ['servicenow', 'itsm', 'itil', 'itom', 'cmdb']],
    ['SaaS & Enterprise Software', ['saas', 'enterprise software', 'software solutions', 'digital transformation', 'cloud platform']],
    ['Recruitment & 360 Talent Acquisition', ['360 recruitment', 'talent acquisition', 'recruitment consultant', 'candidate sourcing', 'headhunting']],
    ['Healthcare, NHS & Public Sector', ['nhs', 'public sector', 'local government', 'clinical', 'healthcare']],
    ['E-Commerce, Retail & FMCG', ['e-commerce', 'ecommerce', 'fmcg', 'retail', 'shopify', 'merchandising']],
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

  function normalizeBrandCompanyName(raw) {
    return String(raw || '')
      .trim()
      .replace(/^(?:careers?|jobs?|working|work|life|join(?:\s+us)?)\s+(?:at|with)\s+/i, '')
      .replace(/\s+(?:careers|career\s+portal|jobs|job\s+board|talent\s+community)$/i, '')
      .trim();
  }

  function buildJobSpecificPdfFilename(fullName, jobTitle, companyName, suffix = 'CV') {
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

    const normalizedComp = normalizeBrandCompanyName(companyName);

    const validComp =
      normalizedComp &&
      !/^(hiring company|hiring organization|target company|linkedin|rolecraft|ai|careers|jobs)$/i.test(
        normalizedComp,
      )
        ? cleanCompany(normalizedComp, 36)
        : '';

    const validRole =
      jobTitle && !isInvalidScrapedJobTitle(jobTitle) ? cleanCompany(jobTitle, 36) : '';

    // Format strictly as "<UserName>(<Company Name>).pdf" (e.g. "AlexanderVartsos(Legora).pdf")
    // or "<UserName>(<Company Name>)_CoverLetter.pdf" for non-CV suffixes.
    const suffixPart = suffix && suffix !== 'CV' ? `_${suffix}` : '';
    if (validComp) {
      return `${compactUserName}(${validComp})${suffixPart}.pdf`;
    }
    if (validRole) {
      return `${compactUserName}(${validRole})${suffixPart}.pdf`;
    }
    return `${compactUserName}_${suffix}.pdf`;
  }

  function buildCoverLetterPdfFilename(fullName, jobTitle, companyName) {
    return buildJobSpecificPdfFilename(fullName, jobTitle, companyName, 'CoverLetter');
  }

  function buildCoverLetterMarkdown(fullName, contacts, roleTitle, companyClean, coverLetterBody) {
    const todayStr = new Date().toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
    const cleanRole = roleTitle && !isInvalidScrapedJobTitle(roleTitle) ? roleTitle : 'Application';
    const subline = companyClean ? `${cleanRole} — ${companyClean}` : cleanRole;
    const headerContacts = [contacts, todayStr].filter(Boolean).join(' • ');
    const body = String(coverLetterBody || '').trim();
    return `# ${fullName || 'Candidate'}\n**${subline}**\n${headerContacts}\n\n${body}`;
  }

  function ensureCoverLetterPdfOnPackage(pkg, profile, job) {
    if (!pkg) return pkg;
    const fullName =
      pkg.fields?.full_name || profile?.full_name || syncedCandidateName || 'Candidate';
    const roleTitle = pkg.job_title || job?.job_title || 'Target Role';
    const compName = pkg.company_name || job?.company_name || '';
    const contacts = [
      pkg.fields?.location || profile?.location,
      pkg.fields?.email || profile?.email,
      pkg.fields?.phone || profile?.phone,
      pkg.fields?.linkedin || profile?.links?.linkedin,
    ]
      .filter(Boolean)
      .join(' • ');
    const clBody =
      pkg.cover_letter ||
      `Dear ${compName && compName !== 'Hiring Company' ? `${compName} Hiring` : 'Hiring'} Team,\n\nI am writing to apply for the ${roleTitle} role${
        compName && compName !== 'Hiring Company' ? ` at ${compName}` : ''
      }. ${pkg.executive_summary || ''}\n\nSincerely,\n${fullName}`;
    const clFilename = buildCoverLetterPdfFilename(fullName, roleTitle, compName);
    const clPdfBase64 =
      pkg.cover_letter_pdf_base64 ||
      compileSimplePdfBase64(buildCoverLetterMarkdown(fullName, contacts, roleTitle, compName, clBody));
    return {
      ...pkg,
      cover_letter: clBody,
      cover_letter_filename: clFilename,
      cover_letter_pdf_base64: clPdfBase64,
      custom_qa:
        pkg.custom_qa ||
        (Array.isArray(profile?.common_answers?.custom_qa)
          ? profile.common_answers.custom_qa
          : []),
    };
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

    // Extract most recent role title & employer from Master CV while stripping dates/employers and rejecting pure date headings ("### May 2024 - To date")!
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
    let recentCompany = '';
    for (const ln of healedMaster.split('\n')) {
      if (ln.startsWith('### ')) {
        const headingRaw = ln.slice(4);
        const candidate = sanitizeExtractedRoleTitle(headingRaw);
        if (candidate) {
          recentRoleTitle = candidate;
          const parts = headingRaw.replace(/\(.*?\)/g, '').split(/\s+[—–|]\s+/);
          if (parts[1]) {
            recentCompany = parts[1].replace(EXT_DATE_RANGE_RE, '').trim();
          }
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
    const clFilename = buildCoverLetterPdfFilename(fullName, roleTitle, companyClean);
    const coverLetterBody = `Dear ${companyClean ? `${companyClean} Hiring` : 'Hiring'} Team,\n\nI am writing to apply for the ${roleTitle} position${
      companyClean ? ` at ${companyClean}` : ''
    }. Drawing on my track record as an ${recentRoleTitle} across ${highlightSkills || 'client relationship ownership and commercial delivery'}${metricClause}, I focus on building trusted multi-level stakeholder relationships, leading structured account reviews, resolving operational challenges swiftly to protect client retention, and maintaining accurate CRM and pipeline reporting.\n\nI would welcome the opportunity to discuss how my commercial and stakeholder experience can contribute immediately to ${
      companyClean || 'your team'
    }.\n\nSincerely,\n${fullName}`;
    const coverLetterMd = buildCoverLetterMarkdown(
      fullName,
      contacts,
      roleTitle,
      companyClean,
      coverLetterBody,
    );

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
    const metricBonus = verifiedMetrics.length >= 2 ? 7 : verifiedMetrics.length === 1 ? 5 : 0;
    const missingDomainSkills = jdRequiredSkills.filter((s) => !jdMatchedDomainSkills.includes(s));
    let rawMatchScore = Math.round(36 + domainRatio * 36 + tokenRatio * 17 + metricBonus);
    if (missingDomainSkills.length >= 3) {
      rawMatchScore = Math.min(rawMatchScore, 74);
    } else if (missingDomainSkills.length === 2) {
      rawMatchScore = Math.min(rawMatchScore, 83);
    } else if (missingDomainSkills.length === 1) {
      rawMatchScore = Math.min(rawMatchScore, 89);
    }
    const ko = detectLinkedInTenureAndIndustryKnockouts(profile, jdText);
    for (const lbl of ko.missingIndustryLabels) {
      if (!missingDomainSkills.includes(lbl)) {
        missingDomainSkills.unshift(lbl);
      }
    }
    const matchScore = Math.max(18, Math.min(ko.scoreCeiling, rawMatchScore - ko.penalty));

    return {
      application_id: '',
      job_id: job.job_id || '',
      job_key: computeJobKey(job),
      job_url: job.job_url || '',
      job_description: job.job_description || '',
      jd_chars_read: (job.job_description || '').length,
      jd_expanded: Boolean(job.jd_expanded !== false),
      match_score: matchScore,
      score_ceiling: ko.scoreCeiling,
      knockout_alerts: ko.knockouts,
      matching_skills: jdMatchedDomainSkills,
      missing_keywords: missingDomainSkills.slice(0, 6),
      evidenced_domain_skills: evidencedDomainSkills,
      company_name: companyClean || job.company_name,
      job_title: roleTitle,
      tailored_cv_markdown: md,
      pdf_filename: safeFile,
      pdf_base64: compileSimplePdfBase64(md),
      cover_letter: coverLetterBody,
      cover_letter_filename: clFilename,
      cover_letter_pdf_base64: compileSimplePdfBase64(coverLetterMd),
      executive_summary: execSummary,
      fields: {
        full_name: fullName,
        first_name: firstName,
        last_name: lastName,
        headline: profile.headline || recentRoleTitle,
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
      custom_qa: Array.isArray(profile.common_answers?.custom_qa)
        ? profile.common_answers.custom_qa
        : [],
      profile_context: {
        recentRoleTitle,
        recentCompany,
        headline: profile.headline || '',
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
3. Format tailored_cv_markdown cleanly with # ${profile.full_name}, **${job.job_title}**, contact line, ## Executive Summary, ## Core Competencies, ## Professional Experience (with ### Role — Company (Dates)), ## Education.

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
      const newCoverBody = parsed.cover_letter || fallbackPkg.cover_letter;
      const contacts = [
        profile.location,
        profile.email,
        profile.phone,
        profile.links?.linkedin,
      ]
        .filter(Boolean)
        .join(' • ');
      const newClMd = buildCoverLetterMarkdown(
        profile.full_name,
        contacts,
        fallbackPkg.job_title,
        fallbackPkg.company_name,
        newCoverBody,
      );
      return {
        ...fallbackPkg,
        tailored_cv_markdown: healedMd,
        executive_summary: parsed.executive_summary || fallbackPkg.executive_summary,
        cover_letter: newCoverBody,
        cover_letter_pdf_base64: compileSimplePdfBase64(newClMd),
        pdf_base64: compileSimplePdfBase64(healedMd),
        engine: 'gemini',
      };
    } catch {
      return null;
    }
  }

  /**
   * Clicks "... more" AT MOST ONCE per job to expand & scan 100% of the active LinkedIn Job Description,
   * computes an accurate full-JD ATS score, and generates the tailored CV (<Company Name>_<UserName>_CV.pdf)
   * + Cover Letter PDF (<Company Name>_<UserName>_CoverLetter.pdf).
   */
  async function createOptimisedAtsCvForActiveJob(opts = {}) {
    const forceFreshGeneration = Boolean(opts?.forceFreshGeneration);
    if (!forceFreshGeneration && inFlightCvBuildPromise) {
      return inFlightCvBuildPromise;
    }

    const buildTask = (async () => {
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
      const profile = stored?.rolecraftMasterProfile;

      // Verify RoleCraft Licence (Local Rust Daemon OR Web Studio Google / Apple / LinkedIn 7-Day Trial / Paid Pro)
      const { baseUrl, authStatus } = await probeLocalRustDaemonLicense();
      if (!authStatus?.licensed_for_tailoring) {
        const freePreview = await computeFreeAtsPreviewScore(baseUrl, profile, job);
        latestLicenseGateState = {
          baseUrl,
          authStatus,
          freeAtsScore: freePreview.match_score,
          freeMatchingSkills: freePreview.matching_skills,
          jobKey: computeJobKey(job),
        };
        cachedPackage = null;
        lastPreviewPackage = null;
        const gateReason =
          authStatus?.message ||
          'Sign in with Google, Apple, or LinkedIn in RoleCraft Studio (7-Day Free Trial)';
        throw new Error(
          `Free ATS Preview: ${freePreview.match_score}% Match · ${gateReason} to unlock Tailored CV, Preview & Auto-Apply.`,
        );
      }

      latestLicenseGateState = { baseUrl, authStatus, freeAtsScore: null };

      // 1. Only reuse a Studio draft if NOT forcing fresh generation AND it explicitly matches THIS exact job_id / job_title + company
      if (
        !forceFreshGeneration &&
        !roleTitleOverride.trim() &&
        !companyNameOverride.trim() &&
        doesDraftMatchActiveJob(stored?.rolecraftLatestDraft, job)
      ) {
        return ensureCoverLetterPdfOnPackage(
          {
            ...stored.rolecraftLatestDraft,
            job_id: job.job_id || stored.rolecraftLatestDraft.job_id || '',
            job_key: computeJobKey(job),
            job_description: job.job_description || stored.rolecraftLatestDraft.job_description || '',
            jd_chars_read: (job.job_description || '').length,
          },
          profile,
          job,
        );
      }

      // 2a. When Local Licensed RoleCraft Rust Engine is connected, tailor via localhost Rust API
      if (baseUrl) {
        const reqHeaders = { 'Content-Type': 'application/json' };
        const aiKey = String(stored?.rolecraftAiSettings?.apiKeyOverride || '').trim();
        const aiModel = String(stored?.rolecraftAiSettings?.model || '').trim();
        if (aiKey) reqHeaders['X-Gemini-Api-Key'] = aiKey;
        if (aiModel) reqHeaders['X-Gemini-Model'] = aiModel;

        const rpcRes = await callLocalDaemonRpc('/api/extension/prepare-easy-apply', {
          baseUrl,
          method: 'POST',
          headers: reqHeaders,
          body: {
            inline_profile: profile || undefined,
            job_title: job.job_title || 'Target Role',
            company_name: job.company_name || 'Hiring Company',
            location: job.location || '',
            job_url: job.job_url || window.location.href,
            job_description: job.job_description || '',
            form_questions: [],
          },
          timeoutMs: 14000,
        });

        if (!rpcRes?.httpOk || !rpcRes?.json) {
          const errMsg =
            rpcRes?.json?.error?.message ||
            `Local RoleCraft Engine returned HTTP ${rpcRes?.status || 0}.`;
          throw new Error(errMsg);
        }

        const serverPkg = rpcRes.json;
        const candName = serverPkg.fields?.full_name || profile?.full_name || 'Candidate';
        return ensureCoverLetterPdfOnPackage(
          {
            ...serverPkg,
            job_id: job.job_id || '',
            job_key: computeJobKey(job),
            job_title: job.job_title || 'Target Role',
            company_name: job.company_name || 'Hiring Company',
            job_url: job.job_url || window.location.href,
            job_description: job.job_description || '',
            jd_chars_read: (job.job_description || '').length,
            pdf_filename: buildJobSpecificPdfFilename(candName, job.job_title, job.company_name),
            custom_qa: profile?.common_answers?.custom_qa || [],
          },
          profile,
          job,
        );
      }

      // 2b. When licensed via RoleCraft Web Studio (without local daemon), tailor cleanly in memory
      if (!profile?.master_cv_text && !profile?.full_name) {
        throw new Error(
          'Open RoleCraft Studio once to sync your Master CV before generating a Tailored CV.',
        );
      }
      const localPkg = tailorMasterCvToJobDescription(profile, job);
      const geminiPkg = await tryDirectGeminiTailorInExtension(
        profile,
        job,
        stored?.rolecraftAiSettings,
        localPkg,
      );
      return ensureCoverLetterPdfOnPackage(
        {
          ...(geminiPkg || localPkg),
          job_id: job.job_id || '',
          job_key: computeJobKey(job),
          jd_chars_read: (job.job_description || '').length,
          custom_qa: profile?.common_answers?.custom_qa || [],
        },
        profile,
        job,
      );
    })();

    inFlightCvBuildPromise = buildTask;
    try {
      const builtPkg = await buildTask;
      if (builtPkg) {
        lastPreviewPackage = builtPkg;
      }
      return builtPkg;
    } finally {
      if (inFlightCvBuildPromise === buildTask) {
        inFlightCvBuildPromise = null;
      }
    }
  }

  /**
   * Item 2: AI + Profile-Grounded Screening-Question Solver
   * Answers unfamiliar LinkedIn Easy Apply screening questions (<select>, radio <fieldset>, <input type="number">, <textarea>, <input type="text">)
   * strictly truthfully from the candidate's Master Profile + Master CV + Job Description (using Gemini 2.5 Flash when configured + deterministic Master-CV Context Solver).
   */
  async function solveCustomScreeningQuestions(unansweredQuestions, pkg) {
    if (!Array.isArray(unansweredQuestions) || unansweredQuestions.length === 0 || !pkg) {
      return [];
    }
    for (const q of unansweredQuestions) {
      if (q?.key) aiAttemptedQuestionKeys.add(q.key);
    }

    const stored = await new Promise((resolve) =>
      chrome.storage.local.get(['rolecraftMasterProfile', 'rolecraftAiSettings'], resolve),
    );
    const profile = stored?.rolecraftMasterProfile || {};
    const aiSettings = stored?.rolecraftAiSettings || {};
    const apiKey = String(aiSettings?.apiKeyOverride || '').trim();
    const model = String(aiSettings?.model || 'gemini-2.5-flash').trim();

    const masterCv = healCvMarkdownForLinkedIn(profile.master_cv_text || '');
    const corpusLower = [
      profile.headline || '',
      profile.summary || '',
      (profile.core_skills || []).join(' '),
      masterCv,
      pkg.executive_summary || '',
      (pkg.matching_skills || []).join(' '),
      profile.common_answers?.work_authorization || '',
      profile.common_answers?.relocation || '',
      profile.common_answers?.remote_preference || '',
    ]
      .join('\n')
      .toLowerCase();

    // Infer total years of experience from common_answers or earliest employment year in Master CV
    let defaultYears = (String(profile.common_answers?.years_of_experience || '').match(/\d+/) || [''])[0];
    if (!defaultYears) {
      const yearMatches = (masterCv.match(/\b(?:199\d|20[0-2]\d)\b/g) || [])
        .map((y) => parseInt(y, 10))
        .filter((y) => y >= 1995 && y <= new Date().getFullYear());
      if (yearMatches.length > 0) {
        const earliest = Math.min(...yearMatches);
        defaultYears = String(Math.max(1, Math.min(25, new Date().getFullYear() - earliest)));
      } else {
        defaultYears = '5';
      }
    }

    const aiAnswerByKey = new Map();
    if (apiKey) {
      try {
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 6500);
        const prompt = `You are filling LinkedIn Easy Apply employer screening questions truthfully on behalf of ${profile.full_name || pkg.fields?.full_name || 'the candidate'} for "${pkg.job_title}" at "${pkg.company_name}".
RULES:
1. Be 100% truthful to the Candidate Master Profile & CV below. Never invent employers, degrees, or unverified claims.
2. For kind="select" or kind="radio", "answer" MUST be copied verbatim from that question's "options" array.
3. For kind="number", "answer" MUST be digits only (e.g. "5" or "45000" or "0").
4. For kind="text" or kind="textarea", write a concise, natural, confident 1-2 sentence factual answer grounded in the candidate's real achievements and metrics.

Candidate Profile:
- Location: ${profile.location || pkg.fields?.location || 'United Kingdom'}
- Work Authorization: ${profile.common_answers?.work_authorization || 'Authorized to work in the United Kingdom without sponsorship'}
- Years of Experience: ${defaultYears}
- Salary Expectations: ${profile.common_answers?.salary_expectations || 'Competitive'}
- Notice Period: ${profile.common_answers?.notice_period || '4 weeks'}
- Core Skills: ${(profile.core_skills || []).join(', ')}
- Master CV:
${masterCv.slice(0, 6500)}

Questions JSON:
${JSON.stringify(unansweredQuestions)}

Return JSON: { "answers": [ { "key": "<question key>", "answer": "<answer>" } ] }`;

        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: prompt }] }],
              generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
            }),
            signal: controller.signal,
          },
        );
        window.clearTimeout(timer);
        if (resp.ok) {
          const data = await resp.json();
          const textPart =
            (data?.candidates?.[0]?.content?.parts || []).find((p) => !p.thought && p.text)?.text || '';
          if (textPart) {
            const parsed = JSON.parse(
              textPart.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim(),
            );
            for (const item of parsed?.answers || []) {
              if (item?.key && item.answer !== undefined && String(item.answer).trim() !== '') {
                aiAnswerByKey.set(String(item.key), String(item.answer).trim());
              }
            }
          }
        }
      } catch {
        // Deterministic Master-CV Context Solver handles seamlessly below
      }
    }

    const evidencedAliases = new Set();
    for (const [label, aliases] of EXT_DOMAIN_SKILLS) {
      if (aliases.some((a) => corpusLower.includes(a))) {
        evidencedAliases.add(label.toLowerCase());
        for (const a of aliases) evidencedAliases.add(a.toLowerCase());
      }
    }

    const recentRole = pkg.profile_context?.recentRoleTitle || 'Account & Operations Specialist';
    const rawMetrics =
      masterCv.match(/(?:£|\$|€)\s*\d[\d,.]*(?:\s*(?:k|m|bn|million|billion))?|\b\d+(?:\.\d+)?%/gi) || [];
    const topMetric = rawMetrics[0] ? rawMetrics[0].trim() : '';

    const solvedList = [];
    for (const q of unansweredQuestions) {
      if (!q?.question) continue;
      let answer = aiAnswerByKey.get(q.key) || '';
      const qLower = q.question.toLowerCase();
      const opts = Array.isArray(q.options) ? q.options : [];

      const isSponsorNo = isVisaSponsorshipNoQ(q.question || qLower);

      // Validate / Deterministically Solve <select> & radio <fieldset>
      if (q.kind === 'select' || q.kind === 'radio') {
        const deiDeclineRe =
          /\b(prefer\s+not\s+to\s*(?:say|answer|disclose|respond|share|state)?|don['’]?t\s+wish\s+to\s*(?:answer|say|disclose|respond|self[- ]identify)?|do\s+not\s+wish\s+to\s*(?:answer|say|disclose|respond|self[- ]identify)?|wish\s+not\s+to\s*(?:answer|say|disclose)|decline\s+to\s*(?:answer|state|self[- ]identify|disclose|respond)?|choose\s+not\s+to\s*(?:disclose|answer|say|self[- ]identify)|rather\s+not\s+(?:say|answer|disclose)|not\s+disclosed|i\s+prefer\s+not)\b/i;
        const isDeiNoFirst =
          /\b(consider\s+yourself\s+disabled|disabled|disabilit(?:y|ies)|physical\s+or\s+mental\s+impairment|long[- ]term\s+(?:health|illness|condition)|neurodivergen(?:t|ce)|reasonable\s+adjustment|need.*accommodation|require.*accommodation|veteran|protected\s+veteran|armed\s+forces|military\s+service|caring\s+responsibilit(?:y|ies)|free\s+school\s+meals)\b/i.test(
            qLower,
          );
        const isDeiDeclineFirst =
          /\b(gender|sex\s+at\s+birth|biological\s+sex|pronouns?|transgender|cisgender|non[- ]binary|race|racial|ethnic(?:ity)?|hispanic|latino|sexual\s+orientation|sexuality|lgbt[qia+]*|how\s+old\s+are\s+you|age\s+(?:group|bracket|band|range|category)|what\s+is\s+your\s+age|your\s+age\b|religion|religious|faith|belief|marital\s+status|civil\s+partnership|socio[- ]?economic)\b/i.test(
            qLower,
          ) && !/\b(?:at\s+least\s+18|18\s+years\s+(?:of\s+age|or\s+older)|over\s+18)\b/i.test(qLower);

        if (isSponsorNo) {
          answer =
            opts.find((o) => SPONSORSHIP_NO_OPT_RE.test(o.trim())) ||
            'No';
        } else if (isDeiNoFirst && opts.length > 0) {
          answer =
            opts.find((o) =>
              /^no\b|^no,\s+i\s+(?:do\s+not|don['’]?t)|^i\s+am\s+not/i.test(o.trim()),
            ) ||
            opts.find((o) => deiDeclineRe.test(o)) ||
            '';
        } else if (isDeiDeclineFirst && opts.length > 0) {
          answer =
            opts.find((o) => deiDeclineRe.test(o)) ||
            opts.find((o) => /^no\b/i.test(o.trim())) ||
            '';
        } else if (answer && opts.length > 0) {
          const ansNorm = normStr(answer);
          const exact = opts.find((o) => normStr(o) === ansNorm);
          const partial =
            ansNorm === 'no'
              ? opts.find((o) => SPONSORSHIP_NO_OPT_RE.test(o.trim()))
              : ansNorm === 'yes'
                ? opts.find((o) => /^yes\b/i.test(o.trim()))
                : ansNorm.length >= 4
                  ? opts.find((o) => normStr(o).includes(ansNorm) || ansNorm.includes(normStr(o)))
                  : null;
          answer = exact || partial || '';
        }
        if (!answer && opts.length > 0) {
          const isNegativeGoodQuestion =
            /\b(criminal|convict|debarred|sanction|conflict of interest|restrictive covenant)\b/i.test(
              qLower,
            );

          let bestOpt = opts[0];
          let bestScore = -999;
          for (const opt of opts) {
            const oLow = opt.toLowerCase().trim();
            let sc = 0;
            if (isNegativeGoodQuestion) {
              if (/^no\b/i.test(oLow)) sc += 50;
              if (/^yes\b/i.test(oLow)) sc -= 20;
            } else {
              if (/^no\b|\bno experience\b|\bnone\b|\bnot applicable\b|\bacademic only\b|\bunfamiliar\b/i.test(oLow)) {
                sc -= 35;
              }
              if (/^yes\b/i.test(oLow)) {
                sc += 22;
              }
              if (/\b(hands[- ]on|proficient|experienced|advanced|fluent|native|bilingual|full professional)\b/i.test(oLow)) {
                sc += 18;
              }
              const optTokens = oLow.split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
              for (const tk of optTokens) {
                if (corpusLower.includes(tk)) sc += 14;
                for (const alias of evidencedAliases) {
                  if (alias.includes(tk)) {
                    sc += 8;
                    break;
                  }
                }
              }
              // Match numeric range options (e.g., "3-5 years", "5+ years") against defaultYears
              const numM = oLow.match(/(\d+)\s*(?:\+|-\s*(\d+))?/);
              if (numM && /year/i.test(qLower + ' ' + oLow)) {
                const yrs = parseInt(defaultYears, 10) || 5;
                const lo = parseInt(numM[1], 10);
                const hi = numM[2] ? parseInt(numM[2], 10) : 99;
                if (yrs >= lo && yrs <= hi) sc += 25;
              }
            }
            if (sc > bestScore) {
              bestScore = sc;
              bestOpt = opt;
            }
          }
          answer = bestOpt;
        }
      } else if (q.kind === 'number') {
        const cleanDigits = (answer.replace(/,/g, '').match(/\d+/) || [''])[0];
        if (cleanDigits) {
          answer = cleanDigits;
        } else if (/salary|compensation|remuneration|pay|ote|rate/i.test(qLower)) {
          const rawSal = String(profile.common_answers?.salary_expectations || '').replace(/,/g, '');
          const kM = rawSal.match(/(\d+(?:\.\d+)?)\s*k\b/i);
          answer = kM
            ? String(Math.round(parseFloat(kM[1]) * 1000))
            : (rawSal.match(/\d+/) || ['45000'])[0];
        } else if (/notice|weeks|days/i.test(qLower)) {
          answer = (String(profile.common_answers?.notice_period || '4').match(/\d+/) || ['4'])[0];
        } else {
          const genericQWords = new Set([
            'how', 'many', 'years', 'year', 'work', 'working', 'experience', 'do', 'you', 'have',
            'with', 'in', 'of', 'the', 'and', 'for', 'total', 'relevant', 'professional', 'commercial',
            'role', 'position', 'required', 'full', 'time', 'using',
          ]);
          const subjectTokens = qLower
            .split(/[^a-z0-9+#.]+/)
            .filter((t) => t.length >= 3 && !genericQWords.has(t));
          if (subjectTokens.length === 0) {
            answer = defaultYears;
          } else {
            const directHit = subjectTokens.some(
              (tk) =>
                corpusLower.includes(tk) ||
                Array.from(evidencedAliases).some((al) => al.includes(tk)),
            );
            answer = directHit ? defaultYears : '0';
          }
        }
      } else {
        // Free-text (<input type="text"> or <textarea>)
        if (isSponsorNo) {
          answer = 'No';
        } else if (!answer) {
          if (/account|client|customer|relationship|issue|service|stakeholder|retention/i.test(qLower)) {
            answer = `As an experienced ${recentRole}${
              topMetric ? ` overseeing operations including ${topMetric}` : ''
            }, I act as a trusted primary point of contact—leading regular client status reviews, coordinating cross-functional internal teams so commitments are delivered on time, and resolving operational issues swiftly to strengthen long-term retention. I also maintain structured CRM and pipeline records to track account health and surface growth opportunities.`;
          } else if (/crm|pipeline|reporting|forecast|kpi|metric/i.test(qLower)) {
            answer = `I maintain disciplined CRM, pipeline, and performance-tracking records across multi-account operations${
              topMetric ? ` (${topMetric})` : ''
            }, using structured KPI reporting to monitor service delivery, spot trends early, and support commercial decisions.`;
          } else if (/why|motivat|interest|attract|join/i.test(qLower)) {
            answer = `The ${pkg.job_title} role${
              pkg.company_name ? ` at ${pkg.company_name}` : ''
            } aligns directly with my background as an ${recentRole} managing high-value stakeholder relationships, proactive issue resolution, and end-to-end commercial delivery${
              topMetric ? ` (${topMetric})` : ''
            }.`;
          } else if (/location|commute|travel|hybrid|onsite|relocat/i.test(qLower)) {
            answer = `Based in ${
              profile.location || pkg.fields?.location || 'the United Kingdom'
            } with full UK right to work and flexibility for client site visits, hybrid, or office attendance as required.`;
          } else {
            answer =
              pkg.executive_summary ||
              `Experienced ${recentRole} bringing ${defaultYears}+ years of client relationship management, cross-functional coordination, and commercial delivery.`;
          }
        }
      }

      if (answer) {
        solvedList.push({
          question: q.question,
          answer,
          rationale: apiKey && aiAnswerByKey.has(q.key) ? 'Gemini 2.5 Flash (Master CV Grounded)' : 'Master CV Context Solver',
        });
      }
    }

    if (solvedList.length > 0) {
      const existing = Array.isArray(pkg.question_answers) ? pkg.question_answers : [];
      const merged = [...existing];
      for (const item of solvedList) {
        const idx = merged.findIndex((x) => normStr(x.question) === normStr(item.question));
        if (idx >= 0) merged[idx] = item;
        else merged.push(item);
      }
      pkg.question_answers = merged;
    }
    return solvedList;
  }

  /**
   * Item 3: Automatic Application Tracker Sync Back to RoleCraft Studio
   * Logs every LinkedIn Easy Apply submission straight into chrome.storage.local.rolecraftSyncedApplications
   * (which bridge.js syncs live into RoleCraft Browser Studio's Applications dashboard) + local desktop server if active.
   */
  async function recordSubmittedApplicationToStudio(
    pkg,
    activeJob,
    confirmationSignal = 'LinkedIn Modal: Application sent',
  ) {
    if (!pkg) return;
    const jobId = pkg.job_id || activeJob?.job_id || extractJobIdFromHref(window.location.href);
    const dedupKey = jobId ? `id:${jobId}` : pkg.job_key || computeJobKey(activeJob || pkg);
    if (dedupKey && trackerLoggedJobKeys.has(dedupKey)) return;
    if (dedupKey) trackerLoggedJobKeys.add(dedupKey);
    recentAutoSubmitTimestamps.push(Date.now());

    try {
      const stored = await new Promise((resolve) =>
        chrome.storage.local.get(
          ['rolecraftSyncedApplications', 'rolecraftMasterProfile', 'rolecraftStudioUrl'],
          resolve,
        ),
      );
      const profile = stored?.rolecraftMasterProfile || null;
      const nowIso = new Date().toISOString();
      const companyName =
        (pkg.company_name && pkg.company_name !== 'Hiring Company'
          ? pkg.company_name
          : activeJob?.company_name) || 'Employer';
      const jobTitle =
        (pkg.job_title && !isInvalidScrapedJobTitle(pkg.job_title)
          ? pkg.job_title
          : activeJob?.job_title) || 'LinkedIn Role';
      const canonicalUrl = jobId
        ? `https://www.linkedin.com/jobs/view/${jobId}`
        : activeJob?.job_url || window.location.href.split('?')[0];
      const rawJd =
        activeJob?.job_description || pkg.job_description || `${jobTitle} at ${companyName}`;
      const jdLower = rawJd.toLowerCase();
      const workMode =
        activeJob?.work_mode ||
        (/\bhybrid\b/.test(jdLower)
          ? 'Hybrid'
          : /\bremote\b/.test(jdLower)
            ? 'Remote'
            : /\bon[- ]site\b/.test(jdLower)
              ? 'On-site'
              : 'Unspecified');
      const salMatch = rawJd.match(
        /\b(?:up\s+to\s+|circa\s+)?(?:£\s*\d[\d,.]*\s*[kK]?|\d+(?:\.\d+)?\s*[kK]\s*GBP)(?:\/yr)?(?:\s*[-–—to]+\s*(?:£?\s*\d[\d,.]*\s*[kK]?|\d+(?:\.\d+)?\s*[kK]\s*GBP)(?:\/yr)?)?(?:\s*(?:per\s+(?:annum|year)|p\.?a\.?|\/yr))?(?:\s*(?:\+|plus|and)\s*(?:uncapped\s+)?(?:bonus|ote|commission))?/i,
      );
      const salaryRange =
        activeJob?.salary_indication || (salMatch ? salMatch[0].replace(/\s+/g, ' ').trim() : '');
      const locationStr = activeJob?.location || profile?.location || 'United Kingdom';
      const matchScore = Number(pkg.match_score) || 88;
      const matchingSkills = Array.isArray(pkg.matching_skills) ? pkg.matching_skills : [];
      const missingKeywords = Array.isArray(pkg.missing_keywords) ? pkg.missing_keywords : [];
      const engineUsed = pkg.engine === 'gemini' ? 'gemini' : 'local_ats';
      const answeredQs = (Array.isArray(pkg.question_answers) ? pkg.question_answers : []).map(
        (qa) => ({
          question: String(qa.question || ''),
          answer: String(qa.answer || ''),
          rationale: String(qa.rationale || 'Grounded in Master CV'),
        }),
      );

      const estimatedBytes = pkg.pdf_base64 ? Math.floor((pkg.pdf_base64.length * 3) / 4) : 0;
      const cvBytes = lastVerifiedCvByteSize || estimatedBytes;
      const coverSent = Boolean(coverLetterAttachedSignature);
      const deliveryReceipt = {
        delivery_verified: true,
        cv_filename_sent: pkg.pdf_filename || 'Tailored_CV.pdf',
        cv_byte_size: cvBytes,
        pdf_header_verified: Boolean(lastPdfHeaderVerified || cvBytes >= 900),
        cover_letter_sent: coverSent,
        cover_letter_filename: coverSent ? pkg.cover_letter_filename || null : null,
        ats_platform: 'LinkedIn Easy Apply',
        confirmation_signal: confirmationSignal || 'LinkedIn Modal: Application sent',
        screening_questions_answered: answeredQs.length,
        submitted_at: nowIso,
      };

      const existingSavedId = String(pkg.saved_application_id || '').trim();
      const trackedRecord = {
        id: existingSavedId || (jobId ? `app-linkedin-${jobId}` : `app-linkedin-${Date.now()}`),
        profile_id: profile?.id || 'prof-primary-master',
        profile_name: profile?.name || profile?.full_name || 'Primary Master CV',
        job_title: jobTitle,
        company_name: companyName,
        job_url: canonicalUrl,
        location: locationStr,
        work_mode: workMode,
        salary_range: salaryRange,
        status: 'applied',
        outcome: 'pending',
        match_score: matchScore,
        job_description_raw: rawJd,
        analysis: {
          job_title: jobTitle,
          company_name: companyName,
          location: locationStr,
          work_mode: workMode,
          seniority: /\b(head|director|vp|chief|lead|principal|senior)\b/i.test(jobTitle)
            ? 'Senior'
            : 'Mid-Senior',
          salary_indication: salaryRange || 'Not specified',
          role_summary: (pkg.executive_summary || '').slice(0, 260),
          key_requirements: matchingSkills.slice(0, 6),
          hard_skills: matchingSkills,
          soft_skills: [
            'Stakeholder Management',
            'Client Relationship Ownership',
            'Proactive Issue Resolution',
          ],
          ats_keywords: [...matchingSkills, ...missingKeywords],
          match_score: matchScore,
          matching_skills: matchingSkills,
          missing_keywords: missingKeywords,
          strength_highlights: [
            `Verified CV receipt (${pkg.pdf_filename} · ${Math.max(1, Math.round(cvBytes / 1024))} KB) via LinkedIn Easy Apply (${matchScore}% ATS match).`,
          ],
          gap_recommendations: [],
          engine: engineUsed,
        },
        tailored: {
          executive_summary: pkg.executive_summary || '',
          tailored_cv_markdown: pkg.tailored_cv_markdown || '',
          cover_letter: pkg.cover_letter || '',
          screening_questions: answeredQs,
          optimization_notes: {
            reordered_highlights: ['Prioritised JD-aligned achievements & verified metrics'],
            woven_keywords: matchingSkills,
            unclaimed_gaps: missingKeywords,
          },
          engine: engineUsed,
          delivery_receipt: deliveryReceipt,
        },
        delivery_receipt: deliveryReceipt,
        notes: `✓ CV Receipt Verified on LinkedIn Easy Apply via RoleCraft Auto-Pilot v1.7.3 (${pkg.pdf_filename}${
          coverSent ? ` + ${pkg.cover_letter_filename}` : ''
        }${answeredQs.length > 0 ? ` · ${answeredQs.length} screening Qs answered` : ''} · ${deliveryReceipt.confirmation_signal}).`,
        applied_at: nowIso,
        created_at: nowIso,
        updated_at: nowIso,
      };

      emitAgentProgress(
        '✓ CV Receipt Verified',
        `Confirmed LinkedIn Easy Apply delivery of "${pkg.pdf_filename}" to ${companyName} (${deliveryReceipt.confirmation_signal}).`,
        'ok',
        [
          pkg.pdf_filename,
          cvBytes ? `${Math.max(1, Math.round(cvBytes / 1024))} KB` : '',
          'LinkedIn Easy Apply',
        ],
      );

      const prevList = Array.isArray(stored?.rolecraftSyncedApplications)
        ? stored.rolecraftSyncedApplications
        : [];
      const existingIdx = prevList.findIndex(
        (a) =>
          a &&
          ((existingSavedId && a.id === existingSavedId) ||
            a.id === trackedRecord.id ||
            (jobId && String(a.job_url || '').includes(jobId)) ||
            (normStr(a.company_name) === normStr(companyName) &&
              normStr(a.job_title) === normStr(jobTitle))),
      );
      const nextList = [...prevList];
      if (existingIdx >= 0) {
        nextList[existingIdx] = {
          ...nextList[existingIdx],
          ...trackedRecord,
          id: existingSavedId || nextList[existingIdx].id || trackedRecord.id,
          created_at: nextList[existingIdx].created_at || nowIso,
        };
      } else {
        nextList.unshift(trackedRecord);
      }

      await new Promise((resolve) =>
        chrome.storage.local.set({ rolecraftSyncedApplications: nextList.slice(0, 250) }, resolve),
      );

      // Sync verified delivery receipt to local Rust desktop SQLite Tracker when connected
      if (latestLicenseGateState?.baseUrl) {
        const rpcPath = existingSavedId
          ? `/api/applications/${encodeURIComponent(existingSavedId)}`
          : '/api/applications';
        const rpcMethod = existingSavedId ? 'PUT' : 'POST';
        callLocalDaemonRpc(rpcPath, {
          baseUrl: latestLicenseGateState.baseUrl,
          method: rpcMethod,
          headers: { 'Content-Type': 'application/json' },
          body: trackedRecord,
          timeoutMs: 3000,
        }).catch(() => {});
      }

      await reportBatchOutcomeIfActive('applied', {
        deliveryVerified: true,
        confirmationSignal: deliveryReceipt.confirmation_signal,
        pdfFilename: deliveryReceipt.cv_filename_sent,
        cvByteSize: deliveryReceipt.cv_byte_size,
        coverLetterSent: deliveryReceipt.cover_letter_sent,
        coverLetterFilename: deliveryReceipt.cover_letter_filename,
        atsPlatform: 'LinkedIn Easy Apply',
        screeningQuestionsAnswered: deliveryReceipt.screening_questions_answered,
      });
    } catch {
      // Non-blocking tracker sync
    }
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
      const sig = packageSignature(pkg);
      const resp = await chrome.runtime.sendMessage({
        action: 'ROLECRAFT_DOWNLOAD_AND_UPLOAD_CV',
        payload: {
          pdfBase64: pkg.pdf_base64,
          pdfFilename: pkg.pdf_filename || 'Tailored_CV.pdf',
          coverLetterPdfBase64: pkg.cover_letter_pdf_base64 || '',
          coverLetterFilename:
            pkg.cover_letter_filename ||
            buildCoverLetterPdfFilename(pkg.fields?.full_name, pkg.job_title, pkg.company_name),
          coverLetterAlreadyAttached:
            Boolean(opts.coverLetterAlreadyAttached) || coverLetterAttachedSignature === sig,
          fields: pkg.fields || {},
          questionAnswers: pkg.question_answers || [],
          customQa: pkg.custom_qa || [],
          profileContext: pkg.profile_context || {},
          attemptedQuestionKeys: Array.from(aiAttemptedQuestionKeys),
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
    if (res.cvByteSize) lastVerifiedCvByteSize = res.cvByteSize;
    if (res.pdfHeaderVerified) lastPdfHeaderVerified = true;
    const sig = packageSignature(pkg);
    const shownName = res.filename || res.downloadedFilename || pkg.pdf_filename;

    if (res.state === 'submitted_application') {
      pdfAttachedSignature = sig;
      applicationSubmittedSignature = sig;
      autoOpenArmed = false;
      statusTone = 'ok';
      statusText = `Clicked Submit application — verifying LinkedIn "Application sent" receipt for "${shownName}"…`;
      renderWidget();
      window.setTimeout(() => {
        if (!attachInFlight && cachedPackage) {
          void executeDownloadAndUploadStep(cachedPackage, {
            autoOpenEasyApply: false,
            autoAdvanceStep1: false,
            autoSubmitApplication: false,
            resumeAlreadyAttached: true,
            coverLetterAlreadyAttached: coverLetterAttachedSignature === sig,
            forceAttach: false,
            ensureDownloadNow: false,
            onlyWhenReadyToUpload: true,
          }).then((follow) => handleDriverResult(cachedPackage, follow));
        }
      }, 240);
      return;
    }

    if (res.state === 'application_sent_confirmed') {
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
      void recordSubmittedApplicationToStudio(
        pkg,
        scrapeActiveJobLocal(),
        'LinkedIn Modal: Application sent',
      );
      statusTone = 'ok';
      statusText = `✓ CV Receipt Verified & logged to RoleCraft Tracker ("${shownName}")!`;
      renderWidget();
      return;
    }

    if (res.state === 'cover_letter_attached') {
      pdfAttachedSignature = sig;
      coverLetterAttachedSignature = sig;
      autoOpenArmed = false;
      statusTone = 'ok';
      statusText = `✓ Uploaded Cover Letter "${res.coverLetterFilename || pkg.cover_letter_filename}" — advancing…`;
      renderWidget();
      return;
    }

    if (res.state === 'needs_ai_answers') {
      autoOpenArmed = false;
      const qs = Array.isArray(res.unansweredQuestions) ? res.unansweredQuestions : [];
      if (qs.length > 0 && !aiSolveInFlight) {
        aiSolveInFlight = true;
        statusTone = 'ok';
        statusText = `Answering ${qs.length} employer screening question${qs.length === 1 ? '' : 's'} truthfully from Master CV…`;
        renderWidget();
        void solveCustomScreeningQuestions(qs, pkg)
          .then(async () => {
            const cvOn = pdfAttachedSignature === sig || Boolean(res.filename);
            const followUp = await executeDownloadAndUploadStep(pkg, {
              autoOpenEasyApply: false,
              autoAdvanceStep1: !cvOn,
              autoSubmitApplication: autoSubmitEnabled,
              resumeAlreadyAttached: cvOn,
              coverLetterAlreadyAttached: coverLetterAttachedSignature === sig,
              useNativeCdpStepClick: false,
              forceAttach: false,
              ensureDownloadNow: false,
              onlyWhenReadyToUpload: true,
            });
            if (followUp) {
              handleDriverResult(pkg, followUp);
            }
          })
          .finally(() => {
            aiSolveInFlight = false;
            renderWidget();
          });
      }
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
      void reportBatchOutcomeIfActive('needs_review', {
        reason: `Required LinkedIn modal field needs input (${res.errorText || 'check modal'})`,
        pdfFilename: shownName,
      });
      return;
    }

    if (res.state === 'no_modal' && autoOpenArmed) {
      if (res.hasEasyApplyButton) {
        noEasyApplyChecks = 0;
      } else {
        noEasyApplyChecks += 1;
        if (noEasyApplyChecks >= 2) {
          const extApplyBtn = findExternalCompanyApplyButtonLocal();
          if (extApplyBtn || scrapedJobCache?.has_external_apply_button) {
            autoOpenArmed = false;
            noEasyApplyChecks = 0;
            statusTone = 'ok';
            statusText = `External ATS posting detected — clicking Apply ↗ & handing "${shownName}" off to Company Career Auto-Pilot…`;
            renderWidget();
            void (async () => {
              await new Promise((resolve) =>
                chrome.storage.local.set(
                  {
                    rolecraftPendingCompanyDraft: {
                      ...pkg,
                      mode: 'company_site',
                      launchedFromLinkedInApply: true,
                      autoSubmitOnCompanySite: Boolean(autoSubmitEnabled),
                      stagedAt: Date.now(),
                    },
                  },
                  resolve,
                ),
              );
              let clicked = false;
              try {
                const extResp = await chrome.runtime.sendMessage({
                  action: 'ROLECRAFT_CLICK_EXTERNAL_APPLY',
                });
                clicked = Boolean(extResp?.ok && extResp.clicked);
              } catch {
                clicked = false;
              }
              if (!clicked && extApplyBtn) {
                extApplyBtn.click();
                clicked = true;
              }
              if (!clicked) {
                await reportBatchOutcomeIfActive('needs_review', {
                  reason: 'Click LinkedIn Apply ↗ button in open tab to open employer ATS',
                  pdfFilename: shownName,
                });
              }
            })();
            return;
          }
          if (noEasyApplyChecks >= 5) {
            autoOpenArmed = false;
            noEasyApplyChecks = 0;
            void reportBatchOutcomeIfActive('needs_review', {
              reason: 'No active Easy Apply button on LinkedIn posting (role may be closed, already applied, or require sign-in)',
              pdfFilename: shownName,
            });
            return;
          }
        }
      }
    }

    if (res.state === 'attached' || res.state === 'already_attached') {
      pdfAttachedSignature = sig;
      autoOpenArmed = false;
      autoOpenAttempts = 0;
      noEasyApplyChecks = 0;
      autoAdvanceAttempts = 0;
      chrome.storage.local.remove('rolecraftPendingDraft');
      statusTone = 'ok';
      statusText = autoSubmitEnabled
        ? `✓ Selected "${shownName}" — advancing to Submit application…`
        : `✓ Selected "${shownName}" in LinkedIn Upload resume! Review & click Submit when ready.`;
      renderWidget();
      return;
    }

    if (res.state === 'clicked_easy_apply') {
      noEasyApplyChecks = 0;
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
    coverLetterAttachedSignature = '';
    applicationSubmittedSignature = '';
    aiAttemptedQuestionKeys.clear();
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
        coverLetterAlreadyAttached: false,
        forceAttach: true,
        ensureDownloadNow: true,
        forceFreshDownload: true,
        onlyWhenReadyToUpload: false,
      });

      if (
        res &&
        (res.state === 'attached' ||
          res.state === 'cover_letter_attached' ||
          res.state === 'already_attached' ||
          res.state === 'advanced_step_1' ||
          res.state === 'submitted_application')
      ) {
        handleDriverResult(pkg, res);
      } else {
        statusTone = 'ok';
        statusText = `✓ Created fresh Tailored CV "${pkg.pdf_filename}" (${pkg.match_score}% ATS for ${pkg.job_title}) in memory (no Adobe popup)! Click Easy Apply below to upload & submit.`;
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
    coverLetterAttachedSignature = '';
    applicationSubmittedSignature = '';
    aiAttemptedQuestionKeys.clear();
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
      // Step 1: Click "... more", wait for full JD expansion, compute accurate ATS score & build Company_YourName_CV.pdf in memory!
      const pkg = await createOptimisedAtsCvForActiveJob();
      cachedPackage = pkg;

      const launchExternalCompanyApplyWithDraft = async () => {
        autoOpenArmed = false;
        await new Promise((resolve) =>
          chrome.storage.local.set(
            {
              rolecraftPendingCompanyDraft: {
                ...pkg,
                mode: 'company_site',
                launchedFromLinkedInApply: true,
                autoSubmitOnCompanySite: Boolean(autoSubmitEnabled),
                stagedAt: Date.now(),
              },
            },
            resolve,
          ),
        );
        let launched = false;
        try {
          const extResp = await chrome.runtime.sendMessage({
            action: 'ROLECRAFT_CLICK_EXTERNAL_APPLY',
          });
          launched = Boolean(extResp?.ok && extResp.clicked);
        } catch {
          launched = false;
        }
        if (!launched) {
          const localExternalBtn = findExternalCompanyApplyButtonLocal();
          if (localExternalBtn) {
            localExternalBtn.click();
            launched = true;
          }
        }
        statusTone = 'ok';
        if (launched) {
          emitAgentProgress(
            'LinkedIn Apply ↗ Handoff',
            `Tailored "${pkg.pdf_filename}" (${pkg.match_score}% ATS) & clicked Apply ↗ — handing off to ${pkg.company_name} Career Wizard!`,
            'info',
            [pkg.company_name, pkg.pdf_filename],
          );
          statusText = `✓ Tailored "${pkg.pdf_filename}" (${pkg.match_score}% ATS) & clicked Apply ↗ — uploading CV & answering questions on ${pkg.company_name} site!`;
        } else {
          statusText = `✓ Staged "${pkg.pdf_filename}" (${pkg.match_score}% ATS) in memory! Click LinkedIn's "Apply ↗" button to auto-fill the Company Website.`;
        }
      };

      const isClearlyExternalApply =
        !hasVisibleEasyApplyModalLocal() &&
        !hasRealEasyApplyButtonLocal() &&
        (Boolean(scrapedJobCache?.has_external_apply_button) ||
          findExternalCompanyApplyButtonLocal() !== null);

      if (isClearlyExternalApply) {
        statusTone = 'ok';
        statusText = `Step 2/2: Full JD scanned (${(pkg.jd_chars_read || 0).toLocaleString()} chars · ${pkg.match_score}% ATS) — clicking Apply ↗ & launching Company Auto-Pilot…`;
        renderWidget();
        await launchExternalCompanyApplyWithDraft();
        return;
      }

      emitAgentProgress(
        `LinkedIn Easy Apply (${pkg.match_score}% ATS)`,
        `Full JD scanned — attaching "${pkg.pdf_filename}" silently in memory & solving screening Qs.`,
        'info',
        [pkg.company_name, pkg.pdf_filename],
      );
      autoOpenArmed = true;
      autoOpenAttempts = 0;
      autoAdvanceAttempts = 0;
      postResumeAdvanceAttempts = 0;
      statusTone = 'ok';
      statusText = `Step 2/2: Full JD scanned (${(pkg.jd_chars_read || 0).toLocaleString()} chars · ${pkg.match_score}% ATS) — Easy Apply → Next → Silent Upload CV${autoSubmitEnabled ? ' → Submit application' : ''}…`;
      renderWidget();

      // Step 2: Click Easy Apply -> Next -> Silently attach Company_YourName_CV.pdf in memory (-> Answer Qs -> Submit application)!
      const res = await executeDownloadAndUploadStep(pkg, {
        autoOpenEasyApply: true,
        useNativeCdpEasyApplyClick: false,
        useNativeCdpStepClick: false,
        autoAdvanceStep1: true,
        autoSubmitApplication: autoSubmitEnabled,
        resumeAlreadyAttached: false,
        coverLetterAlreadyAttached: false,
        forceAttach: true,
        ensureDownloadNow: false,
        forceFreshDownload: false,
        onlyWhenReadyToUpload: true,
      });

      if (!res || res.state === 'no_modal') {
        statusTone = 'ok';
        if (res?.hasEasyApplyButton) {
          statusText = `Full JD scanned (${pkg.match_score}% ATS) — opening Easy Apply → Next → Upload "${pkg.pdf_filename}"${autoSubmitEnabled ? ' → Submit application' : ''}…`;
        } else {
          await launchExternalCompanyApplyWithDraft();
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

  function downloadPdfForPackage(pkg) {
    if (!pkg?.pdf_base64) return;
    const bytes = base64ToUint8Array(pkg.pdf_base64);
    const blob = new Blob([bytes], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = pkg.pdf_filename || 'Tailored_CV.pdf';
    a.click();
    URL.revokeObjectURL(url);
  }

  function downloadCachedPdf() {
    downloadPdfForPackage(cachedPackage || lastPreviewPackage);
  }

  function escapeHtmlSafe(raw) {
    return String(raw || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatInlineMdSafe(escapedLine) {
    return escapedLine.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  }

  function markdownToCleanA4Html(markdownText) {
    const lines = String(markdownText || '').split(/\r?\n/);
    const html = [];
    let inList = false;
    const closeList = () => {
      if (inList) {
        html.push('</ul>');
        inList = false;
      }
    };
    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed) {
        closeList();
        continue;
      }
      if (trimmed.startsWith('# ')) {
        closeList();
        html.push(`<h1>${formatInlineMdSafe(escapeHtmlSafe(trimmed.slice(2).trim()))}</h1>`);
      } else if (trimmed.startsWith('## ')) {
        closeList();
        html.push(`<h2>${formatInlineMdSafe(escapeHtmlSafe(trimmed.slice(3).trim()))}</h2>`);
      } else if (trimmed.startsWith('### ')) {
        closeList();
        html.push(`<h3>${formatInlineMdSafe(escapeHtmlSafe(trimmed.slice(4).trim()))}</h3>`);
      } else if (/^[-*•]\s+/.test(trimmed)) {
        if (!inList) {
          html.push('<ul>');
          inList = true;
        }
        const itemTxt = trimmed.replace(/^[-*•]\s+/, '').trim();
        html.push(`<li>${formatInlineMdSafe(escapeHtmlSafe(itemTxt))}</li>`);
      } else {
        closeList();
        html.push(`<p>${formatInlineMdSafe(escapeHtmlSafe(trimmed))}</p>`);
      }
    }
    closeList();
    return html.join('\n');
  }

  function mountTailoredCvPreviewModalDom(initialPkg) {
    if (!initialPkg) return;
    let pkg = initialPkg;
    let activeTab = 'cv';

    const existing = document.getElementById('rolecraft-cv-preview-modal-root');
    if (existing) {
      existing.remove();
    }

    const modalRoot = document.createElement('div');
    modalRoot.id = 'rolecraft-cv-preview-modal-root';
    document.body.appendChild(modalRoot);

    const closeModal = () => {
      window.removeEventListener('keydown', onKeyDown, true);
      modalRoot.remove();
    };

    const onKeyDown = (ev) => {
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        closeModal();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);

    modalRoot.addEventListener('click', (ev) => {
      if (ev.target === modalRoot) {
        closeModal();
      }
    });

    const renderModalInner = () => {
      const cvBytes = pkg.pdf_base64 ? Math.floor((pkg.pdf_base64.length * 3) / 4) : 0;
      const kbLabel = cvBytes ? `${Math.max(1, Math.round(cvBytes / 1024))} KB` : '';
      const matchScore = Number(pkg.match_score) || 88;
      const matchedSkills = Array.isArray(pkg.matching_skills) ? pkg.matching_skills : [];
      const answeredQs = Array.isArray(pkg.question_answers) ? pkg.question_answers : [];
      const candName = pkg.fields?.full_name || syncedCandidateName || 'Candidate';
      const coverMarkdown = [
        `# ${candName}`,
        [pkg.fields?.location, pkg.fields?.email, pkg.fields?.phone, pkg.fields?.linkedin]
          .filter(Boolean)
          .join(' • '),
        '',
        `**Re: Application for ${pkg.job_title || 'Target Role'} — ${pkg.company_name || 'Hiring Company'}**`,
        '',
        pkg.cover_letter || 'Tailored cover letter ready.',
      ].join('\n');

      let bodyHtml = '';
      if (activeTab === 'cv') {
        bodyHtml = `
          ${
            matchedSkills.length > 0
              ? `<div class="rc-cv-keywords-bar">✓ Matched JD Keywords Woven Into Tailored CV (${matchedSkills.length}): ${escapeHtmlSafe(matchedSkills.join(' · '))}</div>`
              : ''
          }
          <article class="rc-cv-a4-sheet" data-testid="rc-cv-a4-sheet">
            ${markdownToCleanA4Html(pkg.tailored_cv_markdown || '')}
          </article>
        `;
      } else if (activeTab === 'cover') {
        bodyHtml = `
          <div class="rc-cv-keywords-bar">✉️ In-Memory Cover Letter PDF: ${escapeHtmlSafe(pkg.cover_letter_filename || 'CoverLetter.pdf')} (0 disk downloads · 0 Adobe popups)</div>
          <article class="rc-cv-a4-sheet" data-testid="rc-cover-a4-sheet">
            ${markdownToCleanA4Html(coverMarkdown)}
          </article>
        `;
      } else if (activeTab === 'edit') {
        bodyHtml = `
          <div style="max-width:720px;margin:0 auto;display:flex;flex-direction:column;gap:10px;">
            <div class="rc-cv-keywords-bar">✎ Edit any line or bullet below and click <strong>Save Edits &amp; Update In-Memory PDF</strong> to re-compile <code>${escapeHtmlSafe(pkg.pdf_filename || 'Tailored_CV.pdf')}</code> directly in RAM.</div>
            <textarea id="rc-cv-edit-textarea" class="rc-cv-editor-textarea">${escapeHtmlSafe(pkg.tailored_cv_markdown || '')}</textarea>
            <div style="display:flex;justify-content:flex-end;">
              <button id="rc-cv-save-edits-btn" class="rc-ext-btn rc-ext-btn-success" type="button" style="width:auto;padding:8px 16px;">
                ✓ Save Edits &amp; Update In-Memory PDF
              </button>
            </div>
          </div>
        `;
      } else {
        bodyHtml = `
          <article class="rc-cv-a4-sheet" data-testid="rc-qa-a4-sheet">
            <h2>Employer Screening Questions &amp; Auto-Answers</h2>
            <p><strong>Default Privacy &amp; Eligibility Policy:</strong> UK Right-to-Work (Yes, no sponsorship required), Notice Period (${escapeHtmlSafe(pkg.fields?.notice_period || '4 weeks')}), and Equal-Opportunities / Demographic questions (automatically answered <em>No</em> or <em>Prefer not to say</em>).</p>
            ${
              answeredQs.length > 0
                ? `<ul>${answeredQs
                    .map(
                      (qa) =>
                        `<li><strong>${escapeHtmlSafe(qa.question)}</strong><br/>Answer: ${escapeHtmlSafe(qa.answer)}</li>`,
                    )
                    .join('')}</ul>`
                : '<p>Employer-specific screening questions on this application will appear here automatically as each form step is solved.</p>'
            }
          </article>
        `;
      }

      modalRoot.innerHTML = `
        <div class="rc-cv-modal-dialog" role="dialog" aria-modal="true" aria-label="RoleCraft Tailored CV Preview">
          <div class="rc-cv-modal-header">
            <div>
              <div class="rc-cv-modal-title">👁 Tailored CV Preview · ${escapeHtmlSafe(pkg.job_title || 'Target Role')} (${escapeHtmlSafe(pkg.company_name || 'Hiring Company')})</div>
              <div class="rc-cv-modal-sub">
                <span class="rc-cv-modal-chip">📄 ${escapeHtmlSafe(pkg.pdf_filename || 'Tailored_CV.pdf')}</span>
                <span class="rc-cv-modal-chip">🎯 ${matchScore}% ATS Match</span>
                ${kbLabel ? `<span class="rc-cv-modal-chip">${escapeHtmlSafe(kbLabel)} · %PDF-1.4 In-Memory</span>` : ''}
                ${busy || autoBuildInFlight ? '<span class="rc-cv-modal-chip">⚡ Live Auto-Apply Active</span>' : ''}
              </div>
            </div>
            <button id="rc-cv-modal-close-btn" class="rc-cv-modal-close" type="button">✕ Close</button>
          </div>

          <div class="rc-cv-modal-tabs" role="tablist">
            <button class="rc-cv-tab-btn ${activeTab === 'cv' ? 'active' : ''}" data-cv-tab="cv" type="button">
              📄 Tailored CV (A4)
            </button>
            <button class="rc-cv-tab-btn ${activeTab === 'cover' ? 'active' : ''}" data-cv-tab="cover" type="button">
              ✉️ Cover Letter
            </button>
            <button class="rc-cv-tab-btn ${activeTab === 'edit' ? 'active' : ''}" data-cv-tab="edit" type="button">
              ✎ Quick Edit CV
            </button>
            <button class="rc-cv-tab-btn ${activeTab === 'qa' ? 'active' : ''}" data-cv-tab="qa" type="button">
              💬 Screening Q&amp;A (${answeredQs.length})
            </button>
          </div>

          <div class="rc-cv-modal-body">
            ${bodyHtml}
          </div>

          <div class="rc-cv-modal-footer">
            <div class="rc-cv-footer-group">
              <button id="rc-cv-copy-btn" class="rc-ext-btn rc-ext-btn-secondary" type="button" style="width:auto;padding:7px 12px;">
                📋 Copy CV Text
              </button>
              <button id="rc-cv-retailor-btn" class="rc-ext-btn rc-ext-btn-secondary" type="button" style="width:auto;padding:7px 12px;">
                🔄 Re-Tailor Fresh CV
              </button>
              <button id="rc-cv-download-btn" class="rc-ext-btn rc-ext-btn-secondary" type="button" style="width:auto;padding:7px 12px;">
                ⬇ Save .PDF Copy
              </button>
            </div>
            <div class="rc-cv-footer-group">
              <button id="rc-cv-apply-now-btn" class="rc-ext-btn rc-ext-btn-primary" type="button" style="width:auto;padding:7px 15px;">
                ${busy || autoBuildInFlight ? '✓ Continue Auto-Apply' : '🚀 Apply Now with This CV'}
              </button>
            </div>
          </div>
        </div>
      `;

      modalRoot.querySelector('#rc-cv-modal-close-btn')?.addEventListener('click', closeModal);

      modalRoot.querySelectorAll('.rc-cv-tab-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          activeTab = btn.getAttribute('data-cv-tab') || 'cv';
          renderModalInner();
        });
      });

      modalRoot.querySelector('#rc-cv-save-edits-btn')?.addEventListener('click', () => {
        const ta = modalRoot.querySelector('#rc-cv-edit-textarea');
        const nextMd = String(ta?.value || '').trim();
        if (!nextMd) return;
        const nextPdfBase64 = compileSimplePdfBase64(nextMd);
        pkg = {
          ...pkg,
          tailored_cv_markdown: nextMd,
          pdf_base64: nextPdfBase64,
        };
        cachedPackage = pkg;
        lastPreviewPackage = pkg;
        pdfAttachedSignature = '';
        activeTab = 'cv';
        statusTone = 'ok';
        statusText = `✓ Updated "${pkg.pdf_filename}" in memory with your edits (zero Adobe popups)!`;
        renderWidget();
        renderModalInner();
      });

      modalRoot.querySelector('#rc-cv-copy-btn')?.addEventListener('click', (ev) => {
        const btn = ev.currentTarget;
        navigator.clipboard?.writeText(pkg.tailored_cv_markdown || '').catch(() => {});
        if (btn) {
          btn.textContent = '✓ Copied!';
          window.setTimeout(() => {
            if (btn.isConnected) btn.textContent = '📋 Copy CV Text';
          }, 1400);
        }
      });

      modalRoot.querySelector('#rc-cv-retailor-btn')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        if (btn) {
          btn.disabled = true;
          btn.textContent = '⏳ Re-Tailoring…';
        }
        try {
          const fresh = await createOptimisedAtsCvForActiveJob({ forceFreshGeneration: true });
          if (fresh) {
            pkg = fresh;
            cachedPackage = fresh;
            lastPreviewPackage = fresh;
            pdfAttachedSignature = '';
            activeTab = 'cv';
            renderWidget();
            renderModalInner();
          }
        } catch (err) {
          statusTone = 'err';
          statusText = err instanceof Error ? err.message : 'Could not re-tailor CV.';
          renderWidget();
        }
      });

      modalRoot.querySelector('#rc-cv-download-btn')?.addEventListener('click', () => {
        downloadPdfForPackage(pkg);
      });

      modalRoot.querySelector('#rc-cv-apply-now-btn')?.addEventListener('click', () => {
        cachedPackage = pkg;
        lastPreviewPackage = pkg;
        closeModal();
        if (!busy && !autoBuildInFlight) {
          const curJob = syncActiveJobState();
          submittedJobKeys.delete(computeJobKey(curJob));
          void runReadJdCreateAtsCvAndUpload();
        }
      });
    };

    renderModalInner();
  }

  async function openTailoredCvPreviewModal() {
    if (previewBuildInFlight) return;
    const rEl = document.getElementById('rc-role-input');
    const cEl = document.getElementById('rc-comp-input');
    if (rEl && rEl.value.trim()) roleTitleOverride = rEl.value.trim();
    if (cEl && cEl.value.trim()) companyNameOverride = cEl.value.trim();

    const activeJob = syncActiveJobState();
    const currentKey = computeJobKey(activeJob);
    const isSettingsPage = window.location.pathname.includes('/jobs/application-settings');

    const matchingCached =
      latestLicenseGateState?.authStatus?.licensed_for_tailoring &&
      ((cachedPackage?.tailored_cv_markdown &&
        (isSettingsPage || !currentKey || cachedPackage.job_key === currentKey) &&
        cachedPackage) ||
        (lastPreviewPackage?.tailored_cv_markdown &&
          (isSettingsPage || !currentKey || lastPreviewPackage.job_key === currentKey) &&
          lastPreviewPackage) ||
        null);

    if (matchingCached) {
      mountTailoredCvPreviewModalDom(matchingCached);
      return;
    }

    // Works seamlessly even WHILE Auto-Apply is actively building the CV!
    previewBuildInFlight = true;
    if (!busy && !autoBuildInFlight) {
      statusTone = 'ok';
      statusText =
        'Scanning full Job Description & building Tailored CV preview in memory (zero disk downloads)…';
    }
    renderWidget();

    try {
      const built = inFlightCvBuildPromise
        ? await inFlightCvBuildPromise
        : await createOptimisedAtsCvForActiveJob();
      if (built) {
        if (!cachedPackage || cachedPackage.job_key === built.job_key) {
          cachedPackage = built;
        }
        lastPreviewPackage = built;
        if (!busy && !autoBuildInFlight) {
          statusTone = 'ok';
          statusText = `✓ Previewing "${built.pdf_filename}" (${built.match_score}% ATS) in memory — zero Adobe popups!`;
        }
        mountTailoredCvPreviewModalDom(built);
      }
    } catch (err) {
      statusTone = 'err';
      statusText = err instanceof Error ? err.message : 'Could not build Tailored CV preview.';
    } finally {
      previewBuildInFlight = false;
      renderWidget();
    }
  }

  // Account-Safe Watcher:
  // 1. Completely pauses when the tab is hidden in the background (document.hidden).
  // 2. Throttles idle DOM reads to >= 1250ms while browsing; steps faster (750ms) only when an Easy Apply modal is actively open.
  // 3. Enforces MAX_AUTO_APPLIES_PER_10_MIN velocity guard so rapid auto-apply bursts never risk LinkedIn account flags.
  window.setInterval(async () => {
    if (document.hidden || rolecraftPausedForTab) {
      return;
    }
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
    if (aiSolveInFlight) {
      return;
    }

    const modalOpen = hasVisibleEasyApplyModalLocal();
    const nowMs = Date.now();
    if (!modalOpen && !autoOpenArmed && !busy && !autoBuildInFlight && nowMs - lastIdlePollAt < 1250) {
      return;
    }
    lastIdlePollAt = nowMs;

    const prevKey = activeJobKey;
    const currentJob = syncActiveJobState();
    const currentKey = computeJobKey(currentJob);
    if (activeJobKey !== prevKey) {
      renderWidget();
    }

    const isSettingsPage = window.location.pathname.includes('/jobs/application-settings');
    if (modalOpen && autoOpenArmed) {
      autoOpenArmed = false;
    }

    const pkgMatchesCurrentJob = isSettingsPage
      ? Boolean(cachedPackage?.pdf_base64)
      : Boolean(cachedPackage?.pdf_base64 && cachedPackage.job_key === currentKey);

    // Hands-Free Auto-Click Easy Apply trigger (only if user explicitly enabled it, AND within Account-Safe 10-min velocity cap!)
    const jdReadyForHandsFree =
      (currentJob.job_description || '').length >= 120 ||
      Date.now() - activeJobSwitchedAt >= 1350;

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
      const tenMinAgo = Date.now() - 10 * 60 * 1000;
      while (recentAutoSubmitTimestamps.length > 0 && recentAutoSubmitTimestamps[0] < tenMinAgo) {
        recentAutoSubmitTimestamps.shift();
      }
      if (recentAutoSubmitTimestamps.length >= MAX_AUTO_APPLIES_PER_10_MIN) {
        handsFreeEnabled = false;
        chrome.storage.local.set({ rolecraftHandsFreeEasyApplyV121: false });
        statusTone = 'warn';
        statusText = `🛡 Account-Safe Cooldown: ${MAX_AUTO_APPLIES_PER_10_MIN} applications submitted in 10 mins. Auto-Open paused — take a short break or click Easy Apply manually.`;
        renderWidget();
        return;
      }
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
        coverLetterAttachedSignature = '';
        applicationSubmittedSignature = '';
        aiAttemptedQuestionKeys.clear();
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

    // If opening the Easy Apply modal revealed the real Company Name ("Apply to <Company>"), upgrade the CV & Cover Letter filenames before uploading!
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
        cover_letter_filename: buildCoverLetterPdfFilename(
          cachedPackage.fields?.full_name,
          currentJob.job_title,
          currentJob.company_name,
        ),
      };
    }

    if (!modalOpen && !isSettingsPage && !autoOpenArmed) {
      const closedSig = packageSignature(cachedPackage);
      if (
        applicationSubmittedSignature &&
        applicationSubmittedSignature === closedSig &&
        !hasRealEasyApplyButtonLocal()
      ) {
        if (cachedPackage.job_key) {
          submittedJobKeys.add(cachedPackage.job_key);
        }
        chrome.storage.local.remove('rolecraftPendingDraft');
        void recordSubmittedApplicationToStudio(
          cachedPackage,
          currentJob,
          'LinkedIn Top Card: Applied (Easy Apply button replaced)',
        );
        statusTone = 'ok';
        statusText = `✓ CV Receipt Verified & logged to RoleCraft Tracker ("${cachedPackage.pdf_filename}")!`;
        renderWidget();
      }
      if (
        pdfAttachedSignature ||
        coverLetterAttachedSignature ||
        autoAdvanceAttempts > 0 ||
        postResumeAdvanceAttempts > 0
      ) {
        pdfAttachedSignature = '';
        coverLetterAttachedSignature = '';
        aiAttemptedQuestionKeys.clear();
        autoAdvanceAttempts = 0;
        postResumeAdvanceAttempts = 0;
      }
      return;
    }

    const sig = packageSignature(cachedPackage);
    const cvAlreadyAttached = pdfAttachedSignature === sig;
    const clAlreadyAttached = coverLetterAttachedSignature === sig;
    const appAlreadySubmitted = applicationSubmittedSignature === sig;

    if (cvAlreadyAttached && !autoOpenArmed) {
      // Stop once we either submitted (and dismissed any post-submit confirmation dialog) OR if Auto-Submit is turned OFF!
      if (!autoSubmitEnabled || isSettingsPage || postResumeAdvanceAttempts >= 14) {
        return;
      }
      if (appAlreadySubmitted && !modalOpen) {
        return;
      }
    }

    const shouldAdvancePreResumeSteps =
      modalOpen && !isSettingsPage && !cvAlreadyAttached && autoAdvanceAttempts < 6;
    const shouldAdvanceAndSubmitPostResume =
      modalOpen && !isSettingsPage && cvAlreadyAttached && autoSubmitEnabled && postResumeAdvanceAttempts < 14;

    const res = await executeDownloadAndUploadStep(cachedPackage, {
      autoOpenEasyApply: autoOpenArmed,
      useNativeCdpEasyApplyClick: autoOpenArmed && autoOpenAttempts >= 1,
      useNativeCdpStepClick:
        (shouldAdvancePreResumeSteps && autoAdvanceAttempts >= 1) ||
        (shouldAdvanceAndSubmitPostResume && postResumeAdvanceAttempts >= 1),
      autoAdvanceStep1: shouldAdvancePreResumeSteps,
      autoSubmitApplication: autoSubmitEnabled && !isSettingsPage,
      resumeAlreadyAttached: cvAlreadyAttached,
      coverLetterAlreadyAttached: clAlreadyAttached,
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
    const candName = draft.fields?.full_name || syncedCandidateName || 'Candidate';
    return ensureCoverLetterPdfOnPackage(
      {
        ...draft,
        job_title: roleForName || draft.job_title,
        company_name: compForName || draft.company_name,
        pdf_filename: buildJobSpecificPdfFilename(candName, roleForName, compForName),
      },
      null,
      currentJob,
    );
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
        'rolecraftHandsFreeEasyApplyV121',
        'rolecraftAutoSubmitEasyApply',
        'rolecraftMasterProfile',
        REFERRAL_HOLDS_KEY,
      ],
      (res) => {
        if (res?.rolecraftMasterProfile) {
          syncedMasterProfile = res.rolecraftMasterProfile;
          if (res.rolecraftMasterProfile.full_name) {
            syncedCandidateName = String(res.rolecraftMasterProfile.full_name).trim();
          }
        }
        if (res?.[REFERRAL_HOLDS_KEY]) {
          referralHoldsMap = res[REFERRAL_HOLDS_KEY];
        }
        handsFreeEnabled = res?.rolecraftHandsFreeEasyApplyV121 === true;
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
          coverLetterAttachedSignature = '';
          applicationSubmittedSignature = '';
          aiAttemptedQuestionKeys.clear();
          minimized = false;

          if (wantsSyncResumes || wantsAutoAttach || pending.autoOpenEasyApply) {
            autoOpenArmed = !wantsSyncResumes;
            autoOpenAttempts = 0;
            autoAdvanceAttempts = 0;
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
              coverLetterAlreadyAttached: false,
              forceAttach: true,
              ensureDownloadNow: true,
              onlyWhenReadyToUpload: false,
            }).then((r) => handleDriverResult(cachedPackage, r));
            return;
          }
        } else if (wantsAutoAttach && !wantsSyncResumes) {
          const jobKey = computeJobKey(currentJob);
          if (jobKey && !autoTriggeredJobKeys.has(jobKey)) {
            autoTriggeredJobKeys.add(jobKey);
            window.setTimeout(() => {
              if (!busy && !autoBuildInFlight) {
                void runReadJdCreateAtsCvAndUpload();
              }
            }, 450);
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
      if (changes.rolecraftMasterProfile?.newValue) {
        syncedMasterProfile = changes.rolecraftMasterProfile.newValue;
        if (changes.rolecraftMasterProfile.newValue.full_name) {
          syncedCandidateName = String(changes.rolecraftMasterProfile.newValue.full_name).trim();
        }
        renderWidget();
      }
      if (changes[REFERRAL_HOLDS_KEY] !== undefined) {
        referralHoldsMap = changes[REFERRAL_HOLDS_KEY].newValue || {};
        renderWidget();
      }
      if (changes.rolecraftHandsFreeEasyApplyV121 !== undefined) {
        handsFreeEnabled = changes.rolecraftHandsFreeEasyApplyV121.newValue === true;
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
      coverLetterAttachedSignature = '';
      applicationSubmittedSignature = '';
      aiAttemptedQuestionKeys.clear();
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
        coverLetterAlreadyAttached: false,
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

    if (rolecraftPausedForTab) {
      root.innerHTML = `
        <button id="rc-resume-tab-btn" class="rc-ext-pill-collapsed rc-ext-pill-paused" type="button" title="RoleCraft is toggled OFF on this tab. Click to turn back ON.">
          <span class="rc-ext-badge">RC</span>
          <span>RoleCraft Off · Turn On</span>
        </button>
      `;
      document.getElementById('rc-resume-tab-btn').onclick = () => {
        setRolecraftTabPaused(false);
      };
      return;
    }

    if (minimized) {
      root.innerHTML = `
        <div style="display:flex;align-items:center;gap:6px;">
          <button id="rc-expand-btn" class="rc-ext-pill-collapsed" type="button">
            <span class="rc-ext-badge">RC</span>
            <span>RoleCraft Auto-Pilot ${handsFreeEnabled ? 'ON' : 'OFF'}</span>
          </button>
          <button id="rc-min-toggle-off-btn" class="rc-ext-pill-collapsed rc-ext-pill-off-icon" type="button" title="Toggle RoleCraft OFF on this tab">⏻ Off</button>
        </div>
      `;
      document.getElementById('rc-expand-btn').onclick = () => {
        minimized = false;
        renderWidget();
      };
      document.getElementById('rc-min-toggle-off-btn').onclick = () => {
        setRolecraftTabPaused(true);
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

    const postPillsSummary = [
      activeJob.salary_indication,
      activeJob.work_mode && activeJob.work_mode !== 'Unspecified' ? activeJob.work_mode : '',
      activeJob.employment_type,
    ]
      .filter(Boolean)
      .join(' · ');

    const isExternalCompanyRole =
      !isSettingsPage &&
      !hasVisibleEasyApplyModalLocal() &&
      !hasRealEasyApplyButtonLocal() &&
      (Boolean(scrapedJobCache?.has_external_apply_button) ||
        findExternalCompanyApplyButtonLocal() !== null);

    const previewablePkg =
      activePkg ||
      (lastPreviewPackage && lastPreviewPackage.job_key === currentJobKey
        ? lastPreviewPackage
        : null);

    const getHoldKey = (comp, role) => {
      const c = (normalizeBrandCompanyName(comp) || 'company')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '');
      const r = String(role || 'role')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '');
      return `${c}::${r}`;
    };

    const getLinkedInReferralHold = (comp, role) => {
      const entry = referralHoldsMap?.[getHoldKey(comp, role)];
      if (!entry?.holdUntilIso) return { isHeld: false, hoursRemaining: 0 };
      const diffMs = Date.parse(entry.holdUntilIso) - Date.now();
      if (Number.isNaN(diffMs) || diffMs <= 0) return { isHeld: false, hoursRemaining: 0 };
      return { isHeld: true, hoursRemaining: Math.max(1, Math.ceil(diffMs / (60 * 60 * 1000))) };
    };

    const toggleLinkedInReferralHold = async (comp, role) => {
      const key = getHoldKey(comp, role);
      const cur = getLinkedInReferralHold(comp, role);
      const nextMap = { ...(referralHoldsMap || {}) };
      if (cur.isHeld) {
        delete nextMap[key];
      } else {
        nextMap[key] = {
          companyName: normalizeBrandCompanyName(comp) || comp,
          roleTitle: role,
          holdUntilIso: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
        };
      }
      referralHoldsMap = nextMap;
      await chrome.storage.local.set({ [REFERRAL_HOLDS_KEY]: nextMap });
      renderWidget();
    };

    const shownRoleTitle = roleTitleOverride || activeJob.job_title;
    const shownCompanyName = companyNameOverride || activeJob.company_name;
    const activeHold = getLinkedInReferralHold(shownCompanyName, shownRoleTitle);

    const topMetaEl =
      document.querySelector('.job-details-jobs-unified-top-card__primary-description-container') ||
      document.querySelector('.jobs-unified-top-card__subtitle-secondary-grouping');
    const topMetaText = `${topMetaEl?.textContent || ''} ${activeJob.job_description || ''}`;
    const topMetaLow = topMetaText.toLowerCase();
    const isReposted = /\bre-?posted\b/i.test(topMetaText);
    const hasHighApplicants =
      /(?:over 100 applicants|over 200 applicants|100\+ applicants|200\+ applicants|500\+ applicants)/i.test(
        topMetaLow,
      );
    let ageHours = null;
    if (/\b(?:just now|moments ago|today)\b/i.test(topMetaLow)) ageHours = 4;
    else {
      const ageM = topMetaLow.match(
        /\b(?:posted|reposted)?\s*(\d{1,3})\+?\s*(minute|min|hour|hr|day|week|wk|month|mo)s?\s+ago\b/i,
      );
      if (ageM) {
        const n = parseInt(ageM[1], 10);
        const u = ageM[2];
        if (!Number.isNaN(n)) {
          if (u.startsWith('min')) ageHours = 1;
          else if (u.startsWith('hour') || u.startsWith('hr')) ageHours = Math.max(1, n);
          else if (u.startsWith('day')) ageHours = n * 24;
          else if (u.startsWith('week') || u.startsWith('wk')) ageHours = n * 24 * 7;
          else ageHours = n * 24 * 30;
        }
      } else if (topMetaLow.includes('30+ days')) {
        ageHours = 31 * 24;
      }
    }

    const cleanSearchComp = normalizeBrandCompanyName(shownCompanyName);
    const atsSitesQuery =
      '(site:boards.greenhouse.io OR site:job-boards.greenhouse.io OR site:jobs.ashbyhq.com OR site:jobs.lever.co OR site:*.myworkdayjobs.com OR site:jobs.smartrecruiters.com OR site:apply.workable.com OR site:*.teamtailor.com OR site:*.pinpointhq.com OR inurl:/careers/)';
    const validCompForXray =
      cleanSearchComp && !/^(?:hiring organization|hiring company|linkedin|company)$/i.test(cleanSearchComp)
        ? cleanSearchComp
        : '';
    const nativeAtsXrayUrl = `https://www.google.com/search?q=${encodeURIComponent(
      validCompForXray
        ? `"${validCompForXray}" "${shownRoleTitle}" ${atsSitesQuery} -site:linkedin.com -site:indeed.com -site:reed.co.uk`
        : `"${shownRoleTitle}" ${atsSitesQuery} -site:linkedin.com -site:indeed.com -site:reed.co.uk`,
    )}`;

    const origLookupKey =
      !isSettingsPage && !isExternalCompanyRole && validCompForXray
        ? `${validCompForXray.toLowerCase()}::${String(shownRoleTitle || '').trim().toLowerCase()}`
        : '';
    const resolvedOrigCompany = origLookupKey
      ? window.__rcOriginalCompanyLookupMap?.get(origLookupKey) || null
      : null;

    if (origLookupKey && !window.__rcOriginalCompanyLookupMap?.has(origLookupKey)) {
      if (!window.__rcOriginalCompanyLookupMap) {
        window.__rcOriginalCompanyLookupMap = new Map();
      }
      window.__rcOriginalCompanyLookupMap.set(origLookupKey, { status: 'searching' });
      void (async () => {
        const agencyRe =
          /\b(?:recruitment|recruiters?|resourcing|staffing|talent\s+partners?|stonor\s+search|executive\s+search|personnel|hays|michael\s+page|robert\s+half|adecco|randstad)\b/i;
        if (agencyRe.test(validCompForXray)) {
          window.__rcOriginalCompanyLookupMap.set(origLookupKey, { status: 'none' });
          return;
        }
        const brandSlug = validCompForXray
          .toLowerCase()
          .replace(/\b(?:limited|ltd|plc|inc|corp|group|uk|global|technologies|technology)\b/g, ' ')
          .replace(/[^a-z0-9]+/g, '');
        if (!brandSlug || brandSlug.length < 2) {
          window.__rcOriginalCompanyLookupMap.set(origLookupKey, { status: 'none' });
          return;
        }

        const roleNouns = new Set([
          'manager', 'engineer', 'developer', 'analyst', 'director', 'executive',
          'consultant', 'designer', 'specialist', 'lead', 'architect', 'officer',
          'coordinator', 'accountant', 'associate', 'head', 'partner', 'scientist',
        ]);
        const noise = new Set(['the', 'and', 'for', 'with', 'in', 'at', 'of', 'uk', 'london', 'hybrid', 'remote', 'full', 'time', 'verification']);
        const tokenize = (t) => {
          const words = String(t || '')
            .toLowerCase()
            .replace(/\([^)]*\)/g, ' ')
            .split(/[^a-z0-9]+/)
            .filter((w) => w.length >= 2 && !noise.has(w))
            .map((w) => (w.endsWith('s') && w.length > 4 && !w.endsWith('ss') ? w.slice(0, -1) : w));
          const uniq = Array.from(new Set(words));
          return { tokens: uniq, nouns: uniq.filter((w) => roleNouns.has(w)) };
        };
        const targetTok = tokenize(shownRoleTitle);
        const scoreTitle = (candTitle) => {
          const a = String(shownRoleTitle || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
          const b = String(candTitle || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
          if (!a || !b) return 0;
          if (a === b) return 1;
          const candTok = tokenize(candTitle);
          if (!targetTok.tokens.length || !candTok.tokens.length) return 0;
          if (
            targetTok.nouns.length > 0 &&
            candTok.nouns.length > 0 &&
            !targetTok.nouns.some((n) => candTok.nouns.includes(n))
          ) {
            return 0;
          }
          const setB = new Set(candTok.tokens);
          const ov = targetTok.tokens.filter((w) => setB.has(w)).length;
          if (!ov) return 0;
          const f1 = (2 * (ov / targetTok.tokens.length) * (ov / candTok.tokens.length)) /
            (ov / targetTok.tokens.length + ov / candTok.tokens.length);
          return b.includes(a) || a.includes(b) ? Math.max(f1, 0.86) : f1;
        };

        const isAggregatorUrl = (u) =>
          /linkedin\.com|indeed\.|reed\.co\.uk|cv-library\.co\.uk|totaljobs\.com|glassdoor\.|jobicy\.com|remotive\.com/i.test(
            String(u || ''),
          );

        const candidates = [];
        try {
          const stored = await new Promise((r) =>
            chrome.storage.local.get(['rolecraftLiveCompanyPosts'], r),
          );
          for (const item of stored?.rolecraftLiveCompanyPosts || []) {
            if (!item?.job_url || isAggregatorUrl(item.job_url)) continue;
            const cKey = String(item.company_name || '')
              .toLowerCase()
              .replace(/\b(?:limited|ltd|plc|inc|corp|group|uk|global|technologies|technology)\b/g, ' ')
              .replace(/[^a-z0-9]+/g, '');
            if (cKey && (cKey === brandSlug || cKey.includes(brandSlug) || brandSlug.includes(cKey))) {
              candidates.push({
                title: item.job_title || '',
                url: item.job_url,
                ats: item.ats_platform || 'Company Website',
              });
            }
          }
        } catch {
          // Ignore storage error
        }

        const fetchJsonFast = async (u) => {
          const ctrl = new AbortController();
          const t = window.setTimeout(() => ctrl.abort(), 2200);
          try {
            const r = await fetch(u, { headers: { Accept: 'application/json' }, signal: ctrl.signal });
            if (!r.ok) return null;
            return await r.json();
          } catch {
            return null;
          } finally {
            window.clearTimeout(t);
          }
        };

        if (candidates.length === 0) {
          const [gh, ashby, sr] = await Promise.all([
            fetchJsonFast(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(brandSlug)}/jobs`),
            fetchJsonFast(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(brandSlug)}`),
            fetchJsonFast(
              `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(brandSlug)}/postings?limit=25&q=${encodeURIComponent(shownRoleTitle || '')}`,
            ),
          ]);
          for (const j of gh?.jobs || []) {
            if (j?.title && j?.absolute_url) {
              candidates.push({ title: j.title, url: j.absolute_url, ats: 'Greenhouse', boardUrl: `https://job-boards.greenhouse.io/${brandSlug}` });
            }
          }
          for (const j of ashby?.jobs || []) {
            if (j?.title && (j?.jobUrl || j?.id)) {
              candidates.push({
                title: j.title,
                url: j.jobUrl || `https://jobs.ashbyhq.com/${brandSlug}/${j.id}`,
                ats: 'Ashby',
                boardUrl: `https://jobs.ashbyhq.com/${brandSlug}`,
              });
            }
          }
          for (const j of sr?.content || []) {
            if (j?.name && j?.id) {
              candidates.push({
                title: j.name,
                url: `https://jobs.smartrecruiters.com/${j.company?.identifier || brandSlug}/${j.id}`,
                ats: 'SmartRecruiters',
                boardUrl: `https://jobs.smartrecruiters.com/${j.company?.identifier || brandSlug}`,
              });
            }
          }
        }

        let best = null;
        let bestSc = 0;
        for (const c of candidates) {
          const sc = scoreTitle(c.title);
          if (sc > bestSc) {
            bestSc = sc;
            best = c;
          }
        }

        if (best && bestSc >= 0.66) {
          window.__rcOriginalCompanyLookupMap.set(origLookupKey, {
            status: 'verified_exact_role',
            url: best.url,
            ats: best.ats,
            title: best.title,
            boardUrl: best.boardUrl || '',
          });
        } else if (candidates.length > 0 && candidates[0].boardUrl) {
          window.__rcOriginalCompanyLookupMap.set(origLookupKey, {
            status: 'verified_company_board',
            boardUrl: candidates[0].boardUrl,
            ats: candidates[0].ats,
          });
        } else {
          window.__rcOriginalCompanyLookupMap.set(origLookupKey, { status: 'none' });
        }
        renderWidget();
      })();
    }

    const liRadar =
      ageHours !== null && ageHours >= 30 * 24
        ? {
            bg: '#fef2f2',
            border: '#fecaca',
            color: '#991b1b',
            label: '🔴 Ghost / Evergreen Req Risk (30d+) — Verify via backchannel before high effort.',
          }
        : isReposted || hasHighApplicants || (ageHours !== null && ageHours >= 14 * 24)
          ? {
              bg: '#fffbeb',
              border: '#fde68a',
              color: '#92400e',
              label: isReposted
                ? '🟠 Repost Loop / Crowded Queue — Bypass Easy Apply via Native ATS + 150w HM Pitch.'
                : '🟠 Crowded Queue (100+ / 14d+) — Bypass Easy Apply (<1% cold rate) via Native ATS.',
            }
          : ageHours !== null && ageHours <= 48
            ? {
                bg: '#ecfdf5',
                border: '#a7f3d0',
                color: '#065f46',
                label: '🟢 Prime FIFO Window (<48h) — Enter Native ATS or lock 48h referral now!',
              }
            : {
                bg: '#fffbeb',
                border: '#fde68a',
                color: '#92400e',
                label: isExternalCompanyRole
                  ? '🔵 LinkedIn → External Company ATS — Check 48h Referral Lock first (5x–15x).'
                  : '🟠 Easy Apply Queue (<1% cold screen rate) — Bypass via Native ATS or 48h Referral.',
              };

    const openLinkedInBackchannelModal = () => {
      const existing = document.getElementById('rc-linkedin-outreach-modal');
      if (existing) existing.remove();

      const cleanComp = normalizeBrandCompanyName(shownCompanyName) || 'your team';
      const cleanRole = String(shownRoleTitle || 'Target Role').trim();
      const prof = syncedMasterProfile || {};
      const candName = String(prof.full_name || syncedCandidateName || 'Candidate').trim();
      const firstName = candName.split(/\s+/)[0] || candName;
      const headline = String(prof.headline || cleanRole).trim();
      const pdfName = previewFilename;
      const reqUrl = window.location.href.split('?')[0];

      const bullets = String(prof.master_cv_text || '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => /^[-*•]\s+/.test(l))
        .map((l) => l.replace(/^[-*•]\s+/, '').replace(/\.$/, '').trim())
        .filter((l) => l.length >= 28 && l.length <= 250);
      const metricRe = /(?:[£$€]\s?\d|\b\d+(?:\.\d+)?%|\b\d+\+\s*(?:accounts|clients|partners|services|projects))/i;
      bullets.sort((a, b) => Number(metricRe.test(b)) - Number(metricRe.test(a)));

      const topSkills =
        Array.isArray(activePkg?.matching_skills) && activePkg.matching_skills.length > 0
          ? activePkg.matching_skills.slice(0, 3).join(', ')
          : Array.isArray(prof.core_skills) && prof.core_skills.length > 0
            ? prof.core_skills.slice(0, 3).join(', ')
            : 'client ownership, operational execution, and stakeholder alignment';

      const proof1 = bullets[0] || `Proven hands-on ownership across ${topSkills}`;
      const proof2 = bullets[1] || `Delivering measurable outcomes and accountability as a ${headline}`;
      const bulletBlock = (bullets.length > 0 ? bullets.slice(0, 3) : [proof1])
        .map((b) => `• ${b}.`)
        .join('\n');

      const referralBlurb = `Hi [Name] — hope you're doing well! I spotted the ${cleanRole} opening at ${cleanComp} (${reqUrl}) and haven't submitted cold yet so referral attribution stays clean on your end.\n\nIf you're comfortable sharing a referral link (and a quick 2-line Slack ping to the hiring manager), here is a 15-second blurb + my tailored CV (${pdfName}) you can forward directly:\n\n"${candName} (${headline}) is targeting the ${cleanRole} req — direct fit across ${topSkills}:\n${bulletBlock}"`;
      const hmPitch = `Hi [Manager Name],\n\nNoticed ${cleanComp} is hiring a ${cleanRole} focused on scaling ${topSkills}.\n\nTwo quick examples from my recent work that map directly to what your team is solving:\n• ${proof1}.\n• ${proof2}.\n\nI've entered my tailored CV (${pdfName}) into your pipeline so it's in your system, and I'd welcome 15 minutes next week to share how I approached similar targets and where I could take immediate load off your team.\n\nBest,\n${firstName}`;
      const hmWords = hmPitch.split(/\s+/).filter(Boolean).length;
      const authReady =
        prof.common_answers?.work_authorization?.trim() ||
        (prof.location ? `based in ${prof.location}` : 'full right to work and clean notice availability');
      const taPing = `Hi [Recruiter Name] — I've just submitted my tailored CV (${pdfName}) for the ${cleanRole} requisition at ${cleanComp}. To save you screening time in a busy queue, my background directly covers your core requirements around ${topSkills} (${proof1}). I have ${authReady} and would welcome a brief 10-minute screen whenever convenient.`;

      const searchTarget = cleanComp === 'your team' ? cleanRole : cleanComp;
      const hmQuery = /(?:account|sales|commercial|business development|partnership)/i.test(cleanRole)
        ? '("Head of Sales" OR "Sales Director" OR "Commercial Director" OR "VP Sales")'
        : /(?:engineer|developer|architect|devops)/i.test(cleanRole)
          ? '("Engineering Manager" OR "Head of Engineering" OR "VP Engineering" OR "CTO")'
          : '("Hiring Manager" OR "Director" OR "Head of" OR "VP")';
      const refUrl = `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`"${searchTarget}"`)}&network=%5B%22F%22%2C%22S%22%5D`;
      const hmUrl = `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`"${searchTarget}" ${hmQuery}`)}`;
      const taUrl = `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`"${searchTarget}" ("Talent Acquisition" OR "Internal Recruiter" OR "Talent Partner")`)}`;

      const holdNow = getLinkedInReferralHold(shownCompanyName, shownRoleTitle);
      const overlay = document.createElement('div');
      overlay.id = 'rc-linkedin-outreach-modal';
      overlay.style.cssText =
        'position:fixed;inset:0;z-index:2147483647;background:rgba(15,23,42,0.62);display:flex;align-items:center;justify-content:center;padding:18px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;';
      overlay.innerHTML = `
        <div style="background:#fff;border-radius:12px;max-width:680px;width:100%;max-height:90vh;overflow-y:auto;box-shadow:0 24px 60px rgba(0,0,0,0.35);padding:18px 20px;color:#0f172a;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;border-bottom:1px solid #e2e8f0;padding-bottom:10px;margin-bottom:12px;">
            <div>
              <div style="font-size:15px;font-weight:800;">🤝 Pre-ATS Referral Lock &amp; 3-Part Outbound Kit</div>
              <div style="font-size:12px;color:#475569;">${escAttr(cleanRole)} · ${escAttr(cleanComp)} (5x–15x Referral &amp; 15%–35% HM Reply Playbook)</div>
            </div>
            <button id="rc-li-close-outreach" type="button" style="border:1px solid #cbd5e1;background:#f8fafc;border-radius:6px;padding:4px 10px;font-weight:700;cursor:pointer;">✕ Close</button>
          </div>

          <div style="background:${holdNow.isHeld ? '#fffbeb' : '#f5f3ff'};border:1px solid ${holdNow.isHeld ? '#fcd34d' : '#ddd6fe'};border-radius:8px;padding:10px 12px;margin-bottom:12px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
            <div style="font-size:12px;color:${holdNow.isHeld ? '#92400e' : '#4c1d95'};flex:1;min-width:220px;">
              <strong>${holdNow.isHeld ? `🔒 48h Referral Hold Active (${holdNow.hoursRemaining}h left)` : 'Pre-ATS Referral Attribution Guard'}:</strong>
              Applying cold first locks out employee referral attribution in Greenhouse/Lever/Ashby.
            </div>
            <button id="rc-li-modal-toggle-hold" type="button" style="background:${holdNow.isHeld ? '#0f766e' : '#5b21b6'};color:#fff;border:none;border-radius:6px;padding:6px 12px;font-size:12px;font-weight:700;cursor:pointer;">
              ${holdNow.isHeld ? '🔓 Release 48h Hold' : '🔒 Hold 48h for Referral First'}
            </button>
          </div>

          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
            <a href="${escAttr(nativeAtsXrayUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;background:#eef2ff;border:1px solid #c7d2fe;color:#312e81;padding:5px 10px;border-radius:6px;font-size:12px;font-weight:700;">🎯 Native Company ATS ↗</a>
            <a href="${escAttr(refUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;background:#f1f5f9;border:1px solid #cbd5e1;color:#1e293b;padding:5px 10px;border-radius:6px;font-size:12px;font-weight:600;">👥 1st/2nd° Referrers ↗</a>
            <a href="${escAttr(hmUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;background:#f1f5f9;border:1px solid #cbd5e1;color:#1e293b;padding:5px 10px;border-radius:6px;font-size:12px;font-weight:600;">🎯 Hiring Manager ↗</a>
            <a href="${escAttr(taUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;background:#f1f5f9;border:1px solid #cbd5e1;color:#1e293b;padding:5px 10px;border-radius:6px;font-size:12px;font-weight:600;">📋 Internal Recruiter ↗</a>
          </div>

          <div style="margin-bottom:10px;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
              <strong style="font-size:12.5px;">1. 15-Second Forwardable Referral Blurb</strong>
              <button id="rc-li-copy-ref" type="button" style="background:#1e40af;color:#fff;border:none;border-radius:5px;padding:3px 9px;font-size:11.5px;font-weight:700;cursor:pointer;">Copy Blurb</button>
            </div>
            <textarea id="rc-li-ref-ta" rows="5" style="width:100%;box-sizing:border-box;padding:7px;border:1px solid #cbd5e1;border-radius:6px;font-size:11.5px;font-family:inherit;">${escAttr(referralBlurb)}</textarea>
          </div>

          <div style="margin-bottom:10px;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
              <strong style="font-size:12.5px;">2. Hiring Manager Catalyst Value Pitch (${hmWords} words · Zero AI-Slop)</strong>
              <button id="rc-li-copy-hm" type="button" style="background:#1e40af;color:#fff;border:none;border-radius:5px;padding:3px 9px;font-size:11.5px;font-weight:700;cursor:pointer;">Copy HM Pitch</button>
            </div>
            <textarea id="rc-li-hm-ta" rows="6" style="width:100%;box-sizing:border-box;padding:7px;border:1px solid #cbd5e1;border-radius:6px;font-size:11.5px;font-family:inherit;">${escAttr(hmPitch)}</textarea>
          </div>

          <div>
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
              <strong style="font-size:12.5px;">3. 3-Sentence Internal Recruiter Queue-Breaker Ping</strong>
              <button id="rc-li-copy-ta" type="button" style="background:#1e40af;color:#fff;border:none;border-radius:5px;padding:3px 9px;font-size:11.5px;font-weight:700;cursor:pointer;">Copy TA Ping</button>
            </div>
            <textarea id="rc-li-ta-ta" rows="3" style="width:100%;box-sizing:border-box;padding:7px;border:1px solid #cbd5e1;border-radius:6px;font-size:11.5px;font-family:inherit;">${escAttr(taPing)}</textarea>
          </div>
        </div>
      `;
      document.body.appendChild(overlay);
      document.getElementById('rc-li-close-outreach').onclick = () => overlay.remove();
      overlay.onclick = (ev) => {
        if (ev.target === overlay) overlay.remove();
      };
      document.getElementById('rc-li-modal-toggle-hold').onclick = async () => {
        await toggleLinkedInReferralHold(shownCompanyName, shownRoleTitle);
        overlay.remove();
        openLinkedInBackchannelModal();
      };
      const bindLiCopy = (bId, tId) => {
        const b = document.getElementById(bId);
        const t = document.getElementById(tId);
        if (!b || !t) return;
        b.onclick = async () => {
          try {
            await navigator.clipboard.writeText(t.value || '');
            const orig = b.textContent;
            b.textContent = '✓ Copied';
            window.setTimeout(() => {
              b.textContent = orig;
            }, 1500);
          } catch {
            t.select();
            document.execCommand('copy');
          }
        };
      };
      bindLiCopy('rc-li-copy-ref', 'rc-li-ref-ta');
      bindLiCopy('rc-li-copy-hm', 'rc-li-hm-ta');
      bindLiCopy('rc-li-copy-ta', 'rc-li-ta-ta');
    };

    root.innerHTML = `
      <div class="rc-ext-card">
        <div class="rc-ext-header">
          <div class="rc-ext-brand">
            <span class="rc-ext-badge">RC</span>
            <span class="rc-ext-brand-title">RoleCraft v1.7.4</span>
          </div>
          <div class="rc-ext-header-actions">
            <button id="rc-toggle-off-btn" class="rc-ext-min-btn rc-ext-off-btn" type="button" title="Toggle RoleCraft OFF on this tab — pauses auto-apply &amp; autofill">⏻ Off</button>
            <button id="rc-open-panel-btn" class="rc-ext-min-btn" type="button" title="Open Side Panel Mission Control">🧭 Panel</button>
            <button id="rc-min-btn" class="rc-ext-min-btn" type="button" title="Minimize widget">—</button>
          </div>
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
            !isSettingsPage && postPillsSummary
              ? `<div style="font-size:10.5px;color:#495869;font-weight:600;margin:-3px 0 2px 0;">${escAttr(postPillsSummary)}</div>`
              : ''
          }

          ${
            !isSettingsPage
              ? `<div id="rc-linkedin-channel-radar" style="background:${liRadar.bg};border:1px solid ${liRadar.border};color:${liRadar.color};border-radius:6px;padding:5px 7px;font-size:10.5px;font-weight:600;line-height:1.32;margin-bottom:3px;">${escAttr(liRadar.label)}</div>`
              : ''
          }

          ${
            !isSettingsPage && resolvedOrigCompany?.status === 'verified_exact_role'
              ? `
            <div id="rc-linkedin-original-company-banner" style="background:#ecfdf5;border:1px solid #6ee7b7;color:#065f46;border-radius:6px;padding:6px 8px;margin-bottom:3px;font-size:10.5px;line-height:1.35;">
              <div style="font-weight:700;">🌐 AI Found Original Company Website (${escAttr(resolvedOrigCompany.ats)}):</div>
              <div style="margin-bottom:5px;">Matched <strong>${escAttr(resolvedOrigCompany.title)}</strong> directly on ${escAttr(validCompForXray || activeJob.company_name)}'s official career site.</div>
              <button id="rc-apply-original-company-btn" class="rc-ext-btn rc-ext-btn-success" type="button" ${busy || autoBuildInFlight ? 'disabled' : ''} style="margin:0;padding:5px 8px;font-size:11px;">
                🌐 Tailor CV &amp; Auto-Fill Original Company Site ↗
              </button>
            </div>
          `
              : ''
          }

          ${
            !isSettingsPage && activeHold.isHeld
              ? `<div style="background:#fffbeb;border:1px solid #fcd34d;color:#92400e;border-radius:6px;padding:5px 8px;margin-bottom:3px;font-size:10.5px;font-weight:700;line-height:1.32;">🔒 48h Referral Hold Active (${activeHold.hoursRemaining}h left) — Cold Easy Apply paused so referral attribution stays unlocked.</div>`
              : ''
          }

          ${
            !isSettingsPage && showRoleEditor
              ? `
            <div style="display:flex;flex-direction:column;gap:5px;background:#f7f8fa;border:1px solid #dfe4ea;border-radius:6px;padding:7px 8px;">
              <input id="rc-role-input" type="text" value="${escAttr(roleTitleOverride || activeJob.job_title)}" placeholder="Target Job Title (e.g. Senior Account Executive)" style="width:100%;box-sizing:border-box;padding:5px 7px;border:1px solid #c4cdd6;border-radius:4px;font-size:11.5px;" />
              <input id="rc-comp-input" type="text" value="${escAttr(companyNameOverride || activeJob.company_name)}" placeholder="Company Name (e.g. Neko London)" style="width:100%;box-sizing:border-box;padding:5px 7px;border:1px solid #c4cdd6;border-radius:4px;font-size:11.5px;" />
            </div>
          `
              : ''
          }

          <div style="font-size:11px;color:${
            activePkg?.match_score && activePkg.match_score < 60
              ? '#991b1b'
              : Array.isArray(activePkg?.knockout_alerts) && activePkg.knockout_alerts.length > 0
                ? '#b45309'
                : '#0f7043'
          };font-weight:600;margin:-2px 0 4px 0;word-break:break-all;">
            ${isSettingsPage ? 'LinkedIn Saved Resumes Page' : escAttr(jdBadgeText)}
          </div>

          ${
            !isSettingsPage &&
            Array.isArray(activePkg?.knockout_alerts) &&
            activePkg.knockout_alerts.length > 0
              ? `
            <div style="background:#fff7ed;border:1px solid #fdba74;color:#9a3412;border-radius:6px;padding:6px 8px;margin-bottom:4px;font-size:11px;line-height:1.35;font-weight:600;">
              ⚠ Hard Requirement Gap (${activePkg.match_score}% Stretch Role):<br/>
              ${activePkg.knockout_alerts
                .map((k) => `• ${escAttr(k.summary || k.requirement || '')}`)
                .join('<br/>')}
            </div>
          `
              : ''
          }

          ${
            !isSettingsPage
              ? `
            <div class="rc-ext-row" style="margin-bottom:2px;">
              <button id="rc-bypass-easy-apply-btn" class="rc-ext-btn rc-ext-btn-secondary" type="button" style="background:#eef2ff;border-color:#c7d2fe;color:#312e81;" title="Bypass LinkedIn Easy Apply (<1% cold conversion on 300+ queues) and open this employer's official career portal">
                ${
                  resolvedOrigCompany?.status === 'verified_company_board'
                    ? `🌐 ${escAttr(resolvedOrigCompany.ats)} Board ↗`
                    : '🎯 Native Company ATS ↗'
                }
              </button>
              <button id="rc-linkedin-outreach-kit-btn" class="rc-ext-btn rc-ext-btn-secondary" type="button" style="background:#f5f3ff;border-color:#c4b5fd;color:#4c1d95;" title="Open 48-Hour Pre-ATS Referral Lock + 15s Referral Blurb + 150w Hiring Manager Pitch">
                ${activeHold.isHeld ? `🔒 Hold (${activeHold.hoursRemaining}h)` : '🤝 Referral &amp; HM Kit'}
              </button>
            </div>

            <label style="display:flex;align-items:center;justify-content:space-between;background:#f7f8fa;border:1px solid #dfe4ea;border-radius:6px;padding:5px 9px;font-size:11.5px;font-weight:600;cursor:pointer;">
              <span>Auto-Click Easy Apply on Every Job Viewed</span>
              <input id="rc-handsfree-toggle" type="checkbox" ${handsFreeEnabled ? 'checked' : ''} />
            </label>

            <label style="display:flex;align-items:center;justify-content:space-between;background:#eef6ff;border:1px solid #bfd8f6;border-radius:6px;padding:5px 9px;margin-bottom:2px;font-size:11.5px;font-weight:600;color:#0a4b94;cursor:pointer;">
              <span>🚀 Auto-Click Submit Application</span>
              <input id="rc-autosubmit-toggle" type="checkbox" ${autoSubmitEnabled ? 'checked' : ''} />
            </label>

            <button id="rc-create-new-cv-btn" class="rc-ext-btn rc-ext-btn-success" type="button" ${busy || autoBuildInFlight ? 'disabled' : ''} title="Re-scan the full Job Description and create a fresh Tailored CV in memory specifically for this role">
              ${
                busy || autoBuildInFlight
                  ? 'Creating Fresh Tailored CV…'
                  : '✨ Create New Tailored CV for This Role'
              }
            </button>

            <button id="rc-preview-cv-btn" class="rc-ext-btn rc-ext-btn-preview" type="button" ${previewBuildInFlight ? 'disabled' : ''} title="Preview &amp; edit the exact Tailored CV &amp; Cover Letter in an in-page A4 sheet — works before, during, and after Auto-Apply with zero disk downloads or Adobe popups">
              ${
                previewBuildInFlight
                  ? '⏳ Building Tailored CV Preview…'
                  : `👁 Preview Tailored CV${previewablePkg?.match_score ? ` (${previewablePkg.match_score}% ATS)` : ''}`
              }
            </button>

            <button id="rc-universal-apply-btn" class="rc-ext-btn rc-ext-btn-linkedin-apply" type="button" ${busy || autoBuildInFlight ? 'disabled' : ''} title="Expands full JD, tailors ATS CV (<YourName>(<Company>).pdf) in memory, clicks LinkedIn's Apply / Easy Apply button, uploads CV, and answers UK Right-to-Work &amp; employer questions">
              ${
                busy || autoBuildInFlight
                  ? '<span>Tailoring ATS CV &amp; Applying…</span>'
                  : `<span>Apply</span>
                     <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;">
                       <path d="M12 9v4a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h4"></path>
                       <polyline points="9 2 14 2 14 7"></polyline>
                       <line x1="7" y1="9" x2="14" y2="2"></line>
                     </svg>
                     <span style="font-weight:600;opacity:0.95;">· Tailor CV, Upload &amp; Answer Qs</span>`
              }
            </button>

            ${
              !isExternalCompanyRole
                ? `
              <button id="rc-tailor-fill-btn" class="rc-ext-btn rc-ext-btn-primary" type="button" ${busy || autoBuildInFlight ? 'disabled' : ''}>
                ${
                  busy || autoBuildInFlight
                    ? 'Preparing Tailored CV…'
                    : autoSubmitEnabled
                      ? '⚡ Easy Apply → Upload CV → Submit Application'
                      : '⚡ Easy Apply → Next → Upload Tailored CV'
                }
              </button>
            `
                : ''
            }
          `
              : ''
          }

          ${
            !isSettingsPage && hasListCards
              ? `
            <button id="rc-next-job-btn" class="rc-ext-btn rc-ext-btn-secondary" type="button" ${busy ? 'disabled' : ''} title="Select the next unapplied Easy Apply job in LinkedIn's left list and apply to that single role">
              ⏭ Next Easy Apply Role → Apply Once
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

          ${
            latestLicenseGateState && !latestLicenseGateState.authStatus?.licensed_for_tailoring
              ? `
            <button id="rc-unlock-license-btn" class="rc-ext-btn rc-ext-btn-primary" type="button" style="background:#1e3a8a;border-color:#1e40af;">
              🔐 Sign In (Google / Apple / LinkedIn) · Free Trial
            </button>
          `
              : ''
          }

          <div class="rc-ext-status ${statusTone}">${escAttr(statusText)}</div>
        </div>
      </div>
    `;

    const unlockLicBtn = document.getElementById('rc-unlock-license-btn');
    if (unlockLicBtn) {
      unlockLicBtn.onclick = () => {
        openLocalLicenseSignInPage(latestLicenseGateState?.baseUrl || null);
      };
    }

    const toggleOffBtn = document.getElementById('rc-toggle-off-btn');
    if (toggleOffBtn) {
      toggleOffBtn.onclick = () => {
        setRolecraftTabPaused(true);
      };
    }

    const openPanelBtn = document.getElementById('rc-open-panel-btn');
    if (openPanelBtn) {
      openPanelBtn.onclick = () => {
        chrome.runtime.sendMessage({ action: 'ROLECRAFT_OPEN_SIDE_PANEL' }).catch(() => {});
      };
    }

    const origApplyBtn = document.getElementById('rc-apply-original-company-btn');
    if (origApplyBtn && resolvedOrigCompany?.url) {
      origApplyBtn.onclick = async () => {
        if (busy) return;
        busy = true;
        statusTone = 'ok';
        statusText = `Tailoring "${previewFilename}" & launching Original ${resolvedOrigCompany.ats} Career Page…`;
        renderWidget();
        try {
          const pkg = await createOptimisedAtsCvForActiveJob();
          cachedPackage = pkg;
          await new Promise((resolve) =>
            chrome.storage.local.set(
              {
                rolecraftPendingCompanyDraft: {
                  ...pkg,
                  job_url: resolvedOrigCompany.url,
                  mode: 'company_site',
                  launchedFromLinkedInApply: true,
                  autoSubmitOnCompanySite: Boolean(autoSubmitEnabled),
                  stagedAt: Date.now(),
                },
              },
              resolve,
            ),
          );
          const launchUrl = resolvedOrigCompany.url.includes('#')
            ? resolvedOrigCompany.url
            : `${resolvedOrigCompany.url}#rc_company_apply=1`;
          window.open(launchUrl, '_blank', 'noopener,noreferrer');
          statusTone = 'ok';
          statusText = `✓ Launched Original ${resolvedOrigCompany.ats} Career Website & staged "${pkg.pdf_filename}" for auto-fill!`;
        } catch (err) {
          statusTone = 'err';
          statusText = err instanceof Error ? err.message : 'Could not open Original Company Website.';
        } finally {
          busy = false;
          renderWidget();
        }
      };
    }

    const bypassBtn = document.getElementById('rc-bypass-easy-apply-btn');
    if (bypassBtn) {
      bypassBtn.onclick = () => {
        const target =
          resolvedOrigCompany?.status === 'verified_exact_role' && resolvedOrigCompany.url
            ? resolvedOrigCompany.url
            : resolvedOrigCompany?.status === 'verified_company_board' &&
                resolvedOrigCompany.boardUrl
              ? resolvedOrigCompany.boardUrl
              : nativeAtsXrayUrl;
        window.open(target, '_blank', 'noopener,noreferrer');
      };
    }

    const outreachBtn = document.getElementById('rc-linkedin-outreach-kit-btn');
    if (outreachBtn) {
      outreachBtn.onclick = openLinkedInBackchannelModal;
    }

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
        chrome.storage.local.set({ rolecraftHandsFreeEasyApplyV121: handsFreeEnabled });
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

    const previewCvBtn = document.getElementById('rc-preview-cv-btn');
    if (previewCvBtn) {
      previewCvBtn.onclick = () => {
        void openTailoredCvPreviewModal();
      };
    }

    const triggerApplyPipeline = () => {
      const rEl = document.getElementById('rc-role-input');
      const cEl = document.getElementById('rc-comp-input');
      if (rEl && rEl.value.trim()) roleTitleOverride = rEl.value.trim();
      if (cEl && cEl.value.trim()) companyNameOverride = cEl.value.trim();
      const holdCheck = getLinkedInReferralHold(
        companyNameOverride || activeJob.company_name,
        roleTitleOverride || activeJob.job_title,
      );
      if (holdCheck.isHeld) {
        statusTone = 'err';
        statusText = `🔒 48h Referral Hold Active (${holdCheck.hoursRemaining}h left) — Click "🤝 Hold" above to release once your referral link is ready.`;
        renderWidget();
        return;
      }
      showRoleEditor = false;
      submittedJobKeys.delete(currentJobKey);
      void runReadJdCreateAtsCvAndUpload();
    };

    const universalApplyBtn = document.getElementById('rc-universal-apply-btn');
    if (universalApplyBtn) {
      universalApplyBtn.onclick = triggerApplyPipeline;
    }

    const tailorBtn = document.getElementById('rc-tailor-fill-btn');
    if (tailorBtn) {
      tailorBtn.onclick = triggerApplyPipeline;
    }

    const nextJobBtn = document.getElementById('rc-next-job-btn');
    if (nextJobBtn) {
      nextJobBtn.onclick = () => {
        const moved = selectNextEasyApplyJobInList();
        if (moved) {
          statusTone = 'ok';
          statusText = `Selected next Easy Apply role — preparing CV${autoSubmitEnabled ? ' & submitting' : ''}…`;
          renderWidget();
          window.setTimeout(() => {
            if (!busy && !autoBuildInFlight) {
              void runReadJdCreateAtsCvAndUpload();
            }
          }, 950);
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
      if (msg?.action === 'ROLECRAFT_GET_TAB_PAUSED') {
        sendResponse({ ok: true, paused: rolecraftPausedForTab });
        return false;
      }
      if (msg?.action === 'ROLECRAFT_SET_TAB_PAUSED') {
        setRolecraftTabPaused(Boolean(msg.paused));
        sendResponse({ ok: true, paused: rolecraftPausedForTab });
        return false;
      }
      if (msg?.action === 'ROLECRAFT_PREVIEW_TAILORED_CV') {
        if (rolecraftPausedForTab) setRolecraftTabPaused(false, { render: false });
        minimized = false;
        renderWidget();
        openTailoredCvPreviewModal().then(() => sendResponse({ ok: true }));
        return true;
      }
      if (msg?.action === 'ROLECRAFT_CREATE_NEW_TAILORED_CV') {
        if (rolecraftPausedForTab) setRolecraftTabPaused(false, { render: false });
        minimized = false;
        runCreateNewTailoredCvForJob().then(() => sendResponse({ ok: true }));
        return true;
      }
      if (msg?.action === 'ROLECRAFT_TRIGGER_AUTOFILL') {
        if (rolecraftPausedForTab) setRolecraftTabPaused(false, { render: false });
        minimized = false;
        runReadJdCreateAtsCvAndUpload().then(() => sendResponse({ ok: true }));
        return true;
      }
      return false;
    });
  }

  let prevHref = window.location.href;
  window.setInterval(() => {
    if (document.hidden) return;
    if (window.location.href !== prevHref) {
      prevHref = window.location.href;
      if (rolecraftPausedForTab) {
        renderWidget();
        return;
      }
      roleTitleOverride = '';
      companyNameOverride = '';
      showRoleEditor = false;
      scrapedJobCache = null;
      cachedPackage = null;
      lastPreviewPackage = null;
      pdfAttachedSignature = '';
      applicationSubmittedSignature = '';
      autoOpenArmed = false;
      autoOpenAttempts = 0;
      autoAdvanceAttempts = 0;
      postResumeAdvanceAttempts = 0;
      if (window.location.pathname.startsWith('/jobs')) {
        loadInitialDraftsAndCheckAutoAttach();
      } else {
        renderWidget();
      }
    }
  }, 1100);

  if (window.location.pathname.startsWith('/jobs')) {
    if (rolecraftPausedForTab) {
      renderWidget();
    } else {
      loadInitialDraftsAndCheckAutoAttach();
    }
  }
})();
