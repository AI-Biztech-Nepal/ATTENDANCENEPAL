-- Outlet manager ("KPI Task System — Workflow Design", new roles): an employee Admin or HR mark as the manager of their outlet (the
-- branch on their employee record). They keep their ordinary employee login and see, for everyone at that outlet:
--
--   * the team and who is in today (attendance, shifts, approved leave: a yes or no, never the reason),
--   * each person's published KPI months and tasks, and the outlet's published results,
--   * the outlet's audits and complaints, which they can also write down (never an audit about themselves).
--
-- They can look and write down audits and complaints; they cannot assign work, approve leave or change attendance, and they read
-- no pay, ID or contact details of anyone: the employees table stays closed to them, the team comes through outlet_team() with
-- a short list of safe columns. Months they read are published months only.
--
-- Run once, in the Supabase SQL editor, after 20261206180000_task_signoff.sql. Re-runnable.

alter table employees add column if not exists is_outlet_manager boolean not null default false;

-- The outlet (branch) the signed-in person manages; null for everyone else, and for a manager with no branch or no longer active.
create or replace function my_outlet_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select e.branch_id
  from profiles p
  join employees e on e.id = p.employee_id
  where p.id = auth.uid() and e.is_outlet_manager and e.status = 'active' and e.company_id = p.company_id
$$;

-- Everyone at that outlet, the manager included (leavers too: they have a status).
create or replace function outlet_team_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select e.id from employees e where my_outlet_id() is not null and e.branch_id = my_outlet_id() and e.company_id = my_company_id()
$$;

-- The team with the columns a manager may see, and nothing else.
create or replace function outlet_team()
returns table (
  id uuid, employee_code text, name text, department text, designation text, branch_id uuid,
  profile_photo_url text, gender text, status text, attendance_exempt boolean, date_of_joining date
)
language sql
stable
security definer
set search_path = public
as $$
  select e.id, e.employee_code::text, e.name::text, e.department::text, e.designation::text, e.branch_id,
         e.profile_photo_url::text, e.gender::text, e.status::text, e.attendance_exempt, e.date_of_joining::date
  from employees e
  where e.id in (select outlet_team_ids())
  order by e.name
$$;

