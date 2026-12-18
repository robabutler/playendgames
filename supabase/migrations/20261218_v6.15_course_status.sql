-- playendgames+ v6.15 – a course is Live or In development (v6.15 list item 4)
--
-- training_courses.status: 'live' or 'development' (default). Set on the admin page's Add/edit course box.
-- Only stored and shown on the admin page in v6.15; from v6.16 players are offered Live courses only.
-- King and pawn beginner is set to Live: it will be every player's default course (v6.16).
--
-- Only adds a column, so live v6.14 keeps working (it never asks for status), and v6.15 works
-- before this is applied (it asks for the courses again without status).

alter table public.training_courses add column if not exists status text not null default 'development';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'training_courses_status_check') then
    alter table public.training_courses add constraint training_courses_status_check check (status in ('live', 'development'));
  end if;
end $$;
update public.training_courses set status = 'live' where id = 'kp-beginner';
