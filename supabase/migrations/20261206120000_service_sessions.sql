-- Services performed and hour utilisation now come from the Service log (KPI data > Session log), not from tasks ("KPI Task System —
-- Workflow Design": tasks never feed KPIs). A treatment in the log is one service; the time between its start and its end is time
-- with customers.
--
-- Admin / HR read the log's rows through the table. An employee cannot, and does not need to: this gives them their OWN sessions
-- (the day and the start and end times, never the guest's reference number), and gives Admin / HR those of the company, or of one
-- person. Only what the two KPIs count leaves here.
--
-- Run once, in the Supabase SQL editor, after 20261130150000_kpi_sessions.sql. Re-runnable.

create or replace function service_sessions(p_start date, p_end date, p_employee uuid default null)
returns table (id uuid, employee_id uuid, session_date date, started_at time, ended_at time, updated_at timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  me uuid;
  co uuid;
begin
  select p.employee_id, p.company_id into me, co from profiles p where p.id = auth.uid();
  if co is null then
    return;
  end if;
  if p_start is null or p_end is null or p_end < p_start or p_end - p_start > 400 then
    raise exception 'That is not a period';
  end if;
  return query
    select s.id, s.employee_id, s.session_date, s.started_at, s.ended_at, s.updated_at
    from kpi_sessions s
    where s.company_id = co
      and s.session_date between p_start and p_end
      and case
            when is_admin_or_hr() then p_employee is null or s.employee_id = p_employee
            else me is not null and s.employee_id = me and (p_employee is null or p_employee = me)
          end
    order by s.session_date, s.started_at, s.id;
end;
$$;

revoke all on function service_sessions(date, date, uuid) from public, anon;
grant execute on function service_sessions(date, date, uuid) to authenticated;

notify pgrst, 'reload schema';
