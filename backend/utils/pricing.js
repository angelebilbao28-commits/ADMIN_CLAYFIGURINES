export const SHIPPING_OPTIONS = [
  {
    id: "Store pickup",
    label: "Store pickup",
    eta: "Ready in 1–2 business days",
    fee: 0,
    description: "Free",
    trackingUrl: "",
    prefix: "PKP",
  },
  {
    id: "SPX Express",
    label: "SPX Express",
    eta: "2–5 business days",
    fee: 85,
    description: "₱85",
    trackingUrl: "https://spx.ph/track",
    prefix: "SPX",
  },
  {
    id: "J&T Express",
    label: "J&T Express",
    eta: "2–4 business days",
    fee: 95,
    description: "₱95",
    trackingUrl: "https://www.jtexpress.ph/trajectoryQuery",
    prefix: "JNT",
  },
  {
    id: "LBC Express",
    label: "LBC Express",
    eta: "1–3 business days",
    fee: 120,
    description: "₱120",
    trackingUrl: "https://www.lbcexpress.com/track/",
    prefix: "LBC",
  },
];

export const SHIPPING_OPTION_MAP = new Map(
  SHIPPING_OPTIONS.map((opt) => [opt.label.toLowerCase(), opt])
);

export const LOGISTICS_STATUSES = [
  "Order Placed",
  "Preparing Parcel",
  "Ready for Pickup",
  "Picked Up by Courier",
  "In Transit",
  "Out for Delivery",
  "Delivered",
  "Cancelled",
];

export const BULK_DISCOUNT_MIN_ITEMS = 3;
export const BULK_DISCOUNT_RATE = 0.2;

export function resolveShippingOption(rawOption) {
  const key = String(rawOption || "Store pickup").trim().toLowerCase();
  return SHIPPING_OPTION_MAP.get(key) || SHIPPING_OPTIONS[0];
}

export function calculateShippingFee({ shippingOption } = {}) {
  const option = resolveShippingOption(shippingOption);
  return {
    fee: option.fee,
    option: option.label,
    eta: option.eta,
    trackingUrl: option.trackingUrl || "",
  };
}

export function generateTrackingNumber(shippingOption) {
  const option = resolveShippingOption(shippingOption);
  const rand = Math.floor(10000000 + Math.random() * 90000000);
  return `${option.prefix || "ML"}${rand}`;
}

export function calculateBulkDiscount(subtotal, totalItems) {
  const numericSubtotal = Number(subtotal || 0);
  const count = Number(totalItems || 0);
  if (!Number.isFinite(numericSubtotal) || numericSubtotal <= 0 || count < BULK_DISCOUNT_MIN_ITEMS) {
    return 0;
  }
  return Number((numericSubtotal * BULK_DISCOUNT_RATE).toFixed(2));
}
