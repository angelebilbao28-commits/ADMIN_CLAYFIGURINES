-- Safe, additive, non-destructive migration for MiniLikha Clay Figurines.
-- Aligns RLS helper functions with public.staff / public.customers,
-- adds payment_records, order_receipts, orders.idempotency_key,
-- and ensures the private payment-proofs storage bucket exists with secure policies.
-- Does NOT drop tables, rename columns, or delete any existing records.

-- 1. Update is_manager() to check public.staff (replaces legacy public.profiles)
create or replace function public.is_manager()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.staff
    where staff_id = (select auth.uid())
      and lower(trim(position)) like '%manager%'
      and lower(trim(employment_status)) = 'active'
  );
$$;

revoke all on function public.is_manager() from public;
grant execute on function public.is_manager() to authenticated;

-- 2. Optional idempotency key on orders for duplicate-submission protection
alter table public.orders
  add column if not exists idempotency_key text;

create unique index if not exists orders_user_idempotency_unique
  on public.orders (user_id, idempotency_key)
  where idempotency_key is not null;

-- 3. Dedicated payment_records table connected to orders and auth.users (customers)
create table if not exists public.payment_records (
  payment_id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(order_id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  order_number text not null,
  payment_method text not null,
  payment_reference text,
  amount numeric(12, 2) not null check (amount >= 0),
  proof_file_path text,
  proof_file_name text,
  status text not null default 'unverified'
    check (status in ('unverified', 'pending_verification', 'approved', 'rejected', 'paid', 'verified')),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  review_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists payment_records_user_id_idx on public.payment_records (user_id);
create index if not exists payment_records_status_idx on public.payment_records (status);

alter table public.payment_records enable row level security;

drop policy if exists "Customers can view own payment records" on public.payment_records;
create policy "Customers can view own payment records"
on public.payment_records for select to authenticated
using ((select auth.uid()) = user_id);

drop policy if exists "Managers can manage payment records" on public.payment_records;
create policy "Managers can manage payment records"
on public.payment_records for all to authenticated
using ((select public.is_manager()))
with check ((select public.is_manager()));

-- 4. Dedicated order_receipts table connected to orders and auth.users
create table if not exists public.order_receipts (
  receipt_id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(order_id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  receipt_number text not null unique,
  order_number text not null,
  store_name text not null,
  subtotal numeric(12, 2) not null,
  tax_amount numeric(12, 2) not null default 0,
  total_amount numeric(12, 2) not null,
  payment_method text not null,
  payment_status text not null default 'unverified',
  receipt_snapshot jsonb not null,
  created_at timestamptz not null default now()
);

alter table public.order_receipts enable row level security;

drop policy if exists "Customers can view own receipts" on public.order_receipts;
create policy "Customers can view own receipts"
on public.order_receipts for select to authenticated
using ((select auth.uid()) = user_id);

drop policy if exists "Managers can read receipts" on public.order_receipts;
create policy "Managers can read receipts"
on public.order_receipts for select to authenticated
using ((select public.is_manager()));

-- 5. Private storage bucket for customer payment proofs (never publicly readable)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'payment-proofs',
  'payment-proofs',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Managers can read payment proofs" on storage.objects;
create policy "Managers can read payment proofs"
on storage.objects for select to authenticated
using (bucket_id = 'payment-proofs' and (select public.is_manager()));

-- 6. Fix broken auth.users signup trigger (remove stale trigger referencing deleted public.profiles)
do $$
declare
  trg record;
begin
  for trg in
    select t.tgname
    from pg_trigger t
    join pg_proc p on p.oid = t.tgfoid
    where t.tgrelid = 'auth.users'::regclass
      and not t.tgisinternal
      and pg_get_functiondef(p.oid) ilike '%profiles%'
  loop
    execute format('drop trigger if exists %I on auth.users;', trg.tgname);
  end loop;
end;
$$;

create or replace function public.handle_new_customer_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.staff where staff_id = new.id) then
    insert into public.customers (id, full_name, email, phone_number, role, account_status)
    values (
      new.id,
      coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name'),
      new.email,
      new.raw_user_meta_data->>'mobile',
      'customer',
      'active'
    )
    on conflict (id) do update
    set full_name = coalesce(excluded.full_name, public.customers.full_name),
        email = coalesce(excluded.email, public.customers.email),
        phone_number = coalesce(excluded.phone_number, public.customers.phone_number);
  end if;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_customer on auth.users;
create trigger on_auth_user_created_customer
after insert on auth.users
for each row execute function public.handle_new_customer_user();

-- 7. Table privileges for service_role and authenticated users
grant all on public.payment_records, public.order_receipts to service_role;
grant select, insert, update on public.payment_records to authenticated;
grant select on public.order_receipts to authenticated;
