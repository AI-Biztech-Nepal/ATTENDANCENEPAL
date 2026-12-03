-- "Employees see nothing for a month until HR publishes it" ("KPI Task System — Workflow Design", section 4), for every company.
--
--   * kpi_month_for() no longer answers 'live' for a company that has not published yet, or for months before its first
--     publish: a month is unpublished until it is published.
--   * An employee reads the customer forms and the colleague feedback about them only for days in a published month. A month
--     reopened for correction is held back again until it is published. Admin and HR read everything, as before, and anyone
--     can still give feedback at any time.
--
-- Run once, in the Supabase SQL editor, after 20261201200000_kpi_months.sql. Re-runnable.

-- Whether a day is in a month the signed-in person's company has published (and not reopened).
create or replace function my_month_published(p_day date)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from kpi_months k
    where k.company_id = my_company_id() and k.status = 'published' and p_day between k.period_start and k.period_end
  )
$$;
revoke all on function my_month_published(date) from public, anon;
grant execute on function my_month_published(date) to authenticated;

drop policy if exists "customer_feedback: employee reads their own" on customer_feedback;
create policy "customer_feedback: employee reads their own" on customer_feedback
  for select to authenticated
  using (employee_id = (select employee_id from profiles where id = auth.uid()) and my_month_published(given_on));

-- As in 20261123140000_colleague_feedback.sql, for published months only.
create or replace function my_feedback_received(p_from date, p_to date)
returns table (id uuid, relation text, rating smallint, comment text, given_on date)
language sql
stable
security definer
set search_path = public
as $$
  select f.id, f.relation, f.rating, f.comment, f.given_on
  from colleague_feedback f
  where f.subject_id = (select employee_id from profiles where id = auth.uid())
    and f.given_on between p_from and p_to
    and my_month_published(f.given_on)
  order by f.given_on desc, f.given_at desc;
$$;

-- As in 20261201200000_kpi_months.sql, without 'live':
--   published    with their figures (null when they were not in it)
--   reopened     being corrected
--   other        published under the other calendar's month, which `month_start`..`month_end` names
--   unpublished  not published yet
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
  else
    state := 'unpublished';
  end if;
  return next;
end;
$$;

notify pgrst, 'reload schema';
