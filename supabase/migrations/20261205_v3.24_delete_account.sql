-- playendgames+ v3.24 – changes since 20261205_v3.23_no_duplicate_daily.sql
--
-- Applied to the live project (playendgames-live) on 5 Dec 2026 through the Supabase
-- connector. This file is the record, for setting up a new project the same way.
--
-- Delete account (Settings → Account → Delete account, from v3.24). Required by the Apple
-- App Store and Google Play, and promised in the privacy policy.
-- - delete_my_account() deletes the signed-in player's own sign-in (auth.users). Everything
--   else goes with it, through the foreign keys set up in v3.3–v3.6:
--     profiles, results and favourites: deleted (on delete cascade)
--     positions they set up: kept for everyone who has saved them, but created_by is
--     cleared (on delete set null) and positions_forget_set_by clears "Set up by" too
-- - It only ever deletes the caller's own account (auth.uid()); nobody can delete anyone else's.
-- - Admin accounts are refused, so the only admin can't be lost by a slip; an admin is made
--   an ordinary account first (in the database) if it really is to go.

create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'not_signed_in' using detail = 'Sign in to delete your account.';
  end if;
  if exists (select 1 from public.profiles p where p.id = uid and p.account_type = 'admin') then
    raise exception 'admin_account' using detail = 'Admin accounts can’t be deleted here.';
  end if;
  delete from auth.users u where u.id = uid;
end;
$$;

revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
