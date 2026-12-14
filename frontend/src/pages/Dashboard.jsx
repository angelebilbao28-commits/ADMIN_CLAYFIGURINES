import { useCallback, useEffect, useMemo, useState } from "react";
import { Header, Kpi, ProductImage, Status, Table, displayDate, displayStatus, money, peso } from "../components/UI";
import adminApi from "../services/api";
import { getActiveCurrency } from "../utils/currency";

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
    category: rowString(row, ["category", "category_name"], ""),
    quantity: rowNumber(row, ["quantity", "qty"]) || 1,
    unitPrice: rowNumber(row, ["unit_price", "price", "product_price"]),
    raw: row,
  }));

  return orderRows
    .map((row, index) => {
      const id = rowString(row, ["id", "order_id"], `order-${index}`);
      const items = normalizedItems.filter((item) => item.orderId === id);
      const storedTotal = rowNumber(row, ["total_amount", "total", "grand_total", "amount"]);
      const rawOrderStatus = displayStatus(rowString(row, ["order_status", "status"], "Pending"));
      const rawLogisticsStatus = rowString(row, ["logistics_status"], "") || "Order Placed";
      const isCancelled =
        rawOrderStatus.toLowerCase() === "cancelled" ||
        rawLogisticsStatus.toLowerCase() === "cancelled";

      return {
        id,
        orderNumber: rowString(row, ["order_number", "order_no", "reference_number", "transaction_id"], id),
        customerId: rowString(row, ["user_id", "customer_id"]),
        customerName: rowString(row, ["customer_name", "full_name", "recipient_name"], "Customer"),
        customerEmail: rowString(row, ["customer_email", "email"], "Not provided"),
        orderDate: rowString(row, ["created_at", "order_date", "placed_at", "date"]),
        subtotal: rowNumber(row, ["subtotal"]),
        discount: rowNumber(row, ["discount"]),
        shipping: rowNumber(row, ["shipping"]),
        totalAmount: storedTotal || items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0),
        paymentMethod: rowString(row, ["payment_method", "payment_type"], "Not provided"),
        paymentStatus: displayStatus(rowString(row, ["payment_status"], "Unverified")),
        orderStatus: isCancelled ? "Cancelled" : rawOrderStatus,
        logisticsStatus: isCancelled ? "Cancelled" : rawLogisticsStatus,
        status: isCancelled ? "Cancelled" : rawLogisticsStatus,
        items,
      };
    })
    .sort((a, b) => new Date(b.orderDate).getTime() - new Date(a.orderDate).getTime());
}

function getDateWindow(rangeType, customFrom, customTo) {
  const now = new Date();
  if (rangeType === "daily") {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    return { start, end };
  }
  if (rangeType === "weekly") {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6, 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    return { start, end };
  }
  if (rangeType === "monthly") {
    const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
    return { start, end };
  }
  if (rangeType === "yearly") {
    const start = new Date(now.getFullYear(), 0, 1, 0, 0, 0);
    const end = new Date(now.getFullYear(), 11, 31, 23, 59, 59, 999);
    return { start, end };
  }
  if (rangeType === "custom") {
    const start = customFrom ? new Date(`${customFrom}T00:00:00`) : null;
    const end = customTo ? new Date(`${customTo}T23:59:59.999`) : null;
    return { start, end };
  }
  return { start: null, end: null };
}

function niceAxisMax(maxValue) {
  if (!Number.isFinite(maxValue) || maxValue <= 0) return 1000;
  const exp = 10 ** Math.floor(Math.log10(maxValue));
  const normalized = maxValue / exp;
  const step = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return step * exp;
}

function formatCompactCurrency(value) {
  const { symbol } = getActiveCurrency();
  const num = Number(value || 0);
  if (num >= 1000000) {
    const m = num / 1000000;
    return `${symbol}${m % 1 === 0 ? m.toFixed(0) : m.toFixed(1)}M`;
  }
  if (num >= 1000) {
    const k = num / 1000;
    return `${symbol}${k % 1 === 0 ? k.toFixed(0) : k.toFixed(1)}k`;
  }
  return `${symbol}${Math.round(num)}`;
}

