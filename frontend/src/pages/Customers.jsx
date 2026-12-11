import { useCallback, useEffect, useState } from "react";
import { Header, Kpi, State, Status, Table, dateLabel, maskEmail, maskPhone, peso } from "../components/UI";
import adminApi from "../services/api";

export default function Customers() {
  const cached = adminApi.getCached("/api/admin/customers");
  const [customers, setCustomers] = useState(cached?.customers || []);
  const [orders, setOrders] = useState(cached?.orders || []);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState("");

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setLoading(true);
      setError("");
    }
    try {
      const data = await adminApi.getCustomers();
      setCustomers(data.customers || []);
      setOrders(data.orders || []);
    } catch (err) {
      if (!silent) setError(err?.message || "Unable to load customers.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load({ silent: Boolean(adminApi.getCached("/api/admin/customers")) });
  }, [load]);

  useEffect(() => {
    const onFocus = () => {
      if (!selected) void load({ silent: true });
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [load, selected]);

  if (loading) {
    return (
      <>
        <Header title="Customer Management" subtitle="View your Clay Figurines customer directory, delivery details, and purchase history." />
        <State title="Loading customers…" detail="Applying manager access policies." />
      </>
    );
  }

  const shown = customers.filter((customer) =>
    `${customer.id} ${customer.full_name ?? ""} ${customer.email ?? ""}`
      .toLowerCase()
      .includes(query.toLowerCase())
  );
  const selectedOrders = selected ? orders.filter((order) => order.user_id === selected.id) : [];
  const customerIds = new Set(customers.map((customer) => customer.id));
  const customerOrders = orders.filter((order) => customerIds.has(order.user_id));
  const customersWithOrders = new Set(customerOrders.map((order) => order.user_id));

  return (
    <>
      <Header
        title="Customer Management"
        subtitle="View your Clay Figurines customer directory, delivery details, and purchase history."
        action={
          <button className="button secondary" onClick={() => void load()}>
            Refresh Customers
          </button>
        }
      />
      {error && <State title="Customer data error" detail={error} error retry={() => void load()} />}

      <div className="kpi-row three">
        <Kpi
          label="Registered Customers"
          value={String(customers.length)}
          detail="Customer records linked to authentication accounts"
        />
        <Kpi
          label="Customers With Orders"
          value={String(customersWithOrders.size)}
          detail="Actual order-to-customer relationships"
        />
        <Kpi
          label="Customer Revenue"
          value={peso(
            customerOrders
              .filter((order) => order.status.toLowerCase() !== "cancelled")
              .reduce((sum, order) => sum + Number(order.total_amount), 0)
          )}
          detail="Non-cancelled customer order totals"
        />
      </div>

      <div className="staff-tools">
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search customer name or email..."
        />
      </div>

      {shown.length ? (
        <Table
          headers={[
            "CUSTOMER ID",
            "CUSTOMER",
            "PROTECTED EMAIL",
            "PROTECTED PHONE",
            "REGISTERED",
            "ORDERS",
            "PURCHASES",
            "STATUS",
            "ACTION",
          ]}
          rows={shown.map((customer) => {
            const customerOrderRows = orders.filter((order) => order.user_id === customer.id);
            const status = customer.account_status || "active";
            return [
              customer.id,
              <span className="table-product">
                {customer.avatar_url && (
                  <img
                    src={customer.avatar_url}
                    alt={customer.full_name || "Customer"}
                    referrerPolicy="no-referrer"
                    style={{ width: 28, height: 28, borderRadius: "50%", objectFit: "cover" }}
                  />
                )}
                <span>
                  <b>{customer.full_name || "Unnamed customer"}</b>
                  {customer.provider === "google" && (
                    <small className="block" style={{ color: "var(--muted)" }}>
                      Google Sign-In
                    </small>
                  )}
                </span>
              </span>,
              maskEmail(customer.email),
              maskPhone(customer.phone_number),
              dateLabel(customer.created_at),
              customerOrderRows.length,
              peso(
                customerOrderRows
                  .filter((order) => order.status.toLowerCase() !== "cancelled")
                  .reduce((sum, order) => sum + Number(order.total_amount), 0)
              ),
              <Status tone={status.toLowerCase() === "inactive" ? "gray" : "green"}>{status}</Status>,
              <button className="text-action" onClick={() => setSelected(customer)}>
                View Customer
              </button>,
            ];
          })}
        />
      ) : (
        <div className="empty-state">No customers match the search.</div>
      )}

      {selected && (
        <div className="modal-backdrop" onMouseDown={() => setSelected(null)}>
          <section className="modal order-detail-modal" onMouseDown={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <h2>{selected.full_name || "Customer"}</h2>
                <p>Manager-only customer record</p>
              </div>
              <button onClick={() => setSelected(null)}>×</button>
            </div>
            <div className="order-detail-grid">
              <div>
                <small>Customer ID</small>
                <b>{selected.id}</b>
              </div>
              <div>
                <small>Status</small>
                <b>{selected.account_status || "active"}</b>
              </div>
              <div>
                <small>Email</small>
                <b>{selected.email || "Not provided"}</b>
              </div>
              <div>
                <small>Phone</small>
                <b>{selected.phone_number || "Not provided"}</b>
              </div>
              <div>
                <small>Total Orders</small>
                <b>{selectedOrders.length}</b>
              </div>
              <div>
                <small>Total Purchases</small>
                <b>
                  {peso(
                    selectedOrders
                      .filter((order) => order.status.toLowerCase() !== "cancelled")
                      .reduce((sum, order) => sum + Number(order.total_amount), 0)
                  )}
                </b>
              </div>
            </div>
            <h3>Order History</h3>
            {selectedOrders.length ? (
              <Table
                headers={["ORDER", "DATE", "STATUS", "TOTAL"]}
                rows={selectedOrders.map((order) => [
                  order.order_number,
                  dateLabel(order.created_at),
                  <Status tone={order.status.toLowerCase() === "cancelled" ? "gray" : "green"}>
                    {order.status}
                  </Status>,
                  peso(order.total_amount),
                ])}
              />
            ) : (
              <div className="empty-state">This customer has no orders.</div>
            )}
          </section>
        </div>
      )}
    </>
  );
}
