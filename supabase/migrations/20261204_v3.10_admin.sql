-- playendgames+ v3.10 – changes since 20261204_v3.8_set_by.sql
--
-- To run once in the live project (playendgames-live): Supabase → SQL Editor → New query →
-- paste this file → Run. Until then admin.html says the account isn't an admin.
-- Also the record, for setting up a new project the same way.
--
-- - A third account type, admin (as well as free and pro). Admins get everything Pro players
--   get (unlimited favourites, past daily positions), and can also see every position,
--   including future daily ones, for testing them on admin.html.
-- - Players still can't change their own account type: profiles.account_type isn't one of the
--   columns they can update. Make someone an admin in the Table Editor (profiles →
--   account_type → admin).
-- - Rob's account (robabutler@gmail.com) is made an admin.


/* ---------- admin account type ---------- */
alter table public.profiles drop constraint profiles_account_type_check;
alter table public.profiles add constraint profiles_account_type_check
  check (account_type in ('free', 'pro', 'admin'));

-- Is the signed-in player an admin? (security definer: reads profiles without going through
-- its own policies, so policies on other tables can use it)
create function private.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select account_type = 'admin' from public.profiles where id = (select auth.uid())), false)
$$;
revoke execute on function private.is_admin() from public, anon;
grant execute on function private.is_admin() to authenticated;

-- Admins can see every position (future daily ones included)
create policy "Admins can see every position" on public.positions
  for select to authenticated using ((select private.is_admin()));

-- Admins get Pro's past daily positions …
drop policy "Pro players can see past daily positions" on public.positions;
create policy "Pro players can see past daily positions" on public.positions
  for select using (
    daily_date < (select public.puzzle_today())
    and (select pr.account_type from public.profiles pr where pr.id = (select auth.uid())) in ('pro', 'admin'));

-- … and Pro's unlimited favourites
create or replace function private.favourites_check_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  lim integer;
  n integer;
begin
  if (select account_type from public.profiles where id = new.user_id) in ('pro', 'admin') then
    return new;
  end if;
  select free_favourites_limit into lim from public.app_settings limit 1;
  perform pg_advisory_xact_lock(hashtext(new.user_id::text));   -- two taps at once can't pass the limit
  select count(*) into n from public.favourites where user_id = new.user_id;
  if n >= coalesce(lim, 10) then
    raise exception 'favourites_limit' using detail = 'Free players can have up to ' || coalesce(lim, 10) || ' favourites.', errcode = 'P0001';
  end if;
  return new;
end;
$$;


/* ---------- Rob is an admin ---------- */
update public.profiles set account_type = 'admin'
where id = (select id from auth.users where email = 'robabutler@gmail.com');
