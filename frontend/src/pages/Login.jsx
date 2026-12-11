import { useState } from "react";
import { Button } from "../components/UI";
import adminApi from "../services/api";

export default function Login({ onLogin }) {
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState("");
  const [messageType, setMessageType] = useState("error");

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
      setMessageType("error");
    }
    setLoading(false);
  };

  const handleForgotPassword = async (event) => {
    const email = event.currentTarget.form
      ? String(new FormData(event.currentTarget.form).get("email") ?? "").trim()
      : "";
    if (!email) {
      setMessage("Enter your email address first.");
      setMessageType("error");
      return;
    }
    setLoading(true);
    setMessage("");
    try {
      const result = await adminApi.forgotPassword(email);
      setMessage(
        result?.message ||
          "Password recovery email sent. Check your inbox for the secure reset link."
      );
      setMessageType("success");
    } catch (error) {
      setMessage(error?.message || "Unable to send password recovery email.");
      setMessageType("error");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={submit}>
        <img src="/assets/32708.png" alt="MiniLikha" />
        <span className="login-brandline">CLAY FIGURINES</span>
        <h2 style={{ margin: "6px 0 4px", fontSize: "1.2rem" }}>Organization Manager Login</h2>
        <p style={{ margin: "0 0 14px", fontSize: "0.85rem", color: "var(--muted)", textAlign: "center" }}>
          Sign in with your authorized Clay Figurines manager account to access the dashboard.
        </p>
        <label>
          Email Address
          <div className="input-with-icon">
            <span>✉</span>
            <input name="email" type="email" required placeholder="Enter your manager email" />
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
              placeholder="Enter your password"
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
        {message && (
          <p className={messageType === "success" ? "form-success" : "form-error"}>
            {message}
          </p>
        )}
        <Button type="submit" disabled={loading}>
          {loading ? "Signing in…" : "Sign In"}
        </Button>
        <button type="button" className="forgot" onClick={handleForgotPassword}>
          Forgot Password?
        </button>
      </form>
    </div>
  );
}
