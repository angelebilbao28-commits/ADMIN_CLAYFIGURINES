import crypto from "node:crypto";
import { PAYMENT_PROOF_BUCKET, supabaseAdmin } from "../config/supabase.js";
import { httpError } from "../middleware/auth.js";

const MAX_PROOF_SIZE = 5 * 1024 * 1024;
const ALLOWED_PROOF_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
let bucketEnsured = false;

export async function ensurePaymentProofBucket() {
  if (bucketEnsured) return;
  const { data: buckets, error } = await supabaseAdmin.storage.listBuckets();
  if (error) {
    throw httpError(500, `Unable to inspect storage buckets: ${error.message}`);
  }
  const exists = (buckets || []).some(
    (b) => b.id === PAYMENT_PROOF_BUCKET || b.name === PAYMENT_PROOF_BUCKET
  );
  if (!exists) {
    const { error: createErr } = await supabaseAdmin.storage.createBucket(PAYMENT_PROOF_BUCKET, {
      public: false,
      fileSizeLimit: MAX_PROOF_SIZE,
      allowedMimeTypes: ["image/jpeg", "image/png", "image/webp"],
    });
    if (createErr && !String(createErr.message || "").toLowerCase().includes("already exists")) {
      throw httpError(500, `Unable to create private payment-proofs bucket: ${createErr.message}`);
    }
  }
  bucketEnsured = true;
}

