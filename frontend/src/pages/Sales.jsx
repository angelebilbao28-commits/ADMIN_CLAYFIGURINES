import { useCallback, useEffect, useState } from "react";
import { Header, Kpi, Status, Table, displayDate, displayStatus, money, peso } from "../components/UI";
import adminApi from "../services/api";

const TAX_RATE = 0.12;
const ORDER_STATUS_OPTIONS = [
  "Pending",
  "Confirmed",
  "Processing",
  "Ready for Delivery",
  "Completed",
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

function salesStatusTone(status) {
  const s = String(status || "").toLowerCase();
  if (s === "delivered" || s === "completed") return "green";
  if (s === "cancelled") return "gray";
  if (["picked up by courier", "in transit", "out for delivery"].includes(s)) return "pink";
  return "yellow";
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

      const rawStatus = displayStatus(rowString(row, ["order_status", "status"], "Pending"));
      const logisticsStatus =
        rawStatus === "Cancelled"
          ? "Cancelled"
          : rowString(row, ["logistics_status"], "Order Placed");
      const paymentMethod = rowString(row, ["payment_method", "payment_type", "payment"], "Not provided");
      const rawPaymentStatus = rowString(row, ["payment_status"], "unverified").toLowerCase();
      let paymentStatus = displayStatus(rawPaymentStatus);
      if (paymentMethod.toLowerCase() === "cash on delivery") {
        if (
          logisticsStatus.toLowerCase() === "delivered" ||
          rawStatus === "Completed" ||
          rawStatus === "Delivered" ||
          ["paid", "approved", "verified"].includes(rawPaymentStatus)
        ) {
          paymentStatus = "Paid";
        } else if (rawStatus === "Cancelled") {
          paymentStatus = "Cancelled";
        } else {
          paymentStatus = "Pending Payment";
        }
      }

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
        paymentMethod,
        paymentStatus,
        shippingOption: rowString(row, ["shipping_option"], "SPX Express"),
        trackingNumber: rowString(row, ["tracking_number"], ""),
        logisticsStatus,
        courierNotes: rowString(row, ["courier_notes"], ""),
        subtotal: rowNumber(row, ["subtotal"]),
        shipping: rowNumber(row, ["shipping"]),
        discount: rowNumber(row, ["discount"]),
        orderStatus: rawStatus,
        status: rawStatus,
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
  const [selected, setSelected] = useState(null);
  const [proofState, setProofState] = useState({ loading: false, data: null, error: "" });
  const [reviewNotes, setReviewNotes] = useState("");
  const [verifyingPayment, setVerifyingPayment] = useState(false);
  const [updatingStatusId, setUpdatingStatusId] = useState("");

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
    if (!selected?.id) {
      setProofState({ loading: false, data: null, error: "" });
      setReviewNotes("");
      return;
    }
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

  const handleOrderStatusChange = async (order, nextStatus) => {
    setUpdatingStatusId(order.id);
    setError("");
    try {
      const res = await adminApi.updateOrderStatus(order.id, nextStatus);
      const updatedOrder = res?.order;
      const resolvedStatus = displayStatus(updatedOrder?.status || nextStatus);
      const resolvedLogistics =
        resolvedStatus === "Cancelled"
          ? "Cancelled"
          : updatedOrder?.logistics_status || order.logisticsStatus;
      if (updatedOrder) {
        adminApi.patchOrderInCache(updatedOrder);
      }
      setOrders((current) =>
        current.map((item) =>
          item.id === order.id
            ? {
                ...item,
                orderStatus: resolvedStatus,
                status: resolvedStatus,
                logisticsStatus: resolvedLogistics,
              }
            : item
        )
      );
      setSelected((current) =>
        current?.id === order.id
          ? {
              ...current,
              orderStatus: resolvedStatus,
              status: resolvedStatus,
              logisticsStatus: resolvedLogistics,
            }
          : current
      );
    } catch (err) {
      setError(`Order status update failed: ${err?.message || "Unknown error"}`);
    } finally {
      setUpdatingStatusId("");
    }
  };

  const normalizedQuery = query.trim().toLowerCase();
  const shown = orders.filter(
    (order) =>
      !normalizedQuery ||
      `${order.orderNumber} ${order.customerName} ${order.customerEmail} ${order.customerPhone} ${order.paymentMethod} ${order.paymentStatus} ${order.shippingOption} ${order.trackingNumber} ${order.logisticsStatus} ${order.totalAmount} ${order.deliveryAddress} ${order.items
        .map((item) => item.productName)
        .join(" ")}`
        .toLowerCase()
        .includes(normalizedQuery)
  );

  const isOrderValidForSales = (order) => {
    const os = String(order.orderStatus || "").toLowerCase();
    const ls = String(order.logisticsStatus || "").toLowerCase();
    const st = String(order.status || "").toLowerCase();
    const ps = String(order.paymentStatus || "").toLowerCase();
    if (os === "cancelled" || ls === "cancelled" || st === "cancelled") return false;
    if (["failed", "refunded", "cancelled"].includes(ps)) return false;
    return os === "completed" || os === "delivered" || ls === "delivered";
  };

  const now = new Date();
  const monthlyOrders = orders.filter((order) => {
    const date = new Date(order.orderDate);
    return (
      !Number.isNaN(date.getTime()) &&
      date.getMonth() === now.getMonth() &&
      date.getFullYear() === now.getFullYear() &&
      isOrderValidForSales(order)
    );
  });
  const monthlyRevenue = monthlyOrders.reduce((sum, order) => sum + order.totalAmount, 0);
  const completedOrders = orders.filter(isOrderValidForSales);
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
    <select
      key={`sales-status-${order.id}`}
      className="status-select"
      value={order.orderStatus}
      disabled={updatingStatusId === order.id}
      onChange={(e) => void handleOrderStatusChange(order, e.target.value)}
    >
      {ORDER_STATUS_OPTIONS.map((st) => (
        <option key={st} value={st}>
          {st}
        </option>
      ))}
    </select>,
    <div>
      <Status tone={salesStatusTone(order.logisticsStatus)}>
        {order.logisticsStatus}
      </Status>
      <small style={{ display: "block", color: "var(--muted)", marginTop: "4px" }}>
        {order.shippingOption}
        {order.trackingNumber ? ` · #${order.trackingNumber}` : ""}
      </small>
    </div>,
    <button className="text-action" onClick={() => setSelected(order)}>
      View Order
    </button>,
  ]);

  return (
    <>
      <Header
        title="Sales Management"
        subtitle="Process customer orders and verify GCash and COD payments."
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
              detail={`${monthlyOrders.length} successful/delivered orders this month`}
            />
            <Kpi label="Total Orders" value={String(orders.length)} detail="Actual database records" />
            <Kpi
              label="Average Order Value"
              value={money(Math.round(averageOrder))}
              detail="Successful/delivered orders only"
            />
          </div>

          {orders.length === 0 ? (
            <div className="empty-state">No orders are available for this manager account.</div>
          ) : shown.length === 0 ? (
            <div className="empty-state">No orders match your search.</div>
          ) : (
            <Table
              headers={["ORDER NUMBER", "CUSTOMER", "PRODUCTS", "ORDER DATE", "TOTAL", "PAYMENT", "ORDER STATUS", "LOGISTICS STATUS", "ACTION"]}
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
              <div>
                <small>Order Status</small>
                <div>
                  <select
                    className="status-select"
                    value={selected.orderStatus}
                    disabled={updatingStatusId === selected.id}
                    onChange={(e) => void handleOrderStatusChange(selected, e.target.value)}
                  >
                    {ORDER_STATUS_OPTIONS.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <small>Logistics Status</small>
                <div>
                  <Status tone={salesStatusTone(selected.logisticsStatus)}>
                    {selected.logisticsStatus}
                  </Status>
                </div>
              </div>
              <div className="full">
                <small>Delivery Address</small>
                <b>{selected.deliveryAddress}</b>
              </div>
            </div>

            {selected.paymentMethod === "Cash on Delivery" ? (
              <div className="payment-verify-panel">
                <div className="payment-verify-head">
                  <div>
                    <h3>Cash on Delivery Payment</h3>
                    <small>Automatically marked Paid once the order is delivered.</small>
                  </div>
                  <Status
                    tone={
                      selected.paymentStatus === "Paid"
                        ? "green"
                        : selected.paymentStatus === "Cancelled"
                          ? "gray"
                          : "yellow"
                    }
                  >
                    {selected.paymentStatus}
                  </Status>
                </div>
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
              {(() => {
                const netBeforeVat = Math.max(0, selected.subtotal - selected.discount);
                const vatAmount = (netBeforeVat * TAX_RATE) / (1 + TAX_RATE);
                const salesExcludingVat = netBeforeVat - vatAmount;
                return (
                  <>
                    <span>
                      Subtotal {peso(selected.subtotal)} · Shipping {peso(selected.shipping)} · Discount{" "}
                      {peso(selected.discount)} · Included VAT (12%) {peso(vatAmount)} ·{" "}
                      <b>Sales excluding VAT: {peso(salesExcludingVat)}</b>
                    </span>
                    <div style={{ textAlign: "right" }}>
                      <small style={{ display: "block", color: "var(--muted)", fontWeight: 600 }}>
                        Customer pays
                      </small>
                      <strong>{peso(selected.totalAmount)}</strong>
                    </div>
                  </>
                );
              })()}
            </div>
          </section>
        </div>
      )}
    </>
  );
}
