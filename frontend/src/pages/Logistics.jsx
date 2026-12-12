import { useCallback, useEffect, useMemo, useState } from "react";
import { Header, Kpi, State, Status, Table, displayDate, money } from "../components/UI";
import adminApi from "../services/api";

const SHIPPING_OPTIONS = [
  { id: "Store pickup", label: "Store pickup", eta: "Ready in 1–2 business days", fee: 0 },
  { id: "SPX Express", label: "SPX Express", eta: "2–5 business days", fee: 85 },
  { id: "J&T Express", label: "J&T Express", eta: "2–4 business days", fee: 95 },
  { id: "LBC Express", label: "LBC Express", eta: "1–3 business days", fee: 120 },
];

const LOGISTICS_STATUSES = [
  "Order Placed",
  "Preparing Parcel",
  "Ready for Pickup",
  "In Transit",
  "Out for Delivery",
  "Delivered",
  "Cancelled",
];

const ACTIVE_FLOW = [
  "Order Placed",
  "Preparing Parcel",
  "Ready for Pickup",
  "In Transit",
  "Out for Delivery",
  "Delivered",
];

function generateTrackingCode(option, orderNumber) {
  const prefix =
    option === "SPX Express"
      ? "SPX"
      : option === "J&T Express"
        ? "JT"
        : option === "LBC Express"
          ? "LBC"
          : "PKP";
  const suffix = String(orderNumber || "").replace(/[^A-Z0-9]/gi, "").slice(-8).toUpperCase();
  return `${prefix}${suffix || Math.random().toString(36).slice(2, 10).toUpperCase()}`;
}

function statusTone(status) {
  const s = String(status || "").toLowerCase();
  if (s === "delivered") return "green";
  if (s === "in transit" || s === "ready for pickup") return "pink";
  if (s === "cancelled") return "gray";
  return "yellow";
}

function LogisticsModal({ order, onClose, onSaved }) {
  const [shippingOption, setShippingOption] = useState(order?.shipping_option || "Store pickup");
  const [logisticsStatus, setLogisticsStatus] = useState(order?.logistics_status || "Order Placed");
  const [trackingNumber, setTrackingNumber] = useState(order?.tracking_number || "");
  const [courierNotes, setCourierNotes] = useState(order?.courier_notes || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await adminApi.updateOrderLogistics(order.order_id, {
        shipping_option: shippingOption,
        logistics_status: logisticsStatus,
        tracking_number: trackingNumber.trim(),
        courier_notes: courierNotes.trim(),
      });
      onSaved();
    } catch (err) {
      setError(err?.message || "Unable to update logistics details.");
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <form className="modal compact-modal" onSubmit={submit} onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <span className="overline">ORDER #{order.order_number}</span>
            <h2>Courier &amp; Logistics Details</h2>
            <p>Updates sync live with the customer&apos;s Storefront Order &amp; Tracking view.</p>
          </div>
          <button type="button" onClick={onClose}>
            ×
          </button>
        </div>

        <div className="order-detail-grid">
          <div>
            <small>Customer</small>
            <b>{order.customer_name}</b>
          </div>
          <div>
            <small>Shipping Fee</small>
            <b>{money(order.shipping || 0)}</b>
          </div>
          <div className="full">
            <small>Delivery Address</small>
            <b>
              {[order.delivery_address, order.barangay, order.city, order.province, order.postal_code]
                .filter(Boolean)
                .join(", ")}
            </b>
          </div>
        </div>

        <div className="form-grid">
          <label>
            Courier / Shipping Option
            <select value={shippingOption} onChange={(e) => setShippingOption(e.target.value)}>
              {SHIPPING_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label} ({opt.fee === 0 ? "Free" : `₱${opt.fee}`})
                </option>
              ))}
            </select>
          </label>
          <label>
            Logistics Status
            <select value={logisticsStatus} onChange={(e) => setLogisticsStatus(e.target.value)}>
              {LOGISTICS_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label>
          Tracking Number
          <div style={{ display: "flex", gap: "8px" }}>
            <input
              style={{ flex: 1 }}
              value={trackingNumber}
              onChange={(e) => setTrackingNumber(e.target.value)}
              placeholder="e.g. SPXPH123456789 or LBC987654"
            />
            <button
              type="button"
              className="button secondary"
              onClick={() => setTrackingNumber(generateTrackingCode(shippingOption, order.order_number))}
            >
              Generate
            </button>
          </div>
        </label>

        <label>
          Courier Notes / Tracking Update
          <textarea
            value={courierNotes}
            onChange={(e) => setCourierNotes(e.target.value)}
            placeholder="e.g. Parcel picked up by rider, arrived at sorting hub, or delivered to recipient..."
          />
        </label>

        {Array.isArray(order.logistics_history) && order.logistics_history.length > 0 && (
          <div style={{ maxHeight: "160px", overflowY: "auto", borderTop: "1px solid var(--border)", paddingTop: "10px" }}>
            <small style={{ color: "var(--muted)", fontWeight: 700, display: "block", marginBottom: "6px" }}>
              TRACKING TIMELINE
            </small>
            <div style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px" }}>
              {order.logistics_history.map((ev) => (
                <div key={ev.eventId} style={{ display: "flex", justifyContent: "space-between", gap: "10px" }}>
                  <span>
                    <b>{ev.logisticsStatus}</b>
                    {ev.notes ? ` — ${ev.notes}` : ""}
                  </span>
                  <small style={{ color: "var(--muted)", whiteSpace: "nowrap" }}>
                    {new Date(ev.createdAt).toLocaleString("en-PH")}
                  </small>
                </div>
              ))}
            </div>
          </div>
        )}

        {error && <p className="form-error">{error}</p>}

        <div className="modal-actions">
          <button type="button" className="button secondary" onClick={onClose}>
            Cancel
          </button>
          {(() => {
            const idx = ACTIVE_FLOW.indexOf(logisticsStatus);
            const nextStep = idx >= 0 && idx < ACTIVE_FLOW.length - 1 ? ACTIVE_FLOW[idx + 1] : null;
            return nextStep ? (
              <button
                type="button"
                className="button secondary"
                disabled={saving}
                onClick={() => setLogisticsStatus(nextStep)}
              >
                Next: {nextStep}
              </button>
            ) : null;
          })()}
          <button type="submit" className="button" disabled={saving}>
            {saving ? "Saving…" : "Save Logistics"}
          </button>
        </div>
      </form>
    </div>
  );
}

