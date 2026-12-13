const API_BASE = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
const SESSION_KEY = "minilikha_admin_session";

export function getStoredSession() {
  try {
    // Purge legacy localStorage session so opening a new tab/window always requires login first
    localStorage.removeItem(SESSION_KEY);
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export function saveStoredSession(session) {
  try {
    localStorage.removeItem(SESSION_KEY);
    if (!session?.accessToken) {
      sessionStorage.removeItem(SESSION_KEY);
      return;
    }
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage errors
  }
}

const CACHE_STORAGE_KEY = "minilikha_admin_api_cache";
const responseCache = new Map();
const inflightGets = new Map();

function readStorageCache() {
  try {
    const raw = sessionStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeStorageCacheEntry(path, data) {
  try {
    const current = readStorageCache();
    current[path] = data;
    sessionStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(current));
  } catch {
    // Ignore storage quota errors
  }
}

export function getCachedResponse(path) {
  if (responseCache.has(path)) {
    return responseCache.get(path) ?? null;
  }
  const stored = readStorageCache();
  if (Object.prototype.hasOwnProperty.call(stored, path)) {
    responseCache.set(path, stored[path]);
    return stored[path] ?? null;
  }
  return null;
}

export function clearResponseCache() {
  responseCache.clear();
  inflightGets.clear();
  try {
    sessionStorage.removeItem(CACHE_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function clearStoredSession() {
  clearResponseCache();
  try {
    localStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // Ignore storage errors
  }
}

let refreshPromise = null;

async function attemptTokenRefresh() {
  if (refreshPromise) return refreshPromise;
  const session = getStoredSession();
  if (!session?.refreshToken) return null;

  refreshPromise = (async () => {
    try {
      const response = await fetch(`${API_BASE}/api/admin/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: session.refreshToken }),
      });

      if (!response.ok) {
        clearStoredSession();
        return null;
      }

      const data = await response.json();
      if (data?.session?.accessToken) {
        saveStoredSession(data.session);
        return data.session.accessToken;
      }
      return null;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

export async function apiRequest(path, options = {}) {
  const {
    method = "GET",
    body,
    headers = {},
    skipAuth = false,
    tokenOverride = "",
    _retried = false,
  } = options;

  const upperMethod = String(method).toUpperCase();
  const useCache = upperMethod === "GET" && !skipAuth && !tokenOverride;

  if (useCache && !_retried && inflightGets.has(path)) {
    return inflightGets.get(path);
  }

  const exec = async () => {
    const requestHeaders = { ...headers };
    if (body !== undefined && !requestHeaders["Content-Type"]) {
      requestHeaders["Content-Type"] = "application/json";
    }

    if (tokenOverride) {
      requestHeaders.Authorization = `Bearer ${tokenOverride}`;
    } else if (!skipAuth) {
      const session = getStoredSession();
      if (session?.accessToken) {
        requestHeaders.Authorization = `Bearer ${session.accessToken}`;
      }
    }

    const response = await fetch(`${API_BASE}${path}`, {
      method,
      headers: requestHeaders,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: upperMethod === "GET" ? "no-store" : "default",
    });

    if (
      response.status === 401 &&
      !skipAuth &&
      !tokenOverride &&
      !_retried &&
      !path.startsWith("/api/admin/auth/login") &&
      !path.startsWith("/api/admin/auth/refresh")
    ) {
      const nextToken = await attemptTokenRefresh();
      if (nextToken) {
        return apiRequest(path, { ...options, _retried: true });
      }
    }

    const contentType = response.headers.get("content-type") || "";
    const data = contentType.includes("application/json")
      ? await response.json().catch(() => null)
      : null;

    if (!response.ok) {
      const error = new Error(
        data?.error || data?.message || `Request failed with status ${response.status}.`
      );
      error.status = response.status;
      error.details = data?.details;
      throw error;
    }

    if (useCache) {
      responseCache.set(path, data);
      writeStorageCacheEntry(path, data);
    } else if (upperMethod !== "GET") {
      inflightGets.clear();
    }

    return data;
  };

  if (useCache && !_retried) {
    const promise = exec().finally(() => {
      if (inflightGets.get(path) === promise) {
        inflightGets.delete(path);
      }
    });
    inflightGets.set(path, promise);
    return promise;
  }

  return exec();
}

export function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read the selected image file."));
    reader.readAsDataURL(file);
  });
}

export function patchOrderInCache(updatedOrder) {
  if (!updatedOrder) return;
  const orderId = String(updatedOrder.order_id || updatedOrder.id || "");
  if (!orderId) return;

  for (const path of ["/api/admin/orders", "/api/admin/reports", "/api/admin/dashboard"]) {
    const cached = getCachedResponse(path);
    if (!cached || !Array.isArray(cached.orders)) continue;
    const nextOrders = cached.orders.map((row) =>
      String(row.order_id || row.id || "") === orderId ? { ...row, ...updatedOrder } : row
    );
    const nextData = { ...cached, orders: nextOrders };
    responseCache.set(path, nextData);
    writeStorageCacheEntry(path, nextData);
  }
}

export const adminApi = {
  getCached: getCachedResponse,
  clearCache: clearResponseCache,
  patchOrderInCache,
  prefetchAll: () =>
    Promise.allSettled([
      apiRequest("/api/admin/dashboard"),
      apiRequest("/api/admin/products"),
      apiRequest("/api/admin/customers"),
      apiRequest("/api/admin/orders"),
      apiRequest("/api/admin/inventory"),
      apiRequest("/api/admin/suppliers"),
      apiRequest("/api/admin/reports"),
      apiRequest("/api/admin/staff"),
      apiRequest("/api/admin/settings"),
    ]),

  // Auth
  login: (email, password) =>
    apiRequest("/api/admin/auth/login", {
      method: "POST",
      body: { email, password },
      skipAuth: true,
    }),
  logout: () => apiRequest("/api/admin/auth/logout", { method: "POST" }),
  getMe: () => apiRequest("/api/admin/auth/me"),
  forgotPassword: (email, redirectTo) =>
    apiRequest("/api/admin/auth/forgot-password", {
      method: "POST",
      body: { email, redirectTo },
      skipAuth: true,
    }),
  verifyRecovery: (payload) =>
    apiRequest("/api/admin/auth/verify-recovery", {
      method: "POST",
      body: payload,
      skipAuth: true,
    }),
  resetPassword: (password, tokenOverride) =>
    apiRequest("/api/admin/auth/reset-password", {
      method: "POST",
      body: { password },
      tokenOverride,
    }),

  // Dashboard
  getDashboard: () => apiRequest("/api/admin/dashboard"),

  // Products & Categories
  getProducts: () => apiRequest("/api/admin/products"),
  createCategory: (payload) =>
    apiRequest("/api/admin/categories", { method: "POST", body: payload }),
  updateCategory: (id, payload) =>
    apiRequest(`/api/admin/categories/${id}`, { method: "PUT", body: payload }),
  createProduct: (payload) =>
    apiRequest("/api/admin/products", { method: "POST", body: payload }),
  updateProduct: (id, payload) =>
    apiRequest(`/api/admin/products/${id}`, { method: "PUT", body: payload }),
  deleteProduct: (id) =>
    apiRequest(`/api/admin/products/${id}`, { method: "DELETE" }),
  uploadProductImage: async (file, productId) => {
    const dataBase64 = await fileToBase64(file);
    return apiRequest("/api/admin/products/upload-image", {
      method: "POST",
      body: {
        productId,
        fileName: file.name,
        contentType: file.type,
        dataBase64,
      },
    });
  },

  // Customers
  getCustomers: () => apiRequest("/api/admin/customers"),

  // Sales / Orders
  getOrders: () => apiRequest("/api/admin/orders"),
  updateOrderStatus: (id, status) =>
    apiRequest(`/api/admin/orders/${id}/status`, {
      method: "PATCH",
      body: { status },
    }),
  updateOrderLogistics: (id, payload) =>
    apiRequest(`/api/admin/orders/${id}/logistics`, {
      method: "PATCH",
      body: payload,
    }),
  getOrderPaymentProof: (id) =>
    apiRequest(`/api/admin/orders/${id}/payment-proof`),
  verifyOrderPayment: (id, payload) =>
    apiRequest(`/api/admin/orders/${id}/payment-status`, {
      method: "PATCH",
      body: payload,
    }),

  // Inventory & Raw Materials
  getInventory: () => apiRequest("/api/admin/inventory"),
  recordMovement: (payload) =>
    apiRequest("/api/admin/inventory/movements", {
      method: "POST",
      body: payload,
    }),
  updateFinishedStock: (id, payload) =>
    apiRequest(`/api/admin/inventory/products/${id}`, {
      method: "PUT",
      body: payload,
    }),
  createRawMaterial: (payload) =>
    apiRequest("/api/admin/raw-materials", { method: "POST", body: payload }),
  updateRawMaterial: (id, payload) =>
    apiRequest(`/api/admin/raw-materials/${id}`, {
      method: "PUT",
      body: payload,
    }),
  deleteRawMaterial: (id) =>
    apiRequest(`/api/admin/raw-materials/${id}`, { method: "DELETE" }),
  adjustRawMaterialStock: (id, payload) =>
    apiRequest(`/api/admin/raw-materials/${id}/adjust-stock`, { method: "POST", body: payload }),
  uploadRawMaterialImage: async (file, materialId) => {
    const dataBase64 = await fileToBase64(file);
    return apiRequest("/api/admin/raw-materials/upload-image", {
      method: "POST",
      body: {
        materialId,
        fileName: file.name,
        contentType: file.type,
        dataBase64,
      },
    });
  },

  // Reports
  getReports: () => apiRequest("/api/admin/reports"),

  // Suppliers
  getSuppliers: () => apiRequest("/api/admin/suppliers"),
  createSupplier: (payload) =>
    apiRequest("/api/admin/suppliers", { method: "POST", body: payload }),
  updateSupplier: (id, payload) =>
    apiRequest(`/api/admin/suppliers/${id}`, { method: "PUT", body: payload }),
  toggleSupplierStatus: (id, status) =>
    apiRequest(`/api/admin/suppliers/${id}/status`, { method: "PATCH", body: { status } }),
  deleteSupplier: (id) =>
    apiRequest(`/api/admin/suppliers/${id}`, { method: "DELETE" }),

  // Staff
  getStaff: () => apiRequest("/api/admin/staff"),
  createStaff: (payload) =>
    apiRequest("/api/admin/staff", { method: "POST", body: payload }),
  updateStaff: (id, payload) =>
    apiRequest(`/api/admin/staff/${id}`, { method: "PUT", body: payload }),
  toggleStaffStatus: (id, employment_status) =>
    apiRequest(`/api/admin/staff/${id}/status`, { method: "PATCH", body: { employment_status } }),
  deleteStaff: (id) =>
    apiRequest(`/api/admin/staff/${id}`, { method: "DELETE" }),

  // Settings
  getSettings: () => apiRequest("/api/admin/settings"),
  updateProfile: (payload) =>
    apiRequest("/api/admin/settings/profile", {
      method: "PUT",
      body: payload,
    }),
  updateOrganization: (payload) =>
    apiRequest("/api/admin/settings/organization", {
      method: "PUT",
      body: payload,
    }),
  uploadOrgAsset: async (file, type) => {
    const dataBase64 = await fileToBase64(file);
    return apiRequest("/api/admin/settings/upload-asset", {
      method: "POST",
      body: {
        type,
        fileName: file.name,
        contentType: file.type,
        dataBase64,
      },
    });
  },
};

export default adminApi;