-- Who of the team is on approved leave on a day: the ids only, never the reason.
create or replace function outlet_on_leave(p_day date)
returns table (employee_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select distinct l.employee_id from leave_requests l
  where l.status = 'approved' and l.start_date <= p_day and l.end_date >= p_day and l.employee_id in (select outlet_team_ids())
$$;

-- The team's figures for a month that has been published (nothing for one that has not, or was reopened).
create or replace function outlet_month_figures(p_start date, p_end date)
returns table (employee_id uuid, figures jsonb)
language sql
stable
security definer
set search_path = public
as $$
  select f.employee_id, f.figures
  from kpi_months k
  join kpi_month_figures f on f.month_id = k.id
  where my_outlet_id() is not null and k.company_id = my_company_id() and k.status = 'published'
    and k.period_start = p_start and k.period_end = p_end and f.employee_id in (select outlet_team_ids())
$$;

-- The company's published months, so the entry pages can say an entry for one will wait until it is reopened (the months table itself stays closed to them).
create or replace function outlet_locked_months()
returns table (period_start date, period_end date)
language sql
stable
security definer
set search_path = public
as $$
  select k.period_start, k.period_end from kpi_months k
  where my_outlet_id() is not null and k.company_id = my_company_id() and k.status = 'published'
$$;

revoke all on function my_outlet_id(), outlet_team_ids(), outlet_team(), outlet_on_leave(date), outlet_month_figures(date, date), outlet_locked_months() from public, anon;
grant execute on function my_outlet_id(), outlet_team_ids(), outlet_team(), outlet_on_leave(date), outlet_month_figures(date, date), outlet_locked_months() to authenticated;

-- As in 20261203120000_kpi_month_release.sql, and a manager also reads a person at their outlet.
create or replace function kpi_month_for(p_employee uuid, p_start date, p_end date)
returns table (state text, month_start date, month_end date, published_at timestamptz, published_by_name text, figures jsonb)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  c uuid;
  m kpi_months;
begin
  select e.company_id into c from employees e
  where e.id = p_employee
    and ((is_admin_or_hr() and e.company_id = my_company_id())
      or e.id = (select p.employee_id from profiles p where p.id = auth.uid())
      or e.id in (select outlet_team_ids()));
  if c is null then
    return;
  end if;
  select * into m from kpi_months k where k.company_id = c and k.period_start = p_start and k.period_end = p_end;
  if m.id is not null then
    state := m.status;
    month_start := m.period_start;
    month_end := m.period_end;
    if m.status = 'published' then
      published_at := m.published_at;
      published_by_name := m.published_by_name;
      select f.figures into figures from kpi_month_figures f where f.month_id = m.id and f.employee_id = p_employee;
    end if;
    return next;
    return;
  end if;
  select * into m from kpi_months k where k.company_id = c and k.period_start <= p_end and k.period_end >= p_start order by k.period_start limit 1;
  if m.id is not null then
    state := 'other';
    month_start := m.period_start;
    month_end := m.period_end;
  else
    state := 'unpublished';
  end if;
  return next;
end;
$$;

-- Read only: the team's punches, rosters and tasks.
drop policy if exists "attendance_logs: outlet manager reads the team" on attendance_logs;
create policy "attendance_logs: outlet manager reads the team" on attendance_logs
  for select to authenticated using (employee_id in (select outlet_team_ids()));

drop policy if exists "employee_daily_shifts: outlet manager reads the team" on employee_daily_shifts;
create policy "employee_daily_shifts: outlet manager reads the team" on employee_daily_shifts
  for select to authenticated using (employee_id in (select outlet_team_ids()));

drop policy if exists "employee_weekly_pattern: outlet manager reads the team" on employee_weekly_pattern;
create policy "employee_weekly_pattern: outlet manager reads the team" on employee_weekly_pattern
  for select to authenticated using (employee_id in (select outlet_team_ids()));

drop policy if exists "tasks: outlet manager reads the team" on tasks;
create policy "tasks: outlet manager reads the team" on tasks
  for select to authenticated using (assigned_to in (select outlet_team_ids()));

-- What the entry pages need to show: the company's checklists and which forms are switched on.
drop policy if exists "kpi_checklists: outlet manager reads" on kpi_checklists;
create policy "kpi_checklists: outlet manager reads" on kpi_checklists
  for select to authenticated using (my_outlet_id() is not null and company_id = my_company_id());

drop policy if exists "kpi_form_setup: outlet manager reads" on kpi_form_setup;
create policy "kpi_form_setup: outlet manager reads" on kpi_form_setup
  for select to authenticated using (my_outlet_id() is not null and company_id = my_company_id());

-- Audits of their outlet: read all of them, write those of their team, never one about themselves (an outlet audit of the
-- manager is somebody else's to write down).
drop policy if exists "kpi_audits: outlet manager reads" on kpi_audits;
create policy "kpi_audits: outlet manager reads" on kpi_audits
  for select to authenticated using (branch_id = my_outlet_id() and company_id = my_company_id());

drop policy if exists "kpi_audits: outlet manager adds" on kpi_audits;
create policy "kpi_audits: outlet manager adds" on kpi_audits
  for insert to authenticated
  with check (branch_id = my_outlet_id() and company_id = my_company_id() and employee_id in (select outlet_team_ids())
    and employee_id is distinct from (select p.employee_id from profiles p where p.id = auth.uid()));

drop policy if exists "kpi_audits: outlet manager changes" on kpi_audits;
create policy "kpi_audits: outlet manager changes" on kpi_audits
  for update to authenticated
  using (branch_id = my_outlet_id() and company_id = my_company_id() and employee_id is distinct from (select p.employee_id from profiles p where p.id = auth.uid()))
  with check (branch_id = my_outlet_id() and company_id = my_company_id() and employee_id in (select outlet_team_ids())
    and employee_id is distinct from (select p.employee_id from profiles p where p.id = auth.uid()));

-- Complaints of their outlet: read, write, and name who handled it from their team.
drop policy if exists "kpi_complaints: outlet manager reads" on kpi_complaints;
create policy "kpi_complaints: outlet manager reads" on kpi_complaints
  for select to authenticated using (branch_id = my_outlet_id() and company_id = my_company_id());

drop policy if exists "kpi_complaints: outlet manager adds" on kpi_complaints;
create policy "kpi_complaints: outlet manager adds" on kpi_complaints
  for insert to authenticated
  with check (branch_id = my_outlet_id() and company_id = my_company_id() and (employee_id is null or employee_id in (select outlet_team_ids())));

drop policy if exists "kpi_complaints: outlet manager changes" on kpi_complaints;
create policy "kpi_complaints: outlet manager changes" on kpi_complaints
  for update to authenticated
  using (branch_id = my_outlet_id() and company_id = my_company_id())
  with check (branch_id = my_outlet_id() and company_id = my_company_id() and (employee_id is null or employee_id in (select outlet_team_ids())));

-- "Entered by" reads the manager's own name. (The checks above stamp "Admin" for anyone who is not HR and has no full name.)
-- Fires after trg_kpi_audits_check / trg_kpi_complaints_check: triggers run in name order.
create or replace function kpi_entered_by_manager()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if my_outlet_id() is not null and not is_admin_or_hr() then
    new.entered_by_name := (select e.name from profiles p join employees e on e.id = p.employee_id where p.id = auth.uid());
  end if;
  return new;
end;
$$;

drop trigger if exists trg_kpi_audits_entered_by on kpi_audits;
create trigger trg_kpi_audits_entered_by before insert on kpi_audits
  for each row execute function kpi_entered_by_manager();

drop trigger if exists trg_kpi_complaints_entered_by on kpi_complaints;
create trigger trg_kpi_complaints_entered_by before insert on kpi_complaints
  for each row execute function kpi_entered_by_manager();

notify pgrst, 'reload schema';
