-- KPI data for any company: nothing about one kind of business is built in. Each company chooses which forms it uses,
-- its own words, and makes its own checklists (before this there were three fixed ones).
--
--   kpi_form_setup   one row per company: the starting template, the words, the forms switched on and their names, and
--                    which of the optional session boxes are asked. A company with no row has no forms yet.
--   kpi_checklists   now any number, each with a name, who is checked, and whether it is done once per person or once
--                    per branch each day.
--   kpi_sessions     the arrival time may be empty (a company can stop asking it); messages name no job.
--
-- Run once, in the Supabase SQL editor, after 20261130150000_kpi_sessions.sql and 20261130170000_kpi_audits.sql.
-- Re-runnable. Do NOT run those two again after this: they would bring back the fixed checklists and the old messages.

-- ---------------------------------------------------------------------------
-- 1. Each company's setup
-- ---------------------------------------------------------------------------

-- Known forms only, each {on, name}.
create or replace function kpi_forms_ok(forms jsonb)
returns boolean
language sql
immutable
as $$
  select case
    when jsonb_typeof(forms) is distinct from 'object' then false
    else not exists (
      select 1 from jsonb_each(forms) f
      where f.key <> all (array['sessions','feedback','audits','upsells','enquiries','turnaround','stock','safety','complaints','revenue','training'])
         or jsonb_typeof(f.value -> 'on') is distinct from 'boolean'
         or jsonb_typeof(f.value -> 'name') is distinct from 'string'
         or char_length(btrim(f.value ->> 'name')) not between 1 and 60)
  end
$$;

create table if not exists kpi_form_setup (
  company_id uuid primary key default my_company_id() references companies(id) on delete cascade,
  business_type text not null,
  -- What the company calls the person who does the work, who receives the people served, and one visit.
  worker_word text not null,
  receiver_word text not null,
  visit_word text not null,
  forms jsonb not null,
  ask_arrived boolean not null default true,
  ask_booked boolean not null default true,
  ask_receiver boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  constraint kpi_form_setup_type_check check (business_type in ('general', 'spa', 'blank')),
  constraint kpi_form_setup_words_check check (
    char_length(btrim(worker_word)) between 1 and 40
    and char_length(btrim(receiver_word)) between 1 and 40
    and char_length(btrim(visit_word)) between 1 and 40),
  constraint kpi_form_setup_forms_check check (kpi_forms_ok(forms))
);

drop trigger if exists trg_touch_record_updated on kpi_form_setup;
create trigger trg_touch_record_updated before update on kpi_form_setup
  for each row execute function touch_record_updated();

alter table kpi_form_setup enable row level security;

-- Admin / HR read it (HR types the forms in); only an admin changes it.
drop policy if exists "kpi_form_setup: admin or hr read" on kpi_form_setup;
create policy "kpi_form_setup: admin or hr read" on kpi_form_setup
  for select using (is_admin_or_hr() and company_id = my_company_id());

drop policy if exists "kpi_form_setup: admin adds" on kpi_form_setup;
create policy "kpi_form_setup: admin adds" on kpi_form_setup
  for insert with check (is_admin() and company_id = my_company_id());

drop policy if exists "kpi_form_setup: admin changes" on kpi_form_setup;
create policy "kpi_form_setup: admin changes" on kpi_form_setup
  for update
  using (is_admin() and company_id = my_company_id())
  with check (is_admin() and company_id = my_company_id());

-- ---------------------------------------------------------------------------
-- 2. Checklists of the company's own
-- ---------------------------------------------------------------------------

-- `kind` stays as the checklist's key; new ones get a random one.
alter table kpi_checklists drop constraint if exists kpi_checklists_kind_check;
alter table kpi_checklists add constraint kpi_checklists_kind_check check (char_length(kind) between 1 and 40);
alter table kpi_checklists alter column kind set default gen_random_uuid()::text;
alter table kpi_checklists add column if not exists name text;
alter table kpi_checklists add column if not exists who text;
alter table kpi_checklists add column if not exists once_per text not null default 'person';
alter table kpi_checklists add column if not exists created_at timestamptz not null default now();

-- Checklists already saved under the three fixed kinds keep the names they were shown with.
update kpi_checklists set
  name = case kind when 'hygiene' then 'Hygiene compliance' when 'cleanliness' then 'Cleanliness' else 'Outlet audit' end,
  who = case kind when 'hygiene' then 'Therapist' when 'cleanliness' then 'Attendant' else 'Manager' end,
  once_per = case kind when 'outlet' then 'branch' else 'person' end
