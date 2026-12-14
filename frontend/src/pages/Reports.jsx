import { useCallback, useEffect, useMemo, useState } from "react";
import { Header, Kpi, State, Status, Table, dateLabel, displayStatus, peso } from "../components/UI";
import adminApi from "../services/api";

function getOrderStatusLabel(order) {
  return displayStatus(order?.status || "Pending");
}

function getOrderReportStatus(order) {
  if (String(order?.status || "").trim().toLowerCase() === "cancelled") {
    return "Cancelled";
  }
  return String(order?.logistics_status || order?.status || "Order Placed").trim() || "Order Placed";
}

function reportStatusTone(status) {
  const s = String(status || "").toLowerCase();
  if (s === "delivered" || s === "completed") return "green";
  if (s === "cancelled") return "gray";
  if (["picked up by courier", "in transit", "out for delivery"].includes(s)) return "pink";
  return "yellow";
}

export default function Reports() {
  const cached = adminApi.getCached("/api/admin/reports");
  const [orders, setOrders] = useState(cached?.orders || []);
  const [items, setItems] = useState(cached?.order_items || []);
  const [products, setProducts] = useState(cached?.products || []);
  const [categories, setCategories] = useState(cached?.categories || []);
  const [customers, setCustomers] = useState(cached?.customers || []);
  const [materials, setMaterials] = useState(cached?.raw_materials || []);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState("");

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const data = await adminApi.getReports();
      setOrders(data.orders || []);
      setItems(data.order_items || []);
      setProducts(data.products || []);
      setCategories(data.categories || []);
      setCustomers(data.customers || []);
      setMaterials(data.raw_materials || []);
      setError("");
    } catch (err) {
      if (!silent) setError(err?.message || "Unable to load reports.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load({ silent: Boolean(adminApi.getCached("/api/admin/reports")) });
  }, [load]);

  const filtered = useMemo(
    () =>
      orders.filter(
        (order) =>
          (!from || new Date(order.created_at) >= new Date(`${from}T00:00:00`)) &&
          (!to || new Date(order.created_at) <= new Date(`${to}T23:59:59`))
      ),
    [orders, from, to]
  );

  const valid = filtered.filter((order) => {
    const os = getOrderStatusLabel(order).toLowerCase();
    const ls = getOrderReportStatus(order).toLowerCase();
    const ps = (order.payment_status || "").toLowerCase();
    if (os === "cancelled" || ls === "cancelled") return false;
    if (["failed", "refunded", "cancelled"].includes(ps)) return false;
    return os === "completed" || os === "delivered" || ls === "delivered";
  });
  const validIds = new Set(valid.map((order) => order.order_id));
  const filteredItems = items.filter((item) => validIds.has(item.order_id));

  const categoryMap = new Map(categories.map((category) => [category.category_id, category.category_name]));
  const productMap = new Map(products.map((product) => [product.product_id, product]));
  const customerMap = new Map(customers.map((customer) => [customer.id, customer]));

  const categorySales = new Map();
  const productSales = new Map();
  filteredItems.forEach((item) => {
    const product = productMap.get(item.product_id);
    const category = product
      ? categoryMap.get(product.category_id ?? "") ?? "Uncategorized"
      : "Uncategorized";
    const lineAmount = Number(item.unit_price) * Number(item.quantity);
    categorySales.set(category, (categorySales.get(category) ?? 0) + lineAmount);

    const current = productSales.get(item.product_id) ?? {
      name: item.product_name,
      quantity: 0,
      revenue: 0,
    };
    current.quantity += Number(item.quantity);
    current.revenue += lineAmount;
    productSales.set(item.product_id, current);
  });

  const customerSales = new Map();
  valid.forEach((order) => {
    const current = customerSales.get(order.user_id) ?? {
      name: customerMap.get(order.user_id)?.full_name || order.customer_name,
      orders: 0,
      spent: 0,
    };
    current.orders += 1;
    current.spent += Number(order.total_amount);
    customerSales.set(order.user_id, current);
  });

  const registeredCustomerIds = new Set(customers.map((customer) => customer.id));
  const revenue = valid.reduce((sum, order) => sum + Number(order.total_amount || 0), 0);
  const grossSubtotal = valid.reduce((sum, order) => sum + Number(order.subtotal || 0), 0);
  const totalShipping = valid.reduce((sum, order) => sum + Number(order.shipping || 0), 0);
  const totalDiscount = valid.reduce((sum, order) => sum + Number(order.discount || 0), 0);
  const vatableSales = Math.max(0, grossSubtotal - totalDiscount);
  const totalVat = (vatableSales * 0.12) / 1.12;
  const netSalesAfterTax = vatableSales - totalVat;
  const shippingByOption = new Map();
  valid.forEach((order) => {
    const optionName = order.shipping_option || "SPX Express";
    const prev = shippingByOption.get(optionName) || { orders: 0, shippingTotal: 0 };
    prev.orders += 1;
    prev.shippingTotal += Number(order.shipping || 0);
    shippingByOption.set(optionName, prev);
  });
  const rawBalances = materials.map((material) => ({
    ...material,
    available: Number(material.quantity_available ?? 0),
  }));
  const lowProducts = products.filter((product) => product.stock_quantity <= product.low_stock_threshold);
  const lowMaterials = rawBalances.filter(
    (material) => material.available <= Number(material.minimum_stock_level ?? 0)
  );

  const exportCsv = (filename, headers, bodyRows) => {
    const escape = (value) => `"${String(value ?? "").replaceAll('"', '""')}"`;
    const rows = [headers, ...bodyRows];
    const url = URL.createObjectURL(
      new Blob([rows.map((row) => row.map(escape).join(",")).join("\n")], {
        type: "text/csv;charset=utf-8",
      })
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  };

  if (loading) {
    return (
      <>
        <Header title="Reports" subtitle="Review sales performance, top-selling clay collections, top customers, and stock summaries." />
        <State title="Loading reports…" detail="Calculating actual database totals." />
      </>
    );
  }

  return (
    <>
      <Header
        title="Reports"
        subtitle="Review sales performance, top-selling clay collections, top customers, and stock summaries."
        action={
          <div className="header-actions">
            <div className="date-filters">
              <label>
                From
                <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
              </label>
              <label>
                To
                <input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
              </label>
            </div>
            <button className="button secondary" type="button" onClick={() => void load()}>
              Refresh
            </button>
            <button
              className="button secondary"
              onClick={() =>
                exportCsv(
                  `minilikha-sales-${from || "all"}-${to || "all"}.csv`,
                  ["Order Number", "Customer", "Date", "Order Status", "Logistics Status", "Payment Status", "Subtotal", "Shipping", "Discount", "Total"],
                  filtered.map((o) => [
                    o.order_number,
                    o.customer_name,
                    o.created_at,
                    getOrderStatusLabel(o),
                    getOrderReportStatus(o),
                    o.payment_status ?? "unverified",
                    o.subtotal,
                    o.shipping,
                    o.discount,
                    o.total_amount,
                  ])
                )
              }
            >
              Export CSV
            </button>
          </div>
        }
      />

      {error && <State title="Report error" detail={error} error retry={() => void load()} />}

      <div className="kpi-row four">
            <Kpi
              label="Customer Payments"
              value={peso(revenue)}
              detail="Successful/delivered orders only (excludes pending & cancelled)"
            />
            <Kpi label="Orders" value={String(filtered.length)} detail="Selected date range" />
            <Kpi
              label="Items Sold"
              value={String(filteredItems.reduce((sum, item) => sum + Number(item.quantity), 0))}
              detail="Actual order-item quantities"
            />
            <Kpi
              label="Average Order Value"
              value={peso(valid.length ? revenue / valid.length : 0)}
              detail={`${registeredCustomerIds.size} registered customers`}
            />
          </div>

          <div className="kpi-row three">
            <Kpi
              label="Gross Subtotal"
              value={peso(grossSubtotal)}
              detail="Item totals before shipping & discounts"
            />
            <Kpi
              label="Included VAT (12%)"
              value={peso(totalVat)}
              detail="Extracted from VAT-inclusive sales"
            />
            <Kpi
              label="Sales Excluding VAT"
              value={peso(netSalesAfterTax)}
              detail={`Shipping ${peso(totalShipping)} · Discounts ${peso(totalDiscount)}`}
            />
          </div>

          {filtered.length ? (
            <Table
              headers={["ORDER", "CUSTOMER", "DATE", "ORDER STATUS", "LOGISTICS STATUS", "SUBTOTAL", "SHIPPING", "DISCOUNT", "TOTAL"]}
              rows={filtered.map((order) => {
                const orderStatusLabel = getOrderStatusLabel(order);
                const logisticsStatusLabel = getOrderReportStatus(order);
                return [
                  order.order_number,
                  order.customer_name,
                  dateLabel(order.created_at),
                  <Status tone={reportStatusTone(orderStatusLabel)}>
                    {orderStatusLabel}
                  </Status>,
                  <Status tone={reportStatusTone(logisticsStatusLabel)}>
                    {logisticsStatusLabel}
                  </Status>,
                  peso(order.subtotal),
                  peso(order.shipping),
                  peso(order.discount),
                  peso(order.total_amount),
                ];
              })}
            />
          ) : (
            <div className="empty-state">No orders exist in the selected date range.</div>
          )}

          <div className="report-grid module-report-grid">
            <section className="panel">
              <h2>Sales by Category</h2>
              {categorySales.size ? (
                <Table
                  headers={["CATEGORY", "SALES"]}
                  rows={[...categorySales.entries()]
                    .sort((a, b) => b[1] - a[1])
                    .map(([name, amount]) => [name, peso(amount)])}
                />
              ) : (
                <div className="empty-state">No categorized sales in this period.</div>
              )}
            </section>

            <section className="panel">
              <h2>Best-Selling Products</h2>
              {productSales.size ? (
                <Table
                  headers={["PRODUCT", "ITEMS SOLD", "SALES"]}
                  rows={[...productSales.values()]
                    .sort((a, b) => b.quantity - a.quantity)
                    .map((product) => [product.name, product.quantity, peso(product.revenue)])}
                />
              ) : (
                <div className="empty-state">No product sales in this period.</div>
              )}
            </section>

            <section className="panel">
              <h2>Top Customers</h2>
              {customerSales.size ? (
                <Table
                  headers={["CUSTOMER", "ORDERS", "PURCHASES"]}
                  rows={[...customerSales.values()]
                    .sort((a, b) => b.spent - a.spent)
                    .map((customer) => [customer.name, customer.orders, peso(customer.spent)])}
                />
              ) : (
                <div className="empty-state">No customer purchases in this period.</div>
              )}
            </section>

            <section className="panel">
              <h2>Shipping &amp; Courier Breakdown</h2>
              {shippingByOption.size ? (
                <Table
                  headers={["SHIPPING OPTION", "ORDERS", "SHIPPING FEES"]}
                  rows={[...shippingByOption.entries()]
                    .sort((a, b) => b[1].orders - a[1].orders)
                    .map(([name, info]) => [name, info.orders, peso(info.shippingTotal)])}
                />
              ) : (
                <div className="empty-state">No shipping records in this period.</div>
              )}
            </section>

            <section className="panel">
              <h2>Product Availability</h2>
              <Table
                headers={["PRODUCT", "STOCK", "MINIMUM", "AVAILABILITY"]}
                rows={products.map((product) => [
                  product.product_name,
                  product.stock_quantity,
                  product.low_stock_threshold,
                  Number(product.stock_quantity || 0) > 0 ? "Available" : "Out of Stock",
                ])}
              />
            </section>

            <section className="panel">
              <h2>Inventory Summary</h2>
              <div className="system-facts">
                <span>
                  <small>Finished Products</small>
                  <b>{products.reduce((sum, product) => sum + Number(product.stock_quantity || 0), 0)} units</b>
                </span>
                <span>
                  <small>Raw Materials</small>
                  <b>{materials.length} records</b>
                </span>
                <span>
                  <small>Low Stock</small>
                  <b>{lowProducts.length + lowMaterials.length} items</b>
                </span>
              </div>
            </section>
          </div>
    </>
  );
}
