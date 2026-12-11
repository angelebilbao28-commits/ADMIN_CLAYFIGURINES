const API_BASE = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
const SUPER_SESSION_KEY = "minilikha_super_admin_session";

export function getSuperStoredSession() {
  try {
    const raw = localStorage.getItem(SUPER_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export function saveSuperStoredSession(session) {
  try {
    if (!session?.accessToken) {
      localStorage.removeItem(SUPER_SESSION_KEY);
      return;
    }
    localStorage.setItem(SUPER_SESSION_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage errors
  }
}

export function clearSuperStoredSession() {
  try {
    localStorage.removeItem(SUPER_SESSION_KEY);
  } catch {
    // Ignore storage errors
  }
}

let superRefreshPromise = null;

async function attemptSuperRefresh() {
  if (superRefreshPromise) return superRefreshPromise;
  const session = getSuperStoredSession();
  if (!session?.refreshToken) return null;

  superRefreshPromise = (async () => {
    try {
      const response = await fetch(`${API_BASE}/api/super-admin/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: session.refreshToken }),
      });

      if (!response.ok) {
        clearSuperStoredSession();
        return null;
      }

      const data = await response.json();
      if (data?.session?.accessToken) {
        saveSuperStoredSession(data.session);
        return data.session.accessToken;
      }
      return null;
    } catch {
      return null;
    } finally {
      superRefreshPromise = null;
    }
  })();

  return superRefreshPromise;
}

export async function superRequest(path, options = {}) {
  const { method = "GET", body, skipAuth = false, _retried = false } = options;
  const headers = {};
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  if (!skipAuth) {
    const session = getSuperStoredSession();
    if (session?.accessToken) {
      headers.Authorization = `Bearer ${session.accessToken}`;
    }
  }

  const response = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (
    response.status === 401 &&
    !skipAuth &&
    !_retried &&
    !path.startsWith("/api/super-admin/auth/login") &&
    !path.startsWith("/api/super-admin/auth/refresh")
  ) {
    const nextToken = await attemptSuperRefresh();
    if (nextToken) {
      return superRequest(path, { ...options, _retried: true });
    }
  }

  const contentType = response.headers.get("content-type") || "";
  const data = contentType.includes("application/json")
    ? await response.json().catch(() => null)
    : null;

  if (!response.ok) {
    throw new Error(data?.error || data?.message || `Request failed (${response.status})`);
  }
  return data;
}

export const superAdminApi = {
  login: (email, password) =>
    superRequest("/api/super-admin/auth/login", {
      method: "POST",
      body: { email, password },
      skipAuth: true,
    }),
  getMe: () => superRequest("/api/super-admin/auth/me"),
  logout: () => superRequest("/api/super-admin/auth/logout", { method: "POST" }),
  getOverview: () => superRequest("/api/super-admin/overview"),
  getOrderPaymentProof: (orderId) => superRequest(`/api/super-admin/orders/${orderId}/payment-proof`),
  updateOrganization: (organizationId, payload) =>
    superRequest(`/api/super-admin/organizations/${organizationId}`, {
      method: "PUT",
      body: payload,
    }),
};

export default superAdminApi;
