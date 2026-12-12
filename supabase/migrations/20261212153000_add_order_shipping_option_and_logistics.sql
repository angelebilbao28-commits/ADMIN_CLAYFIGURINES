alter table public.orders
  add column if not exists shipping_option text,
  add column if not exists tracking_number text,
  add column if not exists logistics_status text,
  add column if not exists courier_notes text;
