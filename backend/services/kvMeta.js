import { supabaseAdmin } from "../config/supabase.js";

export async function getKv(key, fallback = null) {
  const { data, error } = await supabaseAdmin
    .from("kv_store_ec4a37cf")
    .select("value")
    .eq("key", key)
    .maybeSingle();

  if (error || !data || data.value === undefined || data.value === null) {
    return fallback;
  }
  return data.value;
}

export async function setKv(key, value) {
  const { data, error } = await supabaseAdmin
    .from("kv_store_ec4a37cf")
    .upsert({ key, value }, { onConflict: "key" })
    .select("value")
    .single();

  if (error) {
    throw new Error(error.message || `Unable to persist key ${key}.`);
  }
  return data?.value ?? value;
}