where name is null and kind in ('hygiene', 'cleanliness', 'outlet');

alter table kpi_checklists alter column name set not null;
alter table kpi_checklists alter column who set not null;
alter table kpi_checklists drop constraint if exists kpi_checklists_about_check;
alter table kpi_checklists add constraint kpi_checklists_about_check check (
  char_length(btrim(name)) between 1 and 60 and char_length(btrim(who)) between 1 and 60 and once_per in ('person', 'branch'));
create unique index if not exists kpi_checklists_name on kpi_checklists (company_id, lower(btrim(name)));

alter table kpi_audits drop constraint if exists kpi_audits_kind_check;
alter table kpi_audits add column if not exists once_per text not null default 'person';
update kpi_audits set once_per = 'branch' where kind = 'outlet' and once_per <> 'branch';

-- One check of a checklist per person per day, or per branch per day, as the checklist says.
drop index if exists kpi_audits_once;
drop index if exists kpi_audits_outlet_once;
create unique index if not exists kpi_audits_person_once on kpi_audits (employee_id, kind, audit_date) where once_per = 'person';
create unique index if not exists kpi_audits_branch_once on kpi_audits (branch_id, kind, audit_date) where once_per = 'branch';

create or replace function kpi_audits_check()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  c uuid;
  -- Whether each is being set now. An untouched one is never looked up again: when employees or branches are removed,
  -- the database updates these rows while some of what they name is already gone.
  new_person boolean := tg_op = 'INSERT';
  new_branch boolean := tg_op = 'INSERT';
  new_day boolean := tg_op = 'INSERT';
  new_list boolean := tg_op = 'INSERT';
begin
  if tg_op = 'UPDATE' then
    new_person := new.employee_id is distinct from old.employee_id;
    new_branch := new.branch_id is distinct from old.branch_id;
    new_day := new.audit_date is distinct from old.audit_date;
    new_list := new.kind is distinct from old.kind;
    c := old.company_id;
    new.once_per := old.once_per;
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
  if new_list then
    select once_per into new.once_per from kpi_checklists where company_id = c and kind = new.kind;
    if not found then
      raise exception 'That checklist does not exist';
    end if;
  end if;
  if new_branch and new.branch_id is not null and (select company_id from branches where id = new.branch_id) is distinct from c then
    raise exception 'The branch must be in the same company';
  end if;
  if new_day and new.audit_date > (now() at time zone 'Asia/Kathmandu')::date then
    raise exception 'That date is in the future';
  end if;

  -- Bad lines are refused by the constraint just after this; they are not added up.
  if kpi_audit_lines_ok(new.lines) then
    select sum((l ->> 'earned')::int), sum((l ->> 'possible')::int)
      into new.points_earned, new.points_possible
      from jsonb_array_elements(new.lines) l;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Sessions: the arrival time is optional, and the messages name no job
-- ---------------------------------------------------------------------------

alter table kpi_sessions alter column arrived_at drop not null;

create or replace function kpi_sessions_check()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  c uuid;
  -- Whether each is being set now. An untouched one is never looked up again: when employees or branches are removed,
  -- the database updates these rows while some of the people they name are already gone.
  new_worker boolean := tg_op = 'INSERT';
  new_receiver boolean := tg_op = 'INSERT';
  new_branch boolean := tg_op = 'INSERT';
  new_day boolean := tg_op = 'INSERT';
begin
  if tg_op = 'UPDATE' then
    new_worker := new.employee_id is distinct from old.employee_id;
    new_receiver := new.front_desk_id is distinct from old.front_desk_id;
    new_branch := new.branch_id is distinct from old.branch_id;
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

  if new_worker then
    select company_id into c from employees where id = new.employee_id;
    if c is null then
      raise exception 'No such employee, or employee has no company_id';
    end if;
  end if;
  new.company_id := c;
  if new_receiver and new.front_desk_id is not null and (select company_id from employees where id = new.front_desk_id) is distinct from c then
    raise exception 'Whoever received them must be in the same company';
  end if;
  if new_branch and new.branch_id is not null and (select company_id from branches where id = new.branch_id) is distinct from c then
    raise exception 'The branch must be in the same company';
  end if;

  -- Only when the day or the person is set: leave approved later must not stop a time being corrected.
  if new_day or new_worker then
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
      raise exception 'This person is on approved leave on this day';
    end if;
  end if;
  return new;
end;
$$;
