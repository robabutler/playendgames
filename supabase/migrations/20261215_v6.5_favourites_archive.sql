-- playendgames+ v6.5 – favourites archive
--
-- Removed favourites are kept instead of deleted, so Pro players and admins can see them again
-- (Show archive in My endgames) and bring one back.
--
-- 1. favourites.removed_at: empty = a current favourite; filled in when the player takes it off.
--    Favouriting it again empties it on the same row, so the original added date (created_at) stays.
--    Players can update their own rows (removed_at only).
-- 2. The Free limit (app_settings.free_favourites_limit, 10) counts current favourites only, and is
--    also checked when a removed favourite is brought back.
-- 3. favourite_position (a set-up position's heart): brings back a removed favourite rather than
--    adding a second row.
-- 4. set_favourite(p_id, p_on): add, bring back or remove a favourite by its code (the hearts on the
--    game, result, report and archive screens from v6.5).
-- Not changed: private.is_my_favourite (who may see a position, its par and its tip) still counts
-- removed favourites, so the archive can show them; removed favourites can still be chosen as a
-- daily position. Deleting a row (the live site before v6.5) still works.

-- 1 ---------------------------------------------------------------------------------------------
alter table public.favourites add column if not exists removed_at timestamptz;
comment on column public.favourites.removed_at is 'When the player took it off their favourites (v6.5); empty = a current favourite.';
create index if not exists favourites_current_idx on public.favourites (user_id) where removed_at is null;

grant update (removed_at) on public.favourites to authenticated;
drop policy if exists "Players can change their own favourites" on public.favourites;
create policy "Players can change their own favourites"
  on public.favourites for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- 2 ---------------------------------------------------------------------------------------------
create or replace function private.favourites_check_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  lim integer;
  n integer;
begin
  -- Only adding a current favourite, or bringing a removed one back, counts
  if tg_op = 'INSERT' and new.removed_at is not null then return new; end if;
  if tg_op = 'UPDATE' and not (old.removed_at is not null and new.removed_at is null) then return new; end if;
  if (select account_type from public.profiles where id = new.user_id) in ('pro', 'admin') then
    return new;
  end if;
  select free_favourites_limit into lim from public.app_settings limit 1;
  perform pg_advisory_xact_lock(hashtext(new.user_id::text));
  select count(*) into n from public.favourites where user_id = new.user_id and removed_at is null;
  if n >= coalesce(lim, 10) then
    raise exception 'favourites_limit' using detail = 'Free players can have up to ' || coalesce(lim, 10) || ' favourites.', errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function private.favourites_check_limit() from public, anon, authenticated;

drop trigger if exists favourites_check_limit on public.favourites;
create trigger favourites_check_limit before insert or update of removed_at on public.favourites
  for each row execute function private.favourites_check_limit();

-- 3 ---------------------------------------------------------------------------------------------
create or replace function public.favourite_position(p_fen text)
returns table (id text, fen text, title text)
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

  -- Add to favourites, or bring a removed one back (v6.5); the Free limit is checked by the trigger
  update public.favourites fv set removed_at = null
  where fv.user_id = uid and fv.position_id = pid and fv.removed_at is not null;
  if not found and not exists (select 1 from public.favourites fv where fv.user_id = uid and fv.position_id = pid) then
    insert into public.favourites (user_id, position_id) values (uid, pid);
  end if;

  return query select p.id, p.fen, p.title from public.positions p where p.id = pid;
end;
$$;

-- 4 ---------------------------------------------------------------------------------------------
create or replace function public.set_favourite(p_id text, p_on boolean)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Not signed in'; end if;
  if p_on then
    update public.favourites set removed_at = null
    where user_id = uid and position_id = p_id and removed_at is not null;
    if not found and not exists (select 1 from public.favourites where user_id = uid and position_id = p_id) then
      insert into public.favourites (user_id, position_id) values (uid, p_id);
    end if;
  else
    update public.favourites set removed_at = now()
    where user_id = uid and position_id = p_id and removed_at is null;
  end if;
end;
$$;
revoke all on function public.set_favourite(text, boolean) from public, anon;
grant execute on function public.set_favourite(text, boolean) to authenticated;
