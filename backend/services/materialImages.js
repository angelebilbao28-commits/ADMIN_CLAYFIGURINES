import crypto from "node:crypto";
import { MATERIAL_IMAGE_BUCKET, supabaseAdmin } from "../config/supabase.js";
import { httpError } from "../middleware/auth.js";

const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
let bucketEnsured = false;

export async function ensureMaterialImageBucket() {
  if (bucketEnsured) return;
  const { data: buckets, error } = await supabaseAdmin.storage.listBuckets();
  if (error) {
    throw httpError(500, `Unable to inspect storage buckets: ${error.message}`);
  }
  const exists = (buckets || []).some(
    (b) => b.id === MATERIAL_IMAGE_BUCKET || b.name === MATERIAL_IMAGE_BUCKET
  );
  if (!exists) {
    const { error: createErr } = await supabaseAdmin.storage.createBucket(MATERIAL_IMAGE_BUCKET, {
      public: true,
      fileSizeLimit: MAX_IMAGE_SIZE,
      allowedMimeTypes: ["image/jpeg", "image/png", "image/webp"],
    });
    if (createErr && !String(createErr.message || "").toLowerCase().includes("already exists")) {
      throw httpError(500, `Unable to create material-images bucket: ${createErr.message}`);
    }
  }
  bucketEnsured = true;
}

export function materialStoragePathFromUrl(url) {
  if (!url || typeof url !== "string") return null;
  const marker = `/storage/v1/object/public/${MATERIAL_IMAGE_BUCKET}/`;
  const index = url.indexOf(marker);
  return index < 0 ? null : decodeURIComponent(url.slice(index + marker.length));
}

export async function uploadMaterialImageFile({ materialId, fileName, contentType, dataBase64 }) {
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
    throw httpError(400, "Material images must be 5 MB or smaller.");
  }

  await ensureMaterialImageBucket();

  const safeExt =
    String(fileName || "")
      .split(".")
      .pop()
      ?.toLowerCase()
      .replace(/[^a-z0-9]/g, "") || (mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg");

  const folderId = String(materialId || "temp").trim();
  const path = `materials/${folderId}/${Date.now()}-${crypto.randomUUID()}.${safeExt}`;

  const { error: uploadErr } = await supabaseAdmin.storage
    .from(MATERIAL_IMAGE_BUCKET)
    .upload(path, buffer, { cacheControl: "3600", contentType: mime, upsert: false });

  if (uploadErr) {
    throw httpError(400, uploadErr.message || "Unable to upload material image.");
  }

  const { data: pub } = supabaseAdmin.storage.from(MATERIAL_IMAGE_BUCKET).getPublicUrl(path);
  return { path, url: pub.publicUrl };
}

export async function removeMaterialImages(materialId, specificUrl = null) {
  try {
    await ensureMaterialImageBucket();
    if (specificUrl) {
      const specificPath = materialStoragePathFromUrl(specificUrl);
      if (specificPath) {
        await supabaseAdmin.storage.from(MATERIAL_IMAGE_BUCKET).remove([specificPath]);
        return;
      }
    }
    const { data: files } = await supabaseAdmin.storage
      .from(MATERIAL_IMAGE_BUCKET)
      .list(`materials/${materialId}`, { limit: 50 });
    const paths = (files || []).map((f) => `materials/${materialId}/${f.name}`);
    if (paths.length) {
      await supabaseAdmin.storage.from(MATERIAL_IMAGE_BUCKET).remove(paths);
    }
  } catch {
    // Best-effort cleanup
  }
}

export async function attachMaterialImages(materials) {
  const list = Array.isArray(materials) ? materials : [];
  if (!list.length) return list;

  // If every material already has image_url column value from DB, return directly
  if (list.every((m) => Boolean(m.image_url))) {
    return list;
  }

  try {
    await ensureMaterialImageBucket();
    const enriched = await Promise.all(
      list.map(async (material) => {
        if (material.image_url) return material;
        const { data: files } = await supabaseAdmin.storage
          .from(MATERIAL_IMAGE_BUCKET)
          .list(`materials/${material.material_id}`, {
            limit: 10,
            sortBy: { column: "name", order: "desc" },
          });
        const latest = (files || []).find((f) => f.name && !f.name.startsWith("."));
        if (!latest) return { ...material, image_url: null };
        const path = `materials/${material.material_id}/${latest.name}`;
        const { data: pub } = supabaseAdmin.storage.from(MATERIAL_IMAGE_BUCKET).getPublicUrl(path);
        return { ...material, image_url: pub.publicUrl };
      })
    );
    return enriched;
  } catch {
    return list.map((m) => ({ ...m, image_url: m.image_url ?? null }));
  }
}
