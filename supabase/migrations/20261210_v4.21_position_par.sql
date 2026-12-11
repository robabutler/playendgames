-- playendgames+ v4.21 – changes since 20261210_v4.16_game_pgn.sql
--
-- Applied to the live project (playendgames-live) on 10 Dec 2026 through the Supabase connector,
-- on Rob's go-ahead. This file is the record, for setting up a new project the same way. Without
-- it, the v4.21 site still works: the result screen shows the plain move count.
--
-- Par for the result screen's move score (Rob, 10 December 2026): position_par returns just a
-- position's par (position_ratings.white_moves: White's moves to win along the rating script's
-- line), not the rest of its rating, which stays admins only.
-- - By code (p_id), or for a position played without one (the Ladder mate on the Recommended
--   tile, a shared FEN) by its pieces (p_fen, daily positions only).
-- - Only for a position the player can already play: a daily position up to today, one of their
--   favourites, a position they set up; admins see all. Otherwise (or not rated, or the line never
--   finished) it returns null.
-- - Anyone may call it (signed out too, for today's endgame).

create or replace function public.position_par(p_id text default null, p_fen text default null)
returns smallint
language sql
stable
security definer
set search_path = ''
as $function$
  select r.white_moves
  from public.positions p
  join public.position_ratings r on r.position_id = p.id and r.fen = p.fen
  where (p.id = p_id
         or (p_id is null and p_fen is not null and left(p.id, 1) = 'D' and p.fen_key = private.fen_key(p_fen)))
    and ((left(p.id, 1) = 'D' and p.daily_date is not null and p.daily_date <= public.puzzle_today())
         or private.is_my_favourite(p.id)
         or (left(p.id, 1) = 'U' and p.created_by = (select auth.uid()))
         or private.is_admin())
  limit 1
$function$;

revoke execute on function public.position_par(text, text) from public;
grant execute on function public.position_par(text, text) to anon, authenticated, service_role;
