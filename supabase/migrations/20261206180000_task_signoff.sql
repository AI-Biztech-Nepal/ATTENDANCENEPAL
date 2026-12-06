-- "Staff submit tasks and a supervisor verifies" ("KPI Task System — Workflow Design"). Only for the tasks marked for sign-off.
--
-- When Admin or HR assign a task they can tick "Staff submit this and a supervisor verifies it". That task does NOT finish by the clock:
--   * the employee presses Submit (with an optional note) once its day has come;
--   * Admin or HR then Verify it (it becomes Completed) or send it back with a reason (the employee does it again and submits again).
-- Every other task keeps running by the clock, exactly as before, with nothing for the employee to press.
--
--   * tasks.needs_signoff marks such a task.
--   * submit_task() now works ONLY for such a task (before, an employee could submit any task of theirs, which the clock rule had made pointless),
--     from pending / in progress, or after it was sent back. It clears the earlier check so a second submit is a fresh one.
--   * complete_finished_tasks() (the every-minute job) leaves these tasks alone: only a person completes them.
--   * Nobody can verify their own task (a database check; a company Admin with no employee record is not caught by it).
--   * The employee is told when it is verified or sent back (the reason goes with it), through employee_notifications.
--
-- A task sent back is stored as 'rejected' with the time it was sent in kept (submitted_at), so it is told apart from one marked "Not done"
-- (rejected, nothing sent in). Its reason is review_note.
--
-- Run once, in the Supabase SQL editor, after 20261203200000_task_not_done_notice.sql. Re-runnable. Do not run 20261125180000,
-- 20261124180000, 20261203160000 or 20261203200000 again after this: they bring back the old versions of the functions below.

alter table tasks add column if not exists needs_signoff boolean not null default false;

-- The employee submits their own sign-off task (from the day it is due on). Replaces the version of 20260728140000.
create or replace function submit_task(p_task_id uuid, p_work_notes text default null)
returns void as $$
declare
  emp_id uuid;
begin
  select employee_id into emp_id from profiles where id = auth.uid();
  update tasks
  set status = 'submitted',
      work_notes = nullif(btrim(p_work_notes), ''),
      submitted_at = now(),
      reviewed_by = null,
      reviewed_at = null,
      review_note = null
  where id = p_task_id
    and assigned_to = emp_id
    and needs_signoff
    and (status in ('pending', 'in_progress') or (status = 'rejected' and submitted_at is not null))
    and (due_date is null or due_date <= (now() at time zone 'Asia/Kathmandu')::date);
  if not found then
    raise exception 'This task cannot be submitted: it is not one that a supervisor checks, its day has not come, or it was already submitted.';
  end if;

  update task_time_logs set ended_at = now()
  where task_id = p_task_id and employee_id = emp_id and ended_at is null;
end;
$$ language plpgsql security definer;

-- The every-minute job: as 20261125180000, but a task that needs a check is never completed by the clock.
create or replace function complete_finished_tasks()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  completed integer;
begin
  update task_time_logs l
  set ended_at = greatest(l.started_at, (t.due_date + t.end_time) at time zone 'Asia/Kathmandu')
  from tasks t
  where l.task_id = t.id
    and l.ended_at is null
    and not t.needs_signoff
    and t.status in ('pending', 'in_progress')
    and t.due_date is not null and t.start_time is not null and t.end_time is not null
    and (t.due_date + t.end_time) at time zone 'Asia/Kathmandu' <= now();

  update tasks
  set status = 'approved'
  where status in ('pending', 'in_progress')
    and not needs_signoff
    and due_date is not null and start_time is not null and end_time is not null
    and (due_date + end_time) at time zone 'Asia/Kathmandu' <= now();
  get diagnostics completed = row_count;
  return completed;
end;
$$;

revoke all on function complete_finished_tasks() from public, anon, authenticated;

-- Nobody verifies, or sends back, a task of their own.
create or replace function tasks_no_self_verify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.needs_signoff
     and old.status = 'submitted'
     and new.status in ('approved', 'rejected')
     and new.assigned_to = (select employee_id from profiles where id = auth.uid()) then
    raise exception 'You cannot verify your own task. Another supervisor has to.';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_tasks_no_self_verify on tasks;
create trigger trg_tasks_no_self_verify
  before update of status on tasks
  for each row execute function tasks_no_self_verify();

-- As 20261203200000, plus: a task that needs a check is verified or sent back (the employee is told, with the reason).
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
  -- Only an admin or HR login counts: an employee's own task, and a script with no login, are not "the admin entering work".
  if not is_admin_or_hr() then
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

drop trigger if exists trg_notify_employee_task on tasks;
create trigger trg_notify_employee_task
  after insert or update of assigned_to, due_date, start_time, end_time, rework_at, status on tasks
  for each row execute function notify_employee_of_task();

notify pgrst, 'reload schema';
