-- playendgames+ v8.1 – player courses tweaks (Rob's v8.1 list, items 2 and 5)
-- 2: my_player_courses() sends every board (fens), not only the first four, and the course's flag below.
-- 5: an admin can make one of their own courses a playendgames+ course (player_courses.official): it sits with
--    the official courses for everyone, without a link and without using a Free player's one shared course. At
--    that moment every daily (D) and own (U) position in it is copied as a training (T) position (as the admin
--    page's Copy as training: same pieces, title, tip, source and notes; an existing training copy with the same
--    pieces is used instead) and the course uses the T copies, in the same order. Undo keeps the T copies.
-- Only adds (a column, a function, widened functions with the same signatures), so live v8.0 keeps working.

alter table public.player_courses add column if not exists official boolean not null default false;

-- Readable by everyone: shared, or a playendgames+ course; the owner's own unless hidden
create or replace function private.pc_readable(code text, uid uuid)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.player_courses c
                  where c.id = code and c.status <> 'hidden'
                    and (c.status = 'shared' or c.official or c.owner = uid))
$$;

create or replace function private.course_of(uid uuid)
returns text language sql stable security definer set search_path to '' as $$
  select coalesce(
    (select c.id from public.profiles p join public.training_courses c on c.id = p.training_course
      where p.id = uid and c.status = 'live'),
    (select c.id from public.profiles p join public.player_courses c on c.id = p.training_course
      where p.id = uid and c.status <> 'hidden' and (c.status = 'shared' or c.official or c.owner = uid)),
    'kp-beginner')
$$;

create or replace function public.my_player_courses()
returns jsonb language sql stable security definer set search_path to '' as $function$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', c.name, 'description', c.description, 'by', c.by_name, 'status', c.status, 'official', c.official,
      'level', private.pc_level(c.id),
      'positions', (select count(*) from public.player_course_positions cp where cp.course_id = c.id),
      'fens', coalesce((select jsonb_agg(p.fen order by cp.sort_order) from public.player_course_positions cp
                         join public.positions p on p.id = cp.position_id where cp.course_id = c.id), '[]'::jsonb),
      'ids', coalesce((select jsonb_agg(cp.position_id order by cp.sort_order) from public.player_course_positions cp where cp.course_id = c.id), '[]'::jsonb),
      'doing', (select count(*) from public.profiles p where p.training_course = c.id and p.id <> c.owner),
      'sharing', (select count(*) from public.player_course_saves s where s.course_id = c.id and s.share_progress and s.user_id <> c.owner)
    ) order by c.updated_at desc), '[]'::jsonb)
    from public.player_courses c where c.owner = auth.uid()
$function$;

-- Courses for players: playendgames+ player courses show with the official ones, for everyone (kind 'official')
create or replace function public.my_courses()
returns jsonb language sql stable security definer set search_path to '' as $function$
  with me as (select auth.uid() as uid),
  prog as (
    select r.position_id, sum(r.tries) as tries, sum(r.wins) as wins, private.run_of(me.uid, r.position_id) as run
      from public.results r cross join me
     where r.user_id = me.uid group by me.uid, r.position_id),
  pc as (
    select c.*, (c.owner = me.uid) as mine,
           (select s.share_progress from public.player_course_saves s where s.user_id = me.uid and s.course_id = c.id) as share
      from public.player_courses c cross join me
     where c.status <> 'hidden'
       and (c.official
            or (me.uid is not null and (c.owner = me.uid
                or (c.status = 'shared' and exists (select 1 from public.player_course_saves s where s.user_id = me.uid and s.course_id = c.id)))))),
  cpos as (
    select p.training_course as course, p.id as pid, p.difficulty
      from public.positions p where left(p.id, 1) = 'T' and p.status = 'confirmed' and p.training_course is not null
    union all
    select cp.course_id, p.id, p.difficulty
      from public.player_course_positions cp join pc on pc.id = cp.course_id join public.positions p on p.id = cp.position_id),
  pos as (
    select cpos.course, cpos.difficulty,
           case when coalesce(x.tries, 0) = 0 then 4 when x.run >= 3 and x.tries >= 4 then 0
                when x.tries >= 3 and x.wins > 0 then 1 when x.tries > 1 then 2 else 3 end as stage
      from cpos left join prog x on x.position_id = cpos.pid),
  lv as (
    select course, difficulty, row_number() over (partition by course order by count(*) desc, difficulty) as n
      from pos group by course, difficulty),
  st as (
    select course, count(*) as n,
           jsonb_build_array(count(*) filter (where stage = 0), count(*) filter (where stage = 1), count(*) filter (where stage = 2),
                             count(*) filter (where stage = 3), count(*) filter (where stage = 4)) as stages
      from pos group by course)
  select jsonb_build_object(
    'current', (select case when me.uid is null then 'kp-beginner' else private.course_of(me.uid) end from me),
    'courses',
      coalesce((select jsonb_agg(jsonb_build_object(
          'id', c.id, 'name', c.name, 'description', c.description, 'status', c.status, 'kind', 'official',
          'level', (select l.difficulty from lv l where l.course = c.id and l.n = 1),
          'positions', coalesce((select st.n from st where st.course = c.id), 0),
          'stages', coalesce((select st.stages from st where st.course = c.id), '[0,0,0,0,0]'::jsonb)
        ) order by c.name)
        from public.training_courses c where c.status = 'live'), '[]'::jsonb)
      || coalesce((select jsonb_agg(jsonb_build_object(
          'id', c.id, 'name', c.name, 'description', c.description, 'status', c.status,
          'kind', case when c.official then 'official' else 'player' end, 'official', c.official,
          'mine', c.mine, 'by', c.by_name, 'share', coalesce(c.share, false),
          'level', (select l.difficulty from lv l where l.course = c.id and l.n = 1),
          'positions', coalesce((select st.n from st where st.course = c.id), 0),
          'stages', coalesce((select st.stages from st where st.course = c.id), '[0,0,0,0,0]'::jsonb)
        ) order by c.official desc, coalesce(c.mine, false), c.name)
        from pc c), '[]'::jsonb))
