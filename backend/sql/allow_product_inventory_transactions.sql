-- Optional non-destructive migration for MiniLikha:
-- Allows finished-product inventory movement logs (where material_id is null)
-- to be written to public.inventory_transactions without violating the legacy NOT NULL constraint.
-- All other features (product stock updates, raw material movements, order allocation/restoration)
-- already work without this, but running this once in Supabase SQL Editor enables finished-product audit rows.

alter table public.inventory_transactions
  alter column material_id drop not null;
