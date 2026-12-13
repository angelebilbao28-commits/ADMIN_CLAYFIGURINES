import { useCallback, useEffect, useState } from "react";
import { Header, State, Status, Table, dateLabel } from "../components/UI";
import adminApi from "../services/api";

const CLAY_STAFF_POSITIONS = [
  "Manager",
  "Production Supervisor",
  "Clay Artist / Sculptor",
  "Finishing and Painting Staff",
  "Quality Control Staff",
  "Packaging Staff",
  "Logistics Staff",
  "Inventory Staff",
  "Sales and Customer Service Staff",
  "Administrative Staff",
];

function StaffViewModal({ staff, onClose, onEdit }) {
  if (!staff) return null;
  const isActive = String(staff.employment_status || "").toLowerCase() === "active";
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <section className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <span className="overline">STAFF ID: {staff.staff_id || staff.id}</span>
            <h2>{staff.full_name || "Unnamed staff"}</h2>
            <p>{staff.position}</p>
          </div>
          <button type="button" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="order-detail-grid">
          <div>
            <small>Email Address</small>
            <b>{staff.email || "Not provided"}</b>
          </div>
          <div>
            <small>Contact Number</small>
            <b>{staff.contact_number || staff.phone_number || "Not provided"}</b>
          </div>
          <div>
            <small>Date Hired</small>
            <b>{dateLabel(staff.date_hired || staff.created_at)}</b>
          </div>
          <div>
            <small>Employment Status</small>
            <Status tone={isActive ? "green" : "gray"}>{staff.employment_status || "Unknown"}</Status>
          </div>
        </div>
        <div className="modal-actions">
          <button type="button" className="button secondary" onClick={onClose}>
            Close
          </button>
          <button type="button" className="button" onClick={onEdit}>
            Edit Staff
          </button>
        </div>
      </section>
    </div>
  );
}

