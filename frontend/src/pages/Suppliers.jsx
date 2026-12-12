import { useCallback, useEffect, useState } from "react";
import { Header, Kpi, State, Status, Table } from "../components/UI";
import adminApi from "../services/api";

const SUPPLIER_CATEGORIES = [
  "Clay & Sculpting Materials",
  "Paint & Coloring",
  "Tools & Equipment",
  "Glaze & Finishing",
  "Packaging Materials",
  "Decorative Accessories",
];

function SupplierModal({ supplier, onClose, onSaved }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const moqRaw = String(form.get("minimum_order_quantity") || "").trim();
    const payload = {
      supplier_name: String(form.get("supplier_name") || "").trim(),
      supplier_category: String(form.get("supplier_category") || "").trim() || null,
      contact_person: String(form.get("contact_person") || "").trim() || null,
      contact_number: String(form.get("contact_number") || "").trim() || null,
      email: String(form.get("email") || "").trim() || null,
      company: String(form.get("company") || "").trim() || null,
      complete_address: String(form.get("complete_address") || "").trim() || null,
      materials_supplied: String(form.get("materials_supplied") || "").trim() || null,
      unit_price_list: String(form.get("unit_price_list") || "").trim() || null,
      minimum_order_quantity: moqRaw === "" ? null : Number(moqRaw),
      lead_time: String(form.get("lead_time") || "").trim() || null,
      payment_terms: String(form.get("payment_terms") || "").trim() || null,
      status: String(form.get("status") || "Active"),
      notes: String(form.get("notes") || "").trim() || null,
    };

    if (!payload.supplier_name) {
      setError("Supplier name is required.");
      return;
    }

    setSaving(true);
    setError("");
    try {
      if (supplier) {
        await adminApi.updateSupplier(supplier.supplier_id, payload);
      } else {
        await adminApi.createSupplier(payload);
      }
      onSaved();
    } catch (err) {
      setError(err?.message || "Unable to save supplier.");
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <form className="modal" onSubmit={submit} onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h2>{supplier ? "Edit Supplier" : "Add Supplier"}</h2>
            <p>Manage clay and craft material suppliers linked to Inventory.</p>
          </div>
          <button type="button" onClick={onClose}>
            ×
          </button>
        </div>

        <div className="form-grid">
          <label>
            Supplier Name *
            <input name="supplier_name" defaultValue={supplier?.supplier_name ?? ""} required />
          </label>
          <label>
            Company Name
            <input name="company" defaultValue={supplier?.company ?? ""} />
          </label>
        </div>

        <div className="form-grid">
          <label>
            Supplier Category
            <select name="supplier_category" defaultValue={supplier?.supplier_category ?? SUPPLIER_CATEGORIES[0]}>
              {SUPPLIER_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </label>
          <label>
            Supplier Status
            <select name="status" defaultValue={supplier?.status || "Active"}>
              <option value="Active">Active</option>
              <option value="Inactive">Inactive</option>
            </select>
          </label>
        </div>

        <div className="form-grid">
          <label>
            Contact Person
            <input name="contact_person" defaultValue={supplier?.contact_person ?? ""} />
          </label>
          <label>
            Contact Number
            <input name="contact_number" defaultValue={supplier?.contact_number ?? ""} />
          </label>
        </div>

        <div className="form-grid">
          <label>
            Email Address
            <input name="email" type="email" defaultValue={supplier?.email ?? ""} />
          </label>
          <label>
            Payment Terms
            <input
              name="payment_terms"
              defaultValue={supplier?.payment_terms ?? ""}
              placeholder="e.g. Net 15, COD, 50% DP"
            />
          </label>
        </div>

        <label>
          Complete Business Address
          <input name="complete_address" defaultValue={supplier?.complete_address ?? ""} />
        </label>

        <div className="form-grid">
          <label>
            Materials Supplied
            <input
              name="materials_supplied"
              defaultValue={supplier?.materials_supplied ?? ""}
              placeholder="e.g. Air-Dry Clay, Polymer Clay"
            />
          </label>
          <label>
            Unit Price / Price List
            <input
              name="unit_price_list"
              defaultValue={supplier?.unit_price_list ?? ""}
              placeholder="e.g. Air-Dry Clay ₱150/kg"
            />
          </label>
        </div>

        <div className="form-grid">
          <label>
            Minimum Order Quantity
            <input
              name="minimum_order_quantity"
              type="number"
              min="0"
              step="1"
              defaultValue={supplier?.minimum_order_quantity ?? ""}
            />
          </label>
          <label>
            Lead Time
            <input
              name="lead_time"
              defaultValue={supplier?.lead_time ?? ""}
              placeholder="e.g. 2–4 business days"
            />
          </label>
        </div>

        <label>
          Additional Notes
          <textarea name="notes" defaultValue={supplier?.notes ?? ""} />
        </label>

        {error && <p className="form-error">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="button secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button" disabled={saving}>
            {saving ? "Saving…" : "Save Supplier"}
          </button>
        </div>
      </form>
    </div>
  );
}

export default function Suppliers() {
  const cached = adminApi.getCached("/api/admin/suppliers");
  const [suppliers, setSuppliers] = useState(cached?.suppliers || []);
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("All");
  const [statusFilter, setStatusFilter] = useState("All");
  const [editing, setEditing] = useState(null);
  const [viewing, setViewing] = useState(null);

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setLoading(true);
      setError("");
    }
    try {
      const data = await adminApi.getSuppliers();
      setSuppliers(data.suppliers || []);
    } catch (err) {
      if (!silent) setError(err?.message || "Unable to load suppliers.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load({ silent: Boolean(adminApi.getCached("/api/admin/suppliers")) });
  }, [load]);

  const toggleStatus = async (supplier) => {
    const nextStatus = supplier.status === "Active" ? "Inactive" : "Active";
    if (
      nextStatus === "Inactive" &&
      !window.confirm(`Deactivate supplier "${supplier.supplier_name}"?`)
    ) {
      return;
    }
    setError("");
    setMessage("");
    try {
      await adminApi.toggleSupplierStatus(supplier.supplier_id, nextStatus);
      setMessage(`Supplier ${supplier.supplier_name} marked ${nextStatus}.`);
      void load({ silent: true });
    } catch (err) {
      setError(err?.message || "Unable to update supplier status.");
    }
  };

  const removeSupplier = async (supplier) => {
    if (
      !window.confirm(
        `Delete supplier "${supplier.supplier_name}"? This action cannot be undone.`
      )
    ) {
      return;
    }
    setError("");
    setMessage("");
    try {
      await adminApi.deleteSupplier(supplier.supplier_id);
      setMessage(`Supplier "${supplier.supplier_name}" deleted.`);
      void load({ silent: true });
    } catch (err) {
      setError(err?.message || "Unable to delete supplier.");
    }
  };

  if (loading) {
    return (
      <>
        <Header title="Supplier Management" subtitle="Organize your clay, paint, packaging, and craft material vendors, contact details, and payment terms." />
        <State title="Loading suppliers…" detail="Reading supplier records from Supabase." />
      </>
    );
  }

  const categories = [
    ...new Set([...SUPPLIER_CATEGORIES, ...suppliers.map((s) => s.supplier_category).filter(Boolean)]),
  ];
  const shown = suppliers.filter((s) => {
    const matchesCategory = categoryFilter === "All" || s.supplier_category === categoryFilter;
    const matchesStatus = statusFilter === "All" || s.status === statusFilter;
    const matchesQuery = `${s.supplier_id} ${s.supplier_name} ${s.supplier_category ?? ""} ${s.company ?? ""} ${s.contact_person ?? ""} ${s.materials_supplied ?? ""}`
      .toLowerCase()
      .includes(query.toLowerCase());
    return matchesCategory && matchesStatus && matchesQuery;
  });

  const activeCount = suppliers.filter((s) => s.status === "Active").length;

  return (
    <>
      <Header
        title="Supplier Management"
        subtitle="Organize your clay, paint, packaging, and craft material vendors, contact details, and payment terms."
        action={
          <div className="header-actions">
            <button className="button secondary" type="button" onClick={() => void load()}>
              Refresh
            </button>
            <button className="button" type="button" onClick={() => setEditing("new")}>
              + Add Supplier
            </button>
          </div>
        }
      />

      {error && <State title="Supplier error" detail={error} error retry={() => void load()} />}
      {message && <div className="form-success module-message">{message}</div>}

      <div className="kpi-row three">
        <Kpi label="Total Suppliers" value={String(suppliers.length)} detail="Registered suppliers" />
        <Kpi label="Active Suppliers" value={String(activeCount)} detail="Available for raw material links" />
        <Kpi
          label="Inactive Suppliers"
          value={String(suppliers.length - activeCount)}
          detail="Deactivated accounts"
        />
      </div>

      <div className="staff-tools">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search supplier name, category, company, contact, or materials..."
        />
        <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
          <option value="All">All Categories</option>
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="All">All Statuses</option>
          <option value="Active">Active</option>
          <option value="Inactive">Inactive</option>
        </select>
      </div>

      {shown.length ? (
        <Table
          headers={[
            "SUPPLIER ID",
            "SUPPLIER NAME",
            "COMPANY NAME",
            "SUPPLIER CATEGORY",
            "CONTACT PERSON",
            "CONTACT NUMBER",
            "EMAIL ADDRESS",
            "COMPLETE BUSINESS ADDRESS",
            "MATERIALS SUPPLIED",
            "UNIT PRICE / PRICE LIST",
            "MIN. ORDER QTY",
            "LEAD TIME",
            "PAYMENT TERMS",
            "SUPPLIER STATUS",
            "ADDITIONAL NOTES",
            "ACTIONS",
          ]}
          rows={shown.map((s) => [
            String(s.supplier_id).slice(0, 8),
            <b>{s.supplier_name}</b>,
            s.company || "—",
            s.supplier_category || "—",
            s.contact_person || "—",
            s.contact_number || "—",
            s.email || "—",
            s.complete_address || "—",
            s.materials_supplied || "—",
            s.unit_price_list || "—",
            s.minimum_order_quantity ?? "—",
            s.lead_time || "—",
            s.payment_terms || "—",
            <Status tone={s.status === "Active" ? "green" : "gray"}>{s.status}</Status>,
            s.notes || "—",
            <span className="row-actions">
              <button type="button" onClick={() => setViewing(s)}>
                View
              </button>
              <button type="button" onClick={() => setEditing(s)}>
                Edit
              </button>
              <button type="button" onClick={() => void toggleStatus(s)}>
                {s.status === "Active" ? "Deactivate" : "Activate"}
              </button>
              <button type="button" onClick={() => void removeSupplier(s)}>
                Delete
              </button>
            </span>,
          ])}
        />
      ) : (
        <div className="empty-state">
          No suppliers found yet. Click "+ Add Supplier" to add your first raw material supplier.
        </div>
      )}

      {editing && (
        <SupplierModal
          supplier={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setMessage("Supplier saved successfully.");
            void load({ silent: true });
          }}
        />
      )}

      {viewing && (
        <div className="modal-backdrop" onMouseDown={() => setViewing(null)}>
          <section className="modal" onMouseDown={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <span className="overline">{viewing.supplier_id}</span>
                <h2>{viewing.supplier_name}</h2>
                <p>{viewing.company || "Independent Supplier"}</p>
              </div>
              <button type="button" onClick={() => setViewing(null)}>
                ×
              </button>
            </div>
            <div className="order-detail-grid">
              <div>
                <small>Supplier Category</small>
                <b>{viewing.supplier_category || "—"}</b>
              </div>
              <div>
                <small>Supplier Status</small>
                <b>{viewing.status}</b>
              </div>
              <div>
                <small>Contact Person</small>
                <b>{viewing.contact_person || "—"}</b>
              </div>
              <div>
                <small>Contact Number</small>
                <b>{viewing.contact_number || "—"}</b>
              </div>
              <div>
                <small>Email Address</small>
                <b>{viewing.email || "—"}</b>
              </div>
              <div>
                <small>Payment Terms</small>
                <b>{viewing.payment_terms || "—"}</b>
              </div>
              <div className="full">
                <small>Complete Business Address</small>
                <b>{viewing.complete_address || "—"}</b>
              </div>
              <div>
                <small>Materials Supplied</small>
                <b>{viewing.materials_supplied || "—"}</b>
              </div>
              <div>
                <small>Unit Price / Price List</small>
                <b>{viewing.unit_price_list || "—"}</b>
              </div>
              <div>
                <small>Minimum Order Quantity</small>
                <b>{viewing.minimum_order_quantity ?? "—"}</b>
              </div>
              <div>
                <small>Lead Time</small>
                <b>{viewing.lead_time || "—"}</b>
              </div>
              <div className="full">
                <small>Additional Notes</small>
                <b>{viewing.notes || "None"}</b>
              </div>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
