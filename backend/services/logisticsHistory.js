import crypto from "node:crypto";
import { supabaseAdmin } from "../config/supabase.js";

function kvKey(orderId) {
  return `order_logistics_history:${orderId}`;
}

function mapEvent(row) {
  return {
    eventId: String(row.eventId || row.event_id || crypto.randomUUID()),
    orderId: String(row.orderId || row.order_id || ""),
    logisticsStatus: String(row.logisticsStatus || row.logistics_status || "Order Placed"),
    shippingOption: String(row.shippingOption || row.shipping_option || "Store pickup"),
    trackingNumber: row.trackingNumber || row.tracking_number ? String(row.trackingNumber || row.tracking_number) : "",
    notes: row.notes ? String(row.notes) : "",
    updatedBy: row.updatedBy ? String(row.updatedBy) : null,
    createdAt: String(row.createdAt || row.created_at || new Date().toISOString()),
  };
}

export async function recordLogisticsEvent({
  orderId,
  logisticsStatus,
  shippingOption = "Store pickup",
  trackingNumber = "",
  notes = "",
  updatedBy = null,
  createdAt = new Date().toISOString(),
}) {
  if (!orderId || !logisticsStatus) return null;

  const { data } = await supabaseAdmin
    .from("kv_store_ec4a37cf")
    .select("value")
    .eq("key", kvKey(orderId))
    .maybeSingle();

  const existing = Array.isArray(data?.value) ? data.value : [];
  const entry = {
    eventId: crypto.randomUUID(),
    orderId,
    logisticsStatus,
    shippingOption,
    trackingNumber: trackingNumber || "",
    notes: notes || "",
    updatedBy,
    createdAt,
  };

  const next = [...existing, entry];
  const { error } = await supabaseAdmin
    .from("kv_store_ec4a37cf")
    .upsert({ key: kvKey(orderId), value: next }, { onConflict: "key" });

  if (error) {
    console.warn("[LogisticsHistory write warning]", error.message);
  }
  return mapEvent(entry);
}

function synthesizeHistory(order) {
  if (!order) return [];
  const option = String(order.shipping_option || "Store pickup");
  const tracking = String(order.tracking_number || "");
  const current = String(order.logistics_status || "Order Placed");
  const createdAt = String(order.created_at || new Date().toISOString());
  const updatedAt = String(order.updated_at || createdAt);

  const events = [
    mapEvent({
      eventId: `placed-${order.order_id}`,
      orderId: order.order_id,
      logisticsStatus: "Order Placed",
      shippingOption: option,
      trackingNumber: tracking,
      notes: option === "Store pickup" ? "Order received for store pickup." : `Order received for ${option}.`,
      createdAt,
    }),
  ];

  if (current !== "Order Placed") {
    events.push(
      mapEvent({
        eventId: `current-${order.order_id}`,
        orderId: order.order_id,
        logisticsStatus: current,
        shippingOption: option,
        trackingNumber: tracking,
        notes: order.courier_notes || `Shipment status: ${current}`,
        createdAt: updatedAt,
      })
    );
  }

  return events.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function getLogisticsHistory(orderId, orderRow = null) {
  if (!orderId) return [];
  const { data, error } = await supabaseAdmin
    .from("kv_store_ec4a37cf")
    .select("value")
    .eq("key", kvKey(orderId))
    .maybeSingle();

  if (!error && Array.isArray(data?.value) && data.value.length > 0) {
    return data.value
      .map(mapEvent)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  return synthesizeHistory(orderRow);
}

export async function attachLogisticsHistoryToOrders(orders) {
  const list = Array.isArray(orders) ? orders : [];
  if (list.length === 0) return [];

  const keys = list.map((o) => kvKey(o.order_id));
  const byKey = new Map();

  for (let i = 0; i < keys.length; i += 200) {
    const chunk = keys.slice(i, i + 200);
    const { data, error } = await supabaseAdmin
      .from("kv_store_ec4a37cf")
      .select("key, value")
      .in("key", chunk);
    if (!error && Array.isArray(data)) {
      for (const row of data) {
        if (Array.isArray(row.value)) {
          byKey.set(row.key, row.value.map(mapEvent));
        }
      }
    }
  }

  return list.map((order) => {
    const found = byKey.get(kvKey(order.order_id));
    const history =
      found && found.length > 0
        ? [...found].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        : synthesizeHistory(order);
    return {
      ...order,
      logistics_history: history,
      logisticsHistory: history,
    };
  });
}
