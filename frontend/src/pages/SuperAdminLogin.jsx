import { useState } from "react";
import { Button } from "../components/UI";

export default function SuperAdminLogin({ onLogin, onBackToOrgLogin }) {
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState("");

  const submit = async (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setLoading(true);
    setMessage("");
    const errorMessage = await onLogin(
      String(data.get("email") || ""),
      String(data.get("password") || "")
    );
    if (errorMessage) {
      setMessage(errorMessage);
    }
    setLoading(false);
  };

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={submit}>
        <img src="/assets/32708.png" alt="MiniLikha" />
        <span className="login-brandline">MINILIKHA · SUPER ADMIN PORTAL</span>
        <div className="reset-heading">
          <h1>Super Admin Sign In</h1>
          <p>Monitor all organizations, inventory, orders, and reports under MINILIKHA.</p>
        </div>
        <label>
          Super Admin Email
          <div className="input-with-icon">
            <span>✉</span>
            <input name="email" type="email" required placeholder="superadmin@minilikha.ph" />
          </div>
        </label>
        <label>
          Password
          <div className="input-with-icon">
            <span>⌑</span>
            <input
              name="password"
              type={showPassword ? "text" : "password"}
              required
              placeholder="Enter Super Admin password"
            />
            <button
              type="button"
              aria-label="Show or hide password"
              onClick={() => setShowPassword(!showPassword)}
            >
              {showPassword ? "Hide" : "Show"}
            </button>
          </div>
        </label>
        {message && <p className="form-error">{message}</p>}
        <Button type="submit" disabled={loading}>
          {loading ? "Verifying Super Admin…" : "Sign In as Super Admin"}
        </Button>
        <button type="button" className="forgot" onClick={onBackToOrgLogin}>
          ← Back to Organization Login
        </button>
      </form>
    </div>
  );
}
