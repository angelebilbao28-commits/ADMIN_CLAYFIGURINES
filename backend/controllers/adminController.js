import crypto from "node:crypto";
import {
  ORG_ASSETS_BUCKET,
  PRODUCT_IMAGE_BUCKET,
  fetchAllRows,
  mapStaffMember,
  supabaseAdmin,
} from "../config/supabase.js";
import { httpError, loadStaffById } from "../middleware/auth.js";
import {
  LOGISTICS_STATUSES,
  resolveShippingOption,
} from "../utils/pricing.js";
import {
  KV_NEW_ARRIVALS,
  KV_ORG_SETTINGS_EXT,
  getMergedOrganizationSettings,
  resolveNewArrivalMap,
} from "../routes/storeCatalog.js";
import { getKv, setKv } from "../services/kvMeta.js";
import {
  createSignedProofUrl,
  getPaymentRecord,
  refundOnlineOrderPayment,
  savePaymentRecord,
} from "../services/paymentProofs.js";
import {
  attachMaterialImages,
  materialStoragePathFromUrl,
  removeMaterialImages,
  uploadMaterialImageFile,
} from "../services/materialImages.js";
import {
  attachStatusHistoryToOrders,
  getOrderStatusHistory,
  recordOrderStatusHistory,
} from "../services/orderStatusHistory.js";
import {
  DB_ORDER_STATUS_MAP,
  allocateOrderInventory,
  releaseOrderInventory,
  tryLogInventoryTransaction,
} from "../services/orderWorkflow.js";
import { uploadPublicImage } from "../services/storageAssets.js";
import { ALLOWED_CURRENCIES, cleanString, isValidEmail, isValidUuid } from "../utils/validation.js";

const KV_SUPPLIERS = "suppliers_registry";
const KV_MATERIAL_META = "raw_material_meta";
const KV_STAFF_META = "staff_meta";

const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const ALLOWED_EMPLOYMENT_STATUSES = new Set(["Active", "Inactive", "Suspended", "On Leave"]);

function unwrap({ data, error }, fallbackMessage = "Database operation failed.") {
  if (error) {
    if (error.code === "23505") {
      throw httpError(409, "A record with this unique value already exists.");
    }
    if (error.code === "23503") {
      throw httpError(409, error.message || "Record is referenced by other records.");
    }
    if (error.code === "42501") {
      throw httpError(403, error.message || "Permission denied.");
    }
    throw httpError(400, error.message || fallbackMessage);
  }
  return data;
}

function storagePathFromUrl(url) {
  if (!url || typeof url !== "string") return null;
  const marker = `/storage/v1/object/public/${PRODUCT_IMAGE_BUCKET}/`;
  const index = url.indexOf(marker);
  return index < 0 ? null : decodeURIComponent(url.slice(index + marker.length));
}

function normalizeMovement(raw) {
  const value = String(raw || "").trim().toLowerCase();
  if (value === "addition" || value === "stock in" || value === "in" || value === "receive") {
    return { kind: "addition", dbType: "Stock In" };
  }
  if (value === "deduction" || value === "stock out" || value === "out" || value === "usage") {
    return { kind: "deduction", dbType: "Stock Out" };
  }
  if (value === "adjustment" || value === "signed adjustment") {
    return { kind: "adjustment", dbType: "Adjustment" };
  }
  return null;
}

// Order status transition rules and inventory helpers imported from ../services/orderWorkflow.js

function isMissingTableError(error) {
  const msg = String(error?.message || "");
  return error?.code === "PGRST205" || error?.code === "42P01" || msg.includes("Could not find the table");
}

async function loadAllSuppliers() {
  const { data, error } = await supabaseAdmin
    .from("suppliers")
    .select("*")
    .order("supplier_name");
  if (!error && Array.isArray(data)) {
    return data;
  }
  const list = await getKv(KV_SUPPLIERS, []);
  return Array.isArray(list) ? list : [];
}

async function attachMaterialMeta(materials) {
  const [withImages, metaMap, suppliers] = await Promise.all([
    attachMaterialImages(materials),
    getKv(KV_MATERIAL_META, {}),
    loadAllSuppliers(),
  ]);
  const supplierById = new Map(suppliers.map((s) => [String(s.supplier_id), s]));
  const supplierByName = new Map(
    suppliers
      .filter((s) => s.supplier_name)
      .map((s) => [String(s.supplier_name).trim().toLowerCase(), s])
  );
  return withImages.map((m) => {
    const meta = metaMap?.[m.material_id] || {};
    const rawSupplierId = m.supplier_id ?? meta.supplier_id ?? null;
    const rawSupplierName = cleanString(m.supplier_name || "", 160);
    const supplierObj =
      (rawSupplierId ? supplierById.get(String(rawSupplierId)) : null) ||
      (rawSupplierName ? supplierByName.get(rawSupplierName.toLowerCase()) : null);
    const qty = Number(m.quantity_available ?? 0);
    const unitCost = Number(m.cost_per_unit ?? 0);
    return {
      ...m,
      description: m.description ?? meta.description ?? "",
      supplier_id: supplierObj?.supplier_id || rawSupplierId || null,
      supplier_name: supplierObj?.supplier_name || rawSupplierName || null,
      supplier: supplierObj
        ? {
            supplier_id: supplierObj.supplier_id,
            supplier_name: supplierObj.supplier_name,
            supplier_category: supplierObj.supplier_category || null,
            company: supplierObj.company || null,
            contact_person: supplierObj.contact_person || null,
            contact_number: supplierObj.contact_number || null,
            email: supplierObj.email || null,
            payment_terms: supplierObj.payment_terms || null,
            lead_time: supplierObj.lead_time || null,
          }
        : null,
      total_cost: Number((qty * unitCost).toFixed(2)),
    };
  });
}

async function attachProductNewArrivals(products) {
  const arrivalMap = await resolveNewArrivalMap(products);
  return (products || []).map((p) => ({
    ...p,
    is_new_arrival:
      typeof p.is_new_arrival === "boolean"
        ? p.is_new_arrival || Boolean(arrivalMap[String(p.product_id)])
        : Boolean(arrivalMap[String(p.product_id)]),
  }));
}

async function fetchStaffProfiles() {
  const [staffRes, usersRes, staffMeta] = await Promise.all([
    supabaseAdmin.from("staff").select("*").order("created_at"),
    supabaseAdmin.auth.admin.listUsers({ perPage: 200 }),
    getKv(KV_STAFF_META, {}),
  ]);
  const staffRows = unwrap(staffRes, "Unable to load staff records.");
  const userMap = new Map((usersRes?.data?.users || []).map((u) => [u.id, u]));
  return staffRows.map((row) =>
    mapStaffMember(row, userMap.get(row.staff_id) || null, staffMeta?.[row.staff_id] || null)
  );
}

export async function getDashboard(_req, res, next) {
  try {
    const [
      productsRes,
      categoriesRes,
      ordersRes,
      orderItemsRes,
      customersRes,
      materialsRes,
      organization,
      suppliers,
    ] = await Promise.all([
      supabaseAdmin.from("products").select("*").order("created_at", { ascending: false }),
      supabaseAdmin.from("categories").select("*").order("category_name"),
      fetchAllRows(() => supabaseAdmin.from("orders").select("*").order("created_at", { ascending: false })),
      fetchAllRows(() => supabaseAdmin.from("order_items").select("*")),
      fetchAllRows(() => supabaseAdmin.from("customers").select("*").order("created_at", { ascending: false })),
      supabaseAdmin.from("raw_materials").select("*").order("material_name"),
      getMergedOrganizationSettings().catch(() => null),
      loadAllSuppliers(),
    ]);

    const products = await attachProductNewArrivals(
      unwrap(productsRes, "Unable to load products.")
    );
    const categories = unwrap(categoriesRes, "Unable to load categories.");
    const orders = unwrap(ordersRes, "Unable to load orders.");
    const orderItems = unwrap(orderItemsRes, "Unable to load order items.");
    const customers = unwrap(customersRes, "Unable to load customers.");
    const rawMaterials = await attachMaterialMeta(
      unwrap(materialsRes, "Unable to load raw materials.")
    );

    return res.json({
      products,
      categories,
      orders,
      order_items: orderItems,
      profiles: customers,
      customers,
      raw_materials: rawMaterials,
      suppliers,
      inventory_transactions: [],
      organization,
    });
  } catch (err) {
    return next(err);
  }
}

export async function getCategories(_req, res, next) {
  try {
    const categories = unwrap(
      await supabaseAdmin.from("categories").select("*").order("category_name"),
      "Unable to load categories."
    );
    return res.json({ categories });
  } catch (err) {
    return next(err);
  }
}

export async function createCategory(req, res, next) {
  try {
    const categoryName = cleanString(req.body?.category_name, 120);
    const description = cleanString(req.body?.description || "", 500) || null;
    const isActive =
      typeof req.body?.is_active === "boolean"
        ? req.body.is_active
        : req.body?.is_active !== "false";

    if (!categoryName) {
      throw httpError(400, "Category name is required.");
    }

    const category = unwrap(
      await supabaseAdmin
        .from("categories")
        .insert({
          category_name: categoryName,
          description,
          is_active: isActive,
        })
        .select()
        .single(),
      "Unable to create category."
    );

    return res.status(201).json({ category });
  } catch (err) {
    return next(err);
  }
}

