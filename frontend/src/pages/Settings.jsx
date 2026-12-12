import { useCallback, useEffect, useState } from "react";
import { Header, State } from "../components/UI";
import adminApi from "../services/api";
import { SUPPORTED_CURRENCIES } from "../utils/currency";

const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const SESSION_TIMEOUT_OPTIONS = [
  { value: 5, label: "5 minutes" },
  { value: 10, label: "10 minutes" },
  { value: 15, label: "15 minutes" },
  { value: 30, label: "30 minutes (Default)" },
  { value: 60, label: "1 hour" },
  { value: 120, label: "2 hours" },
  { value: 0, label: "Never" },
];

export default function Settings({ onLogout, onManagerUpdated, onOrganizationUpdated }) {
  const cached = adminApi.getCached("/api/admin/settings");
  const [manager, setManager] = useState(cached?.manager ?? null);
  const [organization, setOrganization] = useState(cached?.organization ?? null);
  const [loading, setLoading] = useState(!cached);
  const [savingOrg, setSavingOrg] = useState(false);
  const [savingGcash, setSavingGcash] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const [logoPreview, setLogoPreview] = useState(cached?.organization?.logo_url || null);
  const [logoFile, setLogoFile] = useState(null);
  const [removeLogo, setRemoveLogo] = useState(false);

  const [qrPreview, setQrPreview] = useState(cached?.organization?.gcash_qr_url || null);
  const [qrFile, setQrFile] = useState(null);
  const [removeQr, setRemoveQr] = useState(false);

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const data = await adminApi.getSettings();
      setManager(data.manager);
      setOrganization(data.organization);
      setLogoPreview(data.organization?.logo_url || null);
      setQrPreview(data.organization?.gcash_qr_url || null);
      setError("");
    } catch (err) {
      if (!silent) setError(err?.message || "Unable to load settings.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load({ silent: Boolean(adminApi.getCached("/api/admin/settings")) });
  }, [load]);

  const saveManager = async (event) => {
    event.preventDefault();
    if (!manager) return;
    const form = new FormData(event.currentTarget);
    setError("");
    setMessage("");
    try {
      const result = await adminApi.updateProfile({
        full_name: String(form.get("full_name") || "").trim() || null,
        phone_number: String(form.get("phone_number") || "").trim() || null,
      });
      setManager(result.manager);
      onManagerUpdated?.(result.manager);
      setMessage("Manager account settings saved.");
    } catch (err) {
      setError(err?.message || "Unable to save manager settings.");
    }
  };

  const saveOrganization = async (event) => {
    event.preventDefault();
    if (!organization) return;
    const form = new FormData(event.currentTarget);
    const vatPercent = Number(form.get("vat_percent") ?? 12);
    if (!Number.isFinite(vatPercent) || vatPercent < 0 || vatPercent > 100) {
      setError("VAT percentage must be between 0 and 100.");
      return;
    }

    setSavingOrg(true);
    setError("");
    setMessage("");
    try {
      let nextLogoUrl = removeLogo ? null : organization.logo_url ?? null;
      if (logoFile) {
        const up = await adminApi.uploadOrgAsset(logoFile, "logo");
        nextLogoUrl = up.url;
      }

      const result = await adminApi.updateOrganization({
        organization_name: String(form.get("organization_name") || "").trim(),
        email: String(form.get("email") || "").trim(),
        contact_number: String(form.get("contact_number") || "").trim(),
        address: String(form.get("address") || "").trim(),
        location: String(form.get("location") || "").trim(),
        currency_code: String(form.get("currency_code") || "PHP"),
        vat_rate: Number((vatPercent / 100).toFixed(4)),
        session_timeout_minutes: Number(form.get("session_timeout_minutes") ?? 30),
        logo_url: nextLogoUrl,
      });

      setOrganization(result.organization);
      setLogoPreview(result.organization?.logo_url || null);
      setLogoFile(null);
      setRemoveLogo(false);
      onOrganizationUpdated?.(result.organization);
      setMessage("Organization settings saved and synchronized.");
    } catch (err) {
      setError(err?.message || "Unable to save organization settings.");
    } finally {
      setSavingOrg(false);
    }
  };

  const saveGcashSettings = async (event) => {
    event.preventDefault();
    if (!organization) return;
    const form = new FormData(event.currentTarget);
    setSavingGcash(true);
    setError("");
    setMessage("");
    try {
      let nextQrUrl = removeQr ? null : organization.gcash_qr_url ?? null;
      if (qrFile) {
        const up = await adminApi.uploadOrgAsset(qrFile, "gcash_qr");
        nextQrUrl = up.url;
      }

      const result = await adminApi.updateOrganization({
        organization_name: organization.organization_name,
        gcash_account_name: String(form.get("gcash_account_name") || "").trim(),
        gcash_number: String(form.get("gcash_number") || "").trim(),
        gcash_qr_url: nextQrUrl,
      });

      setOrganization(result.organization);
      setQrPreview(result.organization?.gcash_qr_url || null);
      setQrFile(null);
      setRemoveQr(false);
      onOrganizationUpdated?.(result.organization);
      setMessage("GCash payment configuration saved.");
    } catch (err) {
      setError(err?.message || "Unable to save GCash settings.");
    } finally {
      setSavingGcash(false);
    }
  };

  if (loading) {
    return (
      <>
        <Header title="Settings" subtitle="Configure your MiniLikha store profile, logo, currency, VAT rate, GCash payment QR, and manager account." />
        <State title="Loading settings…" detail="Reading your organization configuration." />
      </>
    );
  }

  return (
    <>
      <Header title="Settings" subtitle="Configure your MiniLikha store profile, logo, currency, VAT rate, GCash payment QR, and manager account." />
      {error && <div className="form-error module-message">{error}</div>}
      {message && <div className="form-success module-message">{message}</div>}

      <div className="settings-grid">
        <form className="panel settings-form" onSubmit={saveOrganization}>
          <h2>Organization Settings</h2>
          <label>
            Organization Name
            <input
              name="organization_name"
              defaultValue={organization?.organization_name ?? "MiniLikha Clay Figurines"}
              required
            />
          </label>
          <div className="form-grid">
            <label>
              Email
              <input name="email" type="email" defaultValue={organization?.email ?? ""} placeholder="hello@minilikha.ph" />
            </label>
            <label>
              Contact Number
              <input name="contact_number" defaultValue={organization?.contact_number ?? ""} placeholder="+63 900 000 0000" />
            </label>
          </div>
          <label>
            Address
            <input name="address" defaultValue={organization?.address ?? ""} placeholder="Street / Building / Barangay" />
          </label>
          <label>
            Location (City / Province)
            <input name="location" defaultValue={organization?.location ?? ""} placeholder="City / Province, Philippines" />
          </label>
          <div className="form-grid">
            <label>
              Currency
              <select name="currency_code" defaultValue={organization?.currency_code ?? "PHP"}>
                {Object.values(SUPPORTED_CURRENCIES).map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              VAT (%)
              <input
                name="vat_percent"
                type="number"
                min="0"
                max="100"
                step="0.5"
                defaultValue={Math.round(Number(organization?.vat_rate ?? 0.12) * 1000) / 10}
                required
              />
            </label>
            <label>
              Session Timeout
              <select
                name="session_timeout_minutes"
                defaultValue={String(organization?.session_timeout_minutes ?? 30)}
              >
                {SESSION_TIMEOUT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={String(opt.value)}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label>
            Organization Logo
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                if (!file.type.startsWith("image/") || file.size > MAX_IMAGE_SIZE) {
                  setError("Choose a PNG, JPEG, or WebP logo up to 5 MB.");
                  return;
                }
                setLogoFile(file);
                setLogoPreview(URL.createObjectURL(file));
                setRemoveLogo(false);
              }}
            />
          </label>
          {logoPreview && !removeLogo && (
            <div className="image-preview">
              <img src={logoPreview} alt="Organization logo" />
              <span>Logo preview</span>
              <button
                type="button"
                className="text-action"
                onClick={() => {
                  setLogoFile(null);
                  setLogoPreview(null);
                  setRemoveLogo(true);
                }}
              >
                Remove
              </button>
            </div>
          )}
          <div className="modal-actions">
            <button className="button" type="submit" disabled={!organization || savingOrg}>
              {savingOrg ? "Saving…" : "Save Organization Settings"}
            </button>
          </div>
        </form>

        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          <form className="panel settings-form" onSubmit={saveGcashSettings}>
            <h2>GCash Payment Configuration</h2>
            <label>
              GCash Account Name
              <input
                name="gcash_account_name"
                defaultValue={organization?.gcash_account_name ?? ""}
                placeholder="e.g. Angele Marie Bilbao"
              />
            </label>
            <label>
              GCash Number
              <input
                name="gcash_number"
                defaultValue={organization?.gcash_number ?? ""}
                placeholder="0917 000 0000"
              />
            </label>
            <label>
              Upload / Replace GCash QR Image
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (!file) return;
                  if (!file.type.startsWith("image/") || file.size > MAX_IMAGE_SIZE) {
                    setError("Choose a PNG, JPEG, or WebP QR image up to 5 MB.");
                    return;
                  }
                  setQrFile(file);
                  setQrPreview(URL.createObjectURL(file));
                  setRemoveQr(false);
                }}
              />
            </label>
            {qrPreview && !removeQr ? (
              <div className="image-preview">
                <img src={qrPreview} alt="GCash QR" />
                <span>Saved GCash QR image</span>
                <button
                  type="button"
                  className="text-action"
                  onClick={() => {
                    setQrFile(null);
                    setQrPreview(null);
                    setRemoveQr(true);
                  }}
                >
                  Remove
                </button>
              </div>
            ) : (
              <p className="tax-note">
                No GCash QR image uploaded yet. Upload your actual GCash QR screenshot here when ready.
              </p>
            )}
            <button className="button" type="submit" disabled={!organization || savingGcash}>
              {savingGcash ? "Saving…" : "Save GCash Settings"}
            </button>
          </form>

          <form className="panel settings-form" onSubmit={saveManager}>
            <h2>Manager Account</h2>
            <label>
              Full Name
              <input name="full_name" defaultValue={manager?.full_name ?? ""} />
            </label>
            <label>
              Email
              <input value={manager?.email ?? ""} disabled />
            </label>
            <label>
              Phone Number
              <input name="phone_number" defaultValue={manager?.phone_number ?? ""} />
            </label>
            <div className="modal-actions">
              <button className="button" type="submit">
                Save Account
              </button>
              <button type="button" className="button secondary" onClick={onLogout}>
                Sign Out
              </button>
            </div>
          </form>
        </div>
      </div>
    </>
  );
}
