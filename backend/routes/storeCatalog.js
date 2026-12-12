import { Router } from "express";
import { supabaseAdmin } from "../config/supabase.js";
import { getKv, setKv } from "../services/kvMeta.js";
import { CUSTOM_ORDER_CATEGORIES } from "../utils/validation.js";

const router = Router();

async function fetchAllPaginated(table, columns) {
  const rows = [];
  const pageSize = 1000;
  let from = 0;
  while (true) {
    const { data, error } = await supabaseAdmin
      .from(table)
      .select(columns)
      .range(from, from + pageSize - 1);
    if (error || !Array.isArray(data) || data.length === 0) break;
    rows.push(...data);
    if (data.length < pageSize) break;
    from += pageSize;
  }
  return rows;
}

export const KV_ORG_SETTINGS_EXT = "organization_settings_ext";
export const KV_NEW_ARRIVALS = "product_new_arrivals";

export async function getMergedOrganizationSettings() {
  const [{ data, error }, ext] = await Promise.all([
    supabaseAdmin.from("organization_settings").select("*").limit(1).maybeSingle(),
    getKv(KV_ORG_SETTINGS_EXT, {}),
  ]);
  if (error) {
    throw error;
  }
  const base = data || {};
  const mergedExt = ext && typeof ext === "object" ? ext : {};
  return {
    ...base,
    organization_name: base.organization_name || "MiniLikha Clay Figurines",
    currency_code: base.currency_code || mergedExt.currency_code || "PHP",
    vat_rate: Number(base.vat_rate ?? 0.12),
    prices_include_vat: base.prices_include_vat ?? true,
    logo_url: base.logo_url ?? mergedExt.logo_url ?? null,
    email: base.email ?? mergedExt.email ?? "",
    contact_number: base.contact_number ?? mergedExt.contact_number ?? "",
    address: base.address ?? mergedExt.address ?? "",
    location: base.location ?? mergedExt.location ?? "",
    gcash_account_name: base.gcash_account_name ?? mergedExt.gcash_account_name ?? "",
    gcash_number: base.gcash_number ?? mergedExt.gcash_number ?? "",
    gcash_qr_url: base.gcash_qr_url ?? mergedExt.gcash_qr_url ?? null,
    session_timeout_minutes: Number(
      base.session_timeout_minutes ?? mergedExt.session_timeout_minutes ?? 30
    ),
  };
}