export async function updateCategory(req, res, next) {
  try {
    const id = req.params.id;
    if (!isValidUuid(id)) {
      throw httpError(400, "Invalid category ID.");
    }

    const categoryName = cleanString(req.body?.category_name, 120);
    const description = cleanString(req.body?.description || "", 500) || null;
    const isActive =
      typeof req.body?.is_active === "boolean"
        ? req.body.is_active
        : req.body?.is_active !== "false";

    if (!categoryName) {
      throw httpError(400, "Category name is required.");
    }

    const category = unwrap(
      await supabaseAdmin
        .from("categories")
        .update({
          category_name: categoryName,
          description,
          is_active: isActive,
        })
        .eq("category_id", id)
        .select()
        .single(),
      "Unable to update category."
    );

    return res.json({ category });
  } catch (err) {
    return next(err);
  }
}

export async function getProducts(_req, res, next) {
  try {
    const [productsRes, categoriesRes] = await Promise.all([
      supabaseAdmin.from("products").select("*").order("created_at", { ascending: false }),
      supabaseAdmin.from("categories").select("*").order("category_name"),
    ]);
    const products = await attachProductNewArrivals(
      unwrap(productsRes, "Unable to load products.")
    );
    return res.json({
      products,
      categories: unwrap(categoriesRes, "Unable to load categories."),
    });
  } catch (err) {
    return next(err);
  }
}

export async function createProduct(req, res, next) {
  try {
    const body = req.body || {};
    const productName = cleanString(body.product_name, 160);
    const sku = cleanString(body.sku, 80).toUpperCase();
    const categoryId = body.category_id ? String(body.category_id).trim() : null;
    const description = cleanString(body.description || "", 2000) || null;
    const price = Number(body.price);
    const stockQuantity = body.stock_quantity !== undefined ? Number(body.stock_quantity) : 0;
    const lowStockThreshold = Number(body.low_stock_threshold ?? 5);
    const requestedAvailable =
      typeof body.is_available === "boolean" ? body.is_available : body.is_available !== "false";
    const isNewArrival = Boolean(body.is_new_arrival);
    const imageRemoved = Boolean(body.image_removed);
    const imageUrl = imageRemoved ? null : cleanString(body.image_url || "", 1000) || null;

    if (!productName || !sku) {
      throw httpError(400, "Product name and SKU are required.");
    }
    if (categoryId && !isValidUuid(categoryId)) {
      throw httpError(400, "Invalid category ID.");
    }
    if (!Number.isFinite(price) || price < 0) {
      throw httpError(400, "Price must be a non-negative number.");
    }
    if (!Number.isInteger(stockQuantity) || stockQuantity < 0) {
      throw httpError(400, "Stock quantity must be a whole non-negative number.");
    }
    if (!Number.isFinite(lowStockThreshold) || lowStockThreshold < 0) {
      throw httpError(400, "Low stock threshold must be a non-negative number.");
    }

    const isAvailable = stockQuantity > 0 && requestedAvailable;
    const productId = isValidUuid(body.product_id) ? String(body.product_id).trim() : crypto.randomUUID();
    const now = new Date().toISOString();

    const baseRow = {
      product_id: productId,
      product_name: productName,
      sku,
      category_id: categoryId,
      description,
      price: Number(price.toFixed(2)),
      stock_quantity: stockQuantity,
      low_stock_threshold: Math.floor(lowStockThreshold),
      is_available: isAvailable,
      image_url: imageUrl,
      image_removed: imageRemoved,
      updated_at: now,
    };

    let { data, error } = await supabaseAdmin
      .from("products")
      .insert({ ...baseRow, is_new_arrival: isNewArrival })
      .select()
      .single();

    if (error && isMissingColumnError(error, "is_new_arrival")) {
      ({ data, error } = await supabaseAdmin
        .from("products")
        .insert(baseRow)
        .select()
        .single());
    }

    if (error) {
      if (error.code === "23505") {
        throw httpError(409, "A product with that name or SKU already exists.");
      }
      throw httpError(400, error.message || "Unable to create product.");
    }

    const arrivalMap = await resolveNewArrivalMap([data]);
    arrivalMap[String(productId)] = isNewArrival;
    await setKv(KV_NEW_ARRIVALS, arrivalMap);

    if (stockQuantity > 0) {
      await tryLogInventoryTransaction({
        transaction_type: "Stock In",
        quantity: stockQuantity,
        product_id: productId,
        material_id: null,
        notes: "Initial finished-product stock",
        previous_quantity: 0,
        new_quantity: stockQuantity,
        actor_id: req.user.id,
      });
    }

    return res.status(201).json({ product: { ...data, is_new_arrival: isNewArrival } });
  } catch (err) {
    return next(err);
  }
}

export async function updateProduct(req, res, next) {
  try {
    const id = req.params.id;
    if (!isValidUuid(id)) {
      throw httpError(400, "Invalid product ID.");
    }

    const existing = unwrap(
      await supabaseAdmin.from("products").select("*").eq("product_id", id).maybeSingle(),
      "Unable to find product."
    );
    if (!existing) {
      throw httpError(404, "Product not found.");
    }

    const body = req.body || {};
    const productName = cleanString(body.product_name, 160);
    const sku = cleanString(body.sku, 80).toUpperCase();
    const categoryId =
      body.category_id !== undefined
        ? body.category_id
          ? String(body.category_id).trim()
          : null
        : existing.category_id;
    const description =
      body.description !== undefined ? cleanString(body.description || "", 2000) || null : existing.description;
    const price = body.price !== undefined ? Number(body.price) : Number(existing.price);
    const hasStockQty = body.stock_quantity !== undefined && body.stock_quantity !== "";
    const prevStock = Number(existing.stock_quantity ?? 0);
    const stockQuantity = hasStockQty ? Number(body.stock_quantity) : prevStock;
    const lowStockThreshold =
      body.low_stock_threshold !== undefined ? Number(body.low_stock_threshold) : Number(existing.low_stock_threshold);
    const requestedAvailable =
      typeof body.is_available === "boolean"
        ? body.is_available
        : body.is_available !== undefined
          ? body.is_available !== "false"
          : stockQuantity > 0;
    const isAvailable = stockQuantity > 0 && requestedAvailable;
    const imageRemoved = body.image_removed !== undefined ? Boolean(body.image_removed) : Boolean(existing.image_removed);
    const imageUrl = imageRemoved
      ? null
      : body.image_url !== undefined
        ? cleanString(body.image_url || "", 1000) || null
        : existing.image_url;

    if (!productName || !sku) {
      throw httpError(400, "Product name and SKU are required.");
    }
    if (categoryId && !isValidUuid(categoryId)) {
      throw httpError(400, "Invalid category ID.");
    }
    if (!Number.isFinite(price) || price < 0) {
      throw httpError(400, "Price must be a non-negative number.");
    }
    if (!Number.isInteger(stockQuantity) || stockQuantity < 0) {
      throw httpError(400, "Stock quantity must be a whole non-negative number.");
    }
    if (!Number.isFinite(lowStockThreshold) || lowStockThreshold < 0) {
      throw httpError(400, "Low stock threshold must be a non-negative number.");
    }

    const arrivalMap = await resolveNewArrivalMap([existing]);
    const isNewArrival =
      body.is_new_arrival !== undefined
        ? Boolean(body.is_new_arrival)
        : Boolean(existing.is_new_arrival ?? arrivalMap[String(id)]);

    const baseUpdate = {
      product_name: productName,
      sku,
      category_id: categoryId,
      description,
      price: Number(price.toFixed(2)),
      stock_quantity: stockQuantity,
      low_stock_threshold: Math.floor(lowStockThreshold),
      is_available: isAvailable,
      image_url: imageUrl,
      image_removed: imageRemoved,
      updated_at: new Date().toISOString(),
    };

    let { data, error } = await supabaseAdmin
      .from("products")
      .update({ ...baseUpdate, is_new_arrival: isNewArrival })
      .eq("product_id", id)
      .select()
      .single();

    if (error && isMissingColumnError(error, "is_new_arrival")) {
      ({ data, error } = await supabaseAdmin
        .from("products")
        .update(baseUpdate)
        .eq("product_id", id)
        .select()
        .single());
    }

    if (error) {
      if (error.code === "23505") {
        throw httpError(409, "A product with that name or SKU already exists.");
      }
      throw httpError(400, error.message || "Unable to update product.");
    }

    arrivalMap[String(id)] = isNewArrival;
    await setKv(KV_NEW_ARRIVALS, arrivalMap);

    if (hasStockQty && stockQuantity !== prevStock) {
      await tryLogInventoryTransaction({
        transaction_type: "Adjustment",
        quantity: stockQuantity - prevStock,
        product_id: id,
        material_id: null,
        notes: "Updated in Product Management",
        previous_quantity: prevStock,
        new_quantity: stockQuantity,
        actor_id: req.user.id,
      });
    }

    const oldPath = existing.image_url && existing.image_url !== imageUrl ? storagePathFromUrl(existing.image_url) : null;
    if (oldPath) {
      await supabaseAdmin.storage.from(PRODUCT_IMAGE_BUCKET).remove([oldPath]);
    }

    return res.json({ product: { ...data, is_new_arrival: isNewArrival } });
  } catch (err) {
    return next(err);
  }
}

