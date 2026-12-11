-- Optional additive migration to persist raw_materials.image_url directly in PostgreSQL
-- and configure public read / manager write Storage policies on material-images.
-- Note: The backend already creates the material-images bucket and resolves material photos
-- automatically even before running this SQL.

alter table public.raw_materials
  add column if not exists image_url text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'material-images',
  'material-images',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = true,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Public can view material images" on storage.objects;
create policy "Public can view material images"
on storage.objects for select
to public
using (bucket_id = 'material-images');

drop policy if exists "Managers can manage material images" on storage.objects;
create policy "Managers can manage material images"
on storage.objects for all
to authenticated
using (bucket_id = 'material-images' and (select public.is_manager()))
with check (bucket_id = 'material-images' and (select public.is_manager()));
