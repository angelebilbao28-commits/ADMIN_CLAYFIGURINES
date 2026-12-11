-- Fix the Manager login/schema mismatch without recreating profiles or changing
-- customer roles. Run this after 20260319120000_fix_manager_profile_authorization.sql.

alter table public.profiles
  add column if not exists account_status text not null default 'active';

comment on column public.profiles.account_status is
  'Organization account state used for Manager access control.';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.profiles'::regclass
      and conname = 'profiles_account_status_check'
  ) then
    alter table public.profiles
      add constraint profiles_account_status_check
      check (account_status in ('active', 'inactive', 'suspended'))
      not valid;
  end if;
end;
$$;

alter table public.profiles
  validate constraint profiles_account_status_check;

-- Keep RLS enabled. Authenticated users receive table-level SELECT privilege,
-- while this policy limits ordinary users to their own UUID-linked profile.
alter table public.profiles enable row level security;
grant select on table public.profiles to authenticated;

drop policy if exists "Authenticated users can read own profile" on public.profiles;
create policy "Authenticated users can read own profile"
on public.profiles
for select
to authenticated
using ((select auth.uid()) = id);

-- Resolve the known Manager through auth.users. Do not insert a profile, change
-- any role, or update any other account. A mismatch aborts the whole migration.
do $$
declare
  manager_user_id uuid;
  manager_profile_role text;
begin
  select id
  into manager_user_id
  from auth.users
  where lower(email) = lower('angelebilbao28@gmail.com')
  limit 1;

  if manager_user_id is null then
    raise exception 'The expected Manager authentication account was not found.';
  end if;

  if exists (
    select 1
    from public.profiles
    where lower(email) = lower('angelebilbao28@gmail.com')
      and id <> manager_user_id
  ) then
    raise exception 'The Manager email is linked to a profile with a different authentication UUID.';
  end if;

  select role
  into manager_profile_role
  from public.profiles
  where id = manager_user_id;

  if manager_profile_role is null then
    raise exception 'The existing Manager authentication UUID has no linked profile.';
  end if;

  if lower(trim(manager_profile_role)) <> 'manager' then
    raise exception 'The UUID-linked profile is not already authorized with the Manager role.';
  end if;

  update public.profiles
  set account_status = 'active'
  where id = manager_user_id;
end;
$$;

-- Active status is part of database authorization as well as the application
-- login check. SECURITY DEFINER avoids recursive profiles RLS evaluation.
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
      and account_status = 'active'
  );
$$;

revoke all on function public.is_manager() from public;
grant execute on function public.is_manager() to authenticated;

-- Users may edit permitted profile details but never their own role or account
-- status. This does not change policies for authorized Managers editing staff.
create or replace function public.prevent_own_profile_role_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select auth.uid()) = old.id
     and (
       new.role is distinct from old.role
       or new.account_status is distinct from old.account_status
     ) then
    raise exception 'Users cannot change their own role or account status.';
  end if;

  return new;
end;
$$;

drop trigger if exists prevent_own_profile_role_change on public.profiles;
create trigger prevent_own_profile_role_change
before update of role, account_status on public.profiles
for each row
execute function public.prevent_own_profile_role_change();
