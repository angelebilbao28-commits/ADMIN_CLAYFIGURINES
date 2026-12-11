import { supabaseAdmin } from "../config/supabase.js";
import { httpError } from "../middleware/auth.js";

export const DB_ORDER_STATUS_MAP = new Map([
  ["pending", "Pending"],
  ["confirmed", "Confirmed"],
  ["processing", "Processing"],
  ["shipped", "Shipped"],
  ["ready for delivery", "Shipped"],
  ["delivered", "Delivered"],
  ["completed", "Delivered"],
  ["cancelled", "Cancelled"],
]);

export const ALLOWED_ORDER_TRANSITIONS = new Map([
  ["Pending", new Set(["Confirmed", "Cancelled"])],
  ["Confirmed", new Set(["Processing", "Cancelled"])],
  ["Processing", new Set(["Shipped", "Cancelled"])],
  ["Shipped", new Set(["Delivered", "Cancelled"])],
]);

export const CUSTOMER_CANCELLABLE_STATUSES = new Set(["Pending", "Confirmed", "Processing"]);

export async function tryLogInventoryTransaction(row) {
  const { error } = await supabaseAdmin.from("inventory_transactions").insert(row);
  if (error) {
    const msg = String(error.message || "");
    if (
      error.code === "42P01" ||
      error.code === "PGRST205" ||
      msg.includes("inventory_transactions")
    ) {
      return { logged: false, reason: "table_removed" };
    }
    if (row.material_id === null) {
      return { logged: false, reason: error.message || error.code || "material_required" };
    }
    throw httpError(400, error.message || "Unable to log inventory transaction.");
  }
  return { logged: true };
}

export function deriveProductAvailability(stockQuantity, requestedAvailable = true) {
  const qty = Math.max(0, Number(stockQuantity ?? 0));
  if (qty <= 0) return false;
  return Boolean(requestedAvailable);
}

export async function allocateOrderInventory({
  orderId,
  orderNumber,
  actorId = null,
  allowLegacyUnstocked = false,
}) {
  const { data: items, error: itemsErr } = await supabaseAdmin
    .from("order_items")
    .select("order_item_id, product_id, product_name, quantity")
    .eq("order_id", orderId);

  if (itemsErr) {
    throw httpError(500, itemsErr.message || "Unable to load order items for inventory allocation.");
  }

  const { data: existingAllocations, error: allocErr } = await supabaseAdmin
    .from("order_inventory_allocations")
    .select("order_item_id, released_at")
    .eq("order_id", orderId);

  if (allocErr) {
    throw httpError(500, allocErr.message || "Unable to inspect order stock allocations.");
  }

  const existingAllocMap = new Map(
    (existingAllocations || []).map((a) => [a.order_item_id, a])
  );
  const newlyAllocated = [];

  try {
    for (const item of items || []) {
      const priorAlloc = existingAllocMap.get(item.order_item_id);
      if (priorAlloc && priorAlloc.released_at === null) continue;

      const qty = Number(item.quantity || 0);
      if (qty <= 0) continue;

      let updated = false;
      let skippedLegacy = false;
      let finalPrev = 0;
      let finalNext = 0;

      // Optimistic concurrency guard so simultaneous orders cannot oversell
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const { data: product, error: prodErr } = await supabaseAdmin
          .from("products")
          .select("product_id, product_name, stock_quantity, is_available")
          .eq("product_id", item.product_id)
          .maybeSingle();

        if (prodErr) {
          throw httpError(500, prodErr.message || "Unable to verify product stock.");
        }
        if (!product) {
          if (allowLegacyUnstocked) {
            skippedLegacy = true;
            break;
          }
          throw httpError(404, `Product not found for ${item.product_name}.`);
        }

        const prevQty = Number(product.stock_quantity || 0);
        const nextQty = prevQty - qty;
        if (nextQty < 0) {
          if (allowLegacyUnstocked) {
            skippedLegacy = true;
            break;
          }
          throw httpError(
            400,
            `"${product.product_name}" does not have enough stock (${prevQty} available, ${qty} requested).`
          );
        }

        const { data: prodUpdated, error: updErr } = await supabaseAdmin
          .from("products")
          .update({
            stock_quantity: nextQty,
            is_available: nextQty > 0 ? Boolean(product.is_available) : false,
            updated_at: new Date().toISOString(),
          })
          .eq("product_id", item.product_id)
          .eq("stock_quantity", prevQty)
          .select("product_id, stock_quantity")
          .maybeSingle();

        if (updErr) {
          throw httpError(500, updErr.message || "Unable to deduct product stock.");
        }
        if (prodUpdated) {
          updated = true;
          finalPrev = prevQty;
          finalNext = nextQty;
          break;
        }
      }

      if (skippedLegacy) continue;

      if (!updated) {
        throw httpError(
          409,
          `Stock for "${item.product_name}" changed while processing your request. Please try again.`
        );
      }

      let allocWriteErr = null;
      if (priorAlloc) {
        const { error: relErr } = await supabaseAdmin
          .from("order_inventory_allocations")
          .update({
            released_at: null,
            quantity: qty,
            actor_id: actorId,
          })
          .eq("order_item_id", item.order_item_id);
        allocWriteErr = relErr;
      } else {
        const { error: insErr } = await supabaseAdmin.from("order_inventory_allocations").insert({
          order_item_id: item.order_item_id,
          order_id: orderId,
          product_id: item.product_id,
          quantity: qty,
          actor_id: actorId,
        });
        allocWriteErr = insErr;
      }

      if (allocWriteErr) {
        // Roll back the stock deduction just performed for this item
        await supabaseAdmin
          .from("products")
          .update({
            stock_quantity: finalPrev,
            is_available: finalPrev > 0,
            updated_at: new Date().toISOString(),
          })
          .eq("product_id", item.product_id);
        throw httpError(500, allocWriteErr.message || "Unable to record order inventory allocation.");
      }

      newlyAllocated.push({
        orderItemId: item.order_item_id,
        productId: item.product_id,
        qty,
      });

      await tryLogInventoryTransaction({
        transaction_type: "Stock Out",
        quantity: qty,
        product_id: item.product_id,
        material_id: null,
        notes: `Reserved for order ${orderNumber || orderId}`,
        previous_quantity: finalPrev,
        new_quantity: finalNext,
        actor_id: actorId,
      });
    }
  } catch (err) {
    // Compensate any allocations made in this batch if a later item failed
    for (const done of newlyAllocated) {
      await releaseSingleAllocation(done.orderItemId, orderNumber || orderId, actorId);
    }
    throw err;
  }

  return { allocatedCount: newlyAllocated.length };
}

