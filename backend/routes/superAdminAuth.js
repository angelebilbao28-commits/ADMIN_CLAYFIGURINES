import { Router } from "express";
import { createAuthClient, supabaseAdmin } from "../config/supabase.js";
import {
  extractBearerToken,
  isSuperAdminUser,
  loadStaffById,
  requireAuth,
  requireSuperAdmin,
} from "../middleware/auth.js";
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

function formatSuperAdminProfile(user) {
  return {
    id: String(user.id),
    email: String(user.email || ""),
    full_name:
      user.user_metadata?.full_name ||
      user.user_metadata?.name ||
      (user.email ? user.email.split("@")[0] : "Super Admin"),
    role: "Super Admin",
  };
}

// POST /api/super-admin/auth/login — strictly Super Admin accounts only
router.post("/login", async (req, res, next) => {
  try {
    const email = cleanString(req.body?.email, 160).toLowerCase();
    const password = typeof req.body?.password === "string" ? req.body.password : "";

    if (!isValidEmail(email) || !password) {
      return res.status(400).json({ error: "Please enter your Super Admin email and password." });
    }

    const authClient = createAuthClient();
    const { data, error } = await authClient.auth.signInWithPassword({ email, password });
    if (error || !data?.user || !data?.session) {
      const msg = error?.message?.toLowerCase().includes("invalid login credentials")
        ? "Incorrect email or password."
        : error?.message || "Incorrect email or password.";
      return res.status(401).json({ error: msg });
    }

    const { staff } = await loadStaffById(data.user.id);
    if (!isSuperAdminUser(data.user, staff)) {
      return res.status(403).json({
        error: "This account does not have Super Admin privileges for MINILIKHA.",
      });
    }

    return res.json({
      user: { id: data.user.id, email: data.user.email },
      superAdmin: formatSuperAdminProfile(data.user),
      session: formatSession(data.session),
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/super-admin/auth/refresh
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

    const { staff } = await loadStaffById(data.user.id);
    if (!isSuperAdminUser(data.user, staff)) {
      return res.status(403).json({ error: "Super Admin authorization is required." });
    }

    return res.json({
      user: { id: data.user.id, email: data.user.email },
      superAdmin: formatSuperAdminProfile(data.user),
      session: formatSession(data.session),
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/super-admin/auth/me
router.get("/me", requireAuth, requireSuperAdmin, async (req, res) => {
  return res.json({
    user: { id: req.user.id, email: req.user.email },
    superAdmin: req.superAdmin,
  });
});

// POST /api/super-admin/auth/logout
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

export default router;
