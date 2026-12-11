-- Safe cleanup and staff table schema fix for MINILIKHA Clay Figurines.
-- Run this in Supabase Dashboard -> SQL Editor.
--
-- What this does:
-- 1. Removes unused view `public.inventory_low_stock_alerts` and empty table `public.inventory_transactions`.
-- 2. Removes the foreign key constraint on `public.staff` (`->` link arrow in Supabase Table Editor)
--    without deleting `public.staff` or breaking `public.is_manager()` / RLS policies.
-- 3. Ensures `full_name`, `email`, `phone_number`, `date_hired`, and `updated_at` live directly on `public.staff`
--    and backfills any missing values from `auth.users` so all details show in one flat table.

-- 1. Drop unused view and empty movement-history table
drop view if exists public.inventory_low_stock_alerts;
drop table if exists public.inventory_transactions cascade;

-- 2. Drop foreign-key constraints on public.staff (removes the expanding `->` arrow in Supabase Table Editor)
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

-- 3. Ensure all staff detail columns exist directly in public.staff
alter table public.staff
  add column if not exists full_name varchar,
  add column if not exists email varchar,
  add column if not exists phone_number varchar,
  add column if not exists date_hired date,
  add column if not exists updated_at timestamptz default now();

-- 4. Backfill all existing staff rows from auth.users so zero details are hidden behind a foreign link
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
