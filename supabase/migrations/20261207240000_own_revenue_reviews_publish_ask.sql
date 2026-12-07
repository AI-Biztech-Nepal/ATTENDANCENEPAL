-- Three of the owner's choices of 2026-12-07, after only the Admin publishes (20261207220000_own_kpi_roles.sql):
--
-- 1. Nobody but the Admin types, changes or removes the revenue of their own branch: the branch on the staff record their login is
--    linked to, or the company's figures when it has no branches. Those feed the branch's revenue KPIs, which show on their own
--    cards. Finance and HR type every other branch as before; the Admin types that one line a month.
--
-- 2. HR reads the colleague reviews and customer forms about themselves as an employee would (20261203120000, 20261206160000):
--    only for days in a published month, and peer reviews only once 3 peers have reviewed them in that month. Safe now that only
--    the Admin publishes: HR's own frozen figures are never worked out in HR's browser. Admins are not held.
--
-- 3. HR asks the Admin to publish a month (kpi_publish_asks), as they ask to reopen one. The ask goes when the month is published.
--
-- Separate names from the earlier files, so re-running any of them keeps these rules.
-- Run once, in the Supabase SQL editor, after 20261207220000_own_kpi_roles.sql. Re-runnable.

-- ---- 1. Own branch's revenue
create or replace function guard_own_revenue()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  o jsonb := '{}';
  n jsonb := '{}';
  mine uuid;
  my_branch text;
begin
  if tg_op <> 'INSERT' then o := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new); end if;
  select e.id, e.branch_id::text into mine, my_branch
  from profiles p
  join employees e on e.id = p.employee_id
  where p.id = auth.uid() and p.role is distinct from 'admin';
  if mine is not null and (
    (o ->> 'whole_company') = 'true' or (n ->> 'whole_company') = 'true'
    or my_branch in (o ->> 'branch_id', n ->> 'branch_id')
  ) then
    raise exception 'You cannot type, change or remove the revenue of your own branch. The Admin has to.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function guard_own_revenue() from public, anon, authenticated;

drop trigger if exists trg_own_revenue on kpi_revenue;
create trigger trg_own_revenue before insert or update or delete on kpi_revenue
  for each row execute function guard_own_revenue();

-- ---- 2. HR's own reviews, as an employee would see them
-- True for every row except one about the signed-in HR's own staff record that an employee could not read yet.
create or replace function own_review_visible(p_subject uuid, p_relation text, p_day date)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not exists (select 1 from profiles p where p.id = auth.uid() and p.role = 'hr' and p.employee_id = p_subject)
    or exists (
      select 1 from kpi_months k
      where k.company_id = my_company_id() and k.status = 'published' and p_day between k.period_start and k.period_end
        and (p_relation is distinct from 'peer' or (
          select count(*) from colleague_feedback g
          where g.company_id = k.company_id and g.subject_id = p_subject and g.relation = 'peer'
            and g.given_on between k.period_start and k.period_end
        ) >= 3)
    )
$$;
revoke all on function own_review_visible(uuid, text, date) from public, anon;
grant execute on function own_review_visible(uuid, text, date) to authenticated;

drop policy if exists "colleague_feedback: hr reads own as an employee" on colleague_feedback;
create policy "colleague_feedback: hr reads own as an employee" on colleague_feedback
  as restrictive for select to authenticated
  using (own_review_visible(subject_id, relation, given_on));

drop policy if exists "customer_feedback: hr reads own as an employee" on customer_feedback;
create policy "customer_feedback: hr reads own as an employee" on customer_feedback
  as restrictive for select to authenticated
  using (own_review_visible(employee_id, null, given_on));

-- ---- 3. Asking the Admin to publish
create table if not exists kpi_publish_asks (
  company_id uuid not null references companies(id) on delete cascade,
  period_start date not null,
  period_end date not null,
  asked_at timestamptz not null default now(),
  asked_by_name text,
  primary key (company_id, period_start, period_end)
);
alter table kpi_publish_asks enable row level security;

drop policy if exists "kpi_publish_asks: admin or hr read" on kpi_publish_asks;
create policy "kpi_publish_asks: admin or hr read" on kpi_publish_asks
  for select to authenticated using (is_admin_or_hr() and company_id = my_company_id());

create or replace function ask_publish_kpi_month(p_start date, p_end date)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  c uuid := my_company_id();
begin
  if c is null or not is_admin_or_hr() or is_admin() then
    raise exception 'Only HR asks the Admin to publish a month';
  end if;
  if p_start is null or p_end is null or (p_end - p_start) not between 27 and 31 then
    raise exception 'That is not a month';
  end if;
  if p_end >= (now() at time zone 'Asia/Kathmandu')::date then
    raise exception 'The month is not over yet';
  end if;
  if exists (select 1 from kpi_months k where k.company_id = c and k.status = 'published' and k.period_start <= p_end and k.period_end >= p_start) then
    raise exception 'This month is already published';
  end if;
  if exists (select 1 from kpi_publish_asks a where a.company_id = c and a.period_start = p_start and a.period_end = p_end) then
    raise exception 'Publishing has already been asked for';
  end if;
  insert into kpi_publish_asks (company_id, period_start, period_end, asked_by_name) values (c, p_start, p_end, kpi_signer());
end;
$$;
revoke all on function ask_publish_kpi_month(date, date) from public, anon;
grant execute on function ask_publish_kpi_month(date, date) to authenticated;

-- Publishing a month answers any ask for days in it (either calendar's month).
create or replace function clear_publish_asks()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'published' then
    delete from kpi_publish_asks a where a.company_id = new.company_id and a.period_start <= new.period_end and a.period_end >= new.period_start;
  end if;
  return new;
end;
$$;
revoke all on function clear_publish_asks() from public, anon, authenticated;

drop trigger if exists trg_clear_publish_asks on kpi_months;
create trigger trg_clear_publish_asks after insert or update on kpi_months
  for each row execute function clear_publish_asks();

notify pgrst, 'reload schema';
