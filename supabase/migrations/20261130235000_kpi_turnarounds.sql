-- Turnaround log (KPI data; each company names the page): one row each time a room or space is got ready again, with who
-- did it, when it was left and when it was ready, for the turnaround KPI ("KPI Task System — Workflow Design", section
-- 4: ready time after exit time).
--
-- The database holds the checks: ready after it was left (the same day: a space left before midnight and readied after
-- it cannot be typed yet), no day in the future, and the same person cannot log the same space left at the same minute
-- twice. Who entered a row, and when, is set here. Admin / HR of the same company only; no delete, a wrong row is edited.
--
-- Run once, in the Supabase SQL editor, after 20261101200000_employee_performance_conduct.sql (it uses
-- touch_record_updated() from there). Re-runnable.

create table if not exists kpi_turnarounds (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references companies(id) on delete cascade,
  -- Who got it ready. The rows go with the employee when they are removed for good.
  employee_id uuid not null references employees(id) on delete cascade,
  branch_id uuid references branches(id) on delete set null,
  turn_date date not null,
  -- The room, bay, table: whatever the company gets ready.
  space text not null,
  left_at time not null,
  ready_at time not null,
  entered_by_name text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  constraint kpi_turnarounds_space_check check (char_length(btrim(space)) between 1 and 60),
  constraint kpi_turnarounds_ready_check check (ready_at > left_at)
);

create unique index if not exists kpi_turnarounds_once on kpi_turnarounds (employee_id, turn_date, left_at, lower(btrim(space)));
create index if not exists idx_kpi_turnarounds_company_day on kpi_turnarounds (company_id, turn_date desc);

-- SECURITY DEFINER so the look-ups see every row the rules are about, whoever is asking (who may write is decided by
-- the policies below, against the company_id stamped here).
create or replace function kpi_turnarounds_check()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  c uuid;
  -- Whether each is being set now. An untouched one is never looked up again: when employees or branches are removed,
  -- the database updates these rows while some of what they name is already gone.
  new_person boolean := tg_op = 'INSERT';
  new_branch boolean := tg_op = 'INSERT';
  new_day boolean := tg_op = 'INSERT';
begin
  if tg_op = 'UPDATE' then
    new_person := new.employee_id is distinct from old.employee_id;
    new_branch := new.branch_id is distinct from old.branch_id;
    new_day := new.turn_date is distinct from old.turn_date;
    c := old.company_id;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.entered_by_name := old.entered_by_name;
  else
    new.created_by := auth.uid();
    new.created_at := now();
    new.entered_by_name := (
      select coalesce(nullif(btrim(full_name), ''), case role when 'hr' then 'HR' else 'Admin' end)
      from profiles where id = auth.uid()
    );
  end if;

  if new_person then
    select company_id into c from employees where id = new.employee_id;
    if c is null then
      raise exception 'No such employee, or employee has no company_id';
    end if;
  end if;
  new.company_id := c;
  if new_branch and new.branch_id is not null and (select company_id from branches where id = new.branch_id) is distinct from c then
    raise exception 'The branch must be in the same company';
  end if;
  if new_day and new.turn_date > (now() at time zone 'Asia/Kathmandu')::date then
    raise exception 'That date is in the future';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_kpi_turnarounds_check on kpi_turnarounds;
create trigger trg_kpi_turnarounds_check before insert or update on kpi_turnarounds
  for each row execute function kpi_turnarounds_check();

drop trigger if exists trg_touch_record_updated on kpi_turnarounds;
create trigger trg_touch_record_updated before update on kpi_turnarounds
  for each row execute function touch_record_updated();

alter table kpi_turnarounds enable row level security;

drop policy if exists "kpi_turnarounds: admin or hr read" on kpi_turnarounds;
create policy "kpi_turnarounds: admin or hr read" on kpi_turnarounds
  for select using (is_admin_or_hr() and company_id = my_company_id());

drop policy if exists "kpi_turnarounds: admin or hr add" on kpi_turnarounds;
create policy "kpi_turnarounds: admin or hr add" on kpi_turnarounds
  for insert with check (is_admin_or_hr() and company_id = my_company_id());

drop policy if exists "kpi_turnarounds: admin or hr change" on kpi_turnarounds;
create policy "kpi_turnarounds: admin or hr change" on kpi_turnarounds
  for update
  using (is_admin_or_hr() and company_id = my_company_id())
  with check (is_admin_or_hr() and company_id = my_company_id());