export async function deleteProduct(req, res, next) {
  try {
    const id = req.params.id;
    if (!isValidUuid(id)) {
      throw httpError(400, "Invalid product ID.");
    }

    const existing = unwrap(
      await supabaseAdmin.from("products").select("product_id, product_name, image_url").eq("product_id", id).maybeSingle(),
      "Unable to inspect product."
    );
    if (!existing) {
      throw httpError(404, "Product not found.");
    }

    const { count, error: refError } = await supabaseAdmin
      .from("order_items")
      .select("order_item_id", { count: "exact", head: true })
      .eq("product_id", id);

    if (refError) {
      throw httpError(500, `Unable to verify order history: ${refError.message}`);
    }
    if ((count ?? 0) > 0) {
      throw httpError(
        409,
        `${existing.product_name} is referenced by order history and cannot be deleted. Mark it unavailable instead.`
      );
    }

    unwrap(await supabaseAdmin.from("products").delete().eq("product_id", id), "Unable to delete product.");

    const oldPath = storagePathFromUrl(existing.image_url);
    if (oldPath) {
      await supabaseAdmin.storage.from(PRODUCT_IMAGE_BUCKET).remove([oldPath]);
    }

    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
}

export async function uploadProductImage(req, res, next) {
  try {
    const { productId, fileName, contentType, dataBase64 } = req.body || {};
    const mime = String(contentType || "").trim().toLowerCase();
    if (!ALLOWED_IMAGE_TYPES.has(mime)) {
      throw httpError(400, "Choose a PNG, JPEG, or WebP image.");
    }

    const rawBase64 = String(dataBase64 || "").replace(/^data:[^;]+;base64,/, "").trim();
    if (!rawBase64) {
      throw httpError(400, "Image data is required.");
    }

    const buffer = Buffer.from(rawBase64, "base64");
    if (!buffer.length || buffer.length > MAX_IMAGE_SIZE) {
      throw httpError(400, "Product images must be 5 MB or smaller.");
    }

    const safeExt =
      String(fileName || "")
        .split(".")
        .pop()
        ?.toLowerCase()
        .replace(/[^a-z0-9]/g, "") || (mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg");
    const folderId = isValidUuid(productId) ? String(productId).trim() : crypto.randomUUID();
    const path = `products/${folderId}/${crypto.randomUUID()}.${safeExt}`;

    const { error: uploadError } = await supabaseAdmin.storage
      .from(PRODUCT_IMAGE_BUCKET)
      .upload(path, buffer, { cacheControl: "3600", contentType: mime, upsert: false });

    if (uploadError) {
      throw httpError(400, uploadError.message || "Unable to upload product image.");
    }

    const { data: pub } = supabaseAdmin.storage.from(PRODUCT_IMAGE_BUCKET).getPublicUrl(path);
    return res.status(201).json({ path, url: pub.publicUrl });
  } catch (err) {
    return next(err);
  }
}

export async function getCustomers(_req, res, next) {
  try {
    const [customersRes, ordersRes, usersRes] = await Promise.all([
      fetchAllRows(() => supabaseAdmin.from("customers").select("*").order("created_at", { ascending: false })),
      fetchAllRows(() => supabaseAdmin.from("orders").select("*").order("created_at", { ascending: false })),
      supabaseAdmin.auth.admin.listUsers({ perPage: 1000 }),
    ]);

    const authMap = new Map((usersRes?.data?.users || []).map((u) => [u.id, u]));
    const customers = unwrap(customersRes, "Unable to load customers.").map((c) => {
      const authUser = authMap.get(c.id);
      const isGoogle =
        authUser?.app_metadata?.provider === "google" ||
        (authUser?.identities || []).some((i) => i.provider === "google");
      const meta = authUser?.user_metadata || {};
      return {
        ...c,
        provider: isGoogle ? "google" : "email",
        avatar_url: meta.avatar_url || meta.picture || null,
      };
    });
    const orders = unwrap(ordersRes, "Unable to load orders.");

    return res.json({
      customers,
      profiles: customers,
      orders,
    });
  } catch (err) {
    return next(err);
  }
}

export async function getOrders(_req, res, next) {
  try {
    const [ordersRes, itemsRes, customersRes] = await Promise.all([
      fetchAllRows(() => supabaseAdmin.from("orders").select("*").order("created_at", { ascending: false })),
      fetchAllRows(() => supabaseAdmin.from("order_items").select("*")),
      fetchAllRows(() => supabaseAdmin.from("customers").select("id, full_name, email, phone_number")),
    ]);

    const rawOrders = unwrap(ordersRes, "Unable to load orders.");
    const orders = await attachStatusHistoryToOrders(rawOrders);

    return res.json({
      orders,
      order_items: unwrap(itemsRes, "Unable to load order items."),
      profiles: unwrap(customersRes, "Unable to load customers."),
    });
  } catch (err) {
    return next(err);
  }
}

export async function getOrderPaymentProof(req, res, next) {
  try {
    const id = req.params.id;
    if (!isValidUuid(id)) {
      throw httpError(400, "Invalid order ID.");
    }

    const order = unwrap(
      await supabaseAdmin
        .from("orders")
        .select("order_id, order_number, payment_method, payment_reference, payment_status, total_amount")
        .eq("order_id", id)
        .maybeSingle(),
      "Unable to load order."
    );
    if (!order) {
      throw httpError(404, "Order not found.");
    }

    const payment = await getPaymentRecord(id);
    const signedUrl = payment?.proof_file_path
      ? await createSignedProofUrl(payment.proof_file_path, 300)
      : null;

    return res.json({
      order_id: order.order_id,
      order_number: order.order_number,
      payment_method: order.payment_method,
      payment_reference: payment?.payment_reference || order.payment_reference || null,
      payment_status: payment?.status || order.payment_status || "unverified",
      payment: payment
        ? {
            status: payment.status || order.payment_status || "unverified",
            fileName: payment.proof_file_name || null,
            reviewedBy: payment.reviewed_by || null,
            reviewedAt: payment.reviewed_at || null,
            reviewNotes: payment.review_notes || null,
          }
        : null,
      signedUrl,
    });
  } catch (err) {
    return next(err);
  }
}

export async function verifyOrderPayment(req, res, next) {
  try {
    const id = req.params.id;
    if (!isValidUuid(id)) {
      throw httpError(400, "Invalid order ID.");
    }

    const decision = String(req.body?.decision || req.body?.status || "").trim().toLowerCase();
    if (decision !== "approved" && decision !== "rejected") {
      throw httpError(400, "Payment verification decision must be 'approved' or 'rejected'.");
    }
    const notes = cleanString(req.body?.notes || "", 500) || null;

    const order = unwrap(
      await supabaseAdmin.from("orders").select("*").eq("order_id", id).maybeSingle(),
      "Unable to load order."
    );
    if (!order) {
      throw httpError(404, "Order not found.");
    }

    const existing = await getPaymentRecord(id);
    const now = new Date().toISOString();

    const payment = await savePaymentRecord({
      orderId: order.order_id,
      userId: order.user_id,
      orderNumber: order.order_number,
      paymentMethod: order.payment_method,
      paymentReference: existing?.payment_reference || order.payment_reference || null,
      amount: order.total_amount,
      proofFilePath: existing?.proof_file_path || null,
      proofFileName: existing?.proof_file_name || null,
      status: decision,
      reviewedBy: req.user.id,
      reviewedAt: now,
      reviewNotes: notes,
    });

    const updatedOrder = unwrap(
      await supabaseAdmin
        .from("orders")
        .update({
          payment_status: decision,
          updated_at: now,
        })
        .eq("order_id", id)
        .select()
        .single(),
      "Unable to update order payment status."
    );

    return res.json({ order: updatedOrder, payment });
  } catch (err) {
    return next(err);
  }
}

export async function updateOrderStatus(req, res, next) {
  try {
    const id = req.params.id;
    if (!isValidUuid(id)) {
      throw httpError(400, "Invalid order ID.");
    }

    const rawStatus = cleanString(req.body?.status, 60);
    if (!rawStatus) {
      throw httpError(400, "Order status is required.");
    }

    const nextStatus = DB_ORDER_STATUS_MAP.get(rawStatus.toLowerCase());
    if (!nextStatus) {
      throw httpError(400, "Unsupported order status.");
    }

    const order = unwrap(
      await supabaseAdmin.from("orders").select("*").eq("order_id", id).maybeSingle(),
      "Unable to load order."
    );
    if (!order) {
      throw httpError(404, "Order not found.");
    }

    const currentStatus =
      DB_ORDER_STATUS_MAP.get(String(order.status || "").trim().toLowerCase()) || order.status;
    if (currentStatus === nextStatus) {
      const statusHistory = await getOrderStatusHistory(id, order);
      return res.json({ order: { ...order, status_history: statusHistory, statusHistory } });
    }

    let refunded = false;
    let codPaid = false;
    if (nextStatus === "Cancelled") {
      await releaseOrderInventory({
        orderId: id,
        orderNumber: order.order_number || id,
        actorId: req.user.id,
      });
      const refundRes = await refundOnlineOrderPayment({
        order,
        actorId: req.user.id,
        reason: cleanString(req.body?.notes || "", 300) || "Cancelled by manager",
      });
      refunded = refundRes.refunded;
    } else if (["Confirmed", "Processing", "Shipped", "Delivered"].includes(nextStatus)) {
      await allocateOrderInventory({
        orderId: id,
        orderNumber: order.order_number || id,
        actorId: req.user.id,
        allowLegacyUnstocked: true,
      });
      if (
        nextStatus === "Delivered" &&
        String(order.payment_method || "").trim().toLowerCase() === "cash on delivery"
      ) {
        codPaid = true;
        const existingPay = await getPaymentRecord(id);
        await savePaymentRecord({
          orderId: id,
          userId: order.user_id,
          orderNumber: order.order_number,
          paymentMethod: order.payment_method,
          paymentReference: existingPay?.payment_reference || order.payment_reference || null,
          amount: order.total_amount,
          proofFilePath: existingPay?.proof_file_path || null,
          proofFileName: existingPay?.proof_file_name || null,
          status: "paid",
          reviewedBy: req.user.id,
          reviewedAt: new Date().toISOString(),
          reviewNotes: "COD automatically marked paid upon delivery",
        });
      }
    }

    const now = new Date().toISOString();
    const statusPatch = { status: nextStatus, updated_at: now };
    if (nextStatus === "Cancelled") {
      statusPatch.logistics_status = "Cancelled";
      if (refunded) statusPatch.payment_status = "refunded";
    } else if (codPaid) {
      statusPatch.payment_status = "paid";
    }
    const updated = unwrap(
      await supabaseAdmin
        .from("orders")
        .update(statusPatch)
        .eq("order_id", id)
        .select()
        .single(),
      "Unable to update order status."
    );

    await recordOrderStatusHistory({
      orderId: id,
      previousStatus: currentStatus,
      newStatus: nextStatus,
      updatedBy: req.user.id,
      updatedByRole: req.staff?.position || "Manager",
      notes: cleanString(req.body?.notes || "", 300) || null,
      createdAt: now,
    });

    const statusHistory = await getOrderStatusHistory(id, updated);
    return res.json({ order: { ...updated, status_history: statusHistory, statusHistory } });
  } catch (err) {
    return next(err);
  }
}

export async function updateOrderLogistics(req, res, next) {
  try {
    const id = req.params.id;
    if (!isValidUuid(id)) {
      throw httpError(400, "Invalid order ID.");
    }

    const order = unwrap(
      await supabaseAdmin.from("orders").select("*").eq("order_id", id).maybeSingle(),
      "Unable to load order."
    );
    if (!order) {
      throw httpError(404, "Order not found.");
    }

    const body = req.body || {};
    const patch = { updated_at: new Date().toISOString() };

    if (body.shipping_option !== undefined || body.shippingOption !== undefined) {
      const opt = resolveShippingOption(body.shipping_option ?? body.shippingOption);
      patch.shipping_option = opt.label;
      patch.shipping = opt.fee;
      const subtotal = Number(order.subtotal || 0);
      const discount = Number(order.discount || 0);
      patch.total_amount = Number(Math.max(0, subtotal - discount + opt.fee).toFixed(2));
    }

    if (body.tracking_number !== undefined || body.trackingNumber !== undefined) {
      const tn = cleanString(body.tracking_number ?? body.trackingNumber ?? "", 120);
      patch.tracking_number = tn || null;
    }

    if (body.logistics_status !== undefined || body.logisticsStatus !== undefined) {
      const rawLog = cleanString(body.logistics_status ?? body.logisticsStatus ?? "", 60);
      const matched = LOGISTICS_STATUSES.find((s) => s.toLowerCase() === rawLog.toLowerCase());
      if (!matched) {
        throw httpError(400, "Unsupported logistics status.");
      }
      patch.logistics_status = matched;
      const logisticsToOrderStatus = {
        "Order Placed": "Pending",
        "Preparing Parcel": "Processing",
        "Ready for Pickup": "Processing",
        "Picked Up by Courier": "Shipped",
        "In Transit": "Shipped",
        "Out for Delivery": "Shipped",
        Delivered: "Delivered",
        Cancelled: "Cancelled",
      };
      if (logisticsToOrderStatus[matched]) {
        patch.status = logisticsToOrderStatus[matched];
      }
      if (matched === "Cancelled" && String(order.status || "").trim().toLowerCase() !== "cancelled") {
        await releaseOrderInventory({
          orderId: id,
          orderNumber: order.order_number || id,
          actorId: req.user.id,
        });
        const refundRes = await refundOnlineOrderPayment({
          order,
          actorId: req.user.id,
          reason: "Cancelled in Logistics",
        });
        if (refundRes.refunded) {
          patch.payment_status = "refunded";
        }
      } else if (
        matched === "Delivered" &&
        String(order.payment_method || "").trim().toLowerCase() === "cash on delivery"
      ) {
        patch.payment_status = "paid";
        const existingPay = await getPaymentRecord(id);
        await savePaymentRecord({
          orderId: id,
          userId: order.user_id,
          orderNumber: order.order_number,
          paymentMethod: order.payment_method,
          paymentReference: existingPay?.payment_reference || order.payment_reference || null,
          amount: order.total_amount,
          proofFilePath: existingPay?.proof_file_path || null,
          proofFileName: existingPay?.proof_file_name || null,
          status: "paid",
          reviewedBy: req.user.id,
          reviewedAt: new Date().toISOString(),
          reviewNotes: "COD automatically marked paid upon delivery",
        });
      }
    }

    if (body.courier_notes !== undefined || body.courierNotes !== undefined) {
      const notes = cleanString(body.courier_notes ?? body.courierNotes ?? "", 500);
      patch.courier_notes = notes || null;
    }

    if (Object.keys(patch).length <= 1) {
      throw httpError(400, "No logistics fields provided to update.");
    }

    const updated = unwrap(
      await supabaseAdmin
        .from("orders")
        .update(patch)
        .eq("order_id", id)
        .select()
        .single(),
      "Unable to update order logistics."
    );

    if (patch.logistics_status && updated?.logistics_status !== patch.logistics_status) {
      throw httpError(
        500,
        `Logistics status did not persist (expected "${patch.logistics_status}", got "${updated?.logistics_status || ""}").`
      );
    }

    const statusHistory = await getOrderStatusHistory(id, updated);
    return res.json({ order: { ...updated, status_history: statusHistory, statusHistory } });
  } catch (err) {
    return next(err);
  }
}

export async function getInventory(_req, res, next) {
  try {
    const [productsRes, categoriesRes, materialsRes, staffProfiles, suppliers] =
      await Promise.all([
        supabaseAdmin.from("products").select("*").order("product_name"),
        supabaseAdmin.from("categories").select("*").order("category_name"),
        supabaseAdmin.from("raw_materials").select("*").order("material_name"),
        fetchStaffProfiles(),
        loadAllSuppliers(),
      ]);

    const products = await attachProductNewArrivals(
      unwrap(productsRes, "Unable to load products.")
    );
    const rawMaterials = await attachMaterialMeta(
      unwrap(materialsRes, "Unable to load raw materials.")
    );

    return res.json({
      products,
      categories: unwrap(categoriesRes, "Unable to load categories."),
      raw_materials: rawMaterials,
      suppliers,
      inventory_transactions: [],
      profiles: staffProfiles,
    });
  } catch (err) {
    return next(err);
  }
}

export async function recordInventoryMovement(req, res, next) {
  try {
    const body = req.body || {};
    const target = String(body.target || "").trim().toLowerCase();
    const movement = normalizeMovement(body.movementType || body.movement);
    const quantity = Number(body.quantity);
    const notes = cleanString(body.notes || "", 500) || null;

    if (target !== "product" && target !== "material") {
      throw httpError(400, "Target must be 'product' or 'material'.");
    }
    if (!movement) {
      throw httpError(400, "Unsupported inventory movement type.");
    }
    if (!Number.isFinite(quantity) || quantity === 0) {
      throw httpError(400, "Quantity must be a non-zero number.");
    }

    const delta =
      movement.kind === "addition"
        ? Math.abs(quantity)
        : movement.kind === "deduction"
          ? -Math.abs(quantity)
          : quantity;

    if (target === "product") {
      const productId = String(body.productId || "").trim();
      if (!isValidUuid(productId)) {
        throw httpError(400, "Select a valid finished product.");
      }
      if (!Number.isInteger(quantity)) {
        throw httpError(400, "Finished-product movements must use whole units.");
      }

      const product = unwrap(
        await supabaseAdmin
          .from("products")
          .select("product_id, stock_quantity")
          .eq("product_id", productId)
          .maybeSingle(),
        "Product not found."
      );
      if (!product) {
        throw httpError(404, "Product not found.");
      }

      const prevQty = Number(product.stock_quantity || 0);
      const nextQty = prevQty + delta;
      if (nextQty < 0) {
        throw httpError(400, "This deduction exceeds the available finished-product stock.");
      }

      unwrap(
        await supabaseAdmin
          .from("products")
          .update({
            stock_quantity: nextQty,
            is_available: nextQty > 0,
            updated_at: new Date().toISOString(),
          })
          .eq("product_id", productId),
        "Unable to update finished-product stock."
      );

      const logResult = await tryLogInventoryTransaction({
        transaction_type: movement.dbType,
        quantity: movement.kind === "adjustment" ? delta : Math.abs(quantity),
        product_id: productId,
        material_id: null,
        notes,
        previous_quantity: prevQty,
        new_quantity: nextQty,
        actor_id: req.user.id,
      });

      return res.status(201).json({
        ok: true,
        stock_quantity: nextQty,
        transaction_logged: logResult.logged,
      });
    }

    const materialId = String(body.materialId || "").trim();
    if (!isValidUuid(materialId)) {
      throw httpError(400, "Select a valid raw material.");
    }

    const material = unwrap(
      await supabaseAdmin.from("raw_materials").select("*").eq("material_id", materialId).maybeSingle(),
      "Raw material not found."
    );
    if (!material) {
      throw httpError(404, "Raw material not found.");
    }

    const previousQty = Number(material.quantity_available ?? 0);
    const nextQty = Number((previousQty + delta).toFixed(4));
    if (nextQty < 0) {
      throw httpError(400, "This movement would make the raw-material balance negative.");
    }

    await tryLogInventoryTransaction({
      transaction_type: movement.dbType,
      quantity: movement.kind === "adjustment" ? delta : Math.abs(quantity),
      product_id: null,
      material_id: materialId,
      notes,
      previous_quantity: previousQty,
      new_quantity: nextQty,
      actor_id: req.user.id,
    });

    if (movement.kind === "adjustment") {
      unwrap(
        await supabaseAdmin
          .from("raw_materials")
          .update({ quantity_available: nextQty, updated_at: new Date().toISOString() })
          .eq("material_id", materialId)
          .select()
          .single(),
        "Unable to update raw material quantity."
      );
    }

    let refreshed = unwrap(
      await supabaseAdmin
        .from("raw_materials")
        .select("quantity_available")
        .eq("material_id", materialId)
        .single(),
      "Unable to read updated raw material quantity."
    );

    if (Math.abs(Number(refreshed.quantity_available ?? 0) - nextQty) > 0.0001) {
      refreshed = unwrap(
        await supabaseAdmin
          .from("raw_materials")
          .update({ quantity_available: nextQty, updated_at: new Date().toISOString() })
          .eq("material_id", materialId)
          .select("quantity_available")
          .single(),
        "Unable to synchronize raw material quantity."
      );
    }

    return res.status(201).json({ ok: true, quantity_available: Number(refreshed.quantity_available) });
  } catch (err) {
    return next(err);
  }
}

export async function updateFinishedProductStock(req, res, next) {
  try {
    const id = req.params.id;
    if (!isValidUuid(id)) {
      throw httpError(400, "Invalid product ID.");
    }

    const nextQuantity = Number(req.body?.stock_quantity);
    const nextThreshold = Number(req.body?.low_stock_threshold);

    if (!Number.isFinite(nextQuantity) || nextQuantity < 0 || !Number.isFinite(nextThreshold) || nextThreshold < 0) {
      throw httpError(400, "Stock and minimum stock must be valid non-negative values.");
    }
    if (!Number.isInteger(nextQuantity)) {
      throw httpError(400, "Finished-product stock must be a whole number.");
    }

    const existing = unwrap(
      await supabaseAdmin.from("products").select("product_id, stock_quantity, low_stock_threshold").eq("product_id", id).maybeSingle(),
      "Product not found."
    );
    if (!existing) {
      throw httpError(404, "Product not found.");
    }

    const prevQty = Number(existing.stock_quantity || 0);
    const delta = nextQuantity - prevQty;

    unwrap(
      await supabaseAdmin
        .from("products")
        .update({
          stock_quantity: nextQuantity,
          low_stock_threshold: Math.floor(nextThreshold),
          is_available: nextQuantity > 0,
          updated_at: new Date().toISOString(),
        })
        .eq("product_id", id),
      "Unable to update finished stock."
    );

    let transactionLogged = true;
    if (delta !== 0) {
      const logResult = await tryLogInventoryTransaction({
        transaction_type: "Adjustment",
        quantity: delta,
        product_id: id,
        material_id: null,
        notes: "Manual finished-stock adjustment",
        previous_quantity: prevQty,
        new_quantity: nextQuantity,
        actor_id: req.user.id,
      });
      transactionLogged = logResult.logged;
    }

    return res.json({ ok: true, stock_quantity: nextQuantity, transaction_logged: transactionLogged });
  } catch (err) {
    return next(err);
  }
}

function isMissingColumnError(error, columnName) {
  const msg = String(error?.message || "");
  return (
    error?.code === "42703" ||
    error?.code === "PGRST204" ||
    msg.includes(columnName)
  );
}

export async function uploadRawMaterialImage(req, res, next) {
  try {
    const { materialId, fileName, contentType, dataBase64 } = req.body || {};
    const targetId = isValidUuid(materialId) ? String(materialId).trim() : crypto.randomUUID();
    const uploaded = await uploadMaterialImageFile({
      materialId: targetId,
      fileName,
      contentType,
      dataBase64,
    });
    return res.status(201).json({ materialId: targetId, path: uploaded.path, url: uploaded.url });
  } catch (err) {
    return next(err);
  }
}

export async function createRawMaterial(req, res, next) {
  try {
    const body = req.body || {};
    const materialId = isValidUuid(body.material_id) ? String(body.material_id).trim() : crypto.randomUUID();
    const materialName = cleanString(body.material_name, 160);
    const materialCategory = cleanString(body.material_category, 100);
    const description = cleanString(body.description || "", 1000);
    const unitOfMeasure = cleanString(body.unit_of_measure, 40);
    const minimumStockLevel = Number(body.minimum_stock_level ?? 0);
    const costPerUnit = Number(body.cost_per_unit ?? 0);
    const quantityAvailable = body.quantity_available !== undefined ? Number(body.quantity_available) : 0;
    const supplierId = isValidUuid(body.supplier_id) ? String(body.supplier_id).trim() : null;
    const suppliers = await loadAllSuppliers();
    const matchedSupplier = supplierId ? suppliers.find((s) => String(s.supplier_id) === supplierId) : null;
    const supplierName =
      matchedSupplier?.supplier_name || cleanString(body.supplier_name || "", 160) || null;
    const imageRemoved = Boolean(body.image_removed);
    const imageUrl = imageRemoved ? null : cleanString(body.image_url || "", 1000) || null;

    if (!materialName || !materialCategory || !unitOfMeasure) {
      throw httpError(400, "Material name, category, and unit of measure are required.");
    }
    if (!Number.isFinite(minimumStockLevel) || minimumStockLevel < 0 || !Number.isFinite(costPerUnit) || costPerUnit < 0) {
      throw httpError(400, "Minimum stock level and cost per unit must be non-negative.");
    }
    if (!Number.isFinite(quantityAvailable) || quantityAvailable < 0) {
      throw httpError(400, "Quantity available must be a non-negative number.");
    }

    const baseRow = {
      material_id: materialId,
      material_name: materialName,
      material_category: materialCategory,
      unit_of_measure: unitOfMeasure,
      quantity_available: quantityAvailable,
      minimum_stock_level: minimumStockLevel,
      cost_per_unit: costPerUnit,
      supplier_name: supplierName,
      updated_at: new Date().toISOString(),
    };

    const fullRow = {
      ...baseRow,
      ...(description ? { description } : {}),
      ...(supplierId ? { supplier_id: supplierId } : {}),
      ...(imageUrl ? { image_url: imageUrl } : {}),
    };

    let { data: material, error } = await supabaseAdmin
      .from("raw_materials")
      .insert(fullRow)
      .select()
      .single();

    if (
      error &&
      (isMissingColumnError(error, "description") ||
        isMissingColumnError(error, "supplier_id") ||
        isMissingColumnError(error, "image_url"))
    ) {
      ({ data: material, error } = await supabaseAdmin
        .from("raw_materials")
        .insert(imageUrl ? { ...baseRow, image_url: imageUrl } : baseRow)
        .select()
        .single());
      if (error && isMissingColumnError(error, "image_url")) {
        ({ data: material, error } = await supabaseAdmin
          .from("raw_materials")
          .insert(baseRow)
          .select()
          .single());
      }
    }
    if (error) {
      throw httpError(400, error.message || "Unable to add raw material.");
    }

    if (imageRemoved) {
      await removeMaterialImages(materialId);
    }

    const metaMap = await getKv(KV_MATERIAL_META, {});
    metaMap[materialId] = { description, supplier_id: supplierId };
    await setKv(KV_MATERIAL_META, metaMap);

    const [enriched] = await attachMaterialMeta([{ ...material, image_url: material.image_url ?? imageUrl }]);
    return res.status(201).json({ material: enriched });
  } catch (err) {
    return next(err);
  }
}

export async function updateRawMaterial(req, res, next) {
  try {
    const id = req.params.id;
    if (!isValidUuid(id)) {
      throw httpError(400, "Invalid raw material ID.");
    }

    const existing = unwrap(
      await supabaseAdmin.from("raw_materials").select("*").eq("material_id", id).maybeSingle(),
      "Unable to find raw material."
    );
    if (!existing) {
      throw httpError(404, "Raw material not found.");
    }

    const body = req.body || {};
    const materialName = cleanString(body.material_name, 160);
    const materialCategory = cleanString(body.material_category, 100);
    const metaMap = await getKv(KV_MATERIAL_META, {});
    const existingMeta = metaMap?.[id] || {};
    const description =
      body.description !== undefined
        ? cleanString(body.description || "", 1000)
        : existing.description ?? existingMeta.description ?? "";
    const unitOfMeasure = cleanString(body.unit_of_measure, 40);
    const minimumStockLevel = Number(body.minimum_stock_level ?? 0);
    const costPerUnit = Number(body.cost_per_unit ?? 0);
    const hasQuantity = body.quantity_available !== undefined && body.quantity_available !== "";
    const quantityAvailable = hasQuantity ? Number(body.quantity_available) : Number(existing.quantity_available ?? 0);
    const supplierId =
      body.supplier_id !== undefined
        ? isValidUuid(body.supplier_id)
          ? String(body.supplier_id).trim()
          : null
        : existing.supplier_id ?? existingMeta.supplier_id ?? null;
    const suppliers = await loadAllSuppliers();
    const matchedSupplier = supplierId ? suppliers.find((s) => String(s.supplier_id) === supplierId) : null;
    const supplierName =
      matchedSupplier?.supplier_name || cleanString(body.supplier_name || "", 160) || null;
    const imageRemoved = Boolean(body.image_removed);
    const nextImageUrl = imageRemoved
      ? null
      : body.image_url !== undefined
        ? cleanString(body.image_url || "", 1000) || null
        : existing.image_url ?? null;

    if (!materialName || !materialCategory || !unitOfMeasure) {
      throw httpError(400, "Material name, category, and unit of measure are required.");
    }
    if (!Number.isFinite(minimumStockLevel) || minimumStockLevel < 0 || !Number.isFinite(costPerUnit) || costPerUnit < 0) {
      throw httpError(400, "Minimum stock level and cost per unit must be non-negative.");
    }
    if (!Number.isFinite(quantityAvailable) || quantityAvailable < 0) {
      throw httpError(400, "Quantity available must be a non-negative number.");
    }

    const prevQty = Number(existing.quantity_available ?? 0);
    const baseUpdate = {
      material_name: materialName,
      material_category: materialCategory,
      unit_of_measure: unitOfMeasure,
      quantity_available: quantityAvailable,
      minimum_stock_level: minimumStockLevel,
      cost_per_unit: costPerUnit,
      supplier_name: supplierName,
      updated_at: new Date().toISOString(),
    };

    const richUpdate = {
      ...baseUpdate,
      description: description || null,
      supplier_id: supplierId,
      ...(body.image_url !== undefined || imageRemoved ? { image_url: nextImageUrl } : {}),
    };

    let { data: material, error } = await supabaseAdmin
      .from("raw_materials")
      .update(richUpdate)
      .eq("material_id", id)
      .select()
      .single();

    if (
      error &&
      (isMissingColumnError(error, "description") ||
        isMissingColumnError(error, "supplier_id") ||
        isMissingColumnError(error, "image_url"))
    ) {
      ({ data: material, error } = await supabaseAdmin
        .from("raw_materials")
        .update(
          body.image_url !== undefined || imageRemoved
            ? { ...baseUpdate, image_url: nextImageUrl }
            : baseUpdate
        )
        .eq("material_id", id)
        .select()
        .single());
      if (error && isMissingColumnError(error, "image_url")) {
        ({ data: material, error } = await supabaseAdmin
          .from("raw_materials")
          .update(baseUpdate)
          .eq("material_id", id)
          .select()
          .single());
      }
    }
    if (error) {
      throw httpError(400, error.message || "Unable to update raw material.");
    }

    if (hasQuantity && quantityAvailable !== prevQty) {
      await tryLogInventoryTransaction({
        transaction_type: "Adjustment",
        quantity: Number((quantityAvailable - prevQty).toFixed(4)),
        product_id: null,
        material_id: id,
        notes: "Manual raw-material quantity adjustment",
        previous_quantity: prevQty,
        new_quantity: quantityAvailable,
        actor_id: req.user.id,
      });
    }

    if (imageRemoved) {
      await removeMaterialImages(id);
    } else if (existing.image_url && nextImageUrl && existing.image_url !== nextImageUrl) {
      const oldPath = materialStoragePathFromUrl(existing.image_url);
      if (oldPath) await removeMaterialImages(id, existing.image_url);
    }

    metaMap[id] = { description, supplier_id: supplierId };
    await setKv(KV_MATERIAL_META, metaMap);

    const [enriched] = await attachMaterialMeta([
      { ...material, image_url: imageRemoved ? null : material.image_url ?? nextImageUrl },
    ]);
    return res.json({ material: enriched });
  } catch (err) {
    return next(err);
  }
}

export async function adjustRawMaterialStock(req, res, next) {
  try {
    const id = req.params.id;
    if (!isValidUuid(id)) {
      throw httpError(400, "Invalid raw material ID.");
    }

    const mode = String(req.body?.mode || "use").trim().toLowerCase();
    const quantity = Number(req.body?.quantity);
    const productId = isValidUuid(req.body?.product_id) ? String(req.body.product_id).trim() : null;
    const producedUnits =
      req.body?.produced_units !== undefined && req.body?.produced_units !== ""
        ? Number(req.body.produced_units)
        : 0;

    if (mode !== "receive" && mode !== "use") {
      throw httpError(400, "Stock adjustment mode must be 'receive' or 'use'.");
    }
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw httpError(400, "Quantity must be greater than zero.");
    }
    if (productId && (!Number.isInteger(producedUnits) || producedUnits <= 0)) {
      throw httpError(400, "Produced finished-product units must be a whole number greater than zero.");
    }

    const existing = unwrap(
      await supabaseAdmin.from("raw_materials").select("*").eq("material_id", id).maybeSingle(),
      "Unable to load raw material."
    );
    if (!existing) {
      throw httpError(404, "Raw material not found.");
    }

    const prevQty = Number(existing.quantity_available ?? 0);
    const nextQty = mode === "receive" ? Number((prevQty + quantity).toFixed(4)) : Number((prevQty - quantity).toFixed(4));
    if (nextQty < 0) {
      throw httpError(
        400,
        `Insufficient raw material stock for ${existing.material_name}. Available: ${prevQty} ${existing.unit_of_measure}, requested deduction: ${quantity}.`
      );
    }

    const now = new Date().toISOString();
    const updatedMaterial = unwrap(
      await supabaseAdmin
        .from("raw_materials")
        .update({ quantity_available: nextQty, updated_at: now })
        .eq("material_id", id)
        .select()
        .single(),
      "Unable to update raw material stock."
    );

    let updatedProduct = null;
    if (mode === "use" && productId && producedUnits > 0) {
      const existingProd = unwrap(
        await supabaseAdmin
          .from("products")
          .select("product_id, product_name, stock_quantity")
          .eq("product_id", productId)
          .maybeSingle(),
        "Unable to load target finished product."
      );
      if (!existingProd) {
        throw httpError(404, "Selected finished product was not found.");
      }
      const nextProdQty = Math.max(0, Number(existingProd.stock_quantity || 0)) + producedUnits;
      updatedProduct = unwrap(
        await supabaseAdmin
          .from("products")
          .update({
            stock_quantity: nextProdQty,
            is_available: nextProdQty > 0,
            updated_at: now,
          })
          .eq("product_id", productId)
          .select()
          .single(),
        "Unable to update finished product stock."
      );
    }

    const [enriched] = await attachMaterialMeta([updatedMaterial]);
    return res.json({ material: enriched, product: updatedProduct });
  } catch (err) {
    return next(err);
  }
}

export async function deleteRawMaterial(req, res, next) {
  try {
    const id = req.params.id;
    if (!isValidUuid(id)) {
      throw httpError(400, "Invalid raw material ID.");
    }

    const existing = unwrap(
      await supabaseAdmin.from("raw_materials").select("material_id, material_name").eq("material_id", id).maybeSingle(),
      "Unable to inspect raw material."
    );
    if (!existing) {
      throw httpError(404, "Raw material not found.");
    }

    const { count, error: txCountErr } = await supabaseAdmin
      .from("inventory_transactions")
      .select("transaction_id", { count: "exact", head: true })
      .eq("material_id", id);

    if (txCountErr && !isMissingTableError(txCountErr)) {
      throw httpError(500, `Unable to verify material movement history: ${txCountErr.message}`);
    }
    if (!txCountErr && (count ?? 0) > 0) {
      throw httpError(
        409,
        `${existing.material_name} has inventory movement history and cannot be deleted.`
      );
    }

    unwrap(await supabaseAdmin.from("raw_materials").delete().eq("material_id", id), "Unable to delete raw material.");
    await removeMaterialImages(id);
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
}

export async function getReports(_req, res, next) {
  try {
    const [o, i, p, c, cu, m, tx] = await Promise.all([
      fetchAllRows(() => supabaseAdmin.from("orders").select("*").order("created_at", { ascending: false })),
      fetchAllRows(() => supabaseAdmin.from("order_items").select("*")),
      supabaseAdmin.from("products").select("*"),
      supabaseAdmin.from("categories").select("*"),
      fetchAllRows(() => supabaseAdmin.from("customers").select("*")),
      supabaseAdmin.from("raw_materials").select("*"),
      fetchAllRows(() =>
        supabaseAdmin.from("inventory_transactions").select("*").order("created_at", { ascending: false })
      ).catch(() => ({ data: [], error: null })),
    ]);

    const customers = unwrap(cu, "Unable to load customers.");
    const rawMaterials = await attachMaterialMeta(
      unwrap(m, "Unable to load raw materials.")
    );
    const products = await attachProductNewArrivals(
      unwrap(p, "Unable to load products.")
    );
    const inventoryTransactions = tx?.error ? [] : tx?.data || [];

    return res.json({
      orders: unwrap(o, "Unable to load orders."),
      order_items: unwrap(i, "Unable to load order items."),
      products,
      categories: unwrap(c, "Unable to load categories."),
      customers,
      profiles: customers,
      raw_materials: rawMaterials,
      inventory_transactions: inventoryTransactions,
    });
  } catch (err) {
    return next(err);
  }
}

function validateSupplierPayload(body = {}) {
  const supplierName = cleanString(body.supplier_name || "", 160);
  if (!supplierName) {
    throw httpError(400, "Supplier name is required.");
  }
  const email = cleanString(body.email || "", 160);
  if (email && !isValidEmail(email)) {
    throw httpError(400, "Please enter a valid supplier email address.");
  }
  const statusRaw = cleanString(body.status || "Active", 20);
  const status = statusRaw.toLowerCase() === "inactive" ? "Inactive" : "Active";
  const moq =
    body.minimum_order_quantity !== undefined && body.minimum_order_quantity !== ""
      ? Number(body.minimum_order_quantity)
      : null;
  if (moq !== null && (!Number.isFinite(moq) || moq < 0)) {
    throw httpError(400, "Minimum order quantity must be zero or positive.");
  }

  return {
    supplier_name: supplierName,
    supplier_category: cleanString(body.supplier_category || "", 120) || null,
    contact_person: cleanString(body.contact_person || "", 120) || null,
    contact_number: cleanString(body.contact_number || "", 60) || null,
    email: email || null,
    company: cleanString(body.company || "", 160) || null,
    complete_address: cleanString(body.complete_address || "", 500) || null,
    materials_supplied: cleanString(body.materials_supplied || "", 500) || null,
    unit_price_list: cleanString(body.unit_price_list || "", 500) || null,
    minimum_order_quantity: moq,
    lead_time: cleanString(body.lead_time || "", 120) || null,
    payment_terms: cleanString(body.payment_terms || "", 120) || null,
    status,
    notes: cleanString(body.notes || "", 1000) || null,
  };
}

export async function getSuppliers(_req, res, next) {
  try {
    const suppliers = await loadAllSuppliers();
    return res.json({ suppliers });
  } catch (err) {
    return next(err);
  }
}

export async function createSupplier(req, res, next) {
  try {
    const fields = validateSupplierPayload(req.body);
    const now = new Date().toISOString();
    const supplier = {
      supplier_id: crypto.randomUUID(),
      ...fields,
      created_at: now,
      updated_at: now,
    };

    const { data, error } = await supabaseAdmin.from("suppliers").insert(supplier).select().single();
    if (!error && data) {
      return res.status(201).json({ supplier: data });
    }
    if (error && !isMissingTableError(error) && !String(error.message || "").includes("column")) {
      throw httpError(400, error.message || "Unable to create supplier.");
    }

    const list = await getKv(KV_SUPPLIERS, []);
    const nextList = Array.isArray(list) ? [...list, supplier] : [supplier];
    await setKv(KV_SUPPLIERS, nextList);
    return res.status(201).json({ supplier });
  } catch (err) {
    return next(err);
  }
}

export async function updateSupplier(req, res, next) {
  try {
    const id = req.params.id;
    if (!isValidUuid(id)) {
      throw httpError(400, "Invalid supplier ID.");
    }
    const fields = validateSupplierPayload(req.body);
    const now = new Date().toISOString();

    const { data, error } = await supabaseAdmin
      .from("suppliers")
      .update({ ...fields, updated_at: now })
      .eq("supplier_id", id)
      .select()
      .maybeSingle();

    if (!error && data) {
      return res.json({ supplier: data });
    }
    if (error && !isMissingTableError(error) && !String(error.message || "").includes("column")) {
      throw httpError(400, error.message || "Unable to update supplier.");
    }

    const list = await getKv(KV_SUPPLIERS, []);
    const idx = Array.isArray(list) ? list.findIndex((s) => String(s.supplier_id) === id) : -1;
    if (idx < 0) {
      throw httpError(404, "Supplier not found.");
    }
    const updated = { ...list[idx], ...fields, updated_at: now };
    list[idx] = updated;
    await setKv(KV_SUPPLIERS, list);
    return res.json({ supplier: updated });
  } catch (err) {
    return next(err);
  }
}

export async function toggleSupplierStatus(req, res, next) {
  try {
    const id = req.params.id;
    if (!isValidUuid(id)) {
      throw httpError(400, "Invalid supplier ID.");
    }
    const nextStatus =
      String(req.body?.status || "").trim().toLowerCase() === "inactive" ? "Inactive" : "Active";
    const now = new Date().toISOString();

    const { data, error } = await supabaseAdmin
      .from("suppliers")
      .update({ status: nextStatus, updated_at: now })
      .eq("supplier_id", id)
      .select()
      .maybeSingle();

    if (!error && data) {
      return res.json({ supplier: data });
    }
    if (error && !isMissingTableError(error)) {
      throw httpError(400, error.message || "Unable to update supplier status.");
    }

    const list = await getKv(KV_SUPPLIERS, []);
    const idx = Array.isArray(list) ? list.findIndex((s) => String(s.supplier_id) === id) : -1;
    if (idx < 0) {
      throw httpError(404, "Supplier not found.");
    }
    list[idx] = { ...list[idx], status: nextStatus, updated_at: now };
    await setKv(KV_SUPPLIERS, list);
    return res.json({ supplier: list[idx] });
  } catch (err) {
    return next(err);
  }
}

export async function deleteSupplier(req, res, next) {
  try {
    const id = req.params.id;
    if (!isValidUuid(id)) {
      throw httpError(400, "Invalid supplier ID.");
    }

    const { data, error } = await supabaseAdmin
      .from("suppliers")
      .delete()
      .eq("supplier_id", id)
      .select("supplier_id")
      .maybeSingle();

    if (!error) {
      if (!data) {
        throw httpError(404, "Supplier not found.");
      }
      return res.json({ ok: true, supplier_id: id });
    }

    if (error.code === "23503") {
      throw httpError(
        409,
        "This supplier is still linked to raw materials. Unlink or delete those materials first."
      );
    }

    if (!isMissingTableError(error)) {
      throw httpError(400, error.message || "Unable to delete supplier.");
    }

    const list = await getKv(KV_SUPPLIERS, []);
    const nextList = Array.isArray(list) ? list.filter((s) => String(s.supplier_id) !== id) : [];
    if (Array.isArray(list) && nextList.length === list.length) {
      throw httpError(404, "Supplier not found.");
    }
    await setKv(KV_SUPPLIERS, nextList);
    return res.json({ ok: true, supplier_id: id });
  } catch (err) {
    return next(err);
  }
}

export async function getStaff(_req, res, next) {
  try {
    const staffProfiles = await fetchStaffProfiles();
    return res.json({ profiles: staffProfiles, staff: staffProfiles });
  } catch (err) {
    return next(err);
  }
}

export async function createStaff(req, res, next) {
  try {
    const body = req.body || {};
    const fullName = cleanString(body.full_name || "", 120);
    const email = cleanString(body.email || "", 160).toLowerCase();
    const contactNumber = cleanString(body.contact_number || body.phone_number || "", 40);
    const position = cleanString(body.position || "Employee", 60);
    const dateHired = cleanString(body.date_hired || "", 20) || new Date().toISOString().slice(0, 10);
    const statusRaw = cleanString(body.employment_status || "Active", 30);
    const employmentStatus =
      [...ALLOWED_EMPLOYMENT_STATUSES].find((s) => s.toLowerCase() === statusRaw.toLowerCase()) ||
      "Active";
    const password = typeof body.password === "string" ? body.password : "";

    if (!fullName || fullName.length < 2) {
      throw httpError(400, "Staff full name is required.");
    }
    if (!isValidEmail(email)) {
      throw httpError(400, "A valid staff email address is required.");
    }
    if (!position || position.toLowerCase() === "customer") {
      throw httpError(400, "Please choose a valid staff position.");
    }
    if (password.length < 8) {
      throw httpError(400, "Temporary password must be at least 8 characters.");
    }

    const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        full_name: fullName,
        mobile: contactNumber,
        date_hired: dateHired,
      },
    });
    if (createErr || !created?.user) {
      throw httpError(400, createErr?.message || "Unable to create staff auth account.");
    }

    const staffId = created.user.id;
    // Remove accidental customer record if auth insert trigger created one
    await supabaseAdmin.from("customers").delete().eq("id", staffId);

    const baseStaffInsert = {
      staff_id: staffId,
      full_name: fullName,
      email,
      phone_number: contactNumber || null,
      position,
      employment_status: employmentStatus,
    };

    let { error: staffErr } = await supabaseAdmin.from("staff").insert({
      ...baseStaffInsert,
      date_hired: dateHired,
    });
    if (staffErr && isMissingColumnError(staffErr, "date_hired")) {
      ({ error: staffErr } = await supabaseAdmin.from("staff").insert(baseStaffInsert));
    }
    if (staffErr) {
      await supabaseAdmin.auth.admin.deleteUser(staffId).catch(() => {});
      throw httpError(400, staffErr.message || "Unable to save staff record.");
    }

    const staffMeta = await getKv(KV_STAFF_META, {});
    staffMeta[staffId] = {
      full_name: fullName,
      email,
      phone_number: contactNumber,
      date_hired: dateHired,
    };
    await setKv(KV_STAFF_META, staffMeta);

    const staffProfiles = await fetchStaffProfiles();
    const profile = staffProfiles.find((s) => s.id === staffId);
    return res.status(201).json({ profile });
  } catch (err) {
    return next(err);
  }
}

