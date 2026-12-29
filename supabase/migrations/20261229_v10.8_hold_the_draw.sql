-- playendgames+ v10.8: Hold the draw. record_try leaves the player rating alone for a game whose aim was to hold a draw
-- ([Goal "Hold"] in its PGN, js/hold.js). A held draw is saved as a win, which would otherwise raise it. Nothing else changes.
do $do$
declare d text; n text;
begin
  select pg_get_functiondef(p.oid) into strict d from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = 'record_try';
  if position('[Goal "Hold"]' in d) = 0 then
    n := replace(d, 'if v_first and p_strength = ''2200'' then',
      'if v_first and p_strength = ''2200'' and coalesce(v_game ->> ''pgn'', '''') not like ''%[Goal "Hold"]%'' then   -- v10.8: not a draw to hold');
    if n = d then raise exception 'record_try: nothing replaced'; end if;
    execute n;
  end if;
end $do$;
