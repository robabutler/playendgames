-- playendgames+ v11.0: a P code for every playendgames+ course, and Guides.
-- Only adds things, so the version on live keeps working.

-- 1. P codes: P and 7 digits (players' courses are C). The worded id stays as the key everywhere.
alter table public.training_courses add column if not exists code text;
create or replace function private.course_code() returns trigger language plpgsql security definer set search_path to '' as $f$
begin
  if tg_op = 'UPDATE' and old.code is not null then new.code := old.code; return new; end if;   -- never changes, so links keep working
  loop
    new.code := 'P' || lpad((('x' || substr(md5(gen_random_uuid()::text), 1, 8))::bit(32)::bigint % 10000000)::text, 7, '0');
    exit when not exists (select 1 from public.training_courses c where c.code = new.code);
  end loop;
  return new;
end $f$;
drop trigger if exists training_courses_code on public.training_courses;
create trigger training_courses_code before insert or update on public.training_courses for each row execute function private.course_code();
update public.training_courses set code = null where code is null;   -- the trigger fills them in
alter table public.training_courses alter column code set not null;
alter table public.training_courses drop constraint if exists training_courses_code_key;
alter table public.training_courses add constraint training_courses_code_key unique (code);
alter table public.training_courses drop constraint if exists training_courses_code_check;
alter table public.training_courses add constraint training_courses_code_check check (code ~ '^P[0-9]{7}$');

-- my_courses() sends the code too
do $do$
declare d text := pg_get_functiondef('public.my_courses()'::regprocedure);
begin
  if position('''code'', c.code' in d) = 0 then
    if position('''kind'', ''official'', ''place'', c.place,' in d) = 0 then raise exception 'my_courses() is not as expected'; end if;
    execute replace(d, '''kind'', ''official'', ''place'', c.place,', '''kind'', ''official'', ''code'', c.code, ''place'', c.place,');
  end if;
end $do$;

-- 2. Guides. The columns are the draft; published is what the website shows (a copy made by Publish)
create table if not exists public.guides (
  id text primary key check (id ~ '^G[0-9]{7}$'),
  title text not null check (char_length(title) between 1 and 80),
  subtitle text not null default '' check (char_length(subtitle) <= 200),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60),
  position_id text references public.positions(id) on delete set null,
  course text check (course ~ '^[PC][0-9]{7}$'),
  boxes jsonb not null default '[{},{},{},{}]' check (jsonb_typeof(boxes) = 'array' and jsonb_array_length(boxes) = 4),
  key_word text check (key_word in ('Evaluate', 'Attack', 'Defend', 'Weaken', 'Simplify')),
  key_text text not null default '' check (char_length(key_text) <= 160),
  status text not null default 'draft' check (status in ('draft', 'published')),
  published jsonb,
  first_published_at timestamptz,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.guides is 'One-page guides (playendgames+ v11.0): the draft, and the published copy. Not covered by the GPL. Written only by the admin_ functions.';
alter table public.guides enable row level security;
revoke all on public.guides from anon, authenticated;
grant select on public.guides to authenticated;
drop policy if exists "Admins can see guides" on public.guides;
create policy "Admins can see guides" on public.guides for select to authenticated using ((select private.is_admin()));

-- The words a player reads in a box: without the codes and the ** round bold words
create or replace function private.guide_length(t text) returns integer language sql immutable set search_path to '' as $f$
  select char_length(btrim(regexp_replace(regexp_replace(replace(coalesce(t, ''), '**', ''), '\[[^\]]*\]', '', 'g'), '\s+', ' ', 'g')))
$f$;

create or replace function public.admin_save_guide(p_id text, p_guide jsonb) returns public.guides
language plpgsql security definer set search_path to '' as $f$
declare r public.guides; v_id text := nullif(btrim(p_id), ''); v_slug text := lower(btrim(coalesce(p_guide->>'slug', ''))); v_boxes jsonb;
begin
  if not private.is_admin() then raise exception 'not_admin' using detail = 'Only admins can save guides.'; end if;
  if nullif(btrim(p_guide->>'title'), '') is null then raise exception 'no_title' using detail = 'Give the guide a title.'; end if;
  if v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(v_slug) > 60 then
    raise exception 'bad_slug' using detail = 'The web address can only have small letters, numbers and single hyphens.'; end if;
  if exists (select 1 from public.guides g where g.slug = v_slug and g.id is distinct from v_id) then
    raise exception 'slug_taken' using detail = 'Another guide already has that web address.'; end if;
  if nullif(p_guide->>'position_id', '') is not null and not exists (select 1 from public.positions p where p.id = p_guide->>'position_id' and left(p.id, 1) in ('T', 'D')) then
    raise exception 'no_position' using detail = 'There’s no position with that code.'; end if;
  if nullif(p_guide->>'course', '') is not null and not exists (select 1 from public.training_courses c where c.code = p_guide->>'course')
     and not exists (select 1 from public.player_courses c where c.id = p_guide->>'course') then
    raise exception 'no_course' using detail = 'That course wasn’t found.'; end if;
  select jsonb_agg(jsonb_build_object('head', left(btrim(coalesce(b->>'head', '')), 40), 'text', left(coalesce(b->>'text', ''), 1000)) order by n) into v_boxes
    from (select n, coalesce(p_guide->'boxes'->(n - 1), '{}'::jsonb) b from generate_series(1, 4) n) x;
  if v_id is null then
    loop
      v_id := 'G' || lpad((('x' || substr(md5(gen_random_uuid()::text), 1, 8))::bit(32)::bigint % 10000000)::text, 7, '0');
      exit when not exists (select 1 from public.guides g where g.id = v_id);
    end loop;
    insert into public.guides (id, title, slug) values (v_id, btrim(p_guide->>'title'), v_slug);
  end if;
  select * into r from public.guides g where g.id = v_id for update;
  if r.id is null then raise exception 'not_found' using detail = 'That guide wasn’t found.'; end if;
  if r.first_published_at is not null and r.slug <> v_slug then
    raise exception 'slug_fixed' using detail = 'This guide has been published, so its web address can’t change.'; end if;
  update public.guides g set title = btrim(p_guide->>'title'), subtitle = btrim(coalesce(p_guide->>'subtitle', '')), slug = v_slug,
         position_id = nullif(p_guide->>'position_id', ''), course = nullif(p_guide->>'course', ''), boxes = v_boxes,
         key_word = nullif(p_guide->>'key_word', ''), key_text = btrim(coalesce(p_guide->>'key_text', '')), updated_at = now()
   where g.id = v_id returning * into r;
  return r;
end $f$;

-- Publish copies the saved draft to published; p_on false takes the guide off the website (the draft stays)
create or replace function public.admin_publish_guide(p_id text, p_on boolean default true) returns public.guides
language plpgsql security definer set search_path to '' as $f$
declare r public.guides; p public.positions; n integer;
begin
  if not private.is_admin() then raise exception 'not_admin' using detail = 'Only admins can publish guides.'; end if;
  select * into r from public.guides g where g.id = p_id for update;
  if r.id is null then raise exception 'not_found' using detail = 'That guide wasn’t found.'; end if;
  if not p_on then
    update public.guides g set status = 'draft', published = null, published_at = null where g.id = p_id returning * into r;
    return r;
  end if;
  select * into p from public.positions x where x.id = r.position_id;
  if p.id is null then raise exception 'no_position' using detail = 'Choose the position first: the Play button and QR code open it.'; end if;
  if p.is_daily and (p.daily_date is null or p.daily_date >= public.puzzle_today()) then
    raise exception 'daily_not_past' using detail = 'That daily position’s day isn’t over, so a guide would give it away.'; end if;
  if r.subtitle = '' or r.key_word is null or r.key_text = '' then raise exception 'not_finished' using detail = 'Fill in the subtitle, the key word and why.'; end if;
  for n in 0..3 loop
    if coalesce(r.boxes->n->>'head', '') = '' or private.guide_length(r.boxes->n->>'text') = 0 or coalesce(r.boxes->n->>'text', '') !~* '\[\s*board\s*:' then
      raise exception 'not_finished' using detail = 'Box ' || (n + 1) || ' needs a heading, a board and some words.'; end if;
    if private.guide_length(r.boxes->n->>'text') > 250 then
      raise exception 'too_long' using detail = 'Box ' || (n + 1) || ' is over 250 characters.'; end if;
  end loop;
  update public.guides g set status = 'published', published_at = now(), first_published_at = coalesce(g.first_published_at, now()),
         published = jsonb_build_object('id', r.id, 'slug', r.slug, 'title', r.title, 'subtitle', r.subtitle, 'boxes', r.boxes,
           'key_word', r.key_word, 'key_text', r.key_text, 'course', r.course,
           'position', jsonb_build_object('id', p.id, 'fen', p.fen, 'difficulty', p.difficulty))
   where g.id = p_id returning * into r;
  return r;
end $f$;

create or replace function public.admin_delete_guide(p_id text) returns boolean
language plpgsql security definer set search_path to '' as $f$
begin
  if not private.is_admin() then raise exception 'not_admin' using detail = 'Only admins can delete guides.'; end if;
  if exists (select 1 from public.guides g where g.id = p_id and g.status = 'published') then
    raise exception 'published' using detail = 'Take it off the website first.'; end if;
  delete from public.guides g where g.id = p_id;
  return found;
end $f$;

-- What anyone can read: published guides only, never a draft
create or replace function public.guide_list(p_course text default null) returns jsonb
language sql stable security definer set search_path to '' as $f$
  select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'slug', g.published->>'slug', 'title', g.published->>'title', 'subtitle', g.published->>'subtitle',
           'course', g.published->>'course', 'published_at', g.published_at) order by g.published->>'title'), '[]'::jsonb)
    from public.guides g where g.status = 'published' and (p_course is null or g.published->>'course' = p_course)
