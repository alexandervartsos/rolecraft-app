const LIVE_STUDIO_URL = 'https://alexandervartsos.github.io/rolecraft-app/';

const chk = document.getElementById('handsfree-chk');
const autoSubmitChk = document.getElementById('autosubmit-chk');

chrome.storage.local.get(
  [
    'rolecraftMasterProfile',
    'rolecraftStudioUrl',
    'rolecraftHandsFreeEasyApplyV121',
    'rolecraftAutoSubmitEasyApply',
  ],
  (res) => {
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

document.getElementById('create-new-cv-btn').onclick = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) {
    chrome.tabs.sendMessage(tab.id, { action: 'ROLECRAFT_CREATE_NEW_TAILORED_CV' });
    window.close();
  }
};

document.getElementById('autofill-btn').onclick = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) {
    chrome.tabs.sendMessage(tab.id, { action: 'ROLECRAFT_TRIGGER_AUTOFILL' });
    window.close();
  }
};
