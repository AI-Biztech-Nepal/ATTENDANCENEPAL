-- The owner's choice of 2026-12-07: a job title can be in more than one KPI role. Ticking it in a role no longer takes it
-- from another; a person whose job title is in several roles is measured on the KPIs of all of them. Where two roles give
-- the same KPI, the stricter target counts: any target over none, then the lowest "at most" or the highest "at least"
-- (lib/kpiRoles.ts mergeItems() does the same for a month being published).
--
-- Run once, in the Supabase SQL editor, after 20261201150000_kpi_roles.sql and 20261201180000_kpi_form_values.sql.
-- Re-runnable. Do NOT run 20261201150000 again after this: it would bring back "A job title can be in one role only".

-- As before, less the one-role check.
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
  return new;
end;
$$;

-- The plan in force for one person on a day: every role with their job title, else "Everyone else"; each role's latest plan
-- starting on or before the day, as one list. No row when none of them has a plan. role_id: the role when there is one,
-- else null. role_name: the roles' names. For admin / HR of their company, and the person.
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
  ), titled as (
    select r.id, r.name
    from kpi_roles r
    join person on r.company_id = person.company_id
    where not r.is_default and exists (select 1 from unnest(r.job_titles) t where lower(btrim(t)) = person.title)
  ), mine as (
    select id, name from titled
    union all
    select r.id, r.name
    from kpi_roles r
    join person on r.company_id = person.company_id
    where r.is_default and not exists (select 1 from titled)
  ), plans as (
    select mine.id, plan.items
    from mine
    cross join lateral (
      select k.items from kpi_role_plans k
      where k.role_id = mine.id and k.applies_from <= p_on
      order by k.applies_from desc
      limit 1
    ) plan
  ), lines as (
    -- Roles in id order, each plan's lines in theirs: the list keeps the place a KPI first comes in.
    select x.item, row_number() over (order by plans.id, x.n) as pos
    from plans
    cross join lateral jsonb_array_elements(plans.items) with ordinality as x(item, n)
  ), firsts as (
    select l.item ->> 'kpi' as kpi, min(l.pos) as pos from lines l group by 1
  ), best as (
    select distinct on (l.item ->> 'kpi') l.item ->> 'kpi' as kpi, l.item
    from lines l
    order by l.item ->> 'kpi',
      case when jsonb_typeof(l.item -> 'target') = 'number' then
        case when coalesce((l.item ->> 'at_most')::boolean, false)
                  or l.item ->> 'kpi' in ('waiting_time', 'reply_time', 'complaint_days', 'turnaround_time', 'stockouts', 'incidents', 'cost_share')
          then (l.item ->> 'target')::numeric
          else -(l.item ->> 'target')::numeric
        end
      end nulls last,
      l.pos
  )
  select
    case when (select count(*) from mine) = 1 then (select id from mine) end,
    (select string_agg(m.name, ', ' order by m.name) from mine m),
    coalesce((select jsonb_agg(b.item order by f.pos) from best b join firsts f using (kpi)), '[]'::jsonb)
  where exists (select 1 from plans)
$$;

revoke all on function kpi_targets_for(uuid, date) from public, anon;
grant execute on function kpi_targets_for(uuid, date) to authenticated;

notify pgrst, 'reload schema';
