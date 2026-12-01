(() => {
  const EXT_VERSION = '0.2.0';

  function markBridgeReady() {
    if (document.documentElement) {
      document.documentElement.dataset.rolecraftExtensionInstalled = 'true';
      document.documentElement.dataset.rolecraftExtensionVersion = EXT_VERSION;
    }
    window.dispatchEvent(
      new CustomEvent('ROLECRAFT_EXTENSION_READY', { detail: { version: EXT_VERSION } }),
    );
  }

  markBridgeReady();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', markBridgeReady, { once: true });
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || typeof event.data !== 'object') return;
    const msg = event.data;

    if (msg.type === 'ROLECRAFT_PING') {
      markBridgeReady();
      window.postMessage({ type: 'ROLECRAFT_PONG', version: EXT_VERSION }, '*');
      return;
    }

    if (msg.type === 'ROLECRAFT_STAGE_LINKEDIN_DRAFT' && msg.payload) {
      const payload = {
        ...msg.payload,
        stagedAt: Date.now(),
      };
      chrome.storage.local.set({ rolecraftPendingDraft: payload }, () => {
        window.postMessage(
          {
            type: 'ROLECRAFT_STAGE_ACK',
            requestId: payload.requestId || '',
            ok: !chrome.runtime.lastError,
            error: chrome.runtime.lastError?.message || null,
          },
          '*',
        );
      });
      return;
    }

    if (msg.type === 'ROLECRAFT_SYNC_MASTER_PROFILE' && msg.profile) {
      chrome.storage.local.set({
        rolecraftMasterProfile: msg.profile,
        rolecraftStudioUrl: window.location.origin + window.location.pathname,
      });
    }
  });
})();
