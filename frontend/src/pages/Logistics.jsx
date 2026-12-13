import { useCallback, useEffect, useState } from "react";
import { Header, Kpi, State, Status, Table, displayDate, money } from "../components/UI";
import adminApi from "../services/api";

const SHIPPING_OPTIONS = ["SPX Express", "J&T Express", "LBC Express"];
const LOGISTICS_STATUSES = [
  "Order Placed",
  "Preparing Parcel",
  "Ready for Pickup",
  "Picked Up by Courier",
  "In Transit",
  "Out for Delivery",
  "Delivered",
  "Cancelled",
];

function normalizeLogisticsOrders(orderRows = []) {
  return orderRows
    .map((row, index) => {
      const addressParts = ["delivery_address", "barangay", "city", "province", "postal_code"]
        .map((key) => (typeof row?.[key] === "string" ? row[key].trim() : ""))
        .filter(Boolean);
      const orderStatus = String(row.status || "Pending");
      const isCancelled = orderStatus.trim().toLowerCase() === "cancelled";
      return {
        id: String(row.order_id || row.id || `order-${index}`),
        orderNumber: String(row.order_number || row.order_id || ""),
        customerName: String(row.customer_name || "Customer"),
        customerMobile: String(row.customer_mobile || ""),
        deliveryAddress: addressParts.join(", ") || "Not provided",
        shippingOption: String(row.shipping_option || "SPX Express"),
        shipping: Number(row.shipping || 0),
        trackingNumber: String(row.tracking_number || ""),
        logisticsStatus: isCancelled ? "Cancelled" : String(row.logistics_status || "Order Placed"),
        courierNotes: String(row.courier_notes || ""),
        orderStatus,
        createdAt: String(row.created_at || ""),
      };
    })
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

function statusTone(status) {
  const s = String(status || "").toLowerCase();
  if (s === "delivered") return "green";
  if (s === "cancelled") return "gray";
  if (s === "in transit" || s === "out for delivery" || s === "picked up by courier") return "pink";
  return "yellow";
}

export default function Logistics() {
  const cached = adminApi.getCached("/api/admin/orders");
  const [orders, setOrders] = useState(() =>
    cached ? normalizeLogisticsOrders(cached.orders || []) : []
  );
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [courierFilter, setCourierFilter] = useState("All");
  const [statusFilter, setStatusFilter] = useState("All");
  const [updatingId, setUpdatingId] = useState("");
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({
    shippingOption: "SPX Express",
    trackingNumber: "",
    logisticsStatus: "Order Placed",
    courierNotes: "",
  });
  const [saving, setSaving] = useState(false);

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setLoading(true);
      setError("");
    }
    try {
      const data = await adminApi.getOrders();
      setOrders(normalizeLogisticsOrders(data.orders || []));
    } catch (err) {
      if (!silent) setError(err?.message || "Unable to load logistics data.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load({ silent: Boolean(adminApi.getCached("/api/admin/orders")) });
  }, [load]);

  const openModal = (order) => {
    setEditing(order);
    setForm({
      shippingOption: order.shippingOption || "SPX Express",
      trackingNumber: order.trackingNumber || "",
      logisticsStatus: order.logisticsStatus || "Order Placed",
      courierNotes: order.courierNotes || "",
    });
  };

  const quickStatusChange = async (order, nextLogisticsStatus) => {
    const previousOrders = orders;
    setUpdatingId(order.id);
    setError("");
    setNotice("");
    setOrders((current) =>
      current.map((item) =>
        item.id === order.id
          ? {
              ...item,
              logisticsStatus: nextLogisticsStatus,
              orderStatus: nextLogisticsStatus === "Cancelled" ? "Cancelled" : item.orderStatus === "Cancelled" ? "Processing" : item.orderStatus,
            }
          : item
      )
    );
    try {
      const res = await adminApi.updateOrderLogistics(order.id, {
        logistics_status: nextLogisticsStatus,
      });
      const updatedOrder = res?.order;
      if (
        updatedOrder?.logistics_status &&
        updatedOrder.logistics_status !== nextLogisticsStatus
      ) {
        throw new Error(
          `Server returned "${updatedOrder.logistics_status}" instead of "${nextLogisticsStatus}".`
        );
      }
      if (updatedOrder) {
        adminApi.patchOrderInCaches(updatedOrder);
        setOrders((current) =>
          current.map((item) =>
            item.id === order.id
              ? {
                  ...item,
                  logisticsStatus: updatedOrder.logistics_status || nextLogisticsStatus,
                  orderStatus: updatedOrder.status || item.orderStatus,
                }
              : item
          )
        );
      }
      setNotice(`Order #${order.orderNumber} logistics updated to ${nextLogisticsStatus}.`);
    } catch (err) {
      setOrders(previousOrders);
      setError(err?.message || "Unable to update logistics status.");
    } finally {
      setUpdatingId("");
    }
  };

  const saveModal = async (event) => {
    event.preventDefault();
    if (!editing) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const res = await adminApi.updateOrderLogistics(editing.id, {
        shipping_option: form.shippingOption,
        tracking_number: form.trackingNumber.trim(),
        logistics_status: form.logisticsStatus,
        courier_notes: form.courierNotes.trim(),
      });
      const updatedOrder = res?.order;
      if (updatedOrder) {
        adminApi.patchOrderInCaches(updatedOrder);
        setOrders((current) =>
          current.map((item) =>
            item.id === editing.id
              ? {
                  ...item,
                  shippingOption: updatedOrder.shipping_option || form.shippingOption,
                  trackingNumber: updatedOrder.tracking_number ?? form.trackingNumber.trim(),
                  logisticsStatus: updatedOrder.logistics_status || form.logisticsStatus,
                  courierNotes: updatedOrder.courier_notes ?? form.courierNotes.trim(),
                  shipping: Number(updatedOrder.shipping ?? item.shipping),
                  orderStatus: updatedOrder.status || item.orderStatus,
                }
              : item
          )
        );
      }
      setEditing(null);
      setNotice(`Logistics saved for Order #${editing.orderNumber}.`);
    } catch (err) {
      setError(err?.message || "Unable to save logistics details.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <>
        <Header
          title="Logistics"
          subtitle="Monitor couriers, tracking numbers, and delivery progress across all customer orders."
        />
        <State title="Loading logistics…" detail="Connecting to the orders database." />
      </>
    );
  }

  const normalizedQuery = query.trim().toLowerCase();
  const shown = orders.filter((o) => {
    const matchesCourier = courierFilter === "All" || o.shippingOption === courierFilter;
    const matchesStatus = statusFilter === "All" || o.logisticsStatus === statusFilter;
    const matchesQuery =
      !normalizedQuery ||
      `${o.orderNumber} ${o.customerName} ${o.trackingNumber} ${o.shippingOption} ${o.deliveryAddress} ${o.courierNotes}`
        .toLowerCase()
        .includes(normalizedQuery);
    return matchesCourier && matchesStatus && matchesQuery;
  });

  const deliveredCount = orders.filter((o) => o.logisticsStatus === "Delivered").length;
  const activeCount = orders.filter(
    (o) => !["Delivered", "Cancelled"].includes(o.logisticsStatus)
  ).length;
  const totalShippingFees = orders
    .filter(
      (o) =>
        o.orderStatus.toLowerCase() !== "cancelled" &&
        o.logisticsStatus.toLowerCase() !== "cancelled"
    )
    .reduce((sum, o) => sum + o.shipping, 0);

  return (
    <>
      <Header
        title="Logistics"
        subtitle="Monitor couriers, tracking numbers, and delivery progress across all customer orders."
        action={
          <div className="header-actions">
            <button className="button secondary" type="button" onClick={() => void load()}>
              Refresh
            </button>
          </div>
        }
      />

      {error && <State title="Logistics error" detail={error} error retry={() => void load()} />}
      {notice && <div className="form-success module-message">{notice}</div>}

      <div className="kpi-row four">
        <Kpi label="Total Shipments" value={String(orders.length)} detail="All order logistics records" />
        <Kpi label="Active / In Transit" value={String(activeCount)} detail="Pending, preparing, or on the way" />
        <Kpi label="Delivered" value={String(deliveredCount)} detail="Completed deliveries" />
        <Kpi label="Total Shipping Fees" value={money(totalShippingFees)} detail="Excludes cancelled orders" />
      </div>

      <div className="staff-tools">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search order #, customer, tracking #, or address..."
        />
        <select value={courierFilter} onChange={(e) => setCourierFilter(e.target.value)}>
          <option value="All">All Couriers</option>
          {SHIPPING_OPTIONS.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="All">All Logistics Statuses</option>
          {LOGISTICS_STATUSES.map((st) => (
            <option key={st} value={st}>
              {st}
            </option>
          ))}
        </select>
      </div>

      {shown.length ? (
        <Table
          headers={[
            "ORDER #",
            "CUSTOMER",
            "COURIER",
            "TRACKING NUMBER",
            "SHIPPING FEE",
            "LOGISTICS STATUS",
            "COURIER NOTES",
            "DATE",
            "ACTION",
          ]}
          rows={shown.map((o) => [
            <b>{o.orderNumber}</b>,
            <div>
              <b>{o.customerName}</b>
              <small style={{ display: "block", color: "var(--muted)" }}>{o.deliveryAddress}</small>
            </div>,
            <Status tone="pink">{o.shippingOption}</Status>,
            o.trackingNumber || <span style={{ color: "var(--muted)" }}>Pending</span>,
            money(o.shipping),
            <select
              className="status-select"
              value={o.logisticsStatus}
              disabled={updatingId === o.id}
              onChange={(e) => void quickStatusChange(o, e.target.value)}
            >
              {LOGISTICS_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>,
            o.courierNotes || "—",
            displayDate(o.createdAt),
            <button type="button" className="text-action" onClick={() => openModal(o)}>
              Manage
            </button>,
          ])}
        />
      ) : (
        <div className="empty-state">No logistics records match your current filters.</div>
      )}

      {editing && (
        <div className="modal-backdrop" onMouseDown={() => setEditing(null)}>
          <form className="modal" onSubmit={saveModal} onMouseDown={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <span className="overline">ORDER #{editing.orderNumber}</span>
                <h2>Update Courier &amp; Logistics</h2>
                <p>{editing.customerName} · {editing.deliveryAddress}</p>
              </div>
              <button type="button" onClick={() => setEditing(null)}>
                ×
              </button>
            </div>

            <div className="form-grid">
              <label>
                Shipping Option / Courier
                <select
                  value={form.shippingOption}
                  onChange={(e) => setForm((f) => ({ ...f, shippingOption: e.target.value }))}
                >
                  {SHIPPING_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Logistics Status
                <select
                  value={form.logisticsStatus}
                  onChange={(e) => setForm((f) => ({ ...f, logisticsStatus: e.target.value }))}
                >
                  {LOGISTICS_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="form-grid">
              <label>
                Tracking Number
                <input
                  value={form.trackingNumber}
                  onChange={(e) => setForm((f) => ({ ...f, trackingNumber: e.target.value }))}
                  placeholder="e.g. JNT12345678"
                />
              </label>
              <label>
                Courier / Rider Notes
                <input
                  value={form.courierNotes}
                  onChange={(e) => setForm((f) => ({ ...f, courierNotes: e.target.value }))}
                  placeholder="e.g. Picked up by rider"
                />
              </label>
            </div>

            <div className="modal-actions">
              <button
                type="button"
                className="button secondary"
                onClick={() => {
                  const prefix =
                    form.shippingOption === "SPX Express"
                      ? "SPX"
                      : form.shippingOption === "J&T Express"
                        ? "JNT"
                        : form.shippingOption === "LBC Express"
                          ? "LBC"
                          : "SPX";
                  setForm((f) => ({
                    ...f,
                    trackingNumber: `${prefix}${Date.now().toString().slice(-8)}`,
                  }));
                }}
              >
                Generate Tracking #
              </button>
              <button type="submit" className="button" disabled={saving}>
                {saving ? "Saving…" : "Save Logistics"}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
