-- Monthly KPI review, publish and lock ("KPI Task System — Workflow Design", the monthly KPI cycle): data is collected,
-- the KPIs are worked out, HR reviews them and publishes the month, which locks it. A correction is asked for with a
-- reason, an admin approves reopening, and the month is published again. Every step is logged.
--
--   kpi_months         one row per published month: the exact period (a Nepali or an English month), whether it is
--                      published or reopened, how often it has been published, and a waiting request to reopen.
--   kpi_month_figures  each person's figures as they were published. This copy is what "locked" means: nothing typed in
--                      or corrected afterwards changes it until the month is published again. Attendance, tasks and the
--                      forms are never blocked.
--   kpi_month_log      who published, asked, refused and reopened, when and why. Nothing here can be changed or removed.
--
-- Admin / HR read the three tables; nobody writes them except through the functions below. Reopening is the admin's;
-- HR asks. An employee has no access to the tables: kpi_month_for() gives them their own published figures, and says
-- when a month is not published yet.
--
-- Run once, in the Supabase SQL editor, after 20261101200000_employee_performance_conduct.sql. Re-runnable.

create table if not exists kpi_months (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  period_start date not null,
  period_end date not null,
  status text not null default 'published',
  version integer not null default 1,
  published_at timestamptz not null default now(),
  published_by_name text,
  -- A request to reopen, waiting for an admin.
  asked_at timestamptz,
  asked_by_name text,
  asked_reason text,
  constraint kpi_months_status_check check (status in ('published', 'reopened')),
  constraint kpi_months_period_check check (period_end - period_start between 27 and 31),
  constraint kpi_months_once unique (company_id, period_start)
);

create table if not exists kpi_month_figures (
  month_id uuid not null references kpi_months(id) on delete cascade,
  company_id uuid not null references companies(id) on delete cascade,
  -- The figures go with the employee when they are removed for good.
  employee_id uuid not null references employees(id) on delete cascade,
  figures jsonb not null,
  primary key (month_id, employee_id),
  constraint kpi_month_figures_list_check check (jsonb_typeof(figures) = 'array')
);

create table if not exists kpi_month_log (
  id bigint generated always as identity primary key,
  month_id uuid not null references kpi_months(id) on delete cascade,
  company_id uuid not null references companies(id) on delete cascade,
  action text not null check (action in ('published', 'reopen_asked', 'reopen_refused', 'reopened')),
  reason text,
  by_name text,
  at timestamptz not null default now()
);
create index if not exists idx_kpi_month_log_month on kpi_month_log (month_id, id);

alter table kpi_months enable row level security;
alter table kpi_month_figures enable row level security;
alter table kpi_month_log enable row level security;

drop policy if exists "kpi_months: admin or hr read" on kpi_months;
create policy "kpi_months: admin or hr read" on kpi_months
  for select using (is_admin_or_hr() and company_id = my_company_id());

drop policy if exists "kpi_month_figures: admin or hr read" on kpi_month_figures;
create policy "kpi_month_figures: admin or hr read" on kpi_month_figures
  for select using (is_admin_or_hr() and company_id = my_company_id());

drop policy if exists "kpi_month_log: admin or hr read" on kpi_month_log;
create policy "kpi_month_log: admin or hr read" on kpi_month_log
  for select using (is_admin_or_hr() and company_id = my_company_id());

-- The name a step is signed with.
create or replace function kpi_signer()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(nullif(btrim(full_name), ''), case role when 'hr' then 'HR' else 'Admin' end) from profiles where id = auth.uid()
$$;

