import { createUserClient, mapCustomer, mapStaffMember, supabaseAdmin } from "../config/supabase.js";

export function httpError(status, message, details) {
  const err = new Error(message);
  err.status = status;
  if (details) err.details = details;
  return err;
}

export function extractBearerToken(req) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) return "";
  return header.slice(7).trim();
}

export async function loadCustomerById(userId) {
  const { data, error } = await supabaseAdmin
    .from("customers")
    .select("id, full_name, email, role, phone_number, account_status, created_at")
    .eq("id", userId)
    .maybeSingle();
  return { customer: data || null, error };
}

export async function loadStaffById(userId) {
  const { data: staffRow, error } = await supabaseAdmin
    .from("staff")
    .select("*")
    .eq("staff_id", userId)
    .maybeSingle();
  if (error || !staffRow) {
    return { staff: null, profile: null, authUser: null, error };
  }
  const { data: authData } = await supabaseAdmin.auth.admin.getUserById(userId);
  const authUser = authData?.user || null;
  return {
    staff: staffRow,
    authUser,
    profile: mapStaffMember(staffRow, authUser),
    error: null,
  };
}

export function isSuperAdminUser(authUser, staffRow = null) {
  const appRole = String(authUser?.app_metadata?.role || "").trim().toLowerCase();
  if (appRole === "super_admin" || appRole === "superadmin") {
    return true;
  }
  if (staffRow) {
    const position = String(staffRow.position || "").trim().toLowerCase();
    const status = String(staffRow.employment_status || "").trim().toLowerCase();
    if (position === "super admin" && status === "active") {
      return true;
    }
  }
  return false;
}

export function checkManagerStaff(staffRow, userId, error, authUser = null) {
  if (error) {
    return {
      allowed: false,
      message: `Signed in, but manager authorization could not be verified: ${error.message}`,
    };
  }
  if (!staffRow) {
    if (isSuperAdminUser(authUser, null)) {
      return { allowed: true, message: "" };
    }
    return {
      allowed: false,
      message: "This account does not have Manager access to the Admin System.",
    };
  }
  if (staffRow.staff_id !== userId) {
    return {
      allowed: false,
      message: "The authenticated user does not match the linked staff record.",
    };
  }
  const position = String(staffRow.position || "").trim().toLowerCase();
  const isAuthorizedRole =
    position.includes("manager") ||
    position.includes("owner") ||
    position === "super admin";
  if (!isAuthorizedRole) {
    return {
      allowed: false,
      message: `This account has the '${staffRow.position || "unknown"}' position and cannot access the Manager System.`,
    };
  }
  const status = String(staffRow.employment_status || "").trim().toLowerCase();
  if (status !== "active") {
    return {
      allowed: false,
      message: `This manager account is '${staffRow.employment_status || "unknown"}' and cannot access the Manager System.`,
    };
  }
  return { allowed: true, message: "" };
}

export function checkOrgStaff(staffRow, userId, error) {
  if (error) {
    return {
      allowed: false,
      message: `Organization membership could not be verified: ${error.message}`,
    };
  }
  if (!staffRow || staffRow.staff_id !== userId) {
    return {
      allowed: false,
      message: "This account is not an authorized organization member.",
    };
  }
  const status = String(staffRow.employment_status || "").trim().toLowerCase();
  if (status !== "active") {
    return {
      allowed: false,
      message: `This organization account is '${staffRow.employment_status || "unknown"}' and cannot access the dashboard.`,
    };
  }
  return { allowed: true, message: "" };
}

// Verifies Supabase JWT and attaches req.user, req.db, and req.customer.
export async function requireAuth(req, _res, next) {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      return next(httpError(401, "Please sign in to continue."));
    }

    const { data, error } = await supabaseAdmin.auth.getUser(token);
    if (error || !data?.user) {
      return next(httpError(401, "Your session has expired. Please sign in again."));
    }

    const { customer } = await loadCustomerById(data.user.id);
    req.accessToken = token;
    req.user = data.user;
    req.db = createUserClient(token);
    req.customer = mapCustomer(data.user, customer);
    return next();
  } catch (err) {
    return next(err);
  }
}

// Ensures the authenticated user is an active Manager/Owner in public.staff.
export async function requireManager(req, _res, next) {
  try {
    const { staff, profile, error } = await loadStaffById(req.user.id);
    const check = checkManagerStaff(staff, req.user.id, error, req.user);
    if (!check.allowed) {
      return next(httpError(403, check.message));
    }
    req.staff = staff;
    req.profile = profile || {
      id: req.user.id,
      staff_id: req.user.id,
      full_name: req.user.user_metadata?.full_name || "Super Admin",
      email: req.user.email || "",
      position: "Super Admin",
      role: "Super Admin",
      employment_status: "Active",
    };
    return next();
  } catch (err) {
    return next(err);
  }
}

// Ensures the authenticated user is an active organization staff member.
export async function requireOrgStaff(req, _res, next) {
  try {
    const { staff, profile, error } = await loadStaffById(req.user.id);
    const check = checkOrgStaff(staff, req.user.id, error);
    if (!check.allowed) {
      return next(httpError(403, check.message));
    }
    req.staff = staff;
    req.profile = profile;
    return next();
  } catch (err) {
    return next(err);
  }
}

// Strictly allows only verified Super Admin accounts (never organization managers or customers).
export async function requireSuperAdmin(req, _res, next) {
  try {
    const { staff } = await loadStaffById(req.user.id);
    if (!isSuperAdminUser(req.user, staff)) {
      return next(httpError(403, "Super Admin authorization is required for this portal."));
    }
    req.staff = staff;
    req.superAdmin = {
      id: String(req.user.id),
      email: String(req.user.email || ""),
      full_name:
        req.user.user_metadata?.full_name ||
        req.user.user_metadata?.name ||
        (req.user.email ? req.user.email.split("@")[0] : "Super Admin"),
      role: "Super Admin",
    };
    return next();
  } catch (err) {
    return next(err);
  }
}
