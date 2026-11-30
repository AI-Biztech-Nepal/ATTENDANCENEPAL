-- KPI roles and targets (KPIs > Roles and targets): each company groups its job titles into roles, and gives each role
-- its KPIs with a monthly target for each ("KPI Task System": KPI sets per role, set up by the admin, with targets shown
-- on each KPI). Still no score, ranking or weighting.
--
--   kpi_roles        a name and the job titles in it (employees.designation, capitals and outer spaces ignored). One job
--                    title is in one role at most. "Everyone else" (is_default) takes people in no other role.
--   kpi_role_plans   a role's KPIs and targets from a day onwards. Saving a plan replaces any later ones, and a plan
--                    cannot start before this month, so what past months were set against stays.
--
-- Only an admin changes them; HR reads them. An employee has no access to the tables: kpi_targets_for() gives them the
-- plan for their own role only.
--
-- Run once, in the Supabase SQL editor, after 20261101200000_employee_performance_conduct.sql (it uses
-- touch_record_updated() from there). Re-runnable.

create table if not exists kpi_roles (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default my_company_id() references companies(id) on delete cascade,
  name text not null,
  job_titles text[] not null default '{}',
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  constraint kpi_roles_name_check check (char_length(btrim(name)) between 1 and 60),
  constraint kpi_roles_titles_check check (cardinality(job_titles) <= 100),
  constraint kpi_roles_default_check check (not is_default or cardinality(job_titles) = 0)
);

create unique index if not exists kpi_roles_name on kpi_roles (company_id, lower(btrim(name)));
create unique index if not exists kpi_roles_one_default on kpi_roles (company_id) where is_default;

-- SECURITY DEFINER so the look-ups see every role of the company, whoever is asking (who may write is decided by the
-- policies below).
create or replace function kpi_roles_check()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    new.company_id := old.company_id;
    new.is_default := old.is_default;
    new.created_at := old.created_at;
  else
    -- Stamped here, before the look-ups below, so they never look into another company.
    new.company_id := my_company_id();
    if new.company_id is null then
      raise exception 'Sign in to set up roles';
    end if;
    new.created_at := now();
  end if;
  new.name := btrim(new.name);
  -- "Everyone else" is the name of the default role, and of no other.
  if new.is_default then
    new.name := 'Everyone else';
  elsif lower(new.name) = 'everyone else' then
    raise exception using errcode = 'unique_violation', message = 'duplicate key value violates unique constraint "kpi_roles_name"';
  end if;
  -- Each title once, tidied; the first spelling of two alike is kept.
  new.job_titles := array(
    select t from (
      select distinct on (lower(btrim(x.title))) btrim(x.title) as t, x.n
      from unnest(new.job_titles) with ordinality as x(title, n)
      where btrim(x.title) <> ''
      order by lower(btrim(x.title)), x.n
    ) kept order by kept.n
  );
  -- One at a time for a company, so two saves at once cannot both take a job title.
  perform pg_advisory_xact_lock(hashtext('kpi_roles ' || new.company_id));
  if exists (
    select 1 from kpi_roles r, unnest(r.job_titles) theirs, unnest(new.job_titles) mine
    where r.company_id = new.company_id and r.id <> new.id and lower(theirs) = lower(mine)
  ) then
    raise exception 'A job title can be in one role only';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_kpi_roles_check on kpi_roles;
create trigger trg_kpi_roles_check before insert or update on kpi_roles
  for each row execute function kpi_roles_check();

drop trigger if exists trg_touch_record_updated on kpi_roles;
create trigger trg_touch_record_updated before update on kpi_roles
  for each row execute function touch_record_updated();

-- A list of {kpi, target, at_most}: one of the app's KPIs or one of the company's own ("own:<id>"), each once, with a
-- target that fits its scale, or none.
create or replace function kpi_plan_items_ok(items jsonb)
returns boolean
language sql
immutable
as $$
  select case
    when jsonb_typeof(items) is distinct from 'array' then false
    when jsonb_array_length(items) > 30 then false
    else
      not exists (
        select 1 from jsonb_array_elements(items) i
        where jsonb_typeof(i) is distinct from 'object'
           or coalesce(i ->> 'kpi', '') !~ '^(attendance|services|rebooking|utilisation|feedback|nps|peers|manager|clevel|training|own:[0-9a-f-]{36})$'
           or (i ? 'at_most' and jsonb_typeof(i -> 'at_most') is distinct from 'boolean')
           or case coalesce(jsonb_typeof(i -> 'target'), 'null')
                when 'null' then false
                when 'number' then
                  case
                    when i ->> 'kpi' in ('attendance', 'rebooking', 'utilisation') then (i ->> 'target')::numeric not between 0 and 100
                    when i ->> 'kpi' in ('feedback', 'peers', 'manager', 'clevel', 'training') then (i ->> 'target')::numeric not between 1 and 5
                    when i ->> 'kpi' = 'nps' then (i ->> 'target')::numeric not between -100 and 100
                    else (i ->> 'target')::numeric not between 0 and 999999999.99
                  end
                else true
              end
      )
      and (select count(*) = count(distinct i ->> 'kpi') from jsonb_array_elements(items) i)
  end
