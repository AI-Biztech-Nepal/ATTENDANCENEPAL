-- One piece of colleague feedback per giver, per colleague, per NEPALI month (it used the English month).
--
-- Until a piece is released nothing else changes: giving the same colleague feedback again within the month replaces it, and the
-- giver can take it back. Both now follow the Nepali calendar, so feedback given on 20 Kartik and again on 3 Mangsir is two
-- pieces (two months), and 20 Mangsir and 3 Poush likewise, however the English months fall. Pieces already given stay as they
-- are: they are matched to a month by the day they were given.
--
-- The Nepali months come from a small table of their first and last days, BS 2080 to 2090 (April 2023 to April 2034), made with
-- the same calendar tables the website uses (the nepali-date-converter library). Past its end, or before it, a month is the
-- English month; extend the table (a row per month) before April 2034.
--
-- Run once, in the Supabase SQL editor, after 20261203180000_released_reviews.sql. Re-runnable. Do not run
-- 20261203180000_released_reviews.sql again after this: it brings the English month back.

create table if not exists bs_months (
  period_start date primary key,
  period_end date not null,
  constraint bs_months_order_check check (period_end > period_start)
);
-- Calendar data, the same for everyone: read through nepali_month(), never written by the apps.
alter table bs_months enable row level security;
revoke all on bs_months from anon, authenticated;

