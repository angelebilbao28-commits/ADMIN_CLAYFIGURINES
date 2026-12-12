import { useCallback, useEffect, useState } from "react";
import { Header, Kpi, Status, Table, displayDate, displayStatus, money } from "../components/UI";
import adminApi from "../services/api";

const TAX_RATE = 0.12;
const orderStatuses = ["Pending", "Confirmed", "Processing", "Ready for Delivery", "Completed", "Cancelled"];
const SHIPPING_OPTIONS = ["Store pickup", "SPX Express", "J&T Express", "LBC Express"];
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

function rowString(row, keys, fallback = "") {
  for (const key of keys) {
    const value = row?.[key];
    if (typeof value === "string" && value.trim()) return value;
    if (typeof value === "number") return String(value);
    if (value && typeof value === "object") {
      return Object.values(value).filter(Boolean).join(", ");
    }
  }
  return fallback;
}

function rowNumber(row, keys) {
  for (const key of keys) {
    const value = Number(row?.[key]);
    if (Number.isFinite(value)) return value;
  }
  return 0;
}

function normalizeSalesRecords(orderRows, itemRows) {
  const normalizedItems = itemRows.map((row, index) => ({
    id: rowString(row, ["id", "order_item_id"], `item-${index}`),
    orderId: rowString(row, ["order_id", "orderId"]),
    productId: rowString(row, ["product_id", "productId"]),
    productName: rowString(row, ["product_name", "name", "title", "product"], "Product"),
    quantity: rowNumber(row, ["quantity", "qty"]) || 1,
    unitPrice: rowNumber(row, ["unit_price", "price", "product_price"]),
    customization: rowString(row, ["customization_details", "customization", "custom_options", "notes"], "None"),
    raw: row,
  }));

  return orderRows
    .map((row, index) => {
      const id = rowString(row, ["id", "order_id"], `order-${index}`);
      const items = normalizedItems.filter((item) => item.orderId === id);
      const storedTotal = rowNumber(row, ["total_amount", "total", "grand_total", "amount"]);
      const addressParts = ["delivery_address", "barangay", "city", "province", "postal_code"]
        .map((key) => rowString(row, [key]))
        .filter(Boolean);

      return {
        id,
        orderNumber: rowString(row, ["order_number", "order_no", "reference_number", "transaction_id"], id),
        customerId: rowString(row, ["user_id", "customer_id"]),
        customerName: rowString(row, ["customer_name", "full_name", "recipient_name", "shipping_name"], "Customer"),
        customerEmail: rowString(row, ["customer_email", "email"], "Not provided"),
        customerPhone: rowString(row, ["customer_mobile", "customer_phone", "phone", "contact_number"], "Not provided"),
        deliveryAddress: addressParts.join(", ") || rowString(row, ["shipping_address", "address"], "Not provided"),
        orderDate: rowString(row, ["created_at", "order_date", "placed_at", "date"]),
        totalAmount: storedTotal || items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0),
        paymentMethod: rowString(row, ["payment_method", "payment_type", "payment"], "Not provided"),
        paymentStatus: displayStatus(rowString(row, ["payment_status"], "Unverified")),
        shippingOption: rowString(row, ["shipping_option"], "Store pickup"),
        trackingNumber: rowString(row, ["tracking_number"], ""),
        logisticsStatus: rowString(row, ["logistics_status"], "Order Placed"),
        courierNotes: rowString(row, ["courier_notes"], ""),
        subtotal: rowNumber(row, ["subtotal"]),
        shipping: rowNumber(row, ["shipping"]),
        discount: rowNumber(row, ["discount"]),
        status: displayStatus(rowString(row, ["order_status", "status"], "Pending")),
        statusHistory: Array.isArray(row.status_history) ? row.status_history : [],
        items,
        raw: row,
      };
    })
    .sort((a, b) => new Date(b.orderDate).getTime() - new Date(a.orderDate).getTime());
}

