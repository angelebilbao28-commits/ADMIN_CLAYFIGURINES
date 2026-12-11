-- Safe, additive, non-destructive upgrade migration for MiniLikha – Clay Figurines.
-- Preserves all existing tables, columns, and records.
-- Adds: public.suppliers, public.demo_customers, public.demo_transactions,
-- extended columns on products, raw_materials, staff, organization_settings, customers,
-- and public storage buckets (org-assets, avatars).

-- 1. Suppliers table
create table if not exists public.suppliers (
  supplier_id uuid primary key default gen_random_uuid(),
  supplier_name text not null,
  contact_person text,
  contact_number text,
  email text,
  company text,
  complete_address text,
  materials_supplied text,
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
using ((select public.is_manager()) or (select public.is_super_admin()))
with check ((select public.is_manager()) or (select public.is_super_admin()));

-- 2. New Arrivals flag on products
alter table public.products
  add column if not exists is_new_arrival boolean not null default false;

-- 3. Description and Supplier link on raw_materials
alter table public.raw_materials
  add column if not exists description text,
  add column if not exists supplier_id uuid references public.suppliers(supplier_id) on delete set null;

-- 4. Extended staff metadata columns
alter table public.staff
  add column if not exists full_name text,
  add column if not exists email text,
  add column if not exists contact_number text,
  add column if not exists date_hired date;

-- 5. Extended organization_settings columns (logo, contact, address, location, GCash config)
alter table public.organization_settings
  add column if not exists logo_url text,
  add column if not exists email text,
  add column if not exists contact_number text,
  add column if not exists address text,
  add column if not exists location text,
  add column if not exists gcash_account_name text,
  add column if not exists gcash_number text,
  add column if not exists gcash_qr_url text;

-- 6. Extended customer profile & PSGC address columns
alter table public.customers
  add column if not exists first_name text,
  add column if not exists last_name text,
  add column if not exists avatar_url text,
  add column if not exists birthday date,
  add column if not exists province text,
  add column if not exists city text,
  add column if not exists barangay text,
  add column if not exists house_lot_number text,
  add column if not exists street text,
  add column if not exists postal_code text,
  add column if not exists address_notes text;

-- 7. Separate BI Demonstration Datasets (2023-2026) tables so real tables are never polluted
create table if not exists public.demo_customers (
  demo_customer_id text primary key,
  customer_name text not null,
  email text not null,
  contact_number text,
  registration_date timestamptz not null,
  province text not null,
  city text not null,
  barangay text not null,
  total_orders integer not null default 0,
  total_spending numeric(12, 2) not null default 0,
  customer_status text not null default 'Active',
  is_demo boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.demo_transactions (
  transaction_id text primary key,
  order_id text not null,
  customer_id text not null references public.demo_customers(demo_customer_id) on delete cascade,
  transaction_date timestamptz not null,
  product_id text not null,
  product_name text not null,
  category text not null,
  quantity integer not null check (quantity > 0),
  unit_price numeric(12, 2) not null,
  subtotal numeric(12, 2) not null,
  discount numeric(12, 2) not null default 0,
  vat numeric(12, 2) not null default 0,
  total_amount numeric(12, 2) not null,
  payment_method text not null check (payment_method in ('GCash', 'Cash on Delivery')),
  payment_status text not null,
  order_status text not null check (order_status in ('Pending', 'Confirmed', 'Completed', 'Cancelled')),
  is_demo boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists demo_transactions_date_idx on public.demo_transactions (transaction_date);

alter table public.demo_customers enable row level security;
alter table public.demo_transactions enable row level security;

drop policy if exists "Managers can read demo customers" on public.demo_customers;
create policy "Managers can read demo customers"
on public.demo_customers for select to authenticated
using ((select public.is_manager()) or (select public.is_super_admin()));

drop policy if exists "Managers can read demo transactions" on public.demo_transactions;
create policy "Managers can read demo transactions"
on public.demo_transactions for select to authenticated
using ((select public.is_manager()) or (select public.is_super_admin()));

-- 8. Public Storage buckets for organization assets (logo, GCash QR) and customer avatars
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('org-assets', 'org-assets', true, 5242880, array['image/jpeg', 'image/png', 'image/webp']),
  ('avatars', 'avatars', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = true,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Public can read org-assets and avatars" on storage.objects;
create policy "Public can read org-assets and avatars"
on storage.objects for select to public
using (bucket_id in ('org-assets', 'avatars'));

-- 9. Grants
grant all on public.suppliers, public.demo_customers, public.demo_transactions to service_role;
grant select on public.suppliers, public.demo_customers, public.demo_transactions to authenticated;
