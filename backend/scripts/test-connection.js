import { supabaseAdmin, supabaseUrl } from "../config/supabase.js";

const tables = [
  "categories",
  "products",
  "customers",
  "staff",
  "orders",
  "order_items",
  "raw_materials",
  "organization_settings",
  "order_inventory_allocations",
  "payment_records",
  "order_receipts",
];

console.log("Supabase URL host:", new URL(supabaseUrl).host);
let failed = 0;
for (const t of tables) {
  const { data, error } = await supabaseAdmin.from(t).select("*").limit(1000);
  if (error) {
    failed++;
    console.log(`FAIL ${t}: ${error.message}`);
  } else {
    console.log(`OK   ${t}: ${data.length}${data.length === 1000 ? "+" : ""} rows`);
  }
}
process.exit(failed ? 1 : 0);