function StaffAddModal({ positions, onClose, onSaved }) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payload = {
      full_name: String(form.get("full_name") || "").trim(),
      position: String(form.get("position") || "Employee").trim(),
      email: String(form.get("email") || "").trim().toLowerCase(),
      contact_number: String(form.get("contact_number") || "").trim(),
      date_hired: String(form.get("date_hired") || "").trim(),
      employment_status: String(form.get("employment_status") || "Active"),
      password: String(form.get("password") || ""),
    };

    if (!payload.full_name || !payload.email || !payload.password) {
      setError("Full name, email, and password are required.");
      return;
    }

    setSaving(true);
    setError("");
    try {
      await adminApi.createStaff(payload);
      onSaved();
    } catch (err) {
      setError(err?.message || "Unable to add staff member.");
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <form className="modal" onSubmit={submit} onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h2>Add Staff Member</h2>
            <p>Creates an authorized staff login and links it to the staff table.</p>
          </div>
          <button type="button" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="form-grid">
          <label>
            Staff Name *
            <input name="full_name" required placeholder="Full name" />
          </label>
          <label>
            Position *
            <select name="position" defaultValue="Clay Artist / Sculptor">
              {positions.map((pos) => (
                <option key={pos} value={pos}>
                  {pos}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="form-grid">
          <label>
            Email *
            <input name="email" type="email" required placeholder="staff@minilikha.ph" />
          </label>
          <label>
            Contact Number
            <input name="contact_number" placeholder="+63 900 000 0000" />
          </label>
        </div>
        <div className="form-grid">
          <label>
            Date Hired
            <input
              name="date_hired"
              type="date"
              defaultValue={new Date().toISOString().slice(0, 10)}
            />
          </label>
          <label>
            Status
            <select name="employment_status" defaultValue="Active">
              <option value="Active">Active</option>
              <option value="Inactive">Inactive</option>
            </select>
          </label>
        </div>
        <label>
          Temporary Password (min. 8 characters) *
          <input name="password" type="password" minLength={8} required />
        </label>
        {error && <p className="form-error">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="button secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button" disabled={saving}>
            {saving ? "Adding…" : "Add Staff"}
          </button>
        </div>
      </form>
    </div>
  );
}

function StaffEdit({ staff, positions, employmentStatuses, currentUserId, onClose, onSaved }) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const editingSelf = staff.id === currentUserId;

  const submit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const values = {
      full_name: String(form.get("full_name") || "") || null,
      contact_number: String(form.get("contact_number") || "") || null,
      phone_number: String(form.get("contact_number") || "") || null,
      date_hired: String(form.get("date_hired") || "") || null,
    };
    if (!editingSelf) {
      values.position = String(form.get("position"));
      values.employment_status = String(form.get("employment_status"));
    }

    setSaving(true);
    setError("");
    try {
      await adminApi.updateStaff(staff.id, values);
      onSaved();
    } catch (err) {
      setError(err?.message || "Unable to update staff record.");
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <form className="modal" onSubmit={submit} onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h2>Edit Authorized Staff</h2>
            <p>Only authorized organization staff accounts are managed here.</p>
          </div>
          <button type="button" onClick={onClose}>
            ×
          </button>
        </div>
        <label>
          Staff Name
          <input name="full_name" defaultValue={staff.full_name ?? ""} required />
        </label>
        <div className="form-grid">
          <label>
            Contact Number
            <input name="contact_number" defaultValue={staff.contact_number || staff.phone_number || ""} />
          </label>
          <label>
            Date Hired
            <input
              name="date_hired"
              type="date"
              defaultValue={
                staff.date_hired ? String(staff.date_hired).slice(0, 10) : ""
              }
            />
          </label>
        </div>
        <div className="form-grid">
          <label>
            Position
            <select name="position" defaultValue={staff.position} disabled={editingSelf}>
              {positions.map((position) => (
                <option key={position}>{position}</option>
              ))}
            </select>
          </label>
          <label>
            Status
            <select
              name="employment_status"
              defaultValue={staff.employment_status || "Active"}
              disabled={editingSelf}
            >
              {employmentStatuses.map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </select>
          </label>
        </div>
        {editingSelf && (
          <p className="tax-note">
            You can update your contact details, but you cannot change your own position or deactivate yourself.
          </p>
        )}
        {error && <p className="form-error">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="button secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="button" type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save Staff"}
          </button>
        </div>
      </form>
    </div>
  );
}

export default function Staff({ currentUserId }) {
  const cached = adminApi.getCached("/api/admin/staff");
  const [staff, setStaff] = useState(cached?.staff || []);
  const [editing, setEditing] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const [positionFilter, setPositionFilter] = useState("All");
  const [statusFilter, setStatusFilter] = useState("All");
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const data = await adminApi.getStaff();
      setStaff(data.staff || []);
      setError("");
    } catch (err) {
      if (!silent) setError(err?.message || "Unable to load staff records.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load({ silent: Boolean(adminApi.getCached("/api/admin/staff")) });
  }, [load]);

  const toggleStatus = async (member) => {
    const isCurrentlyActive = String(member.employment_status || "").toLowerCase() === "active";
    const nextStatus = isCurrentlyActive ? "Inactive" : "Active";
    if (
      isCurrentlyActive &&
      !window.confirm(`Are you sure you want to deactivate ${member.full_name || member.email}?`)
    ) {
      return;
    }
    setError("");
    setMessage("");
    try {
      await adminApi.toggleStaffStatus(member.id, nextStatus);
      setMessage(`${member.full_name || member.email} marked ${nextStatus}.`);
      void load({ silent: true });
    } catch (err) {
      setError(err?.message || "Unable to update staff status.");
    }
  };

  const removeStaff = async (member) => {
    if (
      !window.confirm(
        `Delete staff member "${member.full_name || member.email}"? This will also remove their login account.`
      )
    ) {
      return;
    }
    setError("");
    setMessage("");
    try {
      await adminApi.deleteStaff(member.id);
      setMessage(`${member.full_name || member.email} deleted.`);
      void load({ silent: true });
    } catch (err) {
      setError(err?.message || "Unable to delete staff member.");
    }
  };

  if (loading) {
    return (
      <>
        <Header title="Staff Management" subtitle="Manage your MiniLikha studio team, roles, hiring dates, and active staff access." />
        <State title="Loading staff…" detail="Loading staff records from the staff table." />
      </>
    );
  }

  const positions = [
    ...new Set([...CLAY_STAFF_POSITIONS, ...staff.map((member) => member.position).filter(Boolean)]),
  ];
  const employmentStatuses = [
    ...new Set(["Active", "Inactive", ...staff.map((member) => member.employment_status).filter(Boolean)]),
  ];
  const shown = staff.filter((member) => {
    const matchesPos = positionFilter === "All" || member.position === positionFilter;
    const matchesStatus = statusFilter === "All" || member.employment_status === statusFilter;
    const matchesQuery = `${member.staff_id || member.id} ${member.full_name ?? ""} ${member.email ?? ""} ${member.position ?? ""} ${member.contact_number ?? member.phone_number ?? ""}`
      .toLowerCase()
      .includes(query.toLowerCase());
    return matchesPos && matchesStatus && matchesQuery;
  });

  return (
    <>
      <Header
        title="Staff Management"
        subtitle="Manage your MiniLikha studio team, roles, hiring dates, and active staff access."
        action={
          <div className="header-actions">
            <button className="button secondary" type="button" onClick={() => void load()}>
              Refresh
            </button>
            <button className="button" type="button" onClick={() => setAdding(true)}>
              + Add Staff
            </button>
          </div>
        }
      />
      {error && <State title="Staff data error" detail={error} error retry={() => void load()} />}
      {message && <div className="form-success module-message">{message}</div>}
      <div className="staff-tools">
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search staff ID, name, email, contact, or position..."
        />
        <select value={positionFilter} onChange={(e) => setPositionFilter(e.target.value)}>
          <option value="All">All Positions</option>
          {positions.map((pos) => (
            <option key={pos} value={pos}>
              {pos}
            </option>
          ))}
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="All">All Statuses</option>
          {employmentStatuses.map((st) => (
            <option key={st} value={st}>
              {st}
            </option>
          ))}
        </select>
      </div>
      {shown.length ? (
        <Table
          headers={[
            "STAFF ID",
            "STAFF NAME",
            "POSITION",
            "EMAIL ADDRESS",
            "CONTACT NUMBER",
            "DATE HIRED",
            "EMPLOYMENT STATUS",
            "ACTIONS",
          ]}
          rows={shown.map((member) => {
            const isActive = String(member.employment_status || "").toLowerCase() === "active";
            const isSelf = member.id === currentUserId;
            return [
              String(member.staff_id || member.id).slice(0, 8),
              <b>{member.full_name || "Unnamed staff"}</b>,
              <Status tone="pink">{member.position || "Staff"}</Status>,
              member.email || "Not provided",
              member.contact_number || member.phone_number || "Not provided",
              dateLabel(member.date_hired || member.created_at),
              <Status tone={isActive ? "green" : "gray"}>
                {member.employment_status || "Unknown"}
              </Status>,
              <span className="row-actions">
                <button type="button" onClick={() => setViewing(member)}>
                  View
                </button>
                <button type="button" onClick={() => setEditing(member)}>
                  Edit
                </button>
                {!isSelf && (
                  <>
                    <button type="button" onClick={() => void toggleStatus(member)}>
                      {isActive ? "Deactivate" : "Activate"}
                    </button>
                    <button type="button" onClick={() => void removeStaff(member)}>
                      Delete
                    </button>
                  </>
                )}
              </span>,
            ];
          })}
        />
      ) : (
        <div className="empty-state">No staff records match your search.</div>
      )}

      {viewing && (
        <StaffViewModal
          staff={viewing}
          onClose={() => setViewing(null)}
          onEdit={() => {
            const target = viewing;
            setViewing(null);
            setEditing(target);
          }}
        />
      )}

      {adding && (
        <StaffAddModal
          positions={positions}
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            setMessage("Staff account created and saved.");
            void load({ silent: true });
          }}
        />
      )}

      {editing && (
        <StaffEdit
          staff={editing}
          positions={positions}
          employmentStatuses={employmentStatuses}
          currentUserId={currentUserId}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setMessage("Staff record updated.");
            void load({ silent: true });
          }}
        />
      )}
    </>
  );
}
