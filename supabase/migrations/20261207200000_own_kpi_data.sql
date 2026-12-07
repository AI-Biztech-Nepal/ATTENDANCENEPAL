-- HR cannot type, change or remove KPI figures about themselves, the same way they cannot change their own attendance, leave or
-- pay (20261201290000, 20261207160000, 20261207180000).
--
-- For a person signed in with the HR role, a row of a KPI form is refused when it is about the staff record their own login is
-- linked to: the person it counts for (the therapist of a visit, who handled an enquiry or complaint, who was audited, who sold,
-- who got a room ready, who was responsible for a stock-out or incident, who served the customer of a feedback form, the Service
-- log, a number typed for one of the company's own KPIs), the front desk of a visit, or one of the people at a training. Before
-- and after a change both count, so they can neither put themselves on a row nor take themselves off one.
-- Another HR or an Admin types these as before. Admins are not held to this, nor the server or the SQL editor. The front desk,
-- supervisor and outlet manager forms are not changed here.
--
-- Not covered: the figures frozen when a month is published are worked out in the browser of whoever publishes it.
--
-- Run once, in the Supabase SQL editor, after 20261207180000_own_record.sql. Re-runnable.

create or replace function guard_own_kpi_data()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  o jsonb := '{}';
  n jsonb := '{}';
  mine text;
begin
  if tg_op <> 'INSERT' then o := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new); end if;

  -- The staff record this signed-in HR is. None for anyone else, the server and the SQL editor.
  select employee_id::text into mine from profiles where id = auth.uid() and role = 'hr';
  if mine is not null and (
    mine in (o ->> 'employee_id', n ->> 'employee_id', o ->> 'seller_id', n ->> 'seller_id', o ->> 'front_desk_id', n ->> 'front_desk_id')
    or coalesce(o -> 'employee_ids', '[]') ? mine
    or coalesce(n -> 'employee_ids', '[]') ? mine
  ) then
    raise exception 'You cannot type, change or remove KPI figures about yourself. Someone else has to.';
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function guard_own_kpi_data() from public, anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array[
    'customer_feedback', 'service_records', 'custom_kpi_values', 'kpi_sessions', 'kpi_enquiries', 'kpi_audits', 'kpi_complaints',
    'kpi_incidents', 'kpi_stockouts', 'kpi_turnarounds', 'kpi_sales', 'kpi_training']
  loop
    execute format('drop trigger if exists trg_own_kpi_data on %I', t);
    execute format('create trigger trg_own_kpi_data before insert or update or delete on %I for each row execute function guard_own_kpi_data()', t);
  end loop;
end;
$$;
