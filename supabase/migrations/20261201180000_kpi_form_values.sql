-- The KPIs worked out from the KPI data forms, for roles and targets:
--
--   started_on_time   sessions started by the booked time, % of those booked            (whoever did the work)
--   waiting_time      average minutes from arrival to start                             (whoever received them)
--   booking_rate      enquiries that led to a visit, % of those with an answer          (whoever handled them)
--   reply_time        average minutes from enquiry to reply                             (whoever handled them)
--   complaint_days    average days to resolve, of those resolved in the month           (whoever handled them)
--   check:<kind>      points earned out of points possible, %, for one checklist        (whoever was checked)
--   turnaround_time   average minutes to get a room or space ready                      (whoever did it)
--   stockouts         times an item ran out                                             (whoever was responsible)
--   incidents         safety incidents                                                  (whoever was responsible)
--   extra_sales       amount sold                                                       (the seller)
--   revenue_budget    revenue as % of budget                                            (the branch only)
--   cost_share        cost as % of revenue                                              (the branch only)
--   training_hours    hours attended; for a branch, the average per person
--
-- A KPI counts for the person, or ("branch" on the role's line) for their branch: the whole company where there are no
-- branches. A month with nothing typed in is "no data", not 0: a count is 0 only when the company has entries that month.
--
-- Run once, in the Supabase SQL editor, after every KPI data file (20261130150000 to 20261201120000) and after
-- 20261201150000_kpi_roles.sql. Re-runnable. Do NOT run 20261201150000 again after this: it would stop roles taking
-- these KPIs.

-- A role's list may now name the KPIs above, say whether one counts for the branch, and give it a target on its scale.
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
           or coalesce(i ->> 'kpi', '') !~ '^(attendance|services|rebooking|utilisation|feedback|nps|peers|manager|clevel|training|started_on_time|waiting_time|booking_rate|reply_time|complaint_days|turnaround_time|stockouts|incidents|extra_sales|revenue_budget|cost_share|training_hours|own:[0-9a-f-]{36}|check:.{1,40})$'
           or (i ? 'at_most' and jsonb_typeof(i -> 'at_most') is distinct from 'boolean')
           or (i ? 'branch' and jsonb_typeof(i -> 'branch') is distinct from 'boolean')
           or case coalesce(jsonb_typeof(i -> 'target'), 'null')
                when 'null' then false
                when 'number' then
                  case
                    when i ->> 'kpi' in ('attendance', 'rebooking', 'utilisation', 'started_on_time', 'booking_rate') or i ->> 'kpi' like 'check:%'
                      then (i ->> 'target')::numeric not between 0 and 100
                    when i ->> 'kpi' in ('feedback', 'peers', 'manager', 'clevel', 'training') then (i ->> 'target')::numeric not between 1 and 5
                    when i ->> 'kpi' = 'nps' then (i ->> 'target')::numeric not between -100 and 100
                    when i ->> 'kpi' in ('revenue_budget', 'cost_share') then (i ->> 'target')::numeric not between 0 and 1000
                    else (i ->> 'target')::numeric not between 0 and 999999999.99
                  end
                else true
              end
      )
      and (select count(*) = count(distinct i ->> 'kpi') from jsonb_array_elements(items) i)
  end
$$;

