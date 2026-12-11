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
  allocation public.order_inventory_allocations%rowtype;
  previous_value numeric;
  next_value numeric;
begin
  if not (select public.is_manager()) then
    raise exception 'Manager authorization is required.';
  end if;
  if next_status is null or next_status not in (
    'pending', 'confirmed', 'processing', 'ready for delivery', 'completed', 'cancelled'
  ) then
    raise exception 'Unsupported order status.';
  end if;

  select lower(trim(status)) into current_status
  from public.orders
  where order_id = p_order_id
  for update;
  if not found then raise exception 'Order not found.'; end if;
  if current_status = next_status then return; end if;

  perform set_config('app.inventory_rpc', 'on', true);

  if next_status in ('confirmed', 'processing', 'ready for delivery', 'completed') then
    for item in
      select oi.order_item_id, oi.product_id, oi.quantity
      from public.order_items oi
      where oi.order_id = p_order_id
      order by oi.product_id, oi.order_item_id
    loop
      select stock_quantity into previous_value
      from public.products
      where product_id = item.product_id
      for update;
      if not found then raise exception 'An ordered product no longer exists.'; end if;

      select * into allocation
      from public.order_inventory_allocations
      where order_item_id = item.order_item_id
      for update;

      if allocation.order_item_id is not null then
        if allocation.order_id is distinct from p_order_id then
          raise exception 'An order-item inventory allocation is linked to another order.';
        end if;
        if allocation.released_at is null then
          if allocation.product_id is distinct from item.product_id
             or allocation.quantity is distinct from item.quantity then
            raise exception 'An allocated order item changed; inventory must be reconciled before changing its status.';
          end if;
          continue;
        end if;
      end if;

      next_value := previous_value - item.quantity;
      if next_value < 0 then
        raise exception 'An ordered product does not have enough stock.';
      end if;

      update public.products
      set stock_quantity = next_value, updated_at = now()
      where product_id = item.product_id;

      insert into public.inventory_transactions (
        transaction_type, quantity, product_id, notes,
        previous_quantity, new_quantity, actor_id
      ) values (
        'deduction', item.quantity, item.product_id,
        'Reserved for order ' || p_order_id || ' at status ' || next_status,
        previous_value, next_value, (select auth.uid())
      );

      if allocation.order_item_id is null then
        insert into public.order_inventory_allocations (
          order_item_id, order_id, product_id, quantity, actor_id
        ) values (
          item.order_item_id, p_order_id, item.product_id, item.quantity, (select auth.uid())
        );
      else
        update public.order_inventory_allocations
        set product_id = item.product_id,
            quantity = item.quantity,
            allocated_at = now(),
            released_at = null,
            actor_id = (select auth.uid())
        where order_item_id = item.order_item_id;
      end if;
    end loop;
  else
    for allocation in
      select *
      from public.order_inventory_allocations
      where order_id = p_order_id
        and released_at is null
      order by product_id, order_item_id
      for update
    loop
      select stock_quantity into previous_value
      from public.products
      where product_id = allocation.product_id
      for update;
      if not found then raise exception 'An allocated product no longer exists.'; end if;

      next_value := previous_value + allocation.quantity;
      update public.products
      set stock_quantity = next_value, updated_at = now()
      where product_id = allocation.product_id;

      update public.order_inventory_allocations
      set released_at = now()
      where order_item_id = allocation.order_item_id;

      insert into public.inventory_transactions (
        transaction_type, quantity, product_id, notes,
        previous_quantity, new_quantity, actor_id
      ) values (
        'addition', allocation.quantity, allocation.product_id,
        'Released from order ' || p_order_id || ' at status ' || next_status,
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

notify pgrst, 'reload schema';