export async function updateStaff(req, res, next) {
  try {
    const id = req.params.id;
    if (!isValidUuid(id)) {
      throw httpError(400, "Invalid staff ID.");
    }

    const { staff, authUser } = await loadStaffById(id);
    if (!staff) {
      throw httpError(404, "Staff record not found.");
    }

    const body = req.body || {};
    const fullName = cleanString(body.full_name || "", 120) || null;
    const phoneNumber = cleanString(body.contact_number || body.phone_number || "", 40) || null;
    const dateHired =
      body.date_hired !== undefined
        ? cleanString(body.date_hired || "", 20) || null
        : authUser?.user_metadata?.date_hired || null;

    if (authUser) {
      const { error: metaErr } = await supabaseAdmin.auth.admin.updateUserById(id, {
        user_metadata: {
          ...(authUser.user_metadata || {}),
          full_name: fullName,
          mobile: phoneNumber,
          ...(dateHired ? { date_hired: dateHired } : {}),
        },
      });
      if (metaErr) {
        throw httpError(400, metaErr.message || "Unable to update staff contact details.");
      }
    }

    const staffUpdates = {
      full_name: fullName,
      email: authUser?.email || staff.email || null,
      phone_number: phoneNumber,
    };
    if (dateHired) {
      staffUpdates.date_hired = dateHired;
    }

    if (id !== req.user.id) {
      if (body.position !== undefined || body.role !== undefined) {
        const nextPosition = cleanString(body.position ?? body.role, 60);
        if (!nextPosition || nextPosition.toLowerCase() === "customer") {
          throw httpError(400, "Invalid staff position.");
        }
        staffUpdates.position = nextPosition;
      }
      if (body.employment_status !== undefined || body.account_status !== undefined) {
        const rawStatus = cleanString(body.employment_status ?? body.account_status, 30);
        const canonical = [...ALLOWED_EMPLOYMENT_STATUSES].find(
          (s) => s.toLowerCase() === rawStatus.toLowerCase()
        );
        if (!canonical) {
          throw httpError(400, "Employment status must be Active, Inactive, Suspended, or On Leave.");
        }
        staffUpdates.employment_status = canonical;
      }
    }

    let { error: staffUpdErr } = await supabaseAdmin
      .from("staff")
      .update(staffUpdates)
      .eq("staff_id", id)
      .select()
      .single();
    if (staffUpdErr && isMissingColumnError(staffUpdErr, "date_hired")) {
      const { date_hired: _omit, ...fallbackUpdates } = staffUpdates;
      ({ error: staffUpdErr } = await supabaseAdmin
        .from("staff")
        .update(fallbackUpdates)
        .eq("staff_id", id)
        .select()
        .single());
    }
    if (staffUpdErr) {
      throw httpError(400, staffUpdErr.message || "Unable to update staff record.");
    }

    const staffMeta = await getKv(KV_STAFF_META, {});
    staffMeta[id] = {
      ...(staffMeta?.[id] || {}),
      full_name: fullName,
      email: authUser?.email || staffMeta?.[id]?.email || "",
      phone_number: phoneNumber,
      ...(dateHired ? { date_hired: dateHired } : {}),
    };
    await setKv(KV_STAFF_META, staffMeta);

    const staffProfiles = await fetchStaffProfiles();
    const profile = staffProfiles.find((s) => s.id === id) || (await loadStaffById(id)).profile;
    return res.json({ profile });
  } catch (err) {
    return next(err);
  }
}

