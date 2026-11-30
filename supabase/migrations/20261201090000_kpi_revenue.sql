-- Revenue, budget and cost (KPI data; each company names the page): one entry per branch per month (one for the whole
-- company where there are no branches), for the revenue and cost control KPIs ("KPI Task System — Workflow Design",
-- section 4: one entry per outlet per month).
--
-- A month is the exact period on screen, a Nepali or an English month. The database refuses two entries for one branch
-- whose periods overlap, so the same money is not counted twice through the other calendar. It also refuses negative
-- figures, an entry with none, and revenue or cost for a month that has not begun (its budget may be set ahead). Who
-- entered a row, and when, is set here. Admin / HR of the same company only. Unlike the logs, an entry can be removed:
-- one typed in the wrong calendar would otherwise block the right month for good.
--
-- Run once, in the Supabase SQL editor, after 20261101200000_employee_performance_conduct.sql (it uses
-- touch_record_updated() from there). Re-runnable.

create table if not exists kpi_revenue (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references companies(id) on delete cascade,
  branch_id uuid references branches(id) on delete set null,
  -- The figures of a company without branches. A row whose branch was removed has neither.
  whole_company boolean not null default false,
  period_start date not null,
  period_end date not null,
  revenue numeric(14, 2),
  budget numeric(14, 2),
  cost numeric(14, 2),
  entered_by_name text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  -- A month: 28 to 32 days.
  constraint kpi_revenue_period_check check (period_end - period_start between 27 and 31),
  constraint kpi_revenue_amounts_check check (coalesce(revenue, 0) >= 0 and coalesce(budget, 0) >= 0 and coalesce(cost, 0) >= 0),
  constraint kpi_revenue_something_check check (num_nonnulls(revenue, budget, cost) > 0)
);

create unique index if not exists kpi_revenue_branch_once on kpi_revenue (company_id, branch_id, period_start) where branch_id is not null;
create unique index if not exists kpi_revenue_whole_once on kpi_revenue (company_id, period_start) where whole_company;
create index if not exists idx_kpi_revenue_company_month on kpi_revenue (company_id, period_start desc);

-- SECURITY DEFINER so the look-ups see every row the rules are about, whoever is asking (who may write is decided by
-- the policies below, against the company_id stamped here).
create or replace function kpi_revenue_check()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  c uuid;
  -- Whether each is being set now. An untouched one is never looked up again: when a branch is removed, the database
  -- updates its rows.
  new_branch boolean := tg_op = 'INSERT';
  new_period boolean := tg_op = 'INSERT';
begin
  if tg_op = 'UPDATE' then
    new_branch := new.branch_id is distinct from old.branch_id;
    new_period := new.period_start is distinct from old.period_start or new.period_end is distinct from old.period_end;
    c := old.company_id;
    new.whole_company := old.whole_company and new.branch_id is null;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.entered_by_name := old.entered_by_name;
  else
    c := my_company_id();
    if c is null then
      raise exception 'Sign in to enter figures';
    end if;
    new.whole_company := new.branch_id is null;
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
  if new.period_start > (now() at time zone 'Asia/Kathmandu')::date and (new.revenue is not null or new.cost is not null) then
    raise exception 'The month has not begun: only the budget can be entered';
  end if;
  if (new_period or (new_branch and new.branch_id is not null)) and exists (
    select 1 from kpi_revenue r
    where r.company_id = c and r.id <> new.id
      and (r.branch_id = new.branch_id or (r.whole_company and new.whole_company))
      and r.period_start <= new.period_end and r.period_end >= new.period_start
  ) then
    raise exception using errcode = 'unique_violation', message = 'duplicate key value violates unique constraint "kpi_revenue_once": figures already cover these days';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_kpi_revenue_check on kpi_revenue;
create trigger trg_kpi_revenue_check before insert or update on kpi_revenue
  for each row execute function kpi_revenue_check();

drop trigger if exists trg_touch_record_updated on kpi_revenue;
create trigger trg_touch_record_updated before update on kpi_revenue
  for each row execute function touch_record_updated();

alter table kpi_revenue enable row level security;

drop policy if exists "kpi_revenue: admin or hr full access" on kpi_revenue;
create policy "kpi_revenue: admin or hr full access" on kpi_revenue
  for all
  using (is_admin_or_hr() and company_id = my_company_id())
  with check (is_admin_or_hr() and company_id = my_company_id());
