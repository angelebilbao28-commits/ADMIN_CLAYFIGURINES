import { useEffect, useState } from "react";
import { formatCurrency } from "../utils/currency";

const originalProductImages = new Map([
  ["Sleepy Bear Trinket Tray", "/assets/clay/clay-01.jpg"],
  ["Flower Trinket Tray", "/assets/clay/clay-02.jpg"],
  ["Cloud Dream Trinket Tray", "/assets/clay/clay-03.jpg"],
  ["Heart Trinket Tray", "/assets/clay/clay-04.jpg"],
  ["Elves & Dwarf Plant Buddy", "/assets/clay/clay-05.jpg"],
  ["Frog Plant Buddy", "/assets/clay/clay-06.jpg"],
  ["Mushroom Plant Buddy", "/assets/clay/clay-07.jpg"],
  ["Mini House Plant Buddy", "/assets/clay/clay-08.jpg"],
  ["Mr. Crab Desk Buddy", "/assets/clay/clay-09.jpg"],
  ["Cat Phone Holder Desk Buddy", "/assets/clay/clay-10.jpg"],
  ["Snake Container Desk Buddy", "/assets/clay/clay-11.jpg"],
  ["Mini Character Desk Buddy", "/assets/clay/clay-12.jpg"],
  ["Custom Mini-Me", "/assets/clay/clay-13.jpg"],
  ["Mini-Me & Pet", "/assets/clay/clay-14.jpg"],
  ["Couple Mini Figurines", "/assets/clay/clay-15.jpg"],
  ["Family Mini Figurines", "/assets/clay/clay-16.jpg"],
  ["Food Charms", "/assets/clay/clay-17.jpg"],
  ["Food Charm", "/assets/clay/clay-17.jpg"],
  ["Initial Charms", "/assets/clay/clay-18.jpg"],
  ["Initial Charm", "/assets/clay/clay-18.jpg"],
  ["Animal Charms", "/assets/clay/clay-19.jpg"],
  ["Animal Charm", "/assets/clay/clay-19.jpg"],
  ["Flower Charms", "/assets/clay/clay-20.jpg"],
  ["Flower Charm", "/assets/clay/clay-20.jpg"],
]);

export function originalProductImage(productName) {
  return originalProductImages.get(productName) ?? null;
}

export function productImageSource(product) {
  if (!product || product.image_removed) return null;
  return product.image_url || originalProductImage(product.product_name);
}

export function ProductImage({ product, className }) {
  const original = originalProductImage(product?.product_name);
  const [source, setSource] = useState(productImageSource(product));

  useEffect(() => {
    setSource(productImageSource(product));
  }, [product?.image_url, product?.product_name, product?.image_removed]);

  if (!source) {
    return (
      <span
        className={className ? `stock-placeholder ${className}` : "stock-placeholder"}
        aria-label="No product image available"
      />
    );
  }

  return (
    <img
      className={className}
      src={source}
      alt={product?.product_name || "Product"}
      onError={() => setSource(source !== original ? original : null)}
    />
  );
}

export const peso = (value) => formatCurrency(value, 2);

export const money = (value) => formatCurrency(value, 0);

export const dateLabel = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value || "Not provided"
    : date.toLocaleDateString("en-PH", { year: "numeric", month: "short", day: "numeric" });
};

export const displayDate = dateLabel;

export function displayStatus(value) {
  if (!value) return "Pending";
  const normalized = String(value).trim().toLowerCase().replaceAll("_", " ");
  if (normalized === "shipped") return "Ready for Delivery";
  if (normalized === "delivered") return "Completed";
  if (normalized === "ready for delivery") return "Ready for Delivery";
  return normalized.replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export const maskEmail = (value) => {
  if (!value || !value.includes("@")) return "Not provided";
  const [name, domain] = value.split("@");
  return `${name.slice(0, 2)}${"*".repeat(Math.max(2, name.length - 2))}@${domain}`;
};

export const maskPhone = (value) =>
  value ? `${value.slice(0, 4)} ••• •${value.slice(-3)}` : "Not provided";

export function inventoryDelta(transaction) {
  const type = String(transaction?.transaction_type || "").toLowerCase();
  const quantity = Number(transaction?.quantity || 0);
  if (type.includes("deduct") || type.includes("out") || type.includes("usage")) {
    return -Math.abs(quantity);
  }
  if (type.includes("add") || type.includes("in") || type.includes("receive")) {
    return Math.abs(quantity);
  }
  return quantity;
}

export function Header({ title, subtitle, action }) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function Status({ children, tone = "green" }) {
  return <span className={`status ${tone}`}>{children}</span>;
}

export function Kpi({ label, value, detail }) {
  return (
    <article className="kpi">
      <span>{label}</span>
      <strong>{value}</strong>
      {detail && <small>{detail}</small>}
    </article>
  );
}

export function Button({ children, onClick, secondary = false, danger = false, type = "button", disabled = false }) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`button ${secondary ? "secondary" : ""} ${danger ? "danger" : ""}`}
    >
      {children}
    </button>
  );
}

export function State({ title, detail, error = false, retry }) {
  return (
    <div className={`data-state ${error ? "error-state" : ""}`}>
      <b>{title}</b>
      <span>{detail}</span>
      {retry && <button onClick={retry}>Try Again</button>}
    </div>
  );
}

export function Table({ headers, rows = [], pageSize = 10 }) {
  const [page, setPage] = useState(1);
  const safeRows = Array.isArray(rows) ? rows : [];
  const totalRows = safeRows.length;
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const safePage = Math.min(page, totalPages);

  useEffect(() => {
    setPage(1);
  }, [totalRows]);

  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  const startIndex = (safePage - 1) * pageSize;
  const visibleRows = pageSize > 0 ? safeRows.slice(startIndex, startIndex + pageSize) : safeRows;

  return (
    <div className="table-shell">
      <table>
        <thead>
          <tr>
            {headers.map((header) => (
              <th key={header}>{header}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {visibleRows.map((row, index) => (
            <tr key={startIndex + index}>
              {row.map((cell, cellIndex) => (
                <td key={cellIndex}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {pageSize > 0 && totalRows > pageSize && (
        <div className="table-pagination">
          <span className="table-pagination-info">
            Showing {startIndex + 1}–{Math.min(startIndex + pageSize, totalRows)} of {totalRows}
          </span>
          <div className="table-pagination-controls">
            <button
              type="button"
              className="button secondary"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </button>
            <span>
              Page {safePage} of {totalPages}
            </span>
            <button
              type="button"
              className="button page-btn-next"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
