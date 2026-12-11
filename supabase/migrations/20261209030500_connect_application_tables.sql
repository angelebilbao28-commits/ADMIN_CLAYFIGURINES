-- Add the relationships used by the application so Supabase can enforce
-- referential integrity and expose embedded table joins.
-- NOT VALID preserves existing rows while enforcing each relationship for
-- future inserts and updates; existing data can be validated separately.
do $$
declare
  relationship record;
  child_attnum smallint;
  parent_attnum smallint;
begin
  for relationship in
    select *
    from (values
      ('public.products'::regclass, 'category_id', 'public.categories'::regclass, 'category_id', 'products_category_id_fkey'),
      ('public.customers'::regclass, 'id', 'auth.users'::regclass, 'id', 'customers_auth_user_fkey'),
      ('public.staff'::regclass, 'staff_id', 'auth.users'::regclass, 'id', 'staff_auth_user_fkey'),
      ('public.orders'::regclass, 'user_id', 'auth.users'::regclass, 'id', 'orders_auth_user_fkey'),
      ('public.order_items'::regclass, 'order_id', 'public.orders'::regclass, 'order_id', 'order_items_order_id_fkey'),
      ('public.order_items'::regclass, 'product_id', 'public.products'::regclass, 'product_id', 'order_items_product_id_fkey'),
      ('public.inventory_transactions'::regclass, 'product_id', 'public.products'::regclass, 'product_id', 'inventory_transactions_product_id_fkey'),
      ('public.inventory_transactions'::regclass, 'material_id', 'public.raw_materials'::regclass, 'material_id', 'inventory_transactions_material_id_fkey')
    ) as relationships(child_table, child_column, parent_table, parent_column, constraint_name)
  loop
    select attnum into child_attnum
    from pg_attribute
    where attrelid = relationship.child_table
      and attname = relationship.child_column
      and not attisdropped;

    select attnum into parent_attnum
    from pg_attribute
    where attrelid = relationship.parent_table
      and attname = relationship.parent_column
      and not attisdropped;

    if child_attnum is null or parent_attnum is null then
      raise exception 'Cannot connect %.% to %.%: a column is missing.',
        relationship.child_table, relationship.child_column,
        relationship.parent_table, relationship.parent_column;
    end if;

    if not exists (
      select 1
      from pg_constraint
      where conrelid = relationship.child_table
        and confrelid = relationship.parent_table
        and contype = 'f'
        and conkey = array[child_attnum]::smallint[]
        and confkey = array[parent_attnum]::smallint[]
    ) then
      execute format(
        'alter table %s add constraint %I foreign key (%I) references %s (%I) not valid',
        relationship.child_table,
        relationship.constraint_name,
        relationship.child_column,
        relationship.parent_table,
        relationship.parent_column
      );
    end if;
  end loop;
end;
$$;

notify pgrst, 'reload schema';
