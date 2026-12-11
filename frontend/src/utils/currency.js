export const SUPPORTED_CURRENCIES = {
  PHP: { code: "PHP", symbol: "₱", label: "PHP (₱) — Philippine Peso" },
  USD: { code: "USD", symbol: "$", label: "USD ($) — US Dollar" },
  EUR: { code: "EUR", symbol: "€", label: "EUR (€) — Euro" },
  JPY: { code: "JPY", symbol: "¥", label: "JPY (¥) — Japanese Yen" },
};

let currentCurrencyCode = "PHP";

export function setActiveCurrency(code) {
  const upper = String(code || "PHP").trim().toUpperCase();
  currentCurrencyCode = SUPPORTED_CURRENCIES[upper] ? upper : "PHP";
}

export function getActiveCurrency() {
  return SUPPORTED_CURRENCIES[currentCurrencyCode] || SUPPORTED_CURRENCIES.PHP;
}

export function formatCurrency(value, decimals = 2) {
  const { symbol, code } = getActiveCurrency();
  const num = Number(value || 0);
  const resolvedDecimals = code === "JPY" && decimals === 2 ? 0 : decimals;
  return `${symbol}${num.toLocaleString("en-PH", {
    minimumFractionDigits: resolvedDecimals,
    maximumFractionDigits: resolvedDecimals,
  })}`;
}
