const LIVE_STUDIO_URL = 'https://alexandervartsos.github.io/rolecraft-app/';

chrome.storage.local.get(['rolecraftMasterProfile', 'rolecraftStudioUrl'], (res) => {
  const connEl = document.getElementById('conn');
  const prof = res?.rolecraftMasterProfile;
  if (prof && prof.full_name) {
    connEl.className = 'pill ok';
    connEl.textContent = `✓ Synced Master CV: ${prof.full_name}`;
  } else {
    connEl.className = 'pill ok';
    connEl.textContent = '✓ Auto-Attach Bridge Ready';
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
