-- A night shift nobody checked in for no longer takes the next morning from a day shift.
--
-- Until now a rostered night owned every punch up to two hours past its end, worked or not. So after a night someone did not
-- work, an early arrival for the next day's shift (05:00 after a 20:00-06:00 night) was dropped: that day showed their
-- check-out as the check-in, or the arrival was credited to the night.
--
-- Now such a night ends at midnight when BOTH are true:
--   * there is no punch that evening, from 4 hours before the night shift starts (that is a check-in);
--   * the next day is a day shift (not a Week Off, not another night).
-- Everything else is as before: a worked night keeps its morning; a lone tap before a Week Off still goes to the night; and a
-- morning tap before another night is still not taken as that night's arrival.
--
-- Nothing already saved changes on its own. To put a past day right, press Recalculate in the Attendance report for it (days
-- corrected by hand are left alone).
--
-- shift_window_for_date() is the one place this is decided: compute_payroll_summaries(), week_off_duty_checkout() and the
-- paper register all ask it. The web and phone apps follow the same rule (applyOvernightShiftCorrection in lib/shift.ts).
--
-- Run once, in the Supabase SQL editor, after 20261201250000_paper_register.sql. Re-runnable. If that file is ever run again,
-- run this one after it.

-- ---------------------------------------------------------------------------
-- The night as rostered: shift_window_for_date() as 20260806120000_fix_overnight_window_early_checkin.sql had it
-- ---------------------------------------------------------------------------

create or replace function shift_window_nominal(emp_id uuid, p_work_date date)
returns table(is_overnight boolean, window_start timestamptz, window_end timestamptz) as $$
declare
  shift record;
  start_min integer;
  end_min integer;
  duration_min integer;
begin
  select * into shift from find_employee_shift_for_date(emp_id, p_work_date);
  if shift.is_week_off or shift.start_time is null or shift.end_time is null then
    return query select false, null::timestamptz, null::timestamptz;
    return;
  end if;

  start_min := extract(hour from shift.start_time)::integer * 60 + extract(minute from shift.start_time)::integer;
  end_min := extract(hour from shift.end_time)::integer * 60 + extract(minute from shift.end_time)::integer;

  if end_min > start_min then
    return query select false, null::timestamptz, null::timestamptz;
    return;
  end if;

  duration_min := 24 * 60 - start_min + end_min;
  return query select
    true,
    (p_work_date::text || ' 00:00:00')::timestamp at time zone 'Asia/Kathmandu',
    (p_work_date::text || ' ' || shift.start_time::text)::timestamp at time zone 'Asia/Kathmandu'
      + (duration_min + 120) * interval '1 minute';
end;
$$ language plpgsql stable;

-- ---------------------------------------------------------------------------
-- The punches that belong to the night that began on p_work_date
-- ---------------------------------------------------------------------------

create or replace function shift_window_for_date(emp_id uuid, p_work_date date)
returns table(is_overnight boolean, window_start timestamptz, window_end timestamptz) as $$
declare
  w record;
  tonight record;
  tomorrow record;
  midnight timestamptz := (p_work_date + 1)::timestamp at time zone 'Asia/Kathmandu';
begin
  select * into w from shift_window_nominal(emp_id, p_work_date);
  if w.is_overnight then
    select * into tonight from find_employee_shift_for_date(emp_id, p_work_date);
    if not exists (
      select 1 from attendance_logs a
      where a.employee_id = emp_id
        and a.punch_time >= ((p_work_date + tonight.start_time) at time zone 'Asia/Kathmandu') - interval '4 hours'
        and a.punch_time < midnight
    ) then
      select * into tomorrow from find_employee_shift_for_date(emp_id, p_work_date + 1);
      if not tomorrow.is_week_off and tomorrow.end_time > tomorrow.start_time then
        w.window_end := midnight;
      end if;
    end if;
  end if;
  return query select w.is_overnight, w.window_start, w.window_end;
end;
$$ language plpgsql stable;

-- ---------------------------------------------------------------------------
-- The paper register: the same as in 20261201250000_paper_register.sql, except that a night being typed is measured by its
-- rostered hours, and a next-day check-out that would not count for that night is refused
-- ---------------------------------------------------------------------------

create or replace function add_register_attendance(
  p_employee_id uuid, p_date date, p_check_in time default null, p_check_out time default null, p_next_day boolean default false)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  e record;
  signer text;
  today date := (now() at time zone 'Asia/Kathmandu')::date;
  day_start timestamptz := p_date::timestamp at time zone 'Asia/Kathmandu';
  next_day boolean := coalesce(p_next_day, false) and p_check_out is not null;
  t_in timestamptz;
  t_out timestamptz;
  t timestamptz;
  t_day date;
  shift_now record;
  shift_before record;
  night_before_ends timestamptz;
  started timestamptz;
  near timestamptz;
  n integer;
  saved integer := 0;
