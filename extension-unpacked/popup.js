const LIVE_STUDIO_URL = 'https://alexandervartsos.github.io/rolecraft-app/';

chrome.storage.local.get(['rolecraftMasterProfile', 'rolecraftStudioUrl'], (res) => {
  const connEl = document.getElementById('conn');
  const prof = res?.rolecraftMasterProfile;
  if (prof && (prof.full_name || prof.master_cv_text)) {
    connEl.className = 'pill ok';
    connEl.textContent = `✓ Master CV Synced: ${prof.full_name || 'Ready'} (Auto-Tailor ON)`;
  } else {
    connEl.className = 'pill warn';
    connEl.textContent = 'Open RoleCraft Browser Studio once to sync your Master CV';
  }

  document.getElementById('open-studio-btn').onclick = () => {
    chrome.tabs.create({ url: res?.rolecraftStudioUrl || LIVE_STUDIO_URL });
  };
});

document.getElementById('autofill-btn').onclick = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) {
    chrome.tabs.sendMessage(tab.id, { action: 'ROLECRAFT_TRIGGER_AUTOFILL' });
    window.close();
  }
};
