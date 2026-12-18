(() => {
  const EXT_VERSION = '1.7.4';
  const VAULT_KEY = 'rolecraft.browser_engine.vault.v2';
  const LIVE_POSTS_KEY = 'rolecraft.live_linkedin_posts.v1';
  const LIVE_COMPANY_POSTS_KEY = 'rolecraft.live_company_posts.v1';
  const LICENSE_STATUS_KEY = 'rolecraft.license_status.v1';

  function normText(s) {
    return String(s || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  function extractJobId(url) {
    const m = String(url || '').match(/\/jobs\/view\/(?:[^/?#]*?-)?(\d{7,15})|[?&]currentJobId=(\d{7,15})/);
    return m ? m[1] || m[2] || '' : '';
  }

  function normalizeJobUrlKey(url) {
    try {
      const u = new URL(String(url || '').trim());
      u.hash = '';
      u.searchParams.delete('rc_auto_attach');
      u.searchParams.delete('rc_company_apply');
      u.searchParams.delete('utm_source');
      u.searchParams.delete('utm_medium');
      u.searchParams.delete('utm_campaign');
      return `${u.hostname.toLowerCase()}${u.pathname.replace(/\/+$/, '').toLowerCase()}${u.search}`;
    } catch {
      return '';
    }
  }

  function syncVaultFromLocalStorage() {
    try {
      const updates = {
        rolecraftStudioUrl: window.location.origin + window.location.pathname,
      };
      const rawVault = window.localStorage.getItem(VAULT_KEY);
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
      const rawLic = window.localStorage.getItem(LICENSE_STATUS_KEY);
      if (rawLic) {
        const lic = JSON.parse(rawLic);
        if (lic && typeof lic === 'object') {
          updates.rolecraftLicenseStatus = {
            ...lic,
            syncedAt: Date.now(),
          };
        }
      }
      chrome.storage.local.set(updates);

      // Bi-directional merge of live company & job-board posts so LinkedIn content.js can cross-match Original Company Websites!
      const rawLocalCo = window.localStorage.getItem(LIVE_COMPANY_POSTS_KEY);
      if (rawLocalCo) {
        const localCoList = JSON.parse(rawLocalCo);
        if (Array.isArray(localCoList) && localCoList.length > 0) {
          chrome.storage.local.get(['rolecraftLiveCompanyPosts'], (res) => {
            if (chrome.runtime.lastError) return;
            const extList = Array.isArray(res?.rolecraftLiveCompanyPosts)
              ? res.rolecraftLiveCompanyPosts
              : [];
            const seen = new Set();
            const merged = [];
            for (const p of [...extList, ...localCoList]) {
              const k = normalizeJobUrlKey(p?.job_url) || String(p?.job_id || '').trim();
              if (!k || seen.has(k)) continue;
              seen.add(k);
              merged.push(p);
            }
            if (merged.length > extList.length) {
              chrome.storage.local.set({ rolecraftLiveCompanyPosts: merged.slice(0, 220) });
            }
          });
        }
      }
    } catch {
      // Ignore storage parse errors
    }
  }

  function syncLivePostsFromExtensionStorage() {
    try {
      chrome.storage.local.get(
        ['rolecraftLiveLinkedInPosts', 'rolecraftLiveCompanyPosts'],
        (res) => {
          if (chrome.runtime.lastError) return;
          const livePosts = Array.isArray(res?.rolecraftLiveLinkedInPosts)
            ? res.rolecraftLiveLinkedInPosts
            : [];
          if (livePosts.length > 0) {
            let existingLi = [];
            try {
              existingLi = JSON.parse(window.localStorage.getItem(LIVE_POSTS_KEY) || '[]') || [];
            } catch {
              existingLi = [];
            }
            const seenLi = new Set();
            const mergedLi = [];
            for (const p of [...livePosts, ...(Array.isArray(existingLi) ? existingLi : [])]) {
              const k = String(p?.job_id || p?.job_url || '').trim();
              if (!k || seenLi.has(k)) continue;
              seenLi.add(k);
              mergedLi.push(p);
            }
            if (mergedLi.length !== existingLi.length) {
              window.localStorage.setItem(LIVE_POSTS_KEY, JSON.stringify(mergedLi.slice(0, 200)));
              window.dispatchEvent(
                new CustomEvent('ROLECRAFT_LIVE_POSTS_SYNCED', {
                  detail: { count: mergedLi.length },
                }),
              );
            }
          }

          const companyPosts = Array.isArray(res?.rolecraftLiveCompanyPosts)
            ? res.rolecraftLiveCompanyPosts
            : [];
          if (companyPosts.length > 0) {
            let existingCo = [];
            try {
              existingCo =
                JSON.parse(window.localStorage.getItem(LIVE_COMPANY_POSTS_KEY) || '[]') || [];
            } catch {
              existingCo = [];
            }
            const existingLenByKey = new Map();
            for (const ep of Array.isArray(existingCo) ? existingCo : []) {
              const ek = normalizeJobUrlKey(ep?.job_url) || String(ep?.job_id || '').trim();
              if (ek) existingLenByKey.set(ek, String(ep?.description || ep?.job_description || '').length);
            }
            const byKey = new Map();
            let descriptionUpgraded = false;
            for (const p of [...companyPosts, ...(Array.isArray(existingCo) ? existingCo : [])]) {
              const k = normalizeJobUrlKey(p?.job_url) || String(p?.job_id || '').trim();
              if (!k) continue;
              const pLen = String(p?.description || p?.job_description || '').length;
              const prevEntry = byKey.get(k);
              if (!prevEntry) {
                byKey.set(k, p);
                if (existingLenByKey.has(k) && pLen > (existingLenByKey.get(k) || 0) + 20) {
                  descriptionUpgraded = true;
                }
              } else {
                const prevLen = String(prevEntry?.description || prevEntry?.job_description || '').length;
                if (pLen > prevLen) {
                  byKey.set(k, p);
                }
              }
            }
            const mergedCo = Array.from(byKey.values());
            if (mergedCo.length !== existingCo.length || descriptionUpgraded) {
              window.localStorage.setItem(
                LIVE_COMPANY_POSTS_KEY,
                JSON.stringify(mergedCo.slice(0, 200)),
              );
              window.dispatchEvent(
                new CustomEvent('ROLECRAFT_COMPANY_POSTS_SYNCED', {
                  detail: { count: mergedCo.length },
                }),
              );
            }
          }
        },
      );
    } catch {
      // Ignore
    }
  }

  function syncApplicationsFromExtensionStorage() {
    try {
      chrome.storage.local.get(
        ['rolecraftSyncedApplications', 'rolecraftMasterProfile'],
        (res) => {
          if (chrome.runtime.lastError) return;
          const syncedList = Array.isArray(res?.rolecraftSyncedApplications)
            ? res.rolecraftSyncedApplications
            : [];
          if (syncedList.length === 0) return;

          let vault = null;
          try {
            const raw = window.localStorage.getItem(VAULT_KEY);
            if (raw) vault = JSON.parse(raw);
          } catch {
            vault = null;
          }

          const profiles = Array.isArray(vault?.profiles)
            ? vault.profiles
            : res?.rolecraftMasterProfile
              ? [res.rolecraftMasterProfile]
              : [];
          const existingApps = Array.isArray(vault?.applications) ? [...vault.applications] : [];
          let didChange = false;

          // Process oldest-to-newest so newest ends up at index 0
          for (let i = syncedList.length - 1; i >= 0; i--) {
            const incoming = syncedList[i];
            if (!incoming || !incoming.job_title) continue;
            const inJobId = extractJobId(incoming.job_url);
            const inUrlKey = normalizeJobUrlKey(incoming.job_url);
            const matchIdx = existingApps.findIndex((a) => {
              if (!a) return false;
              if (a.id && incoming.id && a.id === incoming.id) return true;
              const aJobId = extractJobId(a.job_url);
              if (inJobId && aJobId && inJobId === aJobId) return true;
              const aUrlKey = normalizeJobUrlKey(a.job_url);
              if (inUrlKey && aUrlKey && inUrlKey === aUrlKey) return true;
              return (
                normText(a.company_name) === normText(incoming.company_name) &&
                normText(a.job_title) === normText(incoming.job_title)
              );
            });

            if (matchIdx === -1) {
              existingApps.unshift(incoming);
              didChange = true;
            } else {
              const cur = existingApps[matchIdx];
              const keepAdvancedStatus =
                cur.status === 'interviewing' || cur.status === 'offer_rejected';
              const targetStatus = keepAdvancedStatus ? cur.status : 'applied';
              const incomingReceipt =
                incoming.delivery_receipt || incoming.tailored?.delivery_receipt || null;
              const curReceipt = cur.delivery_receipt || cur.tailored?.delivery_receipt || null;
              const needsUpgrade =
                cur.status !== targetStatus ||
                !cur.applied_at ||
                (!curReceipt?.delivery_verified && Boolean(incomingReceipt?.delivery_verified)) ||
                (!cur.tailored?.tailored_cv_markdown && incoming.tailored?.tailored_cv_markdown);
              if (needsUpgrade) {
                const mergedReceipt = incomingReceipt || curReceipt || null;
                const baseTailored = cur.tailored?.tailored_cv_markdown
                  ? cur.tailored
                  : incoming.tailored;
                existingApps[matchIdx] = {
                  ...cur,
                  status: targetStatus,
                  applied_at: cur.applied_at || incoming.applied_at || new Date().toISOString(),
                  match_score: incoming.match_score || cur.match_score,
                  analysis: cur.analysis || incoming.analysis,
                  tailored: baseTailored
                    ? {
                        ...baseTailored,
                        delivery_receipt: mergedReceipt || baseTailored.delivery_receipt || null,
                      }
                    : baseTailored,
                  delivery_receipt: mergedReceipt,
                  notes: incoming.notes || cur.notes,
                  updated_at: incoming.updated_at || new Date().toISOString(),
                };
                didChange = true;
              }
            }
          }

          if (didChange) {
            window.localStorage.setItem(
              VAULT_KEY,
              JSON.stringify({
                profiles,
                applications: existingApps,
              }),
            );
            window.dispatchEvent(
              new CustomEvent('ROLECRAFT_APPLICATIONS_SYNCED', {
                detail: { count: existingApps.length },
              }),
            );
          }
        },
      );
    } catch {
      // Ignore restricted storage environments
    }
  }

  function markBridgeReady() {
    if (document.documentElement) {
      document.documentElement.dataset.rolecraftExtensionInstalled = 'true';
      document.documentElement.dataset.rolecraftExtensionVersion = EXT_VERSION;
    }
    syncVaultFromLocalStorage();
    syncLivePostsFromExtensionStorage();
    syncApplicationsFromExtensionStorage();
    window.dispatchEvent(
      new CustomEvent('ROLECRAFT_EXTENSION_READY', { detail: { version: EXT_VERSION } }),
    );
  }

  markBridgeReady();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', markBridgeReady, { once: true });
  }

  if (!window.__rolecraftBridgeListenerAttachedV13) {
    window.__rolecraftBridgeListenerAttachedV13 = true;

    window.addEventListener('focus', () => {
      syncVaultFromLocalStorage();
      syncLivePostsFromExtensionStorage();
      syncApplicationsFromExtensionStorage();
    });

    if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        if (changes.rolecraftSyncedApplications) {
          syncApplicationsFromExtensionStorage();
        }
        if (changes.rolecraftBatchLastOutcome?.newValue) {
          syncApplicationsFromExtensionStorage();
          window.postMessage(
            {
              type: 'ROLECRAFT_BATCH_ROLE_OUTCOME',
              outcome: changes.rolecraftBatchLastOutcome.newValue,
            },
            '*',
          );
        }
        if (changes.rolecraftLiveLinkedInPosts || changes.rolecraftLiveCompanyPosts) {
          syncLivePostsFromExtensionStorage();
        }
      });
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
        const isCompanySite =
          payload.mode === 'company_site' ||
          (payload.job_url && !/(?:^|\.)linkedin\.com/i.test(String(payload.job_url)));

        const storageUpdate = isCompanySite
          ? {
              rolecraftPendingCompanyDraft: payload,
              rolecraftLatestDraft: payload,
            }
          : {
              rolecraftPendingDraft: payload,
              rolecraftLatestDraft: payload,
            };

        chrome.storage.local.set(storageUpdate, () => {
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
        });
        return;
      }

      if (msg.type === 'ROLECRAFT_BATCH_STAGE_AND_OPEN' && msg.payload) {
        const payload = {
          ...msg.payload,
          batchAutoApply: true,
          stagedAt: Date.now(),
        };
        const isCompanySite =
          payload.mode === 'company_site' ||
          (payload.job_url && !/(?:^|\.)linkedin\.com/i.test(String(payload.job_url)));

        const activeBatchReq = {
          requestId: payload.requestId || '',
          savedApplicationId: payload.saved_application_id || '',
          jobUrl: payload.job_url || '',
          jobTitle: payload.job_title || '',
          companyName: payload.company_name || '',
          startedAt: Date.now(),
        };

        const storageUpdate = isCompanySite
          ? {
              rolecraftPendingCompanyDraft: payload,
              rolecraftLatestDraft: payload,
              rolecraftActiveBatchRequest: activeBatchReq,
            }
          : {
              rolecraftPendingDraft: payload,
              rolecraftLatestDraft: payload,
              rolecraftActiveBatchRequest: activeBatchReq,
            };

        chrome.storage.local.set(storageUpdate, () => {
          if (chrome.runtime.lastError) {
            window.postMessage(
              {
                type: 'ROLECRAFT_BATCH_LAUNCH_ACK',
                requestId: payload.requestId || '',
                version: EXT_VERSION,
                ok: false,
                tabId: null,
                error: chrome.runtime.lastError.message,
              },
              '*',
            );
            return;
          }
          chrome.runtime.sendMessage(
            {
              action: 'ROLECRAFT_BATCH_LAUNCH_TAB',
              targetUrl: msg.targetUrl || payload.job_url,
              previousTabId: msg.previousTabId || null,
              requestId: payload.requestId || '',
            },
            (resp) => {
              window.postMessage(
                {
                  type: 'ROLECRAFT_BATCH_LAUNCH_ACK',
                  requestId: payload.requestId || '',
                  version: EXT_VERSION,
                  ok: Boolean(resp?.ok),
                  tabId: resp?.tabId || null,
                  error: resp?.error || chrome.runtime.lastError?.message || null,
                },
                '*',
              );
            },
          );
        });
        return;
      }

      if (msg.type === 'ROLECRAFT_BATCH_CLEANUP') {
        chrome.storage.local.remove('rolecraftActiveBatchRequest', () => {
          if (msg.closeTabId) {
            chrome.runtime.sendMessage({
              action: 'ROLECRAFT_BATCH_CLOSE_TAB',
              tabId: msg.closeTabId,
            });
          }
        });
        return;
      }

      if (msg.type === 'ROLECRAFT_SYNC_DOWNLOADED_PDF' && msg.payload) {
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
        return;
      }

      if (msg.type === 'ROLECRAFT_LICENSE_SYNC' && msg.licenseStatus) {
        chrome.storage.local.set({
          rolecraftLicenseStatus: {
            ...msg.licenseStatus,
            syncedAt: Date.now(),
          },
        });
      }
    });
  }
})();
