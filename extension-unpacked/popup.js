const LIVE_STUDIO_URL = 'https://alexandervartsos.github.io/rolecraft-app/';
const LOCAL_DAEMON_CANDIDATES = ['http://127.0.0.1:8080', 'http://127.0.0.1:8081'];

const chk = document.getElementById('handsfree-chk');
const autoSubmitChk = document.getElementById('autosubmit-chk');
const companyBtn = document.getElementById('company-autofill-btn');
const licenseConnEl = document.getElementById('license-conn');
const unlockLicenseBtn = document.getElementById('unlock-license-btn');

async function probePopupDaemonLicense() {
  for (const base of LOCAL_DAEMON_CANDIDATES) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 1400);
      const resp = await fetch(`${base}/api/auth/status`, { signal: ctrl.signal });
      clearTimeout(timer);
      if (resp.ok) {
        const status = await resp.json();
        chrome.storage.local.set({
          rolecraftLicenseStatus: { ...status, daemonBaseUrl: base, syncedAt: Date.now() },
        });
        return { base, status };
      }
    } catch {
      // Try next candidate
    }
  }
  return {
    base: null,
    status: {
      enforced: false,
      authenticated: true,
      licensed_for_tailoring: true,
      status_code: 'web_studio_unlocked',
      user: { plan: 'lifetime', plan_label: 'Web Studio Active', email: '' },
    },
  };
}

chrome.storage.local.get(
  [
    'rolecraftMasterProfile',
    'rolecraftStudioUrl',
    'rolecraftHandsFreeEasyApplyV121',
    'rolecraftAutoSubmitEasyApply',
  ],
  async (res) => {
    const connEl = document.getElementById('conn');
    const prof = res?.rolecraftMasterProfile;
    const handsFree = res?.rolecraftHandsFreeEasyApplyV121 === true;
    const autoSubmit = res?.rolecraftAutoSubmitEasyApply !== false;
    chk.checked = handsFree;
    if (autoSubmitChk) autoSubmitChk.checked = autoSubmit;

    if (prof && (prof.full_name || prof.master_cv_text)) {
      connEl.className = 'pill ok';
      connEl.textContent = `✓ Master CV Synced: ${prof.full_name || 'Ready'}`;
    } else {
      connEl.className = 'pill warn';
      connEl.textContent = 'Open RoleCraft Studio once to sync your Master CV';
    }

    const { base, status } = await probePopupDaemonLicense();
    const targetStudioBase = base || res?.rolecraftStudioUrl || LIVE_STUDIO_URL;

    if (licenseConnEl) {
      if (status?.licensed_for_tailoring) {
        licenseConnEl.className = 'pill ok';
        if (base) {
          const planLabel = status.user?.plan_label || '7-Day Free Trial';
          licenseConnEl.textContent = `✓ Licensed (${planLabel}) · ${status.user?.email || 'Local Engine Ready'}`;
        } else {
          licenseConnEl.textContent = '✓ Web Studio Active · Auto-Apply & CV Tailoring Ready';
        }
        if (unlockLicenseBtn) unlockLicenseBtn.style.display = 'none';
      } else if (base && status) {
        licenseConnEl.className = 'pill warn';
        licenseConnEl.textContent = `🔐 Local Engine Online · Sign In Required (Free ATS Score Only)`;
        if (unlockLicenseBtn) {
          unlockLicenseBtn.style.display = 'block';
          unlockLicenseBtn.textContent = '🔐 Sign In (Google / Apple / LinkedIn) · Free Trial';
          unlockLicenseBtn.onclick = () => {
            chrome.tabs.create({ url: `${base}/?open_license=1` });
          };
        }
      }
    }

    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const tabUrl = String(tab?.url || '');
      if (/(?:^|\.)linkedin\.com/i.test(tabUrl)) {
        if (companyBtn) companyBtn.style.display = 'none';
      }
      const toggleTabBtn = document.getElementById('toggle-tab-paused-btn');
      if (toggleTabBtn && tab?.id && /^https?:\/\//i.test(tabUrl)) {
        let isTabPaused = false;
        const syncToggleBtnUi = () => {
          toggleTabBtn.classList.toggle('is-paused', isTabPaused);
          toggleTabBtn.textContent = isTabPaused
            ? '⏻ Turn RoleCraft Back ON (This Tab)'
            : '⏻ Turn Off RoleCraft on This Tab';
        };
        try {
          const resp = await chrome.tabs.sendMessage(tab.id, { action: 'ROLECRAFT_GET_TAB_PAUSED' });
          isTabPaused = Boolean(resp?.paused);
        } catch {
          isTabPaused = false;
        }
        syncToggleBtnUi();
        toggleTabBtn.onclick = async () => {
          const nextPaused = !isTabPaused;
          try {
            const resp = await chrome.tabs.sendMessage(tab.id, {
              action: 'ROLECRAFT_SET_TAB_PAUSED',
              paused: nextPaused,
            });
            isTabPaused = resp?.ok ? Boolean(resp.paused) : nextPaused;
          } catch {
            isTabPaused = nextPaused;
          }
          syncToggleBtnUi();
        };
      } else if (toggleTabBtn) {
        toggleTabBtn.style.display = 'none';
      }
    } catch {
      // Ignore
    }

    document.getElementById('open-studio-btn').onclick = () => {
      chrome.tabs.create({ url: targetStudioBase });
    };
  },
);

chk.onchange = () => {
  chrome.storage.local.set({ rolecraftHandsFreeEasyApplyV121: chk.checked });
};

if (autoSubmitChk) {
  autoSubmitChk.onchange = () => {
    chrome.storage.local.set({ rolecraftAutoSubmitEasyApply: autoSubmitChk.checked });
  };
}

async function ensureCompanyScriptAndSend(tab, action) {
  if (!tab?.id) return;
  const tabUrl = String(tab.url || '');
  const isLinkedIn = /(?:^|\.)linkedin\.com/i.test(tabUrl);
  if (!isLinkedIn && /^https?:\/\//i.test(tabUrl)) {
    try {
      await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: ['content.css'] });
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['career_site.js'] });
    } catch {
      // Script may already be active
    }
  }
  chrome.tabs.sendMessage(tab.id, { action });
  window.close();
}

const openSidePanelBtn = document.getElementById('open-sidepanel-btn');
if (openSidePanelBtn) {
  openSidePanelBtn.onclick = async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (chrome.sidePanel?.open && tab?.windowId) {
        await chrome.sidePanel.open({ windowId: tab.windowId });
        window.close();
        return;
      }
    } catch {
      // Fallback to opening sidepanel.html in a tab if browser doesn't support sidePanel API
    }
    chrome.tabs.create({ url: chrome.runtime.getURL('sidepanel.html') });
    window.close();
  };
}

const previewCvBtn = document.getElementById('preview-cv-btn');
if (previewCvBtn) {
  previewCvBtn.onclick = async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    await ensureCompanyScriptAndSend(tab, 'ROLECRAFT_PREVIEW_TAILORED_CV');
  };
}

if (companyBtn) {
  companyBtn.onclick = async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    await ensureCompanyScriptAndSend(tab, 'ROLECRAFT_ACTIVATE_COMPANY_WIDGET');
  };
}

document.getElementById('create-new-cv-btn').onclick = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await ensureCompanyScriptAndSend(tab, 'ROLECRAFT_CREATE_NEW_TAILORED_CV');
};

document.getElementById('autofill-btn').onclick = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await ensureCompanyScriptAndSend(tab, 'ROLECRAFT_TRIGGER_AUTOFILL');
};