$function$;

-- A playendgames+ course: anyone signed in, Free or Pro, without using a shared-course slot
create or replace function public.set_my_course(p_course text)
returns text language plpgsql security definer set search_path to '' as $function$
declare
  v_user uuid := auth.uid();
  c public.player_courses;
  pro boolean;
begin
  if v_user is null then raise exception 'Not signed in'; end if;
  if left(p_course, 1) = 'C' then
    select * into c from public.player_courses where id = p_course;
    if c.id is null or c.status = 'hidden' or (c.status <> 'shared' and not c.official and c.owner <> v_user) then
      raise exception 'That course isn''t available';
    end if;
    if c.owner <> v_user and not c.official then
      pro := coalesce((select account_type in ('pro', 'admin') from public.profiles where id = v_user), false);
      if not pro then
        delete from public.player_course_saves s where s.user_id = v_user and s.course_id <> p_course
           and not exists (select 1 from public.player_courses o where o.id = s.course_id and (o.owner = v_user or o.official));
      end if;
      insert into public.player_course_saves (user_id, course_id) values (v_user, p_course) on conflict do nothing;
    end if;
  elsif not exists (select 1 from public.training_courses tc where tc.id = p_course and tc.status = 'live') then
    raise exception 'That course isn''t available';
  end if;
  update public.profiles set training_course = p_course where id = v_user;
  return p_course;
end;
$function$;

create or replace function public.player_course(p_code text)
returns jsonb language plpgsql stable security definer set search_path to '' as $function$
declare
  v_user uuid := auth.uid();
  c public.player_courses;
  sv public.player_course_saves;
begin
  select * into c from public.player_courses where id = p_code;
  if c.id is null then return jsonb_build_object('status', 'missing'); end if;
  if c.status = 'hidden' then return jsonb_build_object('status', 'hidden'); end if;
  if c.status <> 'shared' and not c.official and c.owner is distinct from v_user then return jsonb_build_object('status', 'unshared'); end if;
  select * into sv from public.player_course_saves where user_id = v_user and course_id = c.id;
  return jsonb_build_object(
    'id', c.id, 'name', c.name, 'description', c.description, 'by', c.by_name, 'status', c.status, 'official', c.official,
    'mine', c.owner = v_user, 'doing', v_user is not null and private.course_of(v_user) = c.id,
    'saved', sv.user_id is not null, 'share', coalesce(sv.share_progress, false),
    'level', private.pc_level(c.id),
    'positions', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'fen', p.fen, 'title', p.title, 'theme', p.theme, 'difficulty', p.difficulty,
        'tries', coalesce((select sum(r.tries) from public.results r where r.user_id = v_user and r.position_id = p.id), 0),
        'wins', coalesce((select sum(r.wins) from public.results r where r.user_id = v_user and r.position_id = p.id), 0),
        'wins_in_row', private.run_of(v_user, p.id)
      ) order by cp.sort_order)
      from public.player_course_positions cp join public.positions p on p.id = cp.position_id
     where cp.course_id = c.id), '[]'::jsonb));
