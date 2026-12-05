-- playendgames+ v3.17 – changes since 20261205_v3.14_tries_any_position.sql
--
-- Applied to the live project (playendgames-live) on 5 Dec 2026 through the Supabase
-- connector. This file is the record, for setting up a new project the same way.
--
-- shared_position: opens a position from a shared link (playendgames.com/?p=D1234567), for
-- anyone, signed in or not. It gives only what's needed to play it: code, FEN, title, and
-- for daily positions their "Set up by" name or source (already shown publicly on their day).
-- - Any daily position from today or earlier (past ones too: decided 5 Dec 2026, so shared
--   links work for everyone, not just Pro players), and any player's position (U code).
-- - Not future daily positions, or daily positions with no date yet, so links can't be
--   used to look ahead. Never who created a position.

create function public.shared_position(p_id text)
returns table (id text, fen text, title text, set_by_name text, source text, is_daily boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.fen, p.title,
         case when p.is_daily then p.set_by_name end,
         case when p.is_daily then p.source end,
         p.is_daily
  from public.positions p
  where p.id = p_id
    and (not p.is_daily or (p.daily_date is not null and p.daily_date <= public.puzzle_today()))
$$;
revoke execute on function public.shared_position(text) from public;
grant execute on function public.shared_position(text) to anon, authenticated;