async function releaseSingleAllocation(orderItemId, orderRef, actorId = null) {
  const now = new Date().toISOString();
  // Atomic claim: only one concurrent cancel can flip released_at from NULL to timestamp
  const { data: claimed, error: claimErr } = await supabaseAdmin
    .from("order_inventory_allocations")
    .update({ released_at: now })
    .eq("order_item_id", orderItemId)
    .is("released_at", null)
    .select()
    .maybeSingle();

  if (claimErr) {
    throw httpError(500, claimErr.message || "Unable to release order inventory allocation.");
  }
  if (!claimed) {
    return 0;
  }

  const { data: product, error: prodErr } = await supabaseAdmin
    .from("products")
    .select("product_id, stock_quantity")
    .eq("product_id", claimed.product_id)
    .maybeSingle();

  if (prodErr || !product) {
    return 0;
  }

  const prevQty = Number(product.stock_quantity || 0);
  const qty = Number(claimed.quantity || 0);
  const nextQty = prevQty + qty;

  const { error: updErr } = await supabaseAdmin
    .from("products")
    .update({
      stock_quantity: nextQty,
      is_available: nextQty > 0,
      updated_at: now,
    })
    .eq("product_id", claimed.product_id);

  if (updErr) {
    // Revert allocation release claim if stock update failed
    await supabaseAdmin
      .from("order_inventory_allocations")
      .update({ released_at: null })
      .eq("order_item_id", orderItemId);
    throw httpError(500, updErr.message || "Unable to restore product stock.");
  }

  await tryLogInventoryTransaction({
    transaction_type: "Stock In",
    quantity: qty,
    product_id: claimed.product_id,
    material_id: null,
    notes: `Restored from cancelled order ${orderRef}`,
    previous_quantity: prevQty,
    new_quantity: nextQty,
    actor_id: actorId,
  });

  return qty;
}

export async function releaseOrderInventory({ orderId, orderNumber, actorId = null }) {
  const { data: allocations, error: allocErr } = await supabaseAdmin
    .from("order_inventory_allocations")
    .select("order_item_id")
    .eq("order_id", orderId)
    .is("released_at", null);

  if (allocErr) {
    throw httpError(500, allocErr.message || "Unable to inspect order stock allocations.");
  }

  let restoredCount = 0;
  let restoredUnits = 0;

  for (const alloc of allocations || []) {
    const qty = await releaseSingleAllocation(alloc.order_item_id, orderNumber || orderId, actorId);
    if (qty > 0) {
      restoredCount += 1;
      restoredUnits += qty;
    }
  }

  return { restoredCount, restoredUnits };
}