function buildTrendBuckets(validOrders, rangeType, yearFilter = "all") {
  const map = new Map();
  validOrders.forEach((order) => {
    const d = new Date(order.orderDate);
    if (Number.isNaN(d.getTime())) return;
    let key;
    let label;
    if (rangeType === "daily") {
      const h = d.getHours();
      key = `${String(h).padStart(2, "0")}`;
      label = `${h}:00`;
    } else if (rangeType === "weekly" || rangeType === "custom") {
      key = d.toISOString().slice(0, 10);
      label = d.toLocaleDateString("en-PH", { month: "short", day: "numeric" });
    } else if (rangeType === "monthly") {
      const day = d.getDate();
      key = String(day).padStart(2, "0");
      label = `${d.toLocaleDateString("en-PH", { month: "short" })} ${day}`;
    } else {
      const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      key = ym;
      label =
        yearFilter !== "all" || rangeType === "yearly"
          ? d.toLocaleDateString("en-PH", { month: "short" })
          : d.toLocaleDateString("en-PH", { year: "2-digit", month: "short" });
    }
    const cur = map.get(key) || { key, label, amount: 0, count: 0 };
    cur.amount += Number(order.totalAmount || 0);
    cur.count += 1;
    map.set(key, cur);
  });

  const sorted = [...map.values()].sort((a, b) => a.key.localeCompare(b.key));
  return sorted.slice(-12);
}

function parseDashboardData(data) {
  if (!data) {
    return {
      categories: [],
      products: [],
      rawMaterials: [],
      customerCount: 0,
      orders: [],
    };
  }
  const categoryRows = data.categories || [];
  const categoryMap = new Map(
    categoryRows.map((row) => [
      rowString(row, ["category_id", "id"]),
      rowString(row, ["category_name", "name"], "Uncategorized"),
    ])
  );

  const normalizedProducts = (data.products || []).map((row, index) => {
    const categoryId = rowString(row, ["category_id"]);
    const stock = rowNumber(row, ["stock_quantity"]);
    const threshold = rowNumber(row, ["low_stock_threshold"]);
    return {
      id: rowString(row, ["product_id", "id"], `product-${index}`),
      name: rowString(row, ["product_name", "name"], "Product"),
      categoryId,
      category: categoryMap.get(categoryId) ?? rowString(row, ["category_name", "category"], "Uncategorized"),
      image: row.image_removed ? "" : rowString(row, ["image_url", "image"], ""),
      imageRemoved: Boolean(row.image_removed),
      stock,
      threshold,
    };
  });

  const customers = data.customers || [];
  const customerMap = new Map(customers.map((customer) => [customer.id, customer]));
  const normalizedOrders = normalizeSalesRecords(data.orders || [], data.order_items || []).map((order) => {
    const customer = customerMap.get(order.customerId);
    if (!customer) return order;
    return {
      ...order,
      customerName:
        order.customerName === "Customer"
          ? rowString(customer, ["full_name"], order.customerName)
          : order.customerName,
      customerEmail:
        order.customerEmail === "Not provided"
          ? rowString(customer, ["email"], order.customerEmail)
          : order.customerEmail,
    };
  });

  return {
    categories: categoryRows.map((row) => rowString(row, ["category_name", "name"], "Uncategorized")),
    products: normalizedProducts,
    rawMaterials: data.raw_materials || [],
    customerCount: customers.length,
    orders: normalizedOrders,
  };
}

