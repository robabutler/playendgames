-- playendgames+ v9.6 (Rob, 26–27 December 2026)
-- 1. Notes in a table only admins can read (step 1 of 2: positions.notes is still written too, so v9.5.1 on live
--    keeps working; 20261227_v9.6_after_live.sql is step 2)
-- 2. Featured courses: a maker allows it, an admin features it
-- 3. Daily endgames won: a first win at a daily counts whenever it comes, if a try there was finished on its own day
-- Only adds things: v9.5.1 keeps working with it, and v9.6 works without it (no featuring, no late wins).

/* ---------- 1. Notes ---------- */
create table if not exists public.position_notes (
  position_id text primary key references public.positions(id) on update cascade on delete cascade,
  note        text not null check (btrim(note) <> ''),
  updated_at  timestamptz not null default now()
);
alter table public.position_notes enable row level security;
revoke all on public.position_notes from public, anon, authenticated;
grant select on public.position_notes to authenticated;
grant all on public.position_notes to service_role;   -- the gap filler (playendgames-tools)
drop policy if exists "Admins can see notes" on public.position_notes;
create policy "Admins can see notes" on public.position_notes
  for select to authenticated using ((select private.is_admin()));

insert into public.position_notes (position_id, note)
select id, notes from public.positions where btrim(coalesce(notes, '')) <> ''
on conflict (position_id) do nothing;