insert into bs_months (period_start, period_end) values
  ('2023-04-14', '2023-05-14'),
  ('2023-05-15', '2023-06-15'),
  ('2023-06-16', '2023-07-16'),
  ('2023-07-17', '2023-08-17'),
  ('2023-08-18', '2023-09-17'),
  ('2023-09-18', '2023-10-17'),
  ('2023-10-18', '2023-11-16'),
  ('2023-11-17', '2023-12-16'),
  ('2023-12-17', '2024-01-14'),
  ('2024-01-15', '2024-02-12'),
  ('2024-02-13', '2024-03-13'),
  ('2024-03-14', '2024-04-12'),
  ('2024-04-13', '2024-05-13'),
  ('2024-05-14', '2024-06-14'),
  ('2024-06-15', '2024-07-15'),
  ('2024-07-16', '2024-08-16'),
  ('2024-08-17', '2024-09-16'),
  ('2024-09-17', '2024-10-16'),
  ('2024-10-17', '2024-11-15'),
  ('2024-11-16', '2024-12-15'),
  ('2024-12-16', '2025-01-13'),
  ('2025-01-14', '2025-02-12'),
  ('2025-02-13', '2025-03-13'),
  ('2025-03-14', '2025-04-13'),
  ('2025-04-14', '2025-05-14'),
  ('2025-05-15', '2025-06-14'),
  ('2025-06-15', '2025-07-16'),
  ('2025-07-17', '2025-08-16'),
  ('2025-08-17', '2025-09-16'),
  ('2025-09-17', '2025-10-17'),
  ('2025-10-18', '2025-11-16'),
  ('2025-11-17', '2025-12-15'),
  ('2025-12-16', '2026-01-14'),
  ('2026-01-15', '2026-02-12'),
  ('2026-02-13', '2026-03-14'),
  ('2026-03-15', '2026-04-13'),
  ('2026-04-14', '2026-05-14'),
  ('2026-05-15', '2026-06-14'),
  ('2026-06-15', '2026-07-16'),
  ('2026-07-17', '2026-08-16'),
  ('2026-08-17', '2026-09-16'),
  ('2026-09-17', '2026-10-17'),
  ('2026-10-18', '2026-11-16'),
  ('2026-11-17', '2026-12-15'),
  ('2026-12-16', '2027-01-14'),
  ('2027-01-15', '2027-02-12'),
  ('2027-02-13', '2027-03-14'),
  ('2027-03-15', '2027-04-13'),
  ('2027-04-14', '2027-05-14'),
  ('2027-05-15', '2027-06-15'),
  ('2027-06-16', '2027-07-16'),
  ('2027-07-17', '2027-08-17'),
  ('2027-08-18', '2027-09-17'),
  ('2027-09-18', '2027-10-17'),
  ('2027-10-18', '2027-11-16'),
  ('2027-11-17', '2027-12-16'),
  ('2027-12-17', '2028-01-14'),
  ('2028-01-15', '2028-02-12'),
  ('2028-02-13', '2028-03-13'),
  ('2028-03-14', '2028-04-13'),
  ('2028-04-14', '2028-05-13'),
  ('2028-05-14', '2028-06-14'),
  ('2028-06-15', '2028-07-15'),
  ('2028-07-16', '2028-08-16'),
  ('2028-08-17', '2028-09-16'),
  ('2028-09-17', '2028-10-16'),
  ('2028-10-17', '2028-11-15'),
  ('2028-11-16', '2028-12-15'),
  ('2028-12-16', '2029-01-13'),
  ('2029-01-14', '2029-02-12'),
  ('2029-02-13', '2029-03-13'),
  ('2029-03-14', '2029-04-13'),
  ('2029-04-14', '2029-05-14'),
  ('2029-05-15', '2029-06-14'),
  ('2029-06-15', '2029-07-16'),
  ('2029-07-17', '2029-08-16'),
  ('2029-08-17', '2029-09-16'),
  ('2029-09-17', '2029-10-17'),
  ('2029-10-18', '2029-11-16'),
  ('2029-11-17', '2029-12-15'),
  ('2029-12-16', '2030-01-14'),
  ('2030-01-15', '2030-02-12'),
  ('2030-02-13', '2030-03-14'),
  ('2030-03-15', '2030-04-13'),
  ('2030-04-14', '2030-05-14'),
  ('2030-05-15', '2030-06-14'),
  ('2030-06-15', '2030-07-16'),
  ('2030-07-17', '2030-08-16'),
  ('2030-08-17', '2030-09-16'),
  ('2030-09-17', '2030-10-17'),
  ('2030-10-18', '2030-11-16'),
  ('2030-11-17', '2030-12-16'),
  ('2030-12-17', '2031-01-14'),
  ('2031-01-15', '2031-02-13'),
  ('2031-02-14', '2031-03-15'),
  ('2031-03-16', '2031-04-14'),
  ('2031-04-15', '2031-05-14'),
  ('2031-05-15', '2031-06-14'),
  ('2031-06-15', '2031-07-16'),
  ('2031-07-17', '2031-08-17'),
  ('2031-08-18', '2031-09-16'),
  ('2031-09-17', '2031-10-17'),
  ('2031-10-18', '2031-11-16'),
  ('2031-11-17', '2031-12-16'),
  ('2031-12-17', '2032-01-14'),
  ('2032-01-15', '2032-02-13'),
  ('2032-02-14', '2032-03-14'),
  ('2032-03-15', '2032-04-13'),
  ('2032-04-14', '2032-05-13'),
  ('2032-05-14', '2032-06-14'),
  ('2032-06-15', '2032-07-15'),
  ('2032-07-16', '2032-08-16'),
  ('2032-08-17', '2032-09-16'),
  ('2032-09-17', '2032-10-16'),
  ('2032-10-17', '2032-11-15'),
  ('2032-11-16', '2032-12-15'),
  ('2032-12-16', '2033-01-13'),
  ('2033-01-14', '2033-02-12'),
  ('2033-02-13', '2033-03-14'),
  ('2033-03-15', '2033-04-13'),
  ('2033-04-14', '2033-05-13'),
  ('2033-05-14', '2033-06-14'),
  ('2033-06-15', '2033-07-15'),
  ('2033-07-16', '2033-08-16'),
  ('2033-08-17', '2033-09-16'),
  ('2033-09-17', '2033-10-16'),
  ('2033-10-17', '2033-11-15'),
  ('2033-11-16', '2033-12-15'),
  ('2033-12-16', '2034-01-13'),
  ('2034-01-14', '2034-02-12'),
  ('2034-02-13', '2034-03-14'),
  ('2034-03-15', '2034-04-13')
