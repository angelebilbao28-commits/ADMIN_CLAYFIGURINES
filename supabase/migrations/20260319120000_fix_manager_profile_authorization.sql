-- Allow signed-in users to read only the profile that belongs to their auth UUID.
-- RLS remains enabled and no access is granted to anon.
alter table public.profiles enable row level security;

grant select on table public.profiles to authenticated;

drop policy if exists "Authenticated users can read own profile" on public.profiles;
create policy "Authenticated users can read own profile"
on public.profiles
for select
to authenticated
using ((select auth.uid()) = id);

-- A signed-in user must never be able to change their own authorization role.
-- This does not prevent an authorized manager from editing another staff profile.
create or replace function public.prevent_own_profile_role_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select auth.uid()) = old.id
     and new.role is distinct from old.role then
    raise exception 'Users cannot change their own profile role.';
  end if;

  return new;
end;
$$;

drop trigger if exists prevent_own_profile_role_change on public.profiles;
create trigger prevent_own_profile_role_change
before update of role on public.profiles
for each row
execute function public.prevent_own_profile_role_change();

-- Resolve the manager UUID from auth.users rather than hardcoding an identifier.
-- Abort without altering records if the email is missing or points at a different
-- existing profile; that mismatch requires an explicit data reconciliation.
do $$
declare
  manager_user_id uuid;
begin
  select id
  into manager_user_id
  from auth.users
  where lower(email) = lower('angelebilbao28@gmail.com')
  limit 1;

  if manager_user_id is null then
    raise exception 'The expected manager authentication account was not found.';
  end if;

  if exists (
    select 1
    from public.profiles
    where lower(email) = lower('angelebilbao28@gmail.com')
      and id <> manager_user_id
  ) then
    raise exception 'The manager email is attached to a profile with a different auth UUID.';
  end if;

  insert into public.profiles (id, email, role)
  values (manager_user_id, 'angelebilbao28@gmail.com', 'manager')
  on conflict (id) do update
  set email = excluded.email,
      role = excluded.role;
end;
$$;
