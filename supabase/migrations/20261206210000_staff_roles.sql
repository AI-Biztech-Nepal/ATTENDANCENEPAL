-- Three more staff roles ("KPI Task System — Workflow Design", new roles). Like the outlet manager they are an ordinary employee login that
-- Admin or HR mark with one setting on the employee record (employees.staff_role); nobody can set it on themselves.
--
--   front_desk            (needs a branch)  types in the visits (Service log), the enquiries and the customer feedback forms of THEIR outlet, and sees
--                                           who of that outlet's team is in today. No results, audits, pay or other staff details. The guest's
--                                           name and phone go in with the form and are never shown back to them (only Admin / HR read them).
--   attendant_supervisor  (needs a branch)  sees the team of their outlet, their tasks, and checks the tasks marked for sign-off: Verified or
--                                           Sent back (the employee is told, with the reason). Cannot assign tasks, change attendance, or check
--                                           their own task.
--   finance                                 types in revenue, budget and cost for every branch (the monthly Revenue log). Nothing about staff, pay or KPIs.
--
-- A role does nothing until the person is active, and the two outlet roles do nothing without a branch (fail closed).
--
-- Run once, in the Supabase SQL editor, after 20261206200000_outlet_manager.sql and 20261206180000_task_signoff.sql. Re-runnable.
-- Do not run 20261124180000_task_notifications.sql again after this (it brings back older task notices).

alter table employees add column if not exists staff_role text;
alter table employees drop constraint if exists employees_staff_role_check;
alter table employees add constraint employees_staff_role_check
  check (staff_role is null or staff_role in ('front_desk', 'attendant_supervisor', 'finance'));

-- The signed-in person's role, or null (not marked, not active, or not in their own company).
create or replace function my_staff_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select e.staff_role
  from profiles p
  join employees e on e.id = p.employee_id
  where p.id = auth.uid() and e.status = 'active' and e.company_id = p.company_id
$$;

-- The outlet of a front desk person or an attendant supervisor: their own branch. Null for anyone else, or with no branch.
create or replace function my_desk_branch()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select e.branch_id
  from profiles p
  join employees e on e.id = p.employee_id
  where p.id = auth.uid() and e.status = 'active' and e.company_id = p.company_id
    and e.staff_role in ('front_desk', 'attendant_supervisor')
$$;

-- Everyone at that outlet (leavers too: they have a status). Empty for anyone who is not one of the two.
create or replace function desk_team_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select e.id from employees e where e.branch_id = my_desk_branch() and e.company_id = my_company_id()
$$;

-- The team and who is on leave: the same lists the outlet manager has (safe columns only), now also for the two outlet roles.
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
  where e.id in (select outlet_team_ids() union select desk_team_ids())
  order by e.name
$$;

