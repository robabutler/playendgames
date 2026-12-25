-- playendgames+ v9.1 – the Courses page, and today's endgame in the Daily endgames list
--
-- Only what three functions return changes; no saved data. Everything is added, so v9.0 on live keeps working.
-- 1. past_dailies(): today's endgame (UK time) as well as the days before it. Anyone can already load today's
--    position. Coming days and provisional ones are still never sent.
-- 2. my_player_courses(): 'rows', each position in the course's order with its title and your own games, wins and
--    wins in a row there (three or more once it's Mastered), as my_course_positions() gives them.
-- 3. my_courses(): 'games', how many games you've played at each course's positions.
-- Applied to playendgames-uat on 25 December 2026. Not yet applied to playendgames-live.

do $$
declare d text; n text;
begin
  -- 1
  d := pg_get_functiondef('public.past_dailies()'::regprocedure);
  if position('p.daily_date <= (select public.puzzle_today())' in d) = 0 then
    n := replace(d, 'p.daily_date < (select public.puzzle_today())', 'p.daily_date <= (select public.puzzle_today())');
    if n = d then raise exception 'past_dailies: nothing replaced'; end if;
    execute n;
  end if;
  -- 2
  d := pg_get_functiondef('public.my_player_courses()'::regprocedure);
  if position('''rows''' in d) = 0 then
    n := replace(d, '''doing'', (select count(*)', $r$'rows', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'fen', p.fen, 'title', p.title, 'difficulty', p.difficulty,
            'tries', coalesce((select sum(r.tries)::int from public.results r where r.user_id = auth.uid() and r.position_id = p.id), 0),
            'wins', coalesce((select sum(r.wins)::int from public.results r where r.user_id = auth.uid() and r.position_id = p.id), 0),
            'wins_in_row', private.run_of(auth.uid(), p.id)) order by cp.sort_order)
          from public.player_course_positions cp join public.positions p on p.id = cp.position_id where cp.course_id = c.id), '[]'::jsonb),
      'doing', (select count(*)$r$);
    if n = d then raise exception 'my_player_courses: nothing replaced'; end if;
    execute n;
  end if;
  -- 3
  d := pg_get_functiondef('public.my_courses()'::regprocedure);
  if position('''games''' in d) = 0 then
    n := replace(d, 'select cpos.course, cpos.difficulty,', 'select cpos.course, cpos.difficulty, coalesce(x.tries, 0) as tries,');
    n := replace(n, 'select course, count(*) as n,', 'select course, count(*) as n, sum(tries)::int as games,');
    n := replace(n, '''stages'', coalesce(', '''games'', coalesce((select st.games from st where st.course = c.id), 0),
          ''stages'', coalesce(');
    if n = d then raise exception 'my_courses: nothing replaced'; end if;
    execute n;
  end if;
end $$;
