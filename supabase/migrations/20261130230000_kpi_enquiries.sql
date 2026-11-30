-- Enquiry log (KPI data; each company names the page): one enquiry per row, with who handled it, when it came in, when it
-- was answered and whether it led to a visit, for booking conversion and response time ("KPI Task System — Workflow
-- Design", section 4: received before responded). No name or phone of the person who asked is kept.
--
-- The database holds the checks: a reply has both its day and its time, never before the enquiry came in; no day in the
-- future; and the same person cannot receive two enquiries at the same minute (that is one typed twice). Who entered a
-- row, and when, is set here. Admin / HR of the same company only; no delete, a wrong enquiry is edited.
--
-- Run once, in the Supabase SQL editor, after 20261101200000_employee_performance_conduct.sql (it uses
-- touch_record_updated() from there). Re-runnable.

create table if not exists kpi_enquiries (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references companies(id) on delete cascade,
  -- Who handled it. The rows go with the employee when they are removed for good.
  employee_id uuid not null references employees(id) on delete cascade,
  branch_id uuid references branches(id) on delete set null,
  received_on date not null,
  received_at time not null,
  -- Both empty until it is answered.
  replied_on date,
  replied_at time,
  -- Whether it led to a visit; empty while that is not known.
  booked boolean,
  entered_by_name text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  constraint kpi_enquiries_reply_whole_check check ((replied_on is null) = (replied_at is null)),
  constraint kpi_enquiries_reply_after_check check (replied_on + replied_at >= received_on + received_at),
  constraint kpi_enquiries_once unique (employee_id, received_on, received_at)
);

create index if not exists idx_kpi_enquiries_company_day on kpi_enquiries (company_id, received_on desc);

-- SECURITY DEFINER so the look-ups see every row the rules are about, whoever is asking (who may write is decided by
-- the policies below, against the company_id stamped here).
create or replace function kpi_enquiries_check()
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
  new_reply boolean := tg_op = 'INSERT';
begin
  if tg_op = 'UPDATE' then
    new_person := new.employee_id is distinct from old.employee_id;
    new_branch := new.branch_id is distinct from old.branch_id;
    new_received := new.received_on is distinct from old.received_on;
    new_reply := new.replied_on is distinct from old.replied_on;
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
  if (new_received and new.received_on > today) or (new_reply and new.replied_on > today) then
    raise exception 'That date is in the future';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_kpi_enquiries_check on kpi_enquiries;
create trigger trg_kpi_enquiries_check before insert or update on kpi_enquiries
  for each row execute function kpi_enquiries_check();

drop trigger if exists trg_touch_record_updated on kpi_enquiries;
create trigger trg_touch_record_updated before update on kpi_enquiries
  for each row execute function touch_record_updated();

alter table kpi_enquiries enable row level security;

drop policy if exists "kpi_enquiries: admin or hr read" on kpi_enquiries;
create policy "kpi_enquiries: admin or hr read" on kpi_enquiries
  for select using (is_admin_or_hr() and company_id = my_company_id());

drop policy if exists "kpi_enquiries: admin or hr add" on kpi_enquiries;
create policy "kpi_enquiries: admin or hr add" on kpi_enquiries
  for insert with check (is_admin_or_hr() and company_id = my_company_id());

drop policy if exists "kpi_enquiries: admin or hr change" on kpi_enquiries;
create policy "kpi_enquiries: admin or hr change" on kpi_enquiries
  for update
  using (is_admin_or_hr() and company_id = my_company_id())
  with check (is_admin_or_hr() and company_id = my_company_id());
