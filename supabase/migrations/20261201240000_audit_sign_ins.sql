-- Audit log: sign-ins too. A line each time someone signs in (web, phone or a device sign-in), with how, the device and the IP
-- address. Written by the database when Supabase Auth makes a new session; refreshing a session already open adds nothing.
--
--   * A sign-in must never fail because of its log line: if the line cannot be written, the sign-in goes ahead and a warning is
--     left in the database log. (Changes to records are the other way round: see 20261201230000_audit_log.sql.)
--   * The platform owner's "View their account" is not a line: it has its own log (superadmin_impersonation_log), which companies
--     cannot read.
--   * A wrong password makes no session, so failed attempts are not logged here.
--
-- Run once, in the Supabase SQL editor, after 20261201230000_audit_log.sql. Re-runnable.
-- To switch only this off: drop function audit_sign_in() cascade;

alter table audit_log drop constraint if exists audit_log_action_check;
alter table audit_log add constraint audit_log_action_check check (action in ('insert', 'update', 'delete', 'sign_in'));

-- Not revoked from anyone: a trigger function cannot be called directly, and nothing here may stand between Auth and a sign-in.
create or replace function audit_sign_in()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  s jsonb := to_jsonb(new);
  signed_at timestamptz := coalesce((s ->> 'created_at')::timestamptz, now());
  who record;
  how text;
begin
  select p.company_id, p.role, p.employee_id, p.is_device_bridge, e.name as employee_name,
    coalesce(e.name, nullif(btrim(p.full_name), '')) as name
  into who
  from profiles p
  left join employees e on e.id = p.employee_id
  where p.id = new.user_id;
  -- A login that belongs to no company has no log to go in.
  if who.company_id is null then return null; end if;

  -- 'password', or 'otp' and the like for an emailed link. Auth writes it in the same step as the session, which is why this
  -- trigger waits until the end of that step.
  begin
    select m.authentication_method::text into how
    from auth.mfa_amr_claims m where m.session_id = new.id
    order by m.created_at limit 1;
  exception when others then
    how := null;
  end;

  -- The platform owner viewing the account: no password, within minutes of the impersonation being recorded for this login.
  if how is distinct from 'password' and to_regclass('public.superadmin_impersonation_log') is not null then
    if exists (
      select 1 from superadmin_impersonation_log i
      where i.target_user_id = new.user_id
        and signed_at between i.created_at - interval '1 minute' and i.created_at + interval '5 minutes'
    ) then
      return null;
    end if;
  end if;

  insert into audit_log (company_id, actor_user, actor_name, actor_role, actor_kind, action, table_name, record_id,
    employee_id, employee_name, changes)
  values (who.company_id, new.user_id, who.name, who.role, case when who.is_device_bridge then 'device' else 'person' end,
    'sign_in', 'sign_ins', new.id::text, who.employee_id, who.employee_name,
    jsonb_strip_nulls(jsonb_build_object(
      'method', case when how is not null then jsonb_build_object('to', how) end,
      'user_agent', case when s ->> 'user_agent' <> '' then jsonb_build_object('to', left(s ->> 'user_agent', 300)) end,
      'ip_address', case when s ->> 'ip' <> '' then jsonb_build_object('to', s ->> 'ip') end
    )));
  return null;
exception when others then
  raise warning 'audit log: a sign-in was not logged (% %)', sqlstate, sqlerrm;
  return null;
end;
$$;

-- Deferred to the end of Auth's step (see above). Not dropped and re-made on a second run: only the table's owner may drop it,
-- and replacing the function above is enough.
do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'trg_audit_sign_in' and tgrelid = 'auth.sessions'::regclass) then
    create constraint trigger trg_audit_sign_in after insert on auth.sessions
      deferrable initially deferred
      for each row execute function audit_sign_in();
  end if;
end $$;
