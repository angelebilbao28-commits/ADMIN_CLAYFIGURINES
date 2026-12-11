import dns from "node:dns";
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

// Prefer IPv4 first on Windows/Node to avoid 15-30s IPv6 connection stalls to Supabase
dns.setDefaultResultOrder("ipv4first");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../.env") });

const url = process.env.SUPABASE_URL?.trim().replace(/\/+$/, "");
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
const anonKey = process.env.SUPABASE_ANON_KEY?.trim();

if (!url || !serviceKey) {
  throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in backend/.env");
}

export const supabaseUrl = url;
export const PRODUCT_IMAGE_BUCKET = (process.env.PRODUCT_IMAGE_BUCKET || "product-images").trim();
export const MATERIAL_IMAGE_BUCKET = (process.env.MATERIAL_IMAGE_BUCKET || "material-images").trim();
export const PAYMENT_PROOF_BUCKET = (process.env.PAYMENT_PROOF_BUCKET || "payment-proofs").trim();
export const ORG_ASSETS_BUCKET = (process.env.ORG_ASSETS_BUCKET || "org-assets").trim();
export const AVATAR_BUCKET = (process.env.AVATAR_BUCKET || "avatars").trim();

const noPersistOptions = {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
};

// Server-only service-role client for database operations (never expose to frontend).
export const supabaseAdmin = createClient(url, serviceKey, noPersistOptions);

// Fetch all rows across Supabase PostgREST 1,000-row pages
export async function fetchAllRows(buildQuery, pageSize = 1000) {
  const all = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await buildQuery().range(from, from + pageSize - 1);
    if (error) {
      return { data: null, error };
    }
    const batch = Array.isArray(data) ? data : [];
    all.push(...batch);
    if (batch.length < pageSize) {
      return { data: all, error: null };
    }
  }
}

// Stateless client for user-facing auth flows (signUp / signInWithPassword / OAuth / refresh).
export function createAuthClient() {
  return createClient(url, anonKey || serviceKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      flowType: "implicit",
    },
  });
}

// Per-request client acting as the authenticated user.
export function createUserClient(accessToken) {
  return createClient(url, anonKey || serviceKey, {
    ...noPersistOptions,
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  });
}

export function mapCustomer(user, customerRow = null) {
  if (!user) return null;
  const meta = user.user_metadata || {};
  const googleIdentity = (user.identities || []).find((i) => i.provider === "google")?.identity_data || {};
  const fullName = String(
    customerRow?.full_name ||
      meta.full_name ||
      meta.name ||
      googleIdentity.full_name ||
      googleIdentity.name ||
      (user.email ? user.email.split("@")[0] : "")
  ).trim();
  const nameParts = fullName.split(/\s+/).filter(Boolean);
  const firstName = String(
    customerRow?.first_name ||
      meta.first_name ||
      meta.given_name ||
      googleIdentity.given_name ||
      nameParts[0] ||
      ""
  ).trim();
  const lastName = String(
    customerRow?.last_name ||
      meta.last_name ||
      meta.family_name ||
      googleIdentity.family_name ||
      (nameParts.length > 1 ? nameParts.slice(1).join(" ") : "")
  ).trim();

  const metaAddr = meta.saved_address && typeof meta.saved_address === "object" ? meta.saved_address : {};
  const hasDbAddr =
    customerRow?.province || customerRow?.city || customerRow?.barangay || customerRow?.street;
  const savedAddress =
    Object.keys(metaAddr).length > 0 || hasDbAddr
      ? {
          province: String(metaAddr.province || customerRow?.province || ""),
          provinceCode: String(metaAddr.provinceCode || ""),
          city: String(metaAddr.city || customerRow?.city || ""),
          cityCode: String(metaAddr.cityCode || ""),
          barangay: String(metaAddr.barangay || customerRow?.barangay || ""),
          houseLotNumber: String(metaAddr.houseLotNumber || customerRow?.house_lot_number || ""),
          street: String(metaAddr.street || customerRow?.street || ""),
          deliveryAddress: String(
            metaAddr.deliveryAddress ||
              [
                metaAddr.houseLotNumber || customerRow?.house_lot_number,
                metaAddr.street || customerRow?.street,
              ]
                .filter(Boolean)
                .join(" ")
          ),
          postalCode: String(metaAddr.postalCode || customerRow?.postal_code || ""),
          deliveryInstructions: String(
            metaAddr.deliveryInstructions || customerRow?.address_notes || ""
          ),
        }
      : null;

  const avatarUrl = String(
    customerRow?.avatar_url ||
      meta.avatar_url ||
      meta.picture ||
      googleIdentity.avatar_url ||
      googleIdentity.picture ||
      ""
  ).trim();

  return {
    id: String(user.id),
    firstName,
    lastName,
    fullName,
    email: String(user.email || customerRow?.email || meta.email || ""),
    mobile: String(customerRow?.phone_number || meta.mobile || ""),
    birthday: String(customerRow?.birthday || meta.birthday || ""),
    avatarUrl,
    role: String(customerRow?.role || "customer"),
    accountStatus: String(customerRow?.account_status || "active"),
    provider: user.app_metadata?.provider === "google" ? "google" : "email",
    savedAddress,
    paymentPreference:
      meta.payment_preference === "GCash" || meta.payment_preference === "Cash on Delivery"
        ? meta.payment_preference
        : "",
  };
}

export function mapStaffMember(staffRow, authUser = null, metaOverride = null) {
  if (!staffRow) return null;
  const meta = authUser?.user_metadata || {};
  const email = staffRow.email || authUser?.email || meta.email || metaOverride?.email || "";
  const fullName =
    staffRow.full_name ||
    meta.full_name ||
    meta.name ||
    metaOverride?.full_name ||
    (email ? email.split("@")[0] : "Staff Member");
  const phoneNumber =
    staffRow.phone_number ||
    staffRow.contact_number ||
    meta.mobile ||
    authUser?.phone ||
    metaOverride?.phone_number ||
    "";
  const dateHired =
    staffRow.date_hired || meta.date_hired || metaOverride?.date_hired || staffRow.created_at;
  const employmentStatus = String(staffRow.employment_status || "Active").trim();

  return {
    id: String(staffRow.staff_id),
    staff_id: String(staffRow.staff_id),
    full_name: String(fullName),
    email: String(email),
    phone_number: String(phoneNumber),
    contact_number: String(phoneNumber),
    position: String(staffRow.position || "Staff"),
    role: String(staffRow.position || "Staff"),
    date_hired: dateHired ? String(dateHired) : null,
    employment_status: employmentStatus,
    account_status: employmentStatus.toLowerCase(),
    created_at: staffRow.created_at,
  };
}
