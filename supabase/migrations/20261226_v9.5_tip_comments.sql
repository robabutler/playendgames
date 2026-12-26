-- playendgames+ v9.5: Tip comments on the admin page (Rob, 26 December 2026)
-- What whoever drafted a position's tip wants Rob to know when reviewing it. No row: "No comments".
-- A table of its own, not a column on positions: players can read whole rows of positions, and these are
-- for admins only. Read-only through the site; written from the SQL side when a tip is drafted.
-- Only adds a table: the version on live keeps working.

create table if not exists public.position_tip_comments (
  position_id text primary key references public.positions(id) on update cascade on delete cascade,
  comment     text not null check (char_length(comment) <= 1000 and btrim(comment) <> ''),
  updated_at  timestamptz not null default now()
);
alter table public.position_tip_comments enable row level security;
revoke all on public.position_tip_comments from public, anon, authenticated;
grant select on public.position_tip_comments to authenticated;

drop policy if exists "Admins can see tip comments" on public.position_tip_comments;
create policy "Admins can see tip comments" on public.position_tip_comments
  for select to authenticated using ((select private.is_admin()));
