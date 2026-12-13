-- v5.13: training positions' titles no longer start "Training: " (the game screen shows a target icon
-- before the title instead). Applied to playendgames-live (xsxnqamuvterdsabmdyt) on 13 December 2026.
-- admin_save_position now takes "Training: " off a title typed with it, rather than adding it, and a
-- new training position's default title is the pieces alone; the 34 existing titles are renamed.

do $$
declare
  d text := pg_get_functiondef('public.admin_save_position'::regproc);
  e text;
begin
  e := replace(d,
    $q$if new_title is not null and new_title !~* '^training:' then new_title := 'Training: ' || new_title; end if;$q$,
    $q$if new_title is not null then new_title := nullif(btrim(regexp_replace(new_title, '^training:\s*', '', 'i')), ''); end if;   -- v5.13: no "Training: " prefix$q$);
  e := replace(e, $q$Keep the title to 60 characters, “Training: ” included.$q$, $q$Keep the title to 60 characters.$q$);
  e := replace(e, $q$left('Training: ' || private.fen_title(f), 60)$q$, $q$left(private.fen_title(f), 60)$q$);
  if e = d or e ~ 'Training: '' \|\|' then raise exception 'admin_save_position not changed as expected'; end if;
  execute e;
end $$;

update public.positions set title = btrim(regexp_replace(title, '^training:\s*', '', 'i'))
where left(id, 1) = 'T' and title ~* '^training:';