-- The month p_start..p_end for the form KPIs in the person's role, as that role stood on p_plan_on (so the month before
-- is read for the same KPIs). Only numbers leave here: the rows behind them stay with admin / HR. For admin / HR of the
-- company and the person themselves, as kpi_targets_for() decides; the person gets one month at a time.
-- `counted` says whose figure it is: 'person', 'branch', or 'company' (the branch's, where there are no branches).
create or replace function kpi_form_values(p_employee uuid, p_start date, p_end date, p_plan_on date)
returns table (kpi text, label text, value numeric, num numeric, den numeric, counted text)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  plan_items jsonb;
  line jsonb;
  c uuid;
  b uuid;
  -- A company without branches: "their branch" is the whole company.
  whole boolean;
  by_branch boolean;
  money record;
begin
  select t.items into plan_items from kpi_targets_for(p_employee, p_plan_on) t;
  if plan_items is null then
    return;
  end if;
  if not is_admin_or_hr() and (p_end - p_start) not between 27 and 31 then
    return;
  end if;
  select e.company_id, e.branch_id into c, b from employees e where e.id = p_employee;
  whole := not exists (select 1 from branches br where br.company_id = c);

  for line in select x.v from jsonb_array_elements(plan_items) as x(v) loop
    kpi := line ->> 'kpi';
    if kpi not in ('started_on_time', 'waiting_time', 'booking_rate', 'reply_time', 'complaint_days', 'turnaround_time', 'stockouts', 'incidents', 'extra_sales', 'revenue_budget', 'cost_share', 'training_hours')
       and kpi not like 'check:%' then
      continue;
    end if;
    by_branch := coalesce((line ->> 'branch')::boolean, false) or kpi in ('revenue_budget', 'cost_share');
    label := null;
    value := null;
    num := null;
    den := null;
    counted := case when not by_branch then 'person' when whole then 'company' else 'branch' end;
    if kpi like 'check:%' then
      select l.name into label from kpi_checklists l where l.company_id = c and l.kind = substr(kpi, 7);
    end if;
    -- Counted for the branch, but this person has none while the company has some.
    if by_branch and not whole and b is null then
      return next;
      continue;
    end if;

    if kpi = 'started_on_time' then
      select count(*) filter (where s.started_at <= s.booked_at), count(*) into num, den
      from kpi_sessions s
      where s.company_id = c and s.session_date between p_start and p_end and s.booked_at is not null
        and case when by_branch then whole or s.branch_id = b else s.employee_id = p_employee end;
      if den > 0 then value := round(100 * num / den); end if;

    elsif kpi = 'waiting_time' then
      select round(avg(extract(epoch from (s.started_at - s.arrived_at)) / 60)::numeric), count(*) into value, den
      from kpi_sessions s
      where s.company_id = c and s.session_date between p_start and p_end and s.arrived_at is not null
        and case when by_branch then whole or s.branch_id = b else s.front_desk_id = p_employee end;

    elsif kpi = 'booking_rate' then
      select count(*) filter (where q.booked), count(*) into num, den
      from kpi_enquiries q
      where q.company_id = c and q.received_on between p_start and p_end and q.booked is not null
        and case when by_branch then whole or q.branch_id = b else q.employee_id = p_employee end;
      if den > 0 then value := round(100 * num / den); end if;

    elsif kpi = 'reply_time' then
      select round(avg(extract(epoch from ((q.replied_on + q.replied_at) - (q.received_on + q.received_at))) / 60)::numeric), count(*) into value, den
      from kpi_enquiries q
      where q.company_id = c and q.received_on between p_start and p_end and q.replied_on is not null
        and case when by_branch then whole or q.branch_id = b else q.employee_id = p_employee end;

    elsif kpi = 'complaint_days' then
      select round(avg(m.resolved_on - m.received_on), 1), count(*) into value, den
      from kpi_complaints m
      where m.company_id = c and m.resolved_on between p_start and p_end
        and case when by_branch then whole or m.branch_id = b else m.employee_id = p_employee end;

    elsif kpi like 'check:%' then
      select sum(a.points_earned), sum(a.points_possible), count(*) into num, value, den
      from kpi_audits a
      where a.company_id = c and a.kind = substr(kpi, 7) and a.audit_date between p_start and p_end
        and case when by_branch then whole or a.branch_id = b else a.employee_id = p_employee end;
      -- `value` held the points possible until here.
      value := case when value > 0 then round(100 * num / value) end;
      num := null;

    elsif kpi = 'turnaround_time' then
      select round(avg(extract(epoch from (t.ready_at - t.left_at)) / 60)::numeric), count(*) into value, den
      from kpi_turnarounds t
      where t.company_id = c and t.turn_date between p_start and p_end
        and case when by_branch then whole or t.branch_id = b else t.employee_id = p_employee end;

    elsif kpi = 'stockouts' then
      if exists (select 1 from kpi_stockouts s where s.company_id = c and s.stock_date between p_start and p_end) then
        select count(*) into value
        from kpi_stockouts s
        where s.company_id = c and s.stock_date between p_start and p_end
          and case when by_branch then whole or s.branch_id = b else s.employee_id = p_employee end;
      end if;

    elsif kpi = 'incidents' then
      if exists (select 1 from kpi_incidents i where i.company_id = c and i.incident_date between p_start and p_end) then
        select count(*) into value
        from kpi_incidents i
        where i.company_id = c and i.incident_date between p_start and p_end
          and case when by_branch then whole or i.branch_id = b else i.employee_id = p_employee end;
      end if;

    elsif kpi = 'extra_sales' then
      if exists (select 1 from kpi_sales s where s.company_id = c and s.sale_date between p_start and p_end) then
        select coalesce(sum(s.amount), 0), count(*) into value, den
        from kpi_sales s
        where s.company_id = c and s.sale_date between p_start and p_end
          and case when by_branch then whole or s.branch_id = b else s.seller_id = p_employee end;
      end if;

    elsif kpi in ('revenue_budget', 'cost_share') then
      -- Exactly the month asked for. The money itself is not returned, only the share.
      select r.revenue, r.budget, r.cost into money
      from kpi_revenue r
      where r.company_id = c and r.period_start = p_start and r.period_end = p_end
        and case when whole then r.whole_company else r.branch_id = b end;
      if kpi = 'revenue_budget' and money.budget > 0 then
        value := round(100 * money.revenue / money.budget, 1);
      elsif kpi = 'cost_share' and money.revenue > 0 then
        value := round(100 * money.cost / money.revenue, 1);
      end if;

    elsif kpi = 'training_hours' then
      if exists (select 1 from kpi_training t where t.company_id = c and t.training_date between p_start and p_end) then
        if not by_branch then
          select coalesce(sum(t.hours), 0), count(*) into value, den
          from kpi_training t
          where t.company_id = c and t.training_date between p_start and p_end and p_employee = any (t.employee_ids);
        else
          select count(*) into den from employees e where e.company_id = c and e.status = 'active' and (whole or e.branch_id = b);
          if den > 0 then
            select round(coalesce(sum(t.hours), 0) / den, 2) into value
            from kpi_training t
            cross join unnest(t.employee_ids) as there(who)
            join employees e on e.id = there.who and e.status = 'active' and (whole or e.branch_id = b)
            where t.company_id = c and t.training_date between p_start and p_end;
          end if;
        end if;
      end if;
    end if;
    return next;
  end loop;
end;
$$;

revoke all on function kpi_form_values(uuid, date, date, date) from public, anon;
grant execute on function kpi_form_values(uuid, date, date, date) to authenticated;
