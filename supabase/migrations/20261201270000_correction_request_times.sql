-- A correction request must give both times, with the check-out after the check-in.
--
-- Until now the employees' "fix a missed punch" form put both times on the work date, so a night shift's request had its
-- check-out before its check-in, and approving it saved negative hours. The form also let one time be sent alone, and
-- approving that saved the day with only that time and no hours, in place of what was recorded. Either way the day was then
-- locked as corrected.
--
-- The rule is checked when a request is sent, so an older phone app is told, and again when it is approved, so a request
-- already waiting cannot do harm: it can only be rejected. Requests already approved are not changed; correct those days again
-- in the Attendance report.
--
-- Run once, in the Supabase SQL editor, after 20260925100000_reject_impossible_correction_spans.sql. Re-runnable.

-- What is wrong with a pair of times, or null.
create or replace function correction_times_problem(p_in timestamptz, p_out timestamptz)
returns text
language sql
immutable
as $$
  select case
    when p_in is null or p_out is null then 'It needs both the check-in and the check-out time'
    when p_out <= p_in then 'Check-out must be after check-in. If it was the next morning, choose Next day (an older app has to be updated for that)'
    when p_out - p_in > interval '24 hours' then 'Check-out is more than 24 hours after check-in'
  end;
$$;

create or replace function check_correction_request_times()
returns trigger
language plpgsql
as $$
declare
  problem text := correction_times_problem(new.requested_check_in, new.requested_check_out);
begin
  if problem is not null then
    raise exception '%.', problem;
  end if;
  return new;
end;
$$;

-- Only when the times are written: approving or rejecting changes the status alone, so an old wrong request can be rejected.
drop trigger if exists trg_check_correction_request_times on attendance_correction_requests;
create trigger trg_check_correction_request_times
  before insert or update of requested_check_in, requested_check_out on attendance_correction_requests
  for each row execute function check_correction_request_times();

-- The same as 20260925100000_reject_impossible_correction_spans.sql, with the whole rule in place of the 24-hour check alone.
create or replace function approve_attendance_correction(p_request_id uuid)
returns void as $$
declare
  req record;
  fields record;
  reviewer uuid := auth.uid();
  problem text;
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

  select * into fields from calc_payroll_fields(req.employee_id, req.requested_check_in, req.requested_check_out, req.work_date);

  insert into payroll_summaries (
    employee_id, company_id, work_date, shift_name, check_in, check_out, total_hours,
    is_late, late_minutes, is_early_departure, early_departure_minutes,
    overtime_hours, manually_corrected, device_id, computed_at
  ) values (
    req.employee_id, req.company_id, req.work_date, fields.shift_name, req.requested_check_in, req.requested_check_out,
    fields.total_hours, fields.is_late, fields.late_minutes, fields.is_early_departure,
    fields.early_departure_minutes, fields.overtime_hours, true, req.device_id, now()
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
    computed_at = excluded.computed_at;

  update attendance_correction_requests
  set status = 'approved', reviewed_by = reviewer, reviewed_at = now()
  where id = p_request_id;
end;
$$ language plpgsql;