export async function toggleStaffStatus(req, res, next) {
  try {
    const id = req.params.id;
    if (!isValidUuid(id)) {
      throw httpError(400, "Invalid staff ID.");
    }
    if (id === req.user.id) {
      throw httpError(400, "You cannot deactivate your own active manager account.");
    }
    const { staff } = await loadStaffById(id);
    if (!staff) {
      throw httpError(404, "Staff record not found.");
    }
    const nextStatus =
      String(req.body?.employment_status || "").trim().toLowerCase() === "inactive"
        ? "Inactive"
        : "Active";

    unwrap(
      await supabaseAdmin
        .from("staff")
        .update({ employment_status: nextStatus })
        .eq("staff_id", id)
        .select()
        .single(),
      "Unable to update staff status."
    );

    const staffProfiles = await fetchStaffProfiles();
    const profile = staffProfiles.find((s) => s.id === id);
    return res.json({ profile });
  } catch (err) {
    return next(err);
  }
}

export async function deleteStaff(req, res, next) {
  try {
    const id = req.params.id;
    if (!isValidUuid(id)) {
      throw httpError(400, "Invalid staff ID.");
    }
    if (id === req.user.id) {
      throw httpError(400, "You cannot delete your own active manager account.");
    }

    const { staff } = await loadStaffById(id);
    if (!staff) {
      throw httpError(404, "Staff record not found.");
    }

    unwrap(
      await supabaseAdmin.from("staff").delete().eq("staff_id", id),
      "Unable to delete staff record."
    );

    const staffMeta = await getKv(KV_STAFF_META, {});
    if (staffMeta && typeof staffMeta === "object" && id in staffMeta) {
      const nextMeta = { ...staffMeta };
      delete nextMeta[id];
      await setKv(KV_STAFF_META, nextMeta);
    }

    await supabaseAdmin.auth.admin.deleteUser(id).catch(() => {});

    return res.json({ ok: true, id });
  } catch (err) {
    return next(err);
  }
}

