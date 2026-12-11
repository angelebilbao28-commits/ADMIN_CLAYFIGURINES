-- Safe, additive, non-destructive migration for MINILIKHA + Clay Figurines.
-- Creates public.order_status_history, public.organizations (seeded from organization_settings),
-- and public.is_super_admin() helper without modifying or deleting any existing records.
-- Does NOT drop tables, rename columns, or truncate existing data.

-- 1. Helper function to identify Super Admin accounts strictly
create or replace function public.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (
    coalesce((select auth.jwt()->'app_metadata'->>'role'), '') = 'super_admin'
    or exists (
      select 1
      from public.staff
      where staff_id = (select auth.uid())
        and lower(trim(position)) = 'super admin'
        and lower(trim(employment_status)) = 'active'
    )
  );
$$;

revoke all on function public.is_super_admin() from public;
grant execute on function public.is_super_admin() to authenticated;

-- 2. Organizations table under MINILIKHA (seeded idempotently from organization_settings)
create table if not exists public.organizations (
  organization_id uuid primary key default gen_random_uuid(),
  organization_name text not null,
  slug text not null unique,
  parent_system text not null default 'MINILIKHA',
  status text not null default 'Active',
  settings_id uuid references public.organization_settings(settings_id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.organizations (organization_id, organization_name, slug, settings_id, status)
select
  os.settings_id,
  os.organization_name,
  'clay-figurines',
  os.settings_id,
  'Active'
from public.organization_settings os
on conflict (slug) do update
set organization_name = excluded.organization_name,
    settings_id = excluded.settings_id,
    updated_at = now();

alter table public.organizations enable row level security;

drop policy if exists "Super Admin can manage organizations" on public.organizations;
create policy "Super Admin can manage organizations"
on public.organizations for all to authenticated
using ((select public.is_super_admin()))
with check ((select public.is_super_admin()));

drop policy if exists "Managers can view organizations" on public.organizations;
create policy "Managers can view organizations"
on public.organizations for select to authenticated
using ((select public.is_manager()));

-- 3. Order status history table for full audit trail & exact timestamps
create table if not exists public.order_status_history (
  history_id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(order_id) on delete cascade,
  previous_status text,
  new_status text not null,
  updated_by uuid references auth.users(id) on delete set null,
  updated_by_role text,
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists order_status_history_order_created_idx
  on public.order_status_history (order_id, created_at asc);

alter table public.order_status_history enable row level security;

drop policy if exists "Customers can view own order status history" on public.order_status_history;
create policy "Customers can view own order status history"
on public.order_status_history for select to authenticated
using (
  exists (
    select 1 from public.orders o
    where o.order_id = order_status_history.order_id
      and o.user_id = (select auth.uid())
  )
);

drop policy if exists "Managers and Super Admins can manage order status history" on public.order_status_history;
create policy "Managers and Super Admins can manage order status history"
on public.order_status_history for all to authenticated
using ((select public.is_manager()) or (select public.is_super_admin()))
with check ((select public.is_manager()) or (select public.is_super_admin()));

-- 4. Grants
grant all on public.organizations, public.order_status_history to service_role;
grant select on public.organizations, public.order_status_history to authenticated;
