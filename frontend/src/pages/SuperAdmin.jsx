import { useCallback, useEffect, useMemo, useState } from "react";
import { Header, Kpi, ProductImage, State, Status, Table, dateLabel, displayStatus, money, peso } from "../components/UI";
import superAdminApi from "../services/superAdminApi";

const TABS = [
  { key: "organizations", label: "Organizations" },
  { key: "products", label: "Products & Images" },
  { key: "finished", label: "Finished Products" },
  { key: "materials", label: "Raw Materials" },
  { key: "orders", label: "Orders & Payments" },
  { key: "customers", label: "Customers" },
  { key: "reports", label: "Reports" },
];

export default function SuperAdmin({ superAdmin, onLogout }) {
  const [tab, setTab] = useState("organizations");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [proofState, setProofState] = useState({ loading: false, data: null, error: "" });
  const [editingOrg, setEditingOrg] = useState(null);
  const [orgSaving, setOrgSaving] = useState(false);

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setLoading(true);
      setError("");
    }
    try {
      const overview = await superAdminApi.getOverview();
      setData(overview);
      setError("");
    } catch (err) {
      if (!silent) setError(err?.message || "Unable to load Super Admin overview.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const onFocus = () => {
      if (!selectedOrder && !editingOrg) void load({ silent: true });
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [load, selectedOrder, editingOrg]);

  useEffect(() => {
    if (!selectedOrder?.order_id) {
      setProofState({ loading: false, data: null, error: "" });
      return;
    }
    let active = true;
    setProofState({ loading: true, data: null, error: "" });
    superAdminApi
      .getOrderPaymentProof(selectedOrder.order_id)
      .then((res) => {
        if (active) setProofState({ loading: false, data: res, error: "" });
      })
      .catch((err) => {
        if (active) setProofState({ loading: false, data: null, error: err?.message || "Unable to load proof." });
      });
    return () => {
      active = false;
    };
  }, [selectedOrder?.order_id]);

  const organizations = data?.organizations || [];
  const products = data?.products || [];
  const categories = data?.categories || [];
  const rawMaterials = data?.raw_materials || [];
  const orders = data?.orders || [];
  const orderItems = data?.order_items || [];
  const customers = data?.customers || [];
  const staff = data?.staff || [];
  const transactions = data?.inventory_transactions || [];

  const categoryMap = useMemo(
    () => new Map(categories.map((c) => [c.category_id, c.category_name])),
    [categories]
  );

  const validOrders = orders.filter((o) => String(o.status || "").toLowerCase() !== "cancelled");
  const totalRevenue = validOrders.reduce((sum, o) => sum + Number(o.total_amount || 0), 0);
  const totalShipping = validOrders.reduce((sum, o) => sum + Number(o.shipping || 0), 0);
  const totalDiscount = validOrders.reduce((sum, o) => sum + Number(o.discount || 0), 0);
  const totalStockUnits = products.reduce((sum, p) => sum + Number(p.stock_quantity || 0), 0);

  const saveOrganizationName = async (event) => {
    event.preventDefault();
    if (!editingOrg) return;
    const form = new FormData(event.currentTarget);
    const organizationName = String(form.get("organization_name") || "").trim();
    if (!organizationName) return;
    setOrgSaving(true);
    try {
      const id = editingOrg.settings_id || editingOrg.organization_id;
      await superAdminApi.updateOrganization(id, { organization_name: organizationName });
      setEditingOrg(null);
      await load();
    } catch (err) {
      setError(err?.message || "Unable to update organization.");
    } finally {
      setOrgSaving(false);
    }
  };

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <img src="/assets/32708.png" alt="MiniLikha" />
          <span>MINILIKHA · SUPER ADMIN</span>
        </div>
        <nav>
          {TABS.map((item) => (
            <button
              key={item.key}
              className={tab === item.key ? "active" : ""}
              onClick={() => {
                setTab(item.key);
                setQuery("");
              }}
            >
              {item.label}
            </button>
          ))}
        </nav>
        <div className="account">
          <span className="avatar">SA</span>
          <span>
            <b>{superAdmin?.full_name || "Super Admin"}</b>
            <small>{superAdmin?.email || "MINILIKHA"}</small>
          </span>
          <button type="button" onClick={onLogout} title="Sign Out">
            Exit
          </button>
        </div>
      </aside>

      <div className="workspace">
        <header className="topbar">
          <b>MINILIKHA Parent System · Multi-Organization Overview</b>
          <div className="header-actions">
            <button className="button secondary" type="button" onClick={() => void load()}>
              Refresh Sync
            </button>
            <button className="button danger" type="button" onClick={onLogout}>
              Sign Out
            </button>
          </div>
        </header>

        <main>
          <Header
            title="MINILIKHA Super Admin"
            subtitle="Synchronized parent visibility across organizations, products, raw materials, finished stock, customers, orders, and reports"
          />

          {error && <State title="Super Admin sync error" detail={error} error retry={() => void load()} />}

          {loading ? (
            <State title="Synchronizing MINILIKHA data…" detail="Fetching live organization records from Supabase." />
          ) : (
            <>
              <div className="kpi-row four">
                <Kpi
                  label="Organizations"
                  value={String(organizations.length)}
                  detail="Clay Figurines active under MINILIKHA"
                />
                <Kpi
                  label="Catalog Revenue"
                  value={money(totalRevenue)}
                  detail={`${validOrders.length} non-cancelled orders`}
                />
                <Kpi
                  label="Finished Stock Units"
                  value={String(totalStockUnits)}
                  detail={`${products.filter((p) => Number(p.stock_quantity || 0) > 0).length} of ${products.length} available`}
                />
                <Kpi
                  label="Raw Materials & Customers"
                  value={`${rawMaterials.length} / ${customers.length}`}
                  detail={`${staff.length} authorized organization staff`}
                />
              </div>

              {tab !== "reports" && tab !== "organizations" && (
                <div className="staff-tools">
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={`Search ${tab}...`}
                  />
                </div>
              )}

              {tab === "organizations" && (
                <div className="module-report-grid">
                  <Table
                    headers={["ORGANIZATION", "PARENT SYSTEM", "CURRENCY", "VAT RATE", "PRODUCTS", "ORDERS", "STAFF", "STATUS", "ACTION"]}
                    rows={organizations.map((org) => [
                      <b>{org.organization_name}</b>,
                      org.parent_system || "MINILIKHA",
                      org.currency_code || "PHP",
                      `${Math.round(Number(org.vat_rate ?? 0.12) * 100)}%`,
                      products.length,
                      orders.length,
                      staff.length,
                      <Status tone="green">{org.status || "Active"}</Status>,
                      <button className="text-action" type="button" onClick={() => setEditingOrg(org)}>
                        Edit Organization
                      </button>,
                    ])}
                  />
                  <section className="panel missing-schema-panel">
                    <p>
                      Super Admin has full read and oversight access across the MINILIKHA hierarchy. Changes saved in the Clay Figurines organization dashboard appear here immediately.
                    </p>
                  </section>
                </div>
              )}

              {tab === "products" && (
                <Table
                  headers={["PRODUCT", "SKU", "CATEGORY", "PRICE", "STOCK", "AVAILABILITY", "UPDATED"]}
                  rows={products
                    .filter((p) => `${p.product_name} ${p.sku}`.toLowerCase().includes(query.toLowerCase()))
                    .map((p) => [
                      <span className="table-product">
                        <ProductImage product={p} />
                        <b>{p.product_name}</b>
                      </span>,
                      p.sku,
                      categoryMap.get(p.category_id ?? "") || "Uncategorized",
                      peso(p.price),
                      p.stock_quantity,
                      <Status tone={p.stock_quantity > 0 ? "green" : "gray"}>
                        {p.stock_quantity > 0 ? "Available" : "Out of Stock"}
                      </Status>,
                      dateLabel(p.updated_at),
                    ])}
                />
              )}

              {tab === "finished" && (
                <Table
                  headers={["FINISHED PRODUCT", "SKU", "CATEGORY", "ON HAND", "LOW STOCK AT", "AVAILABILITY"]}
                  rows={products
                    .filter((p) => `${p.product_name} ${p.sku}`.toLowerCase().includes(query.toLowerCase()))
                    .map((p) => {
                      const qty = Number(p.stock_quantity || 0);
                      const threshold = Number(p.low_stock_threshold ?? 5);
                      return [
                        <span className="table-product">
                          <ProductImage product={p} />
                          <b>{p.product_name}</b>
                        </span>,
                        p.sku,
                        categoryMap.get(p.category_id ?? "") || "Uncategorized",
                        qty,
                        threshold,
                        <Status tone={qty <= 0 ? "gray" : qty <= threshold ? "yellow" : "green"}>
                          {qty <= 0 ? "Out of Stock" : qty <= threshold ? "Available · Low Stock" : "Available"}
                        </Status>,
                      ];
                    })}
                />
              )}

              {tab === "materials" && (
                <Table
                  headers={["RAW MATERIAL", "CATEGORY", "AVAILABLE", "UNIT", "MINIMUM", "COST / UNIT", "SUPPLIER", "STATUS"]}
                  rows={rawMaterials
                    .filter((m) => `${m.material_name} ${m.material_category}`.toLowerCase().includes(query.toLowerCase()))
                    .map((m) => {
                      const qty = Number(m.quantity_available ?? 0);
                      const min = Number(m.minimum_stock_level ?? 0);
                      return [
                        <span className="table-product">
                          {m.image_url ? (
                            <img src={m.image_url} alt={m.material_name} />
                          ) : (
                            <span className="stock-placeholder" aria-label="No material image" />
                          )}
                          <b>{m.material_name}</b>
                        </span>,
                        m.material_category,
                        qty,
                        m.unit_of_measure,
                        min,
                        peso(m.cost_per_unit),
                        m.supplier_name || "—",
                        <Status tone={qty <= min ? "yellow" : "green"}>
                          {qty <= 0 ? "Out of Stock" : qty <= min ? "Low Stock" : "Sufficient"}
                        </Status>,
                      ];
                    })}
                />
              )}

              {tab === "orders" && (
                <Table
                  headers={["ORDER NUMBER", "CUSTOMER", "DATE", "PAYMENT", "PAYMENT STATUS", "ORDER STATUS", "TOTAL", "ACTION"]}
                  rows={orders
                    .filter((o) =>
                      `${o.order_number} ${o.customer_name} ${o.customer_email}`.toLowerCase().includes(query.toLowerCase())
                    )
                    .map((o) => [
                      <b>{o.order_number}</b>,
                      o.customer_name,
                      dateLabel(o.created_at),
                      o.payment_method,
                      <Status tone={o.payment_status === "approved" ? "green" : o.payment_status === "rejected" ? "gray" : "yellow"}>
                        {displayStatus(o.payment_status || "unverified")}
                      </Status>,
                      <Status tone={String(o.status).toLowerCase() === "cancelled" ? "gray" : "pink"}>
                        {displayStatus(o.status)}
                      </Status>,
                      money(o.total_amount),
                      <button className="text-action" type="button" onClick={() => setSelectedOrder(o)}>
                        Inspect Order
                      </button>,
                    ])}
                />
              )}

              {tab === "customers" && (
                <Table
                  headers={["CUSTOMER", "EMAIL", "PHONE", "ORDERS", "SPENT", "STATUS"]}
                  rows={customers
                    .filter((c) => `${c.full_name} ${c.email}`.toLowerCase().includes(query.toLowerCase()))
                    .map((c) => {
                      const cOrders = orders.filter((o) => o.user_id === c.id);
                      const spent = cOrders
                        .filter((o) => String(o.status).toLowerCase() !== "cancelled")
                        .reduce((s, o) => s + Number(o.total_amount || 0), 0);
                      return [
                        <b>{c.full_name || "Customer"}</b>,
                        c.email || "—",
                        c.phone_number || "—",
                        cOrders.length,
                        peso(spent),
                        <Status tone={c.account_status === "inactive" ? "gray" : "green"}>
                          {c.account_status || "active"}
                        </Status>,
                      ];
                    })}
                />
              )}

              {tab === "reports" && (
                <div className="report-grid">
                  <section className="panel">
                    <h2>Organization Health</h2>
                    <div className="system-facts">
                      <span>
                        <small>Active Categories</small>
                        <b>{categories.filter((c) => c.is_active).length}</b>
                      </span>
                      <span>
                        <small>Total Orders</small>
                        <b>{orders.length}</b>
                      </span>
                      <span>
                        <small>Cancelled Orders</small>
                        <b>{orders.filter((o) => String(o.status).toLowerCase() === "cancelled").length}</b>
                      </span>
                      <span>
                        <small>Inventory Movements</small>
                        <b>{transactions.length}</b>
                      </span>
                      <span>
                        <small>Total Shipping Fees</small>
                        <b>{peso(totalShipping)}</b>
                      </span>
                      <span>
                        <small>Total Discounts</small>
                        <b>{peso(totalDiscount)}</b>
                      </span>
                    </div>
                  </section>
                  <section className="panel">
                    <h2>Finished Product Availability</h2>
                    <Table
                      headers={["PRODUCT", "STOCK", "STATUS"]}
                      rows={products.slice(0, 12).map((p) => [
                        p.product_name,
                        p.stock_quantity,
                        p.stock_quantity > 0 ? "Available" : "Out of Stock",
                      ])}
                    />
                  </section>
                  <section className="panel">
                    <h2>Authorized Organization Staff</h2>
                    <Table
                      headers={["NAME", "POSITION", "STATUS"]}
                      rows={staff.map((m) => [
                        m.full_name,
                        m.position,
                        <Status tone={m.employment_status === "Active" ? "green" : "gray"}>
                          {m.employment_status}
                        </Status>,
                      ])}
                    />
                  </section>
                </div>
              )}
            </>
          )}

          {editingOrg && (
            <div className="modal-backdrop" onMouseDown={() => setEditingOrg(null)}>
              <form className="modal compact-modal" onSubmit={saveOrganizationName} onMouseDown={(e) => e.stopPropagation()}>
                <div className="modal-head">
                  <div>
                    <h2>Edit Organization</h2>
                    <p>Updates Clay Figurines under MINILIKHA.</p>
                  </div>
                  <button type="button" onClick={() => setEditingOrg(null)}>
                    ×
                  </button>
                </div>
                <label>
                  Organization Name
                  <input name="organization_name" defaultValue={editingOrg.organization_name} required />
                </label>
                <div className="modal-actions">
                  <button type="button" className="button secondary" onClick={() => setEditingOrg(null)}>
                    Cancel
                  </button>
                  <button type="submit" className="button" disabled={orgSaving}>
                    {orgSaving ? "Saving…" : "Save"}
                  </button>
                </div>
              </form>
            </div>
          )}

          {selectedOrder && (
            <div className="modal-backdrop" onMouseDown={() => setSelectedOrder(null)}>
              <section className="modal order-detail-modal" onMouseDown={(e) => e.stopPropagation()}>
                <div className="modal-head">
                  <div>
                    <span className="overline">ORDER {selectedOrder.order_number}</span>
                    <h2>Order &amp; Payment Oversight</h2>
                    <p>Current status: {displayStatus(selectedOrder.status)}</p>
                  </div>
                  <button type="button" onClick={() => setSelectedOrder(null)}>
                    ×
                  </button>
                </div>
                <div className="order-detail-grid">
                  <div>
                    <small>Customer</small>
                    <b>{selectedOrder.customer_name}</b>
                  </div>
                  <div>
                    <small>Total</small>
                    <b>{peso(selectedOrder.total_amount)}</b>
                  </div>
                  <div>
                    <small>Payment Method</small>
                    <b>{selectedOrder.payment_method}</b>
                  </div>
                  <div>
                    <small>Payment Status</small>
                    <b>{displayStatus(selectedOrder.payment_status || "unverified")}</b>
                  </div>
                </div>

                <h3>Ordered Items</h3>
                <div className="order-items">
                  {orderItems
                    .filter((item) => item.order_id === selectedOrder.order_id)
                    .map((item) => (
                      <article key={item.order_item_id}>
                        <div>
                          <b>{item.product_name}</b>
                          <span>Qty {item.quantity}</span>
                        </div>
                        <strong>{peso(Number(item.unit_price) * Number(item.quantity))}</strong>
                      </article>
                    ))}
                </div>

                {selectedOrder.payment_method !== "Cash on Delivery" && (
                  <div className="payment-verify-panel" style={{ marginTop: "14px" }}>
                    <h3>Submitted Payment Proof</h3>
                    {proofState.loading ? (
                      <p className="tax-note">Loading proof…</p>
                    ) : proofState.data?.signedUrl ? (
                      <div className="proof-preview-card">
                        <img src={proofState.data.signedUrl} alt="Payment proof" />
                        <div>
                          <b>{proofState.data.payment?.proof_file_name || "Proof Image"}</b>
                          <a href={proofState.data.signedUrl} target="_blank" rel="noreferrer" className="text-action">
                            Open Full Image →
                          </a>
                        </div>
                      </div>
                    ) : (
                      <p className="tax-note">No payment proof uploaded yet.</p>
                    )}
                  </div>
                )}

                {Array.isArray(selectedOrder.status_history) && selectedOrder.status_history.length > 0 && (
                  <div style={{ marginTop: "14px" }}>
                    <h3>Order Status History</h3>
                    <div className="order-items">
                      {selectedOrder.status_history.map((entry) => (
                        <article key={entry.historyId}>
                          <div>
                            <b>
                              {entry.previousStatus
                                ? `${displayStatus(entry.previousStatus)} → ${displayStatus(entry.newStatus)}`
                                : displayStatus(entry.newStatus)}
                            </b>
                            <span>
                              {new Date(entry.createdAt).toLocaleString("en-PH")}
                              {entry.notes ? ` · ${entry.notes}` : ""}
                            </span>
                          </div>
                        </article>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