export default function Logistics() {
  const cached = adminApi.getCached("/api/admin/orders");
  const [orders, setOrders] = useState(cached?.orders || []);
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [query, setQuery] = useState("");
  const [courierFilter, setCourierFilter] = useState("All");
  const [statusFilter, setStatusFilter] = useState("All");
  const [editing, setEditing] = useState(null);

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setLoading(true);
      setError("");
    }
    try {
      const data = await adminApi.getOrders();
      setOrders(data.orders || []);
    } catch (err) {
      if (!silent) setError(err?.message || "Unable to load logistics records.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load({ silent: Boolean(adminApi.getCached("/api/admin/orders")) });
  }, [load]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return orders.filter((order) => {
      const option = order.shipping_option || "Store pickup";
      const logStatus = order.logistics_status || "Order Placed";
      const matchesCourier = courierFilter === "All" || option === courierFilter;
      const matchesStatus = statusFilter === "All" || logStatus === statusFilter;
      const matchesQuery =
        !q ||
        `${order.order_number} ${order.customer_name} ${option} ${order.tracking_number || ""} ${logStatus} ${order.province || ""} ${order.city || ""}`
          .toLowerCase()
          .includes(q);
      return matchesCourier && matchesStatus && matchesQuery;
    });
  }, [orders, query, courierFilter, statusFilter]);

  const inTransitCount = orders.filter((o) =>
    ["Preparing Parcel", "Ready for Pickup", "In Transit"].includes(o.logistics_status || "")
  ).length;
  const deliveredCount = orders.filter((o) => o.logistics_status === "Delivered").length;
  const totalShippingCollected = orders
    .filter((o) => String(o.status || "").toLowerCase() !== "cancelled")
    .reduce((sum, o) => sum + Number(o.shipping || 0), 0);

  if (loading) {
    return (
      <>
        <Header
          title="Transactions & Logistics"
          subtitle="Monitor courier shipments, tracking numbers, and delivery statuses synced with the Storefront."
        />
        <State title="Loading logistics…" detail="Reading courier and order records from Supabase." />
      </>
    );
  }

  return (
    <>
      <Header
        title="Transactions & Logistics"
        subtitle="Monitor courier shipments, tracking numbers, and delivery statuses synced with the Storefront."
        action={
          <button className="button secondary" type="button" onClick={() => void load()}>
            Refresh
          </button>
        }
      />

      {error && <State title="Logistics error" detail={error} error retry={() => void load()} />}
      {message && <div className="form-success module-message">{message}</div>}

      <div className="kpi-row four">
        <Kpi label="Total Shipments" value={String(orders.length)} detail="All database orders" />
        <Kpi label="Active In-Transit" value={String(inTransitCount)} detail="Preparing, pickup, or in transit" />
        <Kpi label="Delivered" value={String(deliveredCount)} detail="Completed courier deliveries" />
        <Kpi label="Shipping Revenue" value={money(totalShippingCollected)} detail="Non-cancelled orders" />
      </div>

      <div className="staff-tools">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search order #, customer, courier, tracking #, or location..."
        />
        <select value={courierFilter} onChange={(e) => setCourierFilter(e.target.value)}>
          <option value="All">All Couriers</option>
          {SHIPPING_OPTIONS.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.label}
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
            "COURIER / OPTION",
            "TRACKING NUMBER",
            "LOGISTICS STATUS",
            "SHIPPING FEE",
            "ORDER DATE",
            "COURIER NOTES",
            "ACTION",
          ]}
          rows={shown.map((order) => [
            <b>{order.order_number}</b>,
            order.customer_name,
            order.shipping_option || "Store pickup",
            order.tracking_number || "—",
            <Status tone={statusTone(order.logistics_status)}>
              {order.logistics_status || "Order Placed"}
            </Status>,
            money(order.shipping || 0),
            displayDate(order.created_at),
            order.courier_notes || "—",
            <button type="button" className="text-action" onClick={() => setEditing(order)}>
              Update Logistics
            </button>,
          ])}
        />
      ) : (
        <div className="empty-state">No logistics records match your filters.</div>
      )}

      {editing && (
        <LogisticsModal
          order={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setMessage("Logistics details updated and synced with Storefront.");
            void load({ silent: true });
          }}
        />
      )}
    </>
  );
}
