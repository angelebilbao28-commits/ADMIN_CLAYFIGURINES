-- Customer Management needs both relationship paths:
--   customers.customer_id -> profiles.id
--   orders.user_id        -> profiles.id
-- Keep all three tables protected by RLS and expose them only to an active
-- Manager through public.is_manager(). This migration changes no records.

alter table public.profiles enable row level security;
alter table public.customers enable row level security;
alter table public.orders enable row level security;

grant select on table public.profiles to authenticated;
grant select on table public.customers to authenticated;
grant select on table public.orders to authenticated;

drop policy if exists "Managers can read profiles" on public.profiles;
create policy "Managers can read profiles"
on public.profiles
for select
to authenticated
using ((select public.is_manager()));

drop policy if exists "Managers can read customers" on public.customers;
create policy "Managers can read customers"
on public.customers
for select
to authenticated
using ((select public.is_manager()));

drop policy if exists "Managers can read orders" on public.orders;
create policy "Managers can read orders"
on public.orders
for select
to authenticated
using ((select public.is_manager()));
