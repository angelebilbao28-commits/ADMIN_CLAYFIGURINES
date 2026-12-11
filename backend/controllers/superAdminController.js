import { fetchAllRows, mapStaffMember, supabaseAdmin } from "../config/supabase.js";
import { httpError } from "../middleware/auth.js";
import { attachMaterialImages } from "../services/materialImages.js";
import { attachStatusHistoryToOrders } from "../services/orderStatusHistory.js";
import { createSignedProofUrl, getPaymentRecord } from "../services/paymentProofs.js";
import { cleanString, isValidUuid } from "../utils/validation.js";

function unwrap({ data, error }, fallbackMessage = "Database operation failed.") {
  if (error) {
    throw httpError(400, error.message || fallbackMessage);
  }
  return data;
}

export async function getSuperAdminOverview(_req, res, next) {
  try {
    const [
      orgSettingsRes,
      orgsRes,
      productsRes,
      categoriesRes,
      materialsRes,
      ordersRes,
      itemsRes,
      customersRes,
      staffRes,
      paymentsRes,
      authUsersRes,
    ] = await Promise.all([
      supabaseAdmin.from("organization_settings").select("*").order("updated_at", { ascending: false }),
      supabaseAdmin.from("organizations").select("*").order("created_at", { ascending: true }),
      supabaseAdmin.from("products").select("*").order("product_name"),
      supabaseAdmin.from("categories").select("*").order("category_name"),
      supabaseAdmin.from("raw_materials").select("*").order("material_name"),
      fetchAllRows(() => supabaseAdmin.from("orders").select("*").order("created_at", { ascending: false })),
      fetchAllRows(() => supabaseAdmin.from("order_items").select("*")),
      fetchAllRows(() => supabaseAdmin.from("customers").select("*").order("created_at", { ascending: false })),
      supabaseAdmin.from("staff").select("*").order("created_at"),
      fetchAllRows(() => supabaseAdmin.from("payment_records").select("*")),
      supabaseAdmin.auth.admin.listUsers({ perPage: 200 }),
    ]);

    const orgSettings = orgSettingsRes.error ? [] : orgSettingsRes.data || [];
    const orgTableRows = orgsRes.error ? [] : orgsRes.data || [];
    const products = unwrap(productsRes, "Unable to load products.").map((p) => {
      const qty = Math.max(0, Number(p.stock_quantity ?? 0));
      const available = qty > 0 && Boolean(p.is_available);
      return {
        ...p,
        stock_quantity: qty,
        is_available: available,
        availability_status:
          qty <= 0
            ? "Out of Stock"
            : !available
              ? "Unavailable"
              : qty <= Number(p.low_stock_threshold ?? 5)
                ? "Low Stock"
                : "Available",
      };
    });
    const categories = unwrap(categoriesRes, "Unable to load categories.");
    const rawMaterials = await attachMaterialImages(
      unwrap(materialsRes, "Unable to load raw materials.")
    );
    const rawOrders = unwrap(ordersRes, "Unable to load orders.");
    const ordersWithHistory = await attachStatusHistoryToOrders(rawOrders);
    const orderItems = unwrap(itemsRes, "Unable to load order items.");
    const customers = unwrap(customersRes, "Unable to load customers.");
    const paymentRecords = paymentsRes.error ? [] : paymentsRes.data || [];
    const paymentByOrderId = new Map(paymentRecords.map((p) => [p.order_id, p]));

    const userMap = new Map((authUsersRes?.data?.users || []).map((u) => [u.id, u]));
    const staff = unwrap(staffRes, "Unable to load staff.").map((row) =>
      mapStaffMember(row, userMap.get(row.staff_id) || null)
    );

    const enrichedOrders = ordersWithHistory.map((order) => ({
      ...order,
      payment_record: paymentByOrderId.get(order.order_id) || null,
    }));

    const primarySettings = orgSettings[0] || null;
    const organizations =
      orgTableRows.length > 0
        ? orgTableRows.map((org) => ({
            ...org,
            currency_code: primarySettings?.currency_code || "PHP",
            vat_rate: Number(primarySettings?.vat_rate ?? 0.12),
            prices_include_vat: primarySettings?.prices_include_vat ?? true,
          }))
        : primarySettings
          ? [
              {
                organization_id: primarySettings.settings_id,
                settings_id: primarySettings.settings_id,
                organization_name: primarySettings.organization_name || "Clay Figurines",
                slug: "clay-figurines",
                parent_system: "MINILIKHA",
                status: "Active",
                currency_code: primarySettings.currency_code || "PHP",
                vat_rate: Number(primarySettings.vat_rate ?? 0.12),
                prices_include_vat: primarySettings.prices_include_vat ?? true,
                updated_at: primarySettings.updated_at,
              },
            ]
          : [];

    return res.json({
      parent_system: "MINILIKHA",
      organizations,
      organization_settings: orgSettings,
      products,
      categories,
      raw_materials: rawMaterials,
      orders: enrichedOrders,
      order_items: orderItems,
      customers,
      staff,
      inventory_transactions: [],
      payment_records: paymentRecords,
    });
  } catch (err) {
    return next(err);
  }
}

export async function getSuperAdminOrderPaymentProof(req, res, next) {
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
      payment: payment || null,
      signedUrl,
    });
  } catch (err) {
    return next(err);
  }
}

export async function updateSuperAdminOrganization(req, res, next) {
  try {
    const id = req.params.id;
    if (!isValidUuid(id)) {
      throw httpError(400, "Invalid organization ID.");
    }
    const organizationName = cleanString(req.body?.organization_name || "", 160);
    if (!organizationName) {
      throw httpError(400, "Organization name is required.");
    }

    const { data: settingsRow } = await supabaseAdmin
      .from("organization_settings")
      .select("settings_id")
      .eq("settings_id", id)
      .maybeSingle();

    const targetSettingsId = settingsRow?.settings_id;
    let updatedOrg = null;
    if (targetSettingsId) {
      updatedOrg = unwrap(
        await supabaseAdmin
          .from("organization_settings")
          .update({
            organization_name: organizationName,
            updated_at: new Date().toISOString(),
            updated_by: req.user.id,
          })
          .eq("settings_id", targetSettingsId)
          .select()
          .single(),
        "Unable to update organization settings."
      );
    }

    // Best-effort update on optional public.organizations table if present
    await supabaseAdmin
      .from("organizations")
      .update({ organization_name: organizationName, updated_at: new Date().toISOString() })
      .eq("organization_id", id);

    return res.json({ organization: updatedOrg || { organization_id: id, organization_name: organizationName } });
  } catch (err) {
    return next(err);
  }
}