export async function getSettings(req, res, next) {
  try {
    const [{ profile }, organization] = await Promise.all([
      loadStaffById(req.user.id),
      getMergedOrganizationSettings().catch(() => null),
    ]);

    return res.json({
      manager: profile,
      profile,
      organization,
    });
  } catch (err) {
    return next(err);
  }
}

export async function updateManagerProfile(req, res, next) {
  try {
    const fullName = cleanString(req.body?.full_name || "", 120) || null;
    const phoneNumber = cleanString(req.body?.phone_number || "", 40) || null;

    const { error } = await supabaseAdmin.auth.admin.updateUserById(req.user.id, {
      user_metadata: {
        ...(req.user.user_metadata || {}),
        full_name: fullName,
        mobile: phoneNumber,
      },
    });
    if (error) {
      throw httpError(400, error.message || "Unable to save profile settings.");
    }

    await supabaseAdmin
      .from("staff")
      .update({
        full_name: fullName,
        phone_number: phoneNumber,
        email: req.user.email || null,
      })
      .eq("staff_id", req.user.id);

    const { profile } = await loadStaffById(req.user.id);
    return res.json({ manager: profile, profile });
  } catch (err) {
    return next(err);
  }
}

export async function uploadOrganizationAsset(req, res, next) {
  try {
    const assetType = String(req.body?.type || "logo").trim().toLowerCase();
    const folder = assetType === "gcash_qr" ? "gcash-qr" : "logos";
    const uploaded = await uploadPublicImage({
      bucket: ORG_ASSETS_BUCKET,
      folder,
      fileName: req.body?.fileName || `${folder}.png`,
      contentType: req.body?.contentType,
      dataBase64: req.body?.dataBase64,
    });
    return res.status(201).json({ path: uploaded.path, url: uploaded.url });
  } catch (err) {
    return next(err);
  }
}