export default function Dashboard({ onNavigate, onLowStock }) {
  const initialData = parseDashboardData(adminApi.getCached("/api/admin/dashboard"));
  const [orders, setOrders] = useState(initialData.orders);
  const [categories, setCategories] = useState(initialData.categories);
  const [products, setProducts] = useState(initialData.products);
  const [rawMaterials, setRawMaterials] = useState(initialData.rawMaterials);
  const [customerCount, setCustomerCount] = useState(initialData.customerCount);
  const [loading, setLoading] = useState(!adminApi.getCached("/api/admin/dashboard"));
  const [error, setError] = useState("");
  const [dateRange, setDateRange] = useState("all");
  const [yearFilter, setYearFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [recentQuery, setRecentQuery] = useState("");
  const [hoveredIdx, setHoveredIdx] = useState(null);

  const loadDashboard = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setLoading(true);
      setError("");
    }
    try {
      const data = await adminApi.getDashboard();
      const parsed = parseDashboardData(data);
      setCategories(parsed.categories);
      setProducts(parsed.products);
      setRawMaterials(parsed.rawMaterials);
      setCustomerCount(parsed.customerCount);
      setOrders(parsed.orders);
    } catch (err) {
      if (!silent) setError(err?.message || "Unable to load dashboard data.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard({ silent: Boolean(adminApi.getCached("/api/admin/dashboard")) });
  }, [loadDashboard]);

  const productMap = useMemo(
    () => new Map(products.map((product) => [product.id, product])),
    [products]
  );

  const availableYears = useMemo(() => {
    const years = new Set(["2023", "2024", "2025", "2026"]);
    orders.forEach((order) => {
      const d = new Date(order.orderDate);
      if (!Number.isNaN(d.getTime())) years.add(String(d.getFullYear()));
    });
    return [...years].sort((a, b) => Number(a) - Number(b));
  }, [orders]);

  const availableCategories = useMemo(() => {
    const cats = new Set(categories.filter(Boolean));
    products.forEach((p) => {
      if (p.category) cats.add(p.category);
    });
    return [...cats].sort((a, b) => a.localeCompare(b));
  }, [categories, products]);

  const filteredOrders = useMemo(() => {
    const { start, end } = getDateWindow(dateRange, customFrom, customTo);
    return orders
      .reduce((acc, order) => {
        const d = new Date(order.orderDate);
        if (Number.isNaN(d.getTime())) return acc;
        if (yearFilter !== "all" && String(d.getFullYear()) !== yearFilter) return acc;
        if (start && d < start) return acc;
        if (end && d > end) return acc;

        if (categoryFilter === "all") {
          acc.push(order);
          return acc;
        }

        const matchingItems = order.items.filter((item) => {
          const product = productMap.get(item.productId);
          const itemCat = product?.category || item.category || "Uncategorized";
          return itemCat === categoryFilter;
        });

        if (matchingItems.length) {
          acc.push({
            ...order,
            items: matchingItems,
            totalAmount: matchingItems.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0),
          });
        }
        return acc;
      }, [])
      .sort((a, b) => new Date(b.orderDate).getTime() - new Date(a.orderDate).getTime());
  }, [orders, dateRange, yearFilter, categoryFilter, customFrom, customTo, productMap]);

  if (loading) {
    return (
      <>
        <Header
          title="Dashboard"
          subtitle="Monitor your sales, orders, inventory, customers, and overall business performance in one place."
        />
        <div className="data-state">
          <b>Loading dashboard…</b>
          <span>Calculating live figures from Supabase.</span>
        </div>
      </>
    );
  }

  if (error) {
    return (
      <>
        <Header
          title="Dashboard"
          subtitle="Monitor your sales, orders, inventory, customers, and overall business performance in one place."
        />
        <div className="data-state error-state">
          <b>Dashboard data error</b>
          <span>{error}</span>
          <button onClick={() => void loadDashboard()}>Try Again</button>
        </div>
      </>
    );
  }

  // Only include successful (Completed / Delivered) orders in sales totals
  const validOrders = filteredOrders.filter((order) => {
    const os = String(order.orderStatus || "").toLowerCase();
    const ls = String(order.logisticsStatus || "").toLowerCase();
    const st = String(order.status || "").toLowerCase();
    const ps = String(order.paymentStatus || "").toLowerCase();
    if (os === "cancelled" || ls === "cancelled" || st === "cancelled") return false;
    if (["failed", "refunded", "cancelled"].includes(ps)) return false;
    return os === "completed" || os === "delivered" || ls === "delivered";
  });
  const totalSales = validOrders.reduce((sum, order) => sum + order.totalAmount, 0);
  const totalVat = (totalSales * 0.12) / 1.12;
  const salesExcludingVat = totalSales - totalVat;
  const itemsSold = validOrders.reduce(
    (sum, order) => sum + order.items.reduce((itemSum, item) => itemSum + item.quantity, 0),
    0
  );
  const totalCustomers = customerCount;

  const categorySales = new Map();
  validOrders.forEach((order) =>
    order.items.forEach((item) => {
      const product = productMap.get(item.productId);
      const category = product?.category || item.category || "Uncategorized";
      categorySales.set(category, (categorySales.get(category) ?? 0) + item.quantity * item.unitPrice);
    })
  );
  const salesCategories = [...categorySales.entries()].sort((a, b) => b[1] - a[1]);

  const customerTotals = new Map();
  validOrders.forEach((order) => {
    const key = order.customerId || order.customerEmail || order.customerName;
    const current = customerTotals.get(key) ?? { name: order.customerName, items: 0, spent: 0 };
    current.items += order.items.reduce((sum, item) => sum + item.quantity, 0);
    current.spent += order.totalAmount;
    customerTotals.set(key, current);
  });
  const topCustomers = [...customerTotals.values()].sort((a, b) => b.spent - a.spent).slice(0, 5);

  const lowProducts = products.filter((product) => product.stock <= product.threshold);
  const lowRawMaterials = rawMaterials
    .map((material) => ({
      ...material,
      available: Number(material.quantity_available ?? 0),
    }))
    .filter((material) => material.available <= Number(material.minimum_stock_level ?? 0));

  const categorizedSalesTotal = salesCategories.reduce((sum, [, amount]) => sum + amount, 0);
  const chartColors = ["#fc6d9f", "#ff9cb5", "#ffbccd", "#f27ba7", "#d94c80"];
  let chartCursor = 0;
  const chartGradient = `conic-gradient(${salesCategories
    .map(([, amount], index) => {
      const start = chartCursor;
      chartCursor += categorizedSalesTotal ? (amount / categorizedSalesTotal) * 100 : 0;
      return `${chartColors[index % chartColors.length]} ${start}% ${chartCursor}%`;
    })
    .join(", ")})`;

  const trendBuckets = buildTrendBuckets(validOrders, dateRange, yearFilter);
  const rawMaxTrend = Math.max(0, ...trendBuckets.map((b) => b.amount));
  const yMax = niceAxisMax(rawMaxTrend);
  const peakTrendAmount = rawMaxTrend;
  const avgTrendAmount = trendBuckets.length
    ? trendBuckets.reduce((sum, b) => sum + b.amount, 0) / trendBuckets.length
    : 0;

  const svgW = 720;
  const svgH = 268;
  const padLeft = 66;
  const padRight = 24;
  const padTop = 26;
  const padBottom = 38;
  const plotW = svgW - padLeft - padRight;
  const plotH = svgH - padTop - padBottom;
  const baseLineY = padTop + plotH;

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => ({
    ratio,
    value: yMax * ratio,
    y: baseLineY - ratio * plotH,
  }));

  const points = trendBuckets.map((b, idx) => {
    const x =
      trendBuckets.length <= 1
        ? padLeft + plotW / 2
        : padLeft + (idx / (trendBuckets.length - 1)) * plotW;
    const y = baseLineY - (b.amount / yMax) * plotH;
    return { x, y, ...b };
  });

  const polylinePoints = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const areaPath =
    points.length > 1
      ? `M ${points[0].x.toFixed(1)} ${baseLineY.toFixed(1)} L ${points
          .map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
          .join(" L ")} L ${points[points.length - 1].x.toFixed(1)} ${baseLineY.toFixed(1)} Z`
      : "";
  const activePoint = hoveredIdx !== null && points[hoveredIdx] ? points[hoveredIdx] : null;
  const labelStride = points.length > 8 ? 2 : 1;

  const normalizedRecentQuery = recentQuery.trim().toLowerCase();
  const recentOrderRows = normalizedRecentQuery
    ? filteredOrders.filter((order) =>
        `${order.orderNumber} ${order.customerName} ${order.customerEmail} ${order.status} ${order.totalAmount} ${order.paymentMethod}`
          .toLowerCase()
          .includes(normalizedRecentQuery)
      )
    : filteredOrders;

  return (
    <>
      <Header
        title="Dashboard"
        subtitle="Monitor your sales, orders, inventory, customers, and overall business performance in one place."
        action={
          <div className="header-actions">
            <select
              aria-label="Date range filter"
              value={dateRange}
              onChange={(e) => {
                const next = e.target.value;
                setDateRange(next);
                if (["daily", "weekly", "monthly", "yearly"].includes(next)) {
                  setYearFilter("all");
                }
              }}
            >
              <option value="all">All Time</option>
              <option value="daily">Daily (Today)</option>
              <option value="weekly">Weekly (7 Days)</option>
              <option value="monthly">Monthly (This Month)</option>
              <option value="yearly">Yearly (This Year)</option>
              <option value="custom">Custom Date</option>
            </select>
            <select
              aria-label="Year filter"
              value={yearFilter}
              onChange={(e) => {
                const nextYear = e.target.value;
                setYearFilter(nextYear);
                if (nextYear !== "all" && ["daily", "weekly", "monthly", "yearly"].includes(dateRange)) {
                  setDateRange("all");
                }
              }}
            >
              <option value="all">All Years</option>
              {availableYears.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>
            <select
              aria-label="Category filter"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
            >
              <option value="all">All Categories</option>
              {availableCategories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
            {dateRange === "custom" && (
              <div className="date-filters">
                <label>
                  From
                  <input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
                </label>
                <label>
                  To
                  <input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
                </label>
              </div>
            )}
            <button className="filter-pill" onClick={() => void loadDashboard()}>
              Refresh Data
            </button>
          </div>
        }
      />

      <div className="kpi-row four">
        <Kpi
          label="Total Sales"
          value={peso(totalSales)}
          detail={`${validOrders.length} successful/delivered orders (excludes pending & cancelled)`}
        />
        <Kpi
          label="Sales Excluding VAT"
          value={peso(salesExcludingVat)}
          detail={`12% VAT deducted: ${peso(totalVat)}`}
        />
        <Kpi
          label="Items Sold"
          value={String(itemsSold)}
          detail={`Across ${products.length} catalog products`}
        />
        <Kpi
          label="Total Customers"
          value={String(totalCustomers)}
          detail="Registered customer accounts"
        />
      </div>

      <div className="dashboard-charts">
        <section className="panel chart-panel">
          <div className="section-title">
            <div>
              <h2>Sales Trends</h2>
              <p>Sales movement across selected date, year, and category filters</p>
            </div>
            {points.length > 0 && (
              <div className="trend-summary">
                <span className="trend-stat">
                  <small>Peak Period</small>
                  <strong>{money(peakTrendAmount)}</strong>
                </span>
                <span className="trend-stat">
                  <small>Period Avg</small>
                  <strong>{money(Math.round(avgTrendAmount))}</strong>
                </span>
              </div>
            )}
          </div>
          {points.length ? (
            <div className="line-chart" onMouseLeave={() => setHoveredIdx(null)}>
              <svg viewBox={`0 0 ${svgW} ${svgH}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label="Sales Trends">
                <defs>
                  <linearGradient id="salesTrendArea" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#fc6d9f" stopOpacity="0.28" />
                    <stop offset="100%" stopColor="#fc6d9f" stopOpacity="0.02" />
                  </linearGradient>
                </defs>

                {yTicks.map((tick) => (
                  <g key={tick.ratio}>
                    <line
                      x1={padLeft}
                      y1={tick.y}
                      x2={svgW - padRight}
                      y2={tick.y}
                      className={tick.ratio === 0 ? "axis-base" : "grid-line"}
                    />
                    <text x={padLeft - 10} y={tick.y + 4} className="y-label">
                      {formatCompactCurrency(tick.value)}
                    </text>
                  </g>
                ))}

                {areaPath && <path d={areaPath} fill="url(#salesTrendArea)" />}
                {points.length > 1 && <polyline points={polylinePoints} />}

                {activePoint && (
                  <line
                    x1={activePoint.x}
                    y1={padTop}
                    x2={activePoint.x}
                    y2={baseLineY}
                    stroke="#fc6d9f"
                    strokeOpacity="0.35"
                    strokeWidth="1.5"
                    strokeDasharray="3 3"
                  />
                )}

                {points.map((p, idx) => {
                  const isActive = hoveredIdx === idx;
                  const showLabel = idx === 0 || idx === points.length - 1 || idx % labelStride === 0 || isActive;
                  return (
                    <g key={p.key} onMouseEnter={() => setHoveredIdx(idx)} style={{ cursor: "pointer" }}>
                      <rect
                        x={p.x - plotW / Math.max(points.length * 2, 4)}
                        y={padTop}
                        width={plotW / Math.max(points.length, 2)}
                        height={plotH + padBottom}
                        fill="transparent"
                      />
                      <circle cx={p.x} cy={p.y} r={isActive ? 6 : 4.5} className={isActive ? "trend-dot active" : "trend-dot"} />
                      {showLabel && (
                        <text x={p.x} y={svgH - 12} className="x-label">
                          {p.label}
                        </text>
                      )}
                    </g>
                  );
                })}

                {activePoint && (() => {
                  const boxW = 148;
                  const boxH = 44;
                  const clampedX = Math.min(Math.max(activePoint.x - boxW / 2, padLeft), svgW - padRight - boxW);
                  const boxY = activePoint.y > padTop + boxH + 14 ? activePoint.y - boxH - 12 : activePoint.y + 14;
                  return (
                    <g pointerEvents="none">
                      <rect
                        x={clampedX}
                        y={boxY}
                        width={boxW}
                        height={boxH}
                        rx="8"
                        fill="#4b1c2a"
                      />
                      <text
                        x={clampedX + boxW / 2}
                        y={boxY + 17}
                        textAnchor="middle"
                        fill="#ffffff"
                        fontSize="11"
                        fontWeight="700"
                      >
                        {activePoint.label} · {money(activePoint.amount)}
                      </text>
                      <text
                        x={clampedX + boxW / 2}
                        y={boxY + 33}
                        textAnchor="middle"
                        fill="#ffc9d7"
                        fontSize="10"
                      >
                        {activePoint.count} {activePoint.count === 1 ? "order" : "orders"}
                      </text>
                    </g>
                  );
                })()}
              </svg>
            </div>
          ) : (
            <div className="empty-state">No sales data matches the selected filters.</div>
          )}
        </section>

        <section className="panel revenue-category">
          <div className="section-title">
            <div>
              <h2>Sales by Category</h2>
              <p>Calculated from non-cancelled order items</p>
            </div>
          </div>
          {salesCategories.length ? (
            <div>
              <div className="dashboard-donut" style={{ background: chartGradient }}>
                <div>
                  <strong>{money(categorizedSalesTotal)}</strong>
                  <span>Category sales</span>
                </div>
              </div>
              <div className="revenue-legend">
                {salesCategories.map(([name, amount], index) => (
                  <div key={name}>
                    <i style={{ background: chartColors[index % chartColors.length] }} />
                    <span>{name}</span>
                    <b>{money(amount)}</b>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="empty-state">No categorized sales data for this filter.</div>
          )}
        </section>
      </div>

      <div className="dashboard-management">
        <section className="panel dashboard-list">
          <div className="section-title">
            <div>
              <h2>Customer Ranking</h2>
              <p>Top five customers by completed purchases</p>
            </div>
            <button className="text-action" onClick={() => onNavigate("sales")}>
              View sales
            </button>
          </div>
          {topCustomers.length ? (
            topCustomers.map((customer, index) => (
              <button
                className="dashboard-rank-row"
                key={`${customer.name}-${index}`}
                onClick={() => onNavigate("sales")}
              >
                <b>{index + 1}</b>
                <span>
                  <strong>{customer.name}</strong>
                  <small>{customer.items} items purchased</small>
                </span>
                <strong>{money(customer.spent)}</strong>
              </button>
            ))
          ) : (
            <div className="empty-state">No customer purchases in this period.</div>
          )}
        </section>

        <section className="panel dashboard-list">
          <div className="section-title">
            <div>
              <h2>Inventory Low Stock Alert</h2>
              <p>{lowProducts.length + lowRawMaterials.length} products and materials require attention</p>
            </div>
            <button className="alert-button" onClick={onLowStock}>
              View inventory
            </button>
          </div>
          {lowProducts.slice(0, 4).map((product) => (
            <button className="dashboard-stock-row" key={product.id} onClick={onLowStock}>
              <ProductImage
                product={{
                  product_name: product.name,
                  image_url: product.image,
                  image_removed: product.imageRemoved,
                }}
              />
              <span>
                <strong>{product.name}</strong>
                <small>
                  {product.category} · threshold {product.threshold}
                </small>
              </span>
              <Status tone="yellow">
                {product.stock === 0 ? "Out of Stock" : `${product.stock} left`}
              </Status>
            </button>
          ))}
          {lowRawMaterials.slice(0, 4).map((material) => (
            <button className="dashboard-stock-row" key={material.material_id} onClick={onLowStock}>
              {material.image_url ? (
                <img src={material.image_url} alt={material.material_name} />
              ) : (
                <span className="stock-placeholder" />
              )}
              <span>
                <strong>{material.material_name}</strong>
                <small>
                  {material.material_category} · reorder {material.minimum_stock_level} {material.unit_of_measure}
                </small>
              </span>
              <Status tone="yellow">
                {material.available <= 0 ? "Out of Stock" : `${material.available} left`}
              </Status>
            </button>
          ))}
          {lowProducts.length + lowRawMaterials.length === 0 && (
            <div className="empty-state">All tracked inventory is above its minimum level.</div>
          )}
        </section>
      </div>

      <section className="panel recent-orders">
        <div className="section-title">
          <div>
            <h2>Recent Orders</h2>
            <p>Order ID, customer name, date, amount, and status synchronized with Supabase</p>
          </div>
          <div className="header-actions">
            <input
              className="filter-pill sales-search"
              value={recentQuery}
              onChange={(e) => setRecentQuery(e.target.value)}
              placeholder="Search recent orders or customers..."
            />
            <button className="text-action" onClick={() => onNavigate("sales")}>
              View all orders
            </button>
          </div>
        </div>
        {recentOrderRows.length ? (
          <Table
            headers={["ORDER ID", "CUSTOMER NAME", "DATE", "AMOUNT", "STATUS"]}
            rows={recentOrderRows.map((order) => [
              <b>{order.orderNumber}</b>,
              order.customerName,
              displayDate(order.orderDate),
              <b>{money(order.totalAmount)}</b>,
              <Status
                tone={
                  order.status === "Cancelled"
                    ? "gray"
                    : order.status === "Completed" || order.status === "Delivered"
                      ? "green"
                      : ["Picked Up by Courier", "In Transit", "Out for Delivery", "Confirmed"].includes(order.status)
                        ? "pink"
                        : "yellow"
                }
              >
                {order.status}
              </Status>,
            ])}
          />
        ) : (
          <div className="empty-state">No orders match the selected date filter.</div>
        )}
      </section>
    </>
  );
}
