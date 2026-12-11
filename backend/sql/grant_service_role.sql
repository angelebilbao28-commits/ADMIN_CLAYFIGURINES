-- Lets the backend's service-role key access the existing tables.
-- Non-destructive: only GRANTs privileges; no tables, columns or rows change.
-- Run once in the Supabase dashboard -> SQL Editor.
-- service_role bypasses RLS, so the backend must enforce authorization itself.

grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
alter default privileges in schema public grant execute on functions to service_role;
