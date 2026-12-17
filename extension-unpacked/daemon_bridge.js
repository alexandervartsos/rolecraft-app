// RoleCraft v1.6.1 Offscreen Loopback Bridge (chrome-extension:// origin)
// Communicates strictly with the user's local RoleCraft Rust desktop daemon (127.0.0.1:8080 / :8081)
// from the extension's own chrome-extension:// origin so HTTPS career pages never trigger browser LNA prompts.
(() => {
  const CANDIDATE_BASES = ['http://127.0.0.1:8080', 'http://127.0.0.1:8081'];

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.action !== 'ROLECRAFT_OFFSCREEN_DAEMON_FETCH') return false;

    (async () => {
      const bases = msg.baseUrl ? [msg.baseUrl] : CANDIDATE_BASES;
      const path = String(msg.path || '/api/auth/status');
      const method = String(msg.method || 'GET').toUpperCase();
      const timeoutMs = Number(msg.timeoutMs || 12000);
      const headers = msg.headers && typeof msg.headers === 'object' ? { ...msg.headers } : {};
      const bodyStr =
        msg.body !== undefined && msg.body !== null
          ? typeof msg.body === 'string'
            ? msg.body
            : JSON.stringify(msg.body)
          : undefined;

      for (const base of bases) {
        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), timeoutMs);
          let resp;
          try {
            resp = await fetch(`${base}${path}`, {
              method,
              headers,
              body: bodyStr,
              signal: ctrl.signal,
            });
          } finally {
            clearTimeout(timer);
          }

          let json = null;
          try {
            json = await resp.json();
          } catch {
            json = null;
          }

          sendResponse({
            ok: true,
            offline: false,
            baseUrl: base,
            status: resp.status,
            httpOk: resp.ok,
            json,
          });
          return;
        } catch {
          // Try next local loopback port candidate
        }
      }

      sendResponse({
        ok: false,
        offline: true,
        baseUrl: null,
        status: 0,
        httpOk: false,
        json: null,
      });
    })();

    return true;
  });
})();
