(() => {
  const SERVER_BASE = 'http://127.0.0.1:8080';
  let minimized = false;
  let busy = false;
  let statusTone = '';
  let statusText = 'Open any LinkedIn job & click Tailor & Auto-Attach.';
  let cachedPackage = null;
  let lastJobKey = '';
  let pdfAttachedForCurrentModal = false;
  let autoAdvanceArmed = false;

  function extractJobIdFromHref(href) {
    const viewM = String(href || '').match(/\/jobs\/view\/(?:[^/?#]*?-)?(\d{7,15})/);
    if (viewM && viewM[1]) return viewM[1];
    const curM = String(href || '').match(/[?&]currentJobId=(\d{7,15})/);
    if (curM && curM[1]) return curM[1];
    return '';
  }

  function scrapeActiveLinkedInJob() {
    if (window.location.pathname.includes('/jobs/application-settings')) {
      return {
        job_title: 'LinkedIn Saved Resumes',
        company_name: 'Job Application Settings',
        location: 'LinkedIn Account',
        job_url: window.location.href.split('?')[0],
        job_description: '',
      };
    }

    const titleEl =
      document.querySelector('.job-details-jobs-unified-top-card__job-title') ||
      document.querySelector('.jobs-unified-top-card__job-title') ||
      document.querySelector('.top-card-layout__title') ||
      document.querySelector('h1');

    const companyEl =
      document.querySelector('.job-details-jobs-unified-top-card__company-name') ||
      document.querySelector('.jobs-unified-top-card__company-name') ||
      document.querySelector('.topcard__org-name-link');

    const locEl =
      document.querySelector('.job-details-jobs-unified-top-card__primary-description-container') ||
      document.querySelector('.jobs-unified-top-card__bullet') ||
      document.querySelector('.topcard__flavor--bullet');

    const descEl =
      document.querySelector('#job-details') ||
      document.querySelector('.jobs-description__content') ||
      document.querySelector('.description__text');

    const jobTitle = (titleEl?.textContent || '').replace(/\s+/g, ' ').trim() || 'LinkedIn Role';
    const companyName = (companyEl?.textContent || '').replace(/\s+/g, ' ').trim() || 'Hiring Company';
    const location = (locEl?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 100);
    const jobDescription = (descEl?.innerText || descEl?.textContent || '').trim();

    return {
      job_title: jobTitle,
      company_name: companyName,
      location,
      job_url: window.location.href.split('?')[0],
      job_description: jobDescription || `${jobTitle} at ${companyName} (${location})`,
    };
  }

  function getEasyApplyModal() {
    return (
      document.querySelector('.jobs-easy-apply-modal') ||
      document.querySelector('[data-test-modal-id="easy-apply-modal"]') ||
      document.querySelector('.artdeco-modal[role="dialog"]')
    );
  }

  function findEasyApplyLaunchButton() {
    const candidates = Array.from(
      document.querySelectorAll(
        'button.jobs-apply-button, .jobs-apply-button--top-card button, button[aria-label*="Easy Apply"]',
      ),
    );
    return (
      candidates.find((btn) => {
        if (btn.disabled) return false;
        const txt = ((btn.textContent || '') + ' ' + (btn.getAttribute('aria-label') || '')).toLowerCase();
        return txt.includes('easy apply');
      }) || null
    );
  }

  function collectModalQuestions(modal) {
    if (!modal) return [];
    const labels = Array.from(modal.querySelectorAll('label, legend, .fb-dash-form-element__label'));
    const out = [];
    for (const lbl of labels) {
      const text = (lbl.textContent || '').replace(/\s+/g, ' ').replace(/\*/g, '').trim();
      if (text.length >= 4 && text.length <= 200 && !out.includes(text)) {
        out.push(text);
      }
    }
    return out.slice(0, 12);
  }

  function setNativeValue(el, value) {
    if (!el || value === undefined || value === null || value === '') return false;
    const proto =
      el instanceof HTMLTextAreaElement
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    if (descriptor && descriptor.set) {
      descriptor.set.call(el, value);
    } else {
      el.value = value;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
    return true;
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

  /** Lightweight pure-JS PDF 1.4 compiler for standalone in-LinkedIn tailoring when rolecraft.exe is offline */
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

  function attachPdfToFileInput(scopeRoot, pkg) {
    if (!pkg || !pkg.pdf_base64) return false;
    const fileInputs = Array.from((scopeRoot || document).querySelectorAll('input[type="file"]'));
    for (const fileInput of fileInputs) {
      const accept = (fileInput.getAttribute('accept') || '').toLowerCase();
      if (!accept || accept.includes('pdf') || accept.includes('doc')) {
        try {
          const pdfBytes = base64ToUint8Array(pkg.pdf_base64);
          const file = new File([pdfBytes], pkg.pdf_filename || 'RoleCraft_Tailored_CV.pdf', {
            type: 'application/pdf',
            lastModified: Date.now(),
          });
          const dt = new DataTransfer();
          dt.items.add(file);
          fileInput.files = dt.files;
          fileInput.dispatchEvent(new Event('input', { bubbles: true }));
          fileInput.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        } catch (err) {
          console.warn('RoleCraft file attach warning:', err);
        }
      }
    }
    return false;
  }

  function applyPackageToDom(pkg, opts = { attachPdf: true }) {
    if (!pkg) return { attachedPdf: false, filledCount: 0 };
    const modal = getEasyApplyModal() || document;
    let attachedPdf = false;
    let filledCount = 0;

    if (opts.attachPdf) {
      attachedPdf = attachPdfToFileInput(modal, pkg);
      if (attachedPdf) {
        pdfAttachedForCurrentModal = true;
      }
    }

    const fields = pkg.fields || {};
    const controls = Array.from(
      modal.querySelectorAll(
        'input:not([type="hidden"]):not([type="file"]):not([type="checkbox"]):not([type="radio"]), textarea',
      ),
    );

    for (const ctrl of controls) {
      if (ctrl.disabled || ctrl.readOnly) continue;
      const id = ctrl.id || '';
      const labelEl = id ? modal.querySelector(`label[for="${CSS.escape(id)}"]`) : ctrl.closest('label');
      const labelText = (
        (labelEl?.textContent || '') +
        ' ' +
        (ctrl.getAttribute('aria-label') || '') +
        ' ' +
        (ctrl.getAttribute('placeholder') || '')
      )
        .replace(/\s+/g, ' ')
        .toLowerCase();

      if (ctrl.tagName === 'TEXTAREA' && (labelText.includes('cover letter') || labelText.includes('summary'))) {
        if (pkg.cover_letter && setNativeValue(ctrl, pkg.cover_letter)) filledCount++;
        continue;
      }

      const matchedQa = (pkg.question_answers || []).find((qa) => {
        const qLower = String(qa.question || '').toLowerCase().slice(0, 36);
        return qLower.length > 5 && labelText.includes(qLower);
      });
      if (matchedQa && (!ctrl.value || ctrl.tagName === 'TEXTAREA')) {
        if (setNativeValue(ctrl, matchedQa.answer)) filledCount++;
        continue;
      }

      if (ctrl.value && ctrl.value.trim().length > 0) continue;

      if (labelText.includes('first name')) {
        if (setNativeValue(ctrl, fields.first_name)) filledCount++;
      } else if (labelText.includes('last name')) {
        if (setNativeValue(ctrl, fields.last_name)) filledCount++;
      } else if (labelText.includes('full name') || labelText === ' name ') {
        if (setNativeValue(ctrl, fields.full_name)) filledCount++;
      } else if (labelText.includes('email')) {
        if (setNativeValue(ctrl, fields.email)) filledCount++;
      } else if (labelText.includes('phone') || labelText.includes('mobile')) {
        if (setNativeValue(ctrl, fields.phone)) filledCount++;
      } else if (labelText.includes('city') || labelText.includes('location')) {
        if (setNativeValue(ctrl, fields.location)) filledCount++;
      } else if (labelText.includes('linkedin')) {
        if (setNativeValue(ctrl, fields.linkedin)) filledCount++;
      } else if (labelText.includes('github')) {
        if (setNativeValue(ctrl, fields.github)) filledCount++;
      } else if (labelText.includes('portfolio') || labelText.includes('website')) {
        if (setNativeValue(ctrl, fields.portfolio || fields.website)) filledCount++;
      } else if (labelText.includes('salary') || labelText.includes('compensation')) {
        if (setNativeValue(ctrl, fields.salary_expectations)) filledCount++;
      } else if (labelText.includes('notice') || labelText.includes('start date')) {
        if (setNativeValue(ctrl, fields.notice_period)) filledCount++;
      } else if (labelText.includes('years of experience')) {
        const digits = String(fields.years_of_experience || '').match(/\d+/);
        if (setNativeValue(ctrl, digits ? digits[0] : fields.years_of_experience)) filledCount++;
      }
    }

    const selects = Array.from(modal.querySelectorAll('select'));
    const needsSponsorship = /require.*sponsorship|need.*visa/i.test(fields.work_authorization || '');
    for (const sel of selects) {
      if (sel.disabled || (sel.value && sel.selectedIndex > 0)) continue;
      const id = sel.id || '';
      const labelEl = id ? modal.querySelector(`label[for="${CSS.escape(id)}"]`) : sel.closest('label');
      const labelText = ((labelEl?.textContent || '') + ' ' + (sel.getAttribute('aria-label') || ''))
        .replace(/\s+/g, ' ')
        .toLowerCase();

      const options = Array.from(sel.options);
      let targetVal = null;

      if (labelText.includes('authorized') || labelText.includes('legally') || labelText.includes('right to work')) {
        const yesOpt = options.find((o) => /^yes\b/i.test(o.text.trim()));
        if (yesOpt && !needsSponsorship) targetVal = yesOpt.value;
      } else if (labelText.includes('sponsorship') || labelText.includes('visa')) {
        const desired = needsSponsorship ? /^yes\b/i : /^no\b/i;
        const matchOpt = options.find((o) => desired.test(o.text.trim()));
        if (matchOpt) targetVal = matchOpt.value;
      }

      if (targetVal !== null) {
        sel.value = targetVal;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        filledCount++;
      }
    }

    return { attachedPdf, filledCount };
  }

  function buildLocalPackageFromStoredProfile(profile, job) {
    const fullName = profile.full_name || 'Candidate';
    const nameParts = fullName.trim().split(/\s+/);
    const firstName = nameParts[0] || '';
    const lastName = nameParts.slice(1).join(' ') || '';
    const skills = Array.isArray(profile.core_skills) ? profile.core_skills : [];
    const topSkills = skills.slice(0, 6).join(', ');
    const execSummary = `${job.job_title} bringing verified experience across ${topSkills || 'core delivery'} tailored for ${job.company_name}.`;
    const contacts = [profile.location, profile.email, profile.phone, profile.links?.linkedin, profile.links?.github]
      .filter(Boolean)
      .join(' • ');
    const md = `# ${fullName}\n**${job.job_title}**\n${contacts}\n\n## Executive Summary\n${execSummary}\n\n## Core Competencies\n${skills.join(' • ')}\n\n${profile.master_cv_text || ''}`;
    const safeFile = `${fullName}_${job.company_name}_CV.pdf`.replace(/[^a-zA-Z0-9._-]+/g, '_');

    return {
      application_id: '',
      match_score: 88,
      pdf_filename: safeFile,
      pdf_base64: compileSimplePdfBase64(md),
      cover_letter: `Dear ${job.company_name} Hiring Team,\n\nPlease find attached my tailored CV for the ${job.job_title} role.\n\nSincerely,\n${fullName}`,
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

  async function runTailorAndAutofill() {
    busy = true;
    pdfAttachedForCurrentModal = false;
    statusTone = '';
    statusText = 'Tailoring Master CV & attaching PDF directly to LinkedIn…';
    renderWidget();

    try {
      const job = scrapeActiveLinkedInJob();
      const modal = getEasyApplyModal();
      const formQuestions = collectModalQuestions(modal);
      let pkg = null;

      // 1. Try local RoleCraft server if running (fast 800ms timeout)
      try {
        const controller = new AbortController();
        const t = window.setTimeout(() => controller.abort(), 900);
        const resp = await fetch(`${SERVER_BASE}/api/extension/prepare-easy-apply`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...job, form_questions: formQuestions }),
          signal: controller.signal,
        });
        window.clearTimeout(t);
        if (resp.ok) {
          pkg = await resp.json();
        }
      } catch {
        // Fall through to synced Browser Studio Master Profile in chrome.storage.local
      }

      // 2. Fallback to synced Browser Studio Master Profile (zero local server required!)
      if (!pkg) {
        const stored = await new Promise((resolve) =>
          chrome.storage.local.get(['rolecraftMasterProfile'], resolve),
        );
        if (!stored?.rolecraftMasterProfile?.master_cv_text && !stored?.rolecraftMasterProfile?.full_name) {
          throw new Error(
            'Open RoleCraft Browser Studio once to sync your Master CV, then click Tailor & Auto-Attach!',
          );
        }
        pkg = buildLocalPackageFromStoredProfile(stored.rolecraftMasterProfile, job);
      }

      cachedPackage = pkg;
      lastJobKey = job.job_url;

      // Open Easy Apply modal automatically if not yet open
      if (!getEasyApplyModal()) {
        const launchBtn = findEasyApplyLaunchButton();
        if (launchBtn) {
          autoAdvanceArmed = true;
          launchBtn.click();
          statusTone = 'ok';
          statusText = `Opening Easy Apply & auto-attaching ${pkg.pdf_filename}…`;
          renderWidget();
          return;
        }
      }

      const { attachedPdf, filledCount } = applyPackageToDom(pkg, { attachPdf: true });
      statusTone = 'ok';
      statusText = attachedPdf
        ? `✓ Attached ${pkg.pdf_filename} directly to LinkedIn! (${filledCount} field(s) filled)`
        : `Draft ready (${pkg.pdf_filename}) — advance to the Resume step and RoleCraft will attach it automatically!`;
    } catch (err) {
      statusTone = 'err';
      statusText = err instanceof Error ? err.message : 'Auto-attach failed.';
    } finally {
      busy = false;
      renderWidget();
    }
  }

  function syncCachedDraftToSavedResumes() {
    if (!cachedPackage) return;
    chrome.storage.local.set(
      {
        rolecraftPendingDraft: {
          ...cachedPackage,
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

  // Watch LinkedIn Easy Apply modal steps & automatically inject PDF as soon as <input type="file"> appears!
  let stepAdvanceInFlight = false;
  const modalObserver = new MutationObserver(() => {
    if (!cachedPackage) return;
    const modal = getEasyApplyModal();
    if (!modal) {
      pdfAttachedForCurrentModal = false;
      return;
    }

    const { attachedPdf, filledCount } = applyPackageToDom(cachedPackage, {
      attachPdf: !pdfAttachedForCurrentModal,
    });

    if (attachedPdf) {
      autoAdvanceArmed = false;
      statusTone = 'ok';
      statusText = `✓ Automatically attached "${cachedPackage.pdf_filename}" into LinkedIn Easy Apply! Review & click Submit when ready.`;
      renderWidget();
      return;
    }

    // If launched via RoleCraft Auto-Attach and Step 1 is Contact Info (no file input yet), advance once to Step 2 (Resume)
    if (autoAdvanceArmed && !pdfAttachedForCurrentModal && !stepAdvanceInFlight) {
      const nextBtn =
        modal.querySelector('button[aria-label*="Continue to next step"]') ||
        Array.from(modal.querySelectorAll('button')).find((b) => /^next$/i.test((b.textContent || '').trim()));
      if (nextBtn && !nextBtn.disabled) {
        stepAdvanceInFlight = true;
        autoAdvanceArmed = false;
        window.setTimeout(() => {
          nextBtn.click();
          stepAdvanceInFlight = false;
        }, 420);
      }
    } else if (filledCount > 0) {
      renderWidget();
    }
  });

  modalObserver.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });

  // Check for pending auto-attach draft staged from RoleCraft Web App (?rc_auto_attach=1 or ?rc_sync_cv=1)
  function checkPendingStagedDraft() {
    const params = new URLSearchParams(window.location.search);
    const wantsAutoAttach = params.get('rc_auto_attach') === '1';
    const wantsSyncResumes =
      params.get('rc_sync_cv') === '1' ||
      window.location.pathname.includes('/jobs/application-settings');

    chrome.storage.local.get(['rolecraftPendingDraft'], (res) => {
      const pending = res?.rolecraftPendingDraft;
      if (!pending || !pending.pdf_base64) return;
      const ageMs = Date.now() - (pending.stagedAt || 0);
      if (ageMs > 15 * 60 * 1000) return;

      const currentId = extractJobIdFromHref(window.location.href);
      const targetId = pending.job_id || extractJobIdFromHref(pending.job_url || '');
      if (!wantsAutoAttach && !wantsSyncResumes && currentId && targetId && currentId !== targetId) {
        return;
      }

      cachedPackage = pending;
      lastJobKey = window.location.href.split('?')[0];
      minimized = false;

      // Mode B: Upload directly into LinkedIn Job Application Settings (Saved Resumes)
      if (window.location.pathname.includes('/jobs/application-settings')) {
        statusTone = '';
        statusText = `Uploading "${pending.pdf_filename}" into your LinkedIn Saved Resumes…`;
        renderWidget();

        let attempts = 0;
        const timer = window.setInterval(() => {
          attempts++;
          if (attachPdfToFileInput(document, pending)) {
            window.clearInterval(timer);
            chrome.storage.local.remove('rolecraftPendingDraft');
            statusTone = 'ok';
            statusText = `✓ Automatically added "${pending.pdf_filename}" to your LinkedIn Saved Resumes!`;
            renderWidget();
          } else if (attempts >= 26) {
            window.clearInterval(timer);
            statusTone = 'err';
            statusText = `Click "Upload resume" on this page or click Attach Now below to inject ${pending.pdf_filename}.`;
            renderWidget();
          }
        }, 300);
        return;
      }

      // Mode A: Auto-open Easy Apply & inject newly drafted CV PDF on the job posting page
      if (wantsAutoAttach || pending.autoOpenEasyApply) {
        statusTone = '';
        statusText = `Draft ready (${pending.pdf_filename}) — launching Easy Apply & attaching automatically…`;
        renderWidget();

        let attempts = 0;
        const pollTimer = window.setInterval(() => {
          attempts++;
          if (getEasyApplyModal()) {
            window.clearInterval(pollTimer);
            chrome.storage.local.remove('rolecraftPendingDraft');
            autoAdvanceArmed = true;
            const { attachedPdf } = applyPackageToDom(pending, { attachPdf: true });
            if (attachedPdf) {
              autoAdvanceArmed = false;
              statusTone = 'ok';
              statusText = `✓ Automatically attached "${pending.pdf_filename}" to LinkedIn Easy Apply!`;
              renderWidget();
            }
            return;
          }

          const easyBtn = findEasyApplyLaunchButton();
          if (easyBtn) {
            window.clearInterval(pollTimer);
            chrome.storage.local.remove('rolecraftPendingDraft');
            pdfAttachedForCurrentModal = false;
            autoAdvanceArmed = true;
            easyBtn.click();
            statusTone = 'ok';
            statusText = `✓ Opened Easy Apply — auto-attaching "${pending.pdf_filename}"…`;
            renderWidget();
            return;
          }

          if (attempts >= 24) {
            window.clearInterval(pollTimer);
            chrome.storage.local.remove('rolecraftPendingDraft');
            statusTone = 'err';
            statusText =
              'This role uses an External Company Portal (no Easy Apply button). Click "Save to LinkedIn Resumes" or "Save CV .PDF" below!';
            renderWidget();
          }
        }, 320);
      } else {
        statusTone = 'ok';
        statusText = `Staged draft ready: ${pending.pdf_filename}. Open Easy Apply and RoleCraft will attach it automatically!`;
        renderWidget();
      }
    });
  }

  function renderWidget() {
    let root = document.getElementById('rolecraft-ext-root');
    if (!root) {
      root = document.createElement('div');
      root.id = 'rolecraft-ext-root';
      document.body.appendChild(root);
    }

    if (minimized) {
      root.innerHTML = `
        <button id="rc-expand-btn" class="rc-ext-pill-collapsed" type="button">
          <span class="rc-ext-badge">RC</span>
          <span>RoleCraft Auto-Attach</span>
        </button>
      `;
      document.getElementById('rc-expand-btn').onclick = () => {
        minimized = false;
        renderWidget();
      };
      return;
    }

    const activeJob = scrapeActiveLinkedInJob();
    const isSettingsPage = window.location.pathname.includes('/jobs/application-settings');

    root.innerHTML = `
      <div class="rc-ext-card">
        <div class="rc-ext-header">
          <div class="rc-ext-brand">
            <span class="rc-ext-badge">RC</span>
            <span>RoleCraft LinkedIn Copilot</span>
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
              ${busy ? 'Tailoring & Attaching…' : '⚡ Tailor CV & Auto-Attach to LinkedIn'}
            </button>
          `
              : ''
          }

          ${
            cachedPackage
              ? `
            <div class="rc-ext-row">
              <button id="rc-fill-step-btn" class="rc-ext-btn rc-ext-btn-secondary" type="button" title="Inject ${cachedPackage.pdf_filename} into any visible file input on this page">
                Attach CV Now
              </button>
              <button id="rc-dl-pdf-btn" class="rc-ext-btn rc-ext-btn-secondary" type="button">
                Save CV .PDF
              </button>
            </div>
            ${
              !isSettingsPage
                ? `
              <button id="rc-sync-resumes-btn" class="rc-ext-btn rc-ext-btn-success" type="button" title="Upload ${cachedPackage.pdf_filename} permanently into your LinkedIn Job Application Settings">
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

    const tailorBtn = document.getElementById('rc-tailor-fill-btn');
    if (tailorBtn) tailorBtn.onclick = runTailorAndAutofill;

    const stepBtn = document.getElementById('rc-fill-step-btn');
    if (stepBtn) {
      stepBtn.onclick = () => {
        pdfAttachedForCurrentModal = false;
        const { attachedPdf, filledCount } = applyPackageToDom(cachedPackage, { attachPdf: true });
        statusTone = attachedPdf ? 'ok' : '';
        statusText = attachedPdf
          ? `✓ Attached "${cachedPackage.pdf_filename}"! (${filledCount} field(s) filled)`
          : `Filled ${filledCount} field(s) — navigate to the Resume upload step and click Attach CV Now.`;
        renderWidget();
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
      pdfAttachedForCurrentModal = false;
      renderWidget();
      checkPendingStagedDraft();
    }
  }, 1400);

  renderWidget();
  checkPendingStagedDraft();
})();
