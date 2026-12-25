-- playendgames+ v9.3.1: only games started as a recommended one count towards the 3 a day (Rob, 25 December 2026)
-- Before, any position of a course played that day counted, however it was started. rec_played_on is the last day a
-- position was played from the Recommended tile or the result screen's box (p_from_rec). Only adds things: v9.2 on
-- live works with it as it is.

alter table private.position_reviews add column if not exists rec_played_on date;

-- today's (as far as it's known): played today, recommended today and started from the tile at some time
update private.position_reviews r set rec_played_on = r.last_played_on
 where r.rec_played_on is null and r.played_from_recommended > 0 and r.last_played_on = r.last_recommended_on;

do $do$
declare n text;
begin
  n := pg_get_functiondef('private.update_review(uuid,text,date,text,numeric,boolean)'::regprocedure);
  if n not like '%rec_played_on%' then
    n := replace(n, 'updated_at = now()' || E'\n' || '  where user_id = uid and position_id = pid;',
                    'rec_played_on = case when from_rec then day else rv.rec_played_on end,   -- v9.3.1' || E'\n' || '    updated_at = now()' || E'\n' || '  where user_id = uid and position_id = pid;');
    if n not like '%rec_played_on%' then raise exception 'update_review not as expected'; end if;
    execute n;
  end if;
  n := pg_get_functiondef('private.recommended_from(uuid,date)'::regprocedure);
  if n not like '%rec_played_on%' then
    n := replace(n, 'r.user_id = uid and r.last_played_on = day) >= 3', 'r.user_id = uid and r.rec_played_on = day) >= 3');
    if n not like '%rec_played_on%' then raise exception 'recommended_from not as expected'; end if;
    execute n;
  end if;
  n := pg_get_functiondef('public.my_recommended_count(date)'::regprocedure);
  if n not like '%rec_played_on%' then
    n := replace(n, 'r.user_id = v_user and r.last_played_on = p_day)', 'r.user_id = v_user and r.rec_played_on = p_day)');
    if n not like '%rec_played_on%' then raise exception 'my_recommended_count not as expected'; end if;
    execute n;
  end if;
end $do$;
