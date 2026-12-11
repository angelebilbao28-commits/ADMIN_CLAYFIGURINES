import { useState } from "react";
import { Button } from "../components/UI";
import adminApi, { clearStoredSession } from "../services/api";

export default function ResetPassword({ recoveryToken, onComplete }) {
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState("");
  const [success, setSuccess] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const password = String(data.get("password") || "");
    const confirmation = String(data.get("confirmation") || "");

    if (password.length < 6) {
      setMessage("Password must contain at least 6 characters.");
      return;
    }
    if (password !== confirmation) {
      setMessage("The passwords do not match.");
      return;
    }

    setLoading(true);
    setMessage("");
    try {
      await adminApi.resetPassword(password, recoveryToken || undefined);
      setSuccess(true);
      setMessage("Password updated successfully. Redirecting you to sign in…");
      window.setTimeout(() => {
        clearStoredSession();
        window.history.replaceState({}, "", "/");
        onComplete();
      }, 1600);
    } catch (error) {
      setMessage(error?.message || "Unable to update password.");
      setLoading(false);
    }
  };

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={submit}>
        <img src="/assets/32708.png" alt="MiniLikha" />
        <span className="login-brandline">CLAY FIGURINES</span>
        <div className="reset-heading">
          <h1>Reset Password</h1>
          <p>Enter a new password for your MiniLikha manager account.</p>
        </div>
        <label>
          New Password
          <div className="input-with-icon">
            <span>⌑</span>
            <input
              name="password"
              type={showPassword ? "text" : "password"}
              minLength={6}
              required
              autoComplete="new-password"
              placeholder="At least 6 characters"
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
        <label>
          Confirm New Password
          <div className="input-with-icon">
            <span>⌑</span>
            <input
              name="confirmation"
              type={showPassword ? "text" : "password"}
              minLength={6}
              required
              autoComplete="new-password"
              placeholder="Re-enter your new password"
            />
          </div>
        </label>
        {message && (
          <p className={success ? "form-success" : "form-error"}>{message}</p>
        )}
        <Button type="submit" disabled={loading}>
          {loading ? "Updating Password…" : "Update Password"}
        </Button>
      </form>
    </div>
  );
}