$$;

create table if not exists kpi_role_plans (
  role_id uuid not null references kpi_roles(id) on delete cascade,
  company_id uuid references companies(id) on delete cascade,
  applies_from date not null,
  items jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (role_id, applies_from),
  constraint kpi_role_plans_items_check check (kpi_plan_items_ok(items))
);

create or replace function kpi_role_plans_check()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  select company_id into new.company_id from kpi_roles where id = new.role_id;
  if new.company_id is null then
    raise exception 'That role does not exist';
  end if;
  -- This month at the earliest (a month is 32 days at most), so past months keep what they were set against.
  if new.applies_from < (now() at time zone 'Asia/Kathmandu')::date - 31 then
    raise exception 'Targets can start from this month onwards';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_kpi_role_plans_check on kpi_role_plans;
create trigger trg_kpi_role_plans_check before insert or update on kpi_role_plans
  for each row execute function kpi_role_plans_check();

-- "From this month on": a saved plan replaces any that would have started after it.
create or replace function kpi_role_plans_replace_later()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from kpi_role_plans where role_id = new.role_id and applies_from > new.applies_from;
  return null;
end;
$$;

drop trigger if exists trg_kpi_role_plans_replace_later on kpi_role_plans;
create trigger trg_kpi_role_plans_replace_later after insert or update on kpi_role_plans
  for each row execute function kpi_role_plans_replace_later();

drop trigger if exists trg_touch_record_updated on kpi_role_plans;
create trigger trg_touch_record_updated before update on kpi_role_plans
  for each row execute function touch_record_updated();

alter table kpi_roles enable row level security;
alter table kpi_role_plans enable row level security;

drop policy if exists "kpi_roles: admin or hr read" on kpi_roles;
create policy "kpi_roles: admin or hr read" on kpi_roles
  for select using (is_admin_or_hr() and company_id = my_company_id());

drop policy if exists "kpi_roles: admin changes" on kpi_roles;
create policy "kpi_roles: admin changes" on kpi_roles
  for all
  using (is_admin() and company_id = my_company_id())
  with check (is_admin() and company_id = my_company_id());

drop policy if exists "kpi_role_plans: admin or hr read" on kpi_role_plans;
create policy "kpi_role_plans: admin or hr read" on kpi_role_plans
  for select using (is_admin_or_hr() and company_id = my_company_id());

drop policy if exists "kpi_role_plans: admin changes" on kpi_role_plans;
create policy "kpi_role_plans: admin changes" on kpi_role_plans
  for all
  using (is_admin() and company_id = my_company_id())
  with check (is_admin() and company_id = my_company_id());

-- The plan in force for one person on a day: their role by job title, else "Everyone else", then that role's latest
-- plan starting on or before the day. No row when there is none. For admin / HR of their company, and the person.
create or replace function kpi_targets_for(p_employee uuid, p_on date)
returns table (role_id uuid, role_name text, items jsonb)
language sql
stable
security definer
set search_path = public
as $$
  with person as (
    select e.company_id, lower(btrim(coalesce(e.designation, ''))) as title
    from employees e
    where e.id = p_employee
      and ((is_admin_or_hr() and e.company_id = my_company_id()) or e.id = (select p.employee_id from profiles p where p.id = auth.uid()))
  ), mine as (
    select r.id, r.name
    from kpi_roles r
    join person on r.company_id = person.company_id
    where r.is_default or exists (select 1 from unnest(r.job_titles) t where lower(t) = person.title)
    order by r.is_default
    limit 1
  )
  select mine.id, mine.name, plan.items
  from mine
  cross join lateral (
    select k.items from kpi_role_plans k
    where k.role_id = mine.id and k.applies_from <= p_on
    order by k.applies_from desc
    limit 1
  ) plan
$$;

revoke all on function kpi_targets_for(uuid, date) from public, anon;
grant execute on function kpi_targets_for(uuid, date) to authenticated;