-- Publishes a month: p_figures is [{employee_id, figures: [...]}], as the review page worked them out. Admin or HR, only
-- once the month is over. Publishing a reopened month replaces its figures.
create or replace function publish_kpi_month(p_start date, p_end date, p_figures jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  c uuid := my_company_id();
  m kpi_months;
begin
  if c is null or not is_admin_or_hr() then
    raise exception 'Only an admin or HR can publish a month';
  end if;
  if p_start is null or p_end is null or (p_end - p_start) not between 27 and 31 then
    raise exception 'That is not a month';
  end if;
  if p_end >= (now() at time zone 'Asia/Kathmandu')::date then
    raise exception 'The month is not over yet';
  end if;
  if jsonb_typeof(p_figures) is distinct from 'array' or jsonb_array_length(p_figures) = 0 then
    raise exception 'There are no figures to publish';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_figures) as f(v)
    where jsonb_typeof(f.v -> 'figures') is distinct from 'array'
       or not exists (select 1 from employees e where e.id = (f.v ->> 'employee_id')::uuid and e.company_id = c)
  ) then
    raise exception 'The figures must be those of this company''s employees';
  end if;
  -- One step at a time for a company, so two publishes cannot cross.
  perform pg_advisory_xact_lock(hashtext('kpi_months ' || c));
  select * into m from kpi_months where company_id = c and period_start = p_start and period_end = p_end;
  if m.status = 'published' then
    raise exception using errcode = 'unique_violation', message = 'This month is already published';
  end if;
  if exists (select 1 from kpi_months o where o.company_id = c and o.id is distinct from m.id and o.period_start <= p_end and o.period_end >= p_start) then
    raise exception 'Another published month covers some of these days';
  end if;
  if m.id is null then
    insert into kpi_months (company_id, period_start, period_end, published_by_name)
    values (c, p_start, p_end, kpi_signer())
    returning * into m;
  else
    update kpi_months
    set status = 'published', version = version + 1, published_at = now(), published_by_name = kpi_signer(),
        asked_at = null, asked_by_name = null, asked_reason = null
    where id = m.id;
  end if;
  delete from kpi_month_figures where month_id = m.id;
  insert into kpi_month_figures (month_id, company_id, employee_id, figures)
  select m.id, c, (f.v ->> 'employee_id')::uuid, f.v -> 'figures'
  from jsonb_array_elements(p_figures) as f(v);
  insert into kpi_month_log (month_id, company_id, action, by_name) values (m.id, c, 'published', kpi_signer());
  return m.id;
end;
$$;

