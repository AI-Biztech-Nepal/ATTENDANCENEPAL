-- Overdue for timed tasks too: a task completes by itself when its time ends, and Admin / HR can mark a finished one "Not done",
-- which makes it overdue. It is stored as 'rejected' with nothing ever sent in (submitted_at empty), so nothing else had to
-- change: the clock leaves it unfinished and the KPIs count it as due and not done. This only tells the employee.
--
-- Run once, in the Supabase SQL editor, after 20261203160000_task_reminders.sql. Re-runnable. Do not run 20261124180000 or
-- 20261203160000 again after this: they bring back the notices without this one.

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
