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

  function compileSimplePdfBase64(markdown) {
    const esc = (s) =>
      String(s || '')
        .replace(/[^\x20-\x7E]/g, (c) => (c === '•' || c === '–' || c === '—' ? '-' : c === '£' ? 'GBP ' : ' '))
        .replace(/\\/g, '\\\\')
        .replace(/\(/g, '\\(')
        .replace(/\)/g, '\\)');

    const pages = [[]];
    let y = 752;
    for (const raw of String(markdown || '').split(/\r?\n/)) {
      const t = raw.trim().replace(/\*\*([^*]+)\*\*/g, '$1');
      if (!t) {
        y -= 6;
        continue;
      }
      const isH1 = raw.trim().startsWith('# ');
      const isH2 = raw.trim().startsWith('## ');
      const isH3 = raw.trim().startsWith('### ');
      const size = isH1 ? 16 : isH2 ? 11 : isH3 ? 10.3 : 9.8;
      const font = isH1 || isH2 || isH3 ? '/F2' : '/F1';
      const cleanLine = isH1
        ? t.slice(2)
        : isH2
          ? t.slice(3).toUpperCase()
          : isH3
            ? t.slice(4)
            : t;
      const words = cleanLine.split(/\s+/);
      let line = '';
      const wrapped = [];
      for (const w of words) {
        if ((line + ' ' + w).trim().length <= 86) line = (line + ' ' + w).trim();
        else {
          if (line) wrapped.push(line);
          line = w;
        }
      }
      if (line) wrapped.push(line);
      for (const wl of wrapped) {
        y -= size + 4;
        if (y < 52) {
          pages.push([]);
          y = 748;
        }
        pages[pages.length - 1].push(`BT ${font} ${size} Tf 48 ${y.toFixed(1)} Td (${esc(wl)}) Tj ET`);
      }
    }

    const objs = [];
    const add = (b) => {
      objs.push(b);
      return objs.length;
    };
    const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
    const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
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
   * True JD-Aware Custom CV Tailoring Engine:
   * Analyzes the target LinkedIn Job Description against the candidate's Master CV,
   * prioritizes JD-matched skills, writes a custom Executive Summary for the role & company,
   * and reorders Master CV bullets within each role by JD keyword relevance (100% truthful).
   */
  function tailorMasterCvToJobDescription(profile, job) {
    const fullName = (profile.full_name || 'Candidate').trim();
    const nameParts = fullName.split(/\s+/);
    const firstName = nameParts[0] || '';
    const lastName = nameParts.slice(1).join(' ') || '';

    const jdText = `${job.job_title || ''} ${job.job_description || ''}`;
    const jdLower = jdText.toLowerCase();
    const jdTokens = new Set(
      jdLower
        .split(/[^a-z0-9+#.-]+/)
        .filter((t) => t.length >= 3 && !STOP_WORDS.has(t)),
    );

    const allSkills = Array.isArray(profile.core_skills) ? [...profile.core_skills] : [];
    const matchedSkills = [];
    const otherSkills = [];
    for (const sk of allSkills) {
      const sl = String(sk).toLowerCase();
      if (jdLower.includes(sl) || sl.split(/\s+/).some((w) => w.length >= 3 && jdTokens.has(w))) {
        matchedSkills.push(sk);
      } else {
        otherSkills.push(sk);
      }
    }
    const orderedSkills = [...matchedSkills, ...otherSkills];

    // Reorder bullet points inside each experience block by JD keyword & metric relevance
    const rawCvLines = String(profile.master_cv_text || '')
      .split(/\r?\n/)
      .filter((line, idx) => !(idx < 4 && line.trim().startsWith('# '))); // Avoid duplicate H1 name

    const reorderedLines = [];
    let bulletGroup = [];

    function flushBullets() {
      if (bulletGroup.length === 0) return;
      bulletGroup
        .map((line, origIdx) => {
          const lower = line.toLowerCase();
          let score = 0;
          for (const tk of jdTokens) {
            if (lower.includes(tk)) score += 3;
          }
          for (const ms of matchedSkills) {
            if (lower.includes(String(ms).toLowerCase())) score += 6;
          }
          if (/\d+%|\$\d+|£\d+|\b\d+x\b/.test(line)) score += 2;
          return { line, score, origIdx };
        })
        .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.origIdx - b.origIdx))
        .forEach((item) => reorderedLines.push(item.line));
      bulletGroup = [];
    }

    for (const line of rawCvLines) {
      if (/^\s*[-*•]\s+/.test(line)) {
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
      .slice(0, 6)
      .join(', ');

    const baseSummary = (profile.summary || '').trim();
    const execSummary = companyClean
      ? `${job.job_title} aligned to ${companyClean}'s requirements, bringing verified impact across ${
          highlightSkills || 'core delivery'
        }.${baseSummary ? ' ' + baseSummary : ''}`
      : `${job.job_title} bringing verified impact across ${highlightSkills || 'core delivery'}.${
          baseSummary ? ' ' + baseSummary : ''
        }`;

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

    const skillsBlock =
      orderedSkills.length > 0 ? `\n## Core Competencies\n${orderedSkills.join(' • ')}\n` : '';

    const bodyCleaned = reorderedLines
      .join('\n')
      .replace(/^##\s+(?:executive\s+)?summary[\s\S]*?(?=\n##\s+|\s*$)/im, '')
      .trim();

    const md = `# ${fullName}\n**${job.job_title}**\n${contacts}\n\n## Executive Summary\n${execSummary}\n${skillsBlock}\n${bodyCleaned}`;
    const slugCompany = companyClean || job.job_title || 'LinkedIn';
    const safeFile = `${fullName}_${slugCompany}_Tailored_CV.pdf`.replace(/[^a-zA-Z0-9._-]+/g, '_');

    const matchScore =
      allSkills.length > 0
        ? Math.min(96, Math.max(68, Math.round(58 + (matchedSkills.length / Math.max(1, Math.min(8, allSkills.length))) * 36)))
        : 86;

    return {
      application_id: '',
      match_score: matchScore,
      company_name: companyClean || job.company_name,
      job_title: job.job_title,
      pdf_filename: safeFile,
      pdf_base64: compileSimplePdfBase64(md),
      cover_letter: `Dear ${companyClean || 'Hiring'} Team,\n\nPlease find attached my custom CV tailored for the ${job.job_title} position${
        companyClean ? ` at ${companyClean}` : ''
      }, highlighting my verified background in ${highlightSkills || 'delivering measurable outcomes'}.\n\nSincerely,\n${fullName}`,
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
