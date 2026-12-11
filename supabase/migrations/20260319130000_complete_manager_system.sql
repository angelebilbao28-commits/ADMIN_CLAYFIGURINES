-- MiniLikha manager integration.
-- This migration is additive and idempotent: it does not truncate or recreate
-- production tables, and it does not grant any management access to anon.

create or replace function public.is_manager()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles
    where id = (select auth.uid())
      and lower(trim(role)) = 'manager'
  );
$$;

revoke all on function public.is_manager() from public;
grant execute on function public.is_manager() to authenticated;

alter table public.profiles enable row level security;
alter table public.customers enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.products enable row level security;
alter table public.categories enable row level security;
alter table public.raw_materials enable row level security;
alter table public.inventory_transactions enable row level security;

alter table public.profiles
  add column if not exists account_status text not null default 'active';
alter table public.customers
  add column if not exists status text not null default 'active';
alter table public.orders
  add column if not exists payment_status text not null default 'unverified';
alter table public.products
  add column if not exists image_removed boolean not null default false;
alter table public.inventory_transactions
  add column if not exists previous_quantity numeric,
  add column if not exists new_quantity numeric,
  add column if not exists actor_id uuid references auth.users(id) on delete set null;

create or replace function public.is_manager()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles
    where id = (select auth.uid())
      and lower(trim(role)) = 'manager'
      and lower(trim(account_status)) = 'active'
  );
$$;

grant select, update on public.profiles to authenticated;
grant select on public.customers to authenticated;
grant select on public.orders to authenticated;
grant select on public.order_items to authenticated;
grant select, insert, update, delete on public.products to authenticated;
grant select, insert, update, delete on public.categories to authenticated;
grant select, insert, update, delete on public.raw_materials to authenticated;
grant select on public.inventory_transactions to authenticated;
revoke update on public.orders from authenticated;
revoke insert, update, delete on public.inventory_transactions from authenticated;

drop policy if exists "Managers can read profiles" on public.profiles;
create policy "Managers can read profiles"
on public.profiles for select to authenticated
using ((select public.is_manager()));

drop policy if exists "Managers can update profiles" on public.profiles;
create policy "Managers can update profiles"
on public.profiles for update to authenticated
using ((select public.is_manager()))
with check ((select public.is_manager()));

drop policy if exists "Users can update own profile details" on public.profiles;
create policy "Users can update own profile details"
on public.profiles for update to authenticated
using ((select auth.uid()) = id)
with check ((select auth.uid()) = id);

drop policy if exists "Managers can read customers" on public.customers;
create policy "Managers can read customers"
on public.customers for select to authenticated
using ((select public.is_manager()));

drop policy if exists "Managers can read orders" on public.orders;
create policy "Managers can read orders"
on public.orders for select to authenticated
using ((select public.is_manager()));

drop policy if exists "Managers can update orders" on public.orders;

drop policy if exists "Managers can read order items" on public.order_items;
create policy "Managers can read order items"
on public.order_items for select to authenticated
using ((select public.is_manager()));

drop policy if exists "Managers can manage products" on public.products;
create policy "Managers can manage products"
on public.products for all to authenticated
using ((select public.is_manager()))
with check ((select public.is_manager()));

drop policy if exists "Managers can manage categories" on public.categories;
create policy "Managers can manage categories"
on public.categories for all to authenticated
using ((select public.is_manager()))
with check ((select public.is_manager()));

drop policy if exists "Managers can manage raw materials" on public.raw_materials;
create policy "Managers can manage raw materials"
on public.raw_materials for all to authenticated
using ((select public.is_manager()))
with check ((select public.is_manager()));

drop policy if exists "Managers can read inventory movements" on public.inventory_transactions;
create policy "Managers can read inventory movements"
on public.inventory_transactions for select to authenticated
using ((select public.is_manager()));

drop policy if exists "Managers can create inventory movements" on public.inventory_transactions;

update public.products
set sku = 'ML-' || upper(replace(product_id::text, '-', ''))
where sku is null or trim(sku) = '';

create unique index if not exists products_sku_unique
on public.products (lower(sku))
where sku is not null and trim(sku) <> '';

