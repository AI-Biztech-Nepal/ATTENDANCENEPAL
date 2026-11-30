-- Training hours (KPI data; each company names the page): one row each time training is given, with the day, its hours and
-- who attended, for the team training KPI ("KPI Task System — Workflow Design", section 4).
--
-- The database holds the checks: hours over zero (24 at most), no day in the future, at least one person, everyone of the
-- same company, and the same day, branch, hours and people is one training. Who entered a row, and when, is set here.
-- Admin / HR of the same company only; no delete, a wrong row is edited. Separate from employee_training, the courses
-- listed on a person's profile.
--
-- Run once, in the Supabase SQL editor, after 20261101200000_employee_performance_conduct.sql (it uses
-- touch_record_updated() from there). Re-runnable.

create table if not exists kpi_training (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references companies(id) on delete cascade,
  branch_id uuid references branches(id) on delete set null,
  training_date date not null,
  hours numeric(4, 2) not null,
  -- Who attended. No foreign key: someone removed later stays counted in the training they went to.
  employee_ids uuid[] not null,
  entered_by_name text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  constraint kpi_training_hours_check check (hours > 0 and hours <= 24),
  constraint kpi_training_people_check check (cardinality(employee_ids) between 1 and 1000)
);

create index if not exists idx_kpi_training_company_day on kpi_training (company_id, training_date desc);

-- SECURITY DEFINER so the look-ups see every row the rules are about, whoever is asking (who may write is decided by
-- the policies below, against the company_id stamped here).
create or replace function kpi_training_check()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  c uuid;
  before uuid[] := '{}';
  -- Whether each is being set now. An untouched one is never looked up again: when a branch is removed, the database
  -- updates its rows.
  new_branch boolean := tg_op = 'INSERT';
  new_day boolean := tg_op = 'INSERT';
  new_hours boolean := tg_op = 'INSERT';
  new_people boolean := tg_op = 'INSERT';
begin
  -- Each person once, in a fixed order, so the same people picked in another order compare equal.
  new.employee_ids := array(select distinct p from unnest(new.employee_ids) p where p is not null order by p);
  if tg_op = 'UPDATE' then
    before := old.employee_ids;
    new_branch := new.branch_id is distinct from old.branch_id;
    new_day := new.training_date is distinct from old.training_date;
    new_hours := new.hours is distinct from old.hours;
    new_people := new.employee_ids is distinct from old.employee_ids;
    c := old.company_id;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.entered_by_name := old.entered_by_name;
  else
    c := my_company_id();
    if c is null then
      raise exception 'Sign in to enter training';
    end if;
    new.created_by := auth.uid();
    new.created_at := now();
    new.entered_by_name := (
      select coalesce(nullif(btrim(full_name), ''), case role when 'hr' then 'HR' else 'Admin' end)
      from profiles where id = auth.uid()
    );
  end if;
  new.company_id := c;

  if new_branch and new.branch_id is not null and (select company_id from branches where id = new.branch_id) is distinct from c then
    raise exception 'The branch must be in the same company';
  end if;
  if new_day and new.training_date > (now() at time zone 'Asia/Kathmandu')::date then
    raise exception 'That date is in the future';
  end if;
  -- Only people being added are looked up, so a row naming someone since removed can still be corrected.
  if new_people and exists (
    select 1 from unnest(new.employee_ids) p
    where p <> all (before) and not exists (select 1 from employees e where e.id = p and e.company_id = c)
  ) then
    raise exception 'Everyone who attended must be in the same company';
  end if;
  if new_day or new_hours or new_people or (new_branch and new.branch_id is not null) then
    -- One at a time for a company's day, so two saves at once cannot both pass the look-up.
    perform pg_advisory_xact_lock(hashtext('kpi_training ' || c || ' ' || new.training_date));
    if exists (
      select 1 from kpi_training t
      where t.company_id = c and t.id <> new.id and t.branch_id is not distinct from new.branch_id
        and t.training_date = new.training_date and t.hours = new.hours and t.employee_ids = new.employee_ids
    ) then
      raise exception using errcode = 'unique_violation', message = 'duplicate key value violates unique constraint "kpi_training_once"';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_kpi_training_check on kpi_training;
create trigger trg_kpi_training_check before insert or update on kpi_training
  for each row execute function kpi_training_check();

drop trigger if exists trg_touch_record_updated on kpi_training;
create trigger trg_touch_record_updated before update on kpi_training
  for each row execute function touch_record_updated();

alter table kpi_training enable row level security;

drop policy if exists "kpi_training: admin or hr read" on kpi_training;
create policy "kpi_training: admin or hr read" on kpi_training
  for select using (is_admin_or_hr() and company_id = my_company_id());

drop policy if exists "kpi_training: admin or hr add" on kpi_training;
create policy "kpi_training: admin or hr add" on kpi_training
  for insert with check (is_admin_or_hr() and company_id = my_company_id());

drop policy if exists "kpi_training: admin or hr change" on kpi_training;
create policy "kpi_training: admin or hr change" on kpi_training
  for update
  using (is_admin_or_hr() and company_id = my_company_id())
  with check (is_admin_or_hr() and company_id = my_company_id());
