-- playendgames+ v4.10 – a new account takes over the browser's streak (Rob, 7 December 2026)
-- Signed in, the app now shows the account's streak (profiles.streak) everywhere. So that
-- creating an account doesn't knock a streak built up signed out back to 1, the first sign-in
-- of a NEW account (made in the last day) can hand over the streak kept in that browser, once.
-- Anyone can edit their browser's storage, so it's only allowed once per account
-- (profiles.streak_adopted), only on a new account, only for a streak still going (last played
-- today or yesterday, UK) and only if it's longer than the account's own. Existing accounts are
-- marked as done, so signing in on another phone never changes an account's streak.

alter table public.profiles
  add column if not exists streak_adopted boolean not null default false;
update public.profiles set streak_adopted = true;   -- every account so far

create or replace function public.adopt_streak(p_n integer, p_last date)
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_user  uuid := auth.uid();
  v_today date := public.puzzle_today();
  r       public.profiles;
  v_n     integer := p_n;
  v_last  date := p_last;
begin
  if v_user is null then
    raise exception 'Not signed in';
  end if;
  select * into r from public.profiles where id = v_user for update;
  if r.id is null or r.streak_adopted or r.created_at < now() - interval '1 day' then
    return r.streak;
  end if;
  update public.profiles set streak_adopted = true where id = v_user;   -- one go only, whatever happens next
  if p_n is null or p_n < 1 or p_n > 3650 or p_last is null or p_last not between v_today - 1 and v_today then
    return r.streak;
  end if;
  -- Already played today on the account, browser last played yesterday: today's game adds one
  if r.streak_last_day = v_today and p_last = v_today - 1 then
    v_n := p_n + 1; v_last := v_today;
  end if;
  -- The account's own streak, if it's still going and at least as long, stays
  if r.streak_last_day >= v_today - 1 and coalesce(r.streak, 0) >= v_n then
    return r.streak;
  end if;
  update public.profiles set
    streak          = v_n,
    streak_last_day = greatest(v_last, coalesce(r.streak_last_day, v_last))
  where id = v_user;
  return v_n;
end;
$$;
revoke all on function public.adopt_streak(integer, date) from public, anon;
grant execute on function public.adopt_streak(integer, date) to authenticated;
