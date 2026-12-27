-- playendgames+ v9.6, step 2: ONLY once v9.6 is live, and playendgames-tools writes to position_notes
-- (v9.5.1 on live still reads positions.notes and has "Make it a playendgames+ course").
-- Not applied anywhere yet. Needs Rob's go-ahead.

-- Any note written the old way since step 1
insert into public.position_notes (position_id, note)
select id, notes from public.positions where btrim(coalesce(notes, '')) <> ''
on conflict (position_id) do nothing;

do $$
declare d text; n text;
begin
  if exists (select 1 from public.positions p left join public.position_notes x on x.position_id = p.id
              where btrim(coalesce(p.notes, '')) <> '' and x.note is distinct from p.notes) then
    raise exception 'A note differs between the two places: look at it before clearing';
  end if;
  d := pg_get_functiondef('public.admin_save_position(text,text,text,date,text,numeric,text,text,text,text,text,text,text,text)'::regprocedure);
  n := replace(d, 'nullif(btrim(p_source), ''''), nullif(btrim(p_notes), ''''), nullif(btrim(p_set_by_name), '''')', 'nullif(btrim(p_source), ''''), null, nullif(btrim(p_set_by_name), '''')');
  n := regexp_replace(n, 'notes +=  ?nullif\(btrim\(p_notes\), ''''\),', 'notes       = null,');
  if n not like '%, null, nullif(btrim(p_set_by_name)%' or n not like '%notes       = null,%' then raise exception 'admin_save_position not as expected'; end if;
  execute n;
end $$;
update public.positions set notes = null where notes is not null;

drop function if exists public.admin_set_course_official(text, boolean);