do $$
declare d text; n text;
begin
  if exists (select 1 from public.positions p left join public.position_notes x on x.position_id = p.id
              where btrim(coalesce(p.notes, '')) <> '' and x.note is distinct from p.notes) then
    raise exception 'position_notes: a note was not copied word for word';
  end if;
  d := pg_get_functiondef('public.admin_save_position(text,text,text,date,text,numeric,text,text,text,text,text,text,text,text)'::regprocedure);
  if position('position_notes' in d) = 0 then
    n := regexp_replace(d, E'  return r;\nend;', E'  -- v9.6: Notes, where only admins can read them\n'
      || E'  if nullif(btrim(p_notes), '''') is null then\n    delete from public.position_notes where position_id = r.id;\n'
      || E'  else\n    insert into public.position_notes as x (position_id, note) values (r.id, btrim(p_notes))\n'
      || E'    on conflict (position_id) do update set note = excluded.note, updated_at = now() where x.note <> excluded.note;\n  end if;\n'
      || E'  return r;\nend;');
    if n = d then raise exception 'admin_save_position: nothing replaced'; end if;
    execute n;
  end if;
end $$;

/* ---------- 2. Featured courses ---------- */
alter table public.player_courses
  add column if not exists feature_ok boolean not null default false,       -- the maker allows it
  add column if not exists featured_at timestamptz,                         -- featured by an admin; null: not
  add column if not exists feature_changed boolean not null default false;  -- its positions changed since

create or replace function private.pc_featured(code text) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.player_courses c
                  where c.id = code and c.status = 'shared' and c.feature_ok and c.featured_at is not null and not c.official)
$$;

-- However it happens (Edit course, Stop sharing, Hide …): what every player sees changed, or it may no longer be
-- featured, so it comes out until an admin features it again. Stop sharing also takes back the maker's yes
create or replace function private.pc_unfeature() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  if new.status = 'draft' then new.feature_ok := false; end if;
  if new.featured_at is not null and (new.status <> 'shared' or not new.feature_ok or new.official
       or new.name is distinct from old.name or new.description is distinct from old.description or new.by_name is distinct from old.by_name) then
    new.featured_at := null;
  end if;
  if new.featured_at is null then new.feature_changed := false; end if;
  return new;
end $$;
drop trigger if exists player_courses_unfeature on public.player_courses;
create trigger player_courses_unfeature before update on public.player_courses
  for each row execute function private.pc_unfeature();

-- Positions put in, taken out or moved, or a maker's own position's title or tip: only marked for the admin
create or replace function private.pc_mark_changed() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  if tg_table_name = 'positions' then
    update public.player_courses c set feature_changed = true
     where c.featured_at is not null and not c.feature_changed
       and exists (select 1 from public.player_course_positions cp where cp.course_id = c.id and cp.position_id = new.id);
  else
    update public.player_courses c set feature_changed = true
     where c.id = coalesce(new.course_id, old.course_id) and c.featured_at is not null and not c.feature_changed;
  end if;
  return null;
end $$;
drop trigger if exists player_course_positions_changed on public.player_course_positions;
create trigger player_course_positions_changed after insert or update or delete on public.player_course_positions
  for each row execute function private.pc_mark_changed();
drop trigger if exists positions_course_changed on public.positions;
create trigger positions_course_changed after update of title, tip on public.positions
  for each row when (left(new.id, 1) = 'U' and (new.title is distinct from old.title or new.tip is distinct from old.tip))
  execute function private.pc_mark_changed();

-- The maker's tick on Edit course
create or replace function public.allow_course_feature(p_id text, p_ok boolean) returns boolean
language plpgsql security definer set search_path to '' as $$
declare c public.player_courses;
begin
  select * into c from public.player_courses where id = p_id and owner = auth.uid();
  if c.id is null then raise exception 'That course isn''t yours'; end if;
  if coalesce(p_ok, false) and c.status <> 'shared' then raise exception 'Share the course first'; end if;
  update public.player_courses set feature_ok = coalesce(p_ok, false) where id = p_id;
  return coalesce(p_ok, false);
end $$;
-- Admins: Feature (again: its changes have been looked at) and Stop featuring
create or replace function public.admin_feature_course(p_id text, p_on boolean) returns boolean
language plpgsql security definer set search_path to '' as $$
declare c public.player_courses;
begin
  if not private.is_admin() then raise exception 'Admins only'; end if;
  select * into c from public.player_courses where id = p_id for update;
  if c.id is null then raise exception 'That course wasn''t found'; end if;
  if coalesce(p_on, false) and (c.status <> 'shared' or not c.feature_ok or c.official) then
    raise exception 'Its maker has to share it and allow it to be featured first';
  end if;
  update public.player_courses set featured_at = case when p_on then coalesce(featured_at, now()) end, feature_changed = false where id = p_id;
  return coalesce(p_on, false);
end $$;
revoke all on function public.allow_course_feature(text, boolean), public.admin_feature_course(text, boolean) from public, anon;
grant execute on function public.allow_course_feature(text, boolean), public.admin_feature_course(text, boolean) to authenticated, service_role;
revoke all on function private.pc_featured(text), private.pc_unfeature(), private.pc_mark_changed() from public, anon, authenticated;

do $do$
declare d text; n text;
begin
  -- The lists: featured courses for everyone, signed out too ('saved': one you already have)
  d := pg_get_functiondef('public.my_courses()'::regprocedure);
  if position('pc_featured' in d) = 0 then
    n := replace(d, '(c.owner = me.uid) as mine,', '(c.owner = me.uid) as mine, private.pc_featured(c.id) as featured,
           exists (select 1 from public.player_course_saves s where s.user_id = me.uid and s.course_id = c.id) as saved,');
    n := replace(n, 'and (c.official' || E'\n', 'and (c.official or private.pc_featured(c.id)' || E'\n');
    n := replace(n, '''share'', coalesce(c.share, false),', '''share'', coalesce(c.share, false), ''saved'', c.saved, ''featured'', c.featured,');
    if n not like '%as saved,%' or n not like '%c.official or private.pc_featured%' or n not like '%''featured'', c.featured%' then raise exception 'my_courses not as expected'; end if;
    execute n;
  end if;
  d := pg_get_functiondef('public.my_player_courses()'::regprocedure);
  if position('pc_featured' in d) = 0 then
    n := replace(d, '''official'', c.official,', '''official'', c.official, ''feature_ok'', c.feature_ok, ''featured'', private.pc_featured(c.id),');
    if n = d then raise exception 'my_player_courses not as expected'; end if;
    execute n;
  end if;
  d := pg_get_functiondef('public.player_course(text)'::regprocedure);
  if position('pc_featured' in d) = 0 then
    n := replace(d, '''official'', c.official,', '''official'', c.official, ''featured'', private.pc_featured(c.id), ''feature_ok'', case when c.owner = v_user then c.feature_ok end,');
    if n = d then raise exception 'player_course not as expected'; end if;
    execute n;
  end if;
  d := pg_get_functiondef('public.admin_player_courses()'::regprocedure);
  if position('pc_featured' in d) = 0 then
    n := replace(d, '''official'', c.official,', '''official'', c.official, ''feature_ok'', c.feature_ok, ''featured'', private.pc_featured(c.id), ''feature_changed'', c.feature_changed,');
    if n = d then raise exception 'admin_player_courses not as expected'; end if;
    execute n;
  end if;

  -- Free: one shared course at a time, featured ones not counted. More than one can be left after a course stops
  -- being featured: the swap then names each one it takes off
  d := pg_get_functiondef('public.heart_course(text,boolean,boolean)'::regprocedure);
  if position('pc_featured' in d) = 0 then
    n := replace(d, 'if c.owner <> v_user and not c.official then', 'if c.owner <> v_user and not c.official and not private.pc_featured(c.id) then');
    n := regexp_replace(n, 'select x\.id, x\.name into o from .*? limit 1;', $r$select min(q.id) as id, string_agg(q.name, ' and ' order by q.added_at) as name into o from (
          select x.id, x.name, s.added_at, h.course_id is not null as hearted,
                 row_number() over (order by h.course_id is not null desc, s.added_at desc) as n
            from public.player_course_saves s join public.player_courses x on x.id = s.course_id
            left join private.course_hearts h on h.user_id = v_user and h.course_id = x.id
           where s.user_id = v_user and s.course_id <> p_course and x.owner <> v_user and not x.official and x.status = 'shared'
             and not private.pc_featured(x.id)) q
         where q.n = 1 or q.hearted;$r$);
    if n not like '%not private.pc_featured(c.id) then%' or n not like '%q.n = 1 or q.hearted%' then raise exception 'heart_course not as expected'; end if;
    execute n;
  end if;
  d := pg_get_functiondef('public.set_my_course(text)'::regprocedure);
  if position('pc_featured' in d) = 0 then
    n := replace(d, 'if not pro then', 'if not pro and not private.pc_featured(c.id) then');
    n := replace(n, 'o.owner <> v_user and not o.official;', 'o.owner <> v_user and not o.official and not private.pc_featured(o.id);');
    n := replace(n, '(o.owner = v_user or o.official)', '(o.owner = v_user or o.official or private.pc_featured(o.id))');
    if n not like '%not pro and not private.pc_featured(c.id)%' or n not like '%not o.official and not private.pc_featured(o.id);%'
       or n not like '%o.official or private.pc_featured(o.id))%' then raise exception 'set_my_course not as expected'; end if;
    execute n;
  end if;
end $do$;

/* ---------- 3. Daily endgames won ---------- */
-- Which dailies are in each player's count, so each counts once
create table if not exists private.daily_wins_counted (
  user_id     uuid not null references auth.users(id) on delete cascade,
  position_id text not null references public.positions(id) on update cascade on delete cascade,
  counted_at  timestamptz not null default now(),
  primary key (user_id, position_id)
);
create index if not exists daily_wins_counted_position on private.daily_wins_counted (position_id);
alter table private.daily_wins_counted enable row level security;
revoke all on private.daily_wins_counted from public, anon, authenticated;

-- A try finished at this daily on its own day (UK time). Each game has when it was saved; a try without its game
-- (before v4.16) goes by when its row was last changed. The day a try is saved for isn't enough: a game finished
-- just after midnight can be saved for the day before
create or replace function private.tried_on_day(uid uuid, pid text, d date) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (
    select 1 from public.results r
     where r.user_id = uid and r.position_id = pid
       and (exists (select 1 from jsonb_array_elements(case when jsonb_typeof(r.games) = 'array' then r.games else '[]'::jsonb end) g
                     where ((g ->> 'played_at')::timestamptz at time zone 'Europe/London')::date = d)
            or (r.day = d and jsonb_array_length(case when jsonb_typeof(r.games) = 'array' then r.games else '[]'::jsonb end) < r.tries
                and (r.updated_at at time zone 'Europe/London')::date = d)))
$$;

-- After a win: counts it if it should be, once (record_try)
create or replace function private.count_daily_win(uid uuid, pid text) returns void
language plpgsql security definer set search_path to '' as $$
declare d date;
begin
  select p.daily_date into d from public.positions p where p.id = pid;
  if d is null or d > public.puzzle_today() or not private.tried_on_day(uid, pid, d) then return; end if;
  insert into private.daily_wins_counted (user_id, position_id) values (uid, pid) on conflict do nothing;
  if not found then return; end if;
  update public.profiles set daily_wins = daily_wins + 1, daily_wins_last_day = greatest(daily_wins_last_day, d) where id = uid;
end $$;

-- Asked when a game at an earlier daily starts: would a win here add one?
create or replace function public.daily_win_open(p_position text) returns boolean
language sql stable security definer set search_path to '' as $$
  select auth.uid() is not null and exists (
    select 1 from public.positions p
     where p.id = p_position and p.daily_date <= public.puzzle_today() and private.tried_on_day(auth.uid(), p.id, p.daily_date)
       and not exists (select 1 from private.daily_wins_counted w where w.user_id = auth.uid() and w.position_id = p.id))
$$;
revoke all on function private.tried_on_day(uuid, text, date), private.count_daily_win(uuid, text) from public, anon, authenticated;
revoke all on function public.daily_win_open(text) from public, anon;
grant execute on function public.daily_win_open(text) to authenticated, service_role;

-- The wins so far, late ones too: a number can go up, never down
insert into private.daily_wins_counted (user_id, position_id)
select distinct r.user_id, r.position_id
  from public.results r join public.positions p on p.id = r.position_id
 where r.wins > 0 and p.daily_date <= public.puzzle_today() and private.tried_on_day(r.user_id, r.position_id, p.daily_date)
on conflict do nothing;
update public.profiles f set daily_wins = c.n
  from (select user_id, count(*)::int as n from private.daily_wins_counted group by user_id) c
 where c.user_id = f.id and c.n > f.daily_wins;

do $do$
declare d text; n text;
begin
  select pg_get_functiondef(p.oid) into strict d from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = 'record_try';
  if position('count_daily_win' in d) = 0 then
    n := regexp_replace(d, 'if p_result = ''win'' and p_day = public\.puzzle_today\(\).*?end if;',
      E'if p_result = ''win'' then   -- v9.6: today''s daily, or an earlier one tried on its day\n    perform private.count_daily_win(v_user, p_position_id);\n  end if;');
    if n = d then raise exception 'record_try: nothing replaced'; end if;
    execute n;
  end if;
end $do$;
