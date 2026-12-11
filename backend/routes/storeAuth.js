import { Router } from "express";
import { AVATAR_BUCKET, createAuthClient, mapCustomer, supabaseAdmin } from "../config/supabase.js";
import {
  extractBearerToken,
  loadCustomerById,
  loadStaffById,
  requireAuth,
} from "../middleware/auth.js";
import { uploadPublicImage } from "../services/storageAssets.js";
import {
  ALLOWED_PAYMENT_METHODS,
  cleanString,
  isValidEmail,
  isValidMobile,
} from "../utils/validation.js";

const router = Router();

function formatSession(session) {
  if (!session?.access_token) return null;
  return {
    accessToken: session.access_token,
    refreshToken: session.refresh_token || "",
    expiresAt: session.expires_at || null,
  };
}

function getAllowedStorefrontOrigin() {
  const configured = (process.env.STOREFRONT_URL || "http://localhost:5173").trim();
  try {
    return new URL(configured).origin;
  } catch {
    return "http://localhost:5173";
  }
}

function resolveSafeRedirect(candidate) {
  const defaultOrigin = getAllowedStorefrontOrigin();
  if (!candidate || typeof candidate !== "string") return defaultOrigin;
  try {
    const parsed = new URL(candidate);
    const isLocalhost = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
    if (parsed.origin === defaultOrigin || isLocalhost) {
      return parsed.origin.replace(/\/$/, "");
    }
  } catch {
    // Fall back to default origin
  }
  return defaultOrigin;
}

function sanitizeAddressPayload(addr) {
  if (!addr || typeof addr !== "object") return null;
  const houseLotNumber = cleanString(addr.houseLotNumber || "", 120);
  const street = cleanString(addr.street || "", 180);
  const deliveryAddress =
    cleanString(addr.deliveryAddress || "", 250) || [houseLotNumber, street].filter(Boolean).join(", ");

  return {
    province: cleanString(addr.province || "", 120),
    provinceCode: cleanString(addr.provinceCode || "", 20),
    city: cleanString(addr.city || "", 120),
    cityCode: cleanString(addr.cityCode || "", 20),
    barangay: cleanString(addr.barangay || "", 120),
    houseLotNumber,
    street,
    deliveryAddress,
    postalCode: cleanString(addr.postalCode || "", 20),
    deliveryInstructions: cleanString(addr.deliveryInstructions || "", 500),
  };
}

async function syncCustomerRecord(user, { fullName, email, mobile } = {}) {
  if (!user?.id) return null;

  // Never create duplicate customer record for an existing staff/manager account
  const { staff } = await loadStaffById(user.id);
  if (staff) return null;

  const { customer } = await loadCustomerById(user.id);
  const resolvedEmail = email || customer?.email || user.email || null;
  const resolvedName =
    fullName ||
    customer?.full_name ||
    user.user_metadata?.full_name ||
    user.user_metadata?.name ||
    null;
  const resolvedMobile =
    mobile !== undefined
      ? mobile || null
      : customer?.phone_number || user.user_metadata?.mobile || null;

  if (!customer && resolvedEmail) {
    // Prevent duplicate customer accounts with same email
    const { data: existingByEmail } = await supabaseAdmin
      .from("customers")
      .select("id, full_name, email, phone_number, role, account_status, created_at")
      .eq("email", resolvedEmail.toLowerCase())
      .maybeSingle();
    if (existingByEmail) {
      return existingByEmail;
    }
  }

  if (!customer) {
    await supabaseAdmin
      .from("customers")
      .insert({
        id: user.id,
        full_name: resolvedName,
        email: resolvedEmail,
        phone_number: resolvedMobile,
        role: "customer",
        account_status: "active",
      })
      .select()
      .maybeSingle();
  } else {
    const patch = {};
    if ((fullName !== undefined || !customer.full_name) && resolvedName && resolvedName !== customer.full_name) {
      patch.full_name = resolvedName;
    }
    if ((mobile !== undefined || !customer.phone_number) && resolvedMobile && resolvedMobile !== customer.phone_number) {
      patch.phone_number = resolvedMobile;
    }
    if (!customer.email && resolvedEmail) {
      patch.email = resolvedEmail;
    }
    if (Object.keys(patch).length > 0) {
      await supabaseAdmin.from("customers").update(patch).eq("id", user.id);
    }
  }

  const { customer: updated } = await loadCustomerById(user.id);
  return updated;
}