create unique index if not exists products_name_unique
on public.products (lower(trim(product_name)));

create or replace function public.protect_profile_authorization_fields()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select auth.uid()) = old.id
     and (
       new.role is distinct from old.role
       or new.account_status is distinct from old.account_status
       or new.id is distinct from old.id
       or new.email is distinct from old.email
       or new.created_at is distinct from old.created_at
     ) then
    raise exception 'Users can change only their own permitted profile details.';
  end if;

  if lower(old.role) = 'customer'
     and new.role is distinct from old.role
     and (select auth.role()) <> 'service_role' then
    raise exception 'Customer profiles cannot be promoted through profile updates.';
  end if;

  return new;
end;
$$;

drop trigger if exists protect_profile_authorization_fields on public.profiles;
create trigger protect_profile_authorization_fields
before update of role, account_status on public.profiles
for each row execute function public.protect_profile_authorization_fields();

create or replace function public.protect_products_with_order_history()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.order_items where product_id = old.product_id
  ) then
    raise exception 'Products referenced by order history cannot be deleted. Mark the product unavailable instead.';
  end if;
  return old;
end;
$$;

drop trigger if exists protect_products_with_order_history on public.products;
create trigger protect_products_with_order_history
before delete on public.products
for each row execute function public.protect_products_with_order_history();

create or replace function public.validate_order_item_product()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  catalog_product public.products%rowtype;
begin
  if new.quantity <= 0 then
    raise exception 'Order-item quantity must be greater than zero.';
  end if;

  select * into catalog_product
  from public.products
  where product_id = new.product_id;

  if not found then raise exception 'The selected product does not exist.'; end if;
  if not catalog_product.is_available then
    raise exception 'The selected product is unavailable.';
  end if;

  return new;
end;
$$;

drop trigger if exists validate_order_item_product on public.order_items;
create trigger validate_order_item_product
before insert on public.order_items
for each row execute function public.validate_order_item_product();

create or replace function public.enforce_audited_stock_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.stock_quantity is distinct from old.stock_quantity
     and coalesce(current_setting('app.inventory_rpc', true), '') <> 'on'
     and (select auth.role()) <> 'service_role' then
    raise exception 'Stock quantity must be changed through an audited inventory operation.';
  end if;
  return new;
end;
$$;

drop trigger if exists enforce_audited_stock_update on public.products;
create trigger enforce_audited_stock_update
before update of stock_quantity on public.products
for each row execute function public.enforce_audited_stock_update();

create or replace function public.enforce_audited_order_status_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status is distinct from old.status
     and coalesce(current_setting('app.order_status_rpc', true), '') <> 'on'
     and (select auth.role()) <> 'service_role' then
    raise exception 'Order status must be changed through the authorized fulfillment workflow.';
  end if;
  return new;
end;
$$;

drop trigger if exists enforce_audited_order_status_update on public.orders;
create trigger enforce_audited_order_status_update
before update of status on public.orders
for each row execute function public.enforce_audited_order_status_update();

