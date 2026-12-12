const METRO_MANILA_KEYWORDS = ["metro manila", "ncr"];

const NEARBY_LUZON_KEYWORDS = [
  "cavite",
  "laguna",
  "batangas",
  "rizal",
  "quezon",
  "bulacan",
  "pampanga",
  "bataan",
  "nueva ecija",
  "tarlac",
  "zambales",
  "aurora",
];

const VISAYAS_KEYWORDS = [
  "aklan",
  "antique",
  "biliran",
  "bohol",
  "capiz",
  "cebu",
  "eastern samar",
  "guimaras",
  "iloilo",
  "leyte",
  "negros",
  "neg occ",
  "northern samar",
  "samar",
  "siquijor",
  "southern leyte",
];

const MINDANAO_KEYWORDS = [
  "agusan",
  "basilan",
  "bukidnon",
  "camiguin",
  "cotabato",
  "davao",
  "dinagat",
  "lanao",
  "maguindanao",
  "misamis",
  "sarangani",
  "south cotabato",
  "sultan kudarat",
  "sulu",
  "surigao",
  "tawi-tawi",
  "zamboanga",
];

export const BULK_DISCOUNT_MIN_ITEMS = 3;
export const BULK_DISCOUNT_RATE = 0.2;

export function calculateShippingFee({ province = "", city = "" } = {}) {
  const normalizedProvince = String(province || "").trim().toLowerCase();
  const normalizedCity = String(city || "").trim().toLowerCase();
  const combined = `${normalizedProvince} ${normalizedCity}`.trim();

  if (!combined) {
    return { fee: 0, zone: "" };
  }

  if (METRO_MANILA_KEYWORDS.some((kw) => normalizedProvince.includes(kw))) {
    return { fee: 60, zone: "Metro Manila (NCR)" };
  }
  if (NEARBY_LUZON_KEYWORDS.some((kw) => normalizedProvince.includes(kw))) {
    return { fee: 90, zone: "Greater Manila / Nearby Luzon" };
  }
  if (VISAYAS_KEYWORDS.some((kw) => normalizedProvince.includes(kw))) {
    return { fee: 160, zone: "Visayas" };
  }
  if (MINDANAO_KEYWORDS.some((kw) => normalizedProvince.includes(kw))) {
    return { fee: 190, zone: "Mindanao" };
  }

  return { fee: 130, zone: "Provincial Luzon" };
}

export function calculateBulkDiscount(subtotal, totalItems) {
  const numericSubtotal = Number(subtotal || 0);
  const count = Number(totalItems || 0);
  if (!Number.isFinite(numericSubtotal) || numericSubtotal <= 0 || count < BULK_DISCOUNT_MIN_ITEMS) {
    return 0;
  }
  return Number((numericSubtotal * BULK_DISCOUNT_RATE).toFixed(2));
}
