import { Router } from "express";
import { supabaseAdmin } from "../config/supabase.js";
import { loadStaffById, requireAuth } from "../middleware/auth.js";
import {
  attachLogisticsHistoryToOrders,
  getLogisticsHistory,
  recordLogisticsEvent,
} from "../services/logisticsHistory.js";
import {
  attachStatusHistoryToOrders,
  getOrderStatusHistory,
  recordOrderStatusHistory,
} from "../services/orderStatusHistory.js";
import {
  CUSTOMER_CANCELLABLE_STATUSES,
  DB_ORDER_STATUS_MAP,
  allocateOrderInventory,
  releaseOrderInventory,
} from "../services/orderWorkflow.js";
import {
  buildReceiptPayload,
  createSignedProofUrl,
  getPaymentRecord,
  savePaymentRecord,
  saveReceiptRecord,
  uploadPaymentProofFile,
} from "../services/paymentProofs.js";
import {
  calculateBulkDiscount,
  getShippingOption,
} from "../utils/pricing.js";
import {
  cleanString,
  generateOrderNumber,
  mapOrderRow,
  normalizeOrderNumberParam,
  validateOrderPayload,
} from "../utils/validation.js";

const router = Router();

// Short-lived deduplication stores in addition to DB (user_id, idempotency_key) index
const idempotencyCache = new Map();
const recentFingerprintCache = new Map();
const IDEMPOTENCY_TTL_MS = 10 * 60 * 1000;
const FINGERPRINT_TTL_MS = 10 * 1000;

function pruneCache(map) {
  const now = Date.now();
  for (const [k, entry] of map.entries()) {
    if (entry.expiresAt <= now) map.delete(k);
  }
}

// Every order endpoint requires an authenticated user
router.use(requireAuth);