export async function uploadPaymentProofFile({ orderId, fileName, contentType, dataBase64 }) {
  const mime = String(contentType || "").trim().toLowerCase();
  if (!ALLOWED_PROOF_TYPES.has(mime)) {
    throw httpError(400, "Please upload a PNG, JPEG, or WebP payment proof image.");
  }

  const rawBase64 = String(dataBase64 || "").replace(/^data:[^;]+;base64,/, "").trim();
  if (!rawBase64) {
    throw httpError(400, "Payment proof image data is required.");
  }

  const buffer = Buffer.from(rawBase64, "base64");
  if (!buffer.length || buffer.length > MAX_PROOF_SIZE) {
    throw httpError(400, "Payment proof image must be 5 MB or smaller.");
  }

  await ensurePaymentProofBucket();

  const safeExt =
    String(fileName || "")
      .split(".")
      .pop()
      ?.toLowerCase()
      .replace(/[^a-z0-9]/g, "") || (mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg");
  const cleanName = String(fileName || `proof.${safeExt}`).replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
  const path = `orders/${orderId}/${Date.now()}-${crypto.randomUUID()}.${safeExt}`;

  const { error: uploadErr } = await supabaseAdmin.storage
    .from(PAYMENT_PROOF_BUCKET)
    .upload(path, buffer, { cacheControl: "3600", contentType: mime, upsert: false });

  if (uploadErr) {
    throw httpError(400, uploadErr.message || "Unable to upload payment proof.");
  }

  return { path, fileName: cleanName };
}

export async function createSignedProofUrl(filePath, expiresInSeconds = 300) {
  if (!filePath) return null;
  await ensurePaymentProofBucket();
  const { data, error } = await supabaseAdmin.storage
    .from(PAYMENT_PROOF_BUCKET)
    .createSignedUrl(filePath, expiresInSeconds);
  if (error) return null;
  return data?.signedUrl || null;
}

function isMissingRelation(error) {
  const msg = String(error?.message || "");
  return error?.code === "PGRST205" || msg.includes("Could not find the table");
}

export async function savePaymentRecord(record) {
  const payload = {
    order_id: record.orderId,
    user_id: record.userId,
    order_number: record.orderNumber,
    payment_method: record.paymentMethod,
    payment_reference: record.paymentReference || null,
    amount: Number(record.amount || 0),
    proof_file_path: record.proofFilePath || null,
    proof_file_name: record.proofFileName || null,
    status: record.status || "unverified",
    reviewed_by: record.reviewedBy || null,
    reviewed_at: record.reviewedAt || null,
    review_notes: record.reviewNotes || null,
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await supabaseAdmin
    .from("payment_records")
    .upsert(payload, { onConflict: "order_id" })
    .select()
    .maybeSingle();

  if (!error && data) {
    return data;
  }

  if (error && !isMissingRelation(error)) {
    throw httpError(500, error.message || "Unable to save payment record.");
  }

  // Fallback persistence inside private bucket metadata when payment_records table is not yet created
  await ensurePaymentProofBucket();
  const metaPath = `meta/${record.orderId}.json`;
  const { error: metaErr } = await supabaseAdmin.storage
    .from(PAYMENT_PROOF_BUCKET)
    .upload(metaPath, Buffer.from(JSON.stringify(payload), "utf8"), {
      contentType: "application/json",
      upsert: true,
    });
  if (metaErr) {
    throw httpError(500, metaErr.message || "Unable to save payment metadata.");
  }
  return payload;
}

export async function getPaymentRecord(orderId) {
  const { data, error } = await supabaseAdmin
    .from("payment_records")
    .select("*")
    .eq("order_id", orderId)
    .maybeSingle();

  if (!error) {
    return data || null;
  }
  if (!isMissingRelation(error)) {
    return null;
  }

  try {
    await ensurePaymentProofBucket();
    const { data: blob, error: dlErr } = await supabaseAdmin.storage
      .from(PAYMENT_PROOF_BUCKET)
      .download(`meta/${orderId}.json`);
    if (dlErr || !blob) return null;
    const text = await blob.text();
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export async function deletePaymentRecordArtifacts(orderId, proofPath) {
  const pathsToRemove = [`meta/${orderId}.json`];
  if (proofPath) pathsToRemove.push(proofPath);
  try {
    await supabaseAdmin.storage.from(PAYMENT_PROOF_BUCKET).remove(pathsToRemove);
  } catch {
    // Best-effort cleanup
  }
  try {
    await supabaseAdmin.from("payment_records").delete().eq("order_id", orderId);
  } catch {
    // Ignore if optional table doesn't exist
  }
}

export async function saveReceiptRecord(receipt) {
  try {
    const { error } = await supabaseAdmin
      .from("order_receipts")
      .upsert(
        {
          order_id: receipt.id,
          user_id: receipt.userId,
          receipt_number: receipt.receiptNumber,
          order_number: receipt.number,
          store_name: receipt.store?.name || "MiniLikha Clay Figurines",
          subtotal: receipt.subtotal,
          tax_amount: receipt.taxAmount,
          total_amount: receipt.total,
          payment_method: receipt.paymentMethod,
          payment_status: receipt.paymentStatus,
          receipt_snapshot: receipt,
        },
        { onConflict: "order_id" }
      );
    if (error && !isMissingRelation(error)) {
      console.warn("[Receipt snapshot warning]", error.message);
    }
  } catch {
    // Optional table may not exist yet
  }
}

export function buildReceiptPayload(mappedOrder, orgSettings = null, paymentRecord = null) {
  const vatRate = Number(orgSettings?.vat_rate ?? 0.12);
  const subtotal = Number(mappedOrder.subtotal || 0);
  const discount = Number(mappedOrder.discount || 0);
  const vatableAmount = Math.max(0, subtotal - discount);
  const taxAmount = Number(((vatableAmount * vatRate) / (1 + vatRate)).toFixed(2));

  return {
    ...mappedOrder,
    receiptNumber: `RCP-${mappedOrder.number}`,
    vatRate,
    taxAmount,
    pricesIncludeVat: orgSettings?.prices_include_vat ?? true,
    paymentStatus: String(paymentRecord?.status || mappedOrder.paymentStatus || "unverified"),
    paymentProof: paymentRecord
      ? {
          hasProof: Boolean(paymentRecord.proof_file_path),
          fileName: paymentRecord.proof_file_name || null,
          status: paymentRecord.status || mappedOrder.paymentStatus || "unverified",
          reviewedAt: paymentRecord.reviewed_at || null,
          reviewNotes: paymentRecord.review_notes || null,
        }
      : null,
    store: {
      name: orgSettings?.organization_name || "MiniLikha Clay Figurines",
      subtitle: "Clay Figurines — Handmade with Heart",
      thankYouNote: "Thank you for supporting our handmade pieces.",
    },
  };
}

const PAID_ONLINE_STATUSES = new Set([
  "pending_verification",
  "approved",
  "paid",
  "verified",
]);

export async function refundOnlineOrderPayment({
  order,
  actorId = null,
  reason = "Order cancelled",
}) {
  if (!order) return { refunded: false, amount: 0 };

  const method = String(order.payment_method || "").trim();
  if (!method || method.toLowerCase() === "cash on delivery") {
    return { refunded: false, amount: 0 };
  }

  const existingPayment = await getPaymentRecord(order.order_id);
  const currentPaymentStatus = String(
    existingPayment?.status || order.payment_status || "unverified"
  )
    .trim()
    .toLowerCase();

  if (currentPaymentStatus === "refunded") {
    return { refunded: true, amount: Number(order.total_amount || 0), alreadyRefunded: true };
  }

  const hasSubmittedProof =
    PAID_ONLINE_STATUSES.has(currentPaymentStatus) ||
    Boolean(existingPayment?.proof_file_path) ||
    Boolean(order.payment_reference);

  if (!hasSubmittedProof) {
    return { refunded: false, amount: 0 };
  }

  const now = new Date().toISOString();
  await savePaymentRecord({
    orderId: order.order_id,
    userId: order.user_id,
    orderNumber: order.order_number,
    paymentMethod: method,
    paymentReference: existingPayment?.payment_reference || order.payment_reference || null,
    amount: order.total_amount,
    proofFilePath: existingPayment?.proof_file_path || null,
    proofFileName: existingPayment?.proof_file_name || null,
    status: "refunded",
    reviewedBy: actorId || existingPayment?.reviewed_by || null,
    reviewedAt: now,
    reviewNotes: `Refunded automatically: ${reason}`,
  });

  await supabaseAdmin
    .from("orders")
    .update({ payment_status: "refunded", updated_at: now })
    .eq("order_id", order.order_id);

  return { refunded: true, amount: Number(order.total_amount || 0) };
}
