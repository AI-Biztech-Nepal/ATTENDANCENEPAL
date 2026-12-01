-- HR cannot change their own attendance. They send a correction request like anyone else, and someone else decides it.
--
-- For a person signed in with the HR role, on the staff record their own login is linked to, these are refused:
--   * approving or rejecting their own correction request or phone check-in;
--   * removing their own day, or any other change to it by hand;
--   * typing or removing their own times in the paper register.
-- Still theirs to do: send a correction request, check in and out (including the automatic approval inside the zone), and
-- Recalculate. Another HR or an Admin handles their record as before. Admins are not held to this.
--
-- An HR login that is not linked to a staff record has no attendance of its own, so nothing here applies to it.
--
-- Run once, in the Supabase SQL editor, after 20261201280000_attendance_reasons.sql. Re-runnable. These are triggers of their
-- own, so running an earlier file again does not remove them.

create or replace function guard_own_attendance()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  o jsonb;
  n jsonb;
  mine uuid;
begin
  if tg_op <> 'INSERT' then o := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new); end if;

  -- The staff record this signed-in HR is. None for anyone else, the server and the SQL editor.
  select employee_id into mine from profiles where id = auth.uid() and role = 'hr';
  if mine is not null and mine::text in (o ->> 'employee_id', n ->> 'employee_id') then
    -- A person reviewing a request. The automatic approval of a phone check-in names no reviewer.
    if tg_table_name in ('attendance_correction_requests', 'attendance_gps_requests') then
      if (n ->> 'status') is distinct from (o ->> 'status') and n ->> 'reviewed_by' is not null then
        raise exception 'You cannot approve or reject your own request. Someone else has to.';
      end if;
    -- A day corrected, removed or unlocked, or its overtime approved. Recalculate does none of these, and a deleted device
    -- only empties device_id.
    elsif tg_table_name = 'payroll_summaries' then
      if ((n ->> 'manually_corrected' = 'true' or o ->> 'manually_corrected' = 'true')
            and (tg_op <> 'UPDATE' or (n - 'device_id') is distinct from (o - 'device_id')))
         or (tg_op <> 'DELETE' and coalesce(n ->> 'overtime_approved', 'false') <> coalesce(o ->> 'overtime_approved', 'false')) then
        raise exception 'You cannot change your own attendance. Send a correction request for someone else to approve.';
      end if;
    -- A time typed from paper. Devices and phones record the rest.
    elsif coalesce(n, o) ->> 'method' = 'register' then
      raise exception 'You cannot type or remove your own times in the register. Someone else has to.';
    end if;
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function guard_own_attendance() from public, anon, authenticated;

-- Triggers fire in name order: after trg_guard_request, which writes the reviewer on a request.
drop trigger if exists trg_own_attendance on attendance_correction_requests;
create trigger trg_own_attendance before update on attendance_correction_requests
  for each row execute function guard_own_attendance();
drop trigger if exists trg_own_attendance on attendance_gps_requests;
create trigger trg_own_attendance before update on attendance_gps_requests
  for each row execute function guard_own_attendance();
drop trigger if exists trg_own_attendance on payroll_summaries;
create trigger trg_own_attendance before insert or update or delete on payroll_summaries
  for each row execute function guard_own_attendance();
drop trigger if exists trg_own_attendance on attendance_logs;
create trigger trg_own_attendance before insert or delete on attendance_logs
  for each row execute function guard_own_attendance();
