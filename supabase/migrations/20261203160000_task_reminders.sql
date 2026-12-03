-- Rework, due-soon and overdue reminders ("KPI Task System — Workflow Design", section 7).
--
--   * Rework: Admin / HR send a finished task back by reopening it with a reason and a new day and time. It is to be done again,
--     so it stops counting as done until its new time ends. The employee is told, with the reason.
--   * Due soon: the employee is told 30 minutes before a timed task starts, and at 8 AM on the day of a task with no time.
--   * Overdue: a task with no time still open after its day: the employee is told at 8 AM the next day. Admin / HR see these in
--     their own bell, read from the tasks.
--
-- The reminders are notices in the employee's bell, sent as 'task_changed' with payload.event ('rework', 'due_soon', 'overdue'),
-- so a phone with an older app shows "Task moved" and opens My Tasks instead of mistaking it for a notice about their exit.
--
-- Run once, in the Supabase SQL editor, after 20261124180000_task_notifications.sql. Re-runnable. The due-soon and overdue
-- reminders need the pg_cron extension (Database > Extensions). To see that they run:
--   select status, return_message, start_time from cron.job_run_details
--   where jobid = (select jobid from cron.job where jobname = 'task-reminders') order by start_time desc limit 5;

alter table tasks add column if not exists rework_note text;
alter table tasks add column if not exists rework_at timestamptz;
alter table tasks drop constraint if exists tasks_rework_check;
alter table tasks add constraint tasks_rework_check
  check (rework_at is null or char_length(btrim(coalesce(rework_note, ''))) between 1 and 500);

-- ---------------------------------------------------------------------------
-- Rework: the task notices of 20261124180000_task_notifications.sql, with one more
-- ---------------------------------------------------------------------------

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
  after insert or update of assigned_to, due_date, start_time, end_time, rework_at on tasks
  for each row execute function notify_employee_of_task();

-- ---------------------------------------------------------------------------
-- Due soon and overdue
-- ---------------------------------------------------------------------------

-- What has been sent, so nothing is said twice. A task moved to another day or time, or handed to someone else, is told again.
-- Only the function below touches it: it has no rules for anyone, and being the system's own it is not in the audit log.
create table if not exists task_reminder_log (
  task_id uuid not null references tasks(id) on delete cascade,
  employee_id uuid not null references employees(id) on delete cascade,
  kind text not null check (kind in ('due_soon', 'overdue')),
  -- The moment the reminder is about: the task's start, or the start of the day it is due.
  due timestamptz not null,
  sent_at timestamptz not null default now(),
  primary key (task_id, employee_id, kind, due)
);
alter table task_reminder_log enable row level security;

-- Sends what is due at p_now (Nepal time) and returns how many notices went out.
create or replace function send_task_reminders(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  today date := (p_now at time zone 'Asia/Kathmandu')::date;
  morning boolean := (p_now at time zone 'Asia/Kathmandu')::time >= time '08:00';
  sent integer;
begin
  with wanted as (
    -- A timed task that starts within the next 30 minutes.
    select t.id, t.assigned_to, 'due_soon'::text as kind, (t.due_date + t.start_time) at time zone 'Asia/Kathmandu' as due
    from tasks t
    where t.status = 'pending' and t.due_date between today and today + 1 and t.start_time is not null
      and p_now >= ((t.due_date + t.start_time) at time zone 'Asia/Kathmandu') - interval '30 minutes'
      and p_now < (t.due_date + t.start_time) at time zone 'Asia/Kathmandu'
    union all
    -- A task with no time, on its day.
    select t.id, t.assigned_to, 'due_soon', t.due_date::timestamp at time zone 'Asia/Kathmandu'
    from tasks t
    where t.status in ('pending', 'in_progress') and t.start_time is null and t.due_date = today and morning
    union all
    -- Still open after its day (only a task with no time can be: a timed one is completed by the clock). A week back at most,
    -- so that old forgotten tasks are not all announced at once.
    select t.id, t.assigned_to, 'overdue', t.due_date::timestamp at time zone 'Asia/Kathmandu'
    from tasks t
    where t.status in ('pending', 'in_progress') and t.start_time is null and t.due_date < today and t.due_date >= today - 7 and morning
  ),
  fresh as (
    insert into task_reminder_log (task_id, employee_id, kind, due)
    select w.id, w.assigned_to, w.kind, w.due
    from wanted w
    join employees e on e.id = w.assigned_to and e.status = 'active'
    on conflict do nothing
    returning task_id, employee_id, kind
  )
  insert into employee_notifications (employee_id, kind, payload)
  select f.employee_id, 'task_changed',
    jsonb_build_object('event', f.kind, 'title', t.title, 'due_date', t.due_date, 'start_time', t.start_time, 'end_time', t.end_time)
  from fresh f
  join tasks t on t.id = f.task_id;
  get diagnostics sent = row_count;
  return sent;
end;
$$;
revoke all on function send_task_reminders(timestamptz) from public, anon, authenticated;

-- Every minute. Wrapped so a project without pg_cron cannot roll back the rest.
do $$
begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'task-reminders';
  perform cron.schedule('task-reminders', '* * * * *', 'select public.send_task_reminders()');
exception
  when others then
    raise notice 'task-reminders was not scheduled (% — %); turn on pg_cron (Database > Extensions), then re-run this file.', sqlstate, sqlerrm;
end $$;

notify pgrst, 'reload schema';
