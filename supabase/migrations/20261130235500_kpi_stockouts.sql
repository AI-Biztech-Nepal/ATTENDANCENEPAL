-- Stock log (KPI data; each company names the page): one row each time an item runs out, with who was responsible, for the
-- stockouts KPI ("KPI Task System — Workflow Design", section 4).
--
-- The database holds the checks: an item is named, no day in the future, and the same item running out at the same branch
-- on the same day is one stockout (capital letters do not matter). Who entered a row, and when, is set here. Admin / HR
-- of the same company only; no delete, a wrong row is edited.
--
-- Run once, in the Supabase SQL editor, after 20261101200000_employee_performance_conduct.sql (it uses
-- touch_record_updated() from there). Re-runnable.

create table if not exists kpi_stockouts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references companies(id) on delete cascade,
  -- Who was responsible. The rows go with the employee when they are removed for good.
  employee_id uuid not null references employees(id) on delete cascade,
  branch_id uuid references branches(id) on delete set null,
  stock_date date not null,
  item text not null,
  entered_by_name text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  constraint kpi_stockouts_item_check check (char_length(btrim(item)) between 1 and 100)
);

-- Rows with no branch are never equal here, so removing a branch cannot collide; the trigger below covers them.
create unique index if not exists kpi_stockouts_once on kpi_stockouts (company_id, branch_id, stock_date, lower(btrim(item)));
create index if not exists idx_kpi_stockouts_company_day on kpi_stockouts (company_id, stock_date desc);

-- SECURITY DEFINER so the look-ups see every row the rules are about, whoever is asking (who may write is decided by
-- the policies below, against the company_id stamped here).
create or replace function kpi_stockouts_check()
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
  new_item boolean := tg_op = 'INSERT';
begin
  if tg_op = 'UPDATE' then
    new_person := new.employee_id is distinct from old.employee_id;
    new_branch := new.branch_id is distinct from old.branch_id;
    new_day := new.stock_date is distinct from old.stock_date;
    new_item := new.item is distinct from old.item;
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
  if new_day and new.stock_date > (now() at time zone 'Asia/Kathmandu')::date then
    raise exception 'That date is in the future';
  end if;
  -- A company without branches: the same rule, which the index cannot hold for an empty branch.
  if new.branch_id is null and (new_day or new_item) and exists (
    select 1 from kpi_stockouts s
    where s.company_id = c and s.branch_id is null and s.stock_date = new.stock_date
      and lower(btrim(s.item)) = lower(btrim(new.item)) and s.id <> new.id
  ) then
    raise exception using errcode = 'unique_violation', message = 'duplicate key value violates unique constraint "kpi_stockouts_once"';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_kpi_stockouts_check on kpi_stockouts;
create trigger trg_kpi_stockouts_check before insert or update on kpi_stockouts
  for each row execute function kpi_stockouts_check();

drop trigger if exists trg_touch_record_updated on kpi_stockouts;
create trigger trg_touch_record_updated before update on kpi_stockouts
  for each row execute function touch_record_updated();

alter table kpi_stockouts enable row level security;

drop policy if exists "kpi_stockouts: admin or hr read" on kpi_stockouts;
create policy "kpi_stockouts: admin or hr read" on kpi_stockouts
  for select using (is_admin_or_hr() and company_id = my_company_id());

drop policy if exists "kpi_stockouts: admin or hr add" on kpi_stockouts;
create policy "kpi_stockouts: admin or hr add" on kpi_stockouts
  for insert with check (is_admin_or_hr() and company_id = my_company_id());

drop policy if exists "kpi_stockouts: admin or hr change" on kpi_stockouts;
create policy "kpi_stockouts: admin or hr change" on kpi_stockouts
  for update
  using (is_admin_or_hr() and company_id = my_company_id())
  with check (is_admin_or_hr() and company_id = my_company_id());
