-- The front desk, the attendant supervisor and the outlet manager cannot type, change or remove KPI figures about themselves either, as HR
-- cannot (20261207200000_own_kpi_data.sql). And only the Admin publishes a month. Both chosen by the owner on 2026-12-07.
--
-- 1. For an employee login (the staff roles reach the KPI forms only through their own policies), a row is refused when it is about the
--    staff record their login is linked to: the person it counts for, the seller, the front desk of a visit, or one of the people at a
--    training, before or after the change. Two exceptions, so a front desk can still do their job: a front desk may be the front desk
--    of a visit they log (their waiting time), and the one who handled an enquiry they log (their reply time). They still cannot log a
--    visit they gave or a customer feedback form about themselves. HR stays under 20261207200000; Admins are not held.
--
-- 2. A month becomes published only when an Admin publishes it. HR still reviews the month and asks to reopen one; the figures that are
--    frozen no longer come from an HR's browser. The SQL editor and the server are not held.
--
-- Separate function and trigger names from the earlier files, so re-running any of them keeps these rules.
-- Run once, in the Supabase SQL editor, after 20261207200000_own_kpi_data.sql (and 20261206210000_staff_roles.sql). Re-runnable.

create or replace function guard_own_kpi_rows()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  o jsonb := '{}';
  n jsonb := '{}';
  mine text;
  desk boolean;
  cols text[] := array['employee_id', 'seller_id', 'front_desk_id'];
begin
  if tg_op <> 'INSERT' then o := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new); end if;

  select p.employee_id::text, coalesce(e.staff_role = 'front_desk' and e.status = 'active', false)
    into mine, desk
  from profiles p
  left join employees e on e.id = p.employee_id
  where p.id = auth.uid() and p.role = 'employee';

  if mine is not null then
    if desk and tg_table_name = 'kpi_enquiries' then
      cols := '{}';
    elsif desk and tg_table_name = 'kpi_sessions' then
      cols := array['employee_id'];
    end if;
    if exists (select 1 from unnest(cols) c where mine in (o ->> c, n ->> c))
       or coalesce(o -> 'employee_ids', '[]') ? mine
       or coalesce(n -> 'employee_ids', '[]') ? mine then
      raise exception 'You cannot type, change or remove KPI figures about yourself. Someone else has to.';
    end if;
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function guard_own_kpi_rows() from public, anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array[
    'customer_feedback', 'service_records', 'custom_kpi_values', 'kpi_sessions', 'kpi_enquiries', 'kpi_audits', 'kpi_complaints',
    'kpi_incidents', 'kpi_stockouts', 'kpi_turnarounds', 'kpi_sales', 'kpi_training']
  loop
    execute format('drop trigger if exists trg_own_kpi_rows on %I', t);
    execute format('create trigger trg_own_kpi_rows before insert or update or delete on %I for each row execute function guard_own_kpi_rows()', t);
  end loop;
end;
$$;

-- Publishing (publish_kpi_month) inserts the month, or sets a reopened one back to published. Anyone signed in who is not an Admin is
-- refused, and the whole publish with it. HR asking to reopen only fills in the request, which stays allowed.
create or replace function guard_admin_publishes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'published' and (tg_op = 'INSERT' or old.status is distinct from 'published')
     and exists (select 1 from profiles where id = auth.uid() and role is distinct from 'admin') then
    raise exception 'Only the Admin can publish a month.';
  end if;
  return new;
end;
$$;
revoke all on function guard_admin_publishes() from public, anon, authenticated;

drop trigger if exists trg_admin_publishes on kpi_months;
create trigger trg_admin_publishes before insert or update on kpi_months
  for each row execute function guard_admin_publishes();
