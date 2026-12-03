(() => {
  if (window.__rolecraftContentLoadedV3) return;
  window.__rolecraftContentLoadedV3 = true;

  const SERVER_BASE = 'http://127.0.0.1:8080';
  let minimized = false;
  let busy = false;
  let statusTone = '';
  let statusText = 'Open any LinkedIn job or Easy Apply modal — RoleCraft auto-uploads your Tailored CV.';
  let cachedPackage = null;
  let studioLatestDraft = null;
  let scrapedJobCache = null;
  let pdfAttachedSignature = '';
  let autoOpenArmed = false;
  let autoAdvanceStep1Armed = false;
  let attachInFlight = false;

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
      const txt = ((el.getAttribute('aria-label') || '') + ' ' + (el.textContent || '').slice(0, 1200)).toLowerCase();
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
      // Service worker may not be needed if local shadow scrape succeeded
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
      const size = isH1 ? 16 : isH2 ? 11 : 9.8;
      const font = isH1 || isH2 ? '/F2' : '/F1';
      const cleanLine = isH1 ? t.slice(2) : isH2 ? t.slice(3).toUpperCase() : t;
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

  function buildLocalPackageFromStoredProfile(profile, job) {
    const fullName = profile.full_name || 'Candidate';
    const nameParts = fullName.trim().split(/\s+/);
    const firstName = nameParts[0] || '';
    const lastName = nameParts.slice(1).join(' ') || '';
    const skills = Array.isArray(profile.core_skills) ? profile.core_skills : [];
    const topSkills = skills.slice(0, 6).join(', ');
    const companyClean =
      job.company_name && job.company_name !== 'Hiring Company' ? job.company_name : 'Target Role';
    const execSummary = `${job.job_title} bringing verified experience across ${topSkills || 'core delivery'}${
      companyClean !== 'Target Role' ? ` tailored for ${companyClean}` : ''
    }.`;
    const contacts = [profile.location, profile.email, profile.phone, profile.links?.linkedin, profile.links?.github]
      .filter(Boolean)
      .join(' • ');
    const md = `# ${fullName}\n**${job.job_title}**\n${contacts}\n\n## Executive Summary\n${execSummary}\n\n## Core Competencies\n${skills.join(' • ')}\n\n${profile.master_cv_text || ''}`;
    const safeFile = `${fullName}_${companyClean}_CV.pdf`.replace(/[^a-zA-Z0-9._-]+/g, '_');

    return {
      application_id: '',
      match_score: 89,
      company_name: job.company_name,
      job_title: job.job_title,
      pdf_filename: safeFile,
      pdf_base64: compileSimplePdfBase64(md),
      cover_letter: `Dear ${companyClean} Hiring Team,\n\nPlease find attached my tailored CV for the ${job.job_title} role.\n\nSincerely,\n${fullName}`,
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

  /** Local Shadow-DOM fallback if chrome.scripting service worker call ever errors */
  function localShadowAttachFallback(pkg, forceAttach) {
    if (!pkg?.pdf_base64) return false;
    const inputs = queryAllDeepLocal('input[type="file"]', document).filter((inp) => {
      if (inp.disabled) return false;
      const meta = (
        (inp.id || '') +
        ' ' +
        (inp.name || '') +
        ' ' +
        (inp.parentElement?.textContent || '')
      ).toLowerCase();
      if (meta.includes('cover letter') && !meta.includes('resume')) return false;
      return true;
    });
    if (inputs.length === 0) return false;
    const target =
      inputs.find((i) => ((i.id || '') + ' ' + (i.parentElement?.textContent || '')).toLowerCase().includes('resume')) ||
      inputs[0];
    const sig = `${pkg.pdf_filename}:${pkg.pdf_base64.length}`;
    if (!forceAttach && target.dataset?.rcAttachedSig === sig) return true;
    const bytes = base64ToUint8Array(pkg.pdf_base64);
    const file = new File([bytes], pkg.pdf_filename || 'RoleCraft_Tailored_CV.pdf', {
      type: 'application/pdf',
      lastModified: Date.now(),
    });
    const dt = new DataTransfer();
    dt.items.add(file);
    target.files = dt.files;
    if (target.dataset) target.dataset.rcAttachedSig = sig;
    target.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    target.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    return true;
  }

  async function executeAttachStep(pkg, opts = {}) {
    if (!pkg || !pkg.pdf_base64 || attachInFlight) return null;
    attachInFlight = true;
    try {
      const isSettingsPage = window.location.pathname.includes('/jobs/application-settings');
      const resp = await chrome.runtime.sendMessage({
        action: 'ROLECRAFT_ATTACH_PDF_MAIN_WORLD',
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
      // Fallback to local shadow-piercing attach
    } finally {
      attachInFlight = false;
    }

    if (localShadowAttachFallback(pkg, Boolean(opts.forceAttach))) {
      return { state: 'attached', filename: pkg.pdf_filename };
    }
    return { state: 'no_modal' };
  }

  function packageSignature(pkg) {
    if (!pkg || !pkg.pdf_base64) return '';
    return `${pkg.pdf_filename || 'cv.pdf'}:${pkg.pdf_base64.length}`;
  }

  async function attachStudioDraftNow(draftPkg, force = true) {
    if (!draftPkg?.pdf_base64) return;
    cachedPackage = draftPkg;
    pdfAttachedSignature = '';
    autoOpenArmed = true;
    autoAdvanceStep1Armed = true;
    statusTone = 'ok';
    statusText = `Uploading "${draftPkg.pdf_filename}" into LinkedIn Easy Apply…`;
    renderWidget();

    const res = await executeAttachStep(draftPkg, {
      autoOpenEasyApply: true,
      autoAdvanceStep1: true,
      forceAttach: force,
    });

    handleDriverResult(draftPkg, res);
  }

  function handleDriverResult(pkg, res) {
    if (!res) return;
    const sig = packageSignature(pkg);

    if (res.state === 'attached' || res.state === 'already_attached') {
      pdfAttachedSignature = sig;
      autoOpenArmed = false;
      autoAdvanceStep1Armed = false;
      chrome.storage.local.remove('rolecraftPendingDraft');
      statusTone = 'ok';
      statusText = `✓ Automatically uploaded "${pkg.pdf_filename}" to LinkedIn! Review & click Next / Submit when ready.`;
      renderWidget();
      return;
    }

    if (res.state === 'clicked_easy_apply') {
      autoOpenArmed = false;
      autoAdvanceStep1Armed = true;
      statusTone = 'ok';
      statusText = `Opened Easy Apply — waiting for Resume step to upload "${pkg.pdf_filename}"…`;
      renderWidget();
      return;
    }

    if (res.state === 'advanced_step_1') {
      autoAdvanceStep1Armed = false;
      statusTone = 'ok';
      statusText = `Advanced past Contact Info — uploading "${pkg.pdf_filename}" on Resume step…`;
      renderWidget();
      return;
    }

    if (res.state === 'modal_waiting_for_resume_step') {
      statusTone = 'ok';
      statusText = `Draft "${pkg.pdf_filename}" armed — as soon as the Resume upload step appears, RoleCraft uploads it automatically!`;
      renderWidget();
    }
  }

  async function runTailorAndAutofill() {
    busy = true;
    pdfAttachedSignature = '';
    statusTone = '';
    statusText = 'Preparing Tailored CV & uploading directly into LinkedIn…';
    renderWidget();

    try {
      await refreshMainWorldJobScrape();
      const job = parseTitleAndCompanyFallback();
      let pkg = null;

      // 1. Check if RoleCraft Studio already generated/downloaded a matching Tailored CV!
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

      // 2. Try local RoleCraft Rust server if running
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

      // 3. Otherwise use latest Studio draft if very recent (< 3 min) OR compile from synced Master CV
      if (!pkg && latest?.pdf_base64 && Date.now() - (latest.stagedAt || 0) < 3 * 60 * 1000) {
        pkg = latest;
      }

      if (!pkg) {
        if (!storedInit?.rolecraftMasterProfile?.master_cv_text && !storedInit?.rolecraftMasterProfile?.full_name) {
          throw new Error(
            'Open RoleCraft Browser Studio once to sync your Master CV (or generate a Tailored CV there first)!',
          );
        }
        pkg = buildLocalPackageFromStoredProfile(storedInit.rolecraftMasterProfile, job);
      }

      cachedPackage = pkg;
      autoOpenArmed = true;
      autoAdvanceStep1Armed = true;

      const res = await executeAttachStep(pkg, {
        autoOpenEasyApply: true,
        autoAdvanceStep1: true,
        forceAttach: true,
      });

      if (res?.state === 'no_modal') {
        statusTone = 'err';
        statusText =
          'Click LinkedIn\'s "Easy Apply" button (or navigate to the Resume step) and RoleCraft will automatically upload ' +
          pkg.pdf_filename +
          '!';
      } else {
        handleDriverResult(pkg, res);
      }
    } catch (err) {
      statusTone = 'err';
      statusText = err instanceof Error ? err.message : 'Auto-upload failed.';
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

  // Continuous Shadow-DOM-aware poller (essential because MutationObserver on document never sees #interop-outlet.shadowRoot!)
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
      // Reset signature when modal closes so reopening Easy Apply on the next role attaches cleanly
      if (pdfAttachedSignature) {
        pdfAttachedSignature = '';
      }
      return;
    }

    const sig = packageSignature(activePkg);
    if (pdfAttachedSignature === sig && !autoOpenArmed) {
      return;
    }

    const res = await executeAttachStep(activePkg, {
      autoOpenEasyApply: autoOpenArmed,
      autoAdvanceStep1: autoAdvanceStep1Armed,
      forceAttach: false,
    });
    handleDriverResult(activePkg, res);
  }, 750);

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
            ? `Uploading "${pending.pdf_filename}" into your LinkedIn Saved Resumes…`
            : `Staged "${pending.pdf_filename}" from RoleCraft — opening Easy Apply & uploading automatically…`;
          renderWidget();
          void executeAttachStep(pending, {
            autoOpenEasyApply: autoOpenArmed,
            autoAdvanceStep1: autoAdvanceStep1Armed,
            forceAttach: true,
          }).then((r) => handleDriverResult(pending, r));
          return;
        }
      } else if (studioLatestDraft?.pdf_base64 && Date.now() - (studioLatestDraft.stagedAt || 0) < 30 * 60 * 1000) {
        cachedPackage = studioLatestDraft;
        statusTone = 'ok';
        statusText = `Ready to auto-upload "${studioLatestDraft.pdf_filename}" whenever Easy Apply opens!`;
      }

      renderWidget();
    });
  }

  // Real-time cross-tab sync: if user generates OR downloads a Tailored CV in RoleCraft tab while LinkedIn is open!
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
        statusText = `Synced new draft "${newDraft.pdf_filename}" from RoleCraft — auto-uploading to LinkedIn!`;
        renderWidget();

        if (hasVisibleEasyApplyModalLocal() || window.location.pathname.includes('/jobs/application-settings')) {
          void executeAttachStep(newDraft, {
            autoOpenEasyApply: false,
            autoAdvanceStep1: true,
            forceAttach: true,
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
            <span>RoleCraft LinkedIn Copilot v0.3</span>
          </div>
          <button id="rc-min-btn" class="rc-ext-min-btn" type="button">—</button>
        </div>
        <div class="rc-ext-body">
          <div class="rc-ext-role" title="${activeJob.job_title} · ${activeJob.company_name}">
            ${activeJob.job_title} · ${activeJob.company_name}
          </div>

          ${
            studioLatestDraft?.pdf_base64
              ? `
            <button id="rc-upload-studio-btn" class="rc-ext-btn rc-ext-btn-primary" type="button" title="Immediately upload ${studioLatestDraft.pdf_filename} from RoleCraft Studio into LinkedIn">
              📎 Upload Studio CV (${studioLatestDraft.pdf_filename.slice(0, 26)}${studioLatestDraft.pdf_filename.length > 26 ? '…' : ''})
            </button>
          `
              : ''
          }

          ${
            !isSettingsPage
              ? `
            <button id="rc-tailor-fill-btn" class="rc-ext-btn ${studioLatestDraft?.pdf_base64 ? 'rc-ext-btn-secondary' : 'rc-ext-btn-primary'}" type="button" ${busy ? 'disabled' : ''}>
              ${busy ? 'Tailoring & Uploading…' : '⚡ Tailor CV & Auto-Upload to LinkedIn'}
            </button>
          `
              : ''
          }

          ${
            activePkg
              ? `
            <div class="rc-ext-row">
              <button id="rc-fill-step-btn" class="rc-ext-btn rc-ext-btn-secondary" type="button" title="Force-upload ${activePkg.pdf_filename} into the open Resume step right now">
                Upload CV Now
              </button>
              <button id="rc-dl-pdf-btn" class="rc-ext-btn rc-ext-btn-secondary" type="button">
                Save CV .PDF
              </button>
            </div>
            ${
              !isSettingsPage
                ? `
              <button id="rc-sync-resumes-btn" class="rc-ext-btn rc-ext-btn-success" type="button" title="Upload ${activePkg.pdf_filename} permanently into your LinkedIn Job Application Settings">
                ✓ Save Draft to My LinkedIn Resumes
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

    const studioBtn = document.getElementById('rc-upload-studio-btn');
    if (studioBtn) {
      studioBtn.onclick = () => {
        void attachStudioDraftNow(studioLatestDraft, true);
      };
    }

    const tailorBtn = document.getElementById('rc-tailor-fill-btn');
    if (tailorBtn) tailorBtn.onclick = runTailorAndAutofill;

    const stepBtn = document.getElementById('rc-fill-step-btn');
    if (stepBtn) {
      stepBtn.onclick = () => {
        if (!activePkg) return;
        void attachStudioDraftNow(activePkg, true);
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
        runTailorAndAutofill().then(() => sendResponse({ ok: true }));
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