-- An admin reopens a published month (with a reason, or by approving a request); HR asks for it, with a reason.
-- Returns 'reopened' or 'asked'.
create or replace function reopen_kpi_month(p_month uuid, p_reason text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  c uuid := my_company_id();
  m kpi_months;
  why text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if c is null or not is_admin_or_hr() then
    raise exception 'Only an admin or HR can reopen a month';
  end if;
  if char_length(why) > 500 then
    raise exception 'The reason is too long (500 characters at most)';
  end if;
  select * into m from kpi_months where id = p_month and company_id = c for update;
  if m.id is null or m.status <> 'published' then
    raise exception 'This month is not published';
  end if;
  if is_admin() then
    if why is null and m.asked_at is null then
      raise exception 'Say why the month is reopened';
    end if;
    update kpi_months set status = 'reopened', asked_at = null, asked_by_name = null, asked_reason = null where id = m.id;
    insert into kpi_month_log (month_id, company_id, action, reason, by_name) values (m.id, c, 'reopened', coalesce(why, m.asked_reason), kpi_signer());
    return 'reopened';
  end if;
  if m.asked_at is not null then
    raise exception 'Reopening has already been asked for';
  end if;
  if why is null then
    raise exception 'Say why the month should be reopened';
  end if;
  update kpi_months set asked_at = now(), asked_by_name = kpi_signer(), asked_reason = why where id = m.id;
  insert into kpi_month_log (month_id, company_id, action, reason, by_name) values (m.id, c, 'reopen_asked', why, kpi_signer());
  return 'asked';
end;
$$;

-- An admin turns down a request to reopen.
create or replace function refuse_kpi_reopen(p_month uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  c uuid := my_company_id();
begin
  if c is null or not is_admin() then
    raise exception 'Only an admin can refuse to reopen a month';
  end if;
  update kpi_months set asked_at = null, asked_by_name = null, asked_reason = null
  where id = p_month and company_id = c and status = 'published' and asked_at is not null;
  if not found then
    raise exception 'There is no request to refuse';
  end if;
  insert into kpi_month_log (month_id, company_id, action, by_name) values (p_month, c, 'reopen_refused', kpi_signer());
end;
$$;

-- How a month stands for one person, for admin / HR of the company and the person themselves:
--   published    with their figures (null when they were not in it)
--   reopened     being corrected
--   other        published under the other calendar's month, which `month_start`..`month_end` names
--   unpublished  the company publishes its months and this one is not yet
--   live         the company had not started publishing by then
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
    and ((is_admin_or_hr() and e.company_id = my_company_id()) or e.id = (select p.employee_id from profiles p where p.id = auth.uid()));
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
  elsif exists (select 1 from kpi_months k where k.company_id = c and k.period_start <= p_end) then
    state := 'unpublished';
  else
    state := 'live';
  end if;
  return next;
end;
$$;

-- What was typed in or changed for a month after it was published: it waits until the month is reopened and published
-- again. Counts per source; a source whose table is not there is left out. Removed rows are not seen.
create or replace function kpi_month_late(p_month uuid)
returns table (source text, entries integer, latest timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  c uuid := my_company_id();
  m kpi_months;
  s record;
begin
  if c is null or not is_admin_or_hr() then
    return;
  end if;
  select * into m from kpi_months k where k.id = p_month and k.company_id = c and k.status = 'published';
  if m.id is null then
    return;
  end if;
  for s in
    select * from (values
      ('sessions', 'kpi_sessions', 'session_date between $2 and $3', 'greatest(created_at, updated_at)'),
      ('audits', 'kpi_audits', 'audit_date between $2 and $3', 'greatest(created_at, updated_at)'),
      ('upsells', 'kpi_sales', 'sale_date between $2 and $3', 'greatest(created_at, updated_at)'),
      ('enquiries', 'kpi_enquiries', 'received_on between $2 and $3', 'greatest(created_at, updated_at)'),
      ('turnaround', 'kpi_turnarounds', 'turn_date between $2 and $3', 'greatest(created_at, updated_at)'),
      ('stock', 'kpi_stockouts', 'stock_date between $2 and $3', 'greatest(created_at, updated_at)'),
      ('safety', 'kpi_incidents', 'incident_date between $2 and $3', 'greatest(created_at, updated_at)'),
      ('complaints', 'kpi_complaints', '(received_on between $2 and $3 or resolved_on between $2 and $3)', 'greatest(created_at, updated_at)'),
      ('revenue', 'kpi_revenue', 'period_start <= $3 and period_end >= $2', 'greatest(created_at, updated_at)'),
      ('training', 'kpi_training', 'training_date between $2 and $3', 'greatest(created_at, updated_at)'),
      ('feedback', 'customer_feedback', 'given_on between $2 and $3', 'greatest(created_at, updated_at)'),
      ('colleagues', 'colleague_feedback', 'given_on between $2 and $3', 'given_at'),
      ('own', 'custom_kpi_values', 'period_start = $2 and period_end = $3', 'greatest(created_at, updated_at)'),
      ('bookings', 'service_records', 'performed_on between $2 and $3', 'created_at')
    ) as t(name, tbl, days, stamp)
  loop
    if to_regclass('public.' || s.tbl) is null then
      continue;
    end if;
    execute format('select count(*)::int, max(%s) from %I where company_id = $1 and %s and %s > $4', s.stamp, s.tbl, s.days, s.stamp)
      into entries, latest
      using c, m.period_start, m.period_end, m.published_at;
    if entries > 0 then
      source := s.name;
      return next;
    end if;
  end loop;
end;
$$;

revoke all on function kpi_signer() from public, anon, authenticated;
revoke all on function publish_kpi_month(date, date, jsonb) from public, anon;
revoke all on function reopen_kpi_month(uuid, text) from public, anon;
revoke all on function refuse_kpi_reopen(uuid) from public, anon;
revoke all on function kpi_month_for(uuid, date, date) from public, anon;
revoke all on function kpi_month_late(uuid) from public, anon;
grant execute on function publish_kpi_month(date, date, jsonb) to authenticated;
grant execute on function reopen_kpi_month(uuid, text) to authenticated;
grant execute on function refuse_kpi_reopen(uuid) to authenticated;
grant execute on function kpi_month_for(uuid, date, date) to authenticated;
grant execute on function kpi_month_late(uuid) to authenticated;
