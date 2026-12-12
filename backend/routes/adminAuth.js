import { Router } from "express";
import { createAuthClient, supabaseAdmin } from "../config/supabase.js";
import {
  checkManagerStaff,
  extractBearerToken,
  loadStaffById,
  requireAuth,
  requireManager,
} from "../middleware/auth.js";
import { getMergedOrganizationSettings } from "./storeCatalog.js";
import { cleanString, isValidEmail } from "../utils/validation.js";

const router = Router();

function formatSession(session) {
  if (!session?.access_token) return null;
  return {
    accessToken: session.access_token,
    refreshToken: session.refresh_token || "",
    expiresAt: session.expires_at || null,
  };
}

// POST /api/admin/auth/login — verifies email/password + active Manager in public.staff
router.post("/login", async (req, res, next) => {
  try {
    const email = cleanString(req.body?.email, 160).toLowerCase();
    const password = typeof req.body?.password === "string" ? req.body.password : "";

    if (!isValidEmail(email) || !password) {
      return res.status(400).json({ error: "Please enter your manager email and password." });
    }

    const authClient = createAuthClient();
    const { data, error } = await authClient.auth.signInWithPassword({ email, password });
    if (error || !data?.user || !data?.session) {
      const msg = error?.message?.toLowerCase().includes("invalid login credentials")
        ? "Incorrect email or password."
        : error?.message || "Incorrect email or password.";
      return res.status(401).json({ error: msg });
    }

    const { staff, profile, error: staffError } = await loadStaffById(data.user.id);
    const access = checkManagerStaff(staff, data.user.id, staffError);
    if (!access.allowed) {
      return res.status(403).json({ error: access.message });
    }

    const organization = await getMergedOrganizationSettings().catch(() => null);

    return res.json({
      user: { id: data.user.id, email: data.user.email },
      manager: profile,
      profile,
      organization: organization || null,
      session: formatSession(data.session),
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/admin/auth/refresh
router.post("/refresh", async (req, res, next) => {
  try {
    const refreshToken = cleanString(req.body?.refreshToken, 1000);
    if (!refreshToken) {
      return res.status(400).json({ error: "Missing refresh token." });
    }

    const authClient = createAuthClient();
    const { data, error } = await authClient.auth.refreshSession({ refresh_token: refreshToken });
    if (error || !data?.user || !data?.session) {
      return res.status(401).json({ error: "Session expired. Please sign in again." });
    }

    const { staff, profile, error: staffError } = await loadStaffById(data.user.id);
    const access = checkManagerStaff(staff, data.user.id, staffError);
    if (!access.allowed) {
      return res.status(403).json({ error: access.message });
    }

    return res.json({
      user: { id: data.user.id, email: data.user.email },
      manager: profile,
      profile,
      session: formatSession(data.session),
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/admin/auth/me
router.get("/me", requireAuth, requireManager, async (req, res, next) => {
  try {
    const organization = await getMergedOrganizationSettings().catch(() => null);

    return res.json({
      user: { id: req.user.id, email: req.user.email },
      manager: req.profile,
      profile: req.profile,
      organization: organization || null,
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/admin/auth/logout
router.post("/logout", async (req, res) => {
  const token = extractBearerToken(req);
  if (token) {
    try {
      await supabaseAdmin.auth.admin.signOut(token);
    } catch {
      // Ignore expired/revoked token
    }
  }
  return res.json({ ok: true });
});

function resolveResetRedirectUrl(req) {
  const configuredExplicit = (process.env.PASSWORD_RESET_REDIRECT_URL || "").trim();
  const configuredFrontend = (process.env.FRONTEND_URL || "").trim();
  const fallbackBase = (configuredFrontend.split(",")[0] || "http://localhost:5174").trim().replace(/\/$/, "");
  const defaultRedirect = configuredExplicit || `${fallbackBase}/reset-password`;

  const candidate = cleanString(req.body?.redirectTo || "", 300) || cleanString(req.headers?.origin || "", 300);
  if (!candidate) return defaultRedirect;

  try {
    const parsed = new URL(candidate);
    const isLocal = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
    const allowedConfigured = configuredFrontend
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean)
      .some((item) => {
        try {
          return new URL(item).origin === parsed.origin;
        } catch {
          return false;
        }
      });
    const matchesRequestOrigin =
      typeof req.headers?.origin === "string" &&
      (() => {
        try {
          return new URL(req.headers.origin).origin === parsed.origin;
        } catch {
          return false;
        }
      })();

    if (isLocal || allowedConfigured || (parsed.protocol === "https:" && matchesRequestOrigin)) {
      const base = parsed.origin.replace(/\/$/, "");
      return `${base}/reset-password`;
    }
  } catch {
    // Fall back to configured redirect URL
  }

  return defaultRedirect;
}

// POST /api/admin/auth/forgot-password
router.post("/forgot-password", async (req, res, next) => {
  try {
    const email = cleanString(req.body?.email, 160).toLowerCase();
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: "Enter a valid email address first." });
    }

    const redirectTo = resolveResetRedirectUrl(req);
    const authClient = createAuthClient();
    const { error } = await authClient.auth.resetPasswordForEmail(email, { redirectTo });
    if (error) {
      const msg = error.message || "Unable to send password recovery email.";
      if (msg.toLowerCase().includes("rate limit")) {
        return res.status(429).json({
          error: "Too many reset emails requested. Please wait a few minutes before trying again.",
        });
      }
      return res.status(400).json({ error: msg });
    }

    return res.json({
      ok: true,
      message: "Password recovery email sent. Check your inbox (and spam folder) for the reset link.",
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/admin/auth/verify-recovery — exchanges ?code= or ?token_hash= for a recovery access token
router.post("/verify-recovery", async (req, res, next) => {
  try {
    const code = cleanString(req.body?.code || "", 500);
    const tokenHash = cleanString(req.body?.tokenHash || "", 500);
    const type = cleanString(req.body?.type || "recovery", 40);

    if (!code && !tokenHash) {
      return res.status(400).json({ error: "Missing recovery token or authorization code." });
    }

    const authClient = createAuthClient();
    if (tokenHash) {
      const { data, error } = await authClient.auth.verifyOtp({
        token_hash: tokenHash,
        type: type || "recovery",
      });
      if (error || !data?.session?.access_token) {
        return res.status(400).json({
          error: error?.message || "This password reset link is invalid or has expired.",
        });
      }
      return res.json({
        accessToken: data.session.access_token,
        refreshToken: data.session.refresh_token || "",
      });
    }

    const { data, error } = await authClient.auth.exchangeCodeForSession(code);
    if (error || !data?.session?.access_token) {
      return res.status(400).json({
        error: error?.message || "This password reset link is invalid or has expired.",
      });
    }

    return res.json({
      accessToken: data.session.access_token,
      refreshToken: data.session.refresh_token || "",
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/admin/auth/reset-password
router.post("/reset-password", requireAuth, async (req, res, next) => {
  try {
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (password.length < 6) {
      return res.status(400).json({ error: "Password must contain at least 6 characters." });
    }

    const { error } = await supabaseAdmin.auth.admin.updateUserById(req.user.id, { password });
    if (error) {
      return res.status(400).json({ error: error.message || "Unable to update password." });
    }

    return res.json({
      ok: true,
      message: "Password updated successfully. Redirecting you to sign in…",
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
