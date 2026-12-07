-- HR cannot change their own job, pay or HR records, the same way they cannot decide their own leave or roster
-- (20261207160000_own_leave_roster.sql). On the staff record their own login is linked to, a person signed in with the HR role:
--   * can change only what any employee can change about themselves on My Profile (name, contacts, addresses, family, emergency
--     contact, personal details, photo, skills). Salary, allowance, department, designation, branch, manager, dates, IDs, roles and
--     the rest are someone else's to change;
--   * cannot remove their own leave once it is approved or rejected (withdrawing a pending request still works);
--   * cannot handle their own exit: like any employee they can hand in, change and withdraw their resignation until HR starts on it,
--     nothing more (no checklist, notice or settlement figures);
--   * cannot add, change or remove their own appraisals, awards, conduct records or history, or the further outlets they look after.
-- Admins are not held to this, nor the server or the SQL editor; another HR or an Admin handles the record as before.
--
-- Also: My Profile no longer changes anyone's department or designation (the apps already sent them unchanged, but the database
-- took whatever was sent). A department decides which department shift applies, so nobody can move themselves onto another
-- shift that way.
--
-- Run once, in the Supabase SQL editor, after 20261207160000_own_leave_roster.sql. Re-runnable. Its own function and triggers,
-- so running either file again keeps both.

create or replace function guard_own_record()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  o jsonb;
  n jsonb;
  mine uuid;
  col text := case when tg_table_name = 'employees' then 'id' else 'employee_id' end;
  k text;
begin
  if tg_op <> 'INSERT' then o := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new); end if;

  -- The staff record this signed-in HR is. None for anyone else, the server and the SQL editor.
  select employee_id into mine from profiles where id = auth.uid() and role = 'hr';
  if mine is not null and mine::text in (o ->> col, n ->> col) then
    if tg_table_name = 'leave_requests' then
      -- Deletes only (the trigger); approving and changing are 20261207160000's.
      if o ->> 'status' is distinct from 'pending' then
        raise exception 'You cannot remove your own leave once it is decided. Someone else has to.';
      end if;
    elsif tg_table_name = 'employees' then
      -- The first changed field that is not on My Profile (update_my_profile, update_my_hr_profile).
      select e.key into k from jsonb_each(n) e
      where e.value is distinct from o -> e.key
        and e.key <> all (array[
          'name', 'email', 'phone', 'address', 'profile_photo_url', 'skills',
          'emergency_contact_name', 'emergency_contact_relationship', 'emergency_contact_phone', 'emergency_contact_address',
          'gender', 'date_of_birth', 'nationality', 'marital_status', 'blood_group',
          'citizenship_no', 'citizenship_issued_district', 'citizenship_issue_date', 'personal_email',
          'permanent_province', 'permanent_district', 'permanent_municipality', 'permanent_ward', 'permanent_tole',
          'temporary_province', 'temporary_district', 'temporary_municipality', 'temporary_ward', 'temporary_tole',
          'father_name', 'mother_name', 'grandfather_name', 'spouse_name'])
      order by e.key
      limit 1;
      if k is not null then
        raise exception 'You cannot change your own %. Someone else has to.',
          case k
            when 'branch_id' then 'branch'
            when 'reporting_to' then 'manager'
            when 'fingerprint_id' then 'biometric ID'
            when 'is_outlet_manager' then 'outlet manager setting'
            when 'pan_no' then 'PAN number'
            when 'ssf_no' then 'SSF number'
            when 'resigned_at' then 'last working date'
            else replace(k, '_', ' ')
          end;
      end if;
    elsif tg_table_name = 'employee_separations' then
      -- What any employee may do with their own resignation (submit_my_resignation, withdraw_my_resignation).
      if tg_op <> 'INSERT' then
        if not (old.requested_by_employee and separation_is_untouched(old)) then
          raise exception 'You cannot handle your own exit. Someone else has to.';
        end if;
      end if;
      if tg_op <> 'DELETE' then
        if not (new.requested_by_employee and separation_is_untouched(new)) then
          raise exception 'You cannot handle your own exit. Someone else has to.';
        end if;
      end if;
    elsif tg_table_name = 'outlet_manager_branches' then
      raise exception 'You cannot change the outlets you look after. Someone else has to.';
    else
      raise exception 'You cannot change your own appraisals, awards, conduct records or history. Someone else has to.';
    end if;
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function guard_own_record() from public, anon, authenticated;

-- Named after 20261207160000's trg_own_leave_roster in the alphabet, so its own messages (excused from attendance, yearly leave)
-- come first.
drop trigger if exists trg_own_record on leave_requests;
create trigger trg_own_record before delete on leave_requests
  for each row execute function guard_own_record();
drop trigger if exists trg_own_record on employees;
create trigger trg_own_record before update on employees
  for each row execute function guard_own_record();
drop trigger if exists trg_own_record on employee_separations;
create trigger trg_own_record before insert or update or delete on employee_separations
  for each row execute function guard_own_record();
drop trigger if exists trg_own_record on outlet_manager_branches;
create trigger trg_own_record before insert or update or delete on outlet_manager_branches
  for each row execute function guard_own_record();
drop trigger if exists trg_own_record on employee_appraisals;
create trigger trg_own_record before insert or update or delete on employee_appraisals
  for each row execute function guard_own_record();
drop trigger if exists trg_own_record on employee_awards;
create trigger trg_own_record before insert or update or delete on employee_awards
  for each row execute function guard_own_record();
drop trigger if exists trg_own_record on employee_conduct_records;
create trigger trg_own_record before insert or update or delete on employee_conduct_records
  for each row execute function guard_own_record();
drop trigger if exists trg_own_record on employee_history;
create trigger trg_own_record before insert or update or delete on employee_history
  for each row execute function guard_own_record();

-- Same signature as before so the apps keep working; p_department and p_designation are now ignored.
create or replace function update_my_profile(
  p_name text,
  p_email text,
  p_phone text,
  p_address text,
  p_department text,
  p_designation text,
  p_photo_url text,
  p_skills text[],
  p_emergency_contact_name text,
  p_emergency_contact_relationship text,
  p_emergency_contact_phone text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  emp_id uuid;
begin
  select employee_id into emp_id from profiles where id = auth.uid();
  if emp_id is null then
    raise exception 'No employee linked to this account';
  end if;

  update employees
  set name = p_name,
      email = p_email,
      phone = p_phone,
      address = p_address,
      profile_photo_url = p_photo_url,
      skills = coalesce(p_skills, '{}'),
      emergency_contact_name = p_emergency_contact_name,
      emergency_contact_relationship = p_emergency_contact_relationship,
      emergency_contact_phone = p_emergency_contact_phone
  where id = emp_id;
end;
$$;
