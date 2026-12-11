import crypto from "node:crypto";
import { supabaseAdmin } from "../config/supabase.js";
import { httpError } from "../middleware/auth.js";

const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const ensuredBuckets = new Set();

export async function ensurePublicBucket(bucketName) {
  if (ensuredBuckets.has(bucketName)) return;
  const { data: buckets, error } = await supabaseAdmin.storage.listBuckets();
  if (error) {
    throw httpError(500, `Unable to inspect storage buckets: ${error.message}`);
  }
  const existing = (buckets || []).find((b) => b.id === bucketName || b.name === bucketName);
  if (!existing) {
    const { error: createErr } = await supabaseAdmin.storage.createBucket(bucketName, {
      public: true,
      fileSizeLimit: MAX_IMAGE_SIZE,
      allowedMimeTypes: ["image/jpeg", "image/png", "image/webp"],
    });
    if (createErr && !String(createErr.message || "").toLowerCase().includes("already exists")) {
      throw httpError(500, `Unable to create ${bucketName} storage bucket: ${createErr.message}`);
    }
  }
  ensuredBuckets.add(bucketName);
}

export async function uploadPublicImage({
  bucket,
  folder = "uploads",
  fileName,
  contentType,
  dataBase64,
}) {
  const mime = String(contentType || "").trim().toLowerCase();
  if (!ALLOWED_IMAGE_TYPES.has(mime)) {
    throw httpError(400, "Please upload a PNG, JPEG, or WebP image.");
  }

  const rawBase64 = String(dataBase64 || "").replace(/^data:[^;]+;base64,/, "").trim();
  if (!rawBase64) {
    throw httpError(400, "Image data is required.");
  }

  const buffer = Buffer.from(rawBase64, "base64");
  if (!buffer.length || buffer.length > MAX_IMAGE_SIZE) {
    throw httpError(400, "Image must be 5 MB or smaller.");
  }

  await ensurePublicBucket(bucket);

  const safeExt =
    String(fileName || "")
      .split(".")
      .pop()
      ?.toLowerCase()
      .replace(/[^a-z0-9]/g, "") || (mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg");
  const cleanFolder = String(folder || "uploads").replace(/[^a-zA-Z0-9/_-]/g, "");
  const path = `${cleanFolder}/${Date.now()}-${crypto.randomUUID()}.${safeExt}`;

  const { error: uploadErr } = await supabaseAdmin.storage
    .from(bucket)
    .upload(path, buffer, { cacheControl: "3600", contentType: mime, upsert: false });

  if (uploadErr) {
    throw httpError(400, uploadErr.message || "Unable to upload image.");
  }

  const { data: pub } = supabaseAdmin.storage.from(bucket).getPublicUrl(path);
  return { path, url: pub.publicUrl };
}

export function publicStoragePathFromUrl(bucket, url) {
  if (!url || typeof url !== "string") return null;
  const marker = `/storage/v1/object/public/${bucket}/`;
  const idx = url.indexOf(marker);
  return idx < 0 ? null : decodeURIComponent(url.slice(idx + marker.length));
}
