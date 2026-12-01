-- Audit log: every record added, changed or removed, with who did it, when, and the old and new values. The owner's rule (X-02):
-- every change can be traced.
--
-- The database writes it, with one trigger on each table, so the web app, the phone app, the fingerprint sync, scheduled jobs and
-- hand edits in the SQL editor are all covered. Only the admin reads it. Nobody can change or remove a line; a company's lines go
-- only when the whole company is deleted.
--
-- Kept private in the log:
--   * who gave a colleague review: a line made by the reviewer names nobody (see Who reviewed whom, which logs each view);
--   * a guest's phone and email: the line says they changed, never what they were;
--   * changes made while the platform owner views a company's account are marked in via_platform, which the company cannot read.
--
-- Left out, on purpose:
--   * the logs themselves, and tables only the system writes: device_command_queue, device_sync_events, employee_notifications,
--     hr_alert_log, kpi_month_figures (the copy made at publishing), kpi_month_log, nepal_public_holidays, private_view_log,
--     superadmin_impersonation_log;
--   * secrets: push_tokens, qr_tokens;
--   * a device's online status and last sync time;
--   * punches a fingerprint device sends, and an employee's own check-in made at that moment, with its automatic approval (the
--     punch is its own record). A punch added for another person or backdated, every punch changed or removed, and every
--     request an Admin or HR approves or rejects, IS logged;
--   * daily results the system works out. Rows corrected by hand, or with overtime approved, ARE logged;
--   * the rows of an imported bookings file (the import is logged).
--
-- A new table is added to the log with: select audit_watch('table_name');
--
-- Run once, in the Supabase SQL editor, after 20261201220000_private_view_log.sql. Re-runnable.

-- ---------------------------------------------------------------------------
-- The log
-- ---------------------------------------------------------------------------

create table if not exists audit_log (
  id bigint generated always as identity primary key,
  -- No foreign keys: a line must outlive the person and the record it is about.
  company_id uuid not null,
  at timestamptz not null default now(),
  -- Who did it, as they were at that moment. 'system': no one signed in (a scheduled job, the server, the SQL editor).
  -- 'hidden': a colleague reviewer, whose name is not kept here.
  actor_user uuid,
  actor_name text,
  actor_role text,
  actor_kind text not null check (actor_kind in ('person', 'device', 'system', 'hidden')),
  via_platform boolean not null default false,
  action text not null check (action in ('insert', 'update', 'delete')),
  table_name text not null,
  record_id text,
  -- Whose record it is, and what the record is called and dated, kept so the line still reads after the record is gone.
  employee_id uuid,
  employee_name text,
  label text,
  record_date date,
  -- { column: { "from": old, "to": new } }. An added record has only "to", a removed one only "from".
  changes jsonb not null default '{}'::jsonb
);
create index if not exists idx_audit_log_company_time on audit_log (company_id, at desc, id desc);

alter table audit_log enable row level security;
drop policy if exists "audit_log: admin reads" on audit_log;
-- A fingerprint bridge signs in with the admin role: it is not an admin reading the log.
create policy "audit_log: admin reads" on audit_log
  for select using (
    company_id = (select my_company_id())
    and (select is_admin())
    and not exists (select 1 from profiles p where p.id = auth.uid() and p.is_device_bridge)
  );
-- Nobody writes, changes or removes a line from outside: only the functions below. via_platform is not readable by the company.
revoke all on audit_log from public, anon, authenticated, service_role;
grant select (id, company_id, at, actor_user, actor_name, actor_role, actor_kind, action, table_name, record_id, employee_id,
  employee_name, label, record_date, changes) on audit_log to authenticated;
grant select on audit_log to service_role;

-- ---------------------------------------------------------------------------
-- Who is making this change
-- ---------------------------------------------------------------------------

-- The signed-in person; for the server (service role), the person its x-audit-actor header names. Only the server's header is
-- believed.
create or replace function audit_actor()
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  claims jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  named text;
begin
  if uid is null and claims ->> 'role' = 'service_role' then
    named := nullif(current_setting('request.headers', true), '')::json ->> 'x-audit-actor';
    if named ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
      uid := named::uuid;
    end if;
  end if;
  return uid;
end;
$$;
revoke all on function audit_actor() from public, anon, authenticated;