export async function updateOrganizationSettings(req, res, next) {
  try {
    const body = req.body || {};
    const organizationName = cleanString(body.organization_name || "", 160);
    if (!organizationName) {
      throw httpError(400, "Organization name is required.");
    }

    const existing = unwrap(
      await supabaseAdmin.from("organization_settings").select("*").limit(1).maybeSingle(),
      "Unable to locate organization settings."
    );
    if (!existing) {
      throw httpError(404, "Organization settings record not found.");
    }

    const currencyCode = cleanString(
      body.currency_code || existing.currency_code || "PHP",
      10
    ).toUpperCase();
    if (!ALLOWED_CURRENCIES[currencyCode]) {
      throw httpError(400, "Supported currencies are PHP, USD, EUR, and JPY.");
    }

    const vatPercentOrRate =
      body.vat_rate !== undefined ? Number(body.vat_rate) : Number(existing.vat_rate ?? 0.12);
    if (!Number.isFinite(vatPercentOrRate) || vatPercentOrRate < 0 || vatPercentOrRate > 1) {
      throw httpError(400, "VAT rate must be between 0 and 1 (e.g. 0.12 for 12%).");
    }

    const existingExt = await getKv(KV_ORG_SETTINGS_EXT, {});
    const email = body.email !== undefined ? cleanString(body.email, 160) : existingExt.email || "";
    if (email && !isValidEmail(email)) {
      throw httpError(400, "Enter a valid organization email address.");
    }

    const ALLOWED_SESSION_TIMEOUTS = new Set([0, 5, 10, 15, 30, 60, 120]);
    const sessionTimeoutMinutes =
      body.session_timeout_minutes !== undefined
        ? Number(body.session_timeout_minutes)
        : Number(existingExt.session_timeout_minutes ?? 30);
    if (!Number.isInteger(sessionTimeoutMinutes) || !ALLOWED_SESSION_TIMEOUTS.has(sessionTimeoutMinutes)) {
      throw httpError(400, "Select a valid session timeout duration.");
    }

    const nextExt = {
      logo_url:
        body.logo_url !== undefined
          ? cleanString(body.logo_url || "", 1000) || null
          : existingExt.logo_url ?? null,
      email,
      contact_number:
        body.contact_number !== undefined
          ? cleanString(body.contact_number, 60)
          : existingExt.contact_number || "",
      address:
        body.address !== undefined ? cleanString(body.address, 400) : existingExt.address || "",
      location:
        body.location !== undefined ? cleanString(body.location, 200) : existingExt.location || "",
      currency_code: currencyCode,
      gcash_account_name:
        body.gcash_account_name !== undefined
          ? cleanString(body.gcash_account_name, 160)
          : existingExt.gcash_account_name || "",
      gcash_number:
        body.gcash_number !== undefined
          ? cleanString(body.gcash_number, 40)
          : existingExt.gcash_number || "",
      gcash_qr_url:
        body.gcash_qr_url !== undefined
          ? cleanString(body.gcash_qr_url || "", 1000) || null
          : existingExt.gcash_qr_url ?? null,
      session_timeout_minutes: sessionTimeoutMinutes,
    };

    const now = new Date().toISOString();
    unwrap(
      await supabaseAdmin
        .from("organization_settings")
        .update({
          organization_name: organizationName,
          currency_code: currencyCode,
          vat_rate: Number(vatPercentOrRate.toFixed(4)),
          updated_at: now,
          updated_by: req.user.id,
        })
        .eq("settings_id", existing.settings_id)
        .select()
        .single(),
      "Unable to save organization settings."
    );

    // Also try updating native extended columns if migration has been applied (ignore missing-column errors)
    await supabaseAdmin
      .from("organization_settings")
      .update(nextExt)
      .eq("settings_id", existing.settings_id)
      .then(() => {})
      .catch(() => {});

    await setKv(KV_ORG_SETTINGS_EXT, nextExt);

    const organization = await getMergedOrganizationSettings();
    return res.json({ organization });
  } catch (err) {
    return next(err);
  }
}
