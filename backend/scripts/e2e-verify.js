import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  AVATAR_BUCKET,
  MATERIAL_IMAGE_BUCKET,
  ORG_ASSETS_BUCKET,
  PAYMENT_PROOF_BUCKET,
  PRODUCT_IMAGE_BUCKET,
  supabaseAdmin,
} from "../config/supabase.js";
import { getKv, setKv } from "../services/kvMeta.js";

const BASE = `http://localhost:${process.env.PORT || 3001}`;
const results = [];

function record(name, detail = "") {
  results.push({ name, status: "PASS", detail });
  console.log(`PASS | ${name}${detail ? ` — ${detail}` : ""}`);
}

async function req(path, { method = "GET", body, token, base = BASE } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { status: res.status, data: json };
}

const cleanup = {
  userIds: [],
  orderIds: [],
  productIds: [],
  categoryIds: [],
  materialIds: [],
  supplierIds: [],
  productStoragePaths: [],
  materialStoragePaths: [],
  proofStoragePaths: [],
  avatarPaths: [],
  orgAssetPaths: [],
  savedNewArrivalMap: null,
  savedMaterialMeta: null,
  savedStaffMeta: null,
  savedOrgExt: null,
  savedOrgRow: null,
};

async function runCleanup() {
  if (cleanup.savedOrgRow) {
    await supabaseAdmin
      .from("organization_settings")
      .update({
        organization_name: cleanup.savedOrgRow.organization_name,
        currency_code: cleanup.savedOrgRow.currency_code,
        vat_rate: cleanup.savedOrgRow.vat_rate,
      })
      .eq("settings_id", cleanup.savedOrgRow.settings_id);
  }
  if (cleanup.savedOrgExt !== null) {
    await setKv("organization_settings_ext", cleanup.savedOrgExt);
  }
  if (cleanup.savedNewArrivalMap !== null) {
    await setKv("product_new_arrivals", cleanup.savedNewArrivalMap);
  }
  if (cleanup.savedMaterialMeta !== null) {
    await setKv("raw_material_meta", cleanup.savedMaterialMeta);
  }
  if (cleanup.savedStaffMeta !== null) {
    await setKv("staff_meta", cleanup.savedStaffMeta);
  }

  if (cleanup.supplierIds.length) {
    const existingSuppliers = await getKv("suppliers_registry", []);
    if (Array.isArray(existingSuppliers)) {
      await setKv(
        "suppliers_registry",
        existingSuppliers.filter((s) => !cleanup.supplierIds.includes(s.supplier_id))
      );
    }
    try {
      await supabaseAdmin.from("suppliers").delete().in("supplier_id", cleanup.supplierIds);
    } catch {
      // Ignore if suppliers table has not been created yet
    }
  }

  if (cleanup.orderIds.length) {
    for (const oid of cleanup.orderIds) {
      await supabaseAdmin.storage
        .from(PAYMENT_PROOF_BUCKET)
        .remove([`meta/${oid}.json`, `history/${oid}.json`]);
    }
    if (cleanup.proofStoragePaths.length) {
      await supabaseAdmin.storage
        .from(PAYMENT_PROOF_BUCKET)
        .remove(cleanup.proofStoragePaths);
    }
    const kvKeys = cleanup.orderIds.map((oid) => `order_status_history:${oid}`);
    await supabaseAdmin.from("kv_store_ec4a37cf").delete().in("key", kvKeys);
    await supabaseAdmin.from("order_receipts").delete().in("order_id", cleanup.orderIds);
    await supabaseAdmin.from("payment_records").delete().in("order_id", cleanup.orderIds);
    await supabaseAdmin.from("order_inventory_allocations").delete().in("order_id", cleanup.orderIds);
    await supabaseAdmin.from("order_items").delete().in("order_id", cleanup.orderIds);
    await supabaseAdmin.from("orders").delete().in("order_id", cleanup.orderIds);
  }
  if (cleanup.productIds.length) {
    try {
      await supabaseAdmin.from("inventory_transactions").delete().in("product_id", cleanup.productIds);
    } catch {}
    await supabaseAdmin.from("products").delete().in("product_id", cleanup.productIds);
  }
  if (cleanup.categoryIds.length) {
    await supabaseAdmin.from("categories").delete().in("category_id", cleanup.categoryIds);
  }
  if (cleanup.materialIds.length) {
    try {
      await supabaseAdmin.from("inventory_transactions").delete().in("material_id", cleanup.materialIds);
    } catch {}
    await supabaseAdmin.from("raw_materials").delete().in("material_id", cleanup.materialIds);
  }
  if (cleanup.productStoragePaths.length) {
    await supabaseAdmin.storage.from(PRODUCT_IMAGE_BUCKET).remove(cleanup.productStoragePaths);
  }
  if (cleanup.materialStoragePaths.length) {
    await supabaseAdmin.storage.from(MATERIAL_IMAGE_BUCKET).remove(cleanup.materialStoragePaths);
  }
  if (cleanup.avatarPaths.length) {
    await supabaseAdmin.storage.from(AVATAR_BUCKET).remove(cleanup.avatarPaths);
  }
  if (cleanup.orgAssetPaths.length) {
    await supabaseAdmin.storage.from(ORG_ASSETS_BUCKET).remove(cleanup.orgAssetPaths);
  }
  for (const uid of cleanup.userIds) {
    await supabaseAdmin.from("customers").delete().eq("id", uid);
    await supabaseAdmin.from("staff").delete().eq("staff_id", uid);
    await supabaseAdmin.auth.admin.deleteUser(uid);
  }
}