// POST /api/auth/signup
router.post("/signup", async (req, res, next) => {
  try {
    const firstName = cleanString(req.body?.firstName || "", 60);
    const lastName = cleanString(req.body?.lastName || "", 60);
    const combinedName = [firstName, lastName].filter(Boolean).join(" ");
    const fullName = cleanString(req.body?.fullName || combinedName, 120);
    const email = cleanString(req.body?.email, 160).toLowerCase();
    const mobile = cleanString(req.body?.mobile, 30);
    const birthday = cleanString(req.body?.birthday || "", 20);
    const savedAddress = req.body?.savedAddress ? sanitizeAddressPayload(req.body.savedAddress) : null;
    const password = typeof req.body?.password === "string" ? req.body.password : "";

    if (!fullName || fullName.length < 2) {
      return res.status(400).json({ error: "Please enter your full name." });
    }
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: "Please enter a valid email address." });
    }
    if (!isValidMobile(mobile)) {
      return res.status(400).json({ error: "Please enter a valid mobile number." });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: "Password must be at least 8 characters." });
    }

    const authClient = createAuthClient();
    const { data, error } = await authClient.auth.signUp({
      email,
      password,
      options: {
        data: {
          first_name: firstName || fullName.split(/\s+/)[0] || "",
          last_name: lastName || fullName.split(/\s+/).slice(1).join(" ") || "",
          full_name: fullName,
          email,
          mobile,
          ...(birthday ? { birthday } : {}),
          ...(savedAddress ? { saved_address: savedAddress } : {}),
        },
      },
    });

    if (error) {
      return res.status(400).json({ error: error.message || "Unable to create account." });
    }

    const customer = await syncCustomerRecord(data.user, { fullName, email, mobile });
    const session = formatSession(data.session);
    const user = mapCustomer(data.user, customer);

    return res.status(201).json({
      user,
      session,
      needsEmailConfirmation: !session,
      message: session
        ? "Account created successfully."
        : "Account created. Check your email to confirm your address, then log in.",
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auth/login
router.post("/login", async (req, res, next) => {
  try {
    const email = cleanString(req.body?.email, 160).toLowerCase();
    const password = typeof req.body?.password === "string" ? req.body.password : "";

    if (!isValidEmail(email) || !password) {
      return res.status(400).json({ error: "Please enter your email and password." });
    }

    const authClient = createAuthClient();
    const { data, error } = await authClient.auth.signInWithPassword({ email, password });

    if (error || !data?.user || !data?.session) {
      const msg = String(error?.message || "");
      if (msg.toLowerCase().includes("email not confirmed")) {
        return res.status(401).json({
          error: "Please confirm your email address using the link sent to your inbox before logging in.",
        });
      }
      return res.status(401).json({ error: msg || "Invalid email or password." });
    }

    const customer = await syncCustomerRecord(data.user);
    return res.json({
      user: mapCustomer(data.user, customer),
      session: formatSession(data.session),
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auth/logout
router.post("/logout", async (req, res) => {
  const token = extractBearerToken(req);
  if (token) {
    try {
      await supabaseAdmin.auth.admin.signOut(token);
    } catch {
      // Ignore if session is already expired or revoked
    }
  }
  return res.json({ ok: true });
});

// GET /api/auth/me — also ensures Google OAuth & existing users are synced to public.customers
router.get("/me", requireAuth, async (req, res, next) => {
  try {
    const customer = await syncCustomerRecord(req.user);
    return res.json({ user: mapCustomer(req.user, customer) });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auth/avatar — upload customer profile picture to Supabase Storage ('avatars' bucket)
router.post("/avatar", requireAuth, async (req, res, next) => {
  try {
    const { fileName, contentType, dataBase64 } = req.body || {};
    const uploaded = await uploadPublicImage({
      bucket: AVATAR_BUCKET,
      folder: `customers/${req.user.id}`,
      fileName: fileName || "avatar.png",
      contentType,
      dataBase64,
    });

    const { data, error } = await supabaseAdmin.auth.admin.updateUserById(req.user.id, {
      user_metadata: {
        ...(req.user.user_metadata || {}),
        avatar_url: uploaded.url,
      },
    });
    if (error || !data?.user) {
      return res.status(400).json({ error: error?.message || "Unable to save avatar." });
    }

    const customer = await syncCustomerRecord(data.user);
    return res.status(201).json({
      url: uploaded.url,
      path: uploaded.path,
      user: mapCustomer(data.user, customer),
    });
  } catch (err) {
    return next(err);
  }
});

// PUT /api/auth/me — update customer's full profile, birthday, avatar & Philippine PSGC address
router.put("/me", requireAuth, async (req, res, next) => {
  try {
    const body = req.body || {};
    const existingMeta = req.user.user_metadata || {};
    const nextMeta = { ...existingMeta };

    let resolvedFullName = req.customer?.fullName || existingMeta.full_name || "";
    let resolvedMobile = req.customer?.mobile || existingMeta.mobile || "";

    if (body.firstName !== undefined) {
      nextMeta.first_name = cleanString(body.firstName, 60);
    }
    if (body.lastName !== undefined) {
      nextMeta.last_name = cleanString(body.lastName, 60);
    }

    if (body.fullName !== undefined || body.firstName !== undefined || body.lastName !== undefined) {
      const combined = [nextMeta.first_name || "", nextMeta.last_name || ""].filter(Boolean).join(" ").trim();
      const fullName = cleanString(body.fullName || combined, 120);
      if (!fullName || fullName.length < 2) {
        return res.status(400).json({ error: "First and last name must be at least 2 characters." });
      }
      resolvedFullName = fullName;
      nextMeta.full_name = fullName;
      if (body.firstName === undefined) {
        nextMeta.first_name = fullName.split(/\s+/)[0] || "";
      }
      if (body.lastName === undefined) {
        nextMeta.last_name = fullName.split(/\s+/).slice(1).join(" ") || "";
      }
    }

    if (body.mobile !== undefined) {
      const mobile = cleanString(body.mobile, 30);
      if (mobile && !isValidMobile(mobile)) {
        return res.status(400).json({ error: "Please enter a valid contact number." });
      }
      resolvedMobile = mobile;
      nextMeta.mobile = mobile;
    }

    if (body.birthday !== undefined) {
      nextMeta.birthday = cleanString(body.birthday || "", 20);
    }

    if (body.avatarUrl !== undefined) {
      nextMeta.avatar_url = cleanString(body.avatarUrl || "", 1000);
    }

    if (body.savedAddress !== undefined) {
      nextMeta.saved_address = body.savedAddress === null ? null : sanitizeAddressPayload(body.savedAddress);
    }

    if (body.paymentPreference !== undefined) {
      const pref = cleanString(body.paymentPreference, 50);
      if (pref && !ALLOWED_PAYMENT_METHODS.includes(pref)) {
        return res.status(400).json({ error: "Payment preference must be GCash or Cash on Delivery." });
      }
      nextMeta.payment_preference = pref;
    }

    const { data, error } = await supabaseAdmin.auth.admin.updateUserById(req.user.id, {
      user_metadata: nextMeta,
    });

    if (error || !data?.user) {
      return res.status(400).json({ error: error?.message || "Unable to update profile." });
    }

    const customer = await syncCustomerRecord(data.user, {
      fullName: resolvedFullName,
      mobile: resolvedMobile,
    });
    return res.json({ user: mapCustomer(data.user, customer) });
  } catch (err) {
    return next(err);
  }
});

// GET /api/auth/google — returns the Supabase Google OAuth URL for redirect
router.get("/google", async (req, res, next) => {
  try {
    const redirectTo = resolveSafeRedirect(req.query.redirectTo);
    const authClient = createAuthClient();
    const { data, error } = await authClient.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo,
        skipBrowserRedirect: true,
        queryParams: {
          prompt: "select_account",
        },
      },
    });

    if (error || !data?.url) {
      return res.status(400).json({ error: error?.message || "Unable to start Google sign-in." });
    }

    return res.json({ url: data.url });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auth/google/exchange — fallback for PKCE OAuth callbacks (?code=...)
router.post("/google/exchange", async (req, res, next) => {
  try {
    const code = cleanString(req.body?.code, 500);
    if (!code) {
      return res.status(400).json({ error: "Missing OAuth authorization code." });
    }

    const authClient = createAuthClient();
    const { data, error } = await authClient.auth.exchangeCodeForSession(code);
    if (error || !data?.user || !data?.session) {
      return res.status(401).json({ error: error?.message || "Unable to complete Google sign-in." });
    }

    const customer = await syncCustomerRecord(data.user);
    return res.json({
      user: mapCustomer(data.user, customer),
      session: formatSession(data.session),
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auth/refresh — refreshes an expiring access token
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

    const { customer } = await loadCustomerById(data.user.id);
    return res.json({
      user: mapCustomer(data.user, customer),
      session: formatSession(data.session),
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auth/forgot-password
router.post("/forgot-password", async (req, res, next) => {
  try {
    const email = cleanString(req.body?.email, 160).toLowerCase();
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: "Please enter your email address first so we can send a reset link." });
    }

    const authClient = createAuthClient();
    const { error } = await authClient.auth.resetPasswordForEmail(email, {
      redirectTo: getAllowedStorefrontOrigin(),
    });

    if (error) {
      return res.status(400).json({ error: error.message || "Unable to send password reset email." });
    }

    return res.json({
      ok: true,
      message: "If an account exists for that email, a password reset link has been sent.",
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auth/reset-password — sets a new password for a recovery session
router.post("/reset-password", requireAuth, async (req, res, next) => {
  try {
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (password.length < 8) {
      return res.status(400).json({ error: "Password must be at least 8 characters." });
    }

    const { error } = await supabaseAdmin.auth.admin.updateUserById(req.user.id, { password });
    if (error) {
      return res.status(400).json({ error: error.message || "Unable to update password." });
    }

    return res.json({ ok: true, message: "Password updated successfully." });
  } catch (err) {
    return next(err);
  }
});

export default router;
