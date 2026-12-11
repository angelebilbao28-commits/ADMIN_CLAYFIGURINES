import crypto from "node:crypto";
import { supabaseAdmin } from "../config/supabase.js";

function isMissingRelation(error) {
  const msg = String(error?.message || "");
  return error?.code === "PGRST205" || error?.code === "42P01" || msg.includes("Could not find the table");
}

function kvKey(orderId) {
  return `order_status_history:${orderId}`;
}

function mapHistoryEntry(row) {
  return {
    historyId: String(row.history_id || row.id || ""),
    orderId: String(row.order_id || ""),
    previousStatus: row.previous_status ? String(row.previous_status) : null,
    newStatus: String(row.new_status || ""),
    updatedBy: row.updated_by ? String(row.updated_by) : null,
    updatedByRole: row.updated_by_role ? String(row.updated_by_role) : null,
    notes: row.notes ? String(row.notes) : null,
    createdAt: String(row.created_at || new Date().toISOString()),
  };
}

async function readFallbackHistory(orderId) {
  const { data, error } = await supabaseAdmin
    .from("kv_store_ec4a37cf")
    .select("value")
    .eq("key", kvKey(orderId))
    .maybeSingle();
  if (error || !data?.value) return [];
  return Array.isArray(data.value) ? data.value : [];
}

async function writeFallbackHistory(orderId, entries) {
  const { error } = await supabaseAdmin
    .from("kv_store_ec4a37cf")
    .upsert({ key: kvKey(orderId), value: entries }, { onConflict: "key" });
  if (error) {
    console.warn("[OrderStatusHistory kv fallback warning]", error.message);
  }
}

export async function recordOrderStatusHistory({
  orderId,
  previousStatus = null,
  newStatus,
  updatedBy = null,
  updatedByRole = null,
  notes = null,
  createdAt = new Date().toISOString(),
}) {
  if (!orderId || !newStatus) return null;

  const row = {
    history_id: crypto.randomUUID(),
    order_id: orderId,
    previous_status: previousStatus,
    new_status: newStatus,
    updated_by: updatedBy,
    updated_by_role: updatedByRole,
    notes,
    created_at: createdAt,
  };

  const { data, error } = await supabaseAdmin
    .from("order_status_history")
    .insert(row)
    .select()
    .maybeSingle();

  if (!error && data) {
    return mapHistoryEntry(data);
  }

  if (error && !isMissingRelation(error)) {
    console.warn("[OrderStatusHistory insert warning]", error.message);
  }

  const existing = await readFallbackHistory(orderId);
  const next = [...existing, row];
  await writeFallbackHistory(orderId, next);
  return mapHistoryEntry(row);
}

function ensurePlacedEntry(order, entries) {
  const mapped = (entries || []).map(mapHistoryEntry);
  if (mapped.length > 0) {
    return mapped.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  }
  if (!order) return [];

  const synthetic = [
    {
      historyId: `placed-${order.order_id}`,
      orderId: String(order.order_id),
      previousStatus: null,
      newStatus: "Pending",
      updatedBy: order.user_id ? String(order.user_id) : null,
      updatedByRole: "customer",
      notes: "Order placed",
      createdAt: String(order.created_at),
    },
  ];
  const current = String(order.status || "Pending");
  if (current.toLowerCase() !== "pending" && order.updated_at) {
    synthetic.push({
      historyId: `current-${order.order_id}`,
      orderId: String(order.order_id),
      previousStatus: "Pending",
      newStatus: current,
      updatedBy: null,
      updatedByRole: null,
      notes: null,
      createdAt: String(order.updated_at),
    });
  }
  return synthetic;
}

export async function getOrderStatusHistory(orderId, fallbackOrder = null) {
  const { data, error } = await supabaseAdmin
    .from("order_status_history")
    .select("*")
    .eq("order_id", orderId)
    .order("created_at", { ascending: true });

  if (!error && Array.isArray(data)) {
    return ensurePlacedEntry(fallbackOrder, data);
  }

  const fallbackEntries = await readFallbackHistory(orderId);
  return ensurePlacedEntry(fallbackOrder, fallbackEntries);
}

export async function attachStatusHistoryToOrders(orders) {
  if (!Array.isArray(orders) || orders.length === 0) return [];
  const orderIds = orders.map((o) => o.order_id).filter(Boolean);

  const { data, error } = await supabaseAdmin
    .from("order_status_history")
    .select("*")
    .in("order_id", orderIds)
    .order("created_at", { ascending: true });

  if (!error && Array.isArray(data)) {
    const grouped = new Map();
    for (const row of data) {
      const list = grouped.get(row.order_id) || [];
      list.push(row);
      grouped.set(row.order_id, list);
    }
    return orders.map((order) => {
      const history = ensurePlacedEntry(order, grouped.get(order.order_id) || []);
      return { ...order, status_history: history, statusHistory: history };
    });
  }

  // Batch fetch fallback history from kv_store_ec4a37cf in one query
  const keys = orderIds.map(kvKey);
  const { data: kvRows } = await supabaseAdmin
    .from("kv_store_ec4a37cf")
    .select("key, value")
    .in("key", keys);
  const kvMap = new Map((kvRows || []).map((r) => [r.key, Array.isArray(r.value) ? r.value : []]));

  return orders.map((order) => {
    const history = ensurePlacedEntry(order, kvMap.get(kvKey(order.order_id)) || []);
    return { ...order, status_history: history, statusHistory: history };
  });
}
