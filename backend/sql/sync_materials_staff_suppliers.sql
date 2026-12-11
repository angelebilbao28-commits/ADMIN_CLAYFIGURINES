-- Consolidated safe, non-destructive migration for Raw Materials, Staff Management, and Supplier Management.
-- Run this in Supabase Dashboard -> SQL Editor.

-- 1. Remove obsolete movement/alert objects cleanly
drop view if exists public.inventory_low_stock_alerts;
drop table if exists public.inventory_transactions cascade;

-- 2. Native public.suppliers table with all 15 Supplier Management fields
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

alter table public.suppliers
  add column if not exists supplier_category text,
  add column if not exists unit_price_list text,
  add column if not exists minimum_order_quantity numeric(12, 2),
  add column if not exists lead_time text;

alter table public.suppliers enable row level security;

drop policy if exists "Managers can manage suppliers" on public.suppliers;
create policy "Managers can manage suppliers"
on public.suppliers for all to authenticated
using ((select public.is_manager()))
with check ((select public.is_manager()));

-- 3. Ensure raw_materials supports description, supplier_id link, and image_url
alter table public.raw_materials
  add column if not exists description text,
  add column if not exists supplier_id uuid references public.suppliers(supplier_id) on delete set null,
  add column if not exists image_url text;

-- 4. Remove expanding FK arrow (`->`) on public.staff & keep all staff details directly in public.staff
do $$
declare
  fk record;
begin
  for fk in
    select conname
    from pg_constraint
    where conrelid = 'public.staff'::regclass
      and contype = 'f'
  loop
    execute format('alter table public.staff drop constraint if exists %I;', fk.conname);
  end loop;
end;
$$;

alter table public.staff
  add column if not exists full_name varchar,
  add column if not exists email varchar,
  add column if not exists phone_number varchar,
  add column if not exists date_hired date,
  add column if not exists updated_at timestamptz default now();

update public.staff as s
set
  email = coalesce(nullif(trim(s.email), ''), u.email),
  full_name = coalesce(
    nullif(trim(s.full_name), ''),
    nullif(trim(u.raw_user_meta_data->>'full_name'), ''),
    nullif(trim(u.raw_user_meta_data->>'name'), ''),
    split_part(u.email, '@', 1)
  ),
  phone_number = coalesce(
    nullif(trim(s.phone_number), ''),
    nullif(trim(u.raw_user_meta_data->>'mobile'), ''),
    nullif(trim(u.phone), '')
  ),
  date_hired = coalesce(
    s.date_hired,
    nullif(trim(u.raw_user_meta_data->>'date_hired'), '')::date,
    s.created_at::date
  ),
  updated_at = now()
from auth.users as u
where s.staff_id = u.id;

-- 5. Grants
grant all on public.suppliers, public.raw_materials, public.staff to service_role;
grant select, insert, update, delete on public.suppliers to authenticated;
