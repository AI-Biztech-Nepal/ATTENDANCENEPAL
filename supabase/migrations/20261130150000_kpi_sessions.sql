-- Session log: one row per treatment, typed in from paper (KPI data > Session log; "KPI Task System — Workflow
-- Design", section 4). It feeds rebooking, treatment punctuality, utilisation and services (therapist) and wait time
-- (front desk). A guest is known only by a reference number, never a name or phone.
--
-- The database holds the document's checks, so they apply to every client: end after start, no duplicate, no date in
-- the future, not for a therapist on approved leave (unless they punched in that day). The week off / roster half of
-- "therapist on shift" is checked by the website. Who entered a row, and when, is set here and cannot be sent in.
--
-- Admin / HR of the same company only. There is no delete: a wrong entry is corrected with an edit.
--
-- Run once, in the Supabase SQL editor, after 20261101200000_employee_performance_conduct.sql (it uses
-- touch_record_updated() from there). Re-runnable.

create table if not exists kpi_sessions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references companies(id) on delete cascade,
  -- The therapist. The rows go with the employee when they are removed for good.
  employee_id uuid not null references employees(id) on delete cascade,
  -- The outlet (a branch) and who was at the front desk.
  branch_id uuid references branches(id) on delete set null,
  front_desk_id uuid references employees(id) on delete set null,
  session_date date not null,
  customer_ref text not null,
  arrived_at time not null,
  -- Empty for a guest who walked in without a booking.
  booked_at time,
  started_at time not null,
  ended_at time not null,
  entered_by_name text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  -- At most 8 digits, so a phone number cannot be typed here.
  constraint kpi_sessions_ref_check check (customer_ref ~ '^[0-9]{1,8}$'),
  constraint kpi_sessions_end_check check (ended_at > started_at),
  constraint kpi_sessions_arrived_check check (arrived_at <= started_at),
  -- The same therapist cannot start two treatments at the same moment: that is the same session typed twice.
  constraint kpi_sessions_once unique (employee_id, session_date, started_at)
);

create index if not exists idx_kpi_sessions_company_day on kpi_sessions (company_id, session_date desc);

-- SECURITY DEFINER so the look-ups see every row the rules are about, whoever is asking (who may write is decided by
-- the policies below, against the company_id stamped here).
create or replace function kpi_sessions_check()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  c uuid;
  -- Whether each is being set now. An untouched one is never looked up again: when employees or outlets are removed,
  -- the database updates these rows while some of the people they name are already gone.
  new_therapist boolean := tg_op = 'INSERT';
  new_desk boolean := tg_op = 'INSERT';
  new_outlet boolean := tg_op = 'INSERT';
  new_day boolean := tg_op = 'INSERT';
begin
  if tg_op = 'UPDATE' then
    new_therapist := new.employee_id is distinct from old.employee_id;
    new_desk := new.front_desk_id is distinct from old.front_desk_id;
    new_outlet := new.branch_id is distinct from old.branch_id;
    new_day := new.session_date is distinct from old.session_date;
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

  if new_therapist then
    select company_id into c from employees where id = new.employee_id;
    if c is null then
      raise exception 'No such employee, or employee has no company_id';
    end if;
  end if;
  new.company_id := c;
  if new_desk and new.front_desk_id is not null and (select company_id from employees where id = new.front_desk_id) is distinct from c then
    raise exception 'The front desk person must be in the same company';
  end if;
  if new_outlet and new.branch_id is not null and (select company_id from branches where id = new.branch_id) is distinct from c then
    raise exception 'The outlet must be in the same company';
  end if;

  -- Only when the day or the therapist is set: leave approved later must not stop a time being corrected.
  if new_day or new_therapist then
    if new.session_date > (now() at time zone 'Asia/Kathmandu')::date then
      raise exception 'That date is in the future';
    end if;
    if exists (
      select 1 from leave_requests l
      where l.employee_id = new.employee_id and l.status = 'approved' and new.session_date between l.start_date and l.end_date
    ) and not exists (
      select 1 from attendance_logs a
      where a.employee_id = new.employee_id and (a.punch_time at time zone 'Asia/Kathmandu')::date = new.session_date
    ) then
      raise exception 'The therapist is on approved leave on this day';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_kpi_sessions_check on kpi_sessions;
create trigger trg_kpi_sessions_check before insert or update on kpi_sessions
  for each row execute function kpi_sessions_check();

drop trigger if exists trg_touch_record_updated on kpi_sessions;
create trigger trg_touch_record_updated before update on kpi_sessions
  for each row execute function touch_record_updated();

alter table kpi_sessions enable row level security;

drop policy if exists "kpi_sessions: admin or hr read" on kpi_sessions;
create policy "kpi_sessions: admin or hr read" on kpi_sessions
  for select using (is_admin_or_hr() and company_id = my_company_id());

drop policy if exists "kpi_sessions: admin or hr add" on kpi_sessions;
create policy "kpi_sessions: admin or hr add" on kpi_sessions
  for insert with check (is_admin_or_hr() and company_id = my_company_id());

drop policy if exists "kpi_sessions: admin or hr change" on kpi_sessions;
create policy "kpi_sessions: admin or hr change" on kpi_sessions
  for update
  using (is_admin_or_hr() and company_id = my_company_id())
  with check (is_admin_or_hr() and company_id = my_company_id());
