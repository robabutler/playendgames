-- playendgames+ v8.8 – tips up to 1,500 characters (1,000 since v6.1)
--
-- More room for longer walk-throughs ([study], [show more]: js/tipfmt.js). Only loosens a limit, so the
-- version on live keeps working. No function holds the limit; private notes stay at 1,000.
-- Applied to playendgames-uat on 22 December 2026. NOT YET APPLIED to playendgames-live: apply it before v8.8 goes live.

alter table public.positions drop constraint if exists positions_tip_check;
alter table public.positions add constraint positions_tip_check check (char_length(tip) <= 1500);
