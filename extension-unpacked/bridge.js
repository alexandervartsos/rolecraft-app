(() => {
  const EXT_VERSION = '0.7.2';

  function syncVaultFromLocalStorage() {
    try {
      const updates = {
        rolecraftStudioUrl: window.location.origin + window.location.pathname,
      };
      const rawVault = window.localStorage.getItem('rolecraft.browser_engine.vault.v2');
      if (rawVault) {
        const parsed = JSON.parse(rawVault);
        const profiles = Array.isArray(parsed?.profiles) ? parsed.profiles : [];
        const active =
          profiles.find((p) => p && p.is_default && (p.master_cv_text || p.full_name)) ||
          profiles.find((p) => p && (p.master_cv_text || p.full_name)) ||
          profiles[0];
        if (active && (active.master_cv_text || active.full_name)) {
          updates.rolecraftMasterProfile = active;
        }
      }
      const rawAi = window.localStorage.getItem('rolecraft.ai_settings.v1');
      if (rawAi) {
        const ai = JSON.parse(rawAi);
        if (ai && typeof ai === 'object') {
          updates.rolecraftAiSettings = {
            apiKeyOverride: String(ai.apiKeyOverride || '').trim(),
            model: String(ai.model || 'gemini-2.5-flash').trim(),
          };
        }
      }
      chrome.storage.local.set(updates);
    } catch {
      // Ignore storage parse errors
    }
  }

  function markBridgeReady() {
    if (document.documentElement) {
      document.documentElement.dataset.rolecraftExtensionInstalled = 'true';
      document.documentElement.dataset.rolecraftExtensionVersion = EXT_VERSION;
    }
    syncVaultFromLocalStorage();
    window.dispatchEvent(
      new CustomEvent('ROLECRAFT_EXTENSION_READY', { detail: { version: EXT_VERSION } }),
    );
  }

  markBridgeReady();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', markBridgeReady, { once: true });
  }

  if (!window.__rolecraftBridgeListenerAttachedV5) {
    window.__rolecraftBridgeListenerAttachedV5 = true;

    window.addEventListener('focus', syncVaultFromLocalStorage);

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
        chrome.storage.local.set(
          {
            rolecraftPendingDraft: payload,
            rolecraftLatestDraft: payload,
          },
          () => {
            window.postMessage(
              {
                type: 'ROLECRAFT_STAGE_ACK',
                requestId: payload.requestId || '',
                version: EXT_VERSION,
                ok: !chrome.runtime.lastError,
                error: chrome.runtime.lastError?.message || null,
              },
              '*',
            );
          },
        );
        return;
      }

      if (msg.type === 'ROLECRAFT_SYNC_DOWNLOADED_PDF' && msg.payload) {
        // Only stage downloaded PDFs that carry an explicit LinkedIn job_id or real company_name
        if (!msg.payload.job_id && !msg.payload.company_name) {
          return;
        }
        const payload = {
          ...msg.payload,
          autoOpenEasyApply: true,
          stagedAt: Date.now(),
        };
        chrome.storage.local.set({
          rolecraftPendingDraft: payload,
          rolecraftLatestDraft: payload,
        });
        return;
      }

      if (msg.type === 'ROLECRAFT_SYNC_MASTER_PROFILE' && msg.profile) {
        syncVaultFromLocalStorage();
        chrome.storage.local.set({
          rolecraftMasterProfile: msg.profile,
          rolecraftStudioUrl: window.location.origin + window.location.pathname,
        });
      }
    });
  }
})();