export default function Sales() {
  const cached = adminApi.getCached("/api/admin/orders");
  const [orders, setOrders] = useState(() =>
    cached ? normalizeSalesRecords(cached.orders || [], cached.order_items || []) : []
  );
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [selected, setSelected] = useState(null);
  const [updatingId, setUpdatingId] = useState("");
  const [notice, setNotice] = useState("");
  const [proofState, setProofState] = useState({ loading: false, data: null, error: "" });
  const [reviewNotes, setReviewNotes] = useState("");
  const [verifyingPayment, setVerifyingPayment] = useState(false);
  const [logisticsForm, setLogisticsForm] = useState({
    shippingOption: "Store pickup",
    trackingNumber: "",
    logisticsStatus: "Order Placed",
    courierNotes: "",
  });
  const [savingLogistics, setSavingLogistics] = useState(false);

  const loadOrders = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setLoading(true);
      setError("");
    }
    try {
      const data = await adminApi.getOrders();
      setOrders(normalizeSalesRecords(data.orders || [], data.order_items || []));
    } catch (err) {
      if (!silent) setError(err?.message || "Unable to load orders.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOrders({ silent: Boolean(adminApi.getCached("/api/admin/orders")) });
  }, [loadOrders]);

  useEffect(() => {
    const onFocus = () => {
      if (!selected) void loadOrders({ silent: true });
    };
    const timer = window.setInterval(() => {
      if (!selected) void loadOrders({ silent: true });
    }, 15000);
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.clearInterval(timer);
    };
  }, [loadOrders, selected]);

  useEffect(() => {
    if (!selected?.id) {
      setProofState({ loading: false, data: null, error: "" });
      setReviewNotes("");
      return;
    }
    setLogisticsForm({
      shippingOption: selected.shippingOption || "Store pickup",
      trackingNumber: selected.trackingNumber || "",
      logisticsStatus: selected.logisticsStatus || "Order Placed",
      courierNotes: selected.courierNotes || "",
    });
    let active = true;
    setProofState({ loading: true, data: null, error: "" });
    adminApi
      .getOrderPaymentProof(selected.id)
      .then((data) => {
        if (!active) return;
        setProofState({ loading: false, data, error: "" });
        setReviewNotes(data?.payment?.reviewNotes || "");
      })
      .catch((err) => {
        if (!active) return;
        setProofState({
          loading: false,
          data: null,
          error: err?.message || "Unable to load payment proof.",
        });
      });
    return () => {
      active = false;
    };
  }, [selected?.id]);

  const handlePaymentVerification = async (decision) => {
    if (!selected) return;
    setVerifyingPayment(true);
    setError("");
    try {
      const res = await adminApi.verifyOrderPayment(selected.id, {
        decision,
        notes: reviewNotes.trim() || null,
      });
      const updatedStatusLabel = displayStatus(res?.order?.payment_status || decision);
      setSelected((current) =>
        current?.id === selected.id
          ? { ...current, paymentStatus: updatedStatusLabel }
          : current
      );
      const refreshedProof = await adminApi.getOrderPaymentProof(selected.id);
      setProofState({ loading: false, data: refreshedProof, error: "" });
      await loadOrders({ silent: true });
    } catch (err) {
      setError(`Payment verification failed: ${err?.message || "Unknown error"}`);
    } finally {
      setVerifyingPayment(false);
    }
  };

  const saveLogistics = async (event) => {
    event.preventDefault();
    if (!selected) return;
    setSavingLogistics(true);
    setError("");
    setNotice("");
    try {
      const res = await adminApi.updateOrderLogistics(selected.id, {
        shipping_option: logisticsForm.shippingOption,
        tracking_number: logisticsForm.trackingNumber.trim(),
        logistics_status: logisticsForm.logisticsStatus,
        courier_notes: logisticsForm.courierNotes.trim(),
      });
      const updated = res?.order || {};
      setSelected((current) =>
        current?.id === selected.id
          ? {
              ...current,
              shippingOption: updated.shipping_option || logisticsForm.shippingOption,
              trackingNumber: updated.tracking_number || "",
              logisticsStatus: updated.logistics_status || logisticsForm.logisticsStatus,
              courierNotes: updated.courier_notes || "",
              shipping: Number(updated.shipping ?? current.shipping),
              totalAmount: Number(updated.total_amount ?? current.totalAmount),
            }
          : current
      );
      await loadOrders({ silent: true });
      setNotice(`Logistics updated for Order #${selected.orderNumber}.`);
    } catch (err) {
      setError(`Logistics update failed: ${err?.message || "Unknown error"}`);
    } finally {
      setSavingLogistics(false);
    }
  };

  const updateStatus = async (order, nextStatus) => {
    setUpdatingId(order.id);
    setError("");
    setNotice("");
    try {
      const res = await adminApi.updateOrderStatus(order.id, nextStatus);
      await loadOrders({ silent: true });
      const updatedHistory = Array.isArray(res?.order?.status_history)
        ? res.order.status_history
        : undefined;
      setSelected((current) =>
        current?.id === order.id
          ? {
              ...current,
              status: nextStatus,
              ...(updatedHistory ? { statusHistory: updatedHistory } : {}),
            }
          : current
      );
      setNotice(`Order #${order.orderNumber} updated to ${nextStatus} and synced with Storefront.`);
    } catch (err) {
      setError(`Status update failed: ${err?.message || "Unknown error"}`);
    } finally {
      setUpdatingId("");
    }
  };

  const normalizedQuery = query.trim().toLowerCase();
  const shown = orders.filter(
    (order) =>
      (statusFilter === "All" || order.status === statusFilter) &&
      (!normalizedQuery ||
        `${order.orderNumber} ${order.customerName} ${order.customerEmail} ${order.customerPhone} ${order.paymentMethod} ${order.paymentStatus} ${order.shippingOption} ${order.trackingNumber} ${order.logisticsStatus} ${order.status} ${order.totalAmount} ${order.deliveryAddress} ${order.items
          .map((item) => item.productName)
          .join(" ")}`
          .toLowerCase()
          .includes(normalizedQuery))
  );

  const now = new Date();
  const monthlyOrders = orders.filter((order) => {
    const date = new Date(order.orderDate);
    return (
      !Number.isNaN(date.getTime()) &&
      date.getMonth() === now.getMonth() &&
      date.getFullYear() === now.getFullYear() &&
      order.status !== "Cancelled"
    );
  });
  const monthlyRevenue = monthlyOrders.reduce((sum, order) => sum + order.totalAmount, 0);
  const completedOrders = orders.filter((order) => order.status !== "Cancelled");
  const averageOrder = completedOrders.length
    ? completedOrders.reduce((sum, order) => sum + order.totalAmount, 0) / completedOrders.length
    : 0;

  const rows = shown.map((order) => [
    <b>{order.orderNumber}</b>,
    order.customerName,
    order.items.map((item) => `${item.productName} ×${item.quantity}`).join(", ") || "No items",
    displayDate(order.orderDate),
    money(order.totalAmount),
    `${order.paymentMethod} · ${order.paymentStatus}`,
    <div>
      <b>{order.shippingOption}</b>
      <small style={{ display: "block", color: "var(--muted)" }}>
        {order.logisticsStatus}
        {order.trackingNumber ? ` · #${order.trackingNumber}` : ""}
      </small>
    </div>,
    <select
      className="status-select"
      value={order.status}
      disabled={updatingId === order.id}
      onChange={(event) => void updateStatus(order, event.target.value)}
    >
      {orderStatuses.map((status) => (
        <option key={status}>{status}</option>
      ))}
    </select>,
    <button className="text-action" onClick={() => setSelected(order)}>
      View Order
    </button>,
  ]);

  return (
    <>
      <Header
        title="Sales Management"
        subtitle="Process customer orders, verify GCash and COD payments, and update fulfillment statuses."
        action={
          <div className="header-actions">
            <button className="button secondary" onClick={() => void loadOrders()}>
              Refresh
            </button>
            <input
              className="filter-pill sales-search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search orders or customers..."
            />
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
              <option>All</option>
              {orderStatuses.map((status) => (
                <option key={status}>{status}</option>
              ))}
            </select>
          </div>
        }
      />

      {error && (
        <div className="data-state error-state">
          <b>Sales data error</b>
          <span>{error}</span>
          <button onClick={() => void loadOrders()}>Try Again</button>
        </div>
      )}
      {notice && <div className="form-success module-message">{notice}</div>}

      {loading ? (
        <div className="data-state">
          <b>Loading orders…</b>
          <span>Connecting to the studio database.</span>
        </div>
      ) : (
        <>
          <div className="kpi-row three">
            <Kpi
              label="Monthly Revenue"
              value={money(monthlyRevenue)}
              detail={`${monthlyOrders.length} non-cancelled orders this month`}
            />
            <Kpi label="Total Orders" value={String(orders.length)} detail="Actual database records" />
            <Kpi
              label="Average Order Value"
              value={money(Math.round(averageOrder))}
              detail="Excludes cancelled orders"
            />
          </div>

          {orders.length === 0 ? (
            <div className="empty-state">No orders are available for this manager account.</div>
          ) : shown.length === 0 ? (
            <div className="empty-state">No orders match the selected search and status filters.</div>
          ) : (
            <Table
              headers={["ORDER NUMBER", "CUSTOMER", "PRODUCTS", "ORDER DATE", "TOTAL", "PAYMENT", "LOGISTICS", "STATUS", "ACTION"]}
              rows={rows}
            />
          )}
        </>
      )}

      {selected && (
        <div className="modal-backdrop" onMouseDown={() => setSelected(null)}>
          <section className="modal order-detail-modal" onMouseDown={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <span className="overline">ORDER {selected.orderNumber}</span>
                <h2>Order Details</h2>
                <p>Placed {displayDate(selected.orderDate)}</p>
              </div>
              <button type="button" onClick={() => setSelected(null)}>
                ×
              </button>
            </div>
            <div className="order-detail-grid">
              <div>
                <small>Customer</small>
                <b>{selected.customerName}</b>
              </div>
              <div>
                <small>Email</small>
                <b>{selected.customerEmail}</b>
              </div>
              <div>
                <small>Phone</small>
                <b>{selected.customerPhone}</b>
              </div>
              <div>
                <small>Payment</small>
                <b>
                  {selected.paymentMethod} · {selected.paymentStatus}
                </b>
              </div>
              <div className="full">
                <small>Delivery Address</small>
                <b>{selected.deliveryAddress}</b>
              </div>
            </div>
            <div className="order-status-control">
              <label>
                Order Status
                <select
                  value={selected.status}
                  disabled={updatingId === selected.id}
                  onChange={(event) => void updateStatus(selected, event.target.value)}
                >
                  {orderStatuses.map((status) => (
                    <option key={status}>{status}</option>
                  ))}
                </select>
              </label>
            </div>

            <form className="payment-verify-panel" onSubmit={saveLogistics}>
              <div className="payment-verify-head">
                <div>
                  <h3>Logistics &amp; Courier Monitoring</h3>
                  <small>Manage courier option, tracking number, and delivery status synced with the Storefront.</small>
                </div>
                <Status tone={logisticsForm.logisticsStatus === "Delivered" ? "green" : logisticsForm.logisticsStatus === "Cancelled" ? "gray" : "pink"}>
                  {logisticsForm.logisticsStatus}
                </Status>
              </div>
              <div className="form-grid">
                <label>
                  Shipping Option / Courier
                  <select
                    value={logisticsForm.shippingOption}
                    onChange={(e) =>
                      setLogisticsForm((f) => ({ ...f, shippingOption: e.target.value }))
                    }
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
                    value={logisticsForm.logisticsStatus}
                    onChange={(e) =>
                      setLogisticsForm((f) => ({ ...f, logisticsStatus: e.target.value }))
                    }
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
                    value={logisticsForm.trackingNumber}
                    onChange={(e) =>
                      setLogisticsForm((f) => ({ ...f, trackingNumber: e.target.value }))
                    }
                    placeholder="e.g. SPXPH123456789"
                  />
                </label>
                <label>
                  Courier / Rider Notes
                  <input
                    value={logisticsForm.courierNotes}
                    onChange={(e) =>
                      setLogisticsForm((f) => ({ ...f, courierNotes: e.target.value }))
                    }
                    placeholder="e.g. Picked up from Cebu hub"
                  />
                </label>
              </div>
              <div className="modal-actions">
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => {
                    const prefix =
                      logisticsForm.shippingOption === "SPX Express"
                        ? "SPX"
                        : logisticsForm.shippingOption === "J&T Express"
                          ? "JNT"
                          : logisticsForm.shippingOption === "LBC Express"
                            ? "LBC"
                            : "PKP";
                    const code = `${prefix}${Date.now().toString().slice(-8)}`;
                    setLogisticsForm((f) => ({ ...f, trackingNumber: code }));
                  }}
                >
                  Generate Tracking #
                </button>
                <button type="submit" className="button" disabled={savingLogistics}>
                  {savingLogistics ? "Saving Logistics…" : "Save Logistics"}
                </button>
              </div>
            </form>

            {selected.statusHistory?.length > 0 && (
              <div style={{ marginBottom: "16px" }}>
                <h3>Order Status History</h3>
                <div className="order-items">
                  {selected.statusHistory.map((entry) => (
                    <article key={entry.historyId}>
                      <div>
                        <b>
                          {entry.previousStatus
                            ? `${displayStatus(entry.previousStatus)} → ${displayStatus(entry.newStatus)}`
                            : displayStatus(entry.newStatus)}
                        </b>
                        <span>
                          {new Date(entry.createdAt).toLocaleString("en-PH")}
                          {entry.updatedByRole ? ` · ${entry.updatedByRole}` : ""}
                          {entry.notes ? ` · ${entry.notes}` : ""}
                        </span>
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            )}

            {selected.paymentMethod === "Cash on Delivery" ? (
              <div className="payment-verify-panel">
                <div className="payment-verify-head">
                  <div>
                    <h3>Cash on Delivery Payment</h3>
                    <small>Collect cash upon delivery and mark paid when received.</small>
                  </div>
                  <Status tone={selected.paymentStatus === "Approved" ? "green" : "yellow"}>
                    {selected.paymentStatus}
                  </Status>
                </div>
                {selected.paymentStatus !== "Approved" && selected.status !== "Cancelled" && (
                  <div className="modal-actions">
                    <button
                      type="button"
                      className="button"
                      disabled={verifyingPayment}
                      onClick={() => void handlePaymentVerification("approved")}
                    >
                      {verifyingPayment ? "Saving…" : "Mark COD Payment Received"}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="payment-verify-panel">
                <div className="payment-verify-head">
                  <div>
                    <h3>Payment Proof &amp; Verification</h3>
                    <small>
                      {selected.paymentMethod}
                      {proofState.data?.payment_reference
                        ? ` · Ref: ${proofState.data.payment_reference}`
                        : ""}
                    </small>
                  </div>
                  <Status
                    tone={
                      selected.paymentStatus === "Approved"
                        ? "green"
                        : selected.paymentStatus === "Rejected"
                          ? "gray"
                          : "yellow"
                    }
                  >
                    {selected.paymentStatus}
                  </Status>
                </div>

                {proofState.loading ? (
                  <p className="tax-note">Loading submitted proof of payment…</p>
                ) : proofState.error ? (
                  <p className="form-error">{proofState.error}</p>
                ) : proofState.data?.signedUrl ? (
                  <div className="proof-preview-card">
                    <img src={proofState.data.signedUrl} alt="Customer payment proof" />
                    <div>
                      <b>{proofState.data.payment?.fileName || "Payment Screenshot"}</b>
                      <a
                        href={proofState.data.signedUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-action"
                      >
                        Open Full Screenshot →
                      </a>
                    </div>
                  </div>
                ) : (
                  <p className="tax-note">No payment proof image has been uploaded by the customer yet.</p>
                )}

                <label>
                  Manager Review Notes
                  <input
                    value={reviewNotes}
                    onChange={(event) => setReviewNotes(event.target.value)}
                    placeholder="Optional note for approval or rejection reason"
                  />
                </label>
                <div className="modal-actions">
                  <button
                    type="button"
                    className="button danger"
                    disabled={verifyingPayment}
                    onClick={() => void handlePaymentVerification("rejected")}
                  >
                    {verifyingPayment ? "Saving…" : "Reject Payment"}
                  </button>
                  <button
                    type="button"
                    className="button"
                    disabled={verifyingPayment}
                    onClick={() => void handlePaymentVerification("approved")}
                  >
                    {verifyingPayment ? "Saving…" : "Approve Payment"}
                  </button>
                </div>
              </div>
            )}
            <h3>Ordered Products</h3>
            <div className="order-items">
              {selected.items.length ? (
                selected.items.map((item) => (
                  <article key={item.id}>
                    <div>
                      <b>{item.productName}</b>
                      <span>Quantity: {item.quantity}</span>
                      {item.customization !== "None" && <span>Customization: {item.customization}</span>}
                    </div>
                    <strong>
                      {money(item.unitPrice)} each
                      <br />
                      {money(item.unitPrice * item.quantity)}
                    </strong>
                  </article>
                ))
              ) : (
                <p>No order items are visible under the current access policy.</p>
              )}
            </div>
            <div className="order-total">
              <span>
                Subtotal {money(selected.subtotal)} · VAT included{" "}
                {money((selected.subtotal * TAX_RATE) / (1 + TAX_RATE))} · Shipping {money(selected.shipping)} · Discount{" "}
                {money(selected.discount)}
              </span>
              <strong>{money(selected.totalAmount)}</strong>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
