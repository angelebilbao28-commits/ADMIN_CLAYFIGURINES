import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import adminApi from "../services/api";
import { formatCurrency } from "../utils/currency";

const NOTIFS_KEY = "minilikha_admin_notifications";
const SEEN_ORDERS_KEY = "minilikha_admin_seen_orders";
const SEEN_OOS_KEY = "minilikha_admin_seen_oos";

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage errors
  }
}

export default function NotificationBell({ onNavigate }) {
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState(() => readJson(NOTIFS_KEY, []));
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  const evaluateData = useCallback((ordersData, inventoryData) => {
    const orders = Array.isArray(ordersData?.orders) ? ordersData.orders : [];
    const products = Array.isArray(inventoryData?.products) ? inventoryData.products : [];
    const materials = Array.isArray(inventoryData?.raw_materials) ? inventoryData.raw_materials : [];

    const added = [];

    if (orders.length) {
      const seenOrders = readJson(SEEN_ORDERS_KEY, null);
      const nextSeenOrderIds = orders.map((o) => String(o.order_id || o.id));
      if (seenOrders !== null) {
        const seenSet = new Set(seenOrders);
        for (const order of orders) {
          const id = String(order.order_id || order.id);
          if (!seenSet.has(id)) {
            const num = order.order_number || id;
            const customer = order.customer_name || "Customer";
            const total = formatCurrency(Number(order.total_amount || 0), 0);
            added.push({
              id: `admin-order-${id}-${Date.now()}`,
              type: "new-order",
              title: `New Order #${num}`,
              message: `${customer} · ${total}`,
              targetView: "sales",
              createdAt: order.created_at || new Date().toISOString(),
              read: false,
            });
          }
        }
      }
      writeJson(SEEN_ORDERS_KEY, nextSeenOrderIds);
    }

    if (products.length || materials.length) {
      const prevOos = new Set(readJson(SEEN_OOS_KEY, []));
      const currentOos = new Set();

      for (const product of products) {
        if (Number(product.stock_quantity ?? 0) <= 0) {
          const key = `prod:${product.product_id}`;
          currentOos.add(key);
          if (!prevOos.has(key)) {
            added.push({
              id: `admin-oos-${key}-${Date.now()}`,
              type: "out-of-stock",
              title: `Out of Stock: ${product.product_name || "Product"}`,
              message: "Finished product stock reached 0.",
              targetView: "products",
              createdAt: new Date().toISOString(),
              read: false,
            });
          }
        }
      }

      for (const material of materials) {
        if (Number(material.quantity_available ?? 0) <= 0) {
          const key = `mat:${material.material_id}`;
          currentOos.add(key);
          if (!prevOos.has(key)) {
            added.push({
              id: `admin-oos-${key}-${Date.now()}`,
              type: "out-of-stock",
              title: `Out of Stock: ${material.material_name || "Raw Material"}`,
              message: "Raw material stock reached 0.",
              targetView: "inventory",
              createdAt: new Date().toISOString(),
              read: false,
            });
          }
        }
      }

      writeJson(SEEN_OOS_KEY, [...currentOos]);
    }

    if (added.length) {
      setNotifications((prev) => {
        const merged = [...added, ...prev].slice(0, 40);
        writeJson(NOTIFS_KEY, merged);
        return merged;
      });
    }
  }, []);

  const checkNotifications = useCallback(async () => {
    const cachedOrders = adminApi.getCached("/api/admin/orders");
    const cachedInventory = adminApi.getCached("/api/admin/inventory");
    if (cachedOrders || cachedInventory) {
      evaluateData(cachedOrders, cachedInventory);
    }
    try {
      const [ordersRes, inventoryRes] = await Promise.all([
        adminApi.getOrders(),
        adminApi.getInventory(),
      ]);
      evaluateData(ordersRes, inventoryRes);
    } catch {
      // Ignore background polling errors
    }
  }, [evaluateData]);

  useEffect(() => {
    void checkNotifications();
    const timer = window.setInterval(() => {
      void checkNotifications();
    }, 20000);
    return () => window.clearInterval(timer);
  }, [checkNotifications]);

  const unreadCount = useMemo(
    () => notifications.filter((item) => !item.read).length,
    [notifications]
  );

  const markAllRead = () => {
    setNotifications((prev) => {
      const next = prev.map((item) => ({ ...item, read: true }));
      writeJson(NOTIFS_KEY, next);
      return next;
    });
  };

  const clearAll = () => {
    setNotifications([]);
    writeJson(NOTIFS_KEY, []);
  };

  const handleSelect = (item) => {
    setNotifications((prev) => {
      const next = prev.map((entry) =>
        entry.id === item.id ? { ...entry, read: true } : entry
      );
      writeJson(NOTIFS_KEY, next);
      return next;
    });
    setOpen(false);
    if (item.targetView) {
      onNavigate?.(item.targetView);
    }
  };

  return (
    <div className="admin-notif-wrap" ref={wrapRef}>
      <button
        type="button"
        className="admin-notif-btn"
        aria-label="Notifications"
        onClick={() => setOpen((prev) => !prev)}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        {unreadCount > 0 && (
          <span className="admin-notif-badge">{unreadCount > 99 ? "99+" : unreadCount}</span>
        )}
      </button>

      {open && (
        <div className="admin-notif-dropdown" role="dialog" aria-label="Admin Notifications">
          <div className="admin-notif-head">
            <strong>Notifications</strong>
            <div className="admin-notif-actions">
              {unreadCount > 0 && (
                <button type="button" onClick={markAllRead}>
                  Mark all read
                </button>
              )}
              {notifications.length > 0 && (
                <button type="button" onClick={clearAll}>
                  Clear
                </button>
              )}
            </div>
          </div>
          <div className="admin-notif-list">
            {notifications.length ? (
              notifications.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  className={item.read ? "admin-notif-item" : "admin-notif-item unread"}
                  onClick={() => handleSelect(item)}
                >
                  <span
                    className={
                      item.type === "out-of-stock"
                        ? "admin-notif-dot oos"
                        : "admin-notif-dot"
                    }
                    aria-hidden="true"
                  />
                  <div>
                    <b>{item.title}</b>
                    <p>{item.message}</p>
                    <small>
                      {new Date(item.createdAt).toLocaleString("en-PH", {
                        month: "short",
                        day: "numeric",
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                    </small>
                  </div>
                </button>
              ))
            ) : (
              <div className="admin-notif-empty">
                No notifications yet. New orders and out-of-stock alerts will appear here.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