-- True when this sign-in is the platform owner's "View their account": a sign-in without a password, made within minutes of the
-- impersonation being recorded for this login.
create or replace function audit_via_platform(p_user uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  methods jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb -> 'amr';
begin
  if p_user is null or jsonb_typeof(methods) is distinct from 'array' or to_regclass('public.superadmin_impersonation_log') is null then
    return false;
  end if;
  return exists (
    select 1
    from superadmin_impersonation_log s, jsonb_array_elements(methods) m
    where s.target_user_id = p_user
      and m ->> 'method' <> 'password'
      -- case, not "and": the number is only read once it is known to be one.
      and case when m ->> 'timestamp' ~ '^[0-9]{1,12}$'
            then to_timestamp((m ->> 'timestamp')::bigint) between s.created_at - interval '1 minute' and s.created_at + interval '5 minutes'
            else false end
  );
end;
$$;
revoke all on function audit_via_platform(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The trigger
-- ---------------------------------------------------------------------------

create or replace function audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  o jsonb;
  n jsonb;
  r jsonb;
  diff jsonb;
  co uuid;
  uid uuid;
  who_name text;
  who_role text;
  who_employee uuid;
  bridge boolean := false;
  kind text := 'system';
  emp uuid;
  emp_name text;
  rec_id text;
  rec_date date;
  k text;
  -- Bookkeeping: who and when are on the line itself.
  skip text[] := array['id', 'company_id', 'created_at', 'created_by', 'updated_at', 'updated_by', 'computed_at'];
begin
  if tg_op <> 'INSERT' then o := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new); end if;
  r := coalesce(n, o);
  co := (r ->> case when tg_table_name = 'companies' then 'id' else 'company_id' end)::uuid;

  -- A deleted company takes its lines with it.
  if tg_table_name = 'companies' and tg_op = 'DELETE' then
    delete from audit_log where company_id = co;
    return null;
  end if;
  -- Set by superadmin_delete_company(): everything it removes is about to be gone.
  if current_setting('audit.skip', true) = 'on' then return null; end if;
  -- No company to file it under, or the company is being removed.
  if co is null or not exists (select 1 from companies where id = co) then return null; end if;

  -- A first assignment of feedback roles, or the history row the database writes itself: the change that caused it is logged.
  if tg_op = 'INSERT' and tg_table_name in ('employee_history', 'feedback_roles') and pg_trigger_depth() > 1 then return null; end if;
  if tg_table_name = 'service_records' then
    if tg_op = 'INSERT' then return null; end if;
    -- Removed along with its import.
    if tg_op = 'DELETE' and not exists (select 1 from service_imports where id = (o ->> 'import_id')::uuid) then return null; end if;
  end if;
  if tg_table_name = 'payroll_summaries'
     and not (coalesce((o ->> 'manually_corrected')::boolean, false) or coalesce((n ->> 'manually_corrected')::boolean, false)
       or coalesce((o ->> 'overtime_approved')::boolean, false) or coalesce((n ->> 'overtime_approved')::boolean, false)) then
    return null;
  end if;

  if tg_table_name = 'devices' then skip := skip || array['status', 'last_sync']; end if;

  if tg_op = 'UPDATE' then
    select coalesce(jsonb_object_agg(c.key, jsonb_build_object('from', o -> c.key, 'to', c.value)), '{}'::jsonb) into diff
    from jsonb_each(n) c
    where c.key <> all (skip) and (o -> c.key) is distinct from c.value;
    if diff = '{}'::jsonb then return null; end if;
  else
    select coalesce(jsonb_object_agg(c.key, jsonb_build_object(case when tg_op = 'INSERT' then 'to' else 'from' end, c.value)), '{}'::jsonb) into diff
    from jsonb_each(r) c
    where c.key <> all (skip) and c.value <> 'null'::jsonb;
  end if;

  uid := audit_actor();
  if uid is not null then
    select coalesce(e.name, nullif(btrim(p.full_name), '')), p.role, p.employee_id, coalesce(p.is_device_bridge, false)
    into who_name, who_role, who_employee, bridge
    from profiles p
    left join employees e on e.id = p.employee_id
    where p.id = uid;
    bridge := coalesce(bridge, false);
    kind := case when bridge then 'device' else 'person' end;
  end if;

  -- A punch a device sends, or an employee's own check-in made now (a punch, or the request a phone check-in goes through), is
  -- its own record. Anything else is logged: a punch added for someone else, backdated, or typed into the SQL editor.
  if tg_table_name in ('attendance_logs', 'attendance_gps_requests') and tg_op = 'INSERT' and (
       bridge
       or (uid is null and nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role' = 'service_role')
       or (who_employee = (n ->> 'employee_id')::uuid
         and abs(extract(epoch from now() - (n ->> 'punch_time')::timestamptz)) <= 900)
     ) then
    return null;
  end if;
  -- The automatic approval that follows such a request (made inside the database, with no reviewer).
  if tg_table_name = 'attendance_gps_requests' and tg_op = 'UPDATE' and pg_trigger_depth() > 1
     and n ->> 'status' = 'approved' and n ->> 'reviewed_by' is null then
    return null;
  end if;

  -- Contacts: that they changed, never what they were.
  foreach k in array case tg_table_name
      when 'customer_feedback_guests' then array['guest_phone', 'guest_email']
      when 'service_records' then array['customer_phone', 'customer_key', 'row_key']
      else array[]::text[] end
  loop
    if diff ? k then
      diff := jsonb_set(diff, array[k], (
        select jsonb_object_agg(s.key, case when s.value = 'null'::jsonb then s.value else '"(hidden)"'::jsonb end)
        from jsonb_each(diff -> k) s
      ));
    end if;
  end loop;

  -- Reviewer identity is not kept here.
  if tg_table_name in ('colleague_feedback', 'colleague_reviews') then
    if (uid is not null and r ->> 'reviewer_user' = uid::text)
       or (who_employee is not null and coalesce(r ->> 'reviewer_employee', r ->> 'reviewer_id') = who_employee::text) then
      uid := null;
      who_name := null;
      who_role := null;
      kind := 'hidden';
    end if;
    diff := diff - array['reviewer_user', 'reviewer_employee', 'reviewer_id'];
    -- Only the reviewer link changed (their login or record was removed).
    if tg_op = 'UPDATE' and diff = '{}'::jsonb then return null; end if;
  end if;

  emp := coalesce(
    case when tg_table_name = 'employees' then r ->> 'id' end,
    r ->> 'employee_id', r ->> 'subject_id', r ->> 'assigned_to', r ->> 'seller_id'
  )::uuid;
  if emp is not null then
    emp_name := coalesce(
      case when tg_table_name = 'employees' then r ->> 'name' end,
      (select name from employees where id = emp),
      -- Removed earlier in this same step (see audit_remember_employee).
      nullif(current_setting('audit.gone', true), '')::jsonb ->> emp::text
    );
  end if;

  select string_agg(r ->> tg_argv[i], ' ' order by i) into rec_id from generate_series(0, tg_nargs - 1) i;
  rec_date := coalesce(
    r ->> 'work_date', r ->> 'start_date', r ->> 'due_date', r ->> 'holiday_date', r ->> 'audit_date', r ->> 'session_date',
    r ->> 'sale_date', r ->> 'received_on', r ->> 'incident_date', r ->> 'stock_date', r ->> 'turn_date', r ->> 'training_date',
    r ->> 'period_start', r ->> 'given_on', r ->> 'performed_on', r ->> 'effective_date', r ->> 'appraisal_date',
    r ->> 'record_date', r ->> 'awarded_on', r ->> 'applies_from',
    ((r ->> 'punch_time')::timestamptz at time zone 'Asia/Kathmandu')::date::text
  )::date;

  insert into audit_log (company_id, actor_user, actor_name, actor_role, actor_kind, via_platform, action, table_name, record_id,
    employee_id, employee_name, label, record_date, changes)
  values (co, uid, who_name, who_role, kind, audit_via_platform(uid), lower(tg_op), tg_table_name, rec_id, emp, emp_name,
    -- An employee's own line is named by employee_name.
    case when tg_table_name <> 'employees' then left(coalesce(
      r ->> 'name', r ->> 'title', r ->> 'file_name', r ->> 'guest_name', r ->> 'full_name', r ->> 'degree', r ->> 'employer',
      r ->> 'item', r ->> 'space', r ->> 'customer_ref', r ->> 'service'), 200) end,
    rec_date, diff);
  return null;
end;
$$;
revoke all on function audit_row_change() from public, anon, authenticated;

-- An employee being removed: keep the name for the lines about the records removed with them.
create or replace function audit_remember_employee()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform set_config('audit.gone',
    (coalesce(nullif(current_setting('audit.gone', true), '')::jsonb, '{}'::jsonb) || jsonb_build_object(old.id::text, old.name))::text, true);
  return old;
end;
$$;
revoke all on function audit_remember_employee() from public, anon, authenticated;
drop trigger if exists trg_audit_remember on employees;
create trigger trg_audit_remember before delete on employees
  for each row execute function audit_remember_employee();

-- ---------------------------------------------------------------------------
-- Which tables are logged
-- ---------------------------------------------------------------------------

-- Puts the log's trigger on a table, passing its primary key columns (they make up record_id).
create or replace function audit_watch(p_table text)
returns void
language plpgsql
set search_path = public
as $$
declare
  rel regclass := to_regclass(format('public.%I', p_table));
  keys text;
begin
  if rel is null then
    raise notice 'audit_watch: there is no table %, so it is not logged', p_table;
    return;
  end if;
  select string_agg(quote_literal(a.attname), ', ' order by array_position(i.indkey::int2[], a.attnum)) into keys
  from pg_index i
  join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey::int2[])
  where i.indrelid = rel and i.indisprimary;
  execute format('drop trigger if exists trg_audit on %s', rel);
  execute format('create trigger trg_audit after insert or update or delete on %s for each row execute function audit_row_change(%s)', rel, coalesce(keys, ''));
end;
$$;
revoke all on function audit_watch(text) from public, anon, authenticated;

select audit_watch(t) from unnest(array[
  'attendance_correction_requests', 'attendance_gps_requests', 'attendance_logs', 'branch_departments', 'branches',
  'colleague_feedback', 'colleague_reviews', 'companies', 'company_holidays', 'custom_kpi_values', 'custom_kpis',
  'customer_feedback', 'customer_feedback_guests', 'departments', 'devices', 'employee_appraisals', 'employee_awards',
  'employee_conduct_records', 'employee_daily_shifts', 'employee_documents', 'employee_education', 'employee_history',
  'employee_separations', 'employee_training', 'employee_weekly_pattern', 'employee_work_experience', 'employees',
  'feedback_roles', 'kpi_audits', 'kpi_checklists', 'kpi_complaints', 'kpi_enquiries', 'kpi_form_setup', 'kpi_incidents',
  'kpi_months', 'kpi_revenue', 'kpi_role_plans', 'kpi_roles', 'kpi_sales', 'kpi_sessions', 'kpi_settings', 'kpi_stockouts',
  'kpi_training', 'kpi_turnarounds', 'leave_requests', 'payroll_summaries', 'point_redemptions', 'profiles', 'review_givers',
  'review_rounds', 'review_settings', 'service_imports', 'service_records', 'shifts', 'task_time_logs', 'tasks'
]) t;

-- ---------------------------------------------------------------------------
-- Changes to a sign-in itself (password, sign-in email), which touch no table here: the server records them
-- ---------------------------------------------------------------------------

create or replace function record_login_change(p_actor uuid, p_target uuid, p_action text, p_changes jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  a record;
  t record;
begin
  select p.company_id, p.role, coalesce(e.name, nullif(btrim(p.full_name), '')) as name into a
  from profiles p left join employees e on e.id = p.employee_id where p.id = p_actor;
  if a.company_id is null then return; end if;
  -- The target's login may already be gone (a removed device sign-in).
  select p.employee_id, e.name into t
  from profiles p left join employees e on e.id = p.employee_id where p.id = p_target and p.company_id = a.company_id;
  insert into audit_log (company_id, actor_user, actor_name, actor_role, actor_kind, action, table_name, record_id, employee_id, employee_name, changes)
  values (a.company_id, p_actor, a.name, a.role, 'person', p_action, 'logins', p_target::text, t.employee_id, t.name, coalesce(p_changes, '{}'::jsonb));
end;
$$;
revoke all on function record_login_change(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function record_login_change(uuid, uuid, text, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Delete company: the same as 20260827100000_superadmin_company_status_and_delete.sql, without writing a line for every record
-- it removes
-- ---------------------------------------------------------------------------

create or replace function superadmin_delete_company(target_company_id uuid)
returns void as $$
begin
  perform set_config('audit.skip', 'on', true);

  delete from attendance_correction_requests where company_id = target_company_id;
  delete from attendance_gps_requests where company_id = target_company_id;
  delete from leave_requests where company_id = target_company_id;
  delete from payroll_summaries where company_id = target_company_id;
  delete from point_redemptions where company_id = target_company_id;
  delete from push_tokens where company_id = target_company_id;
  delete from employee_education where company_id = target_company_id;
  delete from employee_work_experience where company_id = target_company_id;
  delete from employee_daily_shifts where company_id = target_company_id;
  delete from employee_weekly_pattern where company_id = target_company_id;
  delete from device_sync_events where company_id = target_company_id;
  delete from device_command_queue where company_id = target_company_id;
  delete from task_time_logs where company_id = target_company_id;
  delete from attendance_logs where company_id = target_company_id;
  delete from company_holidays where company_id = target_company_id;

  delete from tasks where company_id = target_company_id;
  delete from shifts where company_id = target_company_id;
  delete from qr_tokens where company_id = target_company_id;
  delete from devices where company_id = target_company_id;

  delete from profiles where company_id = target_company_id;

  delete from employees where company_id = target_company_id;
  delete from branch_departments where company_id = target_company_id;

  delete from departments where company_id = target_company_id;
  delete from branches where company_id = target_company_id;

  -- The trigger on companies removes the company's lines.
  delete from companies where id = target_company_id;

  perform set_config('audit.skip', 'off', true);
end;
$$ language plpgsql security definer set search_path = public;

revoke execute on function superadmin_delete_company(uuid) from public, anon, authenticated;
grant execute on function superadmin_delete_company(uuid) to service_role;