begin
  if not can_type_register() then
    raise exception 'Only an Admin or HR can type in the register';
  end if;
  -- Locked until the end, so the same line saved twice at once is checked one after the other.
  select id, company_id, date_of_joining, resigned_at into e from employees where id = p_employee_id for update;
  if e.id is null or e.company_id is distinct from my_company_id() then
    raise exception 'That employee was not found';
  end if;
  if p_date is null or p_date > today then
    raise exception 'The date cannot be in the future';
  end if;
  if p_check_in is null and p_check_out is null then
    raise exception 'Type a check-in or a check-out time';
  end if;
  if p_date < e.date_of_joining then
    raise exception 'That is before the day they joined';
  end if;
  if p_date > e.resigned_at then
    raise exception 'That is after the day they left';
  end if;

  t_in := (p_date + p_check_in) at time zone 'Asia/Kathmandu';
  t_out := ((p_date + case when next_day then 1 else 0 end) + p_check_out) at time zone 'Asia/Kathmandu';
  if t_in > now() or t_out > now() then
    raise exception 'That time has not come yet';
  end if;
  if t_out <= t_in then
    raise exception 'Check-out must be after check-in';
  end if;
  if t_out - t_in < interval '15 minutes' then
    raise exception 'Check-in and check-out must be at least 15 minutes apart';
  end if;

  if exists (
    select 1 from payroll_summaries s
    where s.employee_id = p_employee_id and s.work_date = p_date and (s.manually_corrected or coalesce(s.overtime_approved, false))
  ) then
    raise exception 'This day has been settled by hand (a correction or approved overtime). Change it in the Attendance report';
  end if;

  -- The night's hours as rostered: whether it was worked is what is being typed.
  select * into shift_now from shift_window_nominal(p_employee_id, p_date);
  select * into shift_before from shift_window_for_date(p_employee_id, p_date - 1);
  if coalesce(shift_before.is_overnight, false) then
    night_before_ends := shift_before.window_end;
  end if;
  if next_day and (not coalesce(shift_now.is_overnight, false) or t_out >= shift_now.window_end) then
    raise exception 'Only a night shift can check out the next day, within 2 hours of its end. For anything later, correct the day in the Attendance report';
  end if;

  -- With no check-in that evening, a morning time before a day shift counts for the next day (shift_window_for_date()).
  if next_day and t_in is null
     and t_out >= (select w.window_end from shift_window_for_date(p_employee_id, p_date) w) then
    raise exception 'Type the check-in too: without one, that time counts for the next day';
  end if;

  foreach t in array array[t_in, case when next_day then null else t_out end] loop
    if t < night_before_ends then
      raise exception 'That time belongs to the night shift of the day before: type it on that day';
    end if;
  end loop;

  -- The same checks for each time typed.
  foreach t in array array[t_in, t_out] loop
    continue when t is null;
    t_day := (t at time zone 'Asia/Kathmandu')::date;
    if exists (
      select 1 from leave_requests l
      where l.employee_id = p_employee_id and l.status = 'approved' and t_day between l.start_date and l.end_date
    ) then
      raise exception 'They were on approved leave that day';
    end if;
    if punch_claimed_by_correction(p_employee_id, t, p_date) then
      raise exception 'That time is already part of a day corrected by hand';
    end if;
    select a.punch_time into near from attendance_logs a
    where a.employee_id = p_employee_id and abs(extract(epoch from (a.punch_time - t))) < 15 * 60
    order by a.punch_time limit 1;
    if near is not null then
      raise exception 'A punch at % is already recorded', to_char(near at time zone 'Asia/Kathmandu', 'HH24:MI');
    end if;
  end loop;

  -- One check-in and one check-out a day. A night shift's punches from the morning before are not this day's.
  select min(a.punch_time) into started from attendance_logs a
  where a.employee_id = p_employee_id and a.punch_type = '0'
    and (a.punch_time at time zone 'Asia/Kathmandu')::date = p_date
    and (night_before_ends is null or a.punch_time >= night_before_ends);
  if t_in is not null and started is not null then
    raise exception 'A check-in is already recorded for this day';
  end if;
  if t_out is not null then
    if t_out <= started then
      raise exception 'Check-out must be after the check-in at %', to_char(started at time zone 'Asia/Kathmandu', 'HH24:MI');
    end if;
    if exists (
      select 1 from attendance_logs a
      where a.employee_id = p_employee_id and a.punch_type = '1'
        and a.punch_time > coalesce(t_in, started, day_start)
        and a.punch_time < case when coalesce(shift_now.is_overnight, false) then shift_now.window_end else day_start + interval '1 day' end
        and (night_before_ends is null or a.punch_time >= night_before_ends)
    ) then
      raise exception 'A check-out is already recorded for this day';
    end if;
  end if;

  select coalesce(x.name, nullif(btrim(p.full_name), '')) into signer
  from profiles p left join employees x on x.id = p.employee_id
  where p.id = auth.uid();

  foreach t in array array[t_in, t_out] loop
    continue when t is null;
    insert into attendance_logs (employee_id, punch_time, punch_type, method, created_by, entered_by_name)
    values (p_employee_id, t, case when t = t_in then '0' else '1' end, 'register', auth.uid(), signer);
    get diagnostics n = row_count;
    -- The table's own rules can drop a punch without a word.
    if n = 0 then
      raise exception 'The time was not saved';
    end if;
    saved := saved + 1;
  end loop;

  delete from payroll_summaries s
  where s.employee_id = p_employee_id and s.work_date = p_date
    and not s.manually_corrected and not coalesce(s.overtime_approved, false);
  return saved;
end;
$$;
revoke all on function add_register_attendance(uuid, date, time, time, boolean) from public, anon;
grant execute on function add_register_attendance(uuid, date, time, time, boolean) to authenticated;
