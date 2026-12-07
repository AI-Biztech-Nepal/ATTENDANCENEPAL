-- Who gave a piece of colleague feedback is kept apart from the feedback itself ("Database only" item 36 of the owner's list).
--
-- Until now the table colleague_feedback held the rating and comment AND the two columns that say who gave it (reviewer_user,
-- reviewer_employee). 20261206140000 stopped anyone reading those two columns through the API, but they were still one row away
-- from every rating, and a new policy, view or select * could have shown them. Now:
--
--   * colleague_feedback_reviewers holds the giver: one row per piece of feedback (feedback_id), with the sign-in and the employee
--     record of the giver. RLS is on with NO policy and no grant, so no one can read or write it through the API, the Admin and HR
--     included. Only the functions below touch it (the Admin still gets names through colleague_feedback_givers(), which writes the
--     privacy-log line as before).
--   * colleague_feedback keeps only: company, who it is about, kind, rating, comment, day. The two reviewer columns are dropped.
--   * the rule "a giver cannot review themselves", which was a CHECK across the two columns, is a trigger on the new table.
--   * the audit log filed a giver's own change under "hidden" by looking for the giver in the row. With no giver in the row, the
--     functions that give and take back feedback say so (a transaction setting, audit.reviewer) and audit_row_change() reads that. A
--     removal by an Admin / HR of someone else's feedback is logged under the Admin / HR, as before.
--
-- Feedback already given keeps its giver: the file copies it into the new table before the two columns are dropped, and stops with an
-- error, dropping nothing, if any giver did not make it across.
--
-- Nothing in the apps changes: they never read the two columns (every select names its columns), and they give, list, remove and read
-- names through the same functions with the same arguments.
--
-- Run once, in the Supabase SQL editor, after 20261206140000_reviewer_names_admin_only.sql (and everything before it). Re-runnable.
-- Do not run 20261123140000, 20261125120000, 20261125140000, 20261201220000, 20261203180000, 20261206100000, 20261206140000 or
-- 20261201230000 again after this: they put back functions that read the dropped columns.

-- ---------------------------------------------------------------------------
-- Where the giver lives
-- ---------------------------------------------------------------------------

create table if not exists colleague_feedback_reviewers (
  feedback_id uuid primary key references colleague_feedback(id) on delete cascade,
  -- Their sign-in, and their employee record when they have one. Either goes blank when that account or record is removed.
  reviewer_user uuid references profiles(id) on delete set null,
  reviewer_employee uuid references employees(id) on delete set null
);
create index if not exists idx_colleague_feedback_reviewers_user on colleague_feedback_reviewers (reviewer_user);

alter table colleague_feedback_reviewers enable row level security;
revoke all on colleague_feedback_reviewers from anon, authenticated;

-- What colleague_feedback_not_self used to check: nobody reviews themselves.
create or replace function colleague_feedback_reviewer_not_self()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.reviewer_employee is not null
     and exists (select 1 from colleague_feedback f where f.id = new.feedback_id and f.subject_id = new.reviewer_employee) then
    raise exception 'new row for relation "colleague_feedback_reviewers" violates check constraint "colleague_feedback_not_self"'
      using errcode = 'check_violation', constraint = 'colleague_feedback_not_self';
  end if;
  return new;
end;
$$;
revoke all on function colleague_feedback_reviewer_not_self() from public, anon, authenticated;

drop trigger if exists trg_colleague_feedback_reviewer_not_self on colleague_feedback_reviewers;
create trigger trg_colleague_feedback_reviewer_not_self before insert or update on colleague_feedback_reviewers
  for each row execute function colleague_feedback_reviewer_not_self();

-- ---------------------------------------------------------------------------
-- The functions that give, list, take back and name (each as it was, reading the giver from the new table)
-- ---------------------------------------------------------------------------

-- As in 20261206100000_nepali_month_reviews.sql.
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
  select f.id into new_id
  from colleague_feedback f
  join colleague_feedback_reviewers r on r.feedback_id = f.id
  where r.reviewer_user = uid and f.subject_id = p_subject_id and f.given_on between this_start and this_end
    and not feedback_released(f.company_id, f.given_on);

  -- The audit log files what the giver does under "hidden", not under their name (audit_row_change() reads this).
  perform set_config('audit.reviewer', 'on', true);
  if new_id is not null then
    update colleague_feedback set relation = rel, rating = p_rating, comment = note, given_on = today, given_month = this_start, given_at = now() where id = new_id;
  else
    insert into colleague_feedback (company_id, subject_id, relation, rating, comment, given_on, given_month)
    values (co, p_subject_id, rel, p_rating, note, today, this_start)
    returning id into new_id;
    insert into colleague_feedback_reviewers (feedback_id, reviewer_user, reviewer_employee) values (new_id, uid, me);
  end if;
  perform set_config('audit.reviewer', 'off', true);
  return new_id;
end;
$$;

-- As in 20261206100000_nepali_month_reviews.sql: the feedback the signed-in person gave this Nepali month and can still change.
create or replace function feedback_i_gave()
returns table (id uuid, subject_id uuid, subject_name text, rating smallint, comment text, given_on date)
language sql
stable
security definer
set search_path = public
as $$
  select f.id, f.subject_id, e.name, f.rating, f.comment, f.given_on
  from colleague_feedback f
  join colleague_feedback_reviewers r on r.feedback_id = f.id
  join employees e on e.id = f.subject_id
  cross join nepali_month((now() at time zone 'Asia/Kathmandu')::date) m
  where r.reviewer_user = auth.uid()
    and f.given_on between m.period_start and m.period_end
    and not feedback_released(f.company_id, f.given_on)
  order by e.name;
$$;

-- As in 20261203180000_released_reviews.sql: the giver takes their own back until its month is released; Admin / HR remove anyone's
-- except feedback about themselves.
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
  giver uuid;
begin
  if uid is null then
    raise exception 'Sign in to remove feedback';
  end if;
  select employee_id, company_id into me, co from profiles where id = uid;
  select id, company_id, subject_id, given_on into f from colleague_feedback where id = p_id;
  if not found or co is null or f.company_id is distinct from co then
    raise exception 'That feedback was not found';
  end if;
  select r.reviewer_user into giver from colleague_feedback_reviewers r where r.feedback_id = p_id;

  -- The giver takes their own back.
  if giver = uid and not feedback_released(f.company_id, f.given_on) then
    perform set_config('audit.reviewer', 'on', true);
    delete from colleague_feedback where id = p_id;
    perform set_config('audit.reviewer', 'off', true);
    return;
  end if;

  if not is_admin_or_hr() then
    if giver = uid then
      raise exception 'This feedback has been released with its month and can no longer be taken back';
    end if;
    raise exception 'Only the person who gave it, or an admin or HR, can remove this feedback';
  end if;
  if me is not null and f.subject_id = me then
    raise exception 'You cannot remove feedback about yourself';
  end if;
  -- An Admin or HR removing their own feedback is still the giver in the log.
  if giver = uid then
    perform set_config('audit.reviewer', 'on', true);
  end if;
  delete from colleague_feedback where id = p_id;
  perform set_config('audit.reviewer', 'off', true);
end;
$$;

-- As in 20261206140000_reviewer_names_admin_only.sql: names go to the company Admin only, and each call is written to the privacy log.
create or replace function colleague_feedback_givers(p_ids uuid[])
returns table (id uuid, giver_name text)
language plpgsql
volatile
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  named uuid[];
  subjects uuid[];
begin
  if not is_admin() then
    return;
  end if;
  return query
    select f.id, coalesce(e.name, nullif(btrim(p.full_name), ''))
    from colleague_feedback f
    left join colleague_feedback_reviewers r on r.feedback_id = f.id
    left join employees e on e.id = r.reviewer_employee
    left join profiles p on p.id = r.reviewer_user
    where f.id = any(p_ids) and f.company_id = my_company_id();

  -- Only the pieces that came with a name were a reviewer name shown.
  select coalesce(array_agg(f.id), '{}'), coalesce(array_agg(distinct f.subject_id), '{}')
  into named, subjects
  from colleague_feedback f
  left join colleague_feedback_reviewers r on r.feedback_id = f.id
  left join employees e on e.id = r.reviewer_employee
  left join profiles p on p.id = r.reviewer_user
  where f.id = any(p_ids)
    and coalesce(e.name, nullif(btrim(p.full_name), '')) is not null
    and f.company_id = my_company_id();
  perform write_private_view('reviewer_names', 'colleague_feedback', subjects, named, coalesce(array_length(named, 1), 0));
end;
$$;

revoke all on function give_colleague_feedback(uuid, integer, text) from public, anon;
revoke all on function feedback_i_gave() from public, anon;
revoke all on function remove_colleague_feedback(uuid) from public, anon;
revoke all on function colleague_feedback_givers(uuid[]) from public, anon;
grant execute on function give_colleague_feedback(uuid, integer, text) to authenticated;
grant execute on function feedback_i_gave() to authenticated;
grant execute on function remove_colleague_feedback(uuid) to authenticated;
grant execute on function colleague_feedback_givers(uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- The audit log: as in 20261201230000_audit_log.sql, but a giver's own change is recognised by the setting the functions above make,
-- since the row no longer says who gave it.
-- ---------------------------------------------------------------------------

create or replace function audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  o jsonb;
  n jsonb;
  r jsonb;
  diff jsonb;
  co uuid;
  uid uuid;
  who_name text;
  who_role text;
  who_employee uuid;
  bridge boolean := false;
  kind text := 'system';
  emp uuid;
  emp_name text;
  rec_id text;
  rec_date date;
  k text;
  -- Bookkeeping: who and when are on the line itself.
  skip text[] := array['id', 'company_id', 'created_at', 'created_by', 'updated_at', 'updated_by', 'computed_at'];
begin
  if tg_op <> 'INSERT' then o := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new); end if;
  r := coalesce(n, o);
  co := (r ->> case when tg_table_name = 'companies' then 'id' else 'company_id' end)::uuid;

  -- A deleted company takes its lines with it.
  if tg_table_name = 'companies' and tg_op = 'DELETE' then
    delete from audit_log where company_id = co;
    return null;
  end if;
  -- Set by superadmin_delete_company(): everything it removes is about to be gone.
  if current_setting('audit.skip', true) = 'on' then return null; end if;
  -- No company to file it under, or the company is being removed.
  if co is null or not exists (select 1 from companies where id = co) then return null; end if;

  -- A first assignment of feedback roles, or the history row the database writes itself: the change that caused it is logged.
  if tg_op = 'INSERT' and tg_table_name in ('employee_history', 'feedback_roles') and pg_trigger_depth() > 1 then return null; end if;
  if tg_table_name = 'service_records' then
    if tg_op = 'INSERT' then return null; end if;
    -- Removed along with its import.
    if tg_op = 'DELETE' and not exists (select 1 from service_imports where id = (o ->> 'import_id')::uuid) then return null; end if;
  end if;
  if tg_table_name = 'payroll_summaries'
     and not (coalesce((o ->> 'manually_corrected')::boolean, false) or coalesce((n ->> 'manually_corrected')::boolean, false)
       or coalesce((o ->> 'overtime_approved')::boolean, false) or coalesce((n ->> 'overtime_approved')::boolean, false)) then
    return null;
  end if;

  if tg_table_name = 'devices' then skip := skip || array['status', 'last_sync']; end if;

  if tg_op = 'UPDATE' then
    select coalesce(jsonb_object_agg(c.key, jsonb_build_object('from', o -> c.key, 'to', c.value)), '{}'::jsonb) into diff
    from jsonb_each(n) c
    where c.key <> all (skip) and (o -> c.key) is distinct from c.value;
    if diff = '{}'::jsonb then return null; end if;
  else
    select coalesce(jsonb_object_agg(c.key, jsonb_build_object(case when tg_op = 'INSERT' then 'to' else 'from' end, c.value)), '{}'::jsonb) into diff
    from jsonb_each(r) c
    where c.key <> all (skip) and c.value <> 'null'::jsonb;
  end if;

  uid := audit_actor();
  if uid is not null then
    select coalesce(e.name, nullif(btrim(p.full_name), '')), p.role, p.employee_id, coalesce(p.is_device_bridge, false)
    into who_name, who_role, who_employee, bridge
    from profiles p
    left join employees e on e.id = p.employee_id
    where p.id = uid;
    bridge := coalesce(bridge, false);
    kind := case when bridge then 'device' else 'person' end;
  end if;

  -- A punch a device sends, or an employee's own check-in made now (a punch, or the request a phone check-in goes through), is
  -- its own record. Anything else is logged: a punch added for someone else, backdated, or typed into the SQL editor.
  if tg_table_name in ('attendance_logs', 'attendance_gps_requests') and tg_op = 'INSERT' and (
       bridge
       or (uid is null and nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role' = 'service_role')
       or (who_employee = (n ->> 'employee_id')::uuid
         and abs(extract(epoch from now() - (n ->> 'punch_time')::timestamptz)) <= 900)
     ) then
    return null;
  end if;
  -- The automatic approval that follows such a request (made inside the database, with no reviewer).
  if tg_table_name = 'attendance_gps_requests' and tg_op = 'UPDATE' and pg_trigger_depth() > 1
     and n ->> 'status' = 'approved' and n ->> 'reviewed_by' is null then
    return null;
  end if;

  -- Contacts: that they changed, never what they were.
  foreach k in array case tg_table_name
      when 'customer_feedback_guests' then array['guest_phone', 'guest_email']
      when 'service_records' then array['customer_phone', 'customer_key', 'row_key']
      else array[]::text[] end
  loop
    if diff ? k then
      diff := jsonb_set(diff, array[k], (
        select jsonb_object_agg(s.key, case when s.value = 'null'::jsonb then s.value else '"(hidden)"'::jsonb end)
        from jsonb_each(diff -> k) s
      ));
    end if;
  end loop;

  -- Reviewer identity is not kept here.
  if tg_table_name in ('colleague_feedback', 'colleague_reviews') then
    if current_setting('audit.reviewer', true) = 'on'
       or (uid is not null and r ->> 'reviewer_user' = uid::text)
       or (who_employee is not null and coalesce(r ->> 'reviewer_employee', r ->> 'reviewer_id') = who_employee::text) then
      uid := null;
      who_name := null;
      who_role := null;
      kind := 'hidden';
    end if;
    diff := diff - array['reviewer_user', 'reviewer_employee', 'reviewer_id'];
    -- Only the reviewer link changed (their login or record was removed).
    if tg_op = 'UPDATE' and diff = '{}'::jsonb then return null; end if;
  end if;

  emp := coalesce(
    case when tg_table_name = 'employees' then r ->> 'id' end,
    r ->> 'employee_id', r ->> 'subject_id', r ->> 'assigned_to', r ->> 'seller_id'
  )::uuid;
  if emp is not null then
    emp_name := coalesce(
      case when tg_table_name = 'employees' then r ->> 'name' end,
      (select name from employees where id = emp),
      -- Removed earlier in this same step (see audit_remember_employee).
      nullif(current_setting('audit.gone', true), '')::jsonb ->> emp::text
    );
  end if;

  select string_agg(r ->> tg_argv[i], ' ' order by i) into rec_id from generate_series(0, tg_nargs - 1) i;
  rec_date := coalesce(
    r ->> 'work_date', r ->> 'start_date', r ->> 'due_date', r ->> 'holiday_date', r ->> 'audit_date', r ->> 'session_date',
    r ->> 'sale_date', r ->> 'received_on', r ->> 'incident_date', r ->> 'stock_date', r ->> 'turn_date', r ->> 'training_date',
    r ->> 'period_start', r ->> 'given_on', r ->> 'performed_on', r ->> 'effective_date', r ->> 'appraisal_date',
    r ->> 'record_date', r ->> 'awarded_on', r ->> 'applies_from',
    ((r ->> 'punch_time')::timestamptz at time zone 'Asia/Kathmandu')::date::text
  )::date;

  insert into audit_log (company_id, actor_user, actor_name, actor_role, actor_kind, via_platform, action, table_name, record_id,
    employee_id, employee_name, label, record_date, changes)
  values (co, uid, who_name, who_role, kind, audit_via_platform(uid), lower(tg_op), tg_table_name, rec_id, emp, emp_name,
    -- An employee's own line is named by employee_name.
    case when tg_table_name <> 'employees' then left(coalesce(
      r ->> 'name', r ->> 'title', r ->> 'file_name', r ->> 'guest_name', r ->> 'full_name', r ->> 'degree', r ->> 'employer',
      r ->> 'item', r ->> 'space', r ->> 'customer_ref', r ->> 'service'), 200) end,
    rec_date, diff);
  return null;
end;
$$;
revoke all on function audit_row_change() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Move the givers across, then drop the two columns
-- ---------------------------------------------------------------------------

do $$
declare
  lost int;
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'colleague_feedback' and column_name = 'reviewer_user') then
    execute 'insert into colleague_feedback_reviewers (feedback_id, reviewer_user, reviewer_employee)
             select id, reviewer_user, reviewer_employee from colleague_feedback
             where reviewer_user is not null or reviewer_employee is not null
             on conflict (feedback_id) do nothing';
    execute 'select count(*) from colleague_feedback f
             where (f.reviewer_user is not null or f.reviewer_employee is not null)
               and not exists (select 1 from colleague_feedback_reviewers r
                               where r.feedback_id = f.id and r.reviewer_user is not distinct from f.reviewer_user
                                 and r.reviewer_employee is not distinct from f.reviewer_employee)'
      into lost;
    if lost > 0 then
      raise exception 'Stopped: % givers of feedback did not reach colleague_feedback_reviewers, so nothing was dropped', lost;
    end if;
    -- Takes with it colleague_feedback_not_self and the giver indexes, which only used these two columns.
    alter table colleague_feedback drop column reviewer_user, drop column reviewer_employee;
  end if;
end;
$$;

notify pgrst, 'reload schema';
