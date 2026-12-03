-- "Reviews are released in bulk at month end" ("KPI Task System — Workflow Design", section 6). An employee already reads
-- colleague feedback only for published months, and a month can only be published once it is over
-- (20261203120000_kpi_month_release.sql). This keeps what was released as it was:
--
--   * a piece of feedback in a month that has been published is released for good, also while that month is reopened;
--   * giving the same colleague feedback again then adds a new piece for the new month. It used to replace the released one when
--     both fell in the same English month, as happens with Nepali months, and the released one was lost;
--   * the giver can no longer take a released piece back. Admin / HR can still remove one (never one about themselves).
--
-- Until a piece is released nothing changes: one per colleague per English month, which the giver can replace or take back.
--
-- Run once, in the Supabase SQL editor, after 20261201200000_kpi_months.sql and 20261125140000_remove_colleague_feedback.sql.
-- Re-runnable. Do not run 20261123140000 or 20261125140000 again after this: they bring the old rules back.

-- The old one-a-month constraint counted released pieces too. give_colleague_feedback() holds the rule now, and nothing else in
-- the apps writes this table.
alter table colleague_feedback drop constraint if exists colleague_feedback_one_a_month;
create index if not exists idx_colleague_feedback_giver_month on colleague_feedback (reviewer_user, subject_id, given_month);

-- Whether a day's feedback has been released: it is in a month the company has published. Only the functions below ask.
create or replace function feedback_released(p_company uuid, p_day date)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from kpi_months k where k.company_id = p_company and p_day between k.period_start and k.period_end)
$$;
revoke all on function feedback_released(uuid, date) from public, anon, authenticated;

-- As in 20261123140000_colleague_feedback.sql, replacing only a piece that has not been released.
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
  this_month date := date_trunc('month', today)::date;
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

  -- One at a time for a giver and a colleague, so two sends at once cannot both add one.
  perform pg_advisory_xact_lock(hashtext('colleague_feedback ' || uid || ' ' || p_subject_id));
  select f.id into new_id from colleague_feedback f
  where f.reviewer_user = uid and f.subject_id = p_subject_id and f.given_month = this_month
    and not feedback_released(f.company_id, f.given_on);
  if new_id is not null then
    update colleague_feedback set relation = rel, rating = p_rating, comment = note, given_on = today, given_at = now() where id = new_id;
  else
    insert into colleague_feedback (company_id, subject_id, reviewer_user, reviewer_employee, relation, rating, comment, given_on, given_month)
    values (co, p_subject_id, uid, me, rel, p_rating, note, today, this_month)
    returning id into new_id;
  end if;
  return new_id;
end;
$$;

-- The feedback the signed-in person gave this month and can still change.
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
  where f.reviewer_user = auth.uid()
    and f.given_month = date_trunc('month', (now() at time zone 'Asia/Kathmandu')::date)::date
    and not feedback_released(f.company_id, f.given_on)
  order by e.name;
$$;

-- As in 20261125140000_remove_colleague_feedback.sql: the giver only until the piece is released.
create or replace function remove_colleague_feedback(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  me uuid;
  co uuid;
  f record;
begin
  if uid is null then
    raise exception 'Sign in to remove feedback';
  end if;
  select employee_id, company_id into me, co from profiles where id = uid;
  select id, company_id, subject_id, reviewer_user, given_on into f from colleague_feedback where id = p_id;
  if not found or co is null or f.company_id is distinct from co then
    raise exception 'That feedback was not found';
  end if;

  -- The giver takes their own back.
  if f.reviewer_user = uid and not feedback_released(f.company_id, f.given_on) then
    delete from colleague_feedback where id = p_id;
    return;
  end if;

  if not is_admin_or_hr() then
    if f.reviewer_user = uid then
      raise exception 'This feedback has been released with its month and can no longer be taken back';
    end if;
    raise exception 'Only the person who gave it, or an admin or HR, can remove this feedback';
  end if;
  if me is not null and f.subject_id = me then
    raise exception 'You cannot remove feedback about yourself';
  end if;
  delete from colleague_feedback where id = p_id;
end;
$$;

notify pgrst, 'reload schema';
