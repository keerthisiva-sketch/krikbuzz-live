(function () {
  const TOKEN_KEY = "krikbuzz_token";
  const USER_KEY = "krikbuzz_user";

  function getToken() {
    try {
      return localStorage.getItem(TOKEN_KEY) || "";
    } catch {
      return "";
    }
  }

  function getUser() {
    try {
      const raw = localStorage.getItem(USER_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function saveSession(token, user) {
    try {
      localStorage.setItem(TOKEN_KEY, token);
      localStorage.setItem(USER_KEY, JSON.stringify(user));
    } catch {
      // Ignore storage failures in restricted browsing modes
    }
  }

  function clearSession() {
    try {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
    } catch {
      // Ignore storage failures
    }
  }

  // Send JSON requests with optional Bearer token and timeout
  async function request(path, { method = "GET", body, timeoutMs = 15000 } = {}) {
    const headers = {};
    const token = getToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(path, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      let data = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }

      if (!res.ok) {
        const message =
          data?.details?.[0]?.message ||
          data?.error ||
          `Request failed (${res.status})`;
        return { ok: false, status: res.status, data, error: message };
      }

      return { ok: true, status: res.status, data, error: "" };
    } catch (err) {
      const message =
        err.name === "AbortError"
          ? "Server is taking too long to respond."
          : "Network error. Please check your connection.";
      return { ok: false, status: 0, data: null, error: message };
    } finally {
      clearTimeout(timer);
    }
  }

  // Use wss on https and ws on http, passing last seen seq for replay
  function buildWsUrl(matchId, since) {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const params = new URLSearchParams({
      matchId,
      since: String(since || 0),
    });
    return `${protocol}//${window.location.host}/ws?${params.toString()}`;
  }

  window.KrikbuzzApi = {
    getToken,
    getUser,
    saveSession,
    clearSession,
    request,
    buildWsUrl,
  };
})();
