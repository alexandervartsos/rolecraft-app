const LIVE_STUDIO_URL = 'https://alexandervartsos.github.io/rolecraft-app/';

chrome.storage.local.get(
  ['rolecraftMasterProfile', 'rolecraftLatestDraft', 'rolecraftStudioUrl'],
  (res) => {
    const connEl = document.getElementById('conn');
    const prof = res?.rolecraftMasterProfile;
    const draft = res?.rolecraftLatestDraft;
    if (draft?.pdf_filename) {
      connEl.className = 'pill ok';
      connEl.textContent = `✓ Staged CV: ${draft.pdf_filename}`;
    } else if (prof && prof.full_name) {
      connEl.className = 'pill ok';
      connEl.textContent = `✓ Synced Master CV: ${prof.full_name} (v0.3.0)`;
    } else {
      connEl.className = 'pill ok';
      connEl.textContent = '✓ Auto-Upload Bridge Ready (v0.3.0)';
    }

    document.getElementById('open-studio-btn').onclick = () => {
      chrome.tabs.create({ url: res?.rolecraftStudioUrl || LIVE_STUDIO_URL });
    };
  },
);

document.getElementById('autofill-btn').onclick = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) {
    chrome.tabs.sendMessage(tab.id, { action: 'ROLECRAFT_TRIGGER_AUTOFILL' });
    window.close();
  }
};
