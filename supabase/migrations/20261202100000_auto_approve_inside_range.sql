-- Automatic approval of phone / web check-in and check-out, for every company.
--
-- A punch an employee makes for themselves, from inside the range the admin set on their branch (Branches page), is approved
-- at once. Nothing is left for Admin/HR to approve.
--   * inside the range                      -> approved at once;
--   * outside the range                     -> waits for Admin/HR, as it always did. A company that turned on
--                                              companies.gps_block_outside refuses it instead (nothing saved);
--   * a branch with no saved location       -> waits for Admin/HR;
--   * approved leave covering the day       -> waits for Admin/HR.
-- Both rules live in the database, so a phone (including an older app build) cannot skip them.
--
-- 20261127120000_gps_auto_approval.sql had one switch, gps_auto_approve, for Everest Mart Store only: automatic approval
-- inside the zone and refusal outside it. Inside is now for everyone, so the switch is renamed to what it still decides, the
-- refusal outside. Everest keeps refusing.
--
-- Run once, in the Supabase SQL editor, after 20261127120000_gps_auto_approval.sql and every file before it. Re-runnable.
-- If 20261127120000 is ever run again, run this one again after it.

alter table companies add column if not exists gps_block_outside boolean not null default false;

-- Companies that had the old switch on keep refusing outside the zone. Not a change a person made, so not in the audit log.
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'companies' and column_name = 'gps_auto_approve') then
    perform set_config('audit.skip', 'on', true);
    execute 'update companies set gps_block_outside = true where gps_auto_approve';
    perform set_config('audit.skip', 'off', true);
  end if;
end;
$$;

-- The return type gains a column, so both functions are dropped and made again.
drop function if exists my_attendance_zone(double precision, double precision);
drop function if exists attendance_zone(uuid, double precision, double precision);

-- One row when this employee's branch has a saved location, none otherwise. blocks_outside: a punch outside is refused.
create function attendance_zone(p_employee_id uuid, p_lat double precision, p_lng double precision)
returns table (branch_name text, radius_m integer, distance_m integer, inside boolean, blocks_outside boolean) as $$
  select b.name,
         b.radius_meters,
         round(d.metres)::integer,
         coalesce(d.metres <= b.radius_meters, false),
         c.gps_block_outside
  from employees e
  join companies c on c.id = e.company_id
  join branches b on b.id = e.branch_id and b.company_id = e.company_id
  cross join lateral (select gps_distance_m(p_lat, p_lng, b.latitude, b.longitude) as metres) d
  where e.id = p_employee_id and b.latitude is not null and b.longitude is not null;
$$ language sql stable security definer set search_path = public;

revoke execute on function attendance_zone(uuid, double precision, double precision) from public, anon, authenticated;

-- What the Check In screen asks: only ever about the signed-in person.
create function my_attendance_zone(p_lat double precision default null, p_lng double precision default null)
returns table (branch_name text, radius_m integer, distance_m integer, inside boolean, blocks_outside boolean) as $$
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

  -- No saved branch location: the normal Admin/HR queue.
  select * into z from attendance_zone(new.employee_id, new.lat, new.lng);
  if not found then
    return new;
  end if;

  if z.distance_m is null or not z.inside then
    -- Outside the range, or no location sent: Admin/HR decide it, unless this company refuses it.
    if not z.blocks_outside then
      return new;
    end if;
    if z.distance_m is null then
      raise exception 'Your location is needed to record attendance. Turn on location access and try again.';
    end if;
    raise exception 'You are outside the attendance approval zone. You are about % m from %, and attendance is accepted only within % m. Move closer and try again.',
      z.distance_m, z.branch_name, z.radius_m;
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

-- auto_approve_gps_request() and both triggers are unchanged: they ask attendance_zone() whether the punch is inside, and it
-- now answers for every company.

-- Last, after nothing reads it any more.
alter table companies drop column if exists gps_auto_approve;