try {
  // Snapshot shared kv keys so E2E leaves zero residue
  cleanup.savedNewArrivalMap = await getKv("product_new_arrivals", null);
  cleanup.savedMaterialMeta = await getKv("raw_material_meta", {});
  cleanup.savedStaffMeta = await getKv("staff_meta", {});
  cleanup.savedOrgExt = await getKv("organization_settings_ext", {});
  const { data: orgInit } = await supabaseAdmin.from("organization_settings").select("*").limit(1).maybeSingle();
  cleanup.savedOrgRow = orgInit || null;

  // 1. Health, Public settings & PSGC cascading Philippine locations
  const health = await req("/api/health");
  assert.equal(health.status, 200);
  const dbHealth = await req("/api/health/db");
  assert.equal(dbHealth.status, 200);
  const pubSettings = await req("/api/settings/public");
  assert.equal(pubSettings.status, 200);
  assert.ok(pubSettings.data.organizationName);
  assert.ok(pubSettings.data.currencyCode);

  const provRes = await req("/api/locations/provinces");
  assert.equal(provRes.status, 200);
  assert.ok(provRes.data.provinces.length >= 80);
  const negros = provRes.data.provinces.find((p) => p.name.toLowerCase().includes("negros occidental"));
  assert.ok(negros, "Negros Occidental should exist in PSGC provinces");

  const citiesRes = await req(`/api/locations/provinces/${negros.code}/cities`);
  assert.equal(citiesRes.status, 200);
  const bacolod = citiesRes.data.cities.find((c) => c.name.toLowerCase().includes("bacolod"));
  assert.ok(bacolod, "City of Bacolod should exist under Negros Occidental");

  const brgyRes = await req(`/api/locations/cities/${bacolod.code}/barangays`);
  assert.equal(brgyRes.status, 200);
  assert.ok(brgyRes.data.barangays.length >= 20);

  const ncrCities = await req("/api/locations/provinces/NCR/cities");
  assert.equal(ncrCities.status, 200);
  assert.equal(ncrCities.data.cities.length, 17);
  record("1. Health, Settings & PSA PSGC cascading Philippines API", `${provRes.data.provinces.length} provinces, NCR 17 LGUs`);

  // 2. Customer Auth, Profile Edit, Avatar Upload & Strict RBAC
  const stamp = Date.now();
  const custAEmail = `e2e.custA.${stamp}@example.com`;
  const custBEmail = `e2e.custB.${stamp}@example.com`;
  const custPass = "TestPass123!";
  const tinyPngBase64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";

  const sA = await req("/api/auth/signup", {
    method: "POST",
    body: {
      firstName: "Elena",
      lastName: "Rivera",
      email: custAEmail,
      mobile: "+639171111111",
      password: custPass,
      savedAddress: {
        province: negros.name,
        provinceCode: negros.code,
        city: bacolod.name,
        cityCode: bacolod.code,
        barangay: brgyRes.data.barangays[0].name,
        houseLotNumber: "Lot 12 Blk 4",
        street: "Lacson Street",
        postalCode: "6100",
        deliveryInstructions: "Near park",
      },
    },
  });
  assert.equal(sA.status, 201, JSON.stringify(sA.data));
  const custAId = sA.data.user.id;
  cleanup.userIds.push(custAId);
  if (sA.data.needsEmailConfirmation) {
    await supabaseAdmin.auth.admin.updateUserById(custAId, { email_confirm: true });
  }

  const sB = await req("/api/auth/signup", {
    method: "POST",
    body: { firstName: "Marco", lastName: "Cruz", email: custBEmail, mobile: "+639172222222", password: custPass },
  });
  assert.equal(sB.status, 201);
  cleanup.userIds.push(sB.data.user.id);
  if (sB.data.needsEmailConfirmation) {
    await supabaseAdmin.auth.admin.updateUserById(sB.data.user.id, { email_confirm: true });
  }

  const loginA = await req("/api/auth/login", { method: "POST", body: { email: custAEmail, password: custPass } });
  assert.equal(loginA.status, 200);
  const tokenA = loginA.data.session.accessToken;

  const loginB = await req("/api/auth/login", { method: "POST", body: { email: custBEmail, password: custPass } });
  assert.equal(loginB.status, 200);
  const tokenB = loginB.data.session.accessToken;

  const avatarRes = await req("/api/auth/avatar", {
    method: "POST",
    token: tokenA,
    body: { fileName: "avatar.png", contentType: "image/png", dataBase64: tinyPngBase64 },
  });
  assert.equal(avatarRes.status, 201, JSON.stringify(avatarRes.data));
  cleanup.avatarPaths.push(avatarRes.data.path);
  assert.equal((await fetch(avatarRes.data.url)).status, 200);

  const updA = await req("/api/auth/me", {
    method: "PUT",
    token: tokenA,
    body: {
      firstName: "Elena Marie",
      lastName: "Rivera",
      mobile: "+639189990001",
      birthday: "1998-05-14",
      paymentPreference: "GCash",
      savedAddress: {
        province: negros.name,
        provinceCode: negros.code,
        city: bacolod.name,
        cityCode: bacolod.code,
        barangay: brgyRes.data.barangays[1].name,
        houseLotNumber: "Unit 5B",
        street: "Burgos Ave",
        postalCode: "6100",
        deliveryInstructions: "Call upon arrival",
      },
    },
  });
  assert.equal(updA.status, 200);
  assert.equal(updA.data.user.firstName, "Elena Marie");
  assert.equal(updA.data.user.birthday, "1998-05-14");
  assert.equal(updA.data.user.avatarUrl, avatarRes.data.url);
  assert.equal(updA.data.user.savedAddress.province, negros.name);
  assert.equal(updA.data.user.savedAddress.city, bacolod.name);
  assert.equal(updA.data.user.savedAddress.houseLotNumber, "Unit 5B");

  // Reject deprecated payment methods cleanly
  assert.equal(
    (await req("/api/auth/me", { method: "PUT", token: tokenA, body: { paymentPreference: "Maya" } })).status,
    400
  );

  // Google OAuth URL check
  const googleRes = await req("/api/auth/google?redirectTo=http://localhost:5173");
  assert.equal(googleRes.status, 200);
  assert.ok(googleRes.data.url.includes("provider=google"));

  // Existing Manager verification (no password changes) + Temp Manager + Temp Super Admin
  const mgrEmail = `e2e.mgr.${stamp}@example.com`;
  const mgrPass = "MgrPass123!";
  const { data: mgrCreated } = await supabaseAdmin.auth.admin.createUser({
    email: mgrEmail,
    password: mgrPass,
    email_confirm: true,
    user_metadata: { full_name: "E2E Manager", mobile: "+639170001111" },
  });
  cleanup.userIds.push(mgrCreated.user.id);
  await supabaseAdmin.from("staff").insert({
    staff_id: mgrCreated.user.id,
    position: "Manager",
    employment_status: "Active",
  });
  const mgrLogin = await req("/api/admin/auth/login", { method: "POST", body: { email: mgrEmail, password: mgrPass } });
  assert.equal(mgrLogin.status, 200);
  const mgrToken = mgrLogin.data.session.accessToken;

  const saEmail = `e2e.sa.${stamp}@example.com`;
  const saPass = "SuperPass123!";
  const { data: saCreated } = await supabaseAdmin.auth.admin.createUser({
    email: saEmail,
    password: saPass,
    email_confirm: true,
    app_metadata: { role: "super_admin" },
    user_metadata: { full_name: "E2E Super Admin" },
  });
  cleanup.userIds.push(saCreated.user.id);
  const saLogin = await req("/api/super-admin/auth/login", { method: "POST", body: { email: saEmail, password: saPass } });
  assert.equal(saLogin.status, 200);
  const saToken = saLogin.data.session.accessToken;

  assert.equal((await req("/api/admin/dashboard", { token: tokenA })).status, 403);
  assert.equal((await req("/api/super-admin/overview", { token: tokenA })).status, 403);
  assert.equal((await req("/api/super-admin/overview", { token: mgrToken })).status, 403);
  record("2. Customer Profile/Avatar, Google OAuth & RBAC isolation verified");

  // 3. Staff Management CRUD: Add Staff, Edit, Date Hired, Deactivate & Reactivate
  const staffCreate = await req("/api/admin/staff", {
    method: "POST",
    token: mgrToken,
    body: {
      full_name: "E2E Artisan Staff",
      position: "Employee",
      email: `e2e.staff.${stamp}@example.com`,
      contact_number: "+639178889999",
      date_hired: "2024-06-15",
      employment_status: "Active",
      password: "StaffPass123!",
    },
  });
  assert.equal(staffCreate.status, 201, JSON.stringify(staffCreate.data));
  const staffId = staffCreate.data.profile.id;
  cleanup.userIds.push(staffId);
  assert.equal(staffCreate.data.profile.date_hired, "2024-06-15");
  const { data: dbStaffRow } = await supabaseAdmin
    .from("staff")
    .select("staff_id, full_name, email, phone_number, position, employment_status")
    .eq("staff_id", staffId)
    .single();
  assert.equal(dbStaffRow.full_name, "E2E Artisan Staff");
  assert.equal(dbStaffRow.email, `e2e.staff.${stamp}@example.com`);
  assert.equal(dbStaffRow.phone_number, "+639178889999");

  const staffDeact = await req(`/api/admin/staff/${staffId}/status`, {
    method: "PATCH",
    token: mgrToken,
    body: { employment_status: "Inactive" },
  });
  assert.equal(staffDeact.status, 200);
  assert.equal(staffDeact.data.profile.employment_status, "Inactive");

  const staffAct = await req(`/api/admin/staff/${staffId}/status`, {
    method: "PATCH",
    token: mgrToken,
    body: { employment_status: "Active" },
  });
  assert.equal(staffAct.status, 200);
  assert.equal(staffAct.data.profile.employment_status, "Active");
  record("3. Staff Management Add, Date Hired, Activate/Deactivate verified");

  // 4. Suppliers CRUD + Raw Material Supplier Link & Photo
  const supCreate = await req("/api/admin/suppliers", {
    method: "POST",
    token: mgrToken,
    body: {
      supplier_name: `E2E Clay Supply ${stamp}`,
      contact_person: "Juan Dela Cruz",
      contact_number: "+639175551234",
      email: "supply@example.ph",
      company: "Negros Craft Co.",
      complete_address: "Bacolod City, Negros Occidental",
      materials_supplied: "Polymer Clay, Gloss Varnish",
      payment_terms: "Net 15",
      status: "Active",
      notes: "Priority local vendor",
    },
  });
  assert.equal(supCreate.status, 201, JSON.stringify(supCreate.data));
  const testSupId = supCreate.data.supplier.supplier_id;
  cleanup.supplierIds.push(testSupId);

  const supToggle = await req(`/api/admin/suppliers/${testSupId}/status`, {
    method: "PATCH",
    token: mgrToken,
    body: { status: "Inactive" },
  });
  assert.equal(supToggle.data.supplier.status, "Inactive");
  await req(`/api/admin/suppliers/${testSupId}/status`, {
    method: "PATCH",
    token: mgrToken,
    body: { status: "Active" },
  });

  const tempMatId = crypto.randomUUID();
  const matImgRes = await req("/api/admin/raw-materials/upload-image", {
    method: "POST",
    token: mgrToken,
    body: { materialId: tempMatId, fileName: "clay.png", contentType: "image/png", dataBase64: tinyPngBase64 },
  });
  assert.equal(matImgRes.status, 201);
  cleanup.materialStoragePaths.push(matImgRes.data.path);

  const matCreate = await req("/api/admin/raw-materials", {
    method: "POST",
    token: mgrToken,
    body: {
      material_id: tempMatId,
      material_name: `E2E Polymer Clay ${stamp}`,
      material_category: "Clay",
      description: "Soft bake clay blocks",
      unit_of_measure: "kg",
      minimum_stock_level: 3,
      cost_per_unit: 120,
      quantity_available: 12,
      supplier_id: testSupId,
      image_url: matImgRes.data.url,
    },
  });
  assert.equal(matCreate.status, 201);
  cleanup.materialIds.push(tempMatId);
  assert.equal(matCreate.data.material.supplier_id, testSupId);
  assert.equal(matCreate.data.material.supplier_name, `E2E Clay Supply ${stamp}`);
  assert.equal(matCreate.data.material.description, "Soft bake clay blocks");
  assert.equal(matCreate.data.material.image_url, matImgRes.data.url);
  record("4. Suppliers CRUD & Raw Material photo + supplier linkage verified");

  // 5. Products, Images, Stock (25/5/1/0) & New Arrivals Sync
  const catCreate = await req("/api/admin/categories", {
    method: "POST",
    token: mgrToken,
    body: { category_name: `E2E Cat ${stamp}`, description: "Temp cat", is_active: true },
  });
  assert.equal(catCreate.status, 201);
  const testCatId = catCreate.data.category.category_id;
  cleanup.categoryIds.push(testCatId);

  const imgRes = await req("/api/admin/products/upload-image", {
    method: "POST",
    token: mgrToken,
    body: { fileName: "prod.png", contentType: "image/png", dataBase64: tinyPngBase64 },
  });
  assert.equal(imgRes.status, 201);
  cleanup.productStoragePaths.push(imgRes.data.path);

  const prodCreate = await req("/api/admin/products", {
    method: "POST",
    token: mgrToken,
    body: {
      product_name: `E2E Clay Bear ${stamp}`,
      sku: `ML-E2E-${stamp}`,
      category_id: testCatId,
      description: "E2E test figurine",
      price: 499,
      stock_quantity: 10,
      low_stock_threshold: 2,
      is_available: true,
      is_new_arrival: true,
      image_url: imgRes.data.url,
    },
  });
  assert.equal(prodCreate.status, 201);
  const testProdId = prodCreate.data.product.product_id;
  cleanup.productIds.push(testProdId);
  assert.equal(prodCreate.data.product.is_new_arrival, true);

  const newArrivalsRes = await req("/api/products?newArrivals=true");
  assert.equal(newArrivalsRes.status, 200);
  assert.ok(newArrivalsRes.data.products.some((p) => p.id === testProdId));
  assert.ok(newArrivalsRes.data.products.every((p) => p.isNewArrival === true));
  record("5. Products, stock accuracy & Storefront New Arrivals filter verified");

  // 6. Organization Settings: Currency switch (PHP -> USD), Logo & GCash QR upload -> public settings sync
  const logoUp = await req("/api/admin/settings/upload-asset", {
    method: "POST",
    token: mgrToken,
    body: { type: "logo", fileName: "logo.png", contentType: "image/png", dataBase64: tinyPngBase64 },
  });
  assert.equal(logoUp.status, 201);
  cleanup.orgAssetPaths.push(logoUp.data.path);

  const qrUp = await req("/api/admin/settings/upload-asset", {
    method: "POST",
    token: mgrToken,
    body: { type: "gcash_qr", fileName: "qr.png", contentType: "image/png", dataBase64: tinyPngBase64 },
  });
  assert.equal(qrUp.status, 201);
  cleanup.orgAssetPaths.push(qrUp.data.path);

  const orgSave = await req("/api/admin/settings/organization", {
    method: "PUT",
    token: mgrToken,
    body: {
      organization_name: cleanup.savedOrgRow.organization_name,
      email: "studio@minilikha.ph",
      contact_number: "+639171112222",
      address: "Lacson St",
      location: "Bacolod City, Negros Occidental",
      currency_code: "USD",
      vat_rate: 0.12,
      logo_url: logoUp.data.url,
      gcash_account_name: "Angele Marie Bilbao",
      gcash_number: "09171112222",
      gcash_qr_url: qrUp.data.url,
    },
  });
  assert.equal(orgSave.status, 200);

  const pubAfter = await req("/api/settings/public");
  assert.equal(pubAfter.data.currencyCode, "USD");
  assert.equal(pubAfter.data.logoUrl, logoUp.data.url);
  assert.equal(pubAfter.data.gcashQrUrl, qrUp.data.url);
  assert.equal(pubAfter.data.gcashNumber, "09171112222");
  record("6. Organization Settings, Currency sync, Logo & GCash QR Storage upload verified");

  // 7. Checkout: Enforce GCash & COD Only (reject Maya/Card/Bank), Deduct Stock (10->8), Proof, Receipt, Tracking & Cancel (8->6->8)
  const invalidPayOrder = await req("/api/orders", {
    method: "POST",
    token: tokenA,
    body: {
      customerName: "Elena Marie Rivera",
      customerEmail: custAEmail,
      customerMobile: "+639189990001",
      houseLotNumber: "Unit 5B",
      street: "Burgos Ave",
      barangay: brgyRes.data.barangays[1].name,
      city: bacolod.name,
      province: negros.name,
      postalCode: "6100",
      paymentMethod: "Maya",
      paymentReference: "MAYA-123",
      items: [{ productId: testProdId, quantity: 1 }],
    },
  });
  assert.equal(invalidPayOrder.status, 400);

  const gcashOrderPayload = {
    idempotencyKey: crypto.randomUUID(),
    customerName: "Elena Marie Rivera",
    customerEmail: custAEmail,
    customerMobile: "+639189990001",
    houseLotNumber: "Unit 5B",
    street: "Burgos Ave",
    barangay: brgyRes.data.barangays[1].name,
    city: bacolod.name,
    province: negros.name,
    postalCode: "6100",
    paymentMethod: "GCash",
    paymentReference: "GCASH-REF-999",
    items: [{ productId: testProdId, quantity: 2 }],
  };
  const o1 = await req("/api/orders", { method: "POST", token: tokenA, body: gcashOrderPayload });
  assert.equal(o1.status, 201, JSON.stringify(o1.data));
  cleanup.orderIds.push(o1.data.order.id);
  assert.equal((await req("/api/products")).data.products.find((p) => p.id === testProdId).stockQuantity, 8);

  const codOrder = await req("/api/orders", {
    method: "POST",
    token: tokenA,
    body: {
      ...gcashOrderPayload,
      idempotencyKey: crypto.randomUUID(),
      paymentMethod: "Cash on Delivery",
      paymentReference: "",
      items: [{ productId: testProdId, quantity: 2 }],
    },
  });
  assert.equal(codOrder.status, 201);
  cleanup.orderIds.push(codOrder.data.order.id);
  assert.equal((await req("/api/products")).data.products.find((p) => p.id === testProdId).stockQuantity, 6);

  const cancelCod = await req(`/api/orders/${codOrder.data.order.number}/cancel`, {
    method: "POST",
    token: tokenA,
  });
  assert.equal(cancelCod.status, 200);
  assert.equal(cancelCod.data.restoredUnits, 2);
  assert.equal((await req("/api/products")).data.products.find((p) => p.id === testProdId).stockQuantity, 8);
  assert.equal(
    (await req(`/api/orders/${codOrder.data.order.number}/cancel`, { method: "POST", token: tokenA })).data.restoredUnits,
    0
  );
  assert.equal((await req("/api/products")).data.products.find((p) => p.id === testProdId).stockQuantity, 8);

  // Payment proof privacy & approval + 5 stage tracking
  const proofRes = await req(`/api/orders/${o1.data.order.number}/payment-proof`, {
    method: "POST",
    token: tokenA,
    body: { fileName: "proof.png", contentType: "image/png", dataBase64: tinyPngBase64, paymentReference: "GCASH-REF-999" },
  });
  assert.equal(proofRes.status, 201);
  const { data: listedProofFiles } = await supabaseAdmin.storage.from(PAYMENT_PROOF_BUCKET).list(`orders/${o1.data.order.id}`);
  for (const f of listedProofFiles || []) cleanup.proofStoragePaths.push(`orders/${o1.data.order.id}/${f.name}`);
  assert.equal((await req(`/api/orders/${o1.data.order.number}`, { token: tokenB })).status, 404);

  await req(`/api/admin/orders/${o1.data.order.id}/payment-status`, { method: "PATCH", token: mgrToken, body: { decision: "approved" } });
  for (const st of ["Confirmed", "Processing", "Ready for Delivery", "Completed"]) {
    assert.equal((await req(`/api/admin/orders/${o1.data.order.id}/status`, { method: "PATCH", token: mgrToken, body: { status: st } })).status, 200);
  }
  const tracked = (await req(`/api/orders/${o1.data.order.number}`, { token: tokenA })).data.order;
  assert.equal(tracked.status, "Delivered");
  assert.ok(tracked.statusHistory.length >= 5);

  // Manager can freely switch from Completed -> Cancelled (restores stock 8->10) and back to Pending / Confirmed (deducts 10->8)
  assert.equal(
    (await req(`/api/admin/orders/${o1.data.order.id}/status`, { method: "PATCH", token: mgrToken, body: { status: "Cancelled" } })).status,
    200
  );
  assert.equal((await req("/api/products")).data.products.find((p) => p.id === testProdId).stockQuantity, 10);
  assert.equal((await req(`/api/orders/${o1.data.order.number}`, { token: tokenA })).data.order.status, "Cancelled");
  assert.equal(
    (await req(`/api/admin/orders/${o1.data.order.id}/status`, { method: "PATCH", token: mgrToken, body: { status: "Confirmed" } })).status,
    200
  );
  assert.equal((await req("/api/products")).data.products.find((p) => p.id === testProdId).stockQuantity, 8);
  assert.equal((await req(`/api/orders/${o1.data.order.number}`, { token: tokenA })).data.order.status, "Confirmed");

  const saOver = await req("/api/super-admin/overview", { token: saToken });
  assert.equal(saOver.status, 200);
  assert.ok(saOver.data.products.some((p) => p.product_id === testProdId));
  record("7. GCash & COD checkout, tracking history, cancel restore (8->6->8) & Super Admin sync verified");

  console.log(`\nALL ${results.length} UPGRADE E2E CHECKS PASSED!`);
} finally {
  await runCleanup();
  console.log("Cleanup completed.");
}
