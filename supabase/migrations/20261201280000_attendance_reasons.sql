-- Every change an Admin or HR makes to attendance keeps who made it and why (the owner's rule: "with reason, audited").
--
-- For anyone signed in to the web or phone app:
--   * a correction request needs a reason, whoever sends it;
--   * rejecting a correction or a phone check-in needs a reason;
--   * the database writes who added and who reviewed a request, whatever the app says;
--   * a reviewed request cannot be changed or deleted, and what was asked cannot be rewritten;
--   * a day's hours are changed only by approving a correction or by removing the day, both with a reason;
--   * removing a time typed from the paper register needs a reason, kept in attendance_removals.
-- The nightly job, the Recalculate button, the fingerprint sync, the server and this SQL editor work as before.
--
-- Older app versions have no reason boxes, so the database tells them to update.
--
-- Run once, in the Supabase SQL editor, after 20261201270000_correction_request_times.sql and every file before it.
-- Re-runnable. If an earlier file is ever run again, run this one again after it.

-- ---------------------------------------------------------------------------
-- Who and why
-- ---------------------------------------------------------------------------

alter table attendance_correction_requests add column if not exists created_by uuid;
alter table attendance_correction_requests add column if not exists created_by_name text;
alter table attendance_correction_requests add column if not exists reviewed_by_name text;
-- The reviewer's reason: for rejecting, or for approving a request that was sent without one.
alter table attendance_correction_requests add column if not exists review_note text;
alter table attendance_gps_requests add column if not exists reviewed_by_name text;
alter table attendance_gps_requests add column if not exists review_note text;
-- The latest hand change to a day: who, when and why. Earlier ones are in the requests and the audit log.
alter table payroll_summaries add column if not exists corrected_by uuid;
alter table payroll_summaries add column if not exists corrected_by_name text;
alter table payroll_summaries add column if not exists corrected_at timestamptz;
alter table payroll_summaries add column if not exists correction_reason text;

-- A person's name as it is now, kept beside the change so it still reads after the login is gone.
create or replace function attendance_person_name(p_user uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(e.name, nullif(btrim(p.full_name), ''))
  from profiles p left join employees e on e.id = p.employee_id
  where p.id = p_user;
$$;
revoke all on function attendance_person_name(uuid) from public, anon, authenticated;

-- The signed-in person's own name, and no one else's.
create or replace function my_attendance_name()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select attendance_person_name(auth.uid());
$$;
revoke all on function my_attendance_name() from public, anon;
grant execute on function my_attendance_name() to authenticated;

-- ---------------------------------------------------------------------------
-- Requests: what a signed-in person may write
-- ---------------------------------------------------------------------------

-- Not security definer: current_user has to be whoever is writing.
create or replace function guard_attendance_request()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  -- Filled in by a review. Everything else is what was asked.
  review constant text[] := array['status', 'reviewed_by', 'reviewed_by_name', 'reviewed_at', 'review_note'];
  stack text;
begin
  -- Only people signed in to an app are held to these. The database's own functions, a deleted login or device, the server and
  -- the SQL editor run as the database's owner.
  if current_user <> 'authenticated' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.status <> 'pending' then
      raise exception 'A reviewed request cannot be deleted';
    end if;
    if old.employee_id is distinct from (select employee_id from profiles where id = auth.uid()) then
      raise exception 'Reject the request, with a reason, instead of deleting it';
    end if;
    return old;
  end if;

  if tg_op = 'INSERT' then
    if new.status <> 'pending' then
      raise exception 'A new request has to be pending';
    end if;
    new.reviewed_by := null;
    new.reviewed_at := null;
    new.reviewed_by_name := null;
    new.review_note := null;
    if tg_table_name = 'attendance_correction_requests' then
      if coalesce(new.reason, '') !~ '\S' then
        raise exception 'Type a reason for the correction. If there is no box for it, update the app.';
      end if;
      new.created_by := auth.uid();
      new.created_by_name := null;
    end if;
    return new;
  end if;

  -- approve_attendance_correction() runs as the person approving.
  get diagnostics stack = pg_context;
  if position('approve_attendance_correction(' in stack) > 0 then
    return new;
  end if;

  if old.status <> 'pending' then
    raise exception 'This request has already been reviewed and cannot be changed';
  end if;
  if (to_jsonb(new) - review) is distinct from (to_jsonb(old) - review) then
    raise exception 'What was asked cannot be changed. Reject the request and add a new one.';
  end if;
  if new.status = 'approved' then
    raise exception 'Use Approve to approve a request';
  end if;
  new.reviewed_by_name := null;
  if new.status = 'rejected' then
    if coalesce(new.review_note, '') !~ '\S' then
      raise exception 'Type a reason for rejecting it. If there is no box for it, update the app.';
    end if;
    new.reviewed_by := auth.uid();
    new.reviewed_at := now();
  else
    new.reviewed_by := null;
    new.reviewed_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_request on attendance_correction_requests;
create trigger trg_guard_request before insert or update or delete on attendance_correction_requests
  for each row execute function guard_attendance_request();
drop trigger if exists trg_guard_request on attendance_gps_requests;
create trigger trg_guard_request before insert or update or delete on attendance_gps_requests
  for each row execute function guard_attendance_request();

-- Writes the names beside the ids. Fires after the guard (triggers fire in name order).
create or replace function stamp_attendance_names()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_table_name = 'attendance_correction_requests' and tg_op = 'INSERT' then
    new.created_by := coalesce(new.created_by, auth.uid());
    new.created_by_name := attendance_person_name(new.created_by);
  end if;
  if new.reviewed_by is not null then
    if tg_op = 'INSERT' then
      new.reviewed_by_name := attendance_person_name(new.reviewed_by);
    elsif new.reviewed_by is distinct from old.reviewed_by then
      new.reviewed_by_name := attendance_person_name(new.reviewed_by);
    end if;
  end if;
  return new;
end;
$$;
revoke all on function stamp_attendance_names() from public, anon, authenticated;

drop trigger if exists trg_stamp_attendance_names on attendance_correction_requests;
create trigger trg_stamp_attendance_names before insert or update on attendance_correction_requests
  for each row execute function stamp_attendance_names();
drop trigger if exists trg_stamp_attendance_names on attendance_gps_requests;
create trigger trg_stamp_attendance_names before insert or update on attendance_gps_requests
  for each row execute function stamp_attendance_names();

-- ---------------------------------------------------------------------------
-- Day results: changed by hand only through a correction or a removal
-- ---------------------------------------------------------------------------

-- Not security definer: current_user has to be whoever is writing.
create or replace function guard_attendance_day()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  stack text;
begin
  if current_user = 'authenticated' then
    get diagnostics stack = pg_context;
    -- The two functions that run as the person: Recalculate (which never touches a corrected day) and approving a correction.
    if position('compute_payroll_summaries(' in stack) = 0 and position('approve_attendance_correction(' in stack) = 0 then
      raise exception 'A day''s hours can only be changed by approving a correction, or by removing the day in the Attendance report, with a reason';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_day on payroll_summaries;
create trigger trg_guard_day before insert or update or delete on payroll_summaries
  for each row execute function guard_attendance_day();

-- The same as 20261201270000_correction_request_times.sql, also keeping who approved and why.
create or replace function approve_attendance_correction(p_request_id uuid)
returns void as $$
declare
  req record;
  fields record;
  reviewer uuid := auth.uid();
  problem text;
  why text;
begin
  select * into req from attendance_correction_requests where id = p_request_id and status = 'pending';
  if not found then
    raise exception 'Correction request not found or already reviewed';
  end if;

  -- A request already waiting from before the check below existed.
  problem := correction_times_problem(req.requested_check_in, req.requested_check_out);
  if problem is not null then
    raise exception 'This request cannot be approved. %. Reject it, then add the correction with the right times.', problem;
  end if;

  -- The requester's reason, or for a request sent without one, the approver's.
  why := case
    when req.reason ~ '\S' then btrim(req.reason)
    when req.review_note ~ '\S' then btrim(req.review_note)
  end;
  if why is null then
    raise exception 'This request has no reason. Type one to approve it. If there is no box for it, update the app.';
  end if;

  select * into fields from calc_payroll_fields(req.employee_id, req.requested_check_in, req.requested_check_out, req.work_date);

  insert into payroll_summaries (
    employee_id, company_id, work_date, shift_name, check_in, check_out, total_hours,
    is_late, late_minutes, is_early_departure, early_departure_minutes,
    overtime_hours, manually_corrected, device_id, computed_at,
    corrected_by, corrected_by_name, corrected_at, correction_reason
  ) values (
    req.employee_id, req.company_id, req.work_date, fields.shift_name, req.requested_check_in, req.requested_check_out,
    fields.total_hours, fields.is_late, fields.late_minutes, fields.is_early_departure,
    fields.early_departure_minutes, fields.overtime_hours, true, req.device_id, now(),
    reviewer, my_attendance_name(), now(), why
  )
  on conflict (employee_id, work_date) do update set
    shift_name = excluded.shift_name,
    check_in = excluded.check_in,
    check_out = excluded.check_out,
    total_hours = excluded.total_hours,
    is_late = excluded.is_late,
    late_minutes = excluded.late_minutes,
    is_early_departure = excluded.is_early_departure,
    early_departure_minutes = excluded.early_departure_minutes,
    overtime_hours = excluded.overtime_hours,
    manually_corrected = true,
    device_id = excluded.device_id,
    computed_at = excluded.computed_at,
    corrected_by = excluded.corrected_by,
    corrected_by_name = excluded.corrected_by_name,
    corrected_at = excluded.corrected_at,
    correction_reason = excluded.correction_reason;

  update attendance_correction_requests
  set status = 'approved', reviewed_by = reviewer, reviewed_at = now()
  where id = p_request_id;
end;
$$ language plpgsql;

-- The Attendance report's "delete": the day is saved with no times and locked. The punches stay in the history.
create or replace function remove_attendance_day(p_employee_id uuid, p_work_date date, p_reason text, p_shift_name text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_admin_or_hr() then
    raise exception 'Only an Admin or HR can remove a day';
  end if;
  if not exists (select 1 from employees where id = p_employee_id and company_id = my_company_id()) then
    raise exception 'That employee was not found';
  end if;
  if p_work_date is null or p_work_date > (now() at time zone 'Asia/Kathmandu')::date then
    raise exception 'The date cannot be in the future';
  end if;
  if coalesce(p_reason, '') !~ '\S' then
    raise exception 'Type a reason for removing this day';
  end if;

  insert into payroll_summaries (
    employee_id, work_date, shift_name, check_in, check_out, total_hours, is_late, late_minutes, is_early_departure,
    early_departure_minutes, overtime_hours, manually_corrected, device_id, computed_at,
    corrected_by, corrected_by_name, corrected_at, correction_reason
  ) values (
    p_employee_id, p_work_date, p_shift_name, null, null, 0, false, 0, false, 0, 0, true, null, now(),
    auth.uid(), attendance_person_name(auth.uid()), now(), btrim(p_reason)
  )
  on conflict (employee_id, work_date) do update set
    shift_name = excluded.shift_name,
    check_in = null,
    check_out = null,
    total_hours = 0,
    is_late = false,
    late_minutes = 0,
    is_early_departure = false,
    early_departure_minutes = 0,
    overtime_hours = 0,
    manually_corrected = true,
    device_id = null,
    computed_at = excluded.computed_at,
    corrected_by = excluded.corrected_by,
    corrected_by_name = excluded.corrected_by_name,
    corrected_at = excluded.corrected_at,
    correction_reason = excluded.correction_reason;
end;
$$;
revoke all on function remove_attendance_day(uuid, date, text, text) from public, anon;
grant execute on function remove_attendance_day(uuid, date, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Paper register: removing a typed time
-- ---------------------------------------------------------------------------

-- The removed punch, who removed it and why. Written only by remove_register_time().
create table if not exists attendance_removals (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  employee_id uuid not null references employees(id) on delete cascade,
  punch_time timestamptz not null,
  punch_type text not null,
  method text not null,
  entered_by_name text,
  reason text not null check (reason ~ '\S'),
  removed_by uuid,
  removed_by_name text,
  removed_at timestamptz not null default now()
);
create index if not exists idx_attendance_removals_employee on attendance_removals (employee_id, punch_time);
alter table attendance_removals enable row level security;
drop policy if exists "attendance_removals: admin or hr read" on attendance_removals;
create policy "attendance_removals: admin or hr read" on attendance_removals
  for select using (is_admin_or_hr() and company_id = my_company_id());
revoke insert, update, delete, truncate on attendance_removals from anon, authenticated;

create or replace function remove_register_time(p_punch_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  a record;
  d date;
begin
  if not can_type_register() then
    raise exception 'Only an Admin or HR can remove a register time';
  end if;
  if coalesce(p_reason, '') !~ '\S' then
    raise exception 'Type a reason for removing this time';
  end if;
  select * into a from attendance_logs where id = p_punch_id for update;
  if a.id is null or a.company_id is distinct from my_company_id() then
    raise exception 'That time was not found. It may already be removed';
  end if;
  if a.method <> 'register' then
    raise exception 'Only a time typed from the register can be removed here';
  end if;
  d := (a.punch_time at time zone 'Asia/Kathmandu')::date;
  if exists (
    select 1 from payroll_summaries s
    where s.employee_id = a.employee_id and (s.manually_corrected or coalesce(s.overtime_approved, false))
      and (s.work_date = d or s.check_in = a.punch_time or s.check_out = a.punch_time)
  ) then
    raise exception 'This day has been settled by hand (a correction or approved overtime). Change it in the Attendance report';
  end if;

  insert into attendance_removals (company_id, employee_id, punch_time, punch_type, method, entered_by_name, reason, removed_by, removed_by_name)
  values (a.company_id, a.employee_id, a.punch_time, a.punch_type, a.method, a.entered_by_name, btrim(p_reason), auth.uid(), attendance_person_name(auth.uid()));

  delete from attendance_logs where id = a.id;
  -- Any worked-out day that used it (a night shift's is dated the day before).
  delete from payroll_summaries s
  where s.employee_id = a.employee_id and not s.manually_corrected and not coalesce(s.overtime_approved, false)
    and (s.work_date = d or s.check_in = a.punch_time or s.check_out = a.punch_time);
end;
$$;
revoke all on function remove_register_time(uuid, text) from public, anon;
grant execute on function remove_register_time(uuid, text) to authenticated;

-- A page loaded before this file was run still asks for the old one, which took no reason.
create or replace function remove_register_punch(p_punch_id uuid)
returns void
language plpgsql
as $$
begin
  raise exception 'A reason is needed to remove a time. Reload the page and try again.';
end;
$$;
revoke all on function remove_register_punch(uuid) from public, anon;
grant execute on function remove_register_punch(uuid) to authenticated;

-- The audit log, if it is there, covers the new table too.
do $$
begin
  if to_regprocedure('audit_watch(text)') is not null then
    perform audit_watch('attendance_removals');
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- What was corrected before this file: names, and reasons from the approved requests. Not logged as changes.
-- A day removed before now stays unnamed: nothing recorded who did it.
-- ---------------------------------------------------------------------------

do $$
begin
  perform set_config('audit.skip', 'on', true);

  update attendance_correction_requests set reviewed_by_name = attendance_person_name(reviewed_by)
  where reviewed_by is not null and reviewed_by_name is null;
  update attendance_gps_requests set reviewed_by_name = attendance_person_name(reviewed_by)
  where reviewed_by is not null and reviewed_by_name is null;

  -- Only where the day still holds exactly what that request asked for.
  update payroll_summaries s
  set corrected_by = r.reviewed_by, corrected_by_name = r.reviewed_by_name, corrected_at = r.reviewed_at,
      correction_reason = nullif(btrim(r.reason), '')
  from (
    select distinct on (employee_id, work_date) *
    from attendance_correction_requests
    where status = 'approved'
    order by employee_id, work_date, reviewed_at desc nulls last
  ) r
  where s.employee_id = r.employee_id and s.work_date = r.work_date and s.manually_corrected and s.corrected_at is null
    and s.check_in = r.requested_check_in and s.check_out = r.requested_check_out;

  perform set_config('audit.skip', 'off', true);
end;
$$;
