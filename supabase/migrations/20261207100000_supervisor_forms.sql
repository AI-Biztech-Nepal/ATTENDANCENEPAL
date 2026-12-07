-- Attendant supervisor: type in the turnaround, stock and safety logs of THEIR outlet (the same pages Admin / HR use, for their own
-- branch and the people at it). Read, add and change; no delete (a wrong row is edited), like the front desk's visits and enquiries.
--
-- Safety incidents need nobody responsible; when someone is named they must be at the supervisor's outlet.
--
-- Run once, in the Supabase SQL editor, AFTER 20261206210000_staff_roles.sql (it uses my_staff_role(), my_desk_branch(), desk_team_ids()
-- and kpi_entered_by_staff() from there). Re-runnable. Do not run 20261124180000 afterwards.

-- ---- Turnarounds: who got the room ready is someone at the outlet.
drop policy if exists "kpi_turnarounds: supervisor reads" on kpi_turnarounds;
create policy "kpi_turnarounds: supervisor reads" on kpi_turnarounds
  for select to authenticated using (my_staff_role() = 'attendant_supervisor' and branch_id = my_desk_branch() and company_id = my_company_id());

drop policy if exists "kpi_turnarounds: supervisor adds" on kpi_turnarounds;
create policy "kpi_turnarounds: supervisor adds" on kpi_turnarounds
  for insert to authenticated
  with check (my_staff_role() = 'attendant_supervisor' and branch_id = my_desk_branch() and company_id = my_company_id() and employee_id in (select desk_team_ids()));

drop policy if exists "kpi_turnarounds: supervisor changes" on kpi_turnarounds;
create policy "kpi_turnarounds: supervisor changes" on kpi_turnarounds
  for update to authenticated
  using (my_staff_role() = 'attendant_supervisor' and branch_id = my_desk_branch() and company_id = my_company_id())
  with check (my_staff_role() = 'attendant_supervisor' and branch_id = my_desk_branch() and company_id = my_company_id() and employee_id in (select desk_team_ids()));

-- ---- Stockouts: who was responsible is someone at the outlet.
drop policy if exists "kpi_stockouts: supervisor reads" on kpi_stockouts;
create policy "kpi_stockouts: supervisor reads" on kpi_stockouts
  for select to authenticated using (my_staff_role() = 'attendant_supervisor' and branch_id = my_desk_branch() and company_id = my_company_id());

drop policy if exists "kpi_stockouts: supervisor adds" on kpi_stockouts;
create policy "kpi_stockouts: supervisor adds" on kpi_stockouts
  for insert to authenticated
  with check (my_staff_role() = 'attendant_supervisor' and branch_id = my_desk_branch() and company_id = my_company_id() and employee_id in (select desk_team_ids()));

drop policy if exists "kpi_stockouts: supervisor changes" on kpi_stockouts;
create policy "kpi_stockouts: supervisor changes" on kpi_stockouts
  for update to authenticated
  using (my_staff_role() = 'attendant_supervisor' and branch_id = my_desk_branch() and company_id = my_company_id())
  with check (my_staff_role() = 'attendant_supervisor' and branch_id = my_desk_branch() and company_id = my_company_id() and employee_id in (select desk_team_ids()));

-- ---- Safety incidents: nobody need be responsible; if someone is, they are at the outlet.
drop policy if exists "kpi_incidents: supervisor reads" on kpi_incidents;
create policy "kpi_incidents: supervisor reads" on kpi_incidents
  for select to authenticated using (my_staff_role() = 'attendant_supervisor' and branch_id = my_desk_branch() and company_id = my_company_id());

drop policy if exists "kpi_incidents: supervisor adds" on kpi_incidents;
create policy "kpi_incidents: supervisor adds" on kpi_incidents
  for insert to authenticated
  with check (
    my_staff_role() = 'attendant_supervisor' and branch_id = my_desk_branch() and company_id = my_company_id()
    and (employee_id is null or employee_id in (select desk_team_ids()))
  );

drop policy if exists "kpi_incidents: supervisor changes" on kpi_incidents;
create policy "kpi_incidents: supervisor changes" on kpi_incidents
  for update to authenticated
  using (my_staff_role() = 'attendant_supervisor' and branch_id = my_desk_branch() and company_id = my_company_id())
  with check (
    my_staff_role() = 'attendant_supervisor' and branch_id = my_desk_branch() and company_id = my_company_id()
    and (employee_id is null or employee_id in (select desk_team_ids()))
  );

-- "Entered by" reads the supervisor's own name. Fires after each table's check trigger (name order: _check, then _entered_by).
drop trigger if exists trg_kpi_turnarounds_entered_by on kpi_turnarounds;
create trigger trg_kpi_turnarounds_entered_by before insert on kpi_turnarounds
  for each row execute function kpi_entered_by_staff();

drop trigger if exists trg_kpi_stockouts_entered_by on kpi_stockouts;
create trigger trg_kpi_stockouts_entered_by before insert on kpi_stockouts
  for each row execute function kpi_entered_by_staff();

drop trigger if exists trg_kpi_incidents_entered_by on kpi_incidents;
create trigger trg_kpi_incidents_entered_by before insert on kpi_incidents
  for each row execute function kpi_entered_by_staff();
