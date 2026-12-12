export const SHIPPING_OPTIONS = [
  {
    id: "Store pickup",
    label: "Store pickup",
    eta: "Ready in 1–2 business days",
    fee: 0,
    priceLabel: "Free",
  },
  {
    id: "SPX Express",
    label: "SPX Express",
    eta: "2–5 business days",
    fee: 85,
    priceLabel: "₱85",
  },
  {
    id: "J&T Express",
    label: "J&T Express",
    eta: "2–4 business days",
    fee: 95,
    priceLabel: "₱95",
  },
  {
    id: "LBC Express",
    label: "LBC Express",
    eta: "1–3 business days",
    fee: 120,
    priceLabel: "₱120",
  },
];

export const DEFAULT_SHIPPING_OPTION = "Store pickup";
export const BULK_DISCOUNT_MIN_ITEMS = 3;
export const BULK_DISCOUNT_RATE = 0.2;

export function getShippingOption(optionName) {
  const normalized = String(optionName || "").trim().toLowerCase();
  return (
    SHIPPING_OPTIONS.find((opt) => opt.id.toLowerCase() === normalized) ||
    SHIPPING_OPTIONS[0]
  );
}

export function calculateBulkDiscount(subtotal, totalItems) {
  const numericSubtotal = Number(subtotal || 0);
  const count = Number(totalItems || 0);
  if (!Number.isFinite(numericSubtotal) || numericSubtotal <= 0 || count < BULK_DISCOUNT_MIN_ITEMS) {
    return 0;
  }
  return Number((numericSubtotal * BULK_DISCOUNT_RATE).toFixed(2));
}
