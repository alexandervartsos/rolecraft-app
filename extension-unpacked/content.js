(() => {
  if (window.__rolecraftContentLoadedV4) return;
  window.__rolecraftContentLoadedV4 = true;

  const SERVER_BASE = 'http://127.0.0.1:8080';
  let minimized = false;
  let busy = false;
  let statusTone = '';
  let statusText =
    'Click below to download a custom JD-tailored CV PDF & automatically upload it to LinkedIn.';
  let cachedPackage = null;
  let studioLatestDraft = null;
  let scrapedJobCache = null;
  let pdfAttachedSignature = '';
  let autoOpenArmed = false;
  let autoAdvanceStep1Armed = false;
  let attachInFlight = false;

  const STOP_WORDS = new Set([
    'the', 'and', 'for', 'with', 'that', 'this', 'from', 'your', 'you', 'will', 'are', 'our',
    'have', 'has', 'not', 'but', 'all', 'can', 'who', 'what', 'when', 'where', 'how', 'why',
    'into', 'over', 'across', 'within', 'their', 'they', 'them', 'role', 'team', 'work', 'working',
    'experience', 'years', 'looking', 'join', 'company', 'ability', 'strong', 'skills', 'using',
    'including', 'preferred', 'required', 'must', 'plus', 'bonus', 'about', 'responsibilities',
  ]);

  function extractJobIdFromHref(href) {
    const viewM = String(href || '').match(/\/jobs\/view\/(?:[^/?#]*?-)?(\d{7,15})/);
    if (viewM && viewM[1]) return viewM[1];
    const curM = String(href || '').match(/[?&]currentJobId=(\d{7,15})/);
    if (curM && curM[1]) return curM[1];
    return '';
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

  function hasVisibleEasyApplyModalLocal() {
    const dialogs = queryAllDeepLocal(
      '.jobs-easy-apply-modal, [data-test-modal-id="easy-apply-modal"], [role="dialog"], [aria-modal="true"]',
    );
    return dialogs.some((el) => {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return false;
      const txt = (
        (el.getAttribute('aria-label') || '') +
        ' ' +
        (el.textContent || '').slice(0, 1200)
      ).toLowerCase();
      return (
        txt.includes('apply to ') ||
        txt.includes('easy apply') ||
        txt.includes('upload resume') ||
        txt.includes('resume*') ||
        txt.includes('contact info')
      );
    });
  }

  function parseTitleAndCompanyFallback() {
    const cleanDocTitle = (document.title || '').replace(/^\(\d+\)\s*/, '').trim();
    const parts = cleanDocTitle
      .split(/\s+[|–—-]\s+/)
      .map((s) => s.trim())
      .filter((s) => s && !/^linkedin$/i.test(s) && !/^jobs$/i.test(s));

    let modalCompany = '';
    const headings = queryAllDeepLocal('[role="dialog"] h1, [role="dialog"] h2, [role="dialog"] h3');
    for (const h of headings) {
      const m = (h.textContent || '').trim().match(/^Apply to\s+(.+)$/i);
      if (m && m[1]) {
        modalCompany = m[1].trim();
        break;
      }
    }

    const titleEls = queryAllDeepLocal(
      '.job-details-jobs-unified-top-card__job-title, .jobs-unified-top-card__job-title, .top-card-layout__title, h1',
    );
    const compEls = queryAllDeepLocal(
      '.job-details-jobs-unified-top-card__company-name, .jobs-unified-top-card__company-name, .topcard__org-name-link, a[href*="/company/"]',
    );
    const descEls = queryAllDeepLocal(
      '#job-details, .jobs-description__content, .jobs-box__html-content, .description__text',
    );

    const domTitle = (titleEls[0]?.textContent || '').replace(/\s+/g, ' ').trim();
    const validDomTitle = domTitle && !/^apply to\s+/i.test(domTitle) ? domTitle : '';
    const domComp = (compEls[0]?.textContent || '').replace(/\s+/g, ' ').trim();
    const domDesc = (descEls[0]?.innerText || descEls[0]?.textContent || '').trim();

    const jobTitle =
      scrapedJobCache?.job_title && scrapedJobCache.job_title !== 'LinkedIn Role'
        ? scrapedJobCache.job_title
        : validDomTitle || parts[0] || 'LinkedIn Role';

    const companyName =
      modalCompany ||
      (scrapedJobCache?.company_name && scrapedJobCache.company_name !== 'Hiring Company'
        ? scrapedJobCache.company_name
        : '') ||
      domComp ||
      parts[1] ||
      'Hiring Company';

    const jobDescription =
      scrapedJobCache?.job_description || domDesc || `${jobTitle} at ${companyName}`;

    return {
      job_title: jobTitle,
      company_name: companyName,
      location: '',
      job_url: window.location.href.split('?')[0],
      job_description: jobDescription,
    };
  }

  async function refreshMainWorldJobScrape() {
    try {
      const resp = await chrome.runtime.sendMessage({ action: 'ROLECRAFT_SCRAPE_JOB_MAIN_WORLD' });
      if (resp?.ok && resp.job) {
        scrapedJobCache = resp.job;
      }
    } catch {
      // Fallback handled locally
    }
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
    ['Key Account Management', ['key account', 'account manager', 'account management', 'high-value accounts']],
    ['Client Relationship Management', ['customer relationships', 'client relationships', 'trusted contact', 'primary point of contact', 'client status meetings', 'site visits']],
    ['Multi-Level Stakeholder Engagement', ['relationships at every level', 'site managers to directors', 'stakeholder management', 'leadership decisions']],
    ['Proactive Issue Resolution & Retention', ['resolving issues', 'issue resolution', 'fielding and resolving', 'turning challenges into stronger relationships']],
    ['Cross-Functional Operations Coordination', ['internal transport', 'workshop', 'customer support', 'end-to-end', 'timeliness', 'what we promise is what we deliver']],
    ['CRM, Pipeline & Activity Reporting', ['pipeline', 'account activity', 'accurate records', 'performance-tracking', 'identify trends', 'crm', 'salesforce']],
    ['Commercial & Billing Operations', ['billing operations', 'financial process', 'invoicing', 'revenue']],
    ['Multi-Account Organisation', ['juggle several accounts', 'high daily volume', 'attention to detail']],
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
          const nextL = joined[i + 1] || '';
          const afterNext = joined[i + 2] || '';
          if (isCompanyLine(nextL) && (afterNext.startsWith('- ') || afterNext === '')) {
            structured.push(`### ${before || 'Role'} — ${nextL.trim()} (${dateStr})`);
            i++;
            continue;
          }
          structured.push(`### ${before && !/[—–|()]/.test(stripped) ? `${before} (${dateStr})` : stripped}`);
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

  /**
   * True JD-Aware Custom CV Tailoring Engine (with CV Self-Healing & Hiring-Manager Context Bridging):
   * Heals wrapped PDF lines, strips placeholders & stale comparison notes, aligns commercial/domain competencies,
   * bridges stakeholder context truthfully, and prioritizes highest-impact JD-relevant bullets first.
   */
  function tailorMasterCvToJobDescription(profile, job) {
    const fullName = (profile.full_name || 'Candidate').trim();
    const nameParts = fullName.split(/\s+/);
    const firstName = nameParts[0] || '';
    const lastName = nameParts.slice(1).join(' ') || '';

    const healedMaster = healCvMarkdownForLinkedIn(profile.master_cv_text || '');
    const healedSummary = healCvMarkdownForLinkedIn(profile.summary || '').replace(/\n+/g, ' ').trim();

    const jdText = `${job.job_title || ''} ${job.job_description || ''}`;
    const jdLower = jdText.toLowerCase();
    const isCommercial = /\b(account manager|key account|sales|business development|territory|customer relationships|commercial|pipeline)\b/.test(
      jdLower,
    );
    const isHealthcareTarget = /\b(nhs|clinical|hospital|patient|medical|healthcare)\b/.test(jdLower);

    const jdTokens = new Set(
      jdLower
        .split(/[^a-z0-9+#.-]+/)
        .filter((t) => t.length >= 4 && !STOP_WORDS.has(t)),
    );

    const profileCorpusLower = `${profile.headline || ''}\n${healedSummary}\n${(profile.core_skills || []).join(', ')}\n${healedMaster}`.toLowerCase();
    const detectedDomainSkills = [];
    for (const [label, aliases] of EXT_DOMAIN_SKILLS) {
      if (aliases.some((a) => profileCorpusLower.includes(a))) {
        detectedDomainSkills.push(label);
      }
    }

    const combinedSkills = [];
    for (const sk of [...detectedDomainSkills, ...(Array.isArray(profile.core_skills) ? profile.core_skills : [])]) {
      const clean = String(sk || '').trim();
      if (!clean) continue;
      if (
        !combinedSkills.some((x) => {
          const xl = x.toLowerCase();
          const cl = clean.toLowerCase();
          return xl === cl || (cl.length >= 10 && xl.includes(cl));
        })
      ) {
        combinedSkills.push(clean);
      }
    }

    const matchedSkills = [];
    const otherSkills = [];
    for (const sk of combinedSkills) {
      const sl = sk.toLowerCase();
      if (jdLower.includes(sl) || sl.split(/\W+/).some((w) => w.length >= 4 && jdTokens.has(w))) {
        matchedSkills.push(sk);
      } else {
        otherSkills.push(sk);
      }
    }
    const orderedSkills = [...matchedSkills, ...otherSkills].slice(0, 12);

    const verifiedMetrics = (
      healedMaster.match(/(?:£|\$|€)\s*\d[\d,.]*(?:\s*(?:k|m|bn))?|\b\d+(?:\.\d+)?%(?=\s|[.,;:)]|$)/gi) || []
    ).slice(0, 2);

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

    const companyClean =
      job.company_name && job.company_name !== 'Hiring Company' ? job.company_name : '';
    const highlightSkills = (matchedSkills.length > 0 ? matchedSkills : orderedSkills)
      .slice(0, 4)
      .join(', ');

    const metricClause =
      verifiedMetrics.length > 0 ? ` (backed by verified ${verifiedMetrics.join(' and ')} outcomes)` : '';

    const execSummary = isCommercial
      ? `Results-driven ${profile.headline || 'Account Manager'} bringing proven ownership of high-value client operations${metricClause} to the ${job.job_title} role${companyClean ? ` at ${companyClean}` : ''}. Trusted primary client partner experienced in leading regular account performance reviews, building multi-level stakeholder relationships, resolving issues swiftly to strengthen retention, and coordinating internal operational teams so every customer commitment is delivered accurately and on time.`
      : `${job.job_title} aligned to ${companyClean ? `${companyClean}'s` : 'core'} requirements, bringing verified impact across ${highlightSkills || 'end-to-end delivery'}${metricClause}.${healedSummary ? ' ' + healedSummary : ''}`;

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

    const rolePrefix = (job.job_title || '').toLowerCase().slice(0, 12);
    const bannerPillars = orderedSkills
      .filter((s) => !s.toLowerCase().startsWith(rolePrefix))
      .slice(0, 3)
      .join(' | ');
    const bannerHeadline = bannerPillars ? `${job.job_title} | ${bannerPillars}` : job.job_title;

    const skillsBlock =
      orderedSkills.length > 0 ? `\n## Core Competencies\n${orderedSkills.join(' • ')}\n` : '';
    const bodyCleaned = reorderedLines.join('\n').trim();
    const md = `# ${fullName}\n**${bannerHeadline}**\n${contacts}\n\n## Executive Summary\n${execSummary}\n${skillsBlock}\n${bodyCleaned}`;
    const slugCompany = companyClean || job.job_title || 'LinkedIn';
    const safeFile = `${fullName}_${slugCompany}_Tailored_CV.pdf`.replace(/[^a-zA-Z0-9._-]+/g, '_');

    const matchScore =
      combinedSkills.length > 0
        ? Math.min(96, Math.max(72, Math.round(62 + (matchedSkills.length / Math.max(1, Math.min(8, combinedSkills.length))) * 34)))
        : 86;

    return {
      application_id: '',
      match_score: matchScore,
      company_name: companyClean || job.company_name,
      job_title: job.job_title,
      pdf_filename: safeFile,
      pdf_base64: compileSimplePdfBase64(md),
      cover_letter: `Dear ${companyClean ? `${companyClean} Hiring` : 'Hiring'} Team,\n\nI am writing to apply for the ${job.job_title} position${
        companyClean ? ` at ${companyClean}` : ''
      }. Drawing on my proven track record across ${highlightSkills || 'stakeholder ownership and commercial delivery'}${metricClause}, I focus on building trusted multi-level client relationships, resolving challenges swiftly, and ensuring every customer commitment is delivered accurately and on time.\n\nSincerely,\n${fullName}`,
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
          pdfFilename: pkg.pdf_filename || 'RoleCraft_Tailored_CV.pdf',
          fields: pkg.fields || {},
          questionAnswers: pkg.question_answers || [],
          coverLetter: pkg.cover_letter || '',
          autoOpenEasyApply: Boolean(opts.autoOpenEasyApply),
          autoAdvanceStep1: Boolean(opts.autoAdvanceStep1),
          isSettingsPage,
          forceAttach: Boolean(opts.forceAttach),
          ensureDownloadNow: Boolean(opts.ensureDownloadNow),
          forceFreshDownload: Boolean(opts.forceFreshDownload),
          onlyWhenReadyToUpload: opts.onlyWhenReadyToUpload !== false,
        },
      });
      if (resp?.ok && resp.result) {
        const res = resp.result;
        if (res.company && (!scrapedJobCache || scrapedJobCache.company_name === 'Hiring Company')) {
          scrapedJobCache = {
            ...(scrapedJobCache || {}),
            company_name: res.company,
          };
        }
        return res;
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

    if (res.state === 'attached' || res.state === 'already_attached') {
      pdfAttachedSignature = sig;
      autoOpenArmed = false;
      autoAdvanceStep1Armed = false;
      chrome.storage.local.remove('rolecraftPendingDraft');
      statusTone = 'ok';
      statusText = `✓ Downloaded "${shownName}" & automatically uploaded it to LinkedIn! Review & click Next / Submit when ready.`;
      renderWidget();
      return;
    }

    if (res.state === 'clicked_easy_apply') {
      autoOpenArmed = false;
      autoAdvanceStep1Armed = true;
      statusTone = 'ok';
      statusText = `✓ Downloaded "${shownName}" & opened Easy Apply — uploading automatically on Resume step…`;
      renderWidget();
      return;
    }

    if (res.state === 'advanced_step_1') {
      autoAdvanceStep1Armed = false;
      statusTone = 'ok';
      statusText = `Advanced to Resume step — uploading downloaded "${shownName}" into LinkedIn…`;
      renderWidget();
      return;
    }

    if (res.state === 'modal_waiting_for_resume_step') {
      statusTone = 'ok';
      statusText = `Custom CV "${shownName}" downloaded — advance to the Resume step and RoleCraft uploads it automatically!`;
      renderWidget();
    }
  }

  async function attachStudioDraftNow(draftPkg, forceDownloadNow = false) {
    if (!draftPkg?.pdf_base64) return;
    cachedPackage = draftPkg;
    pdfAttachedSignature = '';
    autoOpenArmed = true;
    autoAdvanceStep1Armed = true;
    statusTone = 'ok';
    statusText = `Downloading & uploading "${draftPkg.pdf_filename}" into LinkedIn…`;
    renderWidget();

    const res = await executeDownloadAndUploadStep(draftPkg, {
      autoOpenEasyApply: true,
      autoAdvanceStep1: true,
      forceAttach: true,
      ensureDownloadNow: true,
      forceFreshDownload: forceDownloadNow,
      onlyWhenReadyToUpload: false,
    });
    handleDriverResult(draftPkg, res);
  }

  async function runDownloadCustomCvAndUpload() {
    busy = true;
    pdfAttachedSignature = '';
    statusTone = '';
    statusText = 'Tailoring custom CV to this Job Description, downloading .PDF & uploading to LinkedIn…';
    renderWidget();

    try {
      await refreshMainWorldJobScrape();
      const job = parseTitleAndCompanyFallback();
      let pkg = null;

      // 1. Check if RoleCraft Studio already generated a custom CV specifically for this company/job
      const storedInit = await new Promise((resolve) =>
        chrome.storage.local.get(['rolecraftLatestDraft', 'rolecraftMasterProfile'], resolve),
      );
      const latest = storedInit?.rolecraftLatestDraft;
      if (latest?.pdf_base64 && Date.now() - (latest.stagedAt || 0) < 30 * 60 * 1000) {
        const latestComp = String(latest.company_name || '').toLowerCase().trim();
        const pageComp = String(job.company_name || '').toLowerCase().trim();
        const sameJobId =
          latest.job_id &&
          extractJobIdFromHref(window.location.href) &&
          latest.job_id === extractJobIdFromHref(window.location.href);
        const companyMatches =
          latestComp &&
          pageComp &&
          pageComp !== 'hiring company' &&
          (latestComp.includes(pageComp) || pageComp.includes(latestComp));
        if (sameJobId || companyMatches) {
          pkg = latest;
        }
      }

      // 2. Try local RoleCraft Rust server if running (full Gemini/Rust JD tailoring)
      if (!pkg) {
        try {
          const controller = new AbortController();
          const t = window.setTimeout(() => controller.abort(), 900);
          const resp = await fetch(`${SERVER_BASE}/api/extension/prepare-easy-apply`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...job, form_questions: [] }),
            signal: controller.signal,
          });
          window.clearTimeout(t);
          if (resp.ok) {
            pkg = await resp.json();
          }
        } catch {
          // Offline / Browser Studio mode
        }
      }

      // 3. Otherwise build a custom JD-tailored CV directly from the scraped LinkedIn Job Description + Master CV!
      if (!pkg) {
        if (!storedInit?.rolecraftMasterProfile?.master_cv_text && !storedInit?.rolecraftMasterProfile?.full_name) {
          throw new Error(
            'Open RoleCraft Browser Studio once to sync your Master CV, then click Download Custom CV & Upload!',
          );
        }
        pkg = tailorMasterCvToJobDescription(storedInit.rolecraftMasterProfile, job);
      }

      cachedPackage = pkg;
      autoOpenArmed = true;
      autoAdvanceStep1Armed = true;

      // Always download the custom JD-tailored CV to Downloads AND upload that file to LinkedIn!
      const res = await executeDownloadAndUploadStep(pkg, {
        autoOpenEasyApply: true,
        autoAdvanceStep1: true,
        forceAttach: true,
        ensureDownloadNow: true,
        forceFreshDownload: false,
        onlyWhenReadyToUpload: false,
      });

      if (!res || res.state === 'no_modal') {
        statusTone = 'ok';
        statusText = `✓ Downloaded custom CV "${pkg.pdf_filename}" to Downloads! Click LinkedIn's Easy Apply button and RoleCraft will upload it automatically.`;
      } else {
        handleDriverResult(pkg, res);
      }
    } catch (err) {
      statusTone = 'err';
      statusText = err instanceof Error ? err.message : 'Download & upload failed.';
    } finally {
      busy = false;
      renderWidget();
    }
  }

  function syncCachedDraftToSavedResumes() {
    const pkg = cachedPackage || studioLatestDraft;
    if (!pkg) return;
    chrome.storage.local.set(
      {
        rolecraftPendingDraft: {
          ...pkg,
          mode: 'saved_resumes',
          stagedAt: Date.now(),
        },
      },
      () => {
        window.location.href = 'https://www.linkedin.com/jobs/application-settings/?rc_sync_cv=1';
      },
    );
  }

  function downloadCachedPdf() {
    const pkg = cachedPackage || studioLatestDraft;
    if (!pkg) return;
    const bytes = base64ToUint8Array(pkg.pdf_base64);
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = pkg.pdf_filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  // Continuous Shadow-DOM poller — watches for Easy Apply step changes (e.g. Step 1 -> Step 2 Resume*)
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

    const activePkg = cachedPackage || studioLatestDraft;
    if (!activePkg?.pdf_base64) return;

    const modalOpen = hasVisibleEasyApplyModalLocal();
    const isSettingsPage = window.location.pathname.includes('/jobs/application-settings');

    if (!modalOpen && !isSettingsPage && !autoOpenArmed) {
      if (pdfAttachedSignature) {
        pdfAttachedSignature = '';
      }
      return;
    }

    const sig = packageSignature(activePkg);
    if (pdfAttachedSignature === sig && !autoOpenArmed) {
      return;
    }

    const res = await executeDownloadAndUploadStep(activePkg, {
      autoOpenEasyApply: autoOpenArmed,
      autoAdvanceStep1: autoAdvanceStep1Armed,
      forceAttach: false,
      ensureDownloadNow: false,
      onlyWhenReadyToUpload: true,
    });
    handleDriverResult(activePkg, res);
  }, 850);

  function loadInitialDraftsAndCheckAutoAttach() {
    const params = new URLSearchParams(window.location.search);
    const wantsAutoAttach = params.get('rc_auto_attach') === '1';
    const wantsSyncResumes =
      params.get('rc_sync_cv') === '1' ||
      window.location.pathname.includes('/jobs/application-settings');

    chrome.storage.local.get(['rolecraftPendingDraft', 'rolecraftLatestDraft'], (res) => {
      if (res?.rolecraftLatestDraft?.pdf_base64) {
        studioLatestDraft = res.rolecraftLatestDraft;
      }

      const pending = res?.rolecraftPendingDraft;
      if (pending?.pdf_base64 && Date.now() - (pending.stagedAt || 0) < 20 * 60 * 1000) {
        cachedPackage = pending;
        pdfAttachedSignature = '';
        minimized = false;

        if (wantsSyncResumes || wantsAutoAttach || pending.autoOpenEasyApply) {
          autoOpenArmed = !wantsSyncResumes;
          autoAdvanceStep1Armed = !wantsSyncResumes;
          statusTone = 'ok';
          statusText = wantsSyncResumes
            ? `Uploading downloaded "${pending.pdf_filename}" into your LinkedIn Saved Resumes…`
            : `Downloaded "${pending.pdf_filename}" — opening Easy Apply & uploading to LinkedIn…`;
          renderWidget();
          void executeDownloadAndUploadStep(pending, {
            autoOpenEasyApply: autoOpenArmed,
            autoAdvanceStep1: autoAdvanceStep1Armed,
            forceAttach: true,
            ensureDownloadNow: true,
            onlyWhenReadyToUpload: false,
          }).then((r) => handleDriverResult(pending, r));
          return;
        }
      } else if (
        studioLatestDraft?.pdf_base64 &&
        Date.now() - (studioLatestDraft.stagedAt || 0) < 30 * 60 * 1000
      ) {
        cachedPackage = studioLatestDraft;
        statusTone = 'ok';
        statusText = `Ready to upload "${studioLatestDraft.pdf_filename}" automatically when Easy Apply opens!`;
      }

      renderWidget();
    });
  }

  if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      const newDraft =
        changes.rolecraftPendingDraft?.newValue || changes.rolecraftLatestDraft?.newValue;
      if (newDraft?.pdf_base64) {
        studioLatestDraft = newDraft;
        cachedPackage = newDraft;
        pdfAttachedSignature = '';
        minimized = false;
        statusTone = 'ok';
        statusText = `Downloaded "${newDraft.pdf_filename}" — uploading directly into LinkedIn!`;
        renderWidget();

        if (
          hasVisibleEasyApplyModalLocal() ||
          window.location.pathname.includes('/jobs/application-settings')
        ) {
          void executeDownloadAndUploadStep(newDraft, {
            autoOpenEasyApply: false,
            autoAdvanceStep1: true,
            forceAttach: true,
            ensureDownloadNow: true,
            onlyWhenReadyToUpload: false,
          }).then((r) => handleDriverResult(newDraft, r));
        }
      }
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
          <span>RoleCraft Auto-Upload</span>
        </button>
      `;
      document.getElementById('rc-expand-btn').onclick = () => {
        minimized = false;
        renderWidget();
      };
      return;
    }

    const activeJob = parseTitleAndCompanyFallback();
    const isSettingsPage = window.location.pathname.includes('/jobs/application-settings');
    const activePkg = cachedPackage || studioLatestDraft;

    root.innerHTML = `
      <div class="rc-ext-card">
        <div class="rc-ext-header">
          <div class="rc-ext-brand">
            <span class="rc-ext-badge">RC</span>
            <span>RoleCraft LinkedIn Copilot v0.4</span>
          </div>
          <button id="rc-min-btn" class="rc-ext-min-btn" type="button">—</button>
        </div>
        <div class="rc-ext-body">
          <div class="rc-ext-role" title="${activeJob.job_title} · ${activeJob.company_name}">
            ${activeJob.job_title} · ${activeJob.company_name}
          </div>

          ${
            !isSettingsPage
              ? `
            <button id="rc-tailor-fill-btn" class="rc-ext-btn rc-ext-btn-primary" type="button" ${busy ? 'disabled' : ''}>
              ${busy ? 'Downloading Custom CV & Uploading…' : '⚡ Download Custom JD CV & Upload to LinkedIn'}
            </button>
          `
              : ''
          }

          ${
            studioLatestDraft?.pdf_base64
              ? `
            <button id="rc-upload-studio-btn" class="rc-ext-btn rc-ext-btn-secondary" type="button" title="Upload ${studioLatestDraft.pdf_filename} from Downloads into LinkedIn right now">
              📎 Upload Downloaded CV (${studioLatestDraft.pdf_filename.slice(0, 24)}${studioLatestDraft.pdf_filename.length > 24 ? '…' : ''})
            </button>
          `
              : ''
          }

          ${
            activePkg
              ? `
            <div class="rc-ext-row">
              <button id="rc-fill-step-btn" class="rc-ext-btn rc-ext-btn-secondary" type="button" title="Upload ${activePkg.pdf_filename} into the open Resume step right now">
                Upload to Resume*
              </button>
              <button id="rc-dl-pdf-btn" class="rc-ext-btn rc-ext-btn-secondary" type="button">
                Download .PDF
              </button>
            </div>
            ${
              !isSettingsPage
                ? `
              <button id="rc-sync-resumes-btn" class="rc-ext-btn rc-ext-btn-success" type="button" title="Upload ${activePkg.pdf_filename} permanently into your LinkedIn Job Application Settings">
                ✓ Add Custom CV to LinkedIn Saved Resumes
              </button>
            `
                : ''
            }
          `
              : ''
          }

          <div class="rc-ext-status ${statusTone}">${statusText}</div>
        </div>
      </div>
    `;

    document.getElementById('rc-min-btn').onclick = () => {
      minimized = true;
      renderWidget();
    };

    const tailorBtn = document.getElementById('rc-tailor-fill-btn');
    if (tailorBtn) tailorBtn.onclick = runDownloadCustomCvAndUpload;

    const studioBtn = document.getElementById('rc-upload-studio-btn');
    if (studioBtn) {
      studioBtn.onclick = () => {
        void attachStudioDraftNow(studioLatestDraft, false);
      };
    }

    const stepBtn = document.getElementById('rc-fill-step-btn');
    if (stepBtn) {
      stepBtn.onclick = () => {
        if (!activePkg) return;
        void attachStudioDraftNow(activePkg, false);
      };
    }

    const dlBtn = document.getElementById('rc-dl-pdf-btn');
    if (dlBtn) dlBtn.onclick = downloadCachedPdf;

    const syncBtn = document.getElementById('rc-sync-resumes-btn');
    if (syncBtn) syncBtn.onclick = syncCachedDraftToSavedResumes;
  }

  if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (msg?.action === 'ROLECRAFT_TRIGGER_AUTOFILL') {
        minimized = false;
        runDownloadCustomCvAndUpload().then(() => sendResponse({ ok: true }));
        return true;
      }
      return false;
    });
  }

  let prevHref = window.location.href;
  window.setInterval(() => {
    if (window.location.href !== prevHref) {
      prevHref = window.location.href;
      pdfAttachedSignature = '';
      scrapedJobCache = null;
      void refreshMainWorldJobScrape().then(renderWidget);
      loadInitialDraftsAndCheckAutoAttach();
    }
  }, 1200);

  void refreshMainWorldJobScrape().then(renderWidget);
  loadInitialDraftsAndCheckAutoAttach();
})();
