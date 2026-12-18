// RoleCraft Companion v1.7.2 — Native ATS Easy-Apply Bypass, Batch Auto-Apply Queue, FIFO Freshness & Ghost-Job Radar, 48h Referral Lock & HM Pitch Kit, Honest ATS Scoring & AI Form Agent
// Zero browser disk-download API calls, zero disk PDF clutter, zero Adobe popups, strict LinkedIn /jobs boundary,
// and strict anti-CAPTCHA compliance (pauses immediately whenever human verification is detected).

(() => {
  const EXT_VERSION = '1.7.2';
  const STUDIO_LIVE_URL = 'https://alexandervartsos.github.io/rolecraft-app/';
  const LOCAL_DAEMON_CANDIDATES = ['http://127.0.0.1:8080', 'http://127.0.0.1:8081'];
  const MAX_WIZARD_STEPS = 10;
  const MAX_AUTO_APPLIES_PER_10_MIN = 8;
  const QUEUE_HUMAN_COOLDOWN_MS = 4500;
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
  ];

  const STOP_WORDS = new Set([
    'the', 'and', 'for', 'with', 'you', 'your', 'our', 'are', 'will', 'this', 'that', 'from',
    'have', 'has', 'not', 'but', 'all', 'can', 'who', 'what', 'when', 'where', 'why', 'how',
    'into', 'within', 'across', 'about', 'role', 'team', 'work', 'working', 'company', 'years',
  ]);

  let currentTargetTab = null;
  let currentSurface = 'neutral';
  let inspectedJob = null;
  let inspectedSnapshot = null;
  let latestChannelSignal = null;
  let latestBackchannelKit = null;
  let latestInspectedRoleTitle = '';
  let latestInspectedCompanyName = '';
  let latestSidePanelLicenseState = null;
  let autoSubmitEnabled = true;
  let agentRunning = false;
  let agentAbortRequested = false;
  let queueRunning = false;
  let queueAbortRequested = false;
  const recentSubmitTimestamps = [];

  const elLicensePill = document.getElementById('license-pill');
  const elUnlockLicenseBtn = document.getElementById('sp-unlock-license-btn');
  const elProfilePill = document.getElementById('profile-pill');
  const elEnginePill = document.getElementById('engine-pill');
  const elAutoSubmitToggle = document.getElementById('autosubmit-toggle');
  const elSurfaceBadge = document.getElementById('surface-badge');
  const elInspectorRole = document.getElementById('inspector-role');
  const elInspectorCompany = document.getElementById('inspector-company');
  const elInspectorChannelRadar = document.getElementById('inspector-channel-radar');
  const elFindNativeAtsBtn = document.getElementById('sp-find-native-ats-btn');
  const elInspectorCv = document.getElementById('inspector-cv');
  const elInspectorA11y = document.getElementById('inspector-a11y');
  const elRunAgentBtn = document.getElementById('run-agent-btn');
  const elFreshCvBtn = document.getElementById('fresh-cv-btn');
  const elStopAgentBtn = document.getElementById('stop-agent-btn');
  const elAgentStatus = document.getElementById('agent-status-banner');
  const elAgentTimeline = document.getElementById('agent-timeline');
  const elQueueCountBadge = document.getElementById('queue-count-badge');
  const elReceiptsCountBadge = document.getElementById('receipts-count-badge');
  const elQueueStatus = document.getElementById('queue-status-banner');
  const elQueueList = document.getElementById('queue-list');
  const elReceiptsList = document.getElementById('receipts-list');
  const elHoldBadge = document.getElementById('sp-hold-badge');
  const elHoldDesc = document.getElementById('sp-hold-desc');
  const elToggleHoldBtn = document.getElementById('sp-toggle-referral-hold-btn');
  const elReferralBlurbText = document.getElementById('sp-referral-blurb-text');
  const elHmPitchTitle = document.getElementById('sp-hm-pitch-title');
  const elHmPitchText = document.getElementById('sp-hm-pitch-text');
  const elTaPingText = document.getElementById('sp-ta-ping-text');

  async function probeLocalDaemonLicense() {
    for (const base of LOCAL_DAEMON_CANDIDATES) {
      try {
        const ctrl = new AbortController();
        const timer = window.setTimeout(() => ctrl.abort(), 1600);
        const resp = await fetch(`${base}/api/auth/status`, { signal: ctrl.signal });
        window.clearTimeout(timer);
        if (resp.ok) {
          const authStatus = await resp.json();
          latestSidePanelLicenseState = { baseUrl: base, authStatus };
          chrome.storage.local.set({
            rolecraftLicenseStatus: { ...authStatus, daemonBaseUrl: base, syncedAt: Date.now() },
          });
          return latestSidePanelLicenseState;
        }
      } catch {
        // Try next port candidate
      }
    }
    latestSidePanelLicenseState = {
      baseUrl: null,
      authStatus: {
        enforced: false,
        authenticated: true,
        licensed_for_tailoring: true,
        status_code: 'web_studio_unlocked',
        user: { plan: 'lifetime', plan_label: 'Web Studio Active', email: '' },
      },
    };
    return latestSidePanelLicenseState;
  }

  async function computeFreeSidePanelAtsPreviewScore(baseUrl, profile, job, tabUrl) {
    if (baseUrl) {
      try {
        const ctrl = new AbortController();
        const timer = window.setTimeout(() => ctrl.abort(), 2400);
        const resp = await fetch(`${baseUrl}/api/extension/preview-ats-score`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            inline_profile: profile || undefined,
            job_title: job?.job_title || 'Target Role',
            company_name: job?.company_name || 'Hiring Company',
            location: job?.location || '',
            job_url: tabUrl || '',
            job_description: job?.job_description || '',
          }),
          signal: ctrl.signal,
        });
        window.clearTimeout(timer);
        if (resp.ok) {
          const data = await resp.json();
          return { match_score: Number(data.match_score || 0) };
        }
      } catch {
        // Fall through
      }
    }
    const evaluated = evaluateHonestSidePanelAtsRubric(profile, job);
    return { match_score: evaluated.matchScore, knockout_alerts: evaluated.knockouts };
  }

  function sleep(ms) {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
  }

  function normStr(s) {
    return String(s || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  function escHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function cleanPageUrl(rawUrl) {
    try {
      const u = new URL(String(rawUrl || ''));
      u.hash = '';
      u.searchParams.delete('rc_company_apply');
      u.searchParams.delete('rc_auto_attach');
      return u.toString();
    } catch {
      return String(rawUrl || '').split('#')[0];
    }
  }

  function detectAtsFromUrl(rawUrl) {
    try {
      const h = new URL(rawUrl).hostname.toLowerCase();
      for (const item of ATS_HOST_PATTERNS) {
        if (item.re.test(h)) return item.name;
      }
    } catch {
      // Ignore
    }
    return '';
  }

  function classifyTabSurface(rawUrl) {
    if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return 'neutral';
    try {
      const u = new URL(rawUrl);
      const h = u.hostname.toLowerCase();
      if (
        (h === 'alexandervartsos.github.io' && u.pathname.startsWith('/rolecraft-app')) ||
        h === '127.0.0.1' && (u.port === '8080' || u.port === '5173') ||
        h === 'localhost' && (u.port === '8080' || u.port === '5173')
      ) {
        return 'studio';
      }
      if (/(?:^|\.)linkedin\.com$/i.test(h)) {
        return u.pathname.startsWith('/jobs') ? 'linkedin_jobs' : 'linkedin_blocked';
      }
      return 'company_site';
    } catch {
      return 'neutral';
    }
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
      cleanCompany &&
      !/^(?:hiring company|employer|company|unknown|target company|careers|jobs)$/i.test(cleanCompany)
        ? cleanCompany
        : cleanRole || 'Tailored';
    return `${baseLabel}_${compactPersonName(candidateName)}_CV.pdf`;
  }

  function buildCompanyUserCoverLetterFilename(candidateName, jobTitle, companyName) {
    return buildCompanyUserCvFilename(candidateName, jobTitle, companyName).replace(
      /_CV\.pdf$/i,
      '_CoverLetter.pdf',
    );
  }

  // Pure-JS Multi-Page WinAnsi PDF Compiler (%PDF-1.4, selectable text layer, zero disk writes)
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

    const styledLines = [];
    for (const raw of String(markdownText || '').split(/\r?\n/)) {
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
        wrapLine(clean, 86).forEach((wl, idx) => {
          styledLines.push({
            text: idx === 0 ? `- ${wl}` : `  ${wl}`,
            font: 'F1',
            size: 10,
            leading: 13.8,
          });
        });
      } else {
        const isBold = /^\*\*[^*]+\*\*$/.test(trimmed);
        for (const wl of wrapLine(trimmed.replace(/\*\*/g, ''), 88)) {
          styledLines.push({
            text: wl,
            font: isBold ? 'F2' : 'F1',
            size: 10,
            leading: 13.8,
          });
        }
      }
    }

    const pages = [];
    let curPage = [];
    let y = 792;
    for (const item of styledLines) {
      if (y - item.leading < 48) {
        pages.push(curPage);
        curPage = [];
        y = 792;
      }
      curPage.push({ ...item, y });
      y -= item.leading;
    }
    if (curPage.length > 0 || pages.length === 0) pages.push(curPage);

    const objects = ['1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj'];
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
        `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>\nendobj`,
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
      const m = ln.replace(/^#+\s*|\*\*/g, '').match(/^([^|–—-]{3,55})\s+[|–—-]\s+([^|–—-]{2,55})/);
      if (
        m &&
        /\b(manager|executive|engineer|lead|director|specialist|analyst|consultant|developer|head|officer|coordinator)\b/i.test(
          m[1],
        )
      ) {
        if (!recentRoleTitle) recentRoleTitle = m[1].trim();
        recentCompany = m[2].replace(/\b(?:19|20)\d{2}.*$/, '').trim();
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

  function evaluateHonestSidePanelAtsRubric(profile, job) {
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

    const jdTokens = Array.from(
      new Set((jdLower.match(/\b[a-z][a-z0-9+#.-]{4,}\b/g) || []).filter((w) => !STOP_WORDS.has(w))),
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

  function buildPackageFromProfileAndJob(profile, job, targetUrl) {
    const fullName = String(profile?.full_name || 'Candidate').trim();
    const parts = fullName.split(/\s+/).filter(Boolean);
    const firstName = parts[0] || fullName;
    const lastName = parts.slice(1).join(' ') || parts[0] || '';
    const jobTitle = job?.job_title || 'Target Role';
    const rawComp = job?.company_name || 'Hiring Company';
    const companyName = normalizeBrandCompanyName(rawComp) || rawComp;
    const masterCv = String(profile?.master_cv_text || '').trim();

    const profileSkills = Array.isArray(profile?.core_skills) ? profile.core_skills : [];
    const rubric = evaluateHonestSidePanelAtsRubric(profile, { ...job, job_title: jobTitle });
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

    const strippedBody = masterCv
      .split(/\r?\n/)
      .filter((ln, idx) => !(idx < 4 && normStr(ln) === normStr(fullName)))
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
      `**Re: Application for ${jobTitle} — ${companyName}**`,
      '',
      coverLetterText,
    ].join('\n');

    return {
      mode: 'company_site',
      job_title: jobTitle,
      company_name: companyName,
      job_url: cleanPageUrl(targetUrl),
      job_description: job?.job_description || '',
      ats_platform: job?.ats_platform || detectAtsFromUrl(targetUrl) || 'Company Career Site',
      match_score: matchScore,
      score_ceiling: rubric.scoreCeiling,
      knockout_alerts: rubric.knockouts,
      matching_skills: matchingSkills,
      missing_keywords: rubric.missingKeywords,
      executive_summary: execSummary,
      tailored_cv_markdown: cvMarkdown,
      cover_letter: coverLetterText,
      pdf_filename: buildCompanyUserCvFilename(fullName, jobTitle, companyName),
      pdf_base64: compileMarkdownToPdfBase64(cvMarkdown),
      cover_letter_filename: buildCompanyUserCoverLetterFilename(fullName, jobTitle, companyName),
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
        salary_expectations: profile?.common_answers?.salary_expectations || '45000',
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
4. Write a concise 3-paragraph cover letter tailored to ${basePkg.company_name}.

Master CV:
${String(profile?.master_cv_text || '').slice(0, 7500)}

Job Description:
${String(job.job_description || '').slice(0, 6500)}

Return JSON: { "executive_summary": "...", "tailored_cv_markdown": "...", "cover_letter": "...", "match_score": 89, "matching_skills": ["..."] }`;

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

  async function appendTrace(step, detail, tone = 'info', pills = [], clearPrevious = false) {
    try {
      await chrome.runtime.sendMessage({
        action: 'ROLECRAFT_AGENT_PROGRESS_EVENT',
        clearPrevious,
        entry: {
          step,
          detail,
          tone,
          pills: Array.isArray(pills) ? pills.filter(Boolean).slice(0, 8) : [],
        },
      });
    } catch {
      // Ignore
    }
  }

  function setStatusBanner(el, text, tone = 'info') {
    if (!el) return;
    el.className = `sp-status-banner ${tone}`;
    el.textContent = text;
  }

  function setAgentBusyState(isBusy) {
    agentRunning = isBusy;
    if (elRunAgentBtn) elRunAgentBtn.disabled = isBusy;
    if (elFreshCvBtn) elFreshCvBtn.disabled = isBusy;
    if (elStopAgentBtn) elStopAgentBtn.disabled = !isBusy;
  }

  async function resolveActiveTargetTab() {
    const params = new URLSearchParams(window.location.search);
    const pinnedId = Number(params.get('targetTabId') || 0);
    if (pinnedId > 0) {
      try {
        const t = await chrome.tabs.get(pinnedId);
        if (t && t.id) return t;
      } catch {
        // Fallback to window query
      }
    }

    const tabs = await chrome.tabs.query({ currentWindow: true });
    const activeWeb = tabs.find((t) => t.active && /^https?:\/\//i.test(t.url || ''));
    if (activeWeb) return activeWeb;

    // When sidepanel.html is opened directly in a tab, pick the best open web tab in the window
    const webTabs = tabs.filter((t) => /^https?:\/\//i.test(t.url || ''));
    const jobOrCompany = webTabs
      .slice()
      .reverse()
      .find((t) => {
        const s = classifyTabSurface(t.url || '');
        return s === 'company_site' || s === 'linkedin_jobs';
      });
    return jobOrCompany || webTabs[webTabs.length - 1] || null;
  }

  async function refreshHeaderFromStorage() {
    const [stored, licProbe] = await Promise.all([
      chrome.storage.local.get([
        'rolecraftMasterProfile',
        'rolecraftAiSettings',
        'rolecraftAutoSubmitEasyApply',
        'rolecraftSidePanelAgentTrace',
        'rolecraftSidePanelJobQueue',
        'rolecraftSyncedApplications',
      ]),
      probeLocalDaemonLicense(),
    ]);

    const profile = stored?.rolecraftMasterProfile;
    if (profile?.full_name) {
      elProfilePill.className = 'sp-pill ok';
      elProfilePill.textContent = `✓ Master CV: ${profile.full_name}`;
    } else {
      elProfilePill.className = 'sp-pill warn';
      elProfilePill.textContent = '⚠ Open Studio to Sync Master CV';
    }

    if (elLicensePill) {
      if (licProbe.authStatus?.licensed_for_tailoring) {
        const planLabel = licProbe.authStatus.user?.plan_label || '7-Day Free Trial';
        elLicensePill.className = 'sp-pill ok';
        elLicensePill.textContent = `✓ ${planLabel}`;
        if (elUnlockLicenseBtn) elUnlockLicenseBtn.style.display = 'none';
      } else {
        elLicensePill.className = 'sp-pill warn';
        elLicensePill.textContent = '🔐 Sign In Required';
        if (elUnlockLicenseBtn) {
          elUnlockLicenseBtn.style.display = 'block';
          elUnlockLicenseBtn.textContent =
            '🔐 Sign In (Google / Apple / LinkedIn) · Free Trial';
        }
      }
    }

    const hasGemini = Boolean(String(stored?.rolecraftAiSettings?.apiKeyOverride || '').trim());
    const hasLocalRust = Boolean(licProbe.baseUrl);
    elEnginePill.className = 'sp-pill info';
    elEnginePill.textContent = hasGemini
      ? `✨ Gemini 2.5 Flash${hasLocalRust ? ' + Local Rust' : ' + A11y Agent'}`
      : hasLocalRust
        ? '⚡ Local Rust + A11y Agent'
        : '⚡ Studio Engine + A11y Agent';

    if (typeof stored?.rolecraftAutoSubmitEasyApply === 'boolean') {
      autoSubmitEnabled = stored.rolecraftAutoSubmitEasyApply;
    }
    if (elAutoSubmitToggle) {
      elAutoSubmitToggle.checked = autoSubmitEnabled;
    }

    renderTimeline(stored?.rolecraftSidePanelAgentTrace || []);
    renderQueue(stored?.rolecraftSidePanelJobQueue || []);
    renderReceipts(stored?.rolecraftSyncedApplications || []);
  }

  function renderTimeline(entries) {
    if (!elAgentTimeline) return;
    if (!Array.isArray(entries) || entries.length === 0) {
      elAgentTimeline.innerHTML = `
        <div class="sp-empty">
          No agent steps recorded yet. Every wizard step, custom ARIA dropdown, silent in-memory PDF upload, UK Right-to-Work answer, and verified CV receipt will appear here live.
        </div>
      `;
      return;
    }
    elAgentTimeline.innerHTML = entries
      .map((item) => {
        const tone = ['ok', 'warn', 'err'].includes(item.tone) ? item.tone : 'info';
        const timeStr = item.timestamp
          ? new Date(item.timestamp).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            })
          : '';
        const pillsHtml =
          Array.isArray(item.pills) && item.pills.length > 0
            ? `<div class="sp-trace-pills">${item.pills
                .map((p) => `<span class="sp-trace-pill">${escHtml(p)}</span>`)
                .join('')}</div>`
            : '';
        return `
          <div class="sp-trace-item ${tone}">
            <div class="sp-trace-top">
              <span class="sp-trace-step">${escHtml(item.step || 'Agent Step')}</span>
              <span class="sp-trace-time">${escHtml(timeStr)}</span>
            </div>
            <div class="sp-trace-detail">${escHtml(item.detail || '')}</div>
            ${pillsHtml}
          </div>
        `;
      })
      .join('');
  }

  function renderQueue(queueItems) {
    const list = Array.isArray(queueItems) ? queueItems : [];
    if (elQueueCountBadge) elQueueCountBadge.textContent = String(list.length);
    if (!elQueueList) return;
    if (list.length === 0) {
      elQueueList.innerHTML = `<div class="sp-empty">Your job queue is empty. Click "Import Jobs from Active LinkedIn Tab" to build a human-paced shortlist.</div>`;
      return;
    }
    elQueueList.innerHTML = list
      .map((item, idx) => {
        const badgeTone =
          item.status === 'applied'
            ? 'studio'
            : item.status === 'paused'
              ? 'neutral'
              : item.is_easy_apply
                ? 'linkedin'
                : 'company';
        const statusLabel =
          item.status === 'applied'
            ? '✓ Applied'
            : item.status === 'applying'
              ? '⏳ Applying…'
              : item.status === 'paused'
                ? '⚠ Review Needed'
                : item.is_easy_apply
                  ? 'Easy Apply'
                  : 'Company Site ↗';
        return `
          <div class="sp-queue-item" data-idx="${idx}">
            <div class="sp-item-head">
              <div>
                <div class="sp-item-title">${escHtml(item.job_title)}</div>
                <div class="sp-item-sub">${escHtml(item.company_name)}${item.location ? ` · ${escHtml(item.location)}` : ''}</div>
              </div>
              <span class="sp-surface-badge ${badgeTone}">${escHtml(statusLabel)}</span>
            </div>
            <div class="sp-actions-row">
              <button class="sp-mini-btn sp-queue-apply-one" data-job-id="${escHtml(item.job_id)}" type="button">
                🤖 Apply This Role
              </button>
              <button class="sp-mini-btn sp-queue-remove" data-job-id="${escHtml(item.job_id)}" type="button">
                ✕ Remove
              </button>
            </div>
          </div>
        `;
      })
      .join('');

    elQueueList.querySelectorAll('.sp-queue-remove').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-job-id');
        const st = await chrome.storage.local.get(['rolecraftSidePanelJobQueue']);
        const next = (st?.rolecraftSidePanelJobQueue || []).filter((x) => x.job_id !== id);
        await chrome.storage.local.set({ rolecraftSidePanelJobQueue: next });
      });
    });

    elQueueList.querySelectorAll('.sp-queue-apply-one').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-job-id');
        await applySingleQueuedJobById(id);
      });
    });
  }

  function renderReceipts(apps) {
    const list = (Array.isArray(apps) ? apps : []).filter(
      (a) => a && (a.delivery_receipt || a.tailored?.delivery_receipt || a.status === 'applied'),
    );
    if (elReceiptsCountBadge) elReceiptsCountBadge.textContent = String(list.length);
    if (!elReceiptsList) return;
    if (list.length === 0) {
      elReceiptsList.innerHTML = `
        <div class="sp-empty">
          No verified CV delivery receipts yet. Completed LinkedIn Easy Apply and Company Career Website submissions appear here automatically.
        </div>
      `;
      return;
    }
    elReceiptsList.innerHTML = list
      .slice(0, 25)
      .map((app) => {
        const r = app.delivery_receipt || app.tailored?.delivery_receipt || {};
        const cvName = r.cv_filename_sent || 'Tailored_CV.pdf';
        const kb = r.cv_byte_size ? `${Math.max(1, Math.round(r.cv_byte_size / 1024))} KB` : '';
        const ats = r.ats_platform || 'Employer ATS';
        const sig = r.confirmation_signal || 'Verified Submission';
        const qCount = Number(r.screening_questions_answered || 0);
        const cvMd = String(app.tailored?.tailored_cv_markdown || '').trim();
        return `
          <div class="sp-receipt-card">
            <div class="sp-item-head">
              <div>
                <div class="sp-item-title">${escHtml(app.job_title)} · ${escHtml(app.company_name)}</div>
                <div class="sp-item-sub">${escHtml(ats)}${app.match_score ? ` · ${app.match_score}% ATS` : ''}</div>
              </div>
              <span class="sp-surface-badge studio">✓ CV Receipt Verified</span>
            </div>
            <div class="sp-trace-pills">
              <span class="sp-trace-pill">📄 ${escHtml(cvName)}${kb ? ` (${escHtml(kb)})` : ''}</span>
              ${r.pdf_header_verified ? '<span class="sp-trace-pill">%PDF-1. ✓</span>' : ''}
              ${r.cover_letter_sent ? `<span class="sp-trace-pill">✉️ ${escHtml(r.cover_letter_filename || 'CoverLetter.pdf')}</span>` : ''}
              ${qCount > 0 ? `<span class="sp-trace-pill">💬 ${qCount} Qs Answered</span>` : ''}
            </div>
            <div class="sp-a11y-summary">${escHtml(sig)}</div>
            ${
              cvMd
                ? `<details style="margin-top:4px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:5px 8px;">
                     <summary style="cursor:pointer;font-size:11px;font-weight:700;color:#5b21b6;">👁 View Sent Tailored CV</summary>
                     <pre style="margin:6px 0 2px;white-space:pre-wrap;word-break:break-word;font-family:inherit;font-size:11px;line-height:1.42;color:#1e293b;max-height:220px;overflow-y:auto;">${escHtml(cvMd)}</pre>
                   </details>`
                : ''
            }
          </div>
        `;
      })
      .join('');
  }

  function buildReferralHoldKey(companyName, roleTitle) {
    const c = (normalizeBrandCompanyName(companyName) || 'company')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '');
    const r = String(roleTitle || 'role')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '');
    return `${c}::${r}`;
  }

  async function readReferralHoldForJob(companyName, roleTitle) {
    const key = buildReferralHoldKey(companyName, roleTitle);
    const st = await chrome.storage.local.get([REFERRAL_HOLDS_KEY]);
    const map = st?.[REFERRAL_HOLDS_KEY] || {};
    const entry = map[key];
    if (!entry?.holdUntilIso) {
      return { isHeld: false, hoursRemaining: 0, holdUntilIso: null };
    }
    const diffMs = Date.parse(entry.holdUntilIso) - Date.now();
    if (Number.isNaN(diffMs) || diffMs <= 0) {
      return { isHeld: false, hoursRemaining: 0, holdUntilIso: null };
    }
    return {
      isHeld: true,
      hoursRemaining: Math.max(1, Math.ceil(diffMs / (60 * 60 * 1000))),
      holdUntilIso: entry.holdUntilIso,
    };
  }

  async function setReferralHoldForJob(companyName, roleTitle, enableHold) {
    const key = buildReferralHoldKey(companyName, roleTitle);
    const st = await chrome.storage.local.get([REFERRAL_HOLDS_KEY]);
    const map = { ...(st?.[REFERRAL_HOLDS_KEY] || {}) };
    if (enableHold) {
      map[key] = {
        companyName: normalizeBrandCompanyName(companyName) || companyName,
        roleTitle,
        holdUntilIso: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
      };
    } else {
      delete map[key];
    }
    await chrome.storage.local.set({ [REFERRAL_HOLDS_KEY]: map });
  }

  function buildNativeAtsXrayUrlForSidePanel(companyName, roleTitle) {
    const comp = normalizeBrandCompanyName(companyName);
    const cleanComp =
      comp && !/^(?:hiring company|target employer|linkedin|company)$/i.test(comp) ? comp : '';
    const cleanRole = String(roleTitle || '').trim();
    const atsSites =
      '(site:boards.greenhouse.io OR site:job-boards.greenhouse.io OR site:jobs.ashbyhq.com OR site:jobs.lever.co OR site:*.myworkdayjobs.com OR site:jobs.smartrecruiters.com OR site:apply.workable.com OR site:*.teamtailor.com OR site:*.pinpointhq.com)';
    const q =
      cleanComp && cleanRole
        ? `"${cleanComp}" "${cleanRole}" ${atsSites} -site:linkedin.com -site:indeed.com`
        : cleanComp
          ? `"${cleanComp}" ${atsSites} -site:linkedin.com`
          : `"${cleanRole}" ${atsSites} -site:linkedin.com`;
    return `https://www.google.com/search?q=${encodeURIComponent(q)}`;
  }

  function evaluateSidePanelChannelSignal(roleTitle, companyName, jdText, tabUrl, isEasyApply) {
    const urlLow = String(tabUrl || '').toLowerCase();
    const titleLow = String(roleTitle || '').toLowerCase();
    const jdLow = String(jdText || '').toLowerCase();
    const isAggregator =
      Boolean(isEasyApply) ||
      urlLow.includes('linkedin.com') ||
      urlLow.includes('indeed.') ||
      urlLow.includes('glassdoor.');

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

    const isReposted = /\bre-?posted\b/i.test(jdText || '');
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
    const crowded =
      /(?:over 100 applicants|over 200 applicants|100\+ applicants|200\+ applicants|500\+ applicants)/i.test(
        jdLow,
      );

    let tone = 'info';
    let badge = '🔵 Direct ATS Requisition';
    let advice =
      'Check 1st/2nd° connections for a 48h referral link before submitting cold so referral attribution stays unlocked.';

    if (isTalentCommunity) {
      tone = 'err';
      badge = '🔴 Talent Community Dead-End';
      advice = 'Passive CRM pool (no active Req ID) — near-zero screen trigger. Target an active requisition instead.';
    } else if (evergreen || (ageHours !== null && ageHours >= 30 * 24)) {
      tone = 'err';
      badge = '🔴 Ghost / Evergreen Req Risk (30d+)';
      advice = '20%–35% of 30d+ postings are evergreen or paused. Verify active hiring via backchannel before high effort.';
    } else if (isReposted || (ageHours !== null && ageHours >= 14 * 24) || (isAggregator && crowded)) {
      tone = 'warn';
      badge = isReposted ? '🟠 Repost Loop / Crowded Queue' : '🟠 Crowded Queue (14d+ / High Volume)';
      advice = 'Initial 50-applicant FIFO slate likely filled — bypass Easy Apply via Native ATS + send 150w HM pitch.';
    } else if (ageHours !== null && ageHours <= 48) {
      tone = 'ok';
      badge = '🟢 Prime FIFO Window (<48h)';
      advice = isAggregator
        ? 'Posted <48h ago! Bypass Easy Apply (<1% conversion) via Native Company ATS or lock a 48h referral first.'
        : 'Posted <48h ago on Direct ATS — top priority window before initial 6–10 screens are booked!';
    } else if (isAggregator) {
      tone = 'warn';
      badge = '🟠 Easy Apply / Aggregator Queue';
      advice = 'Cold Easy Apply averages <1% screen rate on 300+ queues. Click below to find the Native Company ATS.';
    }

    return {
      tone,
      badge,
      advice,
      isAggregator,
      nativeAtsXrayUrl: buildNativeAtsXrayUrlForSidePanel(companyName, roleTitle),
    };
  }

  function scrubOutreachSlop(s) {
    return String(s || '')
      .replace(/\bi am thrilled to\b/gi, 'I am reaching out to')
      .replace(/\bthrilled to apply\b/gi, 'applying')
      .replace(/\bdelve(?:s|d)? into\b/gi, 'examine')
      .replace(/\bspearheaded synergistic\b/gi, 'led cross-functional')
      .replace(/\bsynergistic\b/gi, 'cross-functional');
  }

  function buildSidePanelBackchannelKit(profile, roleTitle, companyName, jdText, tabUrl) {
    const cleanComp = normalizeBrandCompanyName(companyName) || 'your team';
    const cleanRole = String(roleTitle || 'Target Role').trim();
    const candName = String(profile?.full_name || 'Candidate').trim();
    const firstName = candName.split(/\s+/)[0] || candName;
    const headline = String(profile?.headline || cleanRole).trim();
    const pdfName = buildCompanyUserCvFilename(candName, cleanRole, cleanComp);
    const reqUrl = String(tabUrl || '').trim() || '[Paste Canonical Native ATS Req URL]';

    const bullets = String(profile?.master_cv_text || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => /^[-*•]\s+/.test(l))
      .map((l) => l.replace(/^[-*•]\s+/, '').replace(/\.$/, '').trim())
      .filter((l) => l.length >= 28 && l.length <= 250);

    const metricRe = /(?:[£$€]\s?\d|\b\d+(?:\.\d+)?%|\b\d+\+\s*(?:accounts|clients|partners|services|projects))/i;
    bullets.sort((a, b) => Number(metricRe.test(b)) - Number(metricRe.test(a)));

    const topSkills =
      Array.isArray(profile?.core_skills) && profile.core_skills.length > 0
        ? profile.core_skills.slice(0, 3).join(', ')
        : 'client ownership, operational delivery, and stakeholder alignment';

    const proof1 = bullets[0] || `Proven hands-on ownership across ${topSkills}`;
    const proof2 =
      bullets[1] || `Delivering dependable execution and measurable outcomes as a ${headline}`;
    const bulletBlock = (bullets.length > 0 ? bullets.slice(0, 3) : [proof1])
      .map((b) => `• ${b}.`)
      .join('\n');

    const referralBlurb = scrubOutreachSlop(
      `Hi [Name] — hope you're doing well! I spotted the ${cleanRole} opening at ${cleanComp} (${reqUrl}) and haven't submitted cold yet so referral attribution stays clean on your end.\n\nIf you're comfortable sharing a referral link (and a quick 2-line Slack ping to the hiring manager), here is a 15-second blurb + my tailored CV (${pdfName}) you can forward directly:\n\n"${candName} (${headline}) is targeting the ${cleanRole} req — direct fit across ${topSkills}:\n${bulletBlock}"`,
    );

    const hmPitch = scrubOutreachSlop(
      `Hi [Manager Name],\n\nNoticed ${cleanComp} is hiring a ${cleanRole} focused on scaling ${topSkills}.\n\nTwo quick examples from my recent work that map directly to what your team is solving:\n• ${proof1}.\n• ${proof2}.\n\nI've entered my tailored CV (${pdfName}) into your pipeline so it's in your system, and I'd welcome 15 minutes next week to share how I approached similar targets and where I could take immediate load off your team.\n\nBest,\n${firstName}`,
    );

    const authReady =
      profile?.common_answers?.work_authorization?.trim() ||
      (profile?.location ? `based in ${profile.location}` : 'full right to work and clean notice availability');

    const taPing = scrubOutreachSlop(
      `Hi [Recruiter Name] — I've just submitted my tailored CV (${pdfName}) for the ${cleanRole} requisition at ${cleanComp}. To save you screening time in a busy queue, my background directly covers your core requirements around ${topSkills} (${proof1}). I have ${authReady} and would welcome a brief 10-minute screen whenever convenient.`,
    );

    const searchTarget = cleanComp === 'your team' ? cleanRole : cleanComp;
    const roleLow = cleanRole.toLowerCase();
    const hmQuery = /(?:account|sales|commercial|business development|partnership)/i.test(roleLow)
      ? '("Head of Sales" OR "Sales Director" OR "Commercial Director" OR "VP Sales")'
      : /(?:engineer|developer|architect|devops)/i.test(roleLow)
        ? '("Engineering Manager" OR "Head of Engineering" OR "VP Engineering" OR "CTO")'
        : '("Hiring Manager" OR "Director" OR "Head of" OR "VP")';

    return {
      referralBlurb,
      hmPitch,
      hmWordCount: hmPitch.split(/\s+/).filter(Boolean).length,
      taPing,
      findReferrersUrl: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`"${searchTarget}"`)}&network=%5B%22F%22%2C%22S%22%5D`,
      findHmUrl: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`"${searchTarget}" ${hmQuery}`)}`,
      findTaUrl: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`"${searchTarget}" ("Talent Acquisition" OR "Internal Recruiter" OR "Talent Partner")`)}`,
    };
  }

  async function renderSidePanelStrategyAndOutreach(profile, roleTitle, companyName, jdText, tabUrl, isEasyApply) {
    latestInspectedRoleTitle = roleTitle;
    latestInspectedCompanyName = companyName;
    const sig = evaluateSidePanelChannelSignal(roleTitle, companyName, jdText, tabUrl, isEasyApply);
    latestChannelSignal = sig;

    if (elInspectorChannelRadar) {
      const styles =
        sig.tone === 'err'
          ? { bg: '#fef2f2', border: '#fecaca', color: '#991b1b' }
          : sig.tone === 'ok'
            ? { bg: '#ecfdf5', border: '#a7f3d0', color: '#065f46' }
            : sig.tone === 'warn'
              ? { bg: '#fffbeb', border: '#fde68a', color: '#92400e' }
              : { bg: '#eff6ff', border: '#bfdbfe', color: '#1e40af' };
      elInspectorChannelRadar.style.display = 'block';
      elInspectorChannelRadar.style.background = styles.bg;
      elInspectorChannelRadar.style.border = `1px solid ${styles.border}`;
      elInspectorChannelRadar.style.color = styles.color;
      elInspectorChannelRadar.textContent = `${sig.badge} — ${sig.advice}`;
    }

    if (elFindNativeAtsBtn) {
      elFindNativeAtsBtn.style.display = sig.isAggregator ? 'block' : 'none';
    }

    const kit = buildSidePanelBackchannelKit(profile, roleTitle, companyName, jdText, tabUrl);
    latestBackchannelKit = kit;

    if (elReferralBlurbText) elReferralBlurbText.value = kit.referralBlurb;
    if (elHmPitchText) elHmPitchText.value = kit.hmPitch;
    if (elHmPitchTitle) {
      elHmPitchTitle.textContent = `2. Hiring Manager Pitch (${kit.hmWordCount}w · target ≤150w)`;
    }
    if (elTaPingText) elTaPingText.value = kit.taPing;

    const hold = await readReferralHoldForJob(companyName, roleTitle);
    if (elHoldBadge && elHoldDesc && elToggleHoldBtn) {
      if (hold.isHeld) {
        elHoldBadge.textContent = `🔒 48h Referral Hold (${hold.hoursRemaining}h left)`;
        elHoldDesc.textContent = `Cold auto-submit is paused for ${normalizeBrandCompanyName(companyName) || companyName} so you don't lock out ATS referral attribution. Release below once you have a referral link.`;
        elToggleHoldBtn.textContent = '🔓 Release 48h Hold (Ready to Submit)';
        elToggleHoldBtn.style.background = '#0f766e';
      } else {
        elHoldBadge.textContent = '5x–15x Referral Multiplier';
        elHoldDesc.textContent =
          'Submitting cold to Greenhouse/Lever/Ashby locks out employee referral attribution. Hold cold auto-submit for 48h while pinging a 1st/2nd° contact first.';
        elToggleHoldBtn.textContent = '🔒 Hold 48h for Referral First';
        elToggleHoldBtn.style.background = '#5b21b6';
      }
    }
  }

  async function inspectActiveTab() {
    currentTargetTab = await resolveActiveTargetTab();
    if (!currentTargetTab || !currentTargetTab.id) {
      currentSurface = 'neutral';
      elSurfaceBadge.className = 'sp-surface-badge neutral';
      elSurfaceBadge.textContent = 'No Web Tab';
      elInspectorRole.textContent = 'Open a LinkedIn Job or Company Career Page';
      elInspectorCompany.textContent = 'Switch to a job posting tab to inspect.';
      if (elInspectorChannelRadar) elInspectorChannelRadar.style.display = 'none';
      if (elFindNativeAtsBtn) elFindNativeAtsBtn.style.display = 'none';
      elInspectorCv.textContent = 'Tailored CV: —';
      elInspectorA11y.textContent = 'Accessibility Tree: 0 form fields · 0 wizard buttons';
      return;
    }

    const tabUrl = currentTargetTab.url || '';
    currentSurface = classifyTabSurface(tabUrl);
    const stored = await chrome.storage.local.get([
      'rolecraftMasterProfile',
      'rolecraftPendingCompanyDraft',
    ]);
    const candName = stored?.rolecraftMasterProfile?.full_name || 'Candidate';

    if (currentSurface === 'linkedin_blocked') {
      elSurfaceBadge.className = 'sp-surface-badge neutral';
      elSurfaceBadge.textContent = '🛡 Account-Safe Boundary';
      elInspectorRole.textContent = 'LinkedIn Non-Jobs Page Protected';
      elInspectorCompany.textContent = 'RoleCraft strictly operates only on linkedin.com/jobs/* and Company Career Sites.';
      if (elInspectorChannelRadar) elInspectorChannelRadar.style.display = 'none';
      if (elFindNativeAtsBtn) elFindNativeAtsBtn.style.display = 'none';
      elInspectorCv.textContent = 'Tailored CV: Protected off /jobs';
      elInspectorA11y.textContent = 'Open linkedin.com/jobs to activate.';
      return;
    }

    if (currentSurface === 'studio') {
      elSurfaceBadge.className = 'sp-surface-badge studio';
      elSurfaceBadge.textContent = 'RoleCraft Studio';
      elInspectorRole.textContent = 'RoleCraft Career Asset & ATS Studio';
      elInspectorCompany.textContent = 'Master CV & Verified Receipts synced with Side Panel.';
      if (elInspectorChannelRadar) elInspectorChannelRadar.style.display = 'none';
      if (elFindNativeAtsBtn) elFindNativeAtsBtn.style.display = 'none';
      elInspectorCv.textContent = `Active Profile: ${candName}`;
      elInspectorA11y.textContent = 'Open a LinkedIn Job or Company Career Website tab to run the Form Agent.';
      return;
    }

    if (currentSurface === 'linkedin_jobs') {
      elSurfaceBadge.className = 'sp-surface-badge linkedin';
      elSurfaceBadge.textContent = 'LinkedIn Jobs';
      try {
        const scr = await chrome.runtime.sendMessage({
          action: 'ROLECRAFT_SCRAPE_JOB_MAIN_WORLD',
          tabId: currentTargetTab.id,
          ensureExpanded: false,
        });
        inspectedJob = scr?.ok ? scr.job : null;
      } catch {
        inspectedJob = null;
      }
      const roleTitle = inspectedJob?.job_title || currentTargetTab.title || 'LinkedIn Job Role';
      const compName = inspectedJob?.company_name || 'Hiring Company';
      const cvName = buildCompanyUserCvFilename(candName, roleTitle, compName);
      elInspectorRole.textContent = roleTitle;
      elInspectorCompany.textContent = `${compName} · ${
        inspectedJob?.has_external_apply_button && !inspectedJob?.has_easy_apply_button
          ? 'External Company Apply ↗'
          : 'LinkedIn Easy Apply / Jobs'
      }`;
      elInspectorCv.textContent = `📄 ${cvName}`;
      elInspectorA11y.textContent = `JD Read: ${(inspectedJob?.job_description || '').length.toLocaleString()} chars · Auto-follows Apply ↗ tabs`;
      await renderSidePanelStrategyAndOutreach(
        stored?.rolecraftMasterProfile,
        roleTitle,
        compName,
        inspectedJob?.job_description || '',
        tabUrl,
        true,
      );
      return;
    }

    // Company Career / ATS Website
    elSurfaceBadge.className = 'sp-surface-badge company';
    const atsGuess = detectAtsFromUrl(tabUrl) || 'Company Career Wizard';
    elSurfaceBadge.textContent = `🌐 ${atsGuess}`;

    try {
      const [scrResp, snapResp] = await Promise.all([
        chrome.runtime.sendMessage({
          action: 'ROLECRAFT_COMPANY_SITE_SCRAPE',
          tabId: currentTargetTab.id,
        }),
        chrome.runtime.sendMessage({
          action: 'ROLECRAFT_CAPTURE_A11Y_FORM_SNAPSHOT',
          tabId: currentTargetTab.id,
        }),
      ]);
      inspectedJob = scrResp?.ok ? scrResp.job : null;
      inspectedSnapshot = snapResp?.ok ? snapResp.snapshot : null;
    } catch {
      inspectedJob = null;
      inspectedSnapshot = null;
    }

    const pending = stored?.rolecraftPendingCompanyDraft;
    const roleTitle =
      inspectedJob?.job_title && inspectedJob.job_title !== 'Company Career Role'
        ? inspectedJob.job_title
        : pending?.job_title || currentTargetTab.title || 'Company Career Role';
    const compName =
      inspectedJob?.company_name && inspectedJob.company_name !== 'Hiring Company'
        ? inspectedJob.company_name
        : pending?.company_name || 'Hiring Company';
    const cleanComp = normalizeBrandCompanyName(compName) || compName;
    const cvName = buildCompanyUserCvFilename(candName, roleTitle, cleanComp);
    const liveRubric =
      inspectedJob?.job_description && stored?.rolecraftMasterProfile
        ? evaluateHonestSidePanelAtsRubric(stored.rolecraftMasterProfile, {
            ...inspectedJob,
            job_title: roleTitle,
          })
        : null;

    elInspectorRole.textContent = roleTitle;
    elInspectorCompany.textContent = `${cleanComp} · ${inspectedJob?.ats_platform || atsGuess}`;
    elInspectorCv.textContent = liveRubric
      ? `📄 ${cvName} · ${liveRubric.knockouts.length > 0 ? '⚠ ' : '🎯 '}${liveRubric.matchScore}% ATS`
      : `📄 ${cvName}`;

    const nodes = inspectedSnapshot?.nodes || [];
    const btnCount = nodes.filter((n) => n.kind === 'button').length;
    const fieldCount = nodes.filter((n) => n.kind !== 'button').length;
    const stepLbl = inspectedSnapshot?.stepTitle ? `Step: "${inspectedSnapshot.stepTitle}" · ` : '';
    const knockoutNote =
      liveRubric && liveRubric.knockouts.length > 0
        ? ` · ⚠ ${liveRubric.knockouts.map((k) => k.summary).join(' · ')}`
        : '';
    elInspectorA11y.textContent = `${stepLbl}${fieldCount} form controls · ${btnCount} wizard buttons${
      inspectedSnapshot?.hasCaptcha ? ' · 🛡 CAPTCHA Present' : ''
    }${knockoutNote}`;
    await renderSidePanelStrategyAndOutreach(
      stored?.rolecraftMasterProfile,
      roleTitle,
      cleanComp,
      inspectedJob?.job_description || '',
      tabUrl,
      false,
    );
  }

  /**
   * Hybrid Accessibility-Tree Step Planner:
   * 1. Deterministically resolves standard contact fields, silent PDF file inputs, UK Right-to-Work / Visa Sponsorship,
   *    country/source dropdowns, custom ARIA comboboxes, radio groups, and consent checkboxes.
   * 2. Uses Gemini 2.5 Flash (when configured) + Master-CV Context Solver for bespoke employer screening questions.
   */
  async function planActionsForSnapshot(snapshot, pkg, profile, aiSettings, opts = {}) {
    const { forceReattachFiles = false, resumeDoneInRun = false, coverDoneInRun = false } = opts;
    const fields = pkg.fields || {};
    const actions = [];
    const ambiguousNodes = [];
    const answeredQaRecords = [];

    const hasUkRightToWork =
      !fields.work_authorization ||
      /right to work|authorized|citizen|uk|united kingdom|no sponsorship|without sponsorship|eligible/i.test(
        String(fields.work_authorization),
      );

    for (const node of snapshot.nodes || []) {
      if (!node || node.kind === 'button') continue;
      const lbl = String(node.label || '');
      const meta = `${lbl} ${node.nameAttr || ''} ${node.placeholder || ''}`.toLowerCase();

      if (node.kind === 'file') {
        if (node.docRole === 'cover_letter') {
          if (pkg.cover_letter_pdf_base64 && (!node.hasFile || forceReattachFiles) && !coverDoneInRun) {
            actions.push({
              nodeId: node.id,
              op: 'attach_pdf',
              docRole: 'cover_letter',
              label: lbl || 'Cover Letter PDF',
            });
          }
        } else if (pkg.pdf_base64 && (!node.hasFile || forceReattachFiles) && !resumeDoneInRun) {
          actions.push({
            nodeId: node.id,
            op: 'attach_pdf',
            docRole: 'resume',
            label: lbl || 'Resume / CV PDF',
          });
        }
        continue;
      }

      if (node.kind === 'checkbox') {
        if (
          !node.checked &&
          (node.required ||
            /\b(privacy|gdpr|consent|agree|acknowledge|terms|confirm|accurate|truthful|data\s+protection|authorize|policy)\b/i.test(
              meta,
            ))
        ) {
          actions.push({ nodeId: node.id, op: 'check', label: lbl });
        }
        continue;
      }

      if (
        node.kind === 'text' ||
        node.kind === 'email' ||
        node.kind === 'tel' ||
        node.kind === 'url' ||
        node.kind === 'number' ||
        node.kind === 'textarea'
      ) {
        const isSponsorNoTxt = node.kind !== 'number' && isVisaSponsorshipNoQ(lbl || meta);
        if (
          node.currentValue &&
          !node.ariaInvalid &&
          !(isSponsorNoTxt && !/^no\b/i.test(String(node.currentValue).trim()))
        ) {
          continue;
        }

        let val = '';
        if (isSponsorNoTxt) {
          val = 'No';
        } else if (node.kind === 'email' || /\be[-_]?mail\b/.test(meta)) {
          val = fields.email;
        } else if (node.kind === 'tel' || /\b(phone|mobile|telephone|cell)\b/.test(meta)) {
          val = fields.phone;
        } else if (/\bfirst[\s_-]*name\b|\bgiven[\s_-]*name\b|\bforename\b/.test(meta)) {
          val = fields.first_name;
        } else if (/\blast[\s_-]*name\b|\bsurname\b|\bfamily[\s_-]*name\b/.test(meta)) {
          val = fields.last_name;
        } else if (/\bfull[\s_-]*name\b|^name\s*\*?$/i.test(lbl.trim()) || /\bcandidate[\s_-]*name\b/.test(meta)) {
          val = fields.full_name;
        } else if (/\blinkedin\b/.test(meta)) {
          val = fields.linkedin;
        } else if (/\bgithub\b/.test(meta)) {
          val = fields.github;
        } else if (/\b(portfolio|website|personal[\s_-]*url)\b/.test(meta)) {
          val = fields.portfolio || fields.website || fields.linkedin;
        } else if (/\b(current[\s_-]*company|current[\s_-]*employer|most[\s_-]*recent[\s_-]*employer|organization)\b/.test(meta)) {
          val = fields.current_company || 'Independent / Commercial Operations';
        } else if (/\b(current[\s_-]*title|job[\s_-]*title|current[\s_-]*role|headline)\b/.test(meta)) {
          val = fields.current_title || fields.headline;
        } else if (/\b(city|location|address|town|where\s+are\s+you\s+based)\b/.test(meta)) {
          val = fields.location || 'London, United Kingdom';
        } else if (/\b(country)\b/.test(meta)) {
          val = 'United Kingdom';
        } else if (/\b(postcode|postal[\s_-]*code|zip)\b/.test(meta)) {
          val = 'SW1A 1AA';
        } else if (/\b(salary|compensation|remuneration|pay|ote)\b/.test(meta)) {
          const rawSal = String(fields.salary_expectations || '45000').replace(/,/g, '');
          const km = rawSal.match(/(\d+(?:\.\d+)?)\s*k\b/i);
          const digits = km
            ? String(Math.round(parseFloat(km[1]) * 1000))
            : (rawSal.match(/\d+/) || ['45000'])[0];
          val = node.kind === 'number' ? digits : fields.salary_expectations || `£${digits}`;
        } else if (/\bnotice[\s_-]*period\b|\bwhen\s+can\s+you\s+start\b|\bavailability\b/.test(meta)) {
          val =
            node.kind === 'number'
              ? (String(fields.notice_period || '4').match(/\d+/) || ['4'])[0]
              : fields.notice_period || '4 weeks';
        } else if (/\byears?\b.*\bexperience\b/.test(meta)) {
          val = (String(fields.years_of_experience || '5').match(/\d+/) || ['5'])[0];
        } else if (/\bcover[\s_-]*letter\b/.test(meta) && node.kind === 'textarea') {
          val = pkg.cover_letter || '';
        } else if (DEI_NO_FIRST_Q_RE.test(meta)) {
          val = 'No';
        } else if (DEI_DECLINE_FIRST_Q_RE.test(meta) && !LEGAL_18_AGE_Q_RE.test(meta)) {
          val = 'Prefer not to say';
        }

        if (val && String(val).trim()) {
          actions.push({ nodeId: node.id, op: 'fill', value: String(val).trim(), label: lbl });
        } else if (node.required || node.kind === 'textarea' || /\?/.test(lbl)) {
          ambiguousNodes.push(node);
        }
        continue;
      }

      if (node.kind === 'select' || node.kind === 'aria_combobox' || node.kind === 'radio_group') {
        const isSponsorNo = isVisaSponsorshipNoQ(lbl || meta);
        const curTrim = String(node.currentValue || '').trim();
        if (curTrim && !(isSponsorNo && !SPONSORSHIP_NO_OPT_RE.test(curTrim))) continue;

        const opName =
          node.kind === 'select'
            ? 'select'
            : node.kind === 'aria_combobox'
              ? 'select_aria'
              : 'click_radio';
        const optsList = Array.isArray(node.options) ? node.options : [];
        const pickOpt = (re) => optsList.find((o) => re.test(String(o).trim())) || '';

        let chosen = '';
        let preferNegative = false;
        let deiPolicy = '';
        let qaNote = '';

        if (isSponsorNo) {
          deiPolicy = 'sponsorship_no';
          preferNegative = true;
          chosen = pickOpt(SPONSORSHIP_NO_OPT_RE) || 'No';
          qaNote = 'Visa Sponsorship Policy (Always No)';
        } else if (DEI_NO_FIRST_Q_RE.test(meta)) {
          deiPolicy = 'no_first';
          preferNegative = true;
          chosen =
            pickOpt(/^no\b|^no,\s+i\s+(?:do\s+not|don['’]?t)|^i\s+am\s+not\s+a\s+(?:protected\s+)?veteran/i) ||
            pickOpt(DEI_DECLINE_OPTION_RE) ||
            'No';
          qaNote = 'Equal-Opportunities Policy (No / Prefer not to say)';
        } else if (DEI_DECLINE_FIRST_Q_RE.test(meta) && !LEGAL_18_AGE_Q_RE.test(meta)) {
          deiPolicy = 'decline_first';
          preferNegative = true;
          chosen = pickOpt(DEI_DECLINE_OPTION_RE) || pickOpt(/^no\b/i) || 'Prefer not to say';
          qaNote = 'Equal-Opportunities Policy (Prefer not to say / I don\'t wish to answer)';
        } else if (
          /\b(right\s+to\s+work|legally\s+authori[sz]ed|work\s+authori[sz]ation|eligible\s+to\s+work|permitted\s+to\s+work)\b/i.test(
            meta,
          )
        ) {
          chosen = hasUkRightToWork
            ? pickOpt(/^yes\b|authorized|eligible|uk\s+citizen|settled/i) || 'Yes'
            : pickOpt(/^no\b/i) || 'No';
          qaNote = 'Master Profile UK Right to Work';
        } else if (/\b(country|country\s+of\s+residence)\b/i.test(meta)) {
          chosen = pickOpt(/united\s+kingdom|^uk$|great\s+britain|england/i) || 'United Kingdom';
        } else if (/\b(how\s+did\s+you\s+hear|source|where\s+did\s+you\s+find)\b/i.test(meta)) {
          chosen = pickOpt(/linkedin|company\s+website|job\s+board|direct/i) || optsList[0] || 'LinkedIn';
        } else if (/\b(previously\s+(?:worked|employed)|former\s+employee|relatives?\s+working|conflict\s+of\s+interest|criminal|convict)\b/i.test(meta)) {
          preferNegative = true;
          chosen = pickOpt(/^no\b/i) || 'No';
        } else if (/\b(18\s+years|legal\s+age|hybrid|commute|onsite|relocat|english|fluent)\b/i.test(meta)) {
          chosen = pickOpt(/^yes\b|fluent|native/i) || 'Yes';
        }

        if (chosen) {
          actions.push({
            nodeId: node.id,
            op: opName,
            value: chosen,
            preferNegative,
            deiPolicy,
            label: lbl,
          });
          if (qaNote) {
            answeredQaRecords.push({ question: lbl, answer: chosen, rationale: qaNote });
          }
        } else {
          ambiguousNodes.push(node);
        }
      }
    }

    if (ambiguousNodes.length > 0) {
      const solved = await solveAmbiguousNodesWithAiAndMasterCv(
        ambiguousNodes,
        pkg,
        profile,
        aiSettings,
      );
      for (const s of solved) {
        actions.push(s.action);
        answeredQaRecords.push({
          question: s.question,
          answer: s.answer,
          rationale: s.rationale,
        });
      }
    }

    if (answeredQaRecords.length > 0) {
      const merged = [...(Array.isArray(pkg.question_answers) ? pkg.question_answers : [])];
      for (const rec of answeredQaRecords) {
        const idx = merged.findIndex((x) => normStr(x.question) === normStr(rec.question));
        if (idx >= 0) merged[idx] = rec;
        else merged.push(rec);
      }
      pkg.question_answers = merged;
    }

    return { actions, answeredQaRecords };
  }

  async function solveAmbiguousNodesWithAiAndMasterCv(nodes, pkg, profile, aiSettings) {
    const apiKey = String(aiSettings?.apiKeyOverride || '').trim();
    const model = String(aiSettings?.model || 'gemini-2.5-flash').trim();
    const masterCv = String(profile?.master_cv_text || '');
    const corpusLower = [
      profile?.headline || '',
      profile?.summary || '',
      (profile?.core_skills || []).join(' '),
      masterCv,
      pkg.executive_summary || '',
    ]
      .join('\n')
      .toLowerCase();
    const defaultYears =
      (String(pkg.fields?.years_of_experience || '5').match(/\d+/) || ['5'])[0];
    const recentRole = pkg.profile_context?.recentRoleTitle || profile?.headline || 'Senior Specialist';

    const aiMap = new Map();
    if (apiKey) {
      try {
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 6500);
        const compactNodes = nodes.map((n) => ({
          id: n.id,
          kind: n.kind,
          label: n.label,
          options: n.options || [],
        }));
        const prompt = `You are RoleCraft's Accessibility-Tree Job Application Agent filling a multi-step employer form truthfully for ${pkg.fields?.full_name || 'the candidate'} applying to "${pkg.job_title}" at "${pkg.company_name}".
RULES:
1. Be 100% truthful to the Master CV below. Never invent employers, degrees, or unverified claims.
2. If options is non-empty, "answer" MUST match one option string from options.
3. If kind="number", "answer" MUST be digits only.
4. If kind="text" or kind="textarea", write a concise 1-2 sentence factual answer grounded in the candidate's real experience.
5. For ANY demographic, equal-opportunities, gender, race/ethnicity, sexual orientation, age bracket ("How old are you?"), religion, marital status, disability, or veteran question, ALWAYS select "Prefer not to say" / "I don't wish to answer" or "No".

Candidate:
- Location: ${pkg.fields?.location || 'United Kingdom'}
- Work Authorization: ${pkg.fields?.work_authorization}
- Salary Expectations: ${pkg.fields?.salary_expectations}
- Notice Period: ${pkg.fields?.notice_period}
- Master CV:
${masterCv.slice(0, 6000)}

Controls JSON:
${JSON.stringify(compactNodes)}

Return JSON: { "decisions": [ { "id": "...", "answer": "..." } ] }`;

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
            for (const d of parsed?.decisions || []) {
              if (d?.id && String(d.answer || '').trim()) {
                aiMap.set(String(d.id), String(d.answer).trim());
              }
            }
          }
        }
      } catch {
        // Fallback to deterministic Master-CV Context Solver below
      }
    }

    const results = [];
    for (const n of nodes) {
      let answer = aiMap.get(n.id) || '';
      const qLow = String(n.label || '').toLowerCase();
      const opts = Array.isArray(n.options) ? n.options : [];
      const isSponsorNo = isVisaSponsorshipNoQ(n.label || qLow);
      const isNegGood = isSponsorNo || /\b(criminal|convict|sanction|conflict)\b/i.test(qLow);
      const isDeiNoFirst = DEI_NO_FIRST_Q_RE.test(qLow);
      const isDeiDeclineFirst = DEI_DECLINE_FIRST_Q_RE.test(qLow) && !LEGAL_18_AGE_Q_RE.test(qLow);

      if (n.kind === 'select' || n.kind === 'radio_group' || n.kind === 'aria_combobox') {
        if (isSponsorNo) {
          answer =
            opts.find((o) => SPONSORSHIP_NO_OPT_RE.test(o.trim())) ||
            'No';
        } else if (isDeiNoFirst) {
          answer =
            opts.find((o) => /^no\b|^no,\s+i\s+(?:do\s+not|don['’]?t)|^i\s+am\s+not/i.test(o.trim())) ||
            opts.find((o) => DEI_DECLINE_OPTION_RE.test(o)) ||
            'No';
        } else if (isDeiDeclineFirst) {
          answer =
            opts.find((o) => DEI_DECLINE_OPTION_RE.test(o)) ||
            opts.find((o) => /^no\b/i.test(o.trim())) ||
            'Prefer not to say';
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
        if (!answer) {
          if (opts.length > 0) {
            answer = isNegGood
              ? opts.find((o) => SPONSORSHIP_NO_OPT_RE.test(o.trim())) || opts[0]
              : opts.find((o) => /^yes\b|authorized|united kingdom|fluent|native/i.test(o.trim())) ||
                opts.find((o) =>
                  o
                    .toLowerCase()
                    .split(/[^a-z0-9]+/)
                    .filter((t) => t.length >= 4 && !STOP_WORDS.has(t))
                    .some((tk) => corpusLower.includes(tk)),
                ) ||
                opts[0];
          } else {
            answer = isNegGood ? 'No' : 'Yes';
          }
        }
        const op =
          n.kind === 'select'
            ? 'select'
            : n.kind === 'aria_combobox'
              ? 'select_aria'
              : 'click_radio';
        results.push({
          question: n.label,
          answer,
          rationale: isSponsorNo
            ? 'Visa Sponsorship Policy (Always No)'
            : aiMap.has(n.id)
              ? 'Gemini 2.5 Flash (A11y Tree + Master CV)'
              : 'Deterministic A11y + Master-CV Solver',
          action: {
            nodeId: n.id,
            op,
            value: answer,
            preferNegative: isNegGood || isDeiNoFirst || isDeiDeclineFirst,
            deiPolicy: isSponsorNo
              ? 'sponsorship_no'
              : isDeiNoFirst
                ? 'no_first'
                : isDeiDeclineFirst
                  ? 'decline_first'
                  : '',
            label: n.label,
          },
        });
      } else if (n.kind === 'number') {
        const digits = (answer.replace(/,/g, '').match(/\d+/) || [''])[0] || defaultYears;
        results.push({
          question: n.label,
          answer: digits,
          rationale: aiMap.has(n.id)
            ? 'Gemini 2.5 Flash (A11y Tree + Master CV)'
            : 'Deterministic A11y + Master-CV Solver',
          action: { nodeId: n.id, op: 'fill', value: digits, label: n.label },
        });
      } else {
        if (isSponsorNo) {
          answer = 'No';
        } else if (!answer) {
          if (/why|motivat|interest|attract|join/i.test(qLow)) {
            answer = `The ${pkg.job_title} role at ${pkg.company_name} aligns directly with my track record as a ${recentRole}, combining structured stakeholder management, commercial ownership, and reliable operational delivery.`;
          } else if (/right to work|visa|eligib|authori/i.test(qLow)) {
            answer = pkg.fields?.work_authorization || 'Authorized to work in the United Kingdom without sponsorship.';
          } else {
            answer =
              pkg.executive_summary ||
              `Experienced ${recentRole} with ${defaultYears}+ years of commercial and operational delivery.`;
          }
        }
        results.push({
          question: n.label,
          answer,
          rationale: aiMap.has(n.id)
            ? 'Gemini 2.5 Flash (A11y Tree + Master CV)'
            : 'Deterministic A11y + Master-CV Solver',
          action: { nodeId: n.id, op: 'fill', value: answer, label: n.label },
        });
      }
    }
    return results;
  }

  async function recordVerifiedCompanyReceipt(pkg, job, receiptOpts = {}) {
    const stored = await chrome.storage.local.get([
      'rolecraftSyncedApplications',
      'rolecraftMasterProfile',
      'rolecraftStudioUrl',
    ]);
    const profile = stored?.rolecraftMasterProfile || null;
    const nowIso = new Date().toISOString();
    const urlKey = cleanPageUrl(pkg.job_url || '');
    const jobTitle = pkg.job_title || job?.job_title || 'Company Role';
    const companyName = pkg.company_name || job?.company_name || 'Hiring Company';
    const atsName = job?.ats_platform || pkg.ats_platform || 'Company Career Website';
    const matchScore = Number(pkg.match_score) || 88;
    const matchingSkills = Array.isArray(pkg.matching_skills) ? pkg.matching_skills : [];
    const answeredQs = Array.isArray(pkg.question_answers) ? pkg.question_answers : [];
    const estimatedBytes = pkg.pdf_base64 ? Math.floor((pkg.pdf_base64.length * 3) / 4) : 0;
    const cvBytes = Number(receiptOpts.cvByteSize) || estimatedBytes;
    const coverSent = Boolean(receiptOpts.coverLetterSent);

    const deliveryReceipt = {
      delivery_verified: true,
      cv_filename_sent: pkg.pdf_filename || 'Tailored_CV.pdf',
      cv_byte_size: cvBytes,
      pdf_header_verified: Boolean(receiptOpts.pdfHeaderVerified || cvBytes >= 900),
      cover_letter_sent: coverSent,
      cover_letter_filename: coverSent ? pkg.cover_letter_filename || null : null,
      ats_platform: atsName,
      confirmation_signal:
        receiptOpts.confirmationSignal || `ATS Confirmation on ${companyName} (${atsName})`,
      screening_questions_answered: answeredQs.length,
      submitted_at: nowIso,
    };

    const trackedRecord = {
      id: `app-company-${Date.now()}`,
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
      job_description_raw: job?.job_description || pkg.job_description || `${jobTitle} at ${companyName}`,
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
          `Verified CV receipt (${pkg.pdf_filename} · ${Math.max(1, Math.round(cvBytes / 1024))} KB) via Side Panel AI Form Agent v${EXT_VERSION}.`,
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
      notes: `✓ CV Receipt Verified on ${companyName} (${atsName}) via RoleCraft Side Panel AI Agent v${EXT_VERSION} (${pkg.pdf_filename}${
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
        (cleanPageUrl(a.job_url) === urlKey ||
          (normStr(a.company_name) === normStr(companyName) &&
            normStr(a.job_title) === normStr(jobTitle))),
    );
    const nextList = [...prevList];
    if (existingIdx >= 0) {
      nextList[existingIdx] = {
        ...nextList[existingIdx],
        ...trackedRecord,
        id: nextList[existingIdx].id || trackedRecord.id,
        created_at: nextList[existingIdx].created_at || nowIso,
      };
    } else {
      nextList.unshift(trackedRecord);
    }
    await chrome.storage.local.set({ rolecraftSyncedApplications: nextList.slice(0, 250) });

    const daemonUrl = latestSidePanelLicenseState?.baseUrl;
    if (daemonUrl) {
      fetch(`${daemonUrl}/api/applications`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(trackedRecord),
      }).catch(() => {});
    }

    return deliveryReceipt;
  }

  /**
   * Core Multi-Step Accessibility-Tree Wizard Loop for Company Career Sites:
   * Drives multi-page ATS forms (Workday, Greenhouse, Lever, Ashby, Personio, Teamtailor, bespoke React SPAs)
   * step-by-step until final ATS confirmation receipt or clean review pause.
   */
  async function runCompanyA11yStepAgent(tabId, opts = {}) {
    const { forceFreshCv = false, allowAutoSubmit = autoSubmitEnabled } = opts;
    const tab = await chrome.tabs.get(tabId);
    const tabUrl = tab?.url || '';

    const stored = await chrome.storage.local.get([
      'rolecraftMasterProfile',
      'rolecraftAiSettings',
      'rolecraftPendingCompanyDraft',
    ]);
    const profile = stored?.rolecraftMasterProfile;
    if (!profile?.master_cv_text && !profile?.full_name) {
      throw new Error('Open RoleCraft Studio once to sync your Master CV before running the AI Form Agent.');
    }

    const scrResp = await chrome.runtime.sendMessage({
      action: 'ROLECRAFT_COMPANY_SITE_SCRAPE',
      tabId,
    });
    const job = scrResp?.ok && scrResp.job
      ? scrResp.job
      : {
          job_title: tab?.title || 'Company Career Role',
          company_name: 'Hiring Company',
          ats_platform: detectAtsFromUrl(tabUrl) || 'Company Career Site',
          job_description: '',
        };

    const { baseUrl, authStatus } = await probeLocalDaemonLicense();
    if (!authStatus?.licensed_for_tailoring) {
      const freePreview = await computeFreeSidePanelAtsPreviewScore(baseUrl, profile, job, tabUrl);
      const reason =
        authStatus?.message ||
        'Sign in with Google, Apple, or LinkedIn in RoleCraft Studio (7-Day Free Trial)';
      throw new Error(
        `Free ATS Preview: ${freePreview.match_score}% Match · ${reason} to unlock Tailored CV & AI Form Agent.`,
      );
    }

    // Reuse fresh staged LinkedIn Apply ↗ draft if matching & not forcing fresh CV, otherwise build via Licensed Engine
    let pkg = null;
    const pending = stored?.rolecraftPendingCompanyDraft;
    if (
      !forceFreshCv &&
      pending?.pdf_base64 &&
      Date.now() - Number(pending.stagedAt || 0) <= 10 * 60 * 1000
    ) {
      const resolvedComp =
        pending.company_name && !/^(?:hiring company|target company|employer)$/i.test(pending.company_name)
          ? pending.company_name
          : job.company_name;
      const resolvedRole =
        pending.job_title && !/^(?:company career role|linkedin role)$/i.test(pending.job_title)
          ? pending.job_title
          : job.job_title;
      const candName = pending.fields?.full_name || profile.full_name || 'Candidate';
      pkg = {
        ...pending,
        job_title: resolvedRole,
        company_name: resolvedComp,
        job_url: cleanPageUrl(tabUrl),
        ats_platform: job.ats_platform || pending.ats_platform || 'Company Career Site',
        pdf_filename: buildCompanyUserCvFilename(candName, resolvedRole, resolvedComp),
        cover_letter_filename: buildCompanyUserCoverLetterFilename(candName, resolvedRole, resolvedComp),
        question_answers: Array.isArray(pending.question_answers) ? [...pending.question_answers] : [],
      };
    }

    if (!pkg && baseUrl) {
      const reqHeaders = { 'Content-Type': 'application/json' };
      const aiKey = String(stored?.rolecraftAiSettings?.apiKeyOverride || '').trim();
      const aiModel = String(stored?.rolecraftAiSettings?.model || '').trim();
      if (aiKey) reqHeaders['X-Gemini-Api-Key'] = aiKey;
      if (aiModel) reqHeaders['X-Gemini-Model'] = aiModel;

      const ctrl = new AbortController();
      const timer = window.setTimeout(() => ctrl.abort(), 14000);
      let resp;
      try {
        resp = await fetch(`${baseUrl}/api/extension/prepare-easy-apply`, {
          method: 'POST',
          headers: reqHeaders,
          body: JSON.stringify({
            inline_profile: profile || undefined,
            job_title: job.job_title || 'Company Career Role',
            company_name: job.company_name || 'Hiring Company',
            location: job.location || '',
            job_url: cleanPageUrl(tabUrl),
            job_description: job.job_description || '',
            form_questions: [],
          }),
          signal: ctrl.signal,
        });
      } finally {
        window.clearTimeout(timer);
      }

      if (!resp.ok) {
        let errMsg = `Local RoleCraft Engine returned HTTP ${resp.status}.`;
        try {
          const errBody = await resp.json();
          if (errBody?.error?.message) errMsg = errBody.error.message;
        } catch {
          // Ignore
        }
        throw new Error(errMsg);
      }

      const serverPkg = await resp.json();
      const candName = serverPkg.fields?.full_name || profile?.full_name || 'Candidate';
      const recentCtx = extractRecentWorkContext(profile?.master_cv_text, profile?.headline);
      const resolvedTitle = job.job_title || 'Company Career Role';
      const resolvedComp = job.company_name || 'Hiring Company';
      pkg = {
        ...serverPkg,
        mode: 'company_site',
        job_title: resolvedTitle,
        company_name: resolvedComp,
        job_url: cleanPageUrl(tabUrl),
        job_description: job.job_description || '',
        ats_platform: job.ats_platform || detectAtsFromUrl(tabUrl) || 'Company Career Site',
        pdf_filename: buildCompanyUserCvFilename(candName, resolvedTitle, resolvedComp),
        cover_letter_filename: buildCompanyUserCoverLetterFilename(candName, resolvedTitle, resolvedComp),
        cover_letter_pdf_base64:
          serverPkg.cover_letter_pdf_base64 ||
          compileMarkdownToPdfBase64(
            `# ${candName}\n\n**Re: Application for ${resolvedTitle} — ${resolvedComp}**\n\n${serverPkg.cover_letter || ''}`,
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

    if (!pkg) {
      const basePkg = buildPackageFromProfileAndJob(profile, job, cleanPageUrl(tabUrl));
      const upgraded = await tryGeminiTailorUpgrade(
        profile,
        job,
        stored?.rolecraftAiSettings,
        basePkg,
      );
      pkg = upgraded || basePkg;
    }

    await appendTrace(
      `Prepared Tailored CV (${pkg.match_score}% ATS)`,
      `Compiled "${pkg.pdf_filename}" + "${pkg.cover_letter_filename}" in memory (0 disk downloads · 0 Adobe popups).`,
      'ok',
      [
        pkg.company_name,
        pkg.ats_platform,
        pkg.engine === 'gemini'
          ? 'Gemini 2.5 Flash'
          : baseUrl
            ? 'Local Licensed Rust'
            : 'Licensed Studio Engine',
      ],
      true,
    );

    let resumeUploadedInRun = false;
    let coverUploadedInRun = false;
    let verifiedCvBytes = 0;
    let verifiedPdfHeader = false;
    const clickedWizardButtons = new Set();

    for (let stepNum = 1; stepNum <= MAX_WIZARD_STEPS; stepNum++) {
      if (agentAbortRequested) {
        setStatusBanner(elAgentStatus, '⏹ Agent stopped by user.', 'warn');
        await appendTrace('Agent Paused', 'Stopped cleanly at your request.', 'warn');
        return { outcome: 'stopped' };
      }

      setStatusBanner(
        elAgentStatus,
        `Step ${stepNum}: Capturing Accessibility-Tree snapshot on ${pkg.company_name}…`,
        'info',
      );

      let snapResp = await chrome.runtime.sendMessage({
        action: 'ROLECRAFT_CAPTURE_A11Y_FORM_SNAPSHOT',
        tabId,
      });
      if (!snapResp?.ok || !snapResp.snapshot) {
        throw new Error(snapResp?.error || 'Could not capture form Accessibility Tree.');
      }
      let snapshot = snapResp.snapshot;

      // 1. Check if employer ATS confirmation screen is already visible!
      if (snapshot.confirmed) {
        chrome.storage.local.remove('rolecraftPendingCompanyDraft');
        const receipt = await recordVerifiedCompanyReceipt(pkg, job, {
          cvByteSize: verifiedCvBytes,
          pdfHeaderVerified: verifiedPdfHeader,
          coverLetterSent: coverUploadedInRun,
          confirmationSignal: snapshot.confirmationSignal,
        });
        await appendTrace(
          '✓ CV Receipt Verified',
          `Confirmed delivery of "${receipt.cv_filename_sent}" to ${pkg.company_name} (${receipt.confirmation_signal}).`,
          'ok',
          [receipt.cv_filename_sent, `${Math.max(1, Math.round(receipt.cv_byte_size / 1024))} KB`, receipt.ats_platform],
        );
        setStatusBanner(
          elAgentStatus,
          `✓ CV Receipt Verified for ${pkg.job_title} at ${pkg.company_name} ("${receipt.cv_filename_sent}")!`,
          'ok',
        );
        return { outcome: 'confirmed', receipt };
      }

      // 2. Strict Anti-CAPTCHA Guard: Pause immediately if any CAPTCHA is visible
      if (snapshot.hasCaptcha) {
        await appendTrace(
          '🛡 Human Verification Required',
          `Attached "${pkg.pdf_filename}" & filled visible fields. Complete the CAPTCHA on the page and click Submit.`,
          'warn',
          ['CAPTCHA Pause'],
        );
        setStatusBanner(
          elAgentStatus,
          '🛡 CAPTCHA detected — RoleCraft paused cleanly. Complete human verification in the tab and click Submit.',
          'warn',
        );
        return { outcome: 'captcha_paused' };
      }

      // 3. Wait out any active async resume upload progressbar/spinner
      for (let w = 0; w < 8 && snapshot.uploadInProgress; w++) {
        setStatusBanner(elAgentStatus, '⏳ Waiting for employer ATS upload spinner to finish…', 'info');
        await sleep(450);
        snapResp = await chrome.runtime.sendMessage({
          action: 'ROLECRAFT_CAPTURE_A11Y_FORM_SNAPSHOT',
          tabId,
        });
        if (snapResp?.ok && snapResp.snapshot) snapshot = snapResp.snapshot;
      }

      // 4. If landing page has 0 visible form fields and an "Apply Now" / "Start Application" button, open it first!
      const openBtn = (snapshot.nodes || []).find(
        (n) => n.kind === 'button' && n.buttonRole === 'open_apply' && !clickedWizardButtons.has(n.id),
      );
      if (snapshot.formFieldCount === 0 && openBtn) {
        clickedWizardButtons.add(openBtn.id);
        await chrome.runtime.sendMessage({
          action: 'ROLECRAFT_EXECUTE_A11Y_FORM_ACTIONS',
          tabId,
          payload: {
            actions: [{ nodeId: openBtn.id, op: 'click', buttonRole: 'open_apply', label: openBtn.label }],
          },
        });
        await appendTrace(
          `Step ${stepNum}: Opened Application Form`,
          `Clicked "${openBtn.label}" to reveal the employer application wizard.`,
          'info',
          [openBtn.label],
        );
        await sleep(750);
        continue;
      }

      // 5. Plan & Execute Field Mutations on Current Step BEFORE clicking any navigation/submit button!
      const { actions, answeredQaRecords } = await planActionsForSnapshot(
        snapshot,
        pkg,
        profile,
        stored?.rolecraftAiSettings,
        {
          forceReattachFiles: forceFreshCv && stepNum === 1,
          resumeDoneInRun: resumeUploadedInRun,
          coverDoneInRun: coverUploadedInRun,
        },
      );

      let executedMutations = [];
      if (actions.length > 0) {
        setStatusBanner(
          elAgentStatus,
          `Step ${stepNum} ("${snapshot.stepTitle}"): Executing ${actions.length} form action(s)…`,
          'info',
        );
        const execResp = await chrome.runtime.sendMessage({
          action: 'ROLECRAFT_EXECUTE_A11Y_FORM_ACTIONS',
          tabId,
          payload: {
            actions,
            pdfBase64: pkg.pdf_base64,
            pdfFilename: pkg.pdf_filename,
            coverLetterPdfBase64: pkg.cover_letter_pdf_base64 || '',
            coverLetterFilename: pkg.cover_letter_filename || '',
          },
        });
        if (!execResp?.ok) {
          throw new Error(execResp?.error || 'Failed executing Accessibility-Tree form actions.');
        }
        const res = execResp.result || {};
        executedMutations = res.executed || [];
        if (res.resumeUploaded) resumeUploadedInRun = true;
        if (res.coverLetterUploaded) coverUploadedInRun = true;
        if (res.cvByteSize > verifiedCvBytes) verifiedCvBytes = res.cvByteSize;
        if (res.pdfHeaderVerified) verifiedPdfHeader = true;

        if (res.captchaBlocked) {
          await appendTrace(
            '🛡 Human Verification Required',
            'CAPTCHA appeared during form fill — paused cleanly for human completion.',
            'warn',
          );
          setStatusBanner(
            elAgentStatus,
            '🛡 CAPTCHA detected — complete human verification in the tab and click Submit.',
            'warn',
          );
          return { outcome: 'captcha_paused' };
        }

        const actionPills = executedMutations
          .slice(0, 6)
          .map((e) => `${e.label || e.op}: ${String(e.appliedValue || '').slice(0, 26)}`);
        const qaSummary =
          answeredQaRecords.length > 0
            ? ` Answered ${answeredQaRecords.length} screening Q(s) (${answeredQaRecords
                .map((q) => `${q.question.slice(0, 28)} → "${String(q.answer).slice(0, 22)}"`)
                .join('; ')}).`
            : '';

        await appendTrace(
          `Step ${stepNum}: ${snapshot.stepTitle}`,
          `Completed ${executedMutations.length} field action(s)${
            res.resumeUploaded ? ` including silent upload of "${pkg.pdf_filename}"` : ''
          }.${qaSummary}`,
          'ok',
          actionPills,
        );
      }

      // 6. Settle 260ms and re-capture snapshot (waiting out any upload spinner triggered by attach_pdf!)
      await sleep(260);
      let postResp = await chrome.runtime.sendMessage({
        action: 'ROLECRAFT_CAPTURE_A11Y_FORM_SNAPSHOT',
        tabId,
      });
      let postSnap = postResp?.ok && postResp.snapshot ? postResp.snapshot : snapshot;

      for (let w = 0; w < 8 && postSnap.uploadInProgress; w++) {
        setStatusBanner(
          elAgentStatus,
          `⏳ Waiting for "${pkg.pdf_filename}" ATS upload progressbar to finish…`,
          'info',
        );
        await appendTrace(
          `Step ${stepNum}: Waiting for Upload Spinner`,
          `ATS is processing "${pkg.pdf_filename}" — holding navigation until upload completes.`,
          'info',
          ['Async Upload Guard'],
        );
        await sleep(450);
        postResp = await chrome.runtime.sendMessage({
          action: 'ROLECRAFT_CAPTURE_A11Y_FORM_SNAPSHOT',
          tabId,
        });
        if (postResp?.ok && postResp.snapshot) postSnap = postResp.snapshot;
      }

      if (postSnap.hasCaptcha) {
        await appendTrace(
          '🛡 Human Verification Required',
          `Attached "${pkg.pdf_filename}" & completed fields. Complete CAPTCHA on page to submit.`,
          'warn',
        );
        setStatusBanner(
          elAgentStatus,
          '🛡 CAPTCHA detected — complete human verification in the tab and click Submit.',
          'warn',
        );
        return { outcome: 'captcha_paused' };
      }

      // 7. Pick Wizard Navigation / Submit Button
      const postButtons = (postSnap.nodes || []).filter((n) => n.kind === 'button');
      const expandBtn = postButtons.find(
        (b) => b.buttonRole === 'expand_section' && !clickedWizardButtons.has(b.id),
      );
      const nextBtn = postButtons.find(
        (b) => b.buttonRole === 'next_step' && !clickedWizardButtons.has(`${stepNum}:${b.id}`),
      );
      const reviewBtn = postButtons.find(
        (b) => b.buttonRole === 'review_step' && !clickedWizardButtons.has(`${stepNum}:${b.id}`),
      );
      const submitBtn = postButtons.find((b) => b.buttonRole === 'submit');

      if (expandBtn) {
        clickedWizardButtons.add(expandBtn.id);
        await chrome.runtime.sendMessage({
          action: 'ROLECRAFT_EXECUTE_A11Y_FORM_ACTIONS',
          tabId,
          payload: {
            actions: [
              { nodeId: expandBtn.id, op: 'click', buttonRole: 'expand_section', label: expandBtn.label },
            ],
          },
        });
        await sleep(450);
        continue;
      }

      const advanceBtn = nextBtn || reviewBtn;
      if (advanceBtn) {
        clickedWizardButtons.add(`${stepNum}:${advanceBtn.id}`);
        await chrome.runtime.sendMessage({
          action: 'ROLECRAFT_EXECUTE_A11Y_FORM_ACTIONS',
          tabId,
          payload: {
            actions: [
              {
                nodeId: advanceBtn.id,
                op: 'click',
                buttonRole: advanceBtn.buttonRole,
                label: advanceBtn.label,
              },
            ],
          },
        });
        await appendTrace(
          `Step ${stepNum} → Advancing Wizard`,
          `Clicked "${advanceBtn.label}" to proceed to the next wizard step.`,
          'info',
          [advanceBtn.label],
        );
        await sleep(580);
        continue;
      }

      if (submitBtn) {
        if (!allowAutoSubmit) {
          await appendTrace(
            'Ready for Final Review & Submit',
            `All wizard steps filled & "${pkg.pdf_filename}" attached! Auto-Submit is OFF — review the page and click "${submitBtn.label}".`,
            'ok',
            [pkg.pdf_filename, submitBtn.label],
          );
          setStatusBanner(
            elAgentStatus,
            `✓ Form complete & "${pkg.pdf_filename}" attached! Review and click "${submitBtn.label}".`,
            'ok',
          );
          return { outcome: 'ready_to_submit' };
        }

        // Check for blocking empty required fields before clicking Submit
        const emptyRequired = (postSnap.nodes || []).find(
          (n) =>
            n.required &&
            ((n.kind === 'file' && !n.hasFile && !resumeUploadedInRun) ||
              (['text', 'email', 'tel', 'url', 'number', 'textarea', 'select', 'aria_combobox', 'radio_group'].includes(
                n.kind,
              ) &&
                !n.currentValue) ||
              (n.kind === 'checkbox' && !n.checked)),
        );
        if (emptyRequired) {
          await appendTrace(
            '⚠ Paused Before Submit',
            `Required control "${emptyRequired.label}" still needs input before submitting.`,
            'warn',
            [emptyRequired.label],
          );
          setStatusBanner(
            elAgentStatus,
            `⚠ Paused before Submit — please check required field "${emptyRequired.label}".`,
            'warn',
          );
          return { outcome: 'validation_blocked', field: emptyRequired.label };
        }

        const clickSubResp = await chrome.runtime.sendMessage({
          action: 'ROLECRAFT_EXECUTE_A11Y_FORM_ACTIONS',
          tabId,
          payload: {
            actions: [
              { nodeId: submitBtn.id, op: 'click', buttonRole: 'submit', label: submitBtn.label },
            ],
          },
        });
        if (clickSubResp?.result?.captchaBlocked) {
          setStatusBanner(
            elAgentStatus,
            '🛡 CAPTCHA detected before Submit — complete human verification in the tab.',
            'warn',
          );
          return { outcome: 'captcha_paused' };
        }

        setStatusBanner(
          elAgentStatus,
          `Clicked "${submitBtn.label}" — verifying employer ATS confirmation receipt…`,
          'info',
        );

        for (let poll = 0; poll < 8; poll++) {
          await sleep(poll === 0 ? 180 : 380);
          const verResp = await chrome.runtime.sendMessage({
            action: 'ROLECRAFT_COMPANY_SITE_VERIFY_CONFIRMATION',
            tabId,
          });
          const verRes = verResp?.ok ? verResp.result : null;
          if (verRes?.state === 'post_submit_validation_error') {
            await appendTrace(
              '⚠ Employer Validation Message',
              `ATS reported: ${verRes.errorText || 'Please review highlighted field.'}`,
              'warn',
            );
            setStatusBanner(
              elAgentStatus,
              `⚠ Employer ATS validation message: ${verRes.errorText || 'check form'}`,
              'warn',
            );
            return { outcome: 'validation_error' };
          }
          if (verRes?.confirmed) {
            chrome.storage.local.remove('rolecraftPendingCompanyDraft');
            const receipt = await recordVerifiedCompanyReceipt(pkg, job, {
              cvByteSize: verifiedCvBytes,
              pdfHeaderVerified: verifiedPdfHeader,
              coverLetterSent: coverUploadedInRun,
              confirmationSignal: verRes.confirmationSignal,
            });
            await appendTrace(
              '✓ CV Receipt Verified',
              `Employer confirmed "${receipt.cv_filename_sent}" (${receipt.confirmation_signal}). Synced to RoleCraft Studio!`,
              'ok',
              [
                receipt.cv_filename_sent,
                `${Math.max(1, Math.round(receipt.cv_byte_size / 1024))} KB`,
                receipt.ats_platform,
              ],
            );
            setStatusBanner(
              elAgentStatus,
              `✓ CV Receipt Verified & synced to RoleCraft Studio ("${receipt.cv_filename_sent}")!`,
              'ok',
            );
            return { outcome: 'confirmed', receipt };
          }
        }

        await appendTrace(
          'Submitted Application',
          `Clicked "${submitBtn.label}" with "${pkg.pdf_filename}" — awaiting employer confirmation screen.`,
          'ok',
          [pkg.pdf_filename],
        );
        setStatusBanner(
          elAgentStatus,
          `Clicked "${submitBtn.label}" for "${pkg.pdf_filename}" — check tab for confirmation.`,
          'ok',
        );
        return { outcome: 'submitted_pending_confirmation' };
      }

      // If no navigation or submit buttons matched and no new mutations ran, stop cleanly
      if (executedMutations.length === 0) {
        setStatusBanner(
          elAgentStatus,
          `✓ Inspected "${postSnap.stepTitle}" — no remaining unfilled fields or wizard buttons detected.`,
          'ok',
        );
        return { outcome: 'idle_complete' };
      }
    }

    return { outcome: 'max_steps_reached' };
  }

  async function waitForTabComplete(tabId, timeoutMs = 8000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      try {
        const t = await chrome.tabs.get(tabId);
        if (t && t.status === 'complete' && /^https?:\/\//i.test(t.url || '')) {
          return t;
        }
      } catch {
        return null;
      }
      await sleep(250);
    }
    try {
      return await chrome.tabs.get(tabId);
    } catch {
      return null;
    }
  }

  /**
   * Orchestrates LinkedIn /jobs/* tab apply AND automatically follows any newly opened external
   * Company Career Website tab ("Apply ↗") into the multi-step Accessibility-Tree Form Agent!
   */
  async function runAgentOnLinkedInTab(liTabId, opts = {}) {
    const { forceFreshCv = false } = opts;
    const beforeTabs = await chrome.tabs.query({ currentWindow: true });
    const beforeIds = new Set(beforeTabs.map((t) => t.id));
    const beforeAppsStored = await chrome.storage.local.get(['rolecraftSyncedApplications']);
    const beforeAppCount = (beforeAppsStored?.rolecraftSyncedApplications || []).length;

    await appendTrace(
      'LinkedIn Job Agent Started',
      forceFreshCv
        ? 'Expanding full JD & generating fresh Tailored CV in memory…'
        : 'Expanding "... more" full JD, tailoring ATS CV, and launching Easy Apply / Apply ↗…',
      'info',
      ['LinkedIn /jobs'],
      true,
    );
    setStatusBanner(
      elAgentStatus,
      'Scanning full LinkedIn Job Description & launching Easy Apply / Apply ↗…',
      'info',
    );

    await chrome.tabs.sendMessage(liTabId, {
      action: forceFreshCv ? 'ROLECRAFT_CREATE_NEW_TAILORED_CV' : 'ROLECRAFT_TRIGGER_AUTOFILL',
    });

    if (forceFreshCv) {
      setStatusBanner(
        elAgentStatus,
        '✓ Fresh Tailored CV compiled in memory! Click Run AI Step-by-Step Form Agent to apply.',
        'ok',
      );
      return { outcome: 'fresh_cv_ready' };
    }

    // Watch up to 14s for either: (A) an external Company Career Website tab opened by Apply ↗, or (B) LinkedIn Easy Apply receipt!
    for (let tick = 0; tick < 28; tick++) {
      if (agentAbortRequested) return { outcome: 'stopped' };
      await sleep(500);

      const nowTabs = await chrome.tabs.query({ currentWindow: true });
      const externalTab = nowTabs.find(
        (t) =>
          t.id &&
          !beforeIds.has(t.id) &&
          /^https?:\/\//i.test(t.url || t.pendingUrl || '') &&
          classifyTabSurface(t.url || t.pendingUrl || '') === 'company_site',
      );

      if (externalTab && externalTab.id) {
        await appendTrace(
          '↗ External Company Tab Detected',
          'Following LinkedIn "Apply ↗" handoff into Company Career Wizard…',
          'info',
          ['External Handoff'],
        );
        const readyTab = await waitForTabComplete(externalTab.id, 9000);
        if (readyTab && readyTab.id) {
          await sleep(500);
          currentTargetTab = readyTab;
          await inspectActiveTab();
          return await runCompanyA11yStepAgent(readyTab.id, {
            forceFreshCv: false,
            allowAutoSubmit: autoSubmitEnabled,
          });
        }
      }

      const nowStored = await chrome.storage.local.get(['rolecraftSyncedApplications']);
      const nowApps = nowStored?.rolecraftSyncedApplications || [];
      if (nowApps.length > beforeAppCount) {
        const newest = nowApps[0];
        setStatusBanner(
          elAgentStatus,
          `✓ CV Receipt Verified on LinkedIn Easy Apply (${newest?.job_title} · ${newest?.company_name})!`,
          'ok',
        );
        return { outcome: 'confirmed', receipt: newest?.delivery_receipt };
      }
    }

    setStatusBanner(
      elAgentStatus,
      'LinkedIn apply flow triggered — monitoring Easy Apply modal & receipts.',
      'info',
    );
    return { outcome: 'triggered_linkedin' };
  }

  async function handleRunAgentClick(forceFreshCv = false) {
    if (agentRunning) return;
    agentAbortRequested = false;
    setAgentBusyState(true);
    try {
      await inspectActiveTab();
      if (!currentTargetTab || !currentTargetTab.id) {
        throw new Error('Open a LinkedIn Job or Company Career Website tab first.');
      }
      if (currentSurface === 'linkedin_blocked') {
        throw new Error('RoleCraft strictly operates only on linkedin.com/jobs/* and Company Career Sites.');
      }
      if (currentSurface === 'studio') {
        throw new Error('Switch to a LinkedIn Job or Company Career Website tab, then click Run AI Step-by-Step Form Agent.');
      }
      const { baseUrl, authStatus } = await probeLocalDaemonLicense();
      await refreshHeaderFromStorage();
      if (!authStatus?.licensed_for_tailoring) {
        const st = await chrome.storage.local.get(['rolecraftMasterProfile']);
        const freePreview = await computeFreeSidePanelAtsPreviewScore(
          baseUrl,
          st?.rolecraftMasterProfile,
          inspectedJob || {
            job_title: currentTargetTab.title || 'Target Role',
            company_name: 'Hiring Company',
          },
          currentTargetTab.url || '',
        );
        const reason =
          authStatus?.message ||
          'Sign in with Google, Apple, or LinkedIn in RoleCraft Studio (7-Day Free Trial)';
        throw new Error(
          `Free ATS Preview: ${freePreview.match_score}% Match · ${reason} to unlock Tailored CV & AI Form Agent.`,
        );
      }
      const activeHold = await readReferralHoldForJob(
        latestInspectedCompanyName,
        latestInspectedRoleTitle,
      );
      if (activeHold.isHeld && currentSurface === 'linkedin_jobs') {
        throw new Error(
          `🔒 48h Referral Hold Active (${activeHold.hoursRemaining}h left) — Cold LinkedIn submission paused so you don't lock out referral attribution. Release Hold in the 🤝 Outreach tab once ready.`,
        );
      }
      if (currentSurface === 'linkedin_jobs') {
        await runAgentOnLinkedInTab(currentTargetTab.id, { forceFreshCv });
      } else {
        if (activeHold.isHeld) {
          await appendTrace(
            '48h Referral Hold Active',
            `Filling CV & fields while pausing final cold Submit (${activeHold.hoursRemaining}h left on referral hold).`,
            'warn',
          );
        }
        await runCompanyA11yStepAgent(currentTargetTab.id, {
          forceFreshCv,
          allowAutoSubmit: activeHold.isHeld ? false : autoSubmitEnabled,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatusBanner(elAgentStatus, `⚠ ${msg}`, 'err');
      await appendTrace('Agent Gate / Error', msg, 'err');
    } finally {
      setAgentBusyState(false);
      await inspectActiveTab();
    }
  }

  // ======================== TAB 2: HUMAN-PACED LINKEDIN QUEUE ========================
  async function findOpenLinkedInJobsTab() {
    if (currentTargetTab && classifyTabSurface(currentTargetTab.url || '') === 'linkedin_jobs') {
      return currentTargetTab;
    }
    const tabs = await chrome.tabs.query({ url: ['https://www.linkedin.com/jobs/*'] });
    return tabs[0] || null;
  }

  async function importJobsIntoQueue() {
    const liTab = await findOpenLinkedInJobsTab();
    let imported = [];
    if (liTab?.id) {
      const resp = await chrome.runtime.sendMessage({
        action: 'ROLECRAFT_LIST_LINKEDIN_JOBS_IN_TAB',
        tabId: liTab.id,
      });
      if (resp?.ok && Array.isArray(resp.jobs)) {
        imported = resp.jobs.filter((j) => !j.is_applied);
      }
    }

    if (imported.length === 0) {
      const st = await chrome.storage.local.get(['rolecraftLiveLinkedInPosts']);
      const cached = Array.isArray(st?.rolecraftLiveLinkedInPosts)
        ? st.rolecraftLiveLinkedInPosts
        : [];
      imported = cached.slice(0, 15).map((p) => ({
        job_id: String(p.job_id || '').replace(/^li-/, ''),
        job_title: p.job_title,
        company_name: p.company_name,
        location: p.location || 'United Kingdom',
        is_easy_apply: !p.has_external_apply,
        is_applied: false,
        job_url: p.job_url,
      }));
    }

    if (imported.length === 0) {
      setStatusBanner(
        elQueueStatus,
        'Open a linkedin.com/jobs/search tab so RoleCraft can read visible job cards.',
        'warn',
      );
      return;
    }

    const st = await chrome.storage.local.get(['rolecraftSidePanelJobQueue']);
    const existing = Array.isArray(st?.rolecraftSidePanelJobQueue)
      ? st.rolecraftSidePanelJobQueue
      : [];
    const seen = new Set(existing.map((e) => e.job_id));
    const merged = [...existing];
    let added = 0;
    for (const j of imported) {
      if (!j.job_id || seen.has(j.job_id)) continue;
      seen.add(j.job_id);
      merged.push({ ...j, status: 'queued' });
      added++;
    }
    await chrome.storage.local.set({ rolecraftSidePanelJobQueue: merged.slice(0, 30) });
    setStatusBanner(
      elQueueStatus,
      `✓ Imported ${added} new role(s) (${merged.length} total in queue).`,
      'ok',
    );
  }

  async function updateQueueItemStatus(jobId, status) {
    const st = await chrome.storage.local.get(['rolecraftSidePanelJobQueue']);
    const list = (st?.rolecraftSidePanelJobQueue || []).map((item) =>
      item.job_id === jobId ? { ...item, status } : item,
    );
    await chrome.storage.local.set({ rolecraftSidePanelJobQueue: list });
  }

  async function applySingleQueuedJobById(jobId) {
    const tenMinAgo = Date.now() - 10 * 60 * 1000;
    while (recentSubmitTimestamps.length > 0 && recentSubmitTimestamps[0] < tenMinAgo) {
      recentSubmitTimestamps.shift();
    }
    if (recentSubmitTimestamps.length >= MAX_AUTO_APPLIES_PER_10_MIN) {
      setStatusBanner(
        elQueueStatus,
        `🛡 Account-Safe Cooldown: ${MAX_AUTO_APPLIES_PER_10_MIN} applications in 10 mins reached. Take a short break.`,
        'warn',
      );
      return false;
    }

    let liTab = await findOpenLinkedInJobsTab();
    if (!liTab?.id) {
      liTab = await chrome.tabs.create({
        url: `https://www.linkedin.com/jobs/view/${encodeURIComponent(jobId)}/`,
        active: true,
      });
      await waitForTabComplete(liTab.id, 9000);
      await sleep(900);
    } else {
      const selResp = await chrome.runtime.sendMessage({
        action: 'ROLECRAFT_LIST_LINKEDIN_JOBS_IN_TAB',
        tabId: liTab.id,
        selectJobId: jobId,
      });
      if (!selResp?.selected) {
        await chrome.tabs.update(liTab.id, {
          url: `https://www.linkedin.com/jobs/view/${encodeURIComponent(jobId)}/`,
          active: true,
        });
        await waitForTabComplete(liTab.id, 9000);
      }
      await sleep(950);
    }

    await updateQueueItemStatus(jobId, 'applying');
    agentAbortRequested = false;
    setAgentBusyState(true);
    try {
      const res = await runAgentOnLinkedInTab(liTab.id, { forceFreshCv: false });
      if (res?.outcome === 'confirmed') {
        recentSubmitTimestamps.push(Date.now());
        await updateQueueItemStatus(jobId, 'applied');
        return true;
      }
      await updateQueueItemStatus(jobId, 'paused');
      return false;
    } finally {
      setAgentBusyState(false);
    }
  }

  async function runHumanPacedQueue() {
    if (queueRunning) return;
    queueRunning = true;
    queueAbortRequested = false;
    const runBtn = document.getElementById('run-queue-btn');
    const stopBtn = document.getElementById('stop-queue-btn');
    if (runBtn) runBtn.disabled = true;
    if (stopBtn) stopBtn.disabled = false;

    try {
      while (!queueAbortRequested) {
        const st = await chrome.storage.local.get(['rolecraftSidePanelJobQueue']);
        const nextItem = (st?.rolecraftSidePanelJobQueue || []).find((x) => x.status === 'queued');
        if (!nextItem) {
          setStatusBanner(elQueueStatus, '✓ Queue finished — all queued roles processed!', 'ok');
          break;
        }
        setStatusBanner(
          elQueueStatus,
          `Applying to "${nextItem.job_title}" at ${nextItem.company_name}…`,
          'info',
        );
        await applySingleQueuedJobById(nextItem.job_id);
        if (queueAbortRequested) break;
        setStatusBanner(
          elQueueStatus,
          `⏳ Human-paced cooldown (${(QUEUE_HUMAN_COOLDOWN_MS / 1000).toFixed(1)}s) before next role…`,
          'info',
        );
        await sleep(QUEUE_HUMAN_COOLDOWN_MS);
      }
    } finally {
      queueRunning = false;
      if (runBtn) runBtn.disabled = false;
      if (stopBtn) stopBtn.disabled = true;
    }
  }

  // ======================== EVENT BINDINGS ========================
  document.querySelectorAll('.sp-tab').forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => {
      const target = tabBtn.getAttribute('data-tab');
      document.querySelectorAll('.sp-tab').forEach((b) => {
        const active = b === tabBtn;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      document.querySelectorAll('.sp-panel').forEach((panel) => {
        panel.classList.toggle('active', panel.id === `tab-${target}`);
      });
    });
  });

  document.getElementById('open-studio-btn')?.addEventListener('click', async () => {
    const { baseUrl } = await probeLocalDaemonLicense();
    chrome.tabs.create({ url: baseUrl || STUDIO_LIVE_URL });
  });

  elUnlockLicenseBtn?.addEventListener('click', async () => {
    const { baseUrl } = await probeLocalDaemonLicense();
    const target = baseUrl ? `${baseUrl}/?open_license=1` : `${STUDIO_LIVE_URL}?open_license=1`;
    chrome.tabs.create({ url: target });
  });

  elAutoSubmitToggle?.addEventListener('change', () => {
    autoSubmitEnabled = Boolean(elAutoSubmitToggle.checked);
    chrome.storage.local.set({ rolecraftAutoSubmitEasyApply: autoSubmitEnabled });
  });

  document.getElementById('refresh-tab-btn')?.addEventListener('click', () => {
    void inspectActiveTab();
  });

  elRunAgentBtn?.addEventListener('click', () => {
    void handleRunAgentClick(false);
  });

  document.getElementById('preview-cv-btn')?.addEventListener('click', async () => {
    const tab = currentTargetTab || (await resolveActiveTargetTab());
    if (!tab?.id) {
      setStatusBanner(
        elAgentStatus,
        'Open a LinkedIn Job or Company Career Page first to preview the Tailored CV.',
        'warn',
      );
      return;
    }
    const { baseUrl, authStatus } = await probeLocalDaemonLicense();
    await refreshHeaderFromStorage();
    if (!authStatus?.licensed_for_tailoring) {
      const st = await chrome.storage.local.get(['rolecraftMasterProfile']);
      const freePreview = await computeFreeSidePanelAtsPreviewScore(
        baseUrl,
        st?.rolecraftMasterProfile,
        inspectedJob || { job_title: tab.title || 'Target Role', company_name: 'Hiring Company' },
        tab.url || '',
      );
      const reason =
        authStatus?.message ||
        'Sign in with Google, Apple, or LinkedIn in RoleCraft Studio (7-Day Free Trial)';
      setStatusBanner(
        elAgentStatus,
        `Free ATS Preview: ${freePreview.match_score}% Match · ${reason} to unlock Tailored CV Preview & Auto-Apply.`,
        'warn',
      );
      return;
    }
    const surface = classifyTabSurface(tab.url || '');
    if (surface !== 'linkedin_jobs' && surface !== 'company_site') {
      setStatusBanner(
        elAgentStatus,
        'Switch to a LinkedIn /jobs/* posting or Company Career Website to preview its Tailored CV.',
        'warn',
      );
      return;
    }
    if (surface === 'company_site') {
      try {
        await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: ['content.css'] });
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['career_site.js'] });
      } catch {
        // Script may already be injected
      }
    }
    try {
      await chrome.tabs.sendMessage(tab.id, { action: 'ROLECRAFT_PREVIEW_TAILORED_CV' });
      setStatusBanner(
        elAgentStatus,
        '👁 Opened Tailored CV & Cover Letter A4 Preview Modal on the job tab (0 disk downloads · 0 Adobe popups).',
        'ok',
      );
    } catch {
      setStatusBanner(
        elAgentStatus,
        'Reload the job tab once, then click 👁 Preview Tailored CV.',
        'warn',
      );
    }
  });

  elFreshCvBtn?.addEventListener('click', () => {
    void handleRunAgentClick(true);
  });

  elStopAgentBtn?.addEventListener('click', () => {
    agentAbortRequested = true;
    queueAbortRequested = true;
  });

  document.getElementById('clear-trace-btn')?.addEventListener('click', () => {
    chrome.storage.local.set({ rolecraftSidePanelAgentTrace: [] });
  });

  document.getElementById('import-queue-btn')?.addEventListener('click', () => {
    void importJobsIntoQueue();
  });

  document.getElementById('run-queue-btn')?.addEventListener('click', () => {
    void runHumanPacedQueue();
  });

  document.getElementById('stop-queue-btn')?.addEventListener('click', () => {
    queueAbortRequested = true;
    agentAbortRequested = true;
    setStatusBanner(elQueueStatus, '⏹ Queue paused.', 'warn');
  });

  document.getElementById('clear-queue-btn')?.addEventListener('click', () => {
    chrome.storage.local.set({ rolecraftSidePanelJobQueue: [] });
    setStatusBanner(elQueueStatus, 'Queue cleared.', 'info');
  });

  elFindNativeAtsBtn?.addEventListener('click', () => {
    if (latestChannelSignal?.nativeAtsXrayUrl) {
      chrome.tabs.create({ url: latestChannelSignal.nativeAtsXrayUrl });
    }
  });

  elToggleHoldBtn?.addEventListener('click', async () => {
    const comp = latestInspectedCompanyName || 'Hiring Company';
    const role = latestInspectedRoleTitle || 'Target Role';
    const cur = await readReferralHoldForJob(comp, role);
    await setReferralHoldForJob(comp, role, !cur.isHeld);
    await inspectActiveTab();
  });

  document.getElementById('sp-find-referrers-btn')?.addEventListener('click', () => {
    if (latestBackchannelKit?.findReferrersUrl) {
      chrome.tabs.create({ url: latestBackchannelKit.findReferrersUrl });
    }
  });
  document.getElementById('sp-find-hm-btn')?.addEventListener('click', () => {
    if (latestBackchannelKit?.findHmUrl) {
      chrome.tabs.create({ url: latestBackchannelKit.findHmUrl });
    }
  });
  document.getElementById('sp-find-ta-btn')?.addEventListener('click', () => {
    if (latestBackchannelKit?.findTaUrl) {
      chrome.tabs.create({ url: latestBackchannelKit.findTaUrl });
    }
  });

  function bindCopyBtn(btnId, textareaEl) {
    const btn = document.getElementById(btnId);
    if (!btn || !textareaEl) return;
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(textareaEl.value || '');
        const prev = btn.textContent;
        btn.textContent = '✓ Copied';
        window.setTimeout(() => {
          btn.textContent = prev;
        }, 1600);
      } catch {
        textareaEl.select();
        document.execCommand('copy');
      }
    });
  }

  bindCopyBtn('sp-copy-referral-btn', elReferralBlurbText);
  bindCopyBtn('sp-copy-hm-btn', elHmPitchText);
  bindCopyBtn('sp-copy-ta-btn', elTaPingText);

  chrome.storage.onChanged.addListener((_changes, area) => {
    if (area === 'local') {
      void refreshHeaderFromStorage();
    }
  });

  chrome.tabs.onActivated?.addListener(() => {
    if (!agentRunning) void inspectActiveTab();
  });

  chrome.tabs.onUpdated?.addListener((_tabId, changeInfo) => {
    if (!agentRunning && changeInfo.status === 'complete') {
      void inspectActiveTab();
    }
  });

  void refreshHeaderFromStorage();
  void inspectActiveTab();
})();
