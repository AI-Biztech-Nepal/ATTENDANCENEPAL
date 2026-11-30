-- Audit checklists (KPI data > Audit checklist; "KPI Task System — Workflow Design", section 4): hygiene compliance
-- (therapist), cleanliness (attendant) and the outlet audit (manager). Each company sets its own checklist per kind
-- (items with the points possible); each audit keeps its own copy of the items, so changing a checklist later does not
-- change an audit already saved.
--
-- The database holds the checks: points earned are whole numbers from 0 up to the points possible, no duplicate audit,
-- no date in the future. The totals, and who entered a row and when, are set here and cannot be sent in.
--
-- Admin / HR of the same company only. There is no delete: a wrong audit is corrected with an edit.
--
-- Run once, in the Supabase SQL editor, after 20261101200000_employee_performance_conduct.sql (it uses
-- touch_record_updated() from there). Re-runnable.

-- A whole number inside a range (the CASEs keep the casts away from anything that is not one).
create or replace function kpi_whole(v jsonb, lowest int, highest int)
returns boolean
language sql
immutable
as $$
  select coalesce(
    case when jsonb_typeof(v) = 'number' and v::text ~ '^[0-9]{1,6}$' then (v::text)::int between lowest and highest end,
    false)
$$;

-- A checklist: 1 to 50 of {item, points}.
create or replace function kpi_checklist_ok(items jsonb)
returns boolean
language sql
immutable
as $$
  select case
    when jsonb_typeof(items) is distinct from 'array' then false
    when jsonb_array_length(items) not between 1 and 50 then false
    else not exists (
      select 1 from jsonb_array_elements(items) i
      where jsonb_typeof(i -> 'item') is distinct from 'string'
         or char_length(btrim(i ->> 'item')) not between 1 and 200
         or not kpi_whole(i -> 'points', 1, 1000))
  end
$$;

-- An audit's lines: 1 to 50 of {item, possible, earned}, with earned never above possible.
create or replace function kpi_audit_lines_ok(lines jsonb)
returns boolean
language sql
immutable
as $$
  select case
    when jsonb_typeof(lines) is distinct from 'array' then false
    when jsonb_array_length(lines) not between 1 and 50 then false
    else not exists (
      select 1 from jsonb_array_elements(lines) l
      where jsonb_typeof(l -> 'item') is distinct from 'string'
         or char_length(btrim(l ->> 'item')) not between 1 and 200
         or not kpi_whole(l -> 'possible', 1, 1000)
         or not kpi_whole(l -> 'earned', 0, case when kpi_whole(l -> 'possible', 1, 1000) then (l ->> 'possible')::int else 0 end))
  end
$$;

create table if not exists kpi_checklists (
  company_id uuid not null default my_company_id() references companies(id) on delete cascade,
  kind text not null,
  items jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (company_id, kind),
  constraint kpi_checklists_kind_check check (kind in ('hygiene', 'cleanliness', 'outlet')),
  constraint kpi_checklists_items_check check (kpi_checklist_ok(items))
);

drop trigger if exists trg_touch_record_updated on kpi_checklists;
create trigger trg_touch_record_updated before update on kpi_checklists
  for each row execute function touch_record_updated();

create table if not exists kpi_audits (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references companies(id) on delete cascade,
  kind text not null,
  -- Who was audited: the therapist, the attendant, or the outlet's manager. The rows go with them.
  employee_id uuid not null references employees(id) on delete cascade,
  -- The outlet (a branch).
  branch_id uuid references branches(id) on delete set null,
  audit_date date not null,
  lines jsonb not null,
  points_earned integer not null default 0,
  points_possible integer not null default 0,
  entered_by_name text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  constraint kpi_audits_kind_check check (kind in ('hygiene', 'cleanliness', 'outlet')),
  constraint kpi_audits_lines_check check (kpi_audit_lines_ok(lines))
);

-- One audit of a kind per person per day, and one outlet audit per outlet per day.
create unique index if not exists kpi_audits_once on kpi_audits (employee_id, kind, audit_date);
create unique index if not exists kpi_audits_outlet_once on kpi_audits (branch_id, audit_date) where kind = 'outlet';
create index if not exists idx_kpi_audits_company_day on kpi_audits (company_id, audit_date desc);

-- SECURITY DEFINER so the look-ups see every row the rules are about, whoever is asking (who may write is decided by
-- the policies below, against the company_id stamped here).
create or replace function kpi_audits_check()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  c uuid;
  -- Whether each is being set now. An untouched one is never looked up again: when employees or outlets are removed,
  -- the database updates these rows while some of what they name is already gone.
  new_person boolean := tg_op = 'INSERT';
  new_outlet boolean := tg_op = 'INSERT';
  new_day boolean := tg_op = 'INSERT';
begin
  if tg_op = 'UPDATE' then
    new_person := new.employee_id is distinct from old.employee_id;
    new_outlet := new.branch_id is distinct from old.branch_id;
    new_day := new.audit_date is distinct from old.audit_date;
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
  if new_outlet and new.branch_id is not null and (select company_id from branches where id = new.branch_id) is distinct from c then
    raise exception 'The outlet must be in the same company';
  end if;
  if new_day and new.audit_date > (now() at time zone 'Asia/Kathmandu')::date then
    raise exception 'That date is in the future';
  end if;

  -- Bad lines are refused by the constraint just after this; they are not added up.
  if kpi_audit_lines_ok(new.lines) then
    select sum((l ->> 'earned')::int), sum((l ->> 'possible')::int)
      into new.points_earned, new.points_possible
      from jsonb_array_elements(new.lines) l;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_kpi_audits_check on kpi_audits;
create trigger trg_kpi_audits_check before insert or update on kpi_audits
  for each row execute function kpi_audits_check();

drop trigger if exists trg_touch_record_updated on kpi_audits;
create trigger trg_touch_record_updated before update on kpi_audits
  for each row execute function touch_record_updated();

alter table kpi_checklists enable row level security;
alter table kpi_audits enable row level security;

drop policy if exists "kpi_checklists: admin or hr full access" on kpi_checklists;
create policy "kpi_checklists: admin or hr full access" on kpi_checklists
  for all
  using (is_admin_or_hr() and company_id = my_company_id())
  with check (is_admin_or_hr() and company_id = my_company_id());

drop policy if exists "kpi_audits: admin or hr read" on kpi_audits;
create policy "kpi_audits: admin or hr read" on kpi_audits
  for select using (is_admin_or_hr() and company_id = my_company_id());

drop policy if exists "kpi_audits: admin or hr add" on kpi_audits;
create policy "kpi_audits: admin or hr add" on kpi_audits
  for insert with check (is_admin_or_hr() and company_id = my_company_id());

drop policy if exists "kpi_audits: admin or hr change" on kpi_audits;
create policy "kpi_audits: admin or hr change" on kpi_audits
  for update
  using (is_admin_or_hr() and company_id = my_company_id())
  with check (is_admin_or_hr() and company_id = my_company_id());
