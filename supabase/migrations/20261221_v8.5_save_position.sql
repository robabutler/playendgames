-- playendgames+ v8.5 – save a position without making it a favourite
--
-- save_position(p_fen): Save on Set up a position. Finds or makes the position's U code, as
-- favourite_position does, but adds no current favourite, so the Free limit doesn't apply.
-- The position is kept in the player's archive: a favourites row whose removed_at is the same moment
-- as its created_at (never a current favourite), which the site shows as "Saved" rather than
-- "Added / Removed". The heart later brings that row to life with set_favourite / favourite_position.
-- mine is false, and nothing is kept, when the position is already a daily position the caller may see
-- or was set up by another player.
-- Only adds a function: no table or column changes, so the version on live keeps working.

create or replace function public.save_position(p_fen text)
returns table (id text, fen text, title text, mine boolean)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  uid uuid := auth.uid();
  f text := btrim(regexp_replace(coalesce(p_fen, ''), '\s+', ' ', 'g'));
  parts text[];
  board text;
  pid text;
  own boolean;
  acct text;
begin
  if uid is null then raise exception 'Not signed in'; end if;

  -- The same basic check of the FEN as favourite_position (the site checks it fully first)
  parts := string_to_array(f, ' ');
  if array_length(parts, 1) = 4 then f := f || ' 0 1';
  elsif array_length(parts, 1) = 5 then f := f || ' 1'; end if;
  parts := string_to_array(f, ' ');
  board := parts[1];
  if array_length(parts, 1) is distinct from 6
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

  -- A daily position with these pieces that the caller may see (the positions table's read rules)
  select pr.account_type into acct from public.profiles pr where pr.id = uid;
  select p.id into pid from public.positions p
  where left(p.id, 1) = 'D' and p.fen_key = private.fen_key(f) and p.daily_date is not null
    and (private.is_admin()
         or p.daily_date = public.puzzle_today()
         or (p.daily_date < public.puzzle_today() and acct in ('pro', 'admin')))
  order by p.daily_date desc
  limit 1;

  if pid is null then
    insert into public.positions as p (id, fen, is_daily, created_by)
    values ('new', f, false, uid)
    on conflict (fen_key) where left(id, 1) = 'U' do nothing;
    select p.id, coalesce(p.created_by = uid, false) into pid, own from public.positions p
    where left(p.id, 1) = 'U' and p.fen_key = private.fen_key(f);
  end if;

  -- Your own: kept in the archive (already a favourite or in the archive: left as it is)
  if own then
    insert into public.favourites (user_id, position_id, created_at, removed_at)
    values (uid, pid, now(), now())
    on conflict do nothing;
  end if;
  return query select p.id, p.fen, p.title, coalesce(own, false) from public.positions p where p.id = pid;
end;
$$;
revoke execute on function public.save_position(text) from public, anon;
grant execute on function public.save_position(text) to authenticated;
comment on function public.save_position(text) is 'Save on Set up a position (v8.5): keeps a position in the player''s archive without making it a favourite.';
