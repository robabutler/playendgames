-- playendgames+ v8.6 – each position's tip in Edit course (item 6 of the v8.6 list)
--
-- player_course(p_code) also sends each position's tip ('tip'), but only to the course's owner and only
-- where they may already see it (private.can_see_extras: today's or a past daily they can open, a
-- favourite, their own position, a confirmed training position, or an admin). Everyone else, and a tip the
-- owner may not see, gets null. Edit course shows the tip's first line, or "Blank".
-- Done by editing the function's current definition (as record_try is changed), so nothing else in it
-- moves. Only widens what the function returns, so the live site keeps working.

do $$
declare d text := pg_get_functiondef('public.player_course(text)'::regprocedure);
begin
  if position('''tip''' in d) > 0 then return; end if;   -- already done
  d := replace(d, $r$'wins_in_row', private.run_of(v_user, p.id)$r$,
                  $r$'wins_in_row', private.run_of(v_user, p.id),
        'tip', case when c.owner = v_user and private.can_see_extras(p) then p.tip end$r$);
  if position('''tip''' in d) = 0 then raise exception 'player_course has changed: tip not added'; end if;
  execute d;
end $$;