$f$;
create or replace function public.guide_page(p_slug text) returns jsonb
language sql stable security definer set search_path to '' as $f$
  select g.published || jsonb_build_object('published_at', g.published_at,
      'course', coalesce((select jsonb_build_object('code', c.code, 'name', c.name) from public.training_courses c where c.code = g.published->>'course' and c.status = 'live'),
                         (select jsonb_build_object('code', c.id, 'name', c.name) from public.player_courses c where c.id = g.published->>'course' and c.status = 'shared')),
      'others', coalesce((select jsonb_agg(jsonb_build_object('slug', o.published->>'slug', 'title', o.published->>'title') order by o.published->>'title')
                            from public.guides o where o.status = 'published' and o.id <> g.id), '[]'::jsonb))
    from public.guides g where g.status = 'published' and g.slug = p_slug
$f$;
revoke all on function public.admin_save_guide(text, jsonb), public.admin_publish_guide(text, boolean), public.admin_delete_guide(text) from public, anon;
grant execute on function public.admin_save_guide(text, jsonb), public.admin_publish_guide(text, boolean), public.admin_delete_guide(text) to authenticated;
revoke all on function public.guide_list(text), public.guide_page(text) from public;
grant execute on function public.guide_list(text), public.guide_page(text) to anon, authenticated;
notify pgrst, 'reload schema';
