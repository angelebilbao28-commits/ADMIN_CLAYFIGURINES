import crypto from "node:crypto";

export const ALLOWED_PAYMENT_METHODS = [
  "GCash",
  "Cash on Delivery",
];

export const ALLOWED_CURRENCIES = {
  PHP: { code: "PHP", symbol: "₱", label: "PHP (₱)" },
  USD: { code: "USD", symbol: "$", label: "USD ($)" },
  EUR: { code: "EUR", symbol: "€", label: "EUR (€)" },
  JPY: { code: "JPY", symbol: "¥", label: "JPY (¥)" },
};

export const CUSTOM_ORDER_CATEGORIES = new Set([
  "Personalized Figurines",
  "Charms",
]);

export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidUuid(value) {
  return typeof value === "string" && UUID_REGEX.test(value.trim());
}

export function isValidEmail(email) {
  return typeof email === "string" && EMAIL_REGEX.test(email.trim());
}

export function isValidMobile(mobile) {
  if (typeof mobile !== "string") return false;
  const trimmed = mobile.trim();
  if (!trimmed) return false;
  const digits = trimmed.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15 && /^[+\d\s().-]+$/.test(trimmed);
}

export function cleanString(value, maxLength = 500) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLength);
}

export function validateOrderPayload(body) {
  const errors = [];
  const raw = body && typeof body === "object" ? body : {};

  const customerName = cleanString(raw.customerName, 120);
  const customerEmail = cleanString(raw.customerEmail, 160).toLowerCase();
  const customerMobile = cleanString(raw.customerMobile, 30);
  const houseLotNumber = cleanString(raw.houseLotNumber, 120);
  const street = cleanString(raw.street, 180);
  const combinedStreet = [houseLotNumber, street].filter(Boolean).join(", ");
  const deliveryAddress = cleanString(raw.deliveryAddress, 250) || combinedStreet;
  const barangay = cleanString(raw.barangay, 120);
  const city = cleanString(raw.city, 120);
  const province = cleanString(raw.province, 120);
  const postalCode = cleanString(raw.postalCode, 20);
  const deliveryInstructions = cleanString(raw.deliveryInstructions, 500);
  const paymentMethod = cleanString(raw.paymentMethod, 50);
  const paymentReference = cleanString(raw.paymentReference, 120);
  const shippingOption = cleanString(raw.shippingOption || "Store pickup", 60) || "Store pickup";

  if (!customerName || customerName.length < 2) {
    errors.push("Customer full name is required.");
  }
  if (!isValidEmail(customerEmail)) {
    errors.push("A valid email address is required.");
  }
  if (!isValidMobile(customerMobile)) {
    errors.push("A valid mobile number is required.");
  }
  if (!deliveryAddress || deliveryAddress.length < 3) {
    errors.push("Complete delivery address is required.");
  }
  if (!barangay) {
    errors.push("Barangay is required.");
  }
  if (!city) {
    errors.push("City / Municipality is required.");
  }
  if (!province) {
    errors.push("Province is required.");
  }
  if (!postalCode || !/^[a-zA-Z0-9 -]{3,10}$/.test(postalCode)) {
    errors.push("A valid postal code is required.");
  }
  if (!ALLOWED_PAYMENT_METHODS.includes(paymentMethod)) {
    errors.push("Please select a valid payment method.");
  }
  if (paymentMethod && paymentMethod !== "Cash on Delivery" && !paymentReference) {
    errors.push(`Payment reference number is required for ${paymentMethod}.`);
  }

  const rawItems = Array.isArray(raw.items) ? raw.items : [];
  if (rawItems.length === 0) {
    errors.push("Your order must contain at least one item.");
  }

  const items = [];
  for (let i = 0; i < rawItems.length; i += 1) {
    const entry = rawItems[i] || {};
    const productId = String(entry.productId ?? entry.id ?? "").trim();
    const quantity = Number(entry.quantity);
    const customization = cleanString(entry.customization || "", 500);

    if (!isValidUuid(productId)) {
      errors.push(`Item #${i + 1} has an invalid product ID.`);
      continue;
    }
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
      errors.push(`Item #${i + 1} must have a quantity between 1 and 99.`);
      continue;
    }

    items.push({
      productId,
      quantity,
      customization: customization || null,
    });
  }

  return {
    errors,
    data: {
      customerName,
      customerEmail,
      customerMobile,
      deliveryAddress,
      barangay,
      city,
      province,
      postalCode,
      deliveryInstructions: deliveryInstructions || null,
      paymentMethod,
      paymentReference: paymentMethod === "Cash on Delivery" ? null : paymentReference || null,
      shippingOption,
      items,
    },
  };
}

export function generateOrderNumber(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  const year = parts.find((p) => p.type === "year")?.value || String(date.getUTCFullYear());
  const month = parts.find((p) => p.type === "month")?.value || String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = parts.find((p) => p.type === "day")?.value || String(date.getUTCDate()).padStart(2, "0");
  const suffix = crypto.randomBytes(3).toString("hex").toUpperCase();

  return `CF-${year}${month}${day}-${suffix}`;
}

export function normalizeOrderNumberParam(rawNumber) {
  return String(rawNumber || "").trim().replace(/^#/, "");
}

export function mapOrderRow(row) {
  const items = (row.order_items || []).map((item) => {
    const unitPrice = Number(item.unit_price);
    const quantity = Number(item.quantity);
    return {
      orderItemId: String(item.order_item_id || ""),
      id: String(item.product_id),
      productId: String(item.product_id),
      name: String(item.product_name),
      price: unitPrice,
      unitPrice,
      quantity,
      lineTotal: Number((unitPrice * quantity).toFixed(2)),
      customization: item.customization || "",
    };
  });

  const paymentMethod = String(row.payment_method);

  return {
    id: String(row.order_id),
    number: String(row.order_number),
    userId: String(row.user_id),
    status: String(row.status),
    paymentStatus: String(row.payment_status || "unverified"),
    customerName: String(row.customer_name),
    customerEmail: String(row.customer_email),
    customerMobile: String(row.customer_mobile),
    deliveryAddress: String(row.delivery_address),
    barangay: String(row.barangay),
    city: String(row.city),
    province: String(row.province),
    postalCode: String(row.postal_code),
    deliveryInstructions: String(row.delivery_instructions || ""),
    paymentMethod,
    paymentReference: paymentMethod === "Cash on Delivery" ? "" : String(row.payment_reference || ""),
    subtotal: Number(row.subtotal),
    shipping: Number(row.shipping),
    discount: Number(row.discount),
    total: Number(row.total_amount),
    shippingOption: String(row.shipping_option || "Store pickup"),
    trackingNumber: String(row.tracking_number || ""),
    logisticsStatus: String(row.logistics_status || "Order Placed"),
    courierNotes: String(row.courier_notes || ""),
    logisticsHistory: Array.isArray(row.logistics_history)
      ? row.logistics_history
      : Array.isArray(row.logisticsHistory)
        ? row.logisticsHistory
        : [],
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at || row.created_at),
    statusHistory: Array.isArray(row.status_history)
      ? row.status_history
      : Array.isArray(row.statusHistory)
        ? row.statusHistory
        : [],
    items,
  };
}
