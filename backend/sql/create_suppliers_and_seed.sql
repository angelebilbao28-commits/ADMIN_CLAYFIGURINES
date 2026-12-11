-- Create public.suppliers table, insert all 6 Clay Figurines suppliers, and link raw_materials.supplier_id
-- Run this in Supabase Dashboard -> SQL Editor.

create table if not exists public.suppliers (
  supplier_id uuid primary key default gen_random_uuid(),
  supplier_name text not null,
  supplier_category text,
  company text,
  contact_person text,
  contact_number text,
  email text,
  complete_address text,
  materials_supplied text,
  unit_price_list text,
  minimum_order_quantity numeric(12, 2),
  lead_time text,
  payment_terms text,
  status text not null default 'Active' check (status in ('Active', 'Inactive')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.suppliers enable row level security;

drop policy if exists "Managers can manage suppliers" on public.suppliers;
create policy "Managers can manage suppliers"
on public.suppliers for all to authenticated
using ((select public.is_manager()))
with check ((select public.is_manager()));

insert into public.suppliers (
  supplier_id, supplier_name, supplier_category, company, contact_person,
  contact_number, email, complete_address, materials_supplied, unit_price_list,
  minimum_order_quantity, lead_time, payment_terms, status, notes
) values
  (
    '06409190-2bf3-43b6-9c37-220542849f58',
    'CraftClay Studio Supply',
    'Clay & Sculpting Materials',
    'CraftClay Trading',
    'Maria Santos',
    'Pending Verification',
    'clay.supplier@minilikha.ph',
    'Metro Manila',
    'Air-Dry Clay, Polymer Clay',
    'Air-Dry Clay ₱150/kg · Polymer Clay ₱220/pack',
    5,
    '2–4 business days',
    'GCash / Cash on Delivery',
    'Active',
    null
  ),
  (
    '24a6fca1-846f-4fc4-951d-8bde604b7d0b',
    'PastelHue Pigments Supply',
    'Paint & Coloring',
    'PastelHue Art & Pigments',
    'Lorenzo Cruz',
    'Pending Verification',
    'paint.supplier@minilikha.ph',
    'Quezon City',
    'Acrylic Paint',
    'Acrylic Paint ₱45/bottle',
    12,
    '2–3 business days',
    'Net 15',
    'Active',
    null
  ),
  (
    'e6e6b4f1-8c24-47af-8c7c-979799c58e03',
    'Artisan Sculpt Tools Supply',
    'Tools & Equipment',
    'Artisan Craft Tools',
    'Patricia Reyes',
    'Pending Verification',
    'tools.supplier@minilikha.ph',
    'Bacolod City',
    'Paint Brushes, Silicone Molds, Sculpting Tools, Sandpaper',
    'Brushes ₱20/pc · Molds ₱140/pc · Tool Sets ₱185/set · Sandpaper ₱15/sheet',
    10,
    '3–5 business days',
    'GCash / Bank Transfer',
    'Active',
    null
  ),
  (
    '45067346-eb76-4dc4-90c9-a5a1b8a857c4',
    'ClearCoat Finishing Supply',
    'Glaze & Finishing',
    'ClearCoat Resin & Varnish',
    'Gabriel Ocampo',
    'Pending Verification',
    'finishing.supplier@minilikha.ph',
    'Cebu City',
    'Resin, Varnish, Clay Glaze / Sealant, Glue / Adhesive',
    'Resin ₱250/L · Varnish ₱85/bottle · Glaze ₱165/bottle · Adhesive ₱65/bottle',
    6,
    '3–6 business days',
    '50% Downpayment / Balance COD',
    'Active',
    null
  ),
  (
    '87acb9a8-db72-42c9-bd20-f4114662c48e',
    'BlushBox Craft Packaging',
    'Packaging Materials',
    'BlushBox Packaging Co.',
    'Camille Garcia',
    'Pending Verification',
    'packaging.supplier@minilikha.ph',
    'Makati City',
    'Packaging Boxes, Packaging Materials',
    'Kraft Boxes ₱12/pc · Bubble Wrap & Tissue Bundles ₱95/pack',
    25,
    '1–3 business days',
    'COD / Net 7',
    'Active',
    null
  ),
  (
    'ee01aa5c-0d5b-47e4-a621-733643b457a8',
    'SparkleCharm Craft Findings',
    'Decorative Accessories',
    'SparkleCharm Beads & Findings',
    'Alyssa Bautista',
    'Pending Verification',
    'accessories.supplier@minilikha.ph',
    'Davao City',
    'Glitter, Keychains, Decorative Accessories',
    'Glitter ₱25/pack · Keychains ₱8/pc · Mini Beads & Eye Pins ₱45/pack',
    10,
    '2–4 business days',
    'GCash / COD',
    'Active',
    null
  )
on conflict (supplier_id) do update
set
  supplier_name = excluded.supplier_name,
  supplier_category = excluded.supplier_category,
  company = excluded.company,
  contact_person = excluded.contact_person,
  contact_number = excluded.contact_number,
  email = excluded.email,
  complete_address = excluded.complete_address,
  materials_supplied = excluded.materials_supplied,
  unit_price_list = excluded.unit_price_list,
  minimum_order_quantity = excluded.minimum_order_quantity,
  lead_time = excluded.lead_time,
  payment_terms = excluded.payment_terms,
  status = excluded.status,
  updated_at = now();

alter table public.raw_materials
  add column if not exists description text,
  add column if not exists supplier_id uuid references public.suppliers(supplier_id) on delete set null,
  add column if not exists image_url text;

update public.raw_materials as rm
set supplier_id = s.supplier_id
from public.suppliers as s
where lower(trim(coalesce(rm.supplier_name, ''))) = lower(trim(s.supplier_name))
  and rm.supplier_id is null;

grant all on public.suppliers, public.raw_materials to service_role;
grant select, insert, update, delete on public.suppliers to authenticated;
