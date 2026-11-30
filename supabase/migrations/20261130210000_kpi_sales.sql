-- Extra sales (KPI data; each company names the page): add-ons and product sales, each by the person who sold it, for the
-- upselling KPI ("KPI Task System — Workflow Design", section 4: amount over zero; linked to a session).
--
-- A sale may belong to a visit (a session log row); its day and branch are then the visit's, and stay so when the visit is
-- corrected. Whether a company must link every sale is its own choice (kpi_form_setup.sale_needs_visit, asked by the
-- website); a company without the session log records sales on their own.
--
-- The database holds the checks: amount over zero, no date in the future, and the same sale on the same visit (kind,
-- amount and seller) only once. Two equal sales without a visit can both be real, so those are not refused.
-- Who entered a row, and when, is set here. Admin / HR of the same company only; no delete, a wrong sale is edited.
--
-- Run once, in the Supabase SQL editor, after 20261130150000_kpi_sessions.sql and 20261130190000_kpi_any_company.sql.
-- Re-runnable.

alter table kpi_form_setup add column if not exists sale_needs_visit boolean not null default true;

create table if not exists kpi_sales (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references companies(id) on delete cascade,
  visit_id uuid references kpi_sessions(id) on delete set null,
  -- Who sold it. The rows go with the employee when they are removed for good.
  seller_id uuid not null references employees(id) on delete cascade,
  branch_id uuid references branches(id) on delete set null,
  sale_date date not null,
  kind text not null,
  amount numeric(12, 2) not null,
  entered_by_name text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  constraint kpi_sales_kind_check check (kind in ('addon', 'product')),
  constraint kpi_sales_amount_check check (amount > 0)
);

create unique index if not exists kpi_sales_visit_once on kpi_sales (visit_id, kind, amount, seller_id) where visit_id is not null;
create index if not exists idx_kpi_sales_company_day on kpi_sales (company_id, sale_date desc);

-- SECURITY DEFINER so the look-ups see every row the rules are about, whoever is asking (who may write is decided by
-- the policies below, against the company_id stamped here).
create or replace function kpi_sales_check()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  c uuid;
  v record;
  -- Whether each is being set now. An untouched one is never required to still exist: when employees or branches are
  -- removed, the database updates these rows while some of what they name is already gone.
  new_seller boolean := tg_op = 'INSERT';
  new_visit boolean := tg_op = 'INSERT';
  new_branch boolean := tg_op = 'INSERT';
  new_day boolean := tg_op = 'INSERT';
begin
  if tg_op = 'UPDATE' then
    new_seller := new.seller_id is distinct from old.seller_id;
    new_visit := new.visit_id is distinct from old.visit_id;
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

  if new_seller then
    select company_id into c from employees where id = new.seller_id;
    if c is null then
      raise exception 'No such employee, or employee has no company_id';
    end if;
  end if;
  new.company_id := c;

  -- A linked sale takes its day and branch from the visit.
  if new.visit_id is not null then
    select company_id, session_date, branch_id into v from kpi_sessions where id = new.visit_id;
    if found then
      if new_visit and v.company_id is distinct from c then
        raise exception 'That visit does not exist';
      end if;
      new.sale_date := v.session_date;
      -- A branch being removed clears it here; it is not put back.
      if new_visit or new.branch_id is not null then
        new.branch_id := v.branch_id;
      end if;
    elsif new_visit then
      raise exception 'That visit does not exist';
    end if;
  end if;

  if tg_op = 'UPDATE' then
    new_branch := new.branch_id is distinct from old.branch_id;
    new_day := new.sale_date is distinct from old.sale_date;
  end if;
  if new_branch and new.branch_id is not null and (select company_id from branches where id = new.branch_id) is distinct from c then
    raise exception 'The branch must be in the same company';
  end if;
  if new_day and new.sale_date > (now() at time zone 'Asia/Kathmandu')::date then
    raise exception 'That date is in the future';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_kpi_sales_check on kpi_sales;
create trigger trg_kpi_sales_check before insert or update on kpi_sales
  for each row execute function kpi_sales_check();

drop trigger if exists trg_touch_record_updated on kpi_sales;
create trigger trg_touch_record_updated before update on kpi_sales
  for each row execute function touch_record_updated();

-- Correcting a visit's day or branch moves its sales with it.
create or replace function kpi_sessions_move_sales()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update kpi_sales set sale_date = new.session_date, branch_id = new.branch_id where visit_id = new.id;
  return null;
end;
$$;

drop trigger if exists trg_kpi_sessions_move_sales on kpi_sessions;
create trigger trg_kpi_sessions_move_sales after update of session_date, branch_id on kpi_sessions
  for each row when (old.session_date is distinct from new.session_date or old.branch_id is distinct from new.branch_id)
  execute function kpi_sessions_move_sales();

alter table kpi_sales enable row level security;

drop policy if exists "kpi_sales: admin or hr read" on kpi_sales;
create policy "kpi_sales: admin or hr read" on kpi_sales
  for select using (is_admin_or_hr() and company_id = my_company_id());

drop policy if exists "kpi_sales: admin or hr add" on kpi_sales;
create policy "kpi_sales: admin or hr add" on kpi_sales
  for insert with check (is_admin_or_hr() and company_id = my_company_id());

drop policy if exists "kpi_sales: admin or hr change" on kpi_sales;
create policy "kpi_sales: admin or hr change" on kpi_sales
  for update
  using (is_admin_or_hr() and company_id = my_company_id())
  with check (is_admin_or_hr() and company_id = my_company_id());