// POST /api/orders — creates order + order_items, allocates stock atomically, records status history & receipt
router.post("/", async (req, res, next) => {
  try {
    pruneCache(idempotencyCache);
    pruneCache(recentFingerprintCache);

    const idempotencyKey = cleanString(
      req.body?.idempotencyKey || req.headers["x-idempotency-key"] || "",
      120
    );

    if (idempotencyKey) {
      const cached = idempotencyCache.get(`${req.user.id}:${idempotencyKey}`);
      const existingQuery = cached
        ? supabaseAdmin
            .from("orders")
            .select("*, order_items(*)")
            .eq("order_id", cached.orderId)
            .eq("user_id", req.user.id)
            .maybeSingle()
        : supabaseAdmin
            .from("orders")
            .select("*, order_items(*)")
            .eq("user_id", req.user.id)
            .eq("idempotency_key", idempotencyKey)
            .maybeSingle();

      const { data: existingOrder } = await existingQuery;
      if (existingOrder) {
        const statusHistory = await getOrderStatusHistory(existingOrder.order_id, existingOrder);
        return res.status(200).json({
          order: mapOrderRow({ ...existingOrder, statusHistory }),
          deduplicated: true,
        });
      }
    }

    const { errors, data: orderInput } = validateOrderPayload(req.body);
    if (errors.length > 0) {
      return res.status(400).json({ error: errors[0], details: errors });
    }

    const uniqueProductIds = [...new Set(orderInput.items.map((item) => item.productId))];

    const [productsResult, orgResult] = await Promise.all([
      supabaseAdmin
        .from("products")
        .select("product_id, category_id, product_name, price, is_available, stock_quantity")
        .in("product_id", uniqueProductIds),
      supabaseAdmin.from("organization_settings").select("*").limit(1).maybeSingle(),
    ]);

    if (productsResult.error) {
      return res.status(500).json({ error: productsResult.error.message || "Unable to verify products." });
    }

    const productMap = new Map(
      (productsResult.data || []).map((prod) => [String(prod.product_id), prod])
    );

    // Aggregate quantities per product across cart lines to prevent overselling via duplicate line items
    const requestedQtyByProduct = new Map();
    for (const item of orderInput.items) {
      requestedQtyByProduct.set(
        item.productId,
        (requestedQtyByProduct.get(item.productId) || 0) + item.quantity
      );
    }

    const verifiedItems = [];
    let subtotal = 0;

    for (const item of orderInput.items) {
      const dbProduct = productMap.get(item.productId);
      if (!dbProduct) {
        return res.status(400).json({
          error: `Product ${item.productId} could not be found. Please refresh your cart.`,
        });
      }

      const stockQty = Math.max(0, Number(dbProduct.stock_quantity ?? 0));
      if (stockQty <= 0) {
        return res.status(400).json({
          error: `"${dbProduct.product_name}" is currently out of stock.`,
        });
      }

      const totalRequested = requestedQtyByProduct.get(item.productId) || item.quantity;
      if (totalRequested > stockQty) {
        return res.status(400).json({
          error: `Only ${stockQty} unit(s) of "${dbProduct.product_name}" are currently in stock.`,
        });
      }

      const unitPrice = Number(dbProduct.price);
      if (!Number.isFinite(unitPrice) || unitPrice < 0) {
        return res.status(500).json({
          error: `Invalid catalog price for "${dbProduct.product_name}".`,
        });
      }

      subtotal += unitPrice * item.quantity;
      verifiedItems.push({
        product_id: String(dbProduct.product_id),
        product_name: String(dbProduct.product_name),
        unit_price: Number(unitPrice.toFixed(2)),
        quantity: item.quantity,
        customization: item.customization,
      });
    }

    subtotal = Number(subtotal.toFixed(2));
    const totalQuantity = verifiedItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
    const chosenShipping = getShippingOption(orderInput.shippingOption);
    const shipping = Number(chosenShipping.fee || 0);
    const discount = calculateBulkDiscount(subtotal, totalQuantity);
    const totalAmount = Number(Math.max(0, subtotal + shipping - discount).toFixed(2));

    // Prevent rapid accidental double-clicks producing identical orders within 10s
    const fingerprint = `${req.user.id}:${totalAmount}:${orderInput.paymentMethod}:${verifiedItems
      .map((i) => `${i.product_id}x${i.quantity}:${i.customization || ""}`)
      .sort()
      .join("|")}`;
    const recentDup = recentFingerprintCache.get(fingerprint);
    if (recentDup) {
      const { data: dupOrder } = await supabaseAdmin
        .from("orders")
        .select("*, order_items(*)")
        .eq("order_id", recentDup.orderId)
        .eq("user_id", req.user.id)
        .maybeSingle();
      if (dupOrder) {
        const statusHistory = await getOrderStatusHistory(dupOrder.order_id, dupOrder);
        return res.status(200).json({
          order: mapOrderRow({ ...dupOrder, statusHistory }),
          deduplicated: true,
        });
      }
    }

    // Insert order with retry on order_number collision
    let orderRow = null;
    let lastOrderError = null;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const orderNumber = generateOrderNumber();
      const insertPayload = {
        user_id: req.user.id,
        order_number: orderNumber,
        status: "Pending",
        payment_status: "unverified",
        customer_name: orderInput.customerName,
        customer_email: orderInput.customerEmail,
        customer_mobile: orderInput.customerMobile,
        delivery_address: orderInput.deliveryAddress,
        barangay: orderInput.barangay,
        city: orderInput.city,
        province: orderInput.province,
        postal_code: orderInput.postalCode,
        delivery_instructions: orderInput.deliveryInstructions,
        payment_method: orderInput.paymentMethod,
        payment_reference: orderInput.paymentReference,
        subtotal,
        shipping,
        discount,
        total_amount: totalAmount,
        shipping_option: chosenShipping.id,
        logistics_status: "Order Placed",
        ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
      };

      const { data, error } = await supabaseAdmin
        .from("orders")
        .insert(insertPayload)
        .select()
        .single();

      if (!error && data) {
        orderRow = data;
        break;
      }
      lastOrderError = error;

      // If duplicate idempotency_key raced, return existing order
      if (error?.code === "23505" && idempotencyKey) {
        const { data: racedOrder } = await supabaseAdmin
          .from("orders")
          .select("*, order_items(*)")
          .eq("user_id", req.user.id)
          .eq("idempotency_key", idempotencyKey)
          .maybeSingle();
        if (racedOrder) {
          const statusHistory = await getOrderStatusHistory(racedOrder.order_id, racedOrder);
          return res.status(200).json({
            order: mapOrderRow({ ...racedOrder, statusHistory }),
            deduplicated: true,
          });
        }
      }
      if (error?.code !== "23505") break;
    }

    if (!orderRow) {
      return res.status(500).json({
        error: lastOrderError?.message || "Unable to save your order. Please try again.",
      });
    }

    const { data: itemRows, error: itemsError } = await supabaseAdmin
      .from("order_items")
      .insert(
        verifiedItems.map((item) => ({
          order_id: orderRow.order_id,
          ...item,
        }))
      )
      .select();

    if (itemsError) {
      await supabaseAdmin.from("orders").delete().eq("order_id", orderRow.order_id);
      return res.status(500).json({
        error: itemsError.message || "Unable to save order items. Please try again.",
      });
    }

    // Reserve/deduct finished product inventory atomically on checkout
    try {
      await allocateOrderInventory({
        orderId: orderRow.order_id,
        orderNumber: orderRow.order_number,
        actorId: req.user.id,
      });
    } catch (allocErr) {
      await supabaseAdmin.from("order_items").delete().eq("order_id", orderRow.order_id);
      await supabaseAdmin.from("orders").delete().eq("order_id", orderRow.order_id);
      return res.status(allocErr?.status || 400).json({
        error: allocErr?.message || "Requested items are no longer available in stock.",
      });
    }

    // Cache for duplicate prevention
    if (idempotencyKey) {
      idempotencyCache.set(`${req.user.id}:${idempotencyKey}`, {
        orderId: orderRow.order_id,
        expiresAt: Date.now() + IDEMPOTENCY_TTL_MS,
      });
    }
    recentFingerprintCache.set(fingerprint, {
      orderId: orderRow.order_id,
      expiresAt: Date.now() + FINGERPRINT_TTL_MS,
    });

    // Ensure customer record exists in public.customers if user is not staff
    const { staff } = await loadStaffById(req.user.id);
    if (!staff) {
      await supabaseAdmin.from("customers").upsert(
        {
          id: req.user.id,
          full_name: orderInput.customerName,
          email: orderInput.customerEmail,
          phone_number: orderInput.customerMobile,
          role: "customer",
          account_status: "active",
        },
        { onConflict: "id" }
      );
    }

    await recordOrderStatusHistory({
      orderId: orderRow.order_id,
      previousStatus: null,
      newStatus: "Pending",
      updatedBy: req.user.id,
      updatedByRole: "customer",
      notes: "Order placed by customer",
      createdAt: orderRow.created_at,
    });
    await recordLogisticsEvent({
      orderId: orderRow.order_id,
      logisticsStatus: "Order Placed",
      shippingOption: orderRow.shipping_option || "Store pickup",
      trackingNumber: orderRow.tracking_number || "",
      notes:
        (orderRow.shipping_option || "Store pickup") === "Store pickup"
          ? "Order placed for Store pickup."
          : `Order placed for ${orderRow.shipping_option}.`,
      updatedBy: req.user.id,
      createdAt: orderRow.created_at,
    });
    const [statusHistory, logisticsHistory] = await Promise.all([
      getOrderStatusHistory(orderRow.order_id, orderRow),
      getLogisticsHistory(orderRow.order_id, orderRow),
    ]);

    const mapped = mapOrderRow({
      ...orderRow,
      order_items: itemRows || [],
      statusHistory,
      logisticsHistory,
    });

    // Create initial payment record (always unverified until Manager verifies)
    const paymentRecord = await savePaymentRecord({
      orderId: orderRow.order_id,
      userId: req.user.id,
      orderNumber: orderRow.order_number,
      paymentMethod: orderRow.payment_method,
      paymentReference: orderRow.payment_reference,
      amount: orderRow.total_amount,
      status: "unverified",
    });

    const orgSettings = orgResult.error ? null : orgResult.data;
    const receipt = buildReceiptPayload(mapped, orgSettings, paymentRecord);
    await saveReceiptRecord(receipt);

    return res.status(201).json({ order: mapped, receipt });
  } catch (err) {
    return next(err);
  }
});