create table if not exists public.organization_settings (
  settings_id uuid primary key default gen_random_uuid(),
  organization_name text not null,
  currency_code text not null default 'PHP',
  vat_rate numeric(5,4) not null default 0.12 check (vat_rate >= 0 and vat_rate <= 1),
  prices_include_vat boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

create unique index if not exists organization_settings_singleton
on public.organization_settings ((true));

insert into public.organization_settings (
  organization_name,
  currency_code,
  vat_rate,
  prices_include_vat
)
select 'MiniLikha Clay Figurines', 'PHP', 0.12, true
where not exists (select 1 from public.organization_settings);

alter table public.organization_settings enable row level security;
grant select, update on public.organization_settings to authenticated;

drop policy if exists "Managers can read organization settings" on public.organization_settings;
create policy "Managers can read organization settings"
on public.organization_settings for select to authenticated
using ((select public.is_manager()));

drop policy if exists "Managers can update organization settings" on public.organization_settings;
create policy "Managers can update organization settings"
on public.organization_settings for update to authenticated
using ((select public.is_manager()))
with check ((select public.is_manager()));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'product-images',
  'product-images',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = true,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Public can view product images" on storage.objects;
create policy "Public can view product images"
on storage.objects for select
to public
using (bucket_id = 'product-images');

drop policy if exists "Managers can upload product images" on storage.objects;
create policy "Managers can upload product images"
on storage.objects for insert
to authenticated
with check (bucket_id = 'product-images' and (select public.is_manager()));

drop policy if exists "Managers can update product images" on storage.objects;
create policy "Managers can update product images"
on storage.objects for update
to authenticated
using (bucket_id = 'product-images' and (select public.is_manager()))
with check (bucket_id = 'product-images' and (select public.is_manager()));

drop policy if exists "Managers can delete product images" on storage.objects;
create policy "Managers can delete product images"
on storage.objects for delete
to authenticated
using (bucket_id = 'product-images' and (select public.is_manager()));

create or replace function public.record_inventory_movement(
  p_product_id uuid default null,
  p_material_id uuid default null,
  p_movement_type text default null,
  p_quantity numeric default null,
  p_notes text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  movement text := lower(trim(p_movement_type));
  delta numeric;
  previous_value numeric;
  next_value numeric;
begin
  if not (select public.is_manager()) then
    raise exception 'Manager authorization is required.';
  end if;
  if (p_product_id is null) = (p_material_id is null) then
    raise exception 'Choose exactly one product or raw material.';
  end if;
  if p_quantity is null or p_quantity = 0 then
    raise exception 'Quantity must not be zero.';
  end if;
  if movement not in ('addition', 'deduction', 'adjustment') then
    raise exception 'Unsupported inventory movement type.';
  end if;

  delta := case
    when movement = 'addition' then abs(p_quantity)
    when movement = 'deduction' then -abs(p_quantity)
    else p_quantity
  end;

  if p_product_id is not null then
    if p_quantity <> trunc(p_quantity) then
      raise exception 'Finished-product movements must use whole units.';
    end if;
    select stock_quantity into previous_value
    from public.products
    where product_id = p_product_id
    for update;
    if not found then raise exception 'Product not found.'; end if;
    next_value := previous_value + delta;
    if next_value < 0 then raise exception 'Finished-product stock cannot be negative.'; end if;

    perform set_config('app.inventory_rpc', 'on', true);
    update public.products
    set stock_quantity = next_value, updated_at = now()
    where product_id = p_product_id;
  else
    perform 1 from public.raw_materials where material_id = p_material_id for update;
    if not found then raise exception 'Raw material not found.'; end if;
    select coalesce(sum(
      case
        when lower(transaction_type) like any (array['%deduct%', '%out%', '%usage%']) then -abs(quantity)
        when lower(transaction_type) like any (array['%add%', '%in%', '%receive%']) then abs(quantity)
        else quantity
      end
    ), 0)
    into previous_value
    from public.inventory_transactions
    where material_id = p_material_id;
    next_value := previous_value + delta;
    if next_value < 0 then raise exception 'Raw-material stock cannot be negative.'; end if;
  end if;

  insert into public.inventory_transactions (
    transaction_type,
    quantity,
    product_id,
    material_id,
    notes,
    previous_quantity,
    new_quantity,
    actor_id
  ) values (
    movement,
    case when movement = 'adjustment' then delta else abs(p_quantity) end,
    p_product_id,
    p_material_id,
    nullif(trim(p_notes), ''),
    previous_value,
    next_value,
    (select auth.uid())
  );
end;
$$;

revoke all on function public.record_inventory_movement(uuid, uuid, text, numeric, text) from public;
grant execute on function public.record_inventory_movement(uuid, uuid, text, numeric, text) to authenticated;

create table if not exists public.order_inventory_allocations (
  order_item_id uuid primary key references public.order_items(order_item_id) on delete restrict,
  order_id uuid not null references public.orders(order_id) on delete restrict,
  product_id uuid not null references public.products(product_id) on delete restrict,
  quantity numeric not null check (quantity > 0),
  allocated_at timestamptz not null default now(),
  released_at timestamptz,
  actor_id uuid references auth.users(id) on delete set null
);

alter table public.order_inventory_allocations enable row level security;
grant select on public.order_inventory_allocations to authenticated;
drop policy if exists "Managers can read order allocations" on public.order_inventory_allocations;
create policy "Managers can read order allocations"
on public.order_inventory_allocations for select to authenticated
using ((select public.is_manager()));

create or replace function public.update_order_status(
  p_order_id uuid,
  p_status text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_status text;
  next_status text := lower(trim(p_status));
  item record;
  previous_value numeric;
  next_value numeric;
begin
  if not (select public.is_manager()) then
    raise exception 'Manager authorization is required.';
  end if;
  if next_status not in ('pending', 'confirmed', 'processing', 'ready for delivery', 'completed', 'cancelled') then
    raise exception 'Unsupported order status.';
  end if;

  select lower(status) into current_status
  from public.orders where order_id = p_order_id for update;
  if not found then raise exception 'Order not found.'; end if;
  if current_status = next_status then return; end if;
  if not (
    (current_status = 'pending' and next_status in ('confirmed', 'cancelled'))
    or (current_status = 'confirmed' and next_status in ('processing', 'cancelled'))
    or (current_status = 'processing' and next_status in ('ready for delivery', 'cancelled'))
    or (current_status = 'ready for delivery' and next_status in ('completed', 'cancelled'))
  ) then
    raise exception 'This order status transition is not allowed.';
  end if;

  if next_status = 'confirmed' then
    perform set_config('app.inventory_rpc', 'on', true);
    for item in
      select oi.order_item_id, oi.product_id, oi.quantity
      from public.order_items oi where oi.order_id = p_order_id
    loop
      select stock_quantity into previous_value
      from public.products where product_id = item.product_id for update;
      next_value := previous_value - item.quantity;
      if next_value < 0 then raise exception 'An ordered product does not have enough stock.'; end if;

      insert into public.order_inventory_allocations (
        order_item_id, order_id, product_id, quantity, actor_id
      ) values (
        item.order_item_id, p_order_id, item.product_id, item.quantity, (select auth.uid())
      ) on conflict (order_item_id) do nothing;

      if found then
        update public.products
        set stock_quantity = next_value, updated_at = now()
        where product_id = item.product_id;
        insert into public.inventory_transactions (
          transaction_type, quantity, product_id, notes,
          previous_quantity, new_quantity, actor_id
        ) values (
          'deduction', item.quantity, item.product_id,
          'Reserved for confirmed order ' || p_order_id,
          previous_value, next_value, (select auth.uid())
        );
      end if;
    end loop;
  elsif next_status = 'cancelled' then
    perform set_config('app.inventory_rpc', 'on', true);
    for item in
      select * from public.order_inventory_allocations
      where order_id = p_order_id and released_at is null
      for update
    loop
      select stock_quantity into previous_value
      from public.products where product_id = item.product_id for update;
      next_value := previous_value + item.quantity;
      update public.products
      set stock_quantity = next_value, updated_at = now()
      where product_id = item.product_id;
      update public.order_inventory_allocations
      set released_at = now()
      where order_item_id = item.order_item_id;
      insert into public.inventory_transactions (
        transaction_type, quantity, product_id, notes,
        previous_quantity, new_quantity, actor_id
      ) values (
        'addition', item.quantity, item.product_id,
        'Restored from cancelled order ' || p_order_id,
        previous_value, next_value, (select auth.uid())
      );
    end loop;
  end if;

  perform set_config('app.order_status_rpc', 'on', true);
  update public.orders
  set status = case next_status
    when 'pending' then 'Pending'
    when 'confirmed' then 'Confirmed'
    when 'processing' then 'Processing'
    when 'ready for delivery' then 'Ready for Delivery'
    when 'completed' then 'Completed'
    when 'cancelled' then 'Cancelled'
  end,
  updated_at = now()
  where order_id = p_order_id;
end;
$$;

revoke all on function public.update_order_status(uuid, text) from public;
grant execute on function public.update_order_status(uuid, text) to authenticated;
