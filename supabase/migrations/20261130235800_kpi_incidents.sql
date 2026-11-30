-- Safety log (KPI data; each company names the page): one row for each safety incident, with what happened and, when
-- someone was, who was responsible, for the incidents KPI ("KPI Task System — Workflow Design", section 4).
--
-- The database holds the checks: what happened is written down, no day in the future, and the same words for the same
-- branch and day are the same incident typed twice. A safety record stays when the person it names is removed. Who
-- entered a row, and when, is set here. Admin / HR of the same company only; no delete, a wrong row is edited.
--
-- Run once, in the Supabase SQL editor, after 20261101200000_employee_performance_conduct.sql (it uses
-- touch_record_updated() from there). Re-runnable.

create table if not exists kpi_incidents (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references companies(id) on delete cascade,
  -- Empty when nobody was responsible.
  employee_id uuid references employees(id) on delete set null,
  branch_id uuid references branches(id) on delete set null,
  incident_date date not null,
  description text not null,
  entered_by_name text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  constraint kpi_incidents_description_check check (char_length(btrim(description)) between 1 and 500)
);

-- Rows with no branch are never equal here, so removing a branch cannot collide; the trigger below covers them.
create unique index if not exists kpi_incidents_once on kpi_incidents (company_id, branch_id, incident_date, lower(btrim(description)));
create index if not exists idx_kpi_incidents_company_day on kpi_incidents (company_id, incident_date desc);

-- SECURITY DEFINER so the look-ups see every row the rules are about, whoever is asking (who may write is decided by
-- the policies below, against the company_id stamped here).
create or replace function kpi_incidents_check()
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
  new_words boolean := tg_op = 'INSERT';
begin
  if tg_op = 'UPDATE' then
    new_person := new.employee_id is distinct from old.employee_id;
    new_branch := new.branch_id is distinct from old.branch_id;
    new_day := new.incident_date is distinct from old.incident_date;
    new_words := new.description is distinct from old.description;
    c := old.company_id;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.entered_by_name := old.entered_by_name;
  else
    -- Nobody need be named, so the company is the one of whoever is typing.
    c := my_company_id();
    if c is null then
      raise exception 'Sign in to add to the safety log';
    end if;
    new.created_by := auth.uid();
    new.created_at := now();
    new.entered_by_name := (
      select coalesce(nullif(btrim(full_name), ''), case role when 'hr' then 'HR' else 'Admin' end)
      from profiles where id = auth.uid()
    );
  end if;
  new.company_id := c;

  if new_person and new.employee_id is not null and (select company_id from employees where id = new.employee_id) is distinct from c then
    raise exception 'The person must be in the same company';
  end if;
  if new_branch and new.branch_id is not null and (select company_id from branches where id = new.branch_id) is distinct from c then
    raise exception 'The branch must be in the same company';
  end if;
  if new_day and new.incident_date > (now() at time zone 'Asia/Kathmandu')::date then
    raise exception 'That date is in the future';
  end if;
  -- A company without branches: the same rule, which the index cannot hold for an empty branch.
  if new.branch_id is null and (new_day or new_words) and exists (
    select 1 from kpi_incidents i
    where i.company_id = c and i.branch_id is null and i.incident_date = new.incident_date
      and lower(btrim(i.description)) = lower(btrim(new.description)) and i.id <> new.id
  ) then
    raise exception using errcode = 'unique_violation', message = 'duplicate key value violates unique constraint "kpi_incidents_once"';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_kpi_incidents_check on kpi_incidents;
create trigger trg_kpi_incidents_check before insert or update on kpi_incidents
  for each row execute function kpi_incidents_check();

drop trigger if exists trg_touch_record_updated on kpi_incidents;
create trigger trg_touch_record_updated before update on kpi_incidents
  for each row execute function touch_record_updated();

alter table kpi_incidents enable row level security;

drop policy if exists "kpi_incidents: admin or hr read" on kpi_incidents;
create policy "kpi_incidents: admin or hr read" on kpi_incidents
  for select using (is_admin_or_hr() and company_id = my_company_id());

drop policy if exists "kpi_incidents: admin or hr add" on kpi_incidents;
create policy "kpi_incidents: admin or hr add" on kpi_incidents
  for insert with check (is_admin_or_hr() and company_id = my_company_id());

drop policy if exists "kpi_incidents: admin or hr change" on kpi_incidents;
create policy "kpi_incidents: admin or hr change" on kpi_incidents
  for update
  using (is_admin_or_hr() and company_id = my_company_id())
  with check (is_admin_or_hr() and company_id = my_company_id());
