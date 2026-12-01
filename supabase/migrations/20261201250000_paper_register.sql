-- Paper attendance register: Admin and HR type the times written on paper. They are saved as ordinary punches marked
-- 'register', so the attendance report, calendar, payroll and KPIs count them like a fingerprint punch, and each one keeps who
-- typed it. (20261201230000_audit_log.sql logs them too, when it has been run.)
--
-- Two functions are the only way in for HR, who may read punches but not write them:
--   * add_register_attendance(): one person's check-in and / or check-out for one day, checked before it is saved;
--   * remove_register_punch(): takes back a time typed wrongly. Only a 'register' punch can be removed with it.
-- Both leave alone any day already settled by hand (a correction, or approved overtime). A saved daily result for the day that
-- was worked out without the change is removed, so every page works it out again from the punches.
--
-- Run once, in the Supabase SQL editor, after 20260924130000_break_aware_worked_hours.sql. Re-runnable.

alter table attendance_logs add column if not exists created_by uuid;
alter table attendance_logs add column if not exists entered_by_name text;

-- Only new rows are checked, so an unexpected old value cannot stop this file.
alter table attendance_logs drop constraint if exists attendance_logs_method_check;
alter table attendance_logs add constraint attendance_logs_method_check
  check (method in ('zkteco', 'gps', 'qr', 'selfie', 'register')) not valid;

-- The mis-tap rule from 20260910130000_reject_rapid_duplicate_punches.sql, with one change: a time typed from paper never
-- keeps out what a device or a phone recorded. Typed first and synced later, both are kept (the day counts from the earliest
-- in to the latest out), and the typed one can then be removed.
create or replace function reject_rapid_duplicate_punch()
returns trigger
language plpgsql
as $$
begin
  if exists (
    select 1
    from attendance_logs al
    where al.employee_id = new.employee_id
      and al.punch_time <> new.punch_time
      and abs(extract(epoch from (new.punch_time - al.punch_time))) < 15 * 60
      and (al.method <> 'register' or new.method = 'register')
  ) then
    return null;  -- discard the mis-tap, without failing the insert batch
  end if;
  return new;
end;
$$;

-- Admin or HR, as a person: a fingerprint bridge signs in with the admin role but types no register.
create or replace function can_type_register()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select is_admin_or_hr() and not exists (select 1 from profiles p where p.id = auth.uid() and p.is_device_bridge);
$$;
revoke all on function can_type_register() from public, anon, authenticated;

-- Times are as written on the paper, in Nepal time. p_next_day: the check-out is on the morning after, for a night shift.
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

  select * into shift_now from shift_window_for_date(p_employee_id, p_date);
  select * into shift_before from shift_window_for_date(p_employee_id, p_date - 1);
  if coalesce(shift_before.is_overnight, false) then
    night_before_ends := shift_before.window_end;
  end if;
  if next_day and (not coalesce(shift_now.is_overnight, false) or t_out >= shift_now.window_end) then
    raise exception 'Only a night shift can check out the next day, within 2 hours of its end. For anything later, correct the day in the Attendance report';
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

create or replace function remove_register_punch(p_punch_id uuid)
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
  select id, employee_id, company_id, punch_time, method into a from attendance_logs where id = p_punch_id for update;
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

  delete from attendance_logs where id = a.id;
  -- Any worked-out day that used it (a night shift's is dated the day before).
  delete from payroll_summaries s
  where s.employee_id = a.employee_id and not s.manually_corrected and not coalesce(s.overtime_approved, false)
    and (s.work_date = d or s.check_in = a.punch_time or s.check_out = a.punch_time);
end;
$$;
revoke all on function remove_register_punch(uuid) from public, anon;
grant execute on function remove_register_punch(uuid) to authenticated;
