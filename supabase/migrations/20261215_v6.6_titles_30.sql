-- playendgames+ v6.6 – titles typed by a person up to 30 characters everywhere
--
-- The game, Set up a position and the My endgames pencil already kept titles to 30 characters, so they
-- fit two lines on a tile; the admin page allowed 60. From v6.6 every typed title is kept to 30.
--
-- 1. The five training titles over 30 characters reworded (agreed with Rob, 15 December 2026).
-- 2. positions_title_limit: a title that's set or changed must be 30 characters or fewer, unless it is
--    the title made from the pieces (private.fen_title, up to 60, e.g. "Rook+bishop+knight+5 pawns vs …"),
--    which the database writes itself. Daily titles ("Mon 14 Dec 2026") are short anyway.
--    The column's own limit (60) stays, for the titles made from the pieces.

-- 1 ---------------------------------------------------------------------------------------------
update public.positions set title = 'Two v one on the kingside'   where id = 'T0877368' and title = 'Two against one on the kingside';
update public.positions set title = 'Rook''s pawn, right bishop'   where id = 'T1597553' and title = 'Rook''s pawn with the right bishop';
update public.positions set title = 'Pawn on 6th, king beside it' where id = 'T3399029' and title = 'Pawn on the sixth, king beside it';
update public.positions set title = 'Pawn on 6th, king far away'  where id = 'T9377349' and title = 'Pawn on the sixth, king far away';
update public.positions set title = 'Two rooks v a central king'  where id = 'T9685591' and title = 'Two rooks against a central king';

-- 2 ---------------------------------------------------------------------------------------------
create or replace function private.positions_title_limit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.title is not null
     and char_length(new.title) > 30
     and (tg_op = 'INSERT' or new.title is distinct from old.title)
     and new.title is distinct from private.fen_title(new.fen) then
    raise exception 'title_long' using detail = 'Keep the title to 30 characters.', errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function private.positions_title_limit() from public, anon, authenticated;

drop trigger if exists positions_title_limit on public.positions;
create trigger positions_title_limit before insert or update of title, fen on public.positions
  for each row execute function private.positions_title_limit();