// GET /api/orders — logged-in customer's own orders
router.get("/", async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from("orders")
      .select("*, order_items(*)")
      .eq("user_id", req.user.id)
      .order("created_at", { ascending: false });

    if (error) {
      return res.status(500).json({ error: error.message || "Unable to load your orders." });
    }

    const withHistory = await attachStatusHistoryToOrders(data || []);
    const withLogistics = await attachLogisticsHistoryToOrders(withHistory);
    return res.json({ orders: withLogistics.map(mapOrderRow) });
  } catch (err) {
    return next(err);
  }
});

// POST /api/orders/:orderNumber/cancel — customer cancels an eligible order & restores stock idempotently
router.post("/:orderNumber/cancel", async (req, res, next) => {
  try {
    const orderNumber = normalizeOrderNumberParam(req.params.orderNumber);
    if (!orderNumber) {
      return res.status(400).json({ error: "Invalid order number." });
    }

    const { data: orderRow, error: orderErr } = await supabaseAdmin
      .from("orders")
      .select("*, order_items(*)")
      .eq("user_id", req.user.id)
      .eq("order_number", orderNumber)
      .maybeSingle();

    if (orderErr) {
      return res.status(500).json({ error: orderErr.message || "Unable to load order." });
    }
    if (!orderRow) {
      return res.status(404).json({ error: "Order not found for this account." });
    }

    const canonicalStatus =
      DB_ORDER_STATUS_MAP.get(String(orderRow.status || "").trim().toLowerCase()) || orderRow.status;

    // Idempotent repeat cancel: never restore inventory twice
    if (canonicalStatus === "Cancelled") {
      const statusHistory = await getOrderStatusHistory(orderRow.order_id, orderRow);
      return res.status(200).json({
        order: mapOrderRow({ ...orderRow, statusHistory }),
        alreadyCancelled: true,
        restoredUnits: 0,
        message: "This order has already been cancelled.",
      });
    }

    if (!CUSTOMER_CANCELLABLE_STATUSES.has(canonicalStatus)) {
      return res.status(400).json({
        error: `Orders with status '${canonicalStatus}' can no longer be cancelled.`,
      });
    }

    const reason = cleanString(req.body?.reason || "", 300) || "Cancelled by customer";
    const { restoredUnits } = await releaseOrderInventory({
      orderId: orderRow.order_id,
      orderNumber: orderRow.order_number,
      actorId: req.user.id,
    });

    const now = new Date().toISOString();
    const { data: updatedRow, error: updErr } = await supabaseAdmin
      .from("orders")
      .update({
        status: "Cancelled",
        updated_at: now,
      })
      .eq("order_id", orderRow.order_id)
      .eq("user_id", req.user.id)
      .select("*, order_items(*)")
      .single();

    if (updErr) {
      return res.status(500).json({ error: updErr.message || "Unable to cancel order." });
    }

    await recordOrderStatusHistory({
      orderId: orderRow.order_id,
      previousStatus: canonicalStatus,
      newStatus: "Cancelled",
      updatedBy: req.user.id,
      updatedByRole: "customer",
      notes: reason,
      createdAt: now,
    });

    const statusHistory = await getOrderStatusHistory(orderRow.order_id, updatedRow);
    const mapped = mapOrderRow({ ...updatedRow, statusHistory });

    return res.json({
      order: mapped,
      restoredUnits,
      message: "Order cancelled successfully.",
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/orders/:orderNumber/payment-proof — customer uploads proof of payment image (stays pending_verification)
router.post("/:orderNumber/payment-proof", async (req, res, next) => {
  try {
    const orderNumber = normalizeOrderNumberParam(req.params.orderNumber);
    if (!orderNumber) {
      return res.status(400).json({ error: "Invalid order number." });
    }

    const { data: orderRow, error: orderErr } = await supabaseAdmin
      .from("orders")
      .select("*, order_items(*)")
      .eq("user_id", req.user.id)
      .eq("order_number", orderNumber)
      .maybeSingle();

    if (orderErr) {
      return res.status(500).json({ error: orderErr.message || "Unable to load order." });
    }
    if (!orderRow) {
      return res.status(404).json({ error: "Order not found for this account." });
    }
    if (orderRow.payment_method === "Cash on Delivery") {
      return res.status(400).json({ error: "Proof of payment is only required for online payment methods." });
    }
    if (String(orderRow.status).toLowerCase() === "cancelled") {
      return res.status(400).json({ error: "Cannot submit payment proof for a cancelled order." });
    }

    const uploaded = await uploadPaymentProofFile({
      orderId: orderRow.order_id,
      fileName: req.body?.fileName,
      contentType: req.body?.contentType,
      dataBase64: req.body?.dataBase64,
    });

    const nextReference =
      cleanString(req.body?.paymentReference || "", 120) || orderRow.payment_reference || null;

    // Never auto-mark as paid; Manager verification is required
    const { data: updatedOrder, error: updateErr } = await supabaseAdmin
      .from("orders")
      .update({
        payment_status: "pending_verification",
        payment_reference: nextReference,
        updated_at: new Date().toISOString(),
      })
      .eq("order_id", orderRow.order_id)
      .eq("user_id", req.user.id)
      .select("*, order_items(*)")
      .single();

    if (updateErr) {
      return res.status(500).json({ error: updateErr.message || "Unable to update order payment status." });
    }

    const payment = await savePaymentRecord({
      orderId: orderRow.order_id,
      userId: req.user.id,
      orderNumber: orderRow.order_number,
      paymentMethod: orderRow.payment_method,
      paymentReference: nextReference,
      amount: orderRow.total_amount,
      proofFilePath: uploaded.path,
      proofFileName: uploaded.fileName,
      status: "pending_verification",
      reviewedBy: null,
      reviewedAt: null,
      reviewNotes: null,
    });

    const signedUrl = await createSignedProofUrl(uploaded.path, 300);
    const statusHistory = await getOrderStatusHistory(orderRow.order_id, updatedOrder);

    return res.status(201).json({
      order: mapOrderRow({ ...updatedOrder, statusHistory }),
      payment: {
        status: payment.status,
        fileName: payment.proof_file_name,
        paymentReference: payment.payment_reference,
      },
      signedUrl,
      message: "Proof of payment uploaded. Awaiting manager verification.",
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/orders/:orderNumber/payment-proof — customer views their own order's payment proof (signed URL)
router.get("/:orderNumber/payment-proof", async (req, res, next) => {
  try {
    const orderNumber = normalizeOrderNumberParam(req.params.orderNumber);
    if (!orderNumber) {
      return res.status(400).json({ error: "Invalid order number." });
    }

    const { data: orderRow, error } = await supabaseAdmin
      .from("orders")
      .select("order_id, order_number, payment_method, payment_reference, payment_status, total_amount")
      .eq("user_id", req.user.id)
      .eq("order_number", orderNumber)
      .maybeSingle();

    if (error) {
      return res.status(500).json({ error: error.message || "Unable to load payment record." });
    }
    if (!orderRow) {
      return res.status(404).json({ error: "Order not found for this account." });
    }

    const payment = await getPaymentRecord(orderRow.order_id);
    const signedUrl = payment?.proof_file_path
      ? await createSignedProofUrl(payment.proof_file_path, 300)
      : null;

    return res.json({
      payment: payment
        ? {
            status: payment.status || orderRow.payment_status || "unverified",
            paymentMethod: payment.payment_method || orderRow.payment_method,
            paymentReference: payment.payment_reference || orderRow.payment_reference || "",
            fileName: payment.proof_file_name || null,
            reviewedAt: payment.reviewed_at || null,
            reviewNotes: payment.review_notes || null,
          }
        : {
            status: orderRow.payment_status || "unverified",
            paymentMethod: orderRow.payment_method,
            paymentReference: orderRow.payment_reference || "",
            fileName: null,
            reviewedAt: null,
            reviewNotes: null,
          },
      signedUrl,
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/orders/:orderNumber/receipt — customer's own order receipt
router.get("/:orderNumber/receipt", async (req, res, next) => {
  try {
    const orderNumber = normalizeOrderNumberParam(req.params.orderNumber);
    if (!orderNumber) {
      return res.status(400).json({ error: "Invalid order number." });
    }

    const [{ data, error }, { data: org }] = await Promise.all([
      supabaseAdmin
        .from("orders")
        .select("*, order_items(*)")
        .eq("user_id", req.user.id)
        .eq("order_number", orderNumber)
        .maybeSingle(),
      supabaseAdmin.from("organization_settings").select("*").limit(1).maybeSingle(),
    ]);

    if (error) {
      return res.status(500).json({ error: error.message || "Unable to load receipt." });
    }
    if (!data) {
      return res.status(404).json({ error: "Receipt not found for this account." });
    }

    const [paymentRecord, statusHistory] = await Promise.all([
      getPaymentRecord(data.order_id),
      getOrderStatusHistory(data.order_id, data),
    ]);
    const mapped = mapOrderRow({ ...data, statusHistory });
    const receipt = buildReceiptPayload(mapped, org, paymentRecord);
    await saveReceiptRecord(receipt);

    return res.json({ receipt });
  } catch (err) {
    return next(err);
  }
});

// GET /api/orders/:orderNumber — single order belonging to the logged-in customer
router.get("/:orderNumber", async (req, res, next) => {
  try {
    const orderNumber = normalizeOrderNumberParam(req.params.orderNumber);
    if (!orderNumber) {
      return res.status(400).json({ error: "Invalid order number." });
    }

    const { data, error } = await supabaseAdmin
      .from("orders")
      .select("*, order_items(*)")
      .eq("user_id", req.user.id)
      .eq("order_number", orderNumber)
      .maybeSingle();

    if (error) {
      return res.status(500).json({ error: error.message || "Unable to load order." });
    }
    if (!data) {
      return res.status(404).json({ error: "Order not found." });
    }

    const [statusHistory, logisticsHistory] = await Promise.all([
      getOrderStatusHistory(data.order_id, data),
      getLogisticsHistory(data.order_id, data),
    ]);
    return res.json({ order: mapOrderRow({ ...data, statusHistory, logisticsHistory }) });
  } catch (err) {
    return next(err);
  }
});

export default router;
