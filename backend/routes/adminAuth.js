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

// POST /api/admin/auth/forgot-password
router.post("/forgot-password", async (req, res, next) => {
  try {
    const email = cleanString(req.body?.email, 160).toLowerCase();
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: "Enter your email address first." });
    }

    const redirectTo = (
      process.env.PASSWORD_RESET_REDIRECT_URL ||
      `${(process.env.FRONTEND_URL || "http://localhost:5174").trim().replace(/\/$/, "")}/reset-password`
    ).trim();

    const authClient = createAuthClient();
    const { error } = await authClient.auth.resetPasswordForEmail(email, { redirectTo });
    if (error) {
      return res.status(400).json({ error: error.message || "Unable to send password recovery email." });
    }

    return res.json({
      ok: true,
      message: "Password recovery email sent. Check your inbox for the secure reset link.",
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