create or replace function outlet_on_leave(p_day date)
returns table (employee_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select distinct l.employee_id from leave_requests l
  where l.status = 'approved' and l.start_date <= p_day and l.end_date >= p_day
    and l.employee_id in (select outlet_team_ids() union select desk_team_ids())
$$;

-- The dates of the company's published months, so an entry page can say an entry for one waits until it is reopened (also for the three roles).
create or replace function outlet_locked_months()
returns table (period_start date, period_end date)
language sql
stable
security definer
set search_path = public
as $$
  select k.period_start, k.period_end from kpi_months k
  where (my_outlet_id() is not null or my_staff_role() is not null) and k.company_id = my_company_id() and k.status = 'published'
$$;

revoke all on function my_staff_role(), my_desk_branch(), desk_team_ids(), outlet_team(), outlet_on_leave(date), outlet_locked_months() from public, anon;
grant execute on function my_staff_role(), my_desk_branch(), desk_team_ids(), outlet_team(), outlet_on_leave(date), outlet_locked_months() to authenticated;

-- Who is in today: the two outlet roles read the attendance, shifts and weekly pattern of their outlet's team (read only).
drop policy if exists "attendance_logs: desk reads the team" on attendance_logs;
create policy "attendance_logs: desk reads the team" on attendance_logs
  for select to authenticated using (employee_id in (select desk_team_ids()));

drop policy if exists "employee_daily_shifts: desk reads the team" on employee_daily_shifts;
create policy "employee_daily_shifts: desk reads the team" on employee_daily_shifts
  for select to authenticated using (employee_id in (select desk_team_ids()));

drop policy if exists "employee_weekly_pattern: desk reads the team" on employee_weekly_pattern;
create policy "employee_weekly_pattern: desk reads the team" on employee_weekly_pattern
  for select to authenticated using (employee_id in (select desk_team_ids()));

-- The company's names and switches for the forms (not sensitive), so the entry pages can say what the company calls them.
drop policy if exists "kpi_form_setup: staff roles read" on kpi_form_setup;
create policy "kpi_form_setup: staff roles read" on kpi_form_setup
  for select to authenticated using (my_staff_role() is not null and company_id = my_company_id());

-- ---- Front desk: the visits and enquiries of their outlet, for people of that outlet.
drop policy if exists "kpi_sessions: front desk reads" on kpi_sessions;
create policy "kpi_sessions: front desk reads" on kpi_sessions
  for select to authenticated using (my_staff_role() = 'front_desk' and branch_id = my_desk_branch() and company_id = my_company_id());

drop policy if exists "kpi_sessions: front desk adds" on kpi_sessions;
create policy "kpi_sessions: front desk adds" on kpi_sessions
  for insert to authenticated
  with check (my_staff_role() = 'front_desk' and branch_id = my_desk_branch() and company_id = my_company_id() and employee_id in (select desk_team_ids()));

drop policy if exists "kpi_sessions: front desk changes" on kpi_sessions;
create policy "kpi_sessions: front desk changes" on kpi_sessions
  for update to authenticated
  using (my_staff_role() = 'front_desk' and branch_id = my_desk_branch() and company_id = my_company_id())
  with check (my_staff_role() = 'front_desk' and branch_id = my_desk_branch() and company_id = my_company_id() and employee_id in (select desk_team_ids()));

drop policy if exists "kpi_enquiries: front desk reads" on kpi_enquiries;
create policy "kpi_enquiries: front desk reads" on kpi_enquiries
  for select to authenticated using (my_staff_role() = 'front_desk' and branch_id = my_desk_branch() and company_id = my_company_id());

drop policy if exists "kpi_enquiries: front desk adds" on kpi_enquiries;
create policy "kpi_enquiries: front desk adds" on kpi_enquiries
  for insert to authenticated
  with check (my_staff_role() = 'front_desk' and branch_id = my_desk_branch() and company_id = my_company_id() and employee_id in (select desk_team_ids()));

drop policy if exists "kpi_enquiries: front desk changes" on kpi_enquiries;
create policy "kpi_enquiries: front desk changes" on kpi_enquiries
  for update to authenticated
  using (my_staff_role() = 'front_desk' and branch_id = my_desk_branch() and company_id = my_company_id())
  with check (my_staff_role() = 'front_desk' and branch_id = my_desk_branch() and company_id = my_company_id() and employee_id in (select desk_team_ids()));

-- A customer feedback form typed in at the front desk: the form and the guest's name and phone are saved together or not at all. Nothing
-- is readable back by the front desk (the forms and the guest details stay Admin / HR), so this returns only the new form's id.
-- The table's own checks (rating 1-5, recommend 0-10, something answered, guest name and phone) apply as for Admin / HR.
create or replace function front_desk_add_feedback(
  p_employee uuid, p_given_on date, p_reference text, p_rating smallint, p_recommend smallint, p_comment text,
  p_guest_name text, p_guest_phone text, p_guest_email text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  new_id uuid;
begin
  if my_staff_role() is distinct from 'front_desk' or my_desk_branch() is null then
    raise exception 'Only the front desk of an outlet can type in customer feedback here.';
  end if;
  if p_employee is null or p_employee not in (select desk_team_ids()) then
    raise exception 'The person who served the customer must be at your outlet.';
  end if;
  if p_given_on is null or p_given_on > (now() at time zone 'Asia/Kathmandu')::date then
    raise exception 'The date of the visit cannot be empty or in the future.';
  end if;
  insert into customer_feedback (employee_id, given_on, reference, rating, recommend, comment)
  values (p_employee, p_given_on, nullif(btrim(coalesce(p_reference, '')), ''), p_rating, p_recommend, nullif(btrim(coalesce(p_comment, '')), ''))
  returning id into new_id;
  insert into customer_feedback_guests (feedback_id, guest_name, guest_phone, guest_email)
  values (new_id, nullif(btrim(coalesce(p_guest_name, '')), ''), nullif(btrim(coalesce(p_guest_phone, '')), ''), nullif(btrim(coalesce(p_guest_email, '')), ''));
  return new_id;
end;
$$;

revoke all on function front_desk_add_feedback(uuid, date, text, smallint, smallint, text, text, text, text) from public, anon;
grant execute on function front_desk_add_feedback(uuid, date, text, smallint, smallint, text, text, text, text) to authenticated;

-- ---- Finance: the revenue log, for every branch of the company.
drop policy if exists "kpi_revenue: finance full access" on kpi_revenue;
create policy "kpi_revenue: finance full access" on kpi_revenue
  for all to authenticated
  using (my_staff_role() = 'finance' and company_id = my_company_id())
  with check (my_staff_role() = 'finance' and company_id = my_company_id());

-- "Entered by" reads the person's own name (the checks stamp "Admin" for anyone who is not HR). Fires after the check triggers (name order).
create or replace function kpi_entered_by_staff()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if my_staff_role() is not null and not is_admin_or_hr() then
    new.entered_by_name := (select e.name from profiles p join employees e on e.id = p.employee_id where p.id = auth.uid());
  end if;
  return new;
end;
$$;

drop trigger if exists trg_kpi_sessions_entered_by on kpi_sessions;
create trigger trg_kpi_sessions_entered_by before insert on kpi_sessions
  for each row execute function kpi_entered_by_staff();

drop trigger if exists trg_kpi_enquiries_entered_by on kpi_enquiries;
create trigger trg_kpi_enquiries_entered_by before insert on kpi_enquiries
  for each row execute function kpi_entered_by_staff();

drop trigger if exists trg_kpi_revenue_entered_by on kpi_revenue;
create trigger trg_kpi_revenue_entered_by before insert on kpi_revenue
  for each row execute function kpi_entered_by_staff();

-- ---- Attendant supervisor: the tasks of their outlet's team (read only), and checking the ones marked for sign-off.
drop policy if exists "tasks: supervisor reads the team" on tasks;
create policy "tasks: supervisor reads the team" on tasks
  for select to authenticated using (my_staff_role() = 'attendant_supervisor' and assigned_to in (select desk_team_ids()));

-- Verified or Sent back, the same change Admin / HR make by hand, but only for a task that is waiting for a check, belongs to someone at their
-- outlet, and is not their own. A reason is needed to send one back.
create or replace function review_signoff_task(p_task uuid, p_verdict text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  t tasks%rowtype;
  me uuid;
begin
  if my_staff_role() is distinct from 'attendant_supervisor' or my_desk_branch() is null then
    raise exception 'Only the attendant supervisor of an outlet can check tasks here.';
  end if;
  if p_verdict not in ('verified', 'sent_back') then
    raise exception 'Choose Verified or Sent back.';
  end if;
  if p_verdict = 'sent_back' and nullif(btrim(coalesce(p_note, '')), '') is null then
    raise exception 'Write why the task is sent back.';
  end if;
  select employee_id into me from profiles where id = auth.uid();
  select * into t from tasks where id = p_task for update;
  if not found or t.assigned_to not in (select desk_team_ids()) then
    raise exception 'That task is not one of your outlet''s.';
  end if;
  if t.assigned_to is not distinct from me then
    raise exception 'You cannot verify your own task. Another supervisor has to.';
  end if;
  if not t.needs_signoff or t.status <> 'submitted' then
    raise exception 'That task is not waiting for a check (it may already have been checked).';
  end if;
  update tasks
  set status = case p_verdict when 'verified' then 'approved' else 'rejected' end,
      review_note = nullif(btrim(coalesce(p_note, '')), ''),
      reviewed_by = auth.uid(),
      reviewed_at = now()
  where id = p_task;
end;
$$;

revoke all on function review_signoff_task(uuid, text, text) from public, anon;
grant execute on function review_signoff_task(uuid, text, text) to authenticated;

-- As 20261206180000_task_signoff.sql, with one change: the bell notice for a verified or sent-back task is also written when the attendant
-- supervisor did it (it was Admin / HR only). A supervisor can only reach a task through review_signoff_task() above.
create or replace function notify_employee_of_task()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  actor_employee uuid;
  what text;
  extra jsonb := '{}'::jsonb;
begin
  -- Only an admin, HR or supervisor login counts: an employee's own task, and a script with no login, are not "the manager entering work".
  if not (is_admin_or_hr() or my_staff_role() = 'attendant_supervisor') then
    return new;
  end if;
  if new.assigned_to is null then
    return new;
  end if;
  -- Giving yourself a task is not news to you.
  select employee_id into actor_employee from profiles where id = auth.uid();
  if actor_employee is not distinct from new.assigned_to then
    return new;
  end if;

  if tg_op = 'INSERT' then
    what := 'task_assigned';
  elsif new.assigned_to is distinct from old.assigned_to then
    what := 'task_assigned';
  elsif new.rework_at is not null and new.rework_at is distinct from old.rework_at then
    what := 'task_changed';
    extra := jsonb_build_object('event', 'rework', 'reason', btrim(new.rework_note));
  elsif new.needs_signoff and old.status = 'submitted' and new.status = 'approved' then
    what := 'task_changed';
    extra := jsonb_build_object('event', 'verified');
  elsif new.needs_signoff and old.status = 'submitted' and new.status = 'rejected' then
    what := 'task_changed';
    extra := jsonb_build_object('event', 'sent_back', 'reason', btrim(new.review_note));
  elsif new.due_date is distinct from old.due_date
     or new.start_time is distinct from old.start_time
     or new.end_time is distinct from old.end_time then
    what := 'task_changed';
  elsif new.status = 'rejected' and old.status is distinct from 'rejected' and new.submitted_at is null then
    -- Marked not done. (A task sent in and turned down keeps its submitted_at.)
    what := 'task_changed';
    extra := jsonb_build_object('event', 'overdue');
  else
    return new;
  end if;

  insert into employee_notifications (employee_id, kind, payload)
  values (
    new.assigned_to,
    what,
    jsonb_build_object('title', new.title, 'due_date', new.due_date, 'start_time', new.start_time, 'end_time', new.end_time) || extra
  );
  return new;
end;
$$;

notify pgrst, 'reload schema';