on conflict (period_start) do nothing;

-- The Nepali month a day falls in (its first and last day).
create or replace function nepali_month(p_day date)
returns table (period_start date, period_end date)
language sql
stable
security definer
set search_path = public
as $$
  select m.period_start, m.period_end from bs_months m where p_day between m.period_start and m.period_end
  union all
  select date_trunc('month', p_day)::date, (date_trunc('month', p_day) + interval '1 month - 1 day')::date
  where not exists (select 1 from bs_months m where p_day between m.period_start and m.period_end)
$$;
revoke all on function nepali_month(date) from public, anon, authenticated;

create index if not exists idx_colleague_feedback_giver_day on colleague_feedback (reviewer_user, subject_id, given_on);

-- As in 20261203180000_released_reviews.sql, with the month of the Nepali calendar.
create or replace function give_colleague_feedback(p_subject_id uuid, p_rating integer, p_comment text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  me uuid;
  co uuid;
  subj record;
  rel text;
  note text := nullif(btrim(coalesce(p_comment, '')), '');
  today date := (now() at time zone 'Asia/Kathmandu')::date;
  this_start date;
  this_end date;
  new_id uuid;
begin
  select employee_id, company_id into me, co from profiles where id = uid;
  if uid is null or co is null then
    raise exception 'Sign in to give feedback';
  end if;
  select id, company_id, status, reporting_to into subj from employees where id = p_subject_id;
  if not found or subj.company_id is distinct from co then
    raise exception 'That colleague was not found';
  end if;
  if me is not null and me = p_subject_id then
    raise exception 'You cannot give feedback to yourself';
  end if;
  if subj.status <> 'active' then
    raise exception 'That colleague is no longer active';
  end if;
  if p_rating is null or p_rating < 1 or p_rating > 5 then
    raise exception 'The rating must be from 1 to 5';
  end if;
  if note is not null and char_length(note) > 1000 then
    raise exception 'The comment is too long (1000 characters at most)';
  end if;

  rel := case
    when me is not null and subj.reporting_to = me then 'manager'
    when me is not null and exists (select 1 from feedback_roles r where r.employee_id = me and r.role = 'c_level') then 'c_level'
    when me is not null and exists (select 1 from feedback_roles r where r.employee_id = me and r.role = 'training') then 'training'
    when me is null then 'c_level'
    else 'peer'
  end;

  select m.period_start, m.period_end into this_start, this_end from nepali_month(today) m;

  -- One at a time for a giver and a colleague, so two sends at once cannot both add one.
  perform pg_advisory_xact_lock(hashtext('colleague_feedback ' || uid || ' ' || p_subject_id));
  select f.id into new_id from colleague_feedback f
  where f.reviewer_user = uid and f.subject_id = p_subject_id and f.given_on between this_start and this_end
    and not feedback_released(f.company_id, f.given_on);
  if new_id is not null then
    update colleague_feedback set relation = rel, rating = p_rating, comment = note, given_on = today, given_month = this_start, given_at = now() where id = new_id;
  else
    insert into colleague_feedback (company_id, subject_id, reviewer_user, reviewer_employee, relation, rating, comment, given_on, given_month)
    values (co, p_subject_id, uid, me, rel, p_rating, note, today, this_start)
    returning id into new_id;
  end if;
  return new_id;
end;
$$;

-- The feedback the signed-in person gave this Nepali month and can still change.
create or replace function feedback_i_gave()
returns table (id uuid, subject_id uuid, subject_name text, rating smallint, comment text, given_on date)
language sql
stable
security definer
set search_path = public
as $$
  select f.id, f.subject_id, e.name, f.rating, f.comment, f.given_on
  from colleague_feedback f
  join employees e on e.id = f.subject_id
  cross join nepali_month((now() at time zone 'Asia/Kathmandu')::date) m
  where f.reviewer_user = auth.uid()
    and f.given_on between m.period_start and m.period_end
    and not feedback_released(f.company_id, f.given_on)
  order by e.name;
$$;

notify pgrst, 'reload schema';
