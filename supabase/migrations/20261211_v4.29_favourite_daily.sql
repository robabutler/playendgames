-- v4.29: favouriting a daily position from its FEN favourites the daily position itself
-- Applied to playendgames-live (xsxnqamuvterdsabmdyt) on 11 December 2026.
--
-- Before: the site knows a position's code only for your favourites and today's endgame. Any
-- other position (e.g. a future daily opened in admin) was sent here as a FEN, and this made a
-- "Set up by you" copy with a new U code: no rating, and games played from it counted against
-- the copy, not the daily.
-- Now: if a daily (D) position with the same layout exists and the caller may see it, that is
-- favourited instead. "May see" is exactly the positions table's read rules: today's for
-- everyone, past ones for Pro and admin accounts, any for admins. Otherwise a U copy as before
-- (so a Free player can't use this to see a past daily).
-- Also: Rob's three copies made this way on 11 December (no games recorded against them) are
-- switched to their daily positions and removed.

create or replace function public.favourite_position(p_fen text)
returns table (id text, fen text, title text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  uid uuid := auth.uid();
  f text := btrim(regexp_replace(coalesce(p_fen, ''), '\s+', ' ', 'g'));
  parts text[];
  board text;
  pid text;
  acct text;
begin
  if uid is null then raise exception 'Not signed in'; end if;

  -- Fill in missing move counters, as the site does
  parts := string_to_array(f, ' ');
  if array_length(parts, 1) = 4 then f := f || ' 0 1';
  elsif array_length(parts, 1) = 5 then f := f || ' 1'; end if;
  parts := string_to_array(f, ' ');
  board := parts[1];

  -- A basic check of the FEN (the site checks it fully with chess.js before this)
  if array_length(parts, 1) <> 6
     or board !~ '^([pnbrqkPNBRQK1-8]+/){7}[pnbrqkPNBRQK1-8]+$'
     or parts[2] not in ('w', 'b')
     or parts[3] !~ '^(-|K?Q?k?q?)$' or parts[3] = ''
     or parts[4] !~ '^(-|[a-h][36])$'
     or private.fen_count(f, 'K') <> 1 or private.fen_count(f, 'k') <> 1
     or exists (select 1 from unnest(string_to_array(board, '/')) rk
                where (select sum(case when ch ~ '[1-8]' then ch::int else 1 end)
                       from regexp_split_to_table(rk, '') ch) <> 8) then
    raise exception 'invalid_fen' using detail = 'That position isn’t valid.';
  end if;

  -- v4.29: a daily position with this layout that the caller may see (the table's read rules)
  select pr.account_type into acct from public.profiles pr where pr.id = uid;
  select p.id into pid from public.positions p
  where left(p.id, 1) = 'D' and p.fen_key = private.fen_key(f) and p.daily_date is not null
    and (private.is_admin()
         or p.daily_date = public.puzzle_today()
         or (p.daily_date < public.puzzle_today() and acct in ('pro', 'admin')))
  order by p.daily_date desc
  limit 1;

  if pid is null then
    -- One U code per position; two players at once can't make two
    insert into public.positions as p (id, fen, is_daily, created_by)
    values ('new', f, false, uid)
    on conflict (fen_key) where left(id, 1) = 'U' do nothing;

    select p.id into pid from public.positions p
    where left(p.id, 1) = 'U' and p.fen_key = private.fen_key(f);
  end if;

  -- Add to favourites (the Free limit is checked by the favourites trigger)
  if not exists (select 1 from public.favourites fv where fv.user_id = uid and fv.position_id = pid) then
    insert into public.favourites (user_id, position_id) values (uid, pid);
  end if;

  return query select p.id, p.fen, p.title from public.positions p where p.id = pid;
end;
$$;
revoke execute on function public.favourite_position(text) from public, anon;
grant execute on function public.favourite_position(text) to authenticated, service_role;

-- One-off: the three copies made on 11 December become favourites of their daily positions
-- (the copy's favourite is removed before the daily's is added, so the Free limit can't get in the way)
do $$
declare r record; f record;
begin
  for r in select * from (values ('U9091663', 'D6676244'), ('U8418532', 'D8758018'), ('U4524792', 'D9367407')) v(u, d) loop
    if exists (select 1 from public.results where position_id = r.u) then continue; end if;   -- games recorded: leave it
    for f in delete from public.favourites where position_id = r.u returning user_id, created_at loop
      insert into public.favourites (user_id, position_id, created_at) values (f.user_id, r.d, f.created_at)
        on conflict do nothing;
    end loop;
    delete from public.positions where id = r.u;
  end loop;
end $$;