end;
$function$;

-- Stop sharing isn't offered for a playendgames+ course
create or replace function public.share_player_course(p_id text, p_share boolean)
returns text language plpgsql security definer set search_path to '' as $function$
declare c public.player_courses;
begin
  select * into c from public.player_courses where id = p_id and owner = auth.uid();
  if c.id is null then raise exception 'That course isn''t yours'; end if;
  if c.status = 'hidden' then raise exception 'This course has been hidden'; end if;
  if not coalesce(p_share, false) and c.official then raise exception 'A playendgames+ course stays shared'; end if;
  if coalesce(p_share, false) and c.status <> 'shared'
     and (select count(*) from public.player_course_positions where course_id = p_id) < 4 then
    raise exception 'A course needs at least 4 positions to share';
  end if;
  update public.player_courses set status = case when p_share then 'shared' else 'draft' end, updated_at = now() where id = p_id;
  return case when p_share then 'shared' else 'draft' end;
end;
$function$;

-- Make one of your courses a playendgames+ course (admins only), copying its D and U positions as T positions
create or replace function public.admin_set_course_official(p_id text, p_on boolean)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
  v_user uuid := auth.uid();
  c public.player_courses;
  r record; t text; made int := 0; reused int := 0;
begin
  if not private.is_admin() then raise exception 'Admins only'; end if;
  select * into c from public.player_courses where id = p_id and owner = v_user;
  if c.id is null then raise exception 'That course isn''t yours'; end if;
  if c.status = 'hidden' then raise exception 'This course has been hidden'; end if;
  if coalesce(p_on, false) then
    for r in select cp.position_id, cp.sort_order, p.* from public.player_course_positions cp join public.positions p on p.id = cp.position_id
              where cp.course_id = p_id and left(cp.position_id, 1) <> 'T' order by cp.sort_order loop
      select p.id into t from public.positions p where left(p.id, 1) = 'T' and p.fen_key = r.fen_key order by p.created_at limit 1;
      if t is null then
        insert into public.positions (id, fen, is_daily, created_by, title, daily_date, difficulty, start_eval, source, notes, set_by_name,
                                      theme, tip, status, training_course)
        values (public.new_position_id('T'), r.fen, false, v_user,
                coalesce(nullif(left(btrim(r.title), 60), ''), left(private.fen_title(r.fen), 60)), null, r.difficulty, r.start_eval,
                r.source, r.notes, null, r.theme, r.tip, 'confirmed', null)
        returning id into t;
        made := made + 1;
      else
        reused := reused + 1;
      end if;
      if exists (select 1 from public.player_course_positions x where x.course_id = p_id and x.position_id = t) then
        delete from public.player_course_positions where course_id = p_id and position_id = r.position_id;   -- already in it
      else
        update public.player_course_positions set position_id = t where course_id = p_id and position_id = r.position_id;
      end if;
    end loop;
  end if;
  update public.player_courses set official = coalesce(p_on, false),
         status = case when coalesce(p_on, false) then 'shared' else status end, updated_at = now() where id = p_id;
  return jsonb_build_object('official', coalesce(p_on, false), 'made', made, 'reused', reused);
end;
$function$;

create or replace function public.admin_player_courses()
returns jsonb language plpgsql stable security definer set search_path to '' as $function$
begin
  if not private.is_admin() then raise exception 'Admins only'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', c.name, 'description', c.description, 'status', c.status, 'official', c.official, 'by', c.by_name,
      'owner', coalesce(pr.player_name, pr.first_name, '–'), 'created_at', c.created_at,
      'positions', (select count(*) from public.player_course_positions cp where cp.course_id = c.id),
      'doing', (select count(*) from public.profiles p where p.training_course = c.id and p.id <> c.owner)
    ) order by c.created_at desc)
    from public.player_courses c left join public.profiles pr on pr.id = c.owner), '[]'::jsonb);
end;
$function$;

revoke all on function public.admin_set_course_official(text, boolean) from public, anon;
grant execute on function public.admin_set_course_official(text, boolean) to authenticated, service_role;
