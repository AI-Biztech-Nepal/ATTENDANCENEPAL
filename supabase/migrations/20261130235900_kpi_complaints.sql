-- Complaints log (KPI data; each company names the page): one row for each complaint, with when it came in, who handled it
-- and when it was resolved, for the complaint resolution KPI ("KPI Task System — Workflow Design", section 4: resolved
-- after received).
--
-- The database holds the checks: the complaint is written down; resolved is never before received (the same day is fine);
-- a complaint is resolved only with a handler named; no day in the future; and the same words for the same branch and day
-- received are one complaint typed twice. A complaint stays when the person it names is removed. Who entered a row, and
-- when, is set here. Admin / HR of the same company only; no delete, a wrong row is edited.
--
-- Run once, in the Supabase SQL editor, after 20261101200000_employee_performance_conduct.sql (it uses
-- touch_record_updated() from there). Re-runnable.

create table if not exists kpi_complaints (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references companies(id) on delete cascade,
  -- Who handled it. Empty while nobody has.
  employee_id uuid references employees(id) on delete set null,
  branch_id uuid references branches(id) on delete set null,
  received_on date not null,
  -- Empty until it is resolved.
  resolved_on date,
  description text not null,
  entered_by_name text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  constraint kpi_complaints_description_check check (char_length(btrim(description)) between 1 and 500),
  constraint kpi_complaints_resolved_check check (resolved_on >= received_on)
);

-- Rows with no branch are never equal here, so removing a branch cannot collide; the trigger below covers them.
create unique index if not exists kpi_complaints_once on kpi_complaints (company_id, branch_id, received_on, lower(btrim(description)));
create index if not exists idx_kpi_complaints_company_day on kpi_complaints (company_id, received_on desc);

-- SECURITY DEFINER so the look-ups see every row the rules are about, whoever is asking (who may write is decided by
-- the policies below, against the company_id stamped here).
create or replace function kpi_complaints_check()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  c uuid;
  today date := (now() at time zone 'Asia/Kathmandu')::date;
  -- Whether each is being set now. An untouched one is never looked up again: when employees or branches are removed,
  -- the database updates these rows while some of what they name is already gone.
  new_person boolean := tg_op = 'INSERT';
  new_branch boolean := tg_op = 'INSERT';
  new_received boolean := tg_op = 'INSERT';
  new_resolved boolean := tg_op = 'INSERT';
  new_words boolean := tg_op = 'INSERT';
begin
  if tg_op = 'UPDATE' then
    new_person := new.employee_id is distinct from old.employee_id;
    new_branch := new.branch_id is distinct from old.branch_id;
    new_received := new.received_on is distinct from old.received_on;
    new_resolved := new.resolved_on is distinct from old.resolved_on;
    new_words := new.description is distinct from old.description;
    c := old.company_id;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.entered_by_name := old.entered_by_name;
  else
    -- Nobody need be named yet, so the company is the one of whoever is typing.
    c := my_company_id();
    if c is null then
      raise exception 'Sign in to add to the complaints log';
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
  -- Asked only when it is being resolved: removing a person later leaves their complaints resolved.
  if new_resolved and new.resolved_on is not null and new.employee_id is null then
    raise exception 'Say who handled it to mark it resolved';
  end if;
  if new_branch and new.branch_id is not null and (select company_id from branches where id = new.branch_id) is distinct from c then
    raise exception 'The branch must be in the same company';
  end if;
  if (new_received and new.received_on > today) or (new_resolved and new.resolved_on > today) then
    raise exception 'That date is in the future';
  end if;
  -- A company without branches: the same rule, which the index cannot hold for an empty branch.
  if new.branch_id is null and (new_received or new_words) and exists (
    select 1 from kpi_complaints k
    where k.company_id = c and k.branch_id is null and k.received_on = new.received_on
      and lower(btrim(k.description)) = lower(btrim(new.description)) and k.id <> new.id
  ) then
    raise exception using errcode = 'unique_violation', message = 'duplicate key value violates unique constraint "kpi_complaints_once"';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_kpi_complaints_check on kpi_complaints;
create trigger trg_kpi_complaints_check before insert or update on kpi_complaints
  for each row execute function kpi_complaints_check();

drop trigger if exists trg_touch_record_updated on kpi_complaints;
create trigger trg_touch_record_updated before update on kpi_complaints
  for each row execute function touch_record_updated();

alter table kpi_complaints enable row level security;

drop policy if exists "kpi_complaints: admin or hr read" on kpi_complaints;
create policy "kpi_complaints: admin or hr read" on kpi_complaints
  for select using (is_admin_or_hr() and company_id = my_company_id());

drop policy if exists "kpi_complaints: admin or hr add" on kpi_complaints;
create policy "kpi_complaints: admin or hr add" on kpi_complaints
  for insert with check (is_admin_or_hr() and company_id = my_company_id());

drop policy if exists "kpi_complaints: admin or hr change" on kpi_complaints;
create policy "kpi_complaints: admin or hr change" on kpi_complaints
  for update
  using (is_admin_or_hr() and company_id = my_company_id())
  with check (is_admin_or_hr() and company_id = my_company_id());
