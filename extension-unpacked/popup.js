const LIVE_STUDIO_URL = 'https://alexandervartsos.github.io/rolecraft-app/';

const chk = document.getElementById('handsfree-chk');
const autoSubmitChk = document.getElementById('autosubmit-chk');
const companyBtn = document.getElementById('company-autofill-btn');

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
      connEl.textContent = 'Open RoleCraft Browser Studio once to sync your Master CV';
    }

    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const tabUrl = String(tab?.url || '');
      if (/(?:^|\.)linkedin\.com/i.test(tabUrl)) {
        if (companyBtn) companyBtn.style.display = 'none';
      }
    } catch {
      // Ignore
    }

    document.getElementById('open-studio-btn').onclick = () => {
      chrome.tabs.create({ url: res?.rolecraftStudioUrl || LIVE_STUDIO_URL });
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
