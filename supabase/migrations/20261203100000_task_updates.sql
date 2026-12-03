-- Progress updates on tasks: the person a task is assigned to writes a short note on it ("Half done, waiting for towels") and
-- Admin / HR read it ("KPI Task System — Workflow Design", section 7). A note changes nothing about the task: tasks still run
-- on the clock.
--
-- Notes are a record: nobody changes or removes one in the apps, and the only way to write one is add_task_update(). Cancelling
-- (deleting) a task takes its notes with it.
--
-- Run once, in the Supabase SQL editor, after every file before it. Re-runnable.

create table if not exists task_updates (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  task_id uuid not null references tasks(id) on delete cascade,
  -- Who wrote it: the task's assignee at the time.
  employee_id uuid not null references employees(id) on delete cascade,
  note text not null check (char_length(note) between 1 and 500),
  created_at timestamptz not null default now()
);

create index if not exists idx_task_updates_task on task_updates (task_id, created_at);
create index if not exists idx_task_updates_company on task_updates (company_id, created_at desc);
create index if not exists idx_task_updates_employee on task_updates (employee_id, created_at desc);

alter table task_updates enable row level security;

drop policy if exists "task_updates: admin or hr read" on task_updates;
create policy "task_updates: admin or hr read" on task_updates
  for select using (is_admin_or_hr() and company_id = my_company_id());

drop policy if exists "task_updates: employee read own" on task_updates;
create policy "task_updates: employee read own" on task_updates
  for select using (employee_id = (select employee_id from profiles where id = auth.uid()));

-- No insert, update or delete policy: the author, company and time are set here, never taken from the app.
create or replace function add_task_update(p_task_id uuid, p_note text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  emp uuid;
  co uuid;
  clean text := btrim(coalesce(p_note, ''), E' \t\r\n');
  new_id uuid;
begin
  select employee_id into emp from profiles where id = auth.uid();
  select company_id into co from tasks where id = p_task_id and assigned_to = emp and company_id = my_company_id();
  if co is null then
    raise exception 'Task not found';
  end if;
  if clean = '' then
    raise exception 'Write something first';
  end if;
  if char_length(clean) > 500 then
    raise exception 'Keep an update to 500 characters';
  end if;
  insert into task_updates (company_id, task_id, employee_id, note)
  values (co, p_task_id, emp, clean)
  returning id into new_id;
  return new_id;
end;
$$;
revoke all on function add_task_update(uuid, text) from public, anon;
grant execute on function add_task_update(uuid, text) to authenticated;

-- Nothing for someone who has left, and a line in the audit log, where those files have been run.
do $$
begin
  if to_regprocedure('public.my_login_deactivated()') is not null then
    drop policy if exists "not a leaver" on task_updates;
    create policy "not a leaver" on task_updates as restrictive for all to authenticated
      using ((select not public.my_login_deactivated()));
  end if;
  if to_regprocedure('public.audit_watch(text)') is not null then
    perform audit_watch('task_updates');
  end if;
end;
$$;

notify pgrst, 'reload schema';
