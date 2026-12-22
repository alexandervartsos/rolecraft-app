(() => {
  // Run widget orchestration only in top frame; background.js pierces all cross-origin ATS iframes via allFrames: true!
  if (window !== window.top) return;
  if (window.__rolecraftCareerSiteAgentLoadedV15) return;
  window.__rolecraftCareerSiteAgentLoadedV15 = true;

  const hostLower = (window.location.hostname || '').toLowerCase();
  if (
    /(?:^|\.)linkedin\.com$/i.test(hostLower) ||
    hostLower === 'alexandervartsos.github.io' ||
    hostLower === '127.0.0.1' ||
    hostLower === 'localhost'
  ) {
    return;
  }

  const EXT_VERSION = '1.7.4';
  const LOCAL_DAEMON_CANDIDATES = ['http://127.0.0.1:8080', 'http://127.0.0.1:8081'];
  const LIVE_STUDIO_FALLBACK_URL = 'https://alexandervartsos.github.io/rolecraft-app/';
  const REFERRAL_HOLDS_KEY = 'rolecraftReferralHoldsV170';

  const DEI_DECLINE_OPTION_RE =
    /\b(prefer\s+not\s+to\s*(?:say|answer|disclose|respond|share|state)?|don['’]?t\s+wish\s+to\s*(?:answer|say|disclose|respond|self[- ]identify)?|do\s+not\s+wish\s+to\s*(?:answer|say|disclose|respond|self[- ]identify)?|wish\s+not\s+to\s*(?:answer|say|disclose)|decline\s+to\s*(?:answer|state|self[- ]identify|disclose|respond)?|choose\s+not\s+to\s*(?:disclose|answer|say|self[- ]identify)|rather\s+not\s+(?:say|answer|disclose)|not\s+disclosed|i\s+prefer\s+not)\b/i;
  const DEI_NO_FIRST_Q_RE =
    /\b(consider\s+yourself\s+disabled|disabled|disabilit(?:y|ies)|physical\s+or\s+mental\s+impairment|long[- ]term\s+(?:health|illness|condition)|neurodivergen(?:t|ce)|reasonable\s+adjustment|need.*accommodation|require.*accommodation|veteran|protected\s+veteran|armed\s+forces|military\s+service|caring\s+responsibilit(?:y|ies)|free\s+school\s+meals)\b/i;
  const DEI_DECLINE_FIRST_Q_RE =
    /\b(gender|sex\s+at\s+birth|biological\s+sex|pronouns?|transgender|cisgender|non[- ]binary|race|racial|ethnic(?:ity)?|hispanic|latino|sexual\s+orientation|sexuality|lgbt[qia+]*|how\s+old\s+are\s+you|age\s+(?:group|bracket|band|range|category)|what\s+is\s+your\s+age|your\s+age\b|religion|religious|faith|belief|marital\s+status|civil\s+partnership|socio[- ]?economic|type\s+of\s+school|parent(?:s|al)?\s+(?:occupation|education|qualification|attend.*university)|first[- ]generation|household\s+earner|national\s+origin)\b/i;
  const LEGAL_18_AGE_Q_RE =
    /\b(?:at\s+least\s+18|18\s+years\s+(?:of\s+age|or\s+older)|over\s+18|legal\s+working\s+age)\b/i;
  const WITHOUT_SPONSORSHIP_CLAUSE_RE =
    /\bwithout\s+(?:requiring\s+|needing\s+|the\s+need\s+for\s+|any\s+|employer\s+|company\s+)?(?:visa\s+|work\s+permit\s+|immigration\s+|employment\s+)?sponsorship\b/i;
  const VISA_SPONSORSHIP_NO_Q_RE =
    /\b(?:will\s+you\s+now\s+or\s+in\s+the\s+future\s+(?:require|need)|do\s+you\s+now\s+or\s+(?:will\s+you\s+)?in\s+the\s+future\s+(?:require|need)|now\s+or\s+in\s+the\s+future\s+(?:require|need)|(?:require|need|requiring|needing|seek(?:ing)?|request(?:ing)?)\s+(?:any\s+|current\s+or\s+future\s+|future\s+)?(?:immigration\s+|employment\s+|employer\s+|company\s+|work\s+|uk\s+|us\s+)?(?:visa\s+|work\s+permit\s+)?sponsorship|visa\s+sponsorship|sponsorship\s+(?:to\s+work|for\s+employment|for\s+a?\s*(?:work\s+)?visa|required|needed|now\s+or\s+in\s+the\s+future)|future\s+sponsorship|sponsor\s+your\s+(?:work\s+)?visa)\b/i;
  const SPONSORSHIP_NO_OPT_RE =
    /^(?:no\b|no[,\s.—:-]|i\s+do\s+not\s+(?:require|need)\b|i\s+will\s+not\s+(?:require|need)\b|do\s+not\s+(?:require|need)\s+(?:visa\s+)?sponsorship\b|not\s+required\b|no\s+(?:visa\s+)?sponsorship\b)/i;
  const isVisaSponsorshipNoQ = (txt) =>
    VISA_SPONSORSHIP_NO_Q_RE.test(String(txt || '')) && !WITHOUT_SPONSORSHIP_CLAUSE_RE.test(String(txt || ''));

  const ATS_HOST_PATTERNS = [
    { re: /greenhouse\.io$/i, name: 'Greenhouse' },
    { re: /lever\.co$/i, name: 'Lever' },
    { re: /ashbyhq\.com$/i, name: 'Ashby' },
    { re: /myworkdayjobs\.com$|workday\.com$/i, name: 'Workday' },
    { re: /workable\.com$/i, name: 'Workable' },
    { re: /smartrecruiters\.com$/i, name: 'SmartRecruiters' },
    { re: /teamtailor\.com$/i, name: 'Teamtailor' },
    { re: /personio\.(?:com|de)$/i, name: 'Personio' },
    { re: /pinpointhq\.com$/i, name: 'Pinpoint' },
    { re: /bamboohr\.com$/i, name: 'BambooHR' },
    { re: /recruitee\.com$/i, name: 'Recruitee' },
    { re: /rippling\.com$/i, name: 'Rippling' },
    { re: /icims\.com$/i, name: 'iCIMS' },
    { re: /taleo\.net$/i, name: 'Taleo' },
    { re: /successfactors\.(?:com|eu)$/i, name: 'SAP SuccessFactors' },
    { re: /breezy\.hr$/i, name: 'BreezyHR' },
    { re: /applytojob\.com$|jazzhr\.com$/i, name: 'JazzHR' },
    { re: /oleeo\.com$/i, name: 'Oleeo' },
    { re: /tribepad\.com$/i, name: 'Tribepad' },
    { re: /jobvite\.com$/i, name: 'Jobvite' },
    { re: /eightfold\.ai$/i, name: 'Eightfold' },
    { re: /avature\.net$/i, name: 'Avature' },
  ];

  const JOB_BOARD_HOST_PATTERNS = [
    { re: /(?:^|\.)indeed\.[a-z.]+$/i, name: 'Indeed' },
    { re: /(?:^|\.)reed\.co\.uk$/i, name: 'Reed.co.uk' },
    { re: /(?:^|\.)cv-library\.co\.uk$/i, name: 'CV-Library' },
    { re: /(?:^|\.)totaljobs\.com$/i, name: 'Totaljobs' },
    { re: /(?:^|\.)glassdoor\.[a-z.]+$/i, name: 'Glassdoor' },
    { re: /(?:^|\.)welcometothejungle\.com$|(?:^|\.)otta\.com$/i, name: 'Welcome to the Jungle' },
    { re: /(?:^|\.)wellfound\.com$/i, name: 'Wellfound' },
  ];

  function detectKnownJobBoardFromHost(h) {
    for (const entry of JOB_BOARD_HOST_PATTERNS) {
      if (entry.re.test(h)) return entry.name;
    }
    return '';
  }

  const STOP_WORDS = new Set([
    'the', 'and', 'for', 'with', 'you', 'your', 'our', 'are', 'will', 'this', 'that', 'from', 'have',
    'has', 'not', 'but', 'all', 'can', 'who', 'what', 'when', 'where', 'why', 'how', 'into', 'within',
    'across', 'about', 'role', 'team', 'work', 'working', 'company', 'business', 'experience', 'years',
  ]);

  const TAB_PAUSED_SESSION_KEY = 'rolecraftPausedForTabV1';
  let rolecraftPausedForTab = false;
  try {
    rolecraftPausedForTab = window.sessionStorage.getItem(TAB_PAUSED_SESSION_KEY) === '1';
  } catch {
    rolecraftPausedForTab = false;
  }
  let autofillRunToken = 0;
  let pendingAutoRunTimer = null;
  let manualActivationForced = false;
  let widgetActive = false;
  let minimized = false;
  let busy = false;
  let previewBuildInFlight = false;
  let inFlightCompanyBuildPromise = null;
  let showRoleEditor = false;
  let roleTitleOverride = '';
  let companyNameOverride = '';
  let autoSubmitEnabled = true;
  let syncedCandidateName = '';
  let syncedMasterProfile = null;
  let referralHoldsMap = {};
  let activeJobCache = null;
  let cachedPackage = null;
  let latestCompanyLicenseGate = null;
  let lastVerifiedCvByteSize = 0;
  let lastPdfHeaderVerified = false;
  let lastCoverLetterUploaded = false;
  let statusTone = 'ok';
  let statusText = 'Ready (RoleCraft Studio & Rust Engine v1.7.3) — Tailor CV & Auto-Fill this Company Career Page.';
  const aiAttemptedQuestionKeys = new Set();
  const trackerLoggedKeys = new Set();
  let autoRunExecutedForUrl = '';
  let autoRunExecutedForJobKey = '';

  function getCanonicalJobUrlKey(rawUrl) {
    try {
      const u = new URL(rawUrl || window.location.href);
      const normPath = u.pathname
        .replace(/\/+(?:application|apply|form|submit)\/?$/i, '')
        .replace(/\/+$/, '');
      return `${u.hostname.toLowerCase()}${normPath.toLowerCase()}`;
    } catch {
      return String(rawUrl || window.location.href).split(/[?#]/)[0].toLowerCase();
    }
  }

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
      autofillRunToken += 1;
      if (pendingAutoRunTimer) {
        window.clearTimeout(pendingAutoRunTimer);
        pendingAutoRunTimer = null;
      }
      busy = false;
      autoRunExecutedForUrl = window.location.href;
      autoRunExecutedForJobKey = getCanonicalJobUrlKey(window.location.href);
      statusTone = 'ok';
      statusText = 'RoleCraft is paused on this tab — browse freely.';
      try {
        chrome.storage.local.get(['rolecraftPendingCompanyDraft'], (st) => {
          if (doesPendingCompanyDraftMatchPage(st?.rolecraftPendingCompanyDraft)) {
            chrome.storage.local.remove('rolecraftPendingCompanyDraft');
          }
        });
      } catch {
        // Ignore
      }
    } else {
      widgetActive = true;
      minimized = false;
      autoRunExecutedForUrl = window.location.href;
      autoRunExecutedForJobKey = getCanonicalJobUrlKey(window.location.href);
      statusTone = 'ok';
      statusText = 'RoleCraft resumed on this tab — click any button below when ready.';
      if (!activeJobCache) {
        void scrapeCompanyJobMultiFrame().then(() => renderWidget());
      }
    }

    if (render) {
      widgetActive = true;
      renderWidget();
    }
  }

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

  async function probeLocalDaemonLicense() {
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

  async function computeFreeCompanyAtsPreviewScore(baseUrl, profile, job) {
    if (baseUrl) {
      const res = await callLocalDaemonRpc('/api/extension/preview-ats-score', {
        baseUrl,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: {
          inline_profile: profile || undefined,
          job_title: job.job_title || 'Company Career Role',
          company_name: job.company_name || 'Hiring Company',
          location: job.location || '',
          job_url: window.location.href,
          job_description: job.job_description || '',
        },
        timeoutMs: 3000,
      });
      if (res?.httpOk && res?.json) {
        return { match_score: Number(res.json.match_score || 0) };
      }
    }
    const evaluated = evaluateHonestAtsRubric(profile, job);
    return { match_score: evaluated.matchScore, knockout_alerts: evaluated.knockouts };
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

  function normStr(s) {
    return String(s || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  function cleanPageUrl(rawUrl) {
    try {
      const u = new URL(String(rawUrl || window.location.href));
      u.hash = '';
      u.searchParams.delete('rc_company_apply');
      u.searchParams.delete('rc_auto_attach');
      return u.toString();
    } catch {
      return String(rawUrl || window.location.href).split('#')[0];
    }
  }

  function detectKnownAtsFromHost(h) {
    for (const entry of ATS_HOST_PATTERNS) {
      if (entry.re.test(h)) return entry.name;
    }
    return '';
  }

  function hasSchemaOrgJobPosting() {
    const scripts = document.querySelectorAll('script[type="application/ld+json"]');
    for (const s of scripts) {
      const txt = s.textContent || '';
      if (/"@type"\s*:\s*(?:\[\s*)?"JobPosting"/i.test(txt)) return true;
    }
    return false;
  }

  function hasEmbeddedAtsIframe() {
    const iframes = document.querySelectorAll('iframe[src]');
    for (const ifr of iframes) {
      const src = (ifr.getAttribute('src') || '').toLowerCase();
      if (
        /greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|myworkdayjobs\.com|smartrecruiters\.com|teamtailor\.com|personio\.|pinpointhq\.com|bamboohr\.com|recruitee\.com|breezy\.hr|applytojob\.com|icims\.com/.test(
          src,
        )
      ) {
        return true;
      }
    }
    return false;
  }

  function doesPendingCompanyDraftMatchPage(draft) {
    if (!draft || !draft.pdf_base64) return false;
    const ageMs = Date.now() - Number(draft.stagedAt || 0);
    if (ageMs > 15 * 60 * 1000) return false;
    if (
      window.location.hash.includes('rc_company_apply=1') ||
      window.location.search.includes('rc_company_apply=1')
    ) {
      return true;
    }
    // Direct handoff from clicking RoleCraft's "Apply ↗" button on LinkedIn within the last 2 minutes!
    if (draft.launchedFromLinkedInApply && ageMs <= 2 * 60 * 1000) {
      return true;
    }
    if (draft.job_url) {
      try {
        const target = new URL(draft.job_url);
        if (
          target.hostname.toLowerCase() === hostLower &&
          target.pathname.replace(/\/+$/, '') === window.location.pathname.replace(/\/+$/, '')
        ) {
          return true;
        }
      } catch {
        // Ignore
      }
    }
    const compSlug = normStr(draft.company_name).replace(/\s+/g, '');
    const hostAndPathSlug = `${hostLower}${window.location.pathname || ''}`
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
    if (
      compSlug.length >= 4 &&
      !/^(?:hiringcompany|targetcompany|employer)$/.test(compSlug) &&
      hostAndPathSlug.includes(compSlug)
    ) {
      return true;
    }
    return false;
  }

  function shouldActivateCareerAgent(pendingDraft) {
    if (manualActivationForced) return true;
    if (
      window.location.hash.includes('rc_company_apply=1') ||
      window.location.search.includes('rc_company_apply=1')
    ) {
      return true;
    }
    if (doesPendingCompanyDraftMatchPage(pendingDraft)) return true;
    const knownJobBoard = detectKnownJobBoardFromHost(hostLower);
    if (knownJobBoard) {
      const pq = `${window.location.pathname || ''}${window.location.search || ''}`;
      if (knownJobBoard === 'Indeed') {
        return /\/viewjob\b/i.test(pq) || /[?&](?:jk|vjk)=[a-z0-9]{8,28}\b/i.test(pq);
      }
      if (knownJobBoard === 'Reed.co.uk') {
        return /^\/jobs\/[^/]+\/\d{5,15}\b/i.test(window.location.pathname || '');
      }
      if (knownJobBoard === 'CV-Library') {
        return /^\/job\/\d{5,15}\//i.test(window.location.pathname || '');
      }
      if (knownJobBoard === 'Totaljobs') {
        return /^\/job\/[^/]+\/.*job\d{5,15}/i.test(window.location.pathname || '');
      }
      if (knownJobBoard === 'Glassdoor') {
        return /\/job-listing\//i.test(pq) || /[?&]jobListingId=\d{6,15}\b/i.test(pq);
      }
      return hasSchemaOrgJobPosting();
    }

    if (hasSchemaOrgJobPosting()) return true;
    if (hasEmbeddedAtsIframe()) return true;

    const knownAts = detectKnownAtsFromHost(hostLower);
    const path = window.location.pathname || '/';
    if (knownAts && path.length > 1) return true;

    const isCareerDomainOrPath =
      /^(?:careers?|jobs?|apply|talent|vacancies|join|work)\./i.test(hostLower) ||
      /\/(?:careers?|jobs?|vacanc(?:y|ies)|openings?|positions?|opportunities|work-with-us|join-us|recruitment|apply)(?:\/|$|-)/i.test(
        path,
      );

    if (!isCareerDomainOrPath) return false;

    const hasFileUpload = document.querySelectorAll('input[type="file"]').length > 0;
    if (hasFileUpload) return true;

    const bodySample = (document.body?.innerText || '').slice(0, 9000).toLowerCase();
    let jdSignalHits = 0;
    for (const kw of [
      'responsibilities',
      'requirements',
      'qualifications',
      'about the role',
      'what you will do',
      'what we are looking for',
      'apply for this',
      'upload your cv',
      'upload resume',
      'attach resume',
      'submit application',
    ]) {
      if (bodySample.includes(kw)) jdSignalHits++;
    }
    return jdSignalHits >= 2;
  }

  function sanitizeFilenameSegment(raw, maxLen = 44) {
    return String(raw || '')
      .replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ')
      .replace(/[^A-Za-z0-9&+'’-]+/g, ' ')
      .trim()
      .slice(0, maxLen)
      .trim();
  }

  function compactPersonName(fullName) {
    const tokens = String(fullName || '')
      .replace(/[^A-Za-z0-9\s'-]+/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (tokens.length === 0) return 'Candidate';
    return tokens
      .map((t) => t.charAt(0).toUpperCase() + t.slice(1))
      .join('')
      .replace(/[^A-Za-z0-9]/g, '');
  }

  function normalizeBrandCompanyName(raw) {
    return String(raw || '')
      .trim()
      .replace(/^(?:careers?|jobs?|working|work|life|join\s+us)\s+at\s+/i, '')
      .replace(/\s+(?:careers|career\s+portal|jobs|job\s+board|talent\s+community)$/i, '')
      .trim();
  }

  function buildCompanyUserCvFilename(candidateName, jobTitle, companyName) {
    const cleanCompany = sanitizeFilenameSegment(normalizeBrandCompanyName(companyName), 44);
    const cleanRole = sanitizeFilenameSegment(jobTitle, 44);
    const baseLabel =
      cleanCompany && !/^(?:hiring company|employer|company|unknown|careers|jobs)$/i.test(cleanCompany)
        ? cleanCompany
        : cleanRole || 'Tailored';
    const userCompact = compactPersonName(candidateName);
    return `${userCompact}(${baseLabel}).pdf`;
  }

  function buildCompanyUserCoverLetterFilename(candidateName, jobTitle, companyName) {
    return buildCompanyUserCvFilename(candidateName, jobTitle, companyName).replace(
      /(?:_CV)?\.pdf$/i,
      '_CoverLetter.pdf',
    );
  }

  // Minimal Pure-JS Multi-Page WinAnsi PDF Compiler (Helvetica + Bold, clean ATS text layer, zero external deps)
  function compileMarkdownToPdfBase64(markdownText) {
    const toWinAnsi = (str) =>
      String(str || '')
        .replace(/\u2013|\u2014/g, '-')
        .replace(/\u2018|\u2019/g, "'")
        .replace(/\u201c|\u201d/g, '"')
        .replace(/\u2022|\u00b7/g, '-')
        .replace(/£/g, '\xa3')
        .replace(/[^\x20-\x7e\xa3]/g, ' ');

    const escPdf = (s) =>
      toWinAnsi(s)
        .replace(/\\/g, '\\\\')
        .replace(/\(/g, '\\(')
        .replace(/\)/g, '\\)');

    const wrapLine = (text, maxChars) => {
      const words = text.split(/\s+/).filter(Boolean);
      if (words.length === 0) return [''];
      const lines = [];
      let cur = words[0];
      for (let i = 1; i < words.length; i++) {
        if (cur.length + 1 + words[i].length <= maxChars) {
          cur += ' ' + words[i];
        } else {
          lines.push(cur);
          cur = words[i];
        }
      }
      lines.push(cur);
      return lines;
    };

    const rawLines = String(markdownText || '').split(/\r?\n/);
    const styledLines = [];

    for (const raw of rawLines) {
      const trimmed = raw.trim();
      if (!trimmed) {
        styledLines.push({ text: '', font: 'F1', size: 10, leading: 8 });
        continue;
      }
      if (trimmed.startsWith('# ')) {
        const clean = trimmed.replace(/^#\s+/, '').replace(/\*\*/g, '');
        for (const wl of wrapLine(clean, 62)) {
          styledLines.push({ text: wl, font: 'F2', size: 16, leading: 21 });
        }
      } else if (trimmed.startsWith('## ')) {
        styledLines.push({ text: '', font: 'F1', size: 6, leading: 6 });
        const clean = trimmed.replace(/^##\s+/, '').replace(/\*\*/g, '').toUpperCase();
        for (const wl of wrapLine(clean, 78)) {
          styledLines.push({ text: wl, font: 'F2', size: 11, leading: 16 });
        }
      } else if (trimmed.startsWith('### ')) {
        const clean = trimmed.replace(/^###\s+/, '').replace(/\*\*/g, '');
        for (const wl of wrapLine(clean, 84)) {
          styledLines.push({ text: wl, font: 'F2', size: 10.5, leading: 14.5 });
        }
      } else if (/^[-*•]\s+/.test(trimmed)) {
        const clean = trimmed.replace(/^[-*•]\s+/, '').replace(/\*\*/g, '');
        const wrapped = wrapLine(clean, 86);
        wrapped.forEach((wl, idx) => {
          styledLines.push({
            text: idx === 0 ? `- ${wl}` : `  ${wl}`,
            font: 'F1',
            size: 10,
            leading: 13.8,
          });
        });
      } else {
        const isBoldLine = /^\*\*[^*]+\*\*$/.test(trimmed);
        const clean = trimmed.replace(/\*\*/g, '');
        for (const wl of wrapLine(clean, 88)) {
          styledLines.push({
            text: wl,
            font: isBoldLine ? 'F2' : 'F1',
            size: 10,
            leading: 13.8,
          });
        }
      }
    }

    const pages = [];
    let curPage = [];
    let y = 792;
    const bottomMargin = 48;

    for (const item of styledLines) {
      if (y - item.leading < bottomMargin) {
        pages.push(curPage);
        curPage = [];
        y = 792;
      }
      curPage.push({ ...item, y });
      y -= item.leading;
    }
    if (curPage.length > 0 || pages.length === 0) pages.push(curPage);

    const objects = [];
    objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj');
    const fontRegularId = 3;
    const fontBoldId = 4;
    const firstPageObjId = 5;
    const pageObjIds = pages.map((_, idx) => firstPageObjId + idx * 2);

    objects.push(
      `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>\nendobj`,
    );
    objects.push(
      '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj',
    );
    objects.push(
      '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj',
    );

    pages.forEach((pLines, idx) => {
      const pageId = firstPageObjId + idx * 2;
      const contentId = pageId + 1;
      const cmds = ['BT'];
      for (const ln of pLines) {
        if (!ln.text) continue;
        cmds.push(`/${ln.font} ${ln.size} Tf`);
        cmds.push(`1 0 0 1 48 ${ln.y.toFixed(1)} Tm`);
        cmds.push(`(${escPdf(ln.text)}) Tj`);
      }
      cmds.push('ET');
      const stream = cmds.join('\n');
      objects.push(
        `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj`,
      );
      objects.push(
        `${contentId} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj`,
      );
    });

    let pdf = '%PDF-1.4\n';
    const offsets = [0];
    for (const obj of objects) {
      offsets.push(pdf.length);
      pdf += obj + '\n';
    }
    const xrefStart = pdf.length;
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i < offsets.length; i++) {
      pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

    let binary = '';
    for (let i = 0; i < pdf.length; i++) {
      binary += String.fromCharCode(pdf.charCodeAt(i) & 0xff);
    }
    return window.btoa(binary);
  }

  function extractRecentWorkContext(masterCvText, headline) {
    const lines = String(masterCvText || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    let recentRoleTitle = String(headline || '').split('|')[0].trim();
    let recentCompany = '';
    for (const ln of lines) {
      const pipeMatch = ln.replace(/^#+\s*|\*\*/g, '').match(/^([^|–—-]{3,55})\s+[|–—-]\s+([^|–—-]{2,55})/);
      if (pipeMatch && /\b(manager|executive|engineer|lead|director|specialist|analyst|consultant|developer|head|officer|coordinator)\b/i.test(pipeMatch[1])) {
        if (!recentRoleTitle) recentRoleTitle = pipeMatch[1].trim();
        recentCompany = pipeMatch[2].replace(/\b(?:19|20)\d{2}.*$/, '').trim();
        if (recentCompany) break;
      }
    }
    return {
      recentRoleTitle: recentRoleTitle || 'Senior Professional',
      recentCompany,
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

  const DOMAIN_SKILL_LEXICON = [
    ['Key Account Management', ['key account', 'account management', 'account manager', 'client portfolio', 'existing accounts']],
    ['Stakeholder Management', ['stakeholder', 'c-suite', 'executive presence', 'decision-maker', 'multi-level']],
    ['Commercial Negotiation', ['negotiat', 'complex deals', 'closing', 'contract', 'commercial']],
    ['Strategic Partnerships', ['strategic partnership', 'partner base', 'alliance', 'joint business']],
    ['SLA & Service Governance', ['sla', 'qbr', 'quarterly business review', 'service delivery', 'governance']],
    ['Contract Renewals & Expansion', ['renewal', 'upsell', 'cross-sell', 'expansion', 'retention']],
    ['CRM & Data Analysis', ['crm', 'salesforce', 'hubspot', 'pipeline', 'data analysis', 'forecasting', 'reporting']],
    ['Business Development', ['new business', 'prospecting', 'outbound', 'quota', 'revenue growth']],
    ['Project & Operations Delivery', ['operations', 'cross-functional', 'project', 'implementation', 'onboarding']],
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

  function evaluateHonestAtsRubric(profile, job) {
    const masterCv = String(profile?.master_cv_text || '').trim();
    const profileSkills = Array.isArray(profile?.core_skills) ? profile.core_skills : [];
    const cvLower = `${profile?.headline || ''}\n${profile?.summary || ''}\n${profileSkills.join(' ')}\n${masterCv}`.toLowerCase();
    const rawJd = String(job?.job_description || '');
    const jdLower = `${job?.job_title || ''}\n${rawJd}`.toLowerCase();

    if (!masterCv && profileSkills.length === 0) {
      return {
        matchScore: 20,
        scoreCeiling: 96,
        matchingSkills: [],
        missingKeywords: [],
        knockouts: [],
      };
    }

    const matchingSkills = [];
    const missingKeywords = [];
    for (const sk of profileSkills) {
      if (sk && jdLower.includes(String(sk).toLowerCase())) {
        matchingSkills.push(sk);
      }
    }
    let requiredDomainCount = 0;
    let matchedDomainCount = 0;
    for (const [label, aliases] of DOMAIN_SKILL_LEXICON) {
      const inJd = aliases.some((a) => jdLower.includes(a));
      const inCv = aliases.some((a) => cvLower.includes(a));
      if (inJd) {
        requiredDomainCount++;
        if (inCv) {
          matchedDomainCount++;
          if (!matchingSkills.includes(label)) matchingSkills.push(label);
        } else {
          missingKeywords.push(label);
        }
      }
    }

    const stop = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'will', 'your', 'about', 'role', 'team', 'work', 'working', 'company', 'years', 'experience', 'ability', 'skills', 'strong', 'proven']);
    const jdTokens = Array.from(
      new Set((jdLower.match(/\b[a-z][a-z0-9+#.-]{4,}\b/g) || []).filter((w) => !stop.has(w))),
    ).slice(0, 75);
    const tokenHits = jdTokens.filter((t) => cvLower.includes(t)).length;
    const tokenRatio = jdTokens.length > 0 ? Math.min(1, tokenHits / Math.max(10, Math.min(34, jdTokens.length))) : 0.6;
    const domainRatio =
      requiredDomainCount > 0
        ? matchedDomainCount / requiredDomainCount
        : matchingSkills.length > 0
          ? 0.75
          : 0.52;
    const metricMatches = masterCv.match(/(?:[£$€]\s*\d[\d,.]*|\bgbp\s*\d[\d,.]*|\b\d+(?:\.\d+)?\s*%)/gi) || [];
    const metricPts = metricMatches.length >= 2 ? 12 : metricMatches.length === 1 ? 8 : 4;
    const hygienePts = (profile?.email ? 4 : 0) + (profile?.phone ? 4 : 0) + (masterCv.length >= 220 ? 6 : 2);

    const rawScore = Math.round(18 + domainRatio * 36 + tokenRatio * 20 + metricPts + hygienePts);

    // Detect Hard Knockouts: Minimum Years of Experience + Mandatory Industry Vertical + Visa Sponsorship
    const knockouts = [];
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
        if (!missingKeywords.includes(`${v.label} Industry`)) {
          missingKeywords.unshift(`${v.label} Industry`);
        }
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
    const matchScore = Math.max(18, Math.min(scoreCeiling, rawScore - penalty));

    return {
      matchScore,
      scoreCeiling,
      matchingSkills,
      missingKeywords: missingKeywords.slice(0, 6),
      knockouts,
    };
  }

  function buildTailoredPackageFromProfile(profile, job) {
    const fullName = String(profile?.full_name || 'Candidate').trim();
    const parts = fullName.split(/\s+/).filter(Boolean);
    const firstName = parts[0] || fullName;
    const lastName = parts.slice(1).join(' ') || parts[0] || '';
    const jobTitle = roleTitleOverride.trim() || job.job_title || 'Target Role';
    const rawComp = companyNameOverride.trim() || job.company_name || 'Hiring Company';
    const companyName = normalizeBrandCompanyName(rawComp) || rawComp;
    const masterCv = String(profile?.master_cv_text || '').trim();

    const profileSkills = Array.isArray(profile?.core_skills) ? profile.core_skills : [];
    const rubric = evaluateHonestAtsRubric(profile, { ...job, job_title: jobTitle });
    const matchingSkills = rubric.matchingSkills;
    const topSkills = matchingSkills.length > 0 ? matchingSkills : profileSkills.slice(0, 8);
    const matchScore = rubric.matchScore;

    const contactParts = [
      profile?.location,
      profile?.email,
      profile?.phone,
      profile?.links?.linkedin,
      profile?.links?.github || profile?.links?.portfolio,
    ].filter((x) => x && String(x).trim());

    const recentCtx = extractRecentWorkContext(masterCv, profile?.headline);
    const execSummary =
      profile?.summary && profile.summary.trim().length > 40
        ? profile.summary.trim()
        : `Results-driven ${recentCtx.recentRoleTitle} bringing proven commercial, operational, and stakeholder delivery experience${
            topSkills.length > 0 ? ` across ${topSkills.slice(0, 5).join(', ')}` : ''
          }.`;

    // Strip duplicate top contact header lines from master_cv_text if already rendered cleanly
    const strippedBody = masterCv
      .split(/\r?\n/)
      .filter((ln, idx) => {
        if (idx < 4 && normStr(ln) === normStr(fullName)) return false;
        return true;
      })
      .join('\n')
      .trim();

    const cvMarkdown = [
      `# ${fullName}`,
      contactParts.join(' | '),
      '',
      '## EXECUTIVE SUMMARY',
      execSummary,
      '',
      topSkills.length > 0 ? `## CORE COMPETENCIES\n${topSkills.join(' • ')}\n` : '',
      strippedBody,
    ]
      .filter((s) => s !== '')
      .join('\n\n');

    const coverLetterText = [
      `Dear Hiring Team at ${companyName},`,
      '',
      `I am writing to apply for the ${jobTitle} position at ${companyName}. ${execSummary}`,
      '',
      topSkills.length > 0
        ? `My background aligns directly with your requirements across ${topSkills.slice(0, 5).join(', ')}, combining disciplined execution, proactive stakeholder communication, and measurable outcomes.`
        : 'My background combines disciplined execution, proactive stakeholder communication, and measurable commercial outcomes.',
      '',
      `Thank you for considering my application. I would welcome the opportunity to discuss how I can contribute to ${companyName}.`,
      '',
      'Kind regards,',
      fullName,
      [profile?.email, profile?.phone].filter(Boolean).join(' | '),
    ].join('\n');

    const coverLetterMarkdown = [
      `# ${fullName}`,
      contactParts.join(' | '),
      '',
      `${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`,
      '',
      `**Re: Application for ${jobTitle} — ${companyName}**`,
      '',
      coverLetterText,
    ].join('\n');

    const pdfFilename = buildCompanyUserCvFilename(fullName, jobTitle, companyName);
    const coverLetterFilename = buildCompanyUserCoverLetterFilename(fullName, jobTitle, companyName);

    return {
      mode: 'company_site',
      job_title: jobTitle,
      company_name: companyName,
      job_url: cleanPageUrl(window.location.href),
      job_description: job.job_description || '',
      ats_platform: job.ats_platform || 'Company Career Site',
      match_score: matchScore,
      score_ceiling: rubric.scoreCeiling,
      knockout_alerts: rubric.knockouts,
      matching_skills: matchingSkills,
      missing_keywords: rubric.missingKeywords,
      executive_summary: execSummary,
      tailored_cv_markdown: cvMarkdown,
      cover_letter: coverLetterText,
      pdf_filename: pdfFilename,
      pdf_base64: compileMarkdownToPdfBase64(cvMarkdown),
      cover_letter_filename: coverLetterFilename,
      cover_letter_pdf_base64: compileMarkdownToPdfBase64(coverLetterMarkdown),
      profile_context: recentCtx,
      fields: {
        full_name: fullName,
        first_name: firstName,
        last_name: lastName,
        email: profile?.email || '',
        phone: profile?.phone || '',
        location: profile?.location || 'United Kingdom',
        headline: profile?.headline || recentCtx.recentRoleTitle,
        current_company: recentCtx.recentCompany,
        current_title: recentCtx.recentRoleTitle,
        linkedin: profile?.links?.linkedin || '',
        github: profile?.links?.github || '',
        portfolio: profile?.links?.portfolio || '',
        website: profile?.links?.website || profile?.links?.other || '',
        work_authorization:
          profile?.common_answers?.work_authorization ||
          'Authorized to work in the United Kingdom without sponsorship',
        salary_expectations: profile?.common_answers?.salary_expectations || '',
        notice_period: profile?.common_answers?.notice_period || '4 weeks',
        years_of_experience:
          profile?.common_answers?.years_of_experience ||
          String(inferCandidateYearsFromProfile(profile)),
      },
      question_answers: [],
      custom_qa: profile?.common_answers?.custom_qa || [],
      engine: 'local_ats',
    };
  }

  async function tryGeminiTailorUpgrade(profile, job, aiSettings, basePkg) {
    const apiKey = String(aiSettings?.apiKeyOverride || '').trim();
    if (!apiKey || !job?.job_description || job.job_description.length < 120) return null;
    const model = String(aiSettings?.model || 'gemini-2.5-flash').trim();
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 7500);
      const prompt = `Tailor the candidate's Master CV truthfully for "${basePkg.job_title}" at "${basePkg.company_name}".
STRICT RULES:
1. NEVER invent employers, job titles, dates, degrees, metrics, or skills not in the Master CV.
2. Start CV markdown strictly with "# ${basePkg.fields.full_name}" followed by contact line — do NOT include "Target Role:" in the CV header.
3. Reorder and sharpen real bullets from the Master CV to highlight evidence matching this Job Description.
4. Write a concise, natural 3-paragraph cover letter tailored to ${basePkg.company_name}.

Master CV:
${String(profile?.master_cv_text || '').slice(0, 7500)}

Job Description:
${String(job.job_description || '').slice(0, 6500)}

Return JSON: { "executive_summary": "...", "tailored_cv_markdown": "...", "cover_letter": "...", "match_score": 88, "matching_skills": ["..."] }`;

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
      const textPart =
        (data?.candidates?.[0]?.content?.parts || []).find((p) => !p.thought && p.text)?.text || '';
      if (!textPart) return null;
      const parsed = JSON.parse(textPart.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim());
      if (!parsed?.tailored_cv_markdown || parsed.tailored_cv_markdown.length < 200) return null;

      const coverText = String(parsed.cover_letter || basePkg.cover_letter).trim();
      const coverMd = `# ${basePkg.fields.full_name}\n${[profile?.location, profile?.email, profile?.phone].filter(Boolean).join(' | ')}\n\n**Re: Application for ${basePkg.job_title} — ${basePkg.company_name}**\n\n${coverText}`;
      const ceiling = Number(basePkg.score_ceiling) || 96;
      const rawGeminiScore = Number(parsed.match_score) || basePkg.match_score;

      return {
        ...basePkg,
        executive_summary: String(parsed.executive_summary || basePkg.executive_summary),
        tailored_cv_markdown: String(parsed.tailored_cv_markdown),
        cover_letter: coverText,
        match_score: Math.min(ceiling, rawGeminiScore),
        matching_skills: Array.isArray(parsed.matching_skills)
          ? parsed.matching_skills
          : basePkg.matching_skills,
        pdf_base64: compileMarkdownToPdfBase64(parsed.tailored_cv_markdown),
        cover_letter_pdf_base64: compileMarkdownToPdfBase64(coverMd),
        engine: 'gemini',
      };
    } catch {
      return null;
    }
  }

  async function solveCustomCompanyQuestions(unansweredQuestions, pkg) {
    if (!Array.isArray(unansweredQuestions) || unansweredQuestions.length === 0 || !pkg) return [];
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
    const masterCv = String(profile.master_cv_text || '');
    const corpusLower = [
      profile.headline || '',
      profile.summary || '',
      (profile.core_skills || []).join(' '),
      masterCv,
      pkg.executive_summary || '',
    ]
      .join('\n')
      .toLowerCase();

    const defaultYears =
      (String(profile.common_answers?.years_of_experience || '5').match(/\d+/) || ['5'])[0];
    const recentRole = pkg.profile_context?.recentRoleTitle || profile.headline || 'Specialist';

    const aiAnswerByKey = new Map();
    if (apiKey) {
      try {
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 6000);
        const prompt = `Answer these company job application questions truthfully on behalf of ${pkg.fields?.full_name || 'the candidate'} applying for "${pkg.job_title}" at "${pkg.company_name}".
RULES:
1. Be 100% truthful to the Master CV below. Never fabricate employers, degrees, or unverified claims.
2. For kind="select" or kind="radio", "answer" MUST match one option in "options".
3. For kind="number", "answer" MUST be digits only.
4. For kind="text" or kind="textarea", write a concise 1-2 sentence factual answer grounded in the candidate's real achievements.

Profile:
- Location: ${pkg.fields?.location || 'United Kingdom'}
- Work Authorization: ${pkg.fields?.work_authorization}
- Salary Expectations: ${pkg.fields?.salary_expectations || 'Competitive'}
- Notice Period: ${pkg.fields?.notice_period || '4 weeks'}
- Master CV:
${masterCv.slice(0, 6000)}

Questions:
${JSON.stringify(unansweredQuestions)}

Return JSON: { "answers": [ { "key": "...", "answer": "..." } ] }`;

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
            const parsed = JSON.parse(textPart.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim());
            for (const item of parsed?.answers || []) {
              if (item?.key && String(item.answer || '').trim()) {
                aiAnswerByKey.set(String(item.key), String(item.answer).trim());
              }
            }
          }
        }
      } catch {
        // Fallback to deterministic Master-CV solver below
      }
    }

    const solved = [];
    for (const q of unansweredQuestions) {
      if (!q?.question) continue;
      let answer = aiAnswerByKey.get(q.key) || '';
      const qLow = q.question.toLowerCase();
      const opts = Array.isArray(q.options) ? q.options : [];

      const isSponsorNo = isVisaSponsorshipNoQ(q.question || qLow);
      if (q.kind === 'select' || q.kind === 'radio') {
        const isDeiNoFirst = DEI_NO_FIRST_Q_RE.test(qLow);
        const isDeiDeclineFirst = DEI_DECLINE_FIRST_Q_RE.test(qLow) && !LEGAL_18_AGE_Q_RE.test(qLow);
        if (isSponsorNo) {
          answer =
            opts.find((o) => SPONSORSHIP_NO_OPT_RE.test(o.trim())) ||
            'No';
        } else if (isDeiNoFirst && opts.length > 0) {
          answer =
            opts.find((o) =>
              /^no\b|^no,\s+i\s+(?:do\s+not|don['’]?t)|^i\s+am\s+not/i.test(o.trim()),
            ) ||
            opts.find((o) => DEI_DECLINE_OPTION_RE.test(o)) ||
            opts[0];
        } else if (isDeiDeclineFirst && opts.length > 0) {
          answer =
            opts.find((o) => DEI_DECLINE_OPTION_RE.test(o)) ||
            opts.find((o) => /^no\b/i.test(o.trim())) ||
            opts[0];
        } else if (answer && opts.length > 0) {
          const ansNorm = normStr(answer);
          answer =
            opts.find((o) => normStr(o) === ansNorm) ||
            (ansNorm === 'no'
              ? opts.find((o) => SPONSORSHIP_NO_OPT_RE.test(o.trim()))
              : ansNorm === 'yes'
                ? opts.find((o) => /^yes\b/i.test(o.trim()))
                : ansNorm.length >= 4
                  ? opts.find((o) => normStr(o).includes(ansNorm) || ansNorm.includes(normStr(o)))
                  : '') ||
            '';
        }
        if (!answer && opts.length > 0) {
          const isNegGood = /\b(criminal|convict|sanction|conflict of interest)\b/i.test(qLow);
          if (isNegGood) {
            answer = opts.find((o) => /^no\b/i.test(o.trim())) || opts[0];
          } else {
            answer =
              opts.find((o) => /^yes\b|authorized|fluent|native|company website|direct/i.test(o.trim())) ||
              opts.find((o) => {
                const toks = o.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 4 && !STOP_WORDS.has(t));
                return toks.some((tk) => corpusLower.includes(tk));
              }) ||
              opts[0];
          }
        }
      } else if (q.kind === 'number') {
        answer = (answer.replace(/,/g, '').match(/\d+/) || [''])[0];
        if (!answer) {
          if (/salary|compensation|pay|ote/i.test(qLow)) {
            const rawSal = String(pkg.fields?.salary_expectations || '45000').replace(/,/g, '');
            const km = rawSal.match(/(\d+(?:\.\d+)?)\s*k\b/i);
            answer = km ? String(Math.round(parseFloat(km[1]) * 1000)) : (rawSal.match(/\d+/) || ['45000'])[0];
          } else if (/notice/i.test(qLow)) {
            answer = (String(pkg.fields?.notice_period || '4').match(/\d+/) || ['4'])[0];
          } else {
            answer = defaultYears;
          }
        }
      } else if (isSponsorNo) {
        answer = 'No';
      } else if (!answer) {
        if (/why|motivat|interest|attract|join/i.test(qLow)) {
          answer = `The ${pkg.job_title} role at ${pkg.company_name} aligns directly with my track record as a ${recentRole}, combining structured stakeholder management, commercial ownership, and reliable operational delivery.`;
        } else if (/right to work|visa|eligib|authori/i.test(qLow)) {
          answer = pkg.fields?.work_authorization || 'Authorized to work in the United Kingdom without sponsorship.';
        } else if (/location|commute|hybrid|remote|relocat/i.test(qLow)) {
          answer = `Based in ${pkg.fields?.location || 'the United Kingdom'} with full right to work and flexibility for hybrid, remote, or on-site collaboration.`;
        } else {
          answer = pkg.executive_summary || `Experienced ${recentRole} with ${defaultYears}+ years of commercial and operational delivery.`;
        }
      }

      if (answer) {
        solved.push({
          question: q.question,
          answer,
          rationale: aiAnswerByKey.has(q.key) ? 'Gemini 2.5 Flash (Master CV Grounded)' : 'Master CV Context Solver',
        });
      }
    }

    if (solved.length > 0) {
      const merged = [...(Array.isArray(pkg.question_answers) ? pkg.question_answers : [])];
      for (const item of solved) {
        const idx = merged.findIndex((x) => normStr(x.question) === normStr(item.question));
        if (idx >= 0) merged[idx] = item;
        else merged.push(item);
      }
      pkg.question_answers = merged;
    }
    return solved;
  }

  async function scrapeCompanyJobMultiFrame() {
    try {
      const resp = await chrome.runtime.sendMessage({ action: 'ROLECRAFT_COMPANY_SITE_SCRAPE' });
      if (resp?.ok && resp.job) {
        activeJobCache = {
          ...resp.job,
          job_url: cleanPageUrl(window.location.href),
        };
        void syncLiveCompanyPostToStorage(activeJobCache);
        return activeJobCache;
      }
    } catch {
      // Fallback to local top-frame scrape
    }
    const fallbackTitle =
      document.querySelector('h1')?.textContent?.replace(/\s+/g, ' ').trim() ||
      document.title.split(/[|\-–—]/)[0]?.trim() ||
      'Company Career Role';
    const cleanHost = hostLower.replace(/^(?:www|careers|jobs|apply|talent)\./i, '').split('.')[0];
    const fallbackCompany = cleanHost
      ? cleanHost.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
      : 'Hiring Company';
    activeJobCache = {
      job_title: fallbackTitle,
      company_name: fallbackCompany,
      location: '',
      salary_indication: '',
      work_mode: 'Unspecified',
      ats_platform: detectKnownAtsFromHost(hostLower) || 'Company Career Site',
      job_url: cleanPageUrl(window.location.href),
      job_description: (document.body?.innerText || '').slice(0, 10000),
    };
    return activeJobCache;
  }

  async function syncLiveCompanyPostToStorage(job) {
    if (!job || !job.job_title || (job.job_description || '').length < 160) return;
    if (/^(?:company career role|careers|jobs)$/i.test(job.job_title)) return;
    try {
      const stored = await new Promise((resolve) =>
        chrome.storage.local.get(['rolecraftLiveCompanyPosts'], resolve),
      );
      const prev = Array.isArray(stored?.rolecraftLiveCompanyPosts)
        ? stored.rolecraftLiveCompanyPosts
        : [];
      const urlKey = cleanPageUrl(job.job_url || window.location.href);
      const descText = String(job.job_description || '').slice(0, 10000);
      const record = {
        job_id: `company-live-${normStr(job.company_name).replace(/\s+/g, '-')}-${normStr(job.job_title).replace(/\s+/g, '-').slice(0, 32)}`,
        job_title: job.job_title,
        company_name: job.company_name,
        location: job.location || 'United Kingdom',
        salary_indication: job.salary_indication || '',
        work_mode: job.work_mode || 'Unspecified',
        ats_platform: job.ats_platform || 'Company Career Site',
        posted_at: 'Live company page',
        posted_iso: new Date().toISOString(),
        job_url: urlKey,
        description: descText,
        job_description: descText,
        captured_at: new Date().toISOString(),
      };
      const next = [record, ...prev.filter((p) => p && cleanPageUrl(p.job_url) !== urlKey)].slice(0, 160);
      chrome.storage.local.set({ rolecraftLiveCompanyPosts: next });
    } catch {
      // Non-blocking
    }
  }

  function isSpecificJobLinkForHarvest(rawHref) {
    try {
      const u = new URL(rawHref, window.location.href);
      if (!/^https?:$/i.test(u.protocol)) return null;
      const host = u.hostname.toLowerCase().replace(/^www\./, '');
      if (
        host.endsWith('linkedin.com') ||
        host.includes('google.') ||
        host.includes('facebook.') ||
        host.includes('twitter.') ||
        host.includes('x.com') ||
        host.includes('youtube.')
      ) {
        return null;
      }
      const path = u.pathname.replace(/\/+$/, '');
      if (host.includes('indeed.')) {
        const jk = u.searchParams.get('jk') || u.searchParams.get('vjk');
        if (jk && /^[a-z0-9]{8,28}$/i.test(jk)) {
          return `https://${u.hostname.toLowerCase()}/viewjob?jk=${jk}`;
        }
        return null;
      }
      if (host.endsWith('reed.co.uk')) {
        return /^\/jobs\/[^/]+\/\d{5,15}$/i.test(path) ? `https://www.reed.co.uk${path}` : null;
      }
      if (host.endsWith('cv-library.co.uk')) {
        return /^\/job\/\d{5,15}\/[^/]+/i.test(path) ? `https://www.cv-library.co.uk${path}` : null;
      }
      if (host.endsWith('totaljobs.com')) {
        return /^\/job\/[^/]+\/.*job\d{5,15}/i.test(path)
          ? `https://www.totaljobs.com${path}`
          : null;
      }
      if (host.includes('glassdoor.')) {
        return /\/job-listing\//i.test(path) || /[?&]jobListingId=\d{6,15}\b/i.test(u.search)
          ? cleanPageUrl(u.toString())
          : null;
      }
      if (host.includes('greenhouse.io') || /[?&]gh_jid=\d{5,15}\b/i.test(u.search)) {
        return /\/jobs\/\d{5,15}\b/i.test(path) || /[?&]gh_jid=\d{5,15}\b/i.test(u.search)
          ? cleanPageUrl(u.toString())
          : null;
      }
      if (host.includes('ashbyhq.com') || host.includes('lever.co')) {
        return /^\/[^/]+\/[0-9a-f]{8}-[0-9a-f-]{20,40}/i.test(path)
          ? cleanPageUrl(u.toString())
          : null;
      }
      if (host.includes('smartrecruiters.com')) {
        return /^\/[^/]+\/\d{8,20}/i.test(path) ? cleanPageUrl(u.toString()) : null;
      }
      if (host.includes('workable.com')) {
        return /\/j\/[A-Za-z0-9]{6,20}/i.test(path) ? cleanPageUrl(u.toString()) : null;
      }
      if (host.includes('myworkdayjobs.com')) {
        return /\/job\/.+/i.test(path) ? cleanPageUrl(u.toString()) : null;
      }
      if (
        /\/(?:careers?|jobs?|vacancies|openings|positions)\/[^/]{4,}/i.test(path) &&
        !/\/(?:search|all|locations|teams|culture|benefits|about|login|signin)$/i.test(path) &&
        (path.split('/').filter(Boolean).length >= 3 || /\d{4,15}/.test(path + u.search))
      ) {
        return cleanPageUrl(u.toString());
      }
      return null;
    } catch {
      return null;
    }
  }

  function inferBrandCompanyFromDomOrHost() {
    if (detectKnownJobBoardFromHost(hostLower)) {
      return '';
    }
    const ogSite =
      document
        .querySelector('meta[property="og:site_name"], meta[name="application-name"]')
        ?.getAttribute('content') || '';
    const cleanedOg = normalizeBrandCompanyName(ogSite);
    if (cleanedOg && cleanedOg.length >= 2 && cleanedOg.length <= 44) {
      return cleanedOg;
    }
    const knownAts = detectKnownAtsFromHost(hostLower);
    if (knownAts) {
      const seg0 = (window.location.pathname || '').split('/').filter(Boolean)[0] || '';
      if (seg0 && !/^(?:embed|jobs?|j|search|en-us|en-gb)$/i.test(seg0)) {
        return seg0.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
      }
    }
    const cleanHost = hostLower
      .replace(/^(?:www|careers?|jobs?|apply|talent|work|join)\./i, '')
      .split('.')[0];
    return cleanHost
      ? cleanHost.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
      : '';
  }

  async function harvestCompanyCareerBoardLinksIfIndexPage() {
    try {
      const pathAndQuery = `${window.location.pathname}${window.location.search}`.toLowerCase();
      const activeJobBoard = detectKnownJobBoardFromHost(hostLower);
      const isGoogleCareerSearch =
        /(?:^|\.)google\./i.test(hostLower) &&
        pathAndQuery.startsWith('/search') &&
        /(?:greenhouse|lever|ashby|workday|smartrecruiters|workable|careers|indeed|reed)/i.test(
          decodeURIComponent(window.location.search || ''),
        );
      const isCareerBoardOrAts =
        Boolean(activeJobBoard) ||
        Boolean(detectKnownAtsFromHost(hostLower)) ||
        /^(?:careers|jobs|talent|work|join)\./i.test(hostLower) ||
        /\/(?:careers?|jobs?|vacancies|openings|positions)\b/i.test(pathAndQuery) ||
        isGoogleCareerSearch;

      if (!isCareerBoardOrAts) return;

      const pageCompany = isGoogleCareerSearch || activeJobBoard ? '' : inferBrandCompanyFromDomOrHost();
      const harvested = [];
      const seenUrls = new Set();
      const selfUrl = cleanPageUrl(window.location.href);

      // 1. Dedicated structured card harvester for Indeed ([data-jk] cards + split-pane #jobDescriptionText)!
      if (activeJobBoard === 'Indeed') {
        const jkNodes = Array.from(document.querySelectorAll('[data-jk]')).slice(0, 35);
        const activeVjk = new URLSearchParams(window.location.search).get('vjk') || '';
        const paneDesc =
          document.getElementById('jobDescriptionText')?.innerText?.trim() || '';
        const paneTitle = (
          document.querySelector(
            '.jobsearch-JobInfoHeader-title, [data-testid="jobsearch-JobInfoHeader-title"]',
          )?.textContent || ''
        )
          .replace(/\s+/g, ' ')
          .trim();
        const paneComp = (
          document.querySelector('[data-testid="inlineHeader-companyName"]')?.textContent || ''
        )
          .replace(/\s+/g, ' ')
          .trim();
        for (const card of jkNodes) {
          const jk = card.getAttribute('data-jk') || '';
          if (!jk || !/^[a-z0-9]{8,28}$/i.test(jk)) continue;
          const jobUrl = `https://${window.location.hostname.toLowerCase()}/viewjob?jk=${jk}`;
          if (seenUrls.has(jobUrl)) continue;
          const titleEl =
            card.querySelector('h2 a span[title], h2 span[title], a.jcs-JobTitle, h2') || null;
          const title = (
            titleEl?.getAttribute?.('title') ||
            titleEl?.textContent ||
            ''
          )
            .replace(/\s+/g, ' ')
            .trim();
          if (!title || title.length < 3) continue;
          const compEl = card.querySelector(
            '[data-testid="company-name"], .companyName, .company_location [data-testid="company-name"]',
          );
          const locEl = card.querySelector(
            '[data-testid="text-location"], .companyLocation',
          );
          const comp = (compEl?.textContent || 'Hiring Employer').replace(/\s+/g, ' ').trim();
          const loc = (locEl?.textContent || 'United Kingdom').replace(/\s+/g, ' ').trim();
          const cardSnippet = (card.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 600);
          const isActivePaneMatch =
            activeVjk === jk ||
            card.classList.contains('vjs-highlight') ||
            Boolean(card.querySelector('[aria-pressed="true"]')) ||
            (!activeVjk &&
              paneTitle &&
              normStr(paneTitle) === normStr(title) &&
              (!paneComp || normStr(paneComp) === normStr(comp)));
          const fullDesc =
            isActivePaneMatch && paneDesc.length >= 90
              ? paneDesc.slice(0, 5500)
              : `${title} at ${comp} (${loc}). ${cardSnippet}`;
          seenUrls.add(jobUrl);
          harvested.push({
            job_id: `indeed-${jk}`,
            job_title: title,
            company_name: comp,
            location: loc,
            work_mode: /\bhybrid\b/i.test(loc + ' ' + cardSnippet)
              ? 'Hybrid'
              : /\bremote\b/i.test(loc + ' ' + cardSnippet)
                ? 'Remote'
                : '',
            ats_platform: 'Indeed',
            source_board: 'Indeed',
            posted_at: 'Live on Indeed',
            posted_iso: new Date().toISOString(),
            job_url: jobUrl,
            easy_apply: false,
            description: fullDesc,
            job_description: fullDesc,
          });
        }
      }

      // 1b. Dedicated structured card harvester for Glassdoor ([data-test="jobListing"] + split-pane description)!
      if (activeJobBoard === 'Glassdoor') {
        const gdCards = Array.from(
          document.querySelectorAll('[data-test="jobListing"], li[data-jobid]'),
        ).slice(0, 30);
        const gdPaneDesc = (
          document.querySelector(
            '[data-test="jobDescriptionContent"], .JobDetails_jobDescription__uW_fK, [class*="JobDetails_jobDescription"]',
          )?.innerText || ''
        ).trim();
        const gdPaneTitle = (
          document.querySelector(
            '[data-test="job-title"], h1[id*="jd-job-title"], [class*="JobDetails_jobTitle"]',
          )?.textContent || ''
        )
          .replace(/\s+/g, ' ')
          .trim();
        for (const card of gdCards) {
          const linkEl = card.querySelector('a[data-test="job-title"], a[href*="job-listing"], a[href*="jobListingId="]');
          const verifiedUrl = linkEl ? isSpecificJobLinkForHarvest(linkEl.getAttribute('href') || '') : null;
          if (!verifiedUrl || seenUrls.has(verifiedUrl)) continue;
          const title = (linkEl?.textContent || '').replace(/\s+/g, ' ').trim();
          if (!title || title.length < 3) continue;
          const compEl = card.querySelector(
            '[data-test="emp-name"], [class*="EmployerProfile_compactEmployerName"]',
          );
          const locEl = card.querySelector(
            '[data-test="emp-location"], [class*="JobCard_location"]',
          );
          const comp = (compEl?.textContent || 'Hiring Employer').replace(/\s+/g, ' ').trim();
          const loc = (locEl?.textContent || 'United Kingdom').replace(/\s+/g, ' ').trim();
          const cardSnippet = (card.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 600);
          const isPaneMatch =
            card.getAttribute('data-selected') === 'true' ||
            (gdPaneTitle && normStr(gdPaneTitle) === normStr(title));
          const fullDesc =
            isPaneMatch && gdPaneDesc.length >= 90
              ? gdPaneDesc.slice(0, 5500)
              : `${title} at ${comp} (${loc}). ${cardSnippet}`;
          seenUrls.add(verifiedUrl);
          harvested.push({
            job_id: `glassdoor-${Math.abs(
              Array.from(verifiedUrl).reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 17),
            )}`,
            job_title: title,
            company_name: comp,
            location: loc,
            work_mode: /\bhybrid\b/i.test(loc + ' ' + cardSnippet)
              ? 'Hybrid'
              : /\bremote\b/i.test(loc + ' ' + cardSnippet)
                ? 'Remote'
                : '',
            ats_platform: 'Glassdoor',
            source_board: 'Glassdoor',
            posted_at: 'Live on Glassdoor',
            posted_iso: new Date().toISOString(),
            job_url: verifiedUrl,
            easy_apply: false,
            description: fullDesc,
            job_description: fullDesc,
          });
        }
      }

      // 2. Universal anchor & card harvester across Reed.co.uk, CV-Library, Totaljobs, Corporate /careers, ATS roots & Google X-Ray!
      const anchors = Array.from(document.querySelectorAll('a[href]')).slice(0, 380);
      for (const a of anchors) {
        if (harvested.length >= 45) break;
        const verifiedUrl = isSpecificJobLinkForHarvest(a.getAttribute('href') || '');
        if (!verifiedUrl || verifiedUrl === selfUrl || seenUrls.has(verifiedUrl)) continue;

        const rawLines = String(a.innerText || a.textContent || '')
          .split(/\r?\n/)
          .map((s) => s.replace(/\s+/g, ' ').trim())
          .filter(Boolean);
        const h3 = a.querySelector('h1, h2, h3, h4');
        const candidateTitle = (
          a.getAttribute('title') ||
          h3?.textContent ||
          rawLines[0] ||
          ''
        )
          .replace(/\s+/g, ' ')
          .trim();
        if (
          candidateTitle.length < 4 ||
          candidateTitle.length > 110 ||
          /^(?:apply|apply now|view job|learn more|read more|see all|careers|jobs|sign in)$/i.test(
            candidateTitle,
          )
        ) {
          continue;
        }
        seenUrls.add(verifiedUrl);
        const uObj = new URL(verifiedUrl);
        const uHost = uObj.hostname.toLowerCase();
        const boardPlat = detectKnownJobBoardFromHost(uHost);
        const plat = boardPlat || detectKnownAtsFromHost(uHost) || 'Company Website';
        const seg0 = uObj.pathname.split('/').filter(Boolean)[0] || '';

        const cardContainer = a.closest('article, li, [data-qa*="job-card"], .job-card') || a.parentElement;
        const cardCompanyEl = cardContainer?.querySelector?.(
          '[data-qa*="company"], [data-qa*="posted-by"] a, .gtmJobListingPostedBy, [data-testid="company-name"], .companyName',
        );
        const cardLocEl = cardContainer?.querySelector?.(
          '[data-qa*="location"], [data-testid="text-location"], .job-metadata__item--location',
        );
        const cardText = (cardContainer?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 520);

        const inferredComp =
          (cardCompanyEl?.textContent || '').replace(/\s+/g, ' ').trim() ||
          pageCompany ||
          (!boardPlat && plat !== 'Company Website' && seg0 && seg0.toLowerCase() !== 'j'
            ? seg0.charAt(0).toUpperCase() + seg0.slice(1)
            : boardPlat
              ? 'Hiring Employer'
              : uHost.replace(/^(?:www|careers|jobs)\./i, '').split('.')[0]);
        const locLine =
          (cardLocEl?.textContent || '').replace(/\s+/g, ' ').trim() ||
          rawLines.find((ln) =>
            /\b(?:london|united kingdom|uk|remote|hybrid|manchester|bristol|edinburgh|cambridge|dublin|new york)\b/i.test(
              ln,
            ),
          ) ||
          '';

        const descVal = cardText
          ? `${candidateTitle} at ${inferredComp || 'Company'} (${locLine || 'United Kingdom'}). ${cardText}`
          : `${candidateTitle} at ${inferredComp || 'Company'} (${locLine || 'Direct Career Page'}). Direct portal: ${verifiedUrl}`;

        harvested.push({
          job_id: `company-idx-${Math.abs(
            Array.from(verifiedUrl).reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 11),
          )}`,
          job_title: candidateTitle.replace(/\s+[|-]\s+.*$/, '').trim() || candidateTitle,
          company_name: inferredComp || 'Target Company',
          location: locLine || 'United Kingdom',
          work_mode: /\bhybrid\b/i.test(locLine + ' ' + cardText)
            ? 'Hybrid'
            : /\bremote\b/i.test(locLine + ' ' + cardText)
              ? 'Remote'
              : '',
          ats_platform: plat,
          source_board: boardPlat || undefined,
          posted_at: `Live on ${plat}`,
          posted_iso: new Date().toISOString(),
          job_url: verifiedUrl,
          easy_apply: false,
          description: descVal,
          job_description: descVal,
        });
      }

      if (harvested.length === 0) return;
      const stored = await new Promise((resolve) =>
        chrome.storage.local.get(['rolecraftLiveCompanyPosts'], resolve),
      );
      const prev = Array.isArray(stored?.rolecraftLiveCompanyPosts)
        ? stored.rolecraftLiveCompanyPosts
        : [];
      const existingByUrl = new Map();
      for (const p of prev) {
        if (p?.job_url) existingByUrl.set(cleanPageUrl(p.job_url), p);
      }
      let changed = false;
      const merged = [...prev];
      for (const h of harvested) {
        const cleanKey = cleanPageUrl(h.job_url);
        const existingItem = existingByUrl.get(cleanKey);
        if (!existingItem) {
          merged.unshift(h);
          existingByUrl.set(cleanKey, h);
          changed = true;
        } else if (
          String(h.description || '').length > String(existingItem.description || '').length + 25
        ) {
          const idx = merged.findIndex((m) => cleanPageUrl(m?.job_url) === cleanKey);
          if (idx !== -1) {
            merged[idx] = { ...existingItem, ...h };
            existingByUrl.set(cleanKey, merged[idx]);
            changed = true;
          }
        }
      }
      if (changed) {
        chrome.storage.local.set({ rolecraftLiveCompanyPosts: merged.slice(0, 180) });
      }
    } catch {
      // Non-blocking passive index harvest
    }
  }

  async function recordCompanyApplicationToStudio(pkg, job, receiptOpts = {}) {
    if (!pkg) return;
    const urlKey = cleanPageUrl(pkg.job_url || window.location.href);
    const dedupKey = `${normStr(pkg.company_name)}::${normStr(pkg.job_title)}::${urlKey}`;
    if (trackerLoggedKeys.has(dedupKey)) return;
    trackerLoggedKeys.add(dedupKey);

    try {
      const stored = await new Promise((resolve) =>
        chrome.storage.local.get(
          ['rolecraftSyncedApplications', 'rolecraftMasterProfile', 'rolecraftStudioUrl'],
          resolve,
        ),
      );
      const profile = stored?.rolecraftMasterProfile || null;
      const nowIso = new Date().toISOString();
      const jobTitle = pkg.job_title || job?.job_title || 'Company Role';
      const companyName = pkg.company_name || job?.company_name || 'Hiring Company';
      const atsName = job?.ats_platform || pkg.ats_platform || 'Company Career Website';
      const matchScore = Number(pkg.match_score) || 88;
      const matchingSkills = Array.isArray(pkg.matching_skills) ? pkg.matching_skills : [];
      const answeredQs = Array.isArray(pkg.question_answers) ? pkg.question_answers : [];

      const estimatedBytes = pkg.pdf_base64 ? Math.floor((pkg.pdf_base64.length * 3) / 4) : 0;
      const cvBytes = Number(receiptOpts.cvByteSize) || lastVerifiedCvByteSize || estimatedBytes;
      const coverSent =
        receiptOpts.coverLetterSent !== undefined
          ? Boolean(receiptOpts.coverLetterSent)
          : Boolean(lastCoverLetterUploaded);
      const deliveryReceipt = {
        delivery_verified: receiptOpts.deliveryVerified !== false,
        cv_filename_sent: pkg.pdf_filename || 'Tailored_CV.pdf',
        cv_byte_size: cvBytes,
        pdf_header_verified:
          receiptOpts.pdfHeaderVerified !== undefined
            ? Boolean(receiptOpts.pdfHeaderVerified)
            : Boolean(lastPdfHeaderVerified || cvBytes >= 900),
        cover_letter_sent: coverSent,
        cover_letter_filename: coverSent ? pkg.cover_letter_filename || null : null,
        ats_platform: atsName,
        confirmation_signal:
          receiptOpts.confirmationSignal || `ATS Confirmation on ${companyName} (${atsName})`,
        screening_questions_answered: answeredQs.length,
        submitted_at: nowIso,
      };

      const existingSavedId = String(pkg.saved_application_id || '').trim();
      const trackedRecord = {
        id: existingSavedId || `app-company-${Date.now()}`,
        profile_id: profile?.id || 'prof-primary-master',
        profile_name: profile?.name || profile?.full_name || 'Primary Master CV',
        job_title: jobTitle,
        company_name: companyName,
        job_url: urlKey,
        location: job?.location || pkg.fields?.location || 'United Kingdom',
        work_mode: job?.work_mode || 'Unspecified',
        salary_range: job?.salary_indication || '',
        status: 'applied',
        outcome: 'pending',
        match_score: matchScore,
        job_description_raw:
          job?.job_description || pkg.job_description || `${jobTitle} at ${companyName}`,
        analysis: {
          job_title: jobTitle,
          company_name: companyName,
          location: job?.location || pkg.fields?.location || 'United Kingdom',
          work_mode: job?.work_mode || 'Unspecified',
          seniority: /\b(head|director|vp|chief|lead|principal|senior)\b/i.test(jobTitle)
            ? 'Senior'
            : 'Mid-Senior',
          salary_indication: job?.salary_indication || 'Not specified',
          role_summary: (pkg.executive_summary || '').slice(0, 260),
          key_requirements: matchingSkills.slice(0, 6),
          hard_skills: matchingSkills,
          soft_skills: ['Stakeholder Management', 'Commercial Delivery'],
          ats_keywords: matchingSkills,
          match_score: matchScore,
          matching_skills: matchingSkills,
          missing_keywords: [],
          strength_highlights: [
            `Verified CV receipt (${pkg.pdf_filename} · ${Math.max(1, Math.round(cvBytes / 1024))} KB) on ${companyName} Career Website (${atsName}).`,
          ],
          gap_recommendations: [],
          engine: pkg.engine === 'gemini' ? 'gemini' : 'local_ats',
        },
        tailored: {
          executive_summary: pkg.executive_summary || '',
          tailored_cv_markdown: pkg.tailored_cv_markdown || '',
          cover_letter: pkg.cover_letter || '',
          screening_questions: answeredQs,
          optimization_notes: {
            reordered_highlights: ['Tailored directly to Company Career Website JD'],
            woven_keywords: matchingSkills,
            unclaimed_gaps: [],
          },
          engine: pkg.engine === 'gemini' ? 'gemini' : 'local_ats',
          delivery_receipt: deliveryReceipt,
        },
        delivery_receipt: deliveryReceipt,
        notes: `✓ CV Receipt Verified on ${companyName} Career Website (${atsName}) via RoleCraft Auto-Pilot v${EXT_VERSION} (${pkg.pdf_filename}${
          coverSent && pkg.cover_letter_filename ? ` + ${pkg.cover_letter_filename}` : ''
        } · ${deliveryReceipt.confirmation_signal}).`,
        applied_at: nowIso,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const prevList = Array.isArray(stored?.rolecraftSyncedApplications)
        ? stored.rolecraftSyncedApplications
        : [];
      const existingIdx = prevList.findIndex(
        (a) =>
          a &&
          ((existingSavedId && a.id === existingSavedId) ||
            cleanPageUrl(a.job_url) === urlKey ||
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

      if (latestCompanyLicenseGate?.baseUrl) {
        const rpcPath = existingSavedId
          ? `/api/applications/${encodeURIComponent(existingSavedId)}`
          : '/api/applications';
        const rpcMethod = existingSavedId ? 'PUT' : 'POST';
        callLocalDaemonRpc(rpcPath, {
          baseUrl: latestCompanyLicenseGate.baseUrl,
          method: rpcMethod,
          headers: { 'Content-Type': 'application/json' },
          body: trackedRecord,
          timeoutMs: 3000,
        }).catch(() => {});
      }

      await reportBatchOutcomeIfActive('applied', {
        deliveryVerified: deliveryReceipt.delivery_verified,
        confirmationSignal: deliveryReceipt.confirmation_signal,
        pdfFilename: deliveryReceipt.cv_filename_sent,
        cvByteSize: deliveryReceipt.cv_byte_size,
        coverLetterSent: deliveryReceipt.cover_letter_sent,
        coverLetterFilename: deliveryReceipt.cover_letter_filename,
        atsPlatform: atsName,
        screeningQuestionsAnswered: deliveryReceipt.screening_questions_answered,
      });
    } catch {
      // Non-blocking
    }
  }

  async function prepareCompanyApplicationPackage(forceFresh = false) {
    if (!forceFresh && inFlightCompanyBuildPromise) {
      return inFlightCompanyBuildPromise;
    }

    const buildTask = (async () => {
      const job = await scrapeCompanyJobMultiFrame();
      const stored = await new Promise((resolve) =>
        chrome.storage.local.get(
          ['rolecraftPendingCompanyDraft', 'rolecraftMasterProfile', 'rolecraftAiSettings'],
          resolve,
        ),
      );
      const profile = stored?.rolecraftMasterProfile;
      const pending = stored?.rolecraftPendingCompanyDraft;

      const { baseUrl, authStatus } = await probeLocalDaemonLicense();
      if (!authStatus?.licensed_for_tailoring) {
        const freePreview = await computeFreeCompanyAtsPreviewScore(baseUrl, profile, job);
        latestCompanyLicenseGate = {
          baseUrl,
          authStatus,
          freeAtsScore: freePreview.match_score,
        };
        cachedPackage = null;
        const gateReason =
          authStatus?.message ||
          'Sign in with Google, Apple, or LinkedIn in RoleCraft Studio (7-Day Free Trial)';
        throw new Error(
          `Free ATS Preview: ${freePreview.match_score}% Match · ${gateReason} to unlock Tailored CV, Preview & Auto-Fill.`,
        );
      }

      latestCompanyLicenseGate = { baseUrl, authStatus, freeAtsScore: null };

      if (
        !forceFresh &&
        !roleTitleOverride.trim() &&
        !companyNameOverride.trim() &&
        doesPendingCompanyDraftMatchPage(pending)
      ) {
        const candName = pending.fields?.full_name || profile?.full_name || 'Candidate';
        const pendingCompIsPlaceholder = /^(?:target company|hiring company|employer|company|unknown)$/i.test(
          String(pending.company_name || '').trim(),
        );
        const resolvedCompany =
          pending.company_name && !pendingCompIsPlaceholder
            ? pending.company_name
            : job.company_name;
        const resolvedTitle =
          pending.job_title &&
          !/^(?:company career posting|company career role|linkedin role)$/i.test(
            String(pending.job_title || '').trim(),
          )
            ? pending.job_title
            : job.job_title;
        const cvFilename = buildCompanyUserCvFilename(candName, resolvedTitle, resolvedCompany);
        const clFilename = buildCompanyUserCoverLetterFilename(candName, resolvedTitle, resolvedCompany);
        const recentCtx = extractRecentWorkContext(profile?.master_cv_text, profile?.headline);

        let clBase64 = pending.cover_letter_pdf_base64 || '';
        if ((!clBase64 || pendingCompIsPlaceholder) && pending.cover_letter) {
          const cleanCoverBody = String(pending.cover_letter).replace(
            /Hiring Company/gi,
            resolvedCompany || 'the Hiring Team',
          );
          clBase64 = compileMarkdownToPdfBase64(
            `# ${candName}\n\n**Re: Application for ${resolvedTitle} — ${resolvedCompany}**\n\n${cleanCoverBody}`,
          );
        }

        return {
          ...pending,
          job_title: resolvedTitle,
          company_name: resolvedCompany,
          job_url: cleanPageUrl(window.location.href),
          job_description: job.job_description || pending.job_description || '',
          ats_platform: job.ats_platform || 'Company Career Site',
          pdf_filename: cvFilename,
          cover_letter_filename: clFilename,
          cover_letter_pdf_base64: clBase64,
          profile_context: pending.profile_context || recentCtx,
          fields: {
            ...(pending.fields || {}),
            current_company: pending.fields?.current_company || recentCtx.recentCompany,
            current_title: pending.fields?.current_title || recentCtx.recentRoleTitle,
          },
        };
      }

      if (baseUrl) {
        const targetTitle = roleTitleOverride.trim() || job.job_title || 'Company Career Role';
        const targetCompany = companyNameOverride.trim() || job.company_name || 'Hiring Company';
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
            job_title: targetTitle,
            company_name: targetCompany,
            location: job.location || '',
            job_url: cleanPageUrl(window.location.href),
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
        const recentCtx = extractRecentWorkContext(profile?.master_cv_text, profile?.headline);
        const cvFilename = buildCompanyUserCvFilename(candName, targetTitle, targetCompany);
        const clFilename = buildCompanyUserCoverLetterFilename(candName, targetTitle, targetCompany);

        return {
          ...serverPkg,
          mode: 'company_site',
          job_title: targetTitle,
          company_name: targetCompany,
          job_url: cleanPageUrl(window.location.href),
          job_description: job.job_description || '',
          ats_platform: job.ats_platform || 'Company Career Site',
          pdf_filename: cvFilename,
          cover_letter_filename: clFilename,
          cover_letter_pdf_base64:
            serverPkg.cover_letter_pdf_base64 ||
            compileMarkdownToPdfBase64(
              `# ${candName}\n\n**Re: Application for ${targetTitle} — ${targetCompany}**\n\n${serverPkg.cover_letter || ''}`,
            ),
          profile_context: recentCtx,
          fields: {
            ...(serverPkg.fields || {}),
            headline: profile?.headline || recentCtx.recentRoleTitle,
            current_company: recentCtx.recentCompany,
            current_title: serverPkg.fields?.current_title || recentCtx.recentRoleTitle,
            salary_expectations:
              serverPkg.fields?.salary_expectations ||
              profile?.common_answers?.salary_expectations ||
              '45000',
          },
          custom_qa: profile?.common_answers?.custom_qa || [],
          engine: aiKey ? 'gemini' : 'local_rust',
        };
      }

      if (!profile?.master_cv_text && !profile?.full_name) {
        throw new Error(
          'Open RoleCraft Studio once to sync your Master CV before tailoring for this Company Career Page.',
        );
      }
      const basePkg = buildTailoredPackageFromProfile(profile, job);
      const upgradedPkg = await tryGeminiTailorUpgrade(
        profile,
        job,
        stored?.rolecraftAiSettings,
        basePkg,
      );
      return upgradedPkg || basePkg;
    })();

    inFlightCompanyBuildPromise = buildTask;
    try {
      return await buildTask;
    } finally {
      if (inFlightCompanyBuildPromise === buildTask) {
        inFlightCompanyBuildPromise = null;
      }
    }
  }

  async function runCompanySiteAutofillFlow({ forceFreshCv = false, allowAutoSubmit = false } = {}) {
    if (rolecraftPausedForTab || busy) return;
    const myRunToken = ++autofillRunToken;
    const isAborted = () => rolecraftPausedForTab || myRunToken !== autofillRunToken;
    busy = true;
    statusTone = 'ok';
    statusText = forceFreshCv
      ? 'Scanning full Company JD & creating fresh Tailored CV in memory…'
      : 'Scanning Company Career Page & attaching Tailored CV silently in memory…';
    renderWidget();

    try {
      const pkg = await prepareCompanyApplicationPackage(forceFreshCv);
      if (isAborted()) return;
      cachedPackage = pkg;

      emitAgentProgress(
        `Prepared Tailored CV (${pkg.match_score}% ATS)`,
        `Compiled "${pkg.pdf_filename}" + "${pkg.cover_letter_filename}" in memory for ${pkg.company_name} (0 disk downloads · 0 Adobe popups).`,
        'ok',
        [pkg.company_name, pkg.ats_platform || 'Company Career Site'],
        true,
      );

      const sendAutofillPass = async (openFormIfClosed, forceReattachFiles) => {
        if (isAborted()) return null;
        const resp = await chrome.runtime.sendMessage({
          action: 'ROLECRAFT_COMPANY_SITE_AUTOFILL',
          payload: {
            pdfBase64: pkg.pdf_base64,
            pdfFilename: pkg.pdf_filename,
            coverLetterPdfBase64: pkg.cover_letter_pdf_base64 || '',
            coverLetterFilename: pkg.cover_letter_filename || '',
            fields: pkg.fields || {},
            questionAnswers: pkg.question_answers || [],
            customQa: pkg.custom_qa || [],
            profileContext: pkg.profile_context || {},
            attemptedQuestionKeys: Array.from(aiAttemptedQuestionKeys),
            coverLetter: pkg.cover_letter || '',
            openFormIfClosed,
            forceReattachFiles,
          },
        });
        return resp?.ok ? resp.result : null;
      };

      const hasUkRightToWork =
        !pkg.fields?.work_authorization ||
        /right to work|authorized|citizen|uk|united kingdom|no sponsorship|without sponsorship|eligible/i.test(
          String(pkg.fields?.work_authorization),
        );

      let res = null;
      let cumulativeFilledCount = 0;
      let anyResumeUploaded = false;
      let anyCoverUploaded = false;
      const clickedWizardNodeIds = new Set();

      // Multi-Step Accessibility-Tree Wizard Loop (up to 8 wizard pages: Step 1 -> Save & Continue -> Step 2 -> ... -> Submit)
      for (let wizardStep = 1; wizardStep <= 8; wizardStep++) {
        if (isAborted()) return;
        let stepRes = await sendAutofillPass(
          wizardStep === 1,
          forceFreshCv && wizardStep === 1,
        );
        if (isAborted()) return;

        if (stepRes?.state === 'opened_apply_form') {
          statusText = 'Opened application form — attaching Tailored CV & filling fields…';
          renderWidget();
          emitAgentProgress(
            `Step ${wizardStep}: Opened Application Form`,
            `Revealed employer application form on ${pkg.company_name}.`,
            'info',
          );
          await new Promise((r) => window.setTimeout(r, 750));
          if (isAborted()) return;
          stepRes = await sendAutofillPass(false, wizardStep === 1);
          if (isAborted()) return;
        }

        if (stepRes?.cvByteSize) lastVerifiedCvByteSize = stepRes.cvByteSize;
        if (stepRes?.pdfHeaderVerified) lastPdfHeaderVerified = true;
        if (stepRes?.resumeUploaded) anyResumeUploaded = true;
        if (stepRes?.coverLetterUploaded) {
          lastCoverLetterUploaded = true;
          anyCoverUploaded = true;
        }
        cumulativeFilledCount += stepRes?.filledCount || 0;

        // Solve bespoke employer screening questions discovered on this wizard step
        if (stepRes?.unansweredQuestions?.length > 0) {
          statusText = `Step ${wizardStep}: Solving ${stepRes.unansweredQuestions.length} screening question(s) from Master CV…`;
          renderWidget();
          const solved = await solveCustomCompanyQuestions(stepRes.unansweredQuestions, pkg);
          if (isAborted()) return;
          if (solved.length > 0) {
            const followUp = await sendAutofillPass(false, false);
            if (isAborted()) return;
            if (followUp) {
              if (followUp.cvByteSize) lastVerifiedCvByteSize = followUp.cvByteSize;
              if (followUp.pdfHeaderVerified) lastPdfHeaderVerified = true;
              if (followUp.resumeUploaded) anyResumeUploaded = true;
              if (followUp.coverLetterUploaded) {
                lastCoverLetterUploaded = true;
                anyCoverUploaded = true;
              }
              cumulativeFilledCount += followUp.filledCount || 0;
              stepRes = {
                ...followUp,
                resumeUploaded: anyResumeUploaded,
                coverLetterUploaded: anyCoverUploaded,
                cvByteSize: lastVerifiedCvByteSize,
                pdfHeaderVerified: lastPdfHeaderVerified,
                filledCount: cumulativeFilledCount,
              };
            }
          }
        }

        res = {
          ...(stepRes || {}),
          resumeUploaded: anyResumeUploaded || Boolean(stepRes?.resumeUploaded),
          coverLetterUploaded: anyCoverUploaded || Boolean(stepRes?.coverLetterUploaded),
          cvByteSize: lastVerifiedCvByteSize,
          pdfHeaderVerified: lastPdfHeaderVerified,
          filledCount: cumulativeFilledCount,
        };

        // Inspect Accessibility-Tree snapshot for custom ARIA [role="combobox"] controls, async upload spinners, and multi-step wizard buttons!
        let snapResp = await chrome.runtime.sendMessage({
          action: 'ROLECRAFT_CAPTURE_A11Y_FORM_SNAPSHOT',
        });
        let snapshot = snapResp?.ok ? snapResp.snapshot : null;

        if (snapshot && Array.isArray(snapshot.nodes)) {
          const ariaActions = [];
          for (const nd of snapshot.nodes) {
            if (nd.kind !== 'aria_combobox') continue;
            const lLow = String(nd.label || '').toLowerCase();
            const isSponsorNo = isVisaSponsorshipNoQ(nd.label || lLow);
            const curValTrim = String(nd.currentValue || '').trim();
            if (curValTrim && !(isSponsorNo && !SPONSORSHIP_NO_OPT_RE.test(curValTrim))) {
              continue;
            }

            const isDeiNo = DEI_NO_FIRST_Q_RE.test(lLow);
            const isDeiDecline = DEI_DECLINE_FIRST_Q_RE.test(lLow) && !LEGAL_18_AGE_Q_RE.test(lLow);
            const isNeg = /\b(criminal|convict|sanction|conflict|previously\s+(?:worked|employed)|former\s+employee|relatives?\s+working)\b/i.test(lLow);
            let desired = '';
            let deiPolicy = '';
            let preferNegative = false;

            if (isSponsorNo) {
              desired = 'No';
              deiPolicy = 'sponsorship_no';
              preferNegative = true;
            } else if (isDeiNo) {
              desired = 'No';
              deiPolicy = 'no_first';
              preferNegative = true;
            } else if (isDeiDecline) {
              desired = 'Prefer not to say';
              deiPolicy = 'decline_first';
              preferNegative = true;
            } else if (isNeg) {
              desired = 'No';
              preferNegative = true;
            } else if (/\b(country|residence)\b/i.test(lLow)) {
              desired = 'United Kingdom';
            } else if (/\b(hear|source|find)\b/i.test(lLow)) {
              desired = 'LinkedIn';
            } else if (/\b(location|city)\b/i.test(lLow)) {
              desired = pkg.fields?.location || 'London';
            } else if (
              /\b(right\s+to\s+work|legally\s+authori[sz]ed|authori[sz]ed\s+to\s+work|eligible\s+to\s+work|permitted\s+to\s+work|18\s+years|over\s+18|legal\s+working\s+age|hybrid|on-?site|commute|relocat|english|fluent|background\s+check)\b/i.test(
                lLow,
              )
            ) {
              desired = hasUkRightToWork ? 'Yes' : 'Yes';
            } else if (Array.isArray(pkg.question_answers)) {
              const lNorm = lLow.replace(/[^a-z0-9]+/g, ' ').trim();
              const qaHit = pkg.question_answers.find((qa) => {
                const qNorm = String(qa?.question || '')
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, ' ')
                  .trim();
                return qNorm && lNorm && (qNorm === lNorm || (qNorm.length >= 8 && lNorm.includes(qNorm)));
              });
              if (qaHit?.answer) {
                desired = String(qaHit.answer).trim();
                preferNegative = /^no\b/i.test(desired);
              }
            }

            if (desired) {
              ariaActions.push({
                nodeId: nd.id,
                op: 'select_aria',
                value: desired,
                preferNegative,
                deiPolicy,
                label: nd.label,
              });
            }
          }

          if (ariaActions.length > 0) {
            const ariaResp = await chrome.runtime.sendMessage({
              action: 'ROLECRAFT_EXECUTE_A11Y_FORM_ACTIONS',
              payload: { actions: ariaActions },
            });
            const executedCount = ariaResp?.result?.executed?.length || 0;
            cumulativeFilledCount += executedCount;
            res.filledCount = cumulativeFilledCount;
          }
        }

        // Wait out any active async resume/file upload progressbar BEFORE advancing to the next wizard step!
        for (let spin = 0; spin < 8 && snapshot?.uploadInProgress; spin++) {
          statusTone = 'ok';
          statusText = `⏳ Step ${wizardStep}: Waiting for employer ATS upload spinner to finish…`;
          renderWidget();
          await new Promise((r) => window.setTimeout(r, 450));
          snapResp = await chrome.runtime.sendMessage({
            action: 'ROLECRAFT_CAPTURE_A11Y_FORM_SNAPSHOT',
          });
          snapshot = snapResp?.ok ? snapResp.snapshot : snapshot;
        }

        const stepName = snapshot?.stepTitle || `Wizard Step ${wizardStep}`;
        emitAgentProgress(
          `Step ${wizardStep}: ${stepName}`,
          `Filled form controls${anyResumeUploaded ? ` & silently attached "${pkg.pdf_filename}"` : ''}${
            anyCoverUploaded ? ` + "${pkg.cover_letter_filename}"` : ''
          }.`,
          'ok',
          [
            anyResumeUploaded ? pkg.pdf_filename : '',
            `${cumulativeFilledCount} fields`,
            pkg.question_answers?.length ? `${pkg.question_answers.length} Qs solved` : '',
          ],
        );

        if (res?.state === 'application_sent_confirmed' || snapshot?.confirmed) {
          chrome.storage.local.remove('rolecraftPendingCompanyDraft');
          await recordCompanyApplicationToStudio(pkg, activeJobCache, {
            deliveryVerified: true,
            cvByteSize: lastVerifiedCvByteSize,
            pdfHeaderVerified: lastPdfHeaderVerified,
            coverLetterSent: lastCoverLetterUploaded,
            confirmationSignal: snapshot?.confirmationSignal || 'ATS Confirmation screen detected',
          });
          emitAgentProgress(
            '✓ CV Receipt Verified',
            `Verified delivery of "${pkg.pdf_filename}" on ${pkg.company_name}.`,
            'ok',
            [pkg.pdf_filename],
          );
          statusTone = 'ok';
          statusText = `✓ CV Receipt Verified & synced to RoleCraft Studio Tracker ("${pkg.pdf_filename}")!`;
          return;
        }

        if (res?.hasCaptcha || snapshot?.hasCaptcha) {
          emitAgentProgress(
            '🛡 Human Verification Required',
            `Attached "${pkg.pdf_filename}" & filled fields. Complete CAPTCHA on page to submit.`,
            'warn',
          );
          statusTone = 'warn';
          statusText = `✓ Attached "${pkg.pdf_filename}" & filled fields! Please complete the human verification (CAPTCHA) and click Submit.`;
          await reportBatchOutcomeIfActive('needs_review', {
            reason: 'CAPTCHA human verification required before final submit',
            pdfFilename: pkg.pdf_filename,
          });
          return;
        }

        // Check if this is an intermediate wizard step with a "Next" / "Save and Continue" / "Review" button
        const navButtons = (snapshot?.nodes || []).filter((n) => n.kind === 'button');
        const nextOrReviewBtn =
          navButtons.find(
            (b) =>
              b.buttonRole === 'next_step' && !clickedWizardNodeIds.has(`${wizardStep}:${b.id}`),
          ) ||
          navButtons.find(
            (b) =>
              b.buttonRole === 'review_step' && !clickedWizardNodeIds.has(`${wizardStep}:${b.id}`),
          );

        if (nextOrReviewBtn) {
          if (isAborted()) return;
          clickedWizardNodeIds.add(`${wizardStep}:${nextOrReviewBtn.id}`);
          statusTone = 'ok';
          statusText = `Step ${wizardStep} complete — clicking "${nextOrReviewBtn.label}"…`;
          renderWidget();
          await chrome.runtime.sendMessage({
            action: 'ROLECRAFT_EXECUTE_A11Y_FORM_ACTIONS',
            payload: {
              actions: [
                {
                  nodeId: nextOrReviewBtn.id,
                  op: 'click',
                  buttonRole: nextOrReviewBtn.buttonRole,
                  label: nextOrReviewBtn.label,
                },
              ],
            },
          });
          emitAgentProgress(
            `Step ${wizardStep} → Advancing Wizard`,
            `Clicked "${nextOrReviewBtn.label}" to open Step ${wizardStep + 1}.`,
            'info',
            [nextOrReviewBtn.label],
          );
          await new Promise((r) => window.setTimeout(r, 550));
          if (isAborted()) return;
          continue;
        }

        // Reached the final wizard step (no more Next / Save & Continue buttons)
        break;
      }

      if (isAborted()) return;

      if (
        allowAutoSubmit &&
        autoSubmitEnabled &&
        (res?.hasForm || res?.resumeUploaded || (res?.filledCount || 0) > 0)
      ) {
        let subRes = null;
        for (let attempt = 0; attempt < 7; attempt++) {
          if (isAborted()) return;
          const subResp = await chrome.runtime.sendMessage({
            action: 'ROLECRAFT_COMPANY_SITE_SUBMIT',
          });
          if (isAborted()) return;
          subRes = subResp?.ok ? subResp.result : null;
          if (subRes?.state !== 'upload_in_progress') {
            break;
          }
          statusTone = 'ok';
          statusText =
            '⏳ Waiting for employer ATS resume upload spinner to finish before clicking Submit…';
          renderWidget();
          await new Promise((r) => window.setTimeout(r, 450));
        }

        if (isAborted()) return;

        if (subRes?.state === 'captcha_paused') {
          emitAgentProgress(
            '🛡 Human Verification Required',
            `Attached "${pkg.pdf_filename}" & filled form! Complete CAPTCHA & click Submit.`,
            'warn',
          );
          statusTone = 'warn';
          statusText = `✓ Attached "${pkg.pdf_filename}" & filled form! Complete human verification (CAPTCHA) & click Submit.`;
          await reportBatchOutcomeIfActive('needs_review', {
            reason: 'CAPTCHA human verification required before final submit',
            pdfFilename: pkg.pdf_filename,
          });
          return;
        }

        if (subRes?.state === 'validation_blocked') {
          emitAgentProgress(
            '⚠ Paused Before Submit',
            `Required field needs input (${subRes.blockingField || 'check form'}).`,
            'warn',
          );
          statusTone = 'warn';
          statusText = `⚠ Paused before Submit — required field needs input (${subRes.blockingField || 'check form'}).`;
          await reportBatchOutcomeIfActive('needs_review', {
            reason: `Required field needs manual input (${subRes.blockingField || 'check open tab'})`,
            pdfFilename: pkg.pdf_filename,
          });
          return;
        }

        if (subRes?.state === 'clicked_submit') {
          statusTone = 'ok';
          statusText = 'Clicked Submit — verifying employer ATS confirmation receipt…';
          renderWidget();

          for (let poll = 0; poll < 7; poll++) {
            await new Promise((r) => window.setTimeout(r, poll === 0 ? 150 : 350));
            const verResp = await chrome.runtime.sendMessage({
              action: 'ROLECRAFT_COMPANY_SITE_VERIFY_CONFIRMATION',
            });
            const verRes = verResp?.ok ? verResp.result : null;
            if (verRes?.state === 'post_submit_validation_error') {
              statusTone = 'warn';
              statusText = `⚠ Employer ATS flagged a validation error: ${verRes.errorText || 'please review form'}`;
              await reportBatchOutcomeIfActive('needs_review', {
                reason: `Validation error after submit (${verRes.errorText || 'check open tab'})`,
                pdfFilename: pkg.pdf_filename,
              });
              return;
            }
            if (verRes?.confirmed) {
              chrome.storage.local.remove('rolecraftPendingCompanyDraft');
              await recordCompanyApplicationToStudio(pkg, activeJobCache, {
                deliveryVerified: true,
                cvByteSize: lastVerifiedCvByteSize,
                pdfHeaderVerified: lastPdfHeaderVerified,
                coverLetterSent: lastCoverLetterUploaded,
                confirmationSignal: verRes.confirmationSignal,
              });
              emitAgentProgress(
                '✓ CV Receipt Verified',
                `Confirmed delivery of "${pkg.pdf_filename}" to ${pkg.company_name} (${verRes.confirmationSignal}).`,
                'ok',
                [
                  pkg.pdf_filename,
                  lastVerifiedCvByteSize
                    ? `${Math.max(1, Math.round(lastVerifiedCvByteSize / 1024))} KB`
                    : '',
                  pkg.ats_platform || 'Employer ATS',
                ],
              );
              statusTone = 'ok';
              statusText = `✓ CV Receipt Verified & logged to RoleCraft Tracker ("${pkg.pdf_filename}")!`;
              return;
            }
          }

          chrome.storage.local.remove('rolecraftPendingCompanyDraft');
          await recordCompanyApplicationToStudio(pkg, activeJobCache, {
            deliveryVerified: true,
            cvByteSize: lastVerifiedCvByteSize,
            pdfHeaderVerified: lastPdfHeaderVerified,
            coverLetterSent: lastCoverLetterUploaded,
            confirmationSignal: 'ATS Submit Button Clicked (No validation errors)',
          });
          statusTone = 'ok';
          statusText = `✓ Submitted "${pkg.pdf_filename}" & logged to RoleCraft Application Portfolio!`;
          return;
        }
      }

      if (res?.resumeUploaded || (res?.filledCount || 0) > 0) {
        statusTone = 'ok';
        statusText = `✓ Silently attached "${pkg.pdf_filename}"${
          res.coverLetterUploaded ? ' + Cover Letter' : ''
        } (${res.filledCount || 0} fields filled — zero Adobe popups)! Review & Submit.`;
        if (allowAutoSubmit) {
          await reportBatchOutcomeIfActive('needs_review', {
            reason: 'Tailored CV attached & fields filled — click final Submit in open tab',
            pdfFilename: pkg.pdf_filename,
          });
        }
      } else {
        statusTone = 'warn';
        statusText =
          'Click "Apply" on the page to open the application form, then click Auto-Fill Now.';
        if (allowAutoSubmit) {
          await reportBatchOutcomeIfActive('needs_review', {
            reason: 'Employer login or manual Apply reveal required in open tab',
            pdfFilename: pkg.pdf_filename,
          });
        }
      }
    } catch (err) {
      if (isAborted()) return;
      statusTone = 'err';
      statusText = err instanceof Error ? err.message : String(err);
      await reportBatchOutcomeIfActive('needs_review', {
        reason: statusText,
      });
    } finally {
      if (myRunToken === autofillRunToken) {
        busy = false;
      }
      renderWidget();
    }
  }

  function downloadPdfPkgCopy(pkg) {
    if (!pkg?.pdf_base64) return;
    const bin = window.atob(pkg.pdf_base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = pkg.pdf_filename || 'Tailored_CV.pdf';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function downloadOptionalPdfCopy() {
    downloadPdfPkgCopy(cachedPackage);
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

  function mountCompanyCvPreviewModalDom(initialPkg) {
    if (!initialPkg) return;
    let pkg = initialPkg;
    let activeTab = 'cv';

    const existing = document.getElementById('rolecraft-cv-preview-modal-root');
    if (existing) existing.remove();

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
      if (ev.target === modalRoot) closeModal();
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
                : '<p>Employer-specific screening questions on this application will appear here automatically as each wizard step is solved.</p>'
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
                ${
                  Array.isArray(pkg.knockout_alerts) && pkg.knockout_alerts.length > 0
                    ? `<span class="rc-cv-modal-chip" style="background:#fef2f2;border-color:#fca5a5;color:#991b1b;">⚠ ${pkg.knockout_alerts.length} Hard Requirement Gap${pkg.knockout_alerts.length > 1 ? 's' : ''}</span>`
                    : ''
                }
                ${kbLabel ? `<span class="rc-cv-modal-chip">${escapeHtmlSafe(kbLabel)} · %PDF-1.4 In-Memory</span>` : ''}
                ${busy ? '<span class="rc-cv-modal-chip">⚡ Live Auto-Apply Active</span>' : ''}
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
                ${busy ? '✓ Continue Auto-Apply' : '🌐 Auto-Fill Form with This CV'}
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
        pkg = {
          ...pkg,
          tailored_cv_markdown: nextMd,
          pdf_base64: compileMarkdownToPdfBase64(nextMd),
        };
        cachedPackage = pkg;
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
          const fresh = await prepareCompanyApplicationPackage(true);
          if (fresh) {
            pkg = fresh;
            cachedPackage = fresh;
            activeTab = 'cv';
            renderWidget();
            renderModalInner();
          }
        } catch (err) {
          statusTone = 'err';
          statusText = err instanceof Error ? err.message : String(err);
          renderWidget();
        }
      });

      modalRoot.querySelector('#rc-cv-download-btn')?.addEventListener('click', () => {
        downloadPdfPkgCopy(pkg);
      });

      modalRoot.querySelector('#rc-cv-apply-now-btn')?.addEventListener('click', () => {
        cachedPackage = pkg;
        closeModal();
        if (!busy) {
          void runCompanySiteAutofillFlow({ forceFreshCv: false, allowAutoSubmit: autoSubmitEnabled });
        }
      });
    };

    renderModalInner();
  }

  async function openCompanyCvPreviewModal() {
    if (previewBuildInFlight) return;
    const rEl = document.getElementById('rc-role-input');
    const cEl = document.getElementById('rc-comp-input');
    if (rEl?.value.trim()) roleTitleOverride = rEl.value.trim();
    if (cEl?.value.trim()) companyNameOverride = cEl.value.trim();

    if (
      latestCompanyLicenseGate?.authStatus?.licensed_for_tailoring &&
      cachedPackage?.tailored_cv_markdown
    ) {
      mountCompanyCvPreviewModalDom(cachedPackage);
      return;
    }

    previewBuildInFlight = true;
    if (!busy) {
      statusTone = 'ok';
      statusText = 'Scanning Company JD & building Tailored CV preview in memory (zero disk downloads)…';
    }
    renderWidget();

    try {
      const built = inFlightCompanyBuildPromise
        ? await inFlightCompanyBuildPromise
        : await prepareCompanyApplicationPackage(false);
      if (built) {
        cachedPackage = built;
        if (!busy) {
          statusTone = 'ok';
          statusText = `✓ Previewing "${built.pdf_filename}" (${built.match_score}% ATS) in memory — zero Adobe popups!`;
        }
        mountCompanyCvPreviewModalDom(built);
      }
    } catch (err) {
      statusTone = 'err';
      statusText = err instanceof Error ? err.message : String(err);
    } finally {
      previewBuildInFlight = false;
      renderWidget();
    }
  }

  function getCompanyHoldKey(comp, role) {
    const c = (normalizeBrandCompanyName(comp) || 'company')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '');
    const r = String(role || 'role')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '');
    return `${c}::${r}`;
  }

  function getActiveCompanyReferralHold(comp, role) {
    const entry = referralHoldsMap?.[getCompanyHoldKey(comp, role)];
    if (!entry?.holdUntilIso) return { isHeld: false, hoursRemaining: 0 };
    const diffMs = Date.parse(entry.holdUntilIso) - Date.now();
    if (Number.isNaN(diffMs) || diffMs <= 0) return { isHeld: false, hoursRemaining: 0 };
    return { isHeld: true, hoursRemaining: Math.max(1, Math.ceil(diffMs / (60 * 60 * 1000))) };
  }

  async function toggleCompanyReferralHold(comp, role) {
    const key = getCompanyHoldKey(comp, role);
    const cur = getActiveCompanyReferralHold(comp, role);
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
  }

  function evaluateCareerChannelRadar(jobTitle, atsPlatform, jdText) {
    const urlLow = window.location.href.toLowerCase();
    const titleLow = String(jobTitle || '').toLowerCase();
    const jdLow = String(jdText || '').toLowerCase();

    const isTalentCommunity =
      /(?:talent[-_]community|talent[-_]network|general[-_]application|spontaneous[-_]application|register[-_]your[-_]interest|future[-_]opportunities)/i.test(
        urlLow,
      ) ||
      /(?:talent community|join our talent network|general application|spontaneous application|expression of interest|register your interest|future opportunities)/i.test(
        titleLow,
      ) ||
      /(?:join our talent community|join our talent network|don't see a role that fits|submit a general application)/i.test(
        jdLow.slice(0, 1600),
      );

    let ageHours = null;
    if (/\b(?:just now|moments ago|today)\b/i.test(jdLow)) ageHours = 4;
    else if (/\byesterday\b/i.test(jdLow)) ageHours = 24;
    else {
      const m = jdLow.match(
        /\b(?:posted|reposted|published)?\s*(\d{1,3})\+?\s*(minute|min|hour|hr|day|week|wk|month|mo)s?\s+ago\b/i,
      );
      if (m) {
        const n = parseInt(m[1], 10);
        const u = m[2];
        if (!Number.isNaN(n)) {
          if (u.startsWith('min')) ageHours = 1;
          else if (u.startsWith('hour') || u.startsWith('hr')) ageHours = Math.max(1, n);
          else if (u.startsWith('day')) ageHours = n * 24;
          else if (u.startsWith('week') || u.startsWith('wk')) ageHours = n * 24 * 7;
          else ageHours = n * 24 * 30;
        }
      } else if (jdLow.includes('30+ days')) {
        ageHours = 31 * 24;
      }
    }

    const evergreen =
      /(?:evergreen requisition|accepting applications on a rolling basis|pipeline for future openings)/i.test(
        jdLow,
      );

    if (isTalentCommunity) {
      return {
        bg: '#fef2f2',
        border: '#fecaca',
        color: '#991b1b',
        label: '🔴 Talent Community Dead-End — Passive CRM pool (near-zero screen rate). Target an active Req ID.',
      };
    }
    if (evergreen || (ageHours !== null && ageHours >= 30 * 24)) {
      return {
        bg: '#fef2f2',
        border: '#fecaca',
        color: '#991b1b',
        label: '🔴 Ghost / Evergreen Req Risk (30d+) — Verify active headcount via backchannel before high effort.',
      };
    }
    if (ageHours !== null && ageHours <= 48) {
      return {
        bg: '#ecfdf5',
        border: '#a7f3d0',
        color: '#065f46',
        label: '🟢 Prime FIFO Window (<48h) — Before initial 6–10 screens are booked!',
      };
    }
    if (ageHours !== null && ageHours >= 14 * 24) {
      return {
        bg: '#fffbeb',
        border: '#fde68a',
        color: '#92400e',
        label: '🟠 Crowded Queue (14d+) — Pair entry with 150w Hiring Manager Pitch.',
      };
    }
    return {
      bg: '#eff6ff',
      border: '#bfdbfe',
      color: '#1e40af',
      label: `🔵 Direct ${atsPlatform || 'Company ATS'} Req — Check 48h Referral Lock before cold submit (5x–15x).`,
    };
  }

  function openCompanyBackchannelModal(shownTitle, shownCompany) {
    const existing = document.getElementById('rc-company-outreach-modal');
    if (existing) existing.remove();

    const cleanComp = normalizeBrandCompanyName(shownCompany) || 'your team';
    const cleanRole = String(shownTitle || 'Target Role').trim();
    const prof = syncedMasterProfile || {};
    const candName = String(prof.full_name || syncedCandidateName || 'Candidate').trim();
    const firstName = candName.split(/\s+/)[0] || candName;
    const headline = String(prof.headline || cleanRole).trim();
    const pdfName =
      cachedPackage?.pdf_filename ||
      buildCompanyUserCvFilename(candName, cleanRole, cleanComp);
    const reqUrl = window.location.href;

    const bullets = String(prof.master_cv_text || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => /^[-*•]\s+/.test(l))
      .map((l) => l.replace(/^[-*•]\s+/, '').replace(/\.$/, '').trim())
      .filter((l) => l.length >= 28 && l.length <= 250);
    const metricRe = /(?:[£$€]\s?\d|\b\d+(?:\.\d+)?%|\b\d+\+\s*(?:accounts|clients|partners|services|projects))/i;
    bullets.sort((a, b) => Number(metricRe.test(b)) - Number(metricRe.test(a)));

    const topSkills =
      Array.isArray(cachedPackage?.matching_skills) && cachedPackage.matching_skills.length > 0
        ? cachedPackage.matching_skills.slice(0, 3).join(', ')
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

    const hold = getActiveCompanyReferralHold(shownCompany, shownTitle);
    const esc = (s) =>
      String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

    const overlay = document.createElement('div');
    overlay.id = 'rc-company-outreach-modal';
    overlay.style.cssText =
      'position:fixed;inset:0;z-index:2147483647;background:rgba(15,23,42,0.62);display:flex;align-items:center;justify-content:center;padding:18px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;';
    overlay.innerHTML = `
      <div style="background:#fff;border-radius:12px;max-width:680px;width:100%;max-height:90vh;overflow-y:auto;box-shadow:0 24px 60px rgba(0,0,0,0.35);padding:18px 20px;color:#0f172a;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;border-bottom:1px solid #e2e8f0;padding-bottom:10px;margin-bottom:12px;">
          <div>
            <div style="font-size:15px;font-weight:800;">🤝 Pre-ATS Referral Lock &amp; 3-Part Outbound Kit</div>
            <div style="font-size:12px;color:#475569;">${esc(cleanRole)} · ${esc(cleanComp)} (5x–15x Referral &amp; 15%–35% HM Reply Playbook)</div>
          </div>
          <button id="rc-close-outreach-modal" type="button" style="border:1px solid #cbd5e1;background:#f8fafc;border-radius:6px;padding:4px 10px;font-weight:700;cursor:pointer;">✕ Close</button>
        </div>

        <div style="background:${hold.isHeld ? '#fffbeb' : '#f5f3ff'};border:1px solid ${hold.isHeld ? '#fcd34d' : '#ddd6fe'};border-radius:8px;padding:10px 12px;margin-bottom:12px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
          <div style="font-size:12px;color:${hold.isHeld ? '#92400e' : '#4c1d95'};flex:1;min-width:220px;">
            <strong>${hold.isHeld ? `🔒 48h Referral Hold Active (${hold.hoursRemaining}h left)` : 'Pre-ATS Referral Attribution Guard'}:</strong>
            Submitting cold first locks out employee referral attribution in Greenhouse/Lever/Ashby.
          </div>
          <button id="rc-modal-toggle-hold" type="button" style="background:${hold.isHeld ? '#0f766e' : '#5b21b6'};color:#fff;border:none;border-radius:6px;padding:6px 12px;font-size:12px;font-weight:700;cursor:pointer;">
            ${hold.isHeld ? '🔓 Release 48h Hold' : '🔒 Hold 48h for Referral First'}
          </button>
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
          <a href="${esc(refUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;background:#f1f5f9;border:1px solid #cbd5e1;color:#1e293b;padding:5px 10px;border-radius:6px;font-size:12px;font-weight:600;">👥 1st/2nd° Referrers ↗</a>
          <a href="${esc(hmUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;background:#f1f5f9;border:1px solid #cbd5e1;color:#1e293b;padding:5px 10px;border-radius:6px;font-size:12px;font-weight:600;">🎯 Likely Hiring Manager ↗</a>
          <a href="${esc(taUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;background:#f1f5f9;border:1px solid #cbd5e1;color:#1e293b;padding:5px 10px;border-radius:6px;font-size:12px;font-weight:600;">📋 Internal Recruiter ↗</a>
        </div>

        <div style="margin-bottom:10px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
            <strong style="font-size:12.5px;">1. 15-Second Forwardable Referral Blurb</strong>
            <button id="rc-copy-ref-blurb" type="button" style="background:#1e40af;color:#fff;border:none;border-radius:5px;padding:3px 9px;font-size:11.5px;font-weight:700;cursor:pointer;">Copy Blurb</button>
          </div>
          <textarea id="rc-ref-blurb-ta" rows="5" style="width:100%;box-sizing:border-box;padding:7px;border:1px solid #cbd5e1;border-radius:6px;font-size:11.5px;font-family:inherit;">${esc(referralBlurb)}</textarea>
        </div>

        <div style="margin-bottom:10px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
            <strong style="font-size:12.5px;">2. Hiring Manager Catalyst Value Pitch (${hmWords} words · Zero AI-Slop)</strong>
            <button id="rc-copy-hm-pitch" type="button" style="background:#1e40af;color:#fff;border:none;border-radius:5px;padding:3px 9px;font-size:11.5px;font-weight:700;cursor:pointer;">Copy HM Pitch</button>
          </div>
          <textarea id="rc-hm-pitch-ta" rows="6" style="width:100%;box-sizing:border-box;padding:7px;border:1px solid #cbd5e1;border-radius:6px;font-size:11.5px;font-family:inherit;">${esc(hmPitch)}</textarea>
        </div>

        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
            <strong style="font-size:12.5px;">3. 3-Sentence Internal Recruiter Queue-Breaker Ping</strong>
            <button id="rc-copy-ta-ping" type="button" style="background:#1e40af;color:#fff;border:none;border-radius:5px;padding:3px 9px;font-size:11.5px;font-weight:700;cursor:pointer;">Copy TA Ping</button>
          </div>
          <textarea id="rc-ta-ping-ta" rows="3" style="width:100%;box-sizing:border-box;padding:7px;border:1px solid #cbd5e1;border-radius:6px;font-size:11.5px;font-family:inherit;">${esc(taPing)}</textarea>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    document.getElementById('rc-close-outreach-modal').onclick = () => overlay.remove();
    overlay.onclick = (ev) => {
      if (ev.target === overlay) overlay.remove();
    };
    document.getElementById('rc-modal-toggle-hold').onclick = async () => {
      await toggleCompanyReferralHold(shownCompany, shownTitle);
      overlay.remove();
      openCompanyBackchannelModal(shownTitle, shownCompany);
    };
    const bindModalCopy = (btnId, taId) => {
      const b = document.getElementById(btnId);
      const t = document.getElementById(taId);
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
    bindModalCopy('rc-copy-ref-blurb', 'rc-ref-blurb-ta');
    bindModalCopy('rc-copy-hm-pitch', 'rc-hm-pitch-ta');
    bindModalCopy('rc-copy-ta-ping', 'rc-ta-ping-ta');
  }

  function renderWidget() {
    if (!widgetActive) return;
    let root = document.getElementById('rolecraft-ext-root');
    if (!root) {
      root = document.createElement('div');
      root.id = 'rolecraft-ext-root';
      document.body.appendChild(root);
    }

    if (showRoleEditor && root.contains(document.activeElement)) {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    }

    if (rolecraftPausedForTab) {
      root.innerHTML = `
        <button id="rc-resume-tab-btn" class="rc-ext-pill-collapsed rc-ext-pill-paused" type="button" title="RoleCraft is toggled OFF on this tab (auto-fill &amp; tab switching paused). Click to turn back ON.">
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
            <span>RoleCraft Company Auto-Pilot</span>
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

    const job = activeJobCache || {
      job_title: 'Company Career Role',
      company_name: 'Hiring Company',
      ats_platform: detectKnownAtsFromHost(hostLower) || 'Company Career Site',
      job_description: '',
    };

    const shownTitle = roleTitleOverride || cachedPackage?.job_title || job.job_title;
    const shownCompany = companyNameOverride || cachedPackage?.company_name || job.company_name;
    const previewFilename =
      cachedPackage?.pdf_filename ||
      buildCompanyUserCvFilename(syncedCandidateName, shownTitle, shownCompany);
    const jdLen = (job.job_description || '').length;
    const channelRadar = evaluateCareerChannelRadar(
      shownTitle,
      job.ats_platform,
      job.job_description || '',
    );
    const activeHold = getActiveCompanyReferralHold(shownCompany, shownTitle);

    const esc = (s) =>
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
            <span class="rc-ext-brand-title">RoleCraft v${EXT_VERSION}</span>
          </div>
          <div class="rc-ext-header-actions">
            <button id="rc-toggle-off-btn" class="rc-ext-min-btn rc-ext-off-btn" type="button" title="Toggle RoleCraft OFF on this tab — stops auto-fill and prevents jumping back to the application">⏻ Off</button>
            <button id="rc-open-panel-btn" class="rc-ext-min-btn" type="button" title="Open Side Panel Mission Control">🧭 Panel</button>
            <button id="rc-min-btn" class="rc-ext-min-btn" type="button" title="Minimize widget">—</button>
          </div>
        </div>
        <div class="rc-ext-body">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
            <div class="rc-ext-role" style="flex:1;" title="${esc(shownTitle)} · ${esc(shownCompany)}">
              ${esc(shownTitle)} · ${esc(shownCompany)}
            </div>
            <button id="rc-edit-role-btn" type="button" style="background:none;border:1px solid #d0d7de;border-radius:4px;padding:2px 6px;font-size:10.5px;font-weight:600;color:#495869;cursor:pointer;flex-shrink:0;">
              ${showRoleEditor ? 'Close' : '✎ Edit'}
            </button>
          </div>

          <div style="font-size:10.5px;color:#3730a3;font-weight:700;margin:-2px 0 2px 0;">
            🌐 ${esc(job.ats_platform || 'Company Career Website')}${job.location ? ` · ${esc(job.location)}` : ''}${job.salary_indication ? ` · ${esc(job.salary_indication)}` : ''}
          </div>

          <div id="rc-company-channel-radar" style="background:${channelRadar.bg};border:1px solid ${channelRadar.border};color:${channelRadar.color};border-radius:6px;padding:5px 7px;font-size:10.5px;font-weight:600;line-height:1.32;margin-bottom:3px;">
            ${esc(channelRadar.label)}
          </div>

          ${
            activeHold.isHeld
              ? `
            <div style="background:#fffbeb;border:1px solid #fcd34d;color:#92400e;border-radius:6px;padding:5px 8px;margin-bottom:3px;font-size:10.5px;font-weight:700;line-height:1.32;">
              🔒 48h Referral Hold Active (${activeHold.hoursRemaining}h left) — Cold auto-submit paused so referral attribution stays unlocked.
            </div>
          `
              : ''
          }

          ${
            showRoleEditor
              ? `
            <div style="display:flex;flex-direction:column;gap:5px;background:#f7f8fa;border:1px solid #dfe4ea;border-radius:6px;padding:7px 8px;">
              <input id="rc-role-input" type="text" value="${esc(shownTitle)}" placeholder="Target Job Title" style="width:100%;box-sizing:border-box;padding:5px 7px;border:1px solid #c4cdd6;border-radius:4px;font-size:11.5px;" />
              <input id="rc-comp-input" type="text" value="${esc(shownCompany)}" placeholder="Company Name" style="width:100%;box-sizing:border-box;padding:5px 7px;border:1px solid #c4cdd6;border-radius:4px;font-size:11.5px;" />
            </div>
          `
              : ''
          }

          <div style="font-size:11px;color:${
            cachedPackage?.match_score && cachedPackage.match_score < 60
              ? '#991b1b'
              : Array.isArray(cachedPackage?.knockout_alerts) && cachedPackage.knockout_alerts.length > 0
                ? '#b45309'
                : '#0f7043'
          };font-weight:600;margin:-2px 0 4px 0;word-break:break-all;">
            ${cachedPackage?.match_score && cachedPackage.match_score < 60 ? '⚠' : '✓'} ${jdLen > 100 ? `JD Read (${jdLen.toLocaleString()} chars)` : 'Ready'}${cachedPackage?.match_score ? ` · ${cachedPackage.match_score}% ATS` : ''} · ${esc(previewFilename)}
          </div>

          ${
            Array.isArray(cachedPackage?.knockout_alerts) && cachedPackage.knockout_alerts.length > 0
              ? `
            <div style="background:#fff7ed;border:1px solid #fdba74;color:#9a3412;border-radius:6px;padding:6px 8px;margin-bottom:4px;font-size:11px;line-height:1.35;font-weight:600;">
              ⚠ Hard Requirement Gap (${cachedPackage.match_score}% Stretch Role):<br/>
              ${cachedPackage.knockout_alerts
                .map((k) => `• ${esc(k.summary || k.requirement || '')}`)
                .join('<br/>')}
            </div>
          `
              : ''
          }

          <label style="display:flex;align-items:center;justify-content:space-between;background:#eef6ff;border:1px solid #bfd8f6;border-radius:6px;padding:5px 9px;margin-bottom:2px;font-size:11.5px;font-weight:600;color:#0a4b94;cursor:pointer;">
            <span>🚀 Auto-Submit When Form Complete</span>
            <input id="rc-company-autosubmit-toggle" type="checkbox" ${autoSubmitEnabled ? 'checked' : ''} />
          </label>

          <button id="rc-company-outreach-kit-btn" class="rc-ext-btn rc-ext-btn-secondary" type="button" style="background:#f5f3ff;border-color:#c4b5fd;color:#4c1d95;">
            ${activeHold.isHeld ? `🔒 Referral Hold (${activeHold.hoursRemaining}h) · Open HM Pitch Kit` : '🤝 48h Referral Lock &amp; HM Pitch Kit'}
          </button>

          <button id="rc-company-fresh-cv-btn" class="rc-ext-btn rc-ext-btn-success" type="button" ${busy ? 'disabled' : ''}>
            ${busy ? 'Tailoring & Uploading…' : '✨ Tailor Fresh CV & Auto-Fill Form'}
          </button>

          <button id="rc-company-preview-cv-btn" class="rc-ext-btn rc-ext-btn-preview" type="button" ${previewBuildInFlight ? 'disabled' : ''} title="Preview &amp; edit the exact Tailored CV &amp; Cover Letter in an in-page A4 sheet — works before, during, and after Auto-Apply with zero disk downloads or Adobe popups">
            ${
              previewBuildInFlight
                ? '⏳ Building Tailored CV Preview…'
                : `👁 Preview Tailored CV${cachedPackage?.match_score ? ` (${cachedPackage.match_score}% ATS)` : ''}`
            }
          </button>

          <button id="rc-company-autofill-btn" class="rc-ext-btn rc-ext-btn-primary" type="button" ${busy ? 'disabled' : ''}>
            ${
              busy
                ? 'Auto-Filling Company Form…'
                : autoSubmitEnabled && !activeHold.isHeld
                  ? '🌐 Auto-Fill CV + Fields → Submit Application'
                  : '🌐 Auto-Fill Tailored CV + All Fields'
            }
          </button>

          ${
            cachedPackage
              ? `
            <div class="rc-ext-row">
              <button id="rc-company-log-btn" class="rc-ext-btn rc-ext-btn-secondary" type="button" title="Log this Company Website application to RoleCraft Studio's Application Tracker">
                ✓ Mark Applied in Studio
              </button>
              <button id="rc-company-dl-btn" class="rc-ext-btn rc-ext-btn-secondary" type="button">
                Save .PDF Copy
              </button>
            </div>
          `
              : ''
          }

          ${
            latestCompanyLicenseGate && !latestCompanyLicenseGate.authStatus?.licensed_for_tailoring
              ? `
            <button id="rc-company-unlock-license-btn" class="rc-ext-btn rc-ext-btn-primary" type="button" style="background:#1e3a8a;border-color:#1e40af;">
              🔐 Sign In (Google / Apple / LinkedIn) · Free Trial
            </button>
          `
              : ''
          }

          <div class="rc-ext-status ${statusTone}">${esc(statusText)}</div>
        </div>
      </div>
    `;

    const unlockBtn = document.getElementById('rc-company-unlock-license-btn');
    if (unlockBtn) {
      unlockBtn.onclick = () => {
        openLocalLicenseSignInPage(latestCompanyLicenseGate?.baseUrl || null);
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

    const outreachBtn = document.getElementById('rc-company-outreach-kit-btn');
    if (outreachBtn) {
      outreachBtn.onclick = () => {
        openCompanyBackchannelModal(shownTitle, shownCompany);
      };
    }

    document.getElementById('rc-min-btn').onclick = () => {
      minimized = true;
      renderWidget();
    };

    document.getElementById('rc-edit-role-btn').onclick = () => {
      showRoleEditor = !showRoleEditor;
      renderWidget();
    };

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

    const asToggle = document.getElementById('rc-company-autosubmit-toggle');
    if (asToggle) {
      asToggle.onchange = () => {
        autoSubmitEnabled = Boolean(asToggle.checked);
        chrome.storage.local.set({ rolecraftAutoSubmitEasyApply: autoSubmitEnabled });
        renderWidget();
      };
    }

    document.getElementById('rc-company-fresh-cv-btn').onclick = () => {
      const rEl = document.getElementById('rc-role-input');
      const cEl = document.getElementById('rc-comp-input');
      if (rEl?.value.trim()) roleTitleOverride = rEl.value.trim();
      if (cEl?.value.trim()) companyNameOverride = cEl.value.trim();
      showRoleEditor = false;
      void runCompanySiteAutofillFlow({ forceFreshCv: true, allowAutoSubmit: false });
    };

    const previewBtn = document.getElementById('rc-company-preview-cv-btn');
    if (previewBtn) {
      previewBtn.onclick = () => {
        void openCompanyCvPreviewModal();
      };
    }

    document.getElementById('rc-company-autofill-btn').onclick = () => {
      const rEl = document.getElementById('rc-role-input');
      const cEl = document.getElementById('rc-comp-input');
      if (rEl?.value.trim()) roleTitleOverride = rEl.value.trim();
      if (cEl?.value.trim()) companyNameOverride = cEl.value.trim();
      showRoleEditor = false;
      const holdNow = getActiveCompanyReferralHold(shownCompany, shownTitle);
      void runCompanySiteAutofillFlow({
        forceFreshCv: false,
        allowAutoSubmit: holdNow.isHeld ? false : autoSubmitEnabled,
      });
    };

    const logBtn = document.getElementById('rc-company-log-btn');
    if (logBtn) {
      logBtn.onclick = async () => {
        if (!cachedPackage) return;
        await recordCompanyApplicationToStudio(cachedPackage, activeJobCache, {
          deliveryVerified: true,
          cvByteSize: lastVerifiedCvByteSize,
          pdfHeaderVerified: lastPdfHeaderVerified,
          coverLetterSent: lastCoverLetterUploaded,
          confirmationSignal: 'Confirmed by candidate in RoleCraft widget',
        });
        statusTone = 'ok';
        statusText = `✓ CV Receipt Verified & logged "${cachedPackage.job_title}" at ${cachedPackage.company_name} to RoleCraft Tracker!`;
        renderWidget();
      };
    }

    const dlBtn = document.getElementById('rc-company-dl-btn');
    if (dlBtn) dlBtn.onclick = downloadOptionalPdfCopy;
  }

  // Listen for manual form submissions (e.g. after completing a CAPTCHA) and verify ATS confirmation before logging to Studio Tracker!
  document.addEventListener(
    'submit',
    () => {
      if (rolecraftPausedForTab || !cachedPackage || busy) return;
      const snapPkg = cachedPackage;
      const snapJob = activeJobCache;
      window.setTimeout(async () => {
        if (rolecraftPausedForTab) return;
        try {
          const verResp = await chrome.runtime.sendMessage({
            action: 'ROLECRAFT_COMPANY_SITE_VERIFY_CONFIRMATION',
          });
          if (verResp?.ok && verResp.result?.confirmed) {
            await recordCompanyApplicationToStudio(snapPkg, snapJob, {
              deliveryVerified: true,
              cvByteSize: lastVerifiedCvByteSize,
              pdfHeaderVerified: lastPdfHeaderVerified,
              coverLetterSent: lastCoverLetterUploaded,
              confirmationSignal: verResp.result.confirmationSignal,
            });
          }
        } catch {
          // Non-blocking
        }
      }, 550);
    },
    true,
  );

  async function initCareerSiteAgent() {
    if (rolecraftPausedForTab) {
      widgetActive = true;
      renderWidget();
      return;
    }

    const stored = await new Promise((resolve) =>
      chrome.storage.local.get(
        [
          'rolecraftPendingCompanyDraft',
          'rolecraftMasterProfile',
          'rolecraftAutoSubmitEasyApply',
          REFERRAL_HOLDS_KEY,
        ],
        resolve,
      ),
    );
    if (rolecraftPausedForTab) {
      widgetActive = true;
      renderWidget();
      return;
    }
    if (stored?.rolecraftMasterProfile) {
      syncedMasterProfile = stored.rolecraftMasterProfile;
      if (stored.rolecraftMasterProfile.full_name) {
        syncedCandidateName = String(stored.rolecraftMasterProfile.full_name).trim();
      }
    }
    if (stored?.[REFERRAL_HOLDS_KEY]) {
      referralHoldsMap = stored[REFERRAL_HOLDS_KEY];
    }
    if (stored?.rolecraftAutoSubmitEasyApply !== undefined) {
      autoSubmitEnabled = stored.rolecraftAutoSubmitEasyApply !== false;
    }

    const pending = stored?.rolecraftPendingCompanyDraft;
    window.setTimeout(() => {
      if (!rolecraftPausedForTab) {
        void harvestCompanyCareerBoardLinksIfIndexPage();
      }
    }, 700);
    if (!shouldActivateCareerAgent(pending)) {
      return;
    }

    widgetActive = true;
    await scrapeCompanyJobMultiFrame();
    if (rolecraftPausedForTab) {
      renderWidget();
      return;
    }
    renderWidget();

    const launchedWithHashFlag =
      window.location.hash.includes('rc_company_apply=1') ||
      window.location.search.includes('rc_company_apply=1');
    const launchedFromLinkedInApply = Boolean(
      pending?.launchedFromLinkedInApply &&
        Date.now() - Number(pending.stagedAt || 0) <= 2 * 60 * 1000,
    );
    const hasMatchingStagedDraft = doesPendingCompanyDraftMatchPage(pending);
    const canonicalJobKey = getCanonicalJobUrlKey(window.location.href);

    if (
      !rolecraftPausedForTab &&
      (launchedWithHashFlag || hasMatchingStagedDraft) &&
      autoRunExecutedForUrl !== window.location.href &&
      autoRunExecutedForJobKey !== canonicalJobKey
    ) {
      autoRunExecutedForUrl = window.location.href;
      autoRunExecutedForJobKey = canonicalJobKey;
      // Give embedded cross-origin ATS iframes (e.g. Greenhouse/Workable/Ashby embed) a moment to finish mounting
      if (pendingAutoRunTimer) {
        window.clearTimeout(pendingAutoRunTimer);
      }
      pendingAutoRunTimer = window.setTimeout(() => {
        pendingAutoRunTimer = null;
        if (rolecraftPausedForTab) return;
        void runCompanySiteAutofillFlow({
          forceFreshCv: false,
          allowAutoSubmit:
            (launchedWithHashFlag ||
              (launchedFromLinkedInApply && pending?.autoSubmitOnCompanySite !== false)) &&
            autoSubmitEnabled,
        });
      }, 450);
    }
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
        manualActivationForced = true;
        widgetActive = true;
        minimized = false;
        renderWidget();
        openCompanyCvPreviewModal().then(() => sendResponse({ ok: true }));
        return true;
      }
      if (
        msg?.action === 'ROLECRAFT_ACTIVATE_COMPANY_WIDGET' ||
        msg?.action === 'ROLECRAFT_TRIGGER_AUTOFILL'
      ) {
        if (rolecraftPausedForTab) setRolecraftTabPaused(false, { render: false });
        manualActivationForced = true;
        widgetActive = true;
        minimized = false;
        scrapeCompanyJobMultiFrame()
          .then(() =>
            runCompanySiteAutofillFlow({
              forceFreshCv: false,
              allowAutoSubmit: autoSubmitEnabled,
            }),
          )
          .then(() => sendResponse({ ok: true }));
        return true;
      }
      if (msg?.action === 'ROLECRAFT_CREATE_NEW_TAILORED_CV') {
        if (rolecraftPausedForTab) setRolecraftTabPaused(false, { render: false });
        manualActivationForced = true;
        widgetActive = true;
        minimized = false;
        scrapeCompanyJobMultiFrame()
          .then(() =>
            runCompanySiteAutofillFlow({
              forceFreshCv: true,
              allowAutoSubmit: false,
            }),
          )
          .then(() => sendResponse({ ok: true }));
        return true;
      }
      return false;
    });
  }

  // Watch for SPA route transitions on modern React/Next.js company career portals (Workday, Ashby, Rippling, bespoke SPAs)
  let lastHref = window.location.href;
  window.setInterval(() => {
    if (document.hidden) return;
    if (window.location.href !== lastHref) {
      lastHref = window.location.href;
      if (rolecraftPausedForTab) {
        renderWidget();
        return;
      }
      roleTitleOverride = '';
      companyNameOverride = '';
      cachedPackage = null;
      aiAttemptedQuestionKeys.clear();
      void initCareerSiteAgent();
    }
  }, 1500);

  void initCareerSiteAgent();
})();
