-- playendgames+ v11.1: up to three courses for a guide, in order. The first is still in course too, so a page
-- from before v11.1 goes on working. The guides already made keep their course as the first.
alter table public.guides add column if not exists courses text[] not null default '{}';
update public.guides set courses = array[course] where course is not null and courses = '{}';
update public.guides set published = published || jsonb_build_object('courses', case when published->>'course' is null then '[]'::jsonb else jsonb_build_array(published->>'course') end)
 where published is not null and not published ? 'courses';
alter table public.guides drop constraint if exists guides_courses_check;
alter table public.guides add constraint guides_courses_check check (cardinality(courses) <= 3);

create or replace function public.admin_save_guide(p_id text, p_guide jsonb) returns public.guides
language plpgsql security definer set search_path to '' as $f$
declare r public.guides; v_id text := nullif(btrim(p_id), ''); v_slug text := lower(btrim(coalesce(p_guide->>'slug', ''))); v_boxes jsonb; v_courses text[];
begin
  if not private.is_admin() then raise exception 'not_admin' using detail = 'Only admins can save guides.'; end if;
  if nullif(btrim(p_guide->>'title'), '') is null then raise exception 'no_title' using detail = 'Give the guide a title.'; end if;
  if v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(v_slug) > 60 then
    raise exception 'bad_slug' using detail = 'The web address can only have small letters, numbers and single hyphens.'; end if;
  if exists (select 1 from public.guides g where g.slug = v_slug and g.id is distinct from v_id) then
    raise exception 'slug_taken' using detail = 'Another guide already has that web address.'; end if;
  if nullif(p_guide->>'position_id', '') is not null and not exists (select 1 from public.positions p where p.id = p_guide->>'position_id' and left(p.id, 1) in ('T', 'D')) then
    raise exception 'no_position' using detail = 'There’s no position with that code.'; end if;
  -- its courses, in order, without blanks; a page from before v11.1 sends one, as course
  select coalesce(array_agg(btrim(x.c) order by x.n), '{}') into v_courses
    from jsonb_array_elements_text(case when jsonb_typeof(p_guide->'courses') = 'array' then p_guide->'courses' else jsonb_build_array(coalesce(p_guide->>'course', '')) end) with ordinality x(c, n)
   where btrim(x.c) <> '';
  if cardinality(v_courses) > 3 then raise exception 'too_many_courses' using detail = 'A guide can have up to three courses.'; end if;
  if (select count(distinct c) from unnest(v_courses) c) < cardinality(v_courses) then
    raise exception 'same_course' using detail = 'Choose each course only once.'; end if;
  if exists (select 1 from unnest(v_courses) v(code) where not exists (select 1 from public.training_courses c where c.code = v.code)
     and not exists (select 1 from public.player_courses c where c.id = v.code)) then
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
         position_id = nullif(p_guide->>'position_id', ''), course = v_courses[1], courses = v_courses, boxes = v_boxes,
         key_word = nullif(p_guide->>'key_word', ''), key_text = btrim(coalesce(p_guide->>'key_text', '')), updated_at = now()
   where g.id = v_id returning * into r;
  return r;
end $f$;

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
           'key_word', r.key_word, 'key_text', r.key_text, 'course', r.course, 'courses', to_jsonb(r.courses),
           'position', jsonb_build_object('id', p.id, 'fen', p.fen, 'difficulty', p.difficulty))
   where g.id = p_id returning * into r;
  return r;
end $f$;

-- A course's guides: whichever of their courses it is
create or replace function public.guide_list(p_course text default null) returns jsonb
language sql stable security definer set search_path to '' as $f$
  select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'slug', g.published->>'slug', 'title', g.published->>'title', 'subtitle', g.published->>'subtitle',
           'course', g.published->>'course', 'courses', g.published->'courses', 'published_at', g.published_at) order by g.published->>'title'), '[]'::jsonb)
    from public.guides g where g.status = 'published' and (p_course is null or g.published->'courses' @> to_jsonb(p_course))
$f$;

-- courses: those players can open (live, or a shared player course); course: the first of them
create or replace function public.guide_page(p_slug text) returns jsonb
language sql stable security definer set search_path to '' as $f$
  select g.published || jsonb_build_object('published_at', g.published_at, 'course', cs.list->0, 'courses', cs.list,
      'others', coalesce((select jsonb_agg(jsonb_build_object('slug', o.published->>'slug', 'title', o.published->>'title') order by o.published->>'title')
                            from public.guides o where o.status = 'published' and o.id <> g.id), '[]'::jsonb))
    from public.guides g
   cross join lateral (select coalesce(jsonb_agg(jsonb_build_object('code', x.code, 'name', coalesce(t.name, p.name)) order by x.n), '[]'::jsonb) list
           from jsonb_array_elements_text(g.published->'courses') with ordinality x(code, n)
           left join public.training_courses t on t.code = x.code and t.status = 'live'
           left join public.player_courses p on p.id = x.code and p.status = 'shared'
          where coalesce(t.name, p.name) is not null) cs
   where g.status = 'published' and g.slug = p_slug
$f$;
-- who may call each function is as in v11.0 (create or replace keeps it)
notify pgrst, 'reload schema';
