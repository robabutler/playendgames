-- playendgames+ v8.9.1 – a played training position is archived instead of deleted (item 4 of the v8.9.1 list)
--
-- positions.status can also be 'archived': a training position an admin deleted after it had been played.
-- Courses (my_courses, my_course_positions) and the Recommended game already use only 'confirmed' ones, so
-- it goes from both. Players' results and favourites stay, and so do player courses it is already in.
-- Restore on the admin page is admin_confirm_position. No existing row changes; live's version keeps working.
-- The larger functions are changed by editing their current definition, so nothing else in them moves.

alter table public.positions drop constraint if exists positions_status_check;
alter table public.positions add constraint positions_status_check
  check (status in ('confirmed', 'provisional', 'archived') and (status <> 'archived' or left(id, 1) = 'T'));

create or replace function public.admin_archive_position(p_id text)
returns public.positions language plpgsql security definer set search_path to '' as $function$
declare r public.positions;
begin
  if not private.is_admin() then
    raise exception 'not_admin' using detail = 'Only admins can archive positions.';
  end if;
  update public.positions set status = 'archived' where id = p_id and left(id, 1) = 'T' returning * into r;
  if r.id is null then raise exception 'not_found' using detail = 'That training position wasn’t found.'; end if;
  return r;
end;
$function$;
revoke all on function public.admin_archive_position(text) from public, anon;
grant execute on function public.admin_archive_position(text) to authenticated, service_role;

-- An archived position can't be newly added to a player course …
create or replace function private.pc_allowed(pid text, uid uuid)
returns boolean language sql stable security definer set search_path to '' as $function$
  select exists (select 1 from public.positions p where p.id = pid and p.status <> 'archived'
                  and (left(p.id, 1) in ('D', 'T') or (left(p.id, 1) = 'U' and p.created_by = uid)))
$function$;

do $$
declare d text;
begin
  -- … but saving a course that already has it (a new order, say) keeps it
  d := pg_get_functiondef('public.set_course_positions(text,text[])'::regprocedure);
  if position('already in it' in d) = 0 then
    d := replace(d, 'where not private.pc_allowed(x, v_user) limit 1;',
      'where not private.pc_allowed(x, v_user)
     and not exists (select 1 from public.player_course_positions o where o.course_id = p_id and o.position_id = x)   -- v8.9.1: already in it
   limit 1;');
    if position('already in it' in d) = 0 then raise exception 'set_course_positions has changed'; end if;
    execute d;
  end if;

  -- The same pieces as an archived position: say so, as it can be restored
  d := pg_get_functiondef('public.admin_save_position(text,text,text,date,text,numeric,text,text,text,text,text,text,text,text)'::regprocedure);
  if position('archived' in d) = 0 then
    d := replace(d, $r$' (no date yet)') else '' end$r$, $r$' (no date yet)') when p.status = 'archived' then ', which is archived (Restore on its page brings it back)' else '' end$r$);
    if position('archived' in d) = 0 then raise exception 'admin_save_position has changed'; end if;
    execute d;
  end if;

  -- Its tip or study still opens for players who have it in a player course or from a link
  d := pg_get_functiondef('private.can_see_extras(public.positions)'::regprocedure);
  if position('archived' in d) = 0 then
    d := replace(d, $r$p.status = 'confirmed'$r$, $r$p.status in ('confirmed', 'archived')$r$);
    if position('archived' in d) = 0 then raise exception 'can_see_extras has changed'; end if;
    execute d;
  end if;
end $$;
