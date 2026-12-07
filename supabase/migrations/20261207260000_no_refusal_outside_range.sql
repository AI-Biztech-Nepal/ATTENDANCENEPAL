-- No check-in or check-out is refused for being outside the branch range, in any company (owner, 2026-12-07).
--
-- A punch an employee makes for themselves:
--   * inside the range the admin set on their branch -> approved at once;
--   * outside it, or sent with no location           -> waits for Admin/HR, who see where it was made and approve or reject it;
--   * a branch with no saved location, no branch at all, or approved leave that day -> waits for Admin/HR.
-- Ends the refusal outside the range that Everest Mart Store had (20261127120000 gps_auto_approve, then 20261202100000
-- gps_block_outside); both switches are dropped. Also ends "Employee has no assigned branch for geofence check": Admin/HR could
-- not approve the check-in of someone with no branch (enforce_geofence(), 20260803130000).
--
-- Run once, in the Supabase SQL editor, after 20261127120000_gps_auto_approval.sql. Works whether 20261202100000 was run or not.
-- Re-runnable. If 20261127120000 or 20261202100000 is ever run again, run this one again after it.

-- The return type may lose a column, so both functions are dropped and made again.
drop function if exists my_attendance_zone(double precision, double precision);
drop function if exists attendance_zone(uuid, double precision, double precision);

-- One row when this employee's branch has a saved location, none otherwise.
create function attendance_zone(p_employee_id uuid, p_lat double precision, p_lng double precision)
returns table (branch_name text, radius_m integer, distance_m integer, inside boolean) as $$
  select b.name,
         b.radius_meters,
         round(d.metres)::integer,
         coalesce(d.metres <= b.radius_meters, false)
  from employees e
  join branches b on b.id = e.branch_id and b.company_id = e.company_id
  cross join lateral (select gps_distance_m(p_lat, p_lng, b.latitude, b.longitude) as metres) d
  where e.id = p_employee_id and b.latitude is not null and b.longitude is not null;
$$ language sql stable security definer set search_path = public;

revoke execute on function attendance_zone(uuid, double precision, double precision) from public, anon, authenticated;

-- What the Check In screen asks: only ever about the signed-in person.
create function my_attendance_zone(p_lat double precision default null, p_lng double precision default null)
returns table (branch_name text, radius_m integer, distance_m integer, inside boolean) as $$
  select * from attendance_zone((select employee_id from profiles where id = auth.uid()), p_lat, p_lng);
$$ language sql stable security definer set search_path = public;

revoke execute on function my_attendance_zone(double precision, double precision) from public, anon;
grant execute on function my_attendance_zone(double precision, double precision) to authenticated;

create or replace function enforce_attendance_zone()
returns trigger as $$
declare
  z record;
  last_punch timestamptz;
begin
  if new.employee_id is distinct from (select employee_id from profiles where id = auth.uid()) then
    return new;
  end if;

  -- No saved branch location, no location sent, or outside the range: Admin/HR decide it.
  select * into z from attendance_zone(new.employee_id, new.lat, new.lng);
  if not found or z.distance_m is null or not z.inside then
    return new;
  end if;

  -- No one reviews this punch, so its time is the server's, not the phone's.
  new.punch_time := now();

  -- reject_rapid_duplicate_punch() would drop it silently, so say why instead.
  select max(punch_time) into last_punch from attendance_logs
  where employee_id = new.employee_id
    and abs(extract(epoch from (new.punch_time - punch_time))) < 15 * 60;
  if last_punch is not null then
    raise exception 'Your attendance was already recorded at %. Please wait 15 minutes before recording it again.',
      to_char(last_punch at time zone 'Asia/Kathmandu', 'FMHH12:MI AM');
  end if;

  return new;
end;
$$ language plpgsql security definer set search_path = public;

-- auto_approve_gps_request() and both triggers on attendance_gps_requests are unchanged: they ask attendance_zone() whether the
-- punch is inside.

-- A phone punch no longer needs the person to have a branch; QR punches still need a valid token.
create or replace function enforce_geofence()
returns trigger as $$
begin
  if new.method = 'qr' and not exists (select 1 from qr_tokens where id = new.qr_token_id and expires_at > now()) then
    raise exception 'Punch rejected: QR token expired or invalid';
  end if;
  return new;
end;
$$ language plpgsql security definer;

-- Last, after nothing reads them any more.
alter table companies drop column if exists gps_block_outside;
alter table companies drop column if exists gps_auto_approve;

notify pgrst, 'reload schema';