export async function resolveNewArrivalMap(productRows) {
  const stored = await getKv(KV_NEW_ARRIVALS, null);
  if (stored && typeof stored === "object" && !Array.isArray(stored)) {
    return stored;
  }
  // Initialize default new arrivals from newest 4 products on first read
  const sorted = [...(productRows || [])].sort(
    (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
  );
  const initialMap = {};
  for (const row of sorted.slice(0, 4)) {
    initialMap[String(row.product_id)] = true;
  }
  await setKv(KV_NEW_ARRIVALS, initialMap);
  return initialMap;
}

// GET /api/settings/public — public organization configuration, currency, VAT & GCash details
router.get("/settings/public", async (_req, res, next) => {
  try {
    const org = await getMergedOrganizationSettings();
    return res.json({
      organizationName: org.organization_name || "Clay Figurines",
      logoUrl: org.logo_url || null,
      email: org.email || "",
      contactNumber: org.contact_number || "",
      address: org.address || "",
      location: org.location || "",
      currencyCode: org.currency_code || "PHP",
      vatRate: Number(org.vat_rate ?? 0.12),
      pricesIncludeVat: org.prices_include_vat ?? true,
      shippingFee: 0,
      gcashAccountName: org.gcash_account_name || "",
      gcashNumber: org.gcash_number || "",
      gcashQrUrl: org.gcash_qr_url || null,
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/categories — active categories only
router.get("/categories", async (_req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from("categories")
      .select("category_id, category_name, description, is_active, created_at")
      .eq("is_active", true)
      .order("created_at", { ascending: true });

    if (error) {
      return res.status(500).json({ error: error.message || "Unable to load categories." });
    }

    const categories = (data || []).map((row) => ({
      id: String(row.category_id),
      name: String(row.category_name),
      description: String(row.description || ""),
      isActive: Boolean(row.is_active),
      createdAt: row.created_at,
    }));

    return res.json({ categories });
  } catch (err) {
    return next(err);
  }
});

// GET /api/products — single-source-of-truth stock availability & New Arrivals flag
router.get("/products", async (req, res, next) => {
  try {
    const [productsResult, categoriesResult, allOrders, allOrderItems] = await Promise.all([
      supabaseAdmin
        .from("products")
        .select("*")
        .order("created_at", { ascending: true }),
      supabaseAdmin
        .from("categories")
        .select("category_id, category_name, is_active")
        .eq("is_active", true),
      fetchAllPaginated("orders", "order_id, status"),
      fetchAllPaginated("order_items", "product_id, order_id, quantity"),
    ]);

    if (productsResult.error) {
      return res.status(500).json({ error: productsResult.error.message || "Unable to load products." });
    }
    if (categoriesResult.error) {
      return res.status(500).json({ error: categoriesResult.error.message || "Unable to load categories." });
    }

    const cancelledOrderIds = new Set(
      allOrders
        .filter((o) => String(o.status || "").trim().toLowerCase() === "cancelled")
        .map((o) => String(o.order_id))
    );

    const soldMap = new Map();
    for (const item of allOrderItems) {
      if (cancelledOrderIds.has(String(item.order_id))) continue;
      const pid = String(item.product_id);
      const qty = Number(item.quantity ?? 0);
      if (qty > 0) {
        soldMap.set(pid, (soldMap.get(pid) || 0) + qty);
      }
    }

    const categoryMap = new Map(
      (categoriesResult.data || []).map((cat) => [String(cat.category_id), String(cat.category_name)])
    );
    const newArrivalMap = await resolveNewArrivalMap(productsResult.data || []);

    let products = (productsResult.data || []).map((row) => {
      const id = String(row.product_id);
      const category = categoryMap.get(String(row.category_id)) || "Uncategorized";
      const isCustomOrder = CUSTOM_ORDER_CATEGORIES.has(category);
      const stockQuantity = Math.max(0, Number(row.stock_quantity ?? 0));
      const lowStockThreshold = Number(row.low_stock_threshold ?? 5);
      const isAvailable = stockQuantity > 0;
      const isNewArrival =
        typeof row.is_new_arrival === "boolean"
          ? row.is_new_arrival || Boolean(newArrivalMap[id])
          : Boolean(newArrivalMap[id]);

      let status;
      if (!isAvailable) {
        status = "Out of Stock";
      } else if (isCustomOrder) {
        status = "Custom Order Only";
      } else if (stockQuantity <= lowStockThreshold) {
        status = "Low Stock";
      } else {
        status = "In Stock";
      }

      return {
        id,
        categoryId: row.category_id ? String(row.category_id) : "",
        name: String(row.product_name),
        sku: String(row.sku || ""),
        category,
        description: String(row.description || ""),
        price: Number(row.price),
        stockQuantity,
        lowStockThreshold,
        soldCount: soldMap.get(id) || 0,
        isAvailable,
        isNewArrival,
        imageUrl: row.image_removed ? null : row.image_url || null,
        imageRemoved: Boolean(row.image_removed),
        status,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      };
    });

    if (req.query.newArrivals === "true" || req.query.newArrivals === "1") {
      products = products.filter((p) => p.isNewArrival);
    }

    const categoryFilter = typeof req.query.category === "string" ? req.query.category.trim() : "";
    if (categoryFilter && categoryFilter !== "All Items") {
      products = products.filter((p) => p.category.toLowerCase() === categoryFilter.toLowerCase());
    }

    const searchFilter = typeof req.query.search === "string" ? req.query.search.trim().toLowerCase() : "";
    if (searchFilter) {
      products = products.filter((p) =>
        `${p.name} ${p.category} ${p.description} ${p.status === "Custom Order Only" ? "custom" : ""}`
          .toLowerCase()
          .includes(searchFilter)
      );
    }

    return res.json({ products });
  } catch (err) {
    return next(err);
  }
});

export default router;
