-- playendgames+ v6.1 – longer tips, for the richer tip format (js/tipfmt.js)
--
-- A tip can now hold a small board with arrows and shaded squares, written as short codes
-- ([board: FEN], [arrow: b5-b8 green], [square: b5-e8 blue]) with a key line each, which needs
-- more room than 280 characters. The admin page allows up to 1000; players' own tips (the pencil
-- on their positions in My endgames) keep the shorter limit in the game.
-- Only loosens a limit, so the live site (v6.0) is unaffected.

alter table public.positions drop constraint if exists positions_tip_check;
alter table public.positions add constraint positions_tip_check check (char_length(tip) <= 1000);
