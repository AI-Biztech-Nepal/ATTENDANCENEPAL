-- HR cannot grant themselves leave or change their own roster, the same way they cannot change their own attendance
-- (20261201290000_own_attendance.sql).
--
-- For a person signed in with the HR role, on the staff record their own login is linked to, these are refused:
--   * approving, rejecting or changing their own leave request, or adding one that is not "pending";
--   * adding, changing or removing their own roster days (the monthly roster and the weekly pattern);
--   * switching "Excused from attendance" on or off for themselves, or changing their own yearly leave allowance.
-- Still theirs to do: send a leave request and withdraw it while it is pending. Another HR or an Admin handles their record as
-- before. Admins are not held to this.
--
-- Shifts themselves (the shifts table) are already written by the Admin only, so they need nothing here. An HR login that is not
-- linked to a staff record has none of this of its own, so nothing here applies to it.
--
-- Run once, in the Supabase SQL editor, after 20261201290000_own_attendance.sql. Re-runnable. These are triggers of their own, so
-- running an earlier file again does not remove them.

create or replace function guard_own_leave_roster()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  o jsonb;
  n jsonb;
  mine uuid;
  col text := case when tg_table_name = 'employees' then 'id' else 'employee_id' end;
begin
  if tg_op <> 'INSERT' then o := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new); end if;

  -- The staff record this signed-in HR is. None for anyone else, the server and the SQL editor.
  select employee_id into mine from profiles where id = auth.uid() and role = 'hr';
  if mine is not null and mine::text in (o ->> col, n ->> col) then
    if tg_table_name = 'leave_requests' then
      -- Withdrawing a request is a delete, which stays allowed.
      if tg_op = 'INSERT' and n ->> 'status' is distinct from 'pending' then
        raise exception 'You cannot add leave for yourself that is already decided. Send a request for someone else to approve.';
      elsif tg_op = 'UPDATE' and n is distinct from o then
        raise exception 'You cannot approve, reject or change your own leave. Someone else has to.';
      end if;
    elsif tg_table_name = 'employees' then
      if tg_op = 'UPDATE' and (n ->> 'attendance_exempt') is distinct from (o ->> 'attendance_exempt') then
        raise exception 'You cannot excuse yourself from attendance. Someone else has to.';
      end if;
      if tg_op = 'UPDATE' and (n ->> 'annual_leave_days') is distinct from (o ->> 'annual_leave_days') then
        raise exception 'You cannot change your own yearly leave. Someone else has to.';
      end if;
    else
      raise exception 'You cannot change your own roster. Someone else has to.';
    end if;
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function guard_own_leave_roster() from public, anon, authenticated;

drop trigger if exists trg_own_leave_roster on leave_requests;
create trigger trg_own_leave_roster before insert or update on leave_requests
  for each row execute function guard_own_leave_roster();
drop trigger if exists trg_own_leave_roster on employee_daily_shifts;
create trigger trg_own_leave_roster before insert or update or delete on employee_daily_shifts
  for each row execute function guard_own_leave_roster();
drop trigger if exists trg_own_leave_roster on employee_weekly_pattern;
create trigger trg_own_leave_roster before insert or update or delete on employee_weekly_pattern
  for each row execute function guard_own_leave_roster();
drop trigger if exists trg_own_leave_roster on employees;
create trigger trg_own_leave_roster before update on employees
  for each row execute function guard_own_leave_roster();
