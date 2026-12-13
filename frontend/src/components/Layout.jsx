import { useState } from "react";
import NotificationBell from "./NotificationBell";

const nav = [
  { view: "dashboard", label: "Dashboard" },
  { view: "products", label: "Product Management" },
  { view: "customers", label: "Customer Management" },
  { view: "sales", label: "Sales Management" },
  { view: "logistics", label: "Logistics" },
  { view: "inventory", label: "Inventory & Raw Materials" },
  { view: "suppliers", label: "Suppliers" },
  { view: "reports", label: "Reports" },
  { view: "staff", label: "Staff Management" },
  { view: "settings", label: "Settings" },
];

export function Sidebar({ view, onNavigate, onLogout, manager, organization }) {
  const [menu, setMenu] = useState(false);
  const displayName = manager?.full_name || "Manager";
  const displayEmail = manager?.email || "manager@minilikha.ph";
  const logoSrc = organization?.logo_url || "/assets/32708.png";
  const initials =
    displayName
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => part[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "ML";

  return (
    <aside className="sidebar">
      <div className="brand">
        <img src={logoSrc} alt={organization?.organization_name || "MiniLikha"} />
        <span>CLAY FIGURINES</span>
      </div>
      <nav>
        {nav.map((item) => (
          <button
            key={item.view}
            className={view === item.view ? "active" : ""}
            onClick={() => {
              setMenu(false);
              onNavigate(item.view);
            }}
          >
            {item.label}
          </button>
        ))}
      </nav>
      <div className="account">
        <span className="avatar">{initials}</span>
        <span>
          <b>{displayName}</b>
          <small>{displayEmail}</small>
        </span>
        <button aria-label="Profile menu" onClick={() => setMenu(!menu)}>
          •••
        </button>
        {menu && (
          <div className="profile-menu">
            <button
              onClick={() => {
                setMenu(false);
                onNavigate("settings");
              }}
            >
              Profile & Settings
            </button>
            <button
              onClick={() => {
                setMenu(false);
                onLogout();
              }}
            >
              Sign Out
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}

export default function Shell({ view, onNavigate, onLogout, manager, organization, children }) {
  const orgName = organization?.organization_name || "MiniLikha Clay Figurines";
  const vatPercent = Math.round(Number(organization?.vat_rate ?? 0.12) * 100);
  const currency = organization?.currency_code || "PHP";

  return (
    <div className="shell">
      <Sidebar view={view} onNavigate={onNavigate} onLogout={onLogout} manager={manager} organization={organization} />
      <div className="workspace">
        <header className="topbar">
          <b>{orgName}</b>
          <div className="topbar-right">
            <span>Currency: {currency} · VAT: {vatPercent}%</span>
            <NotificationBell onNavigate={onNavigate} />
          </div>
        </header>
        <main>{children}</main>
      </div>
    </div>
  );
}
