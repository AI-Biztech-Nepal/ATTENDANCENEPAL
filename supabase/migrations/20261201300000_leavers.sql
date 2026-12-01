-- Leavers are deactivated, never deleted (the owner's rule: "A user who leaves is deactivated, not deleted, so their history
-- and audit trail remain").
--
--   * No one signed in to an app can delete a staff record. They mark the person resigned or terminated instead.
--   * A leaver's login is refused after their last working date (on that date when terminated): data, files, live updates and
--     every database function. Marking them active again brings it all back. Admin logins are never refused, so a company
--     cannot lock itself out.
-- The SQL editor and the server can still delete, and deleting a whole company works as before.
--
-- Run once, in the Supabase SQL editor, after every file before it. Re-runnable. A later file that adds a table should be
-- followed by running this one again.
--
-- The last step has the database check every Data API request (pgrst.db_pre_request). Should it ever need switching off:
--   alter role authenticator reset pgrst.db_pre_request;
--   notify pgrst, 'reload config';

-- Only one such check can be set. Stop here, before anything changes, if something else is using it.
do $$
declare
  other text;
begin
  select split_part(s.line, '=', 2) into other
  from pg_db_role_setting d
  join pg_roles r on r.oid = d.setrole
  cross join lateral unnest(d.setconfig) as s(line)
  where r.rolname = 'authenticator' and s.line like 'pgrst.db_pre_request=%' and split_part(s.line, '=', 2) <> 'public.refuse_leavers'
  limit 1;
  if other is not null then
    raise exception 'A pre-request function is already set (%). Nothing was changed: it has to call public.refuse_leavers() as well.', other;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- No permanent deletion
-- ---------------------------------------------------------------------------

create or replace function refuse_employee_delete()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- Anyone signed in to an app, through whatever function. The SQL editor and the server are not signed in.
  if auth.uid() is not null then
    raise exception 'Staff records are never deleted. Mark the person resigned or terminated instead.';
  end if;
  return old;
end;
$$;
drop trigger if exists trg_no_delete on employees;
create trigger trg_no_delete before delete on employees
  for each row execute function refuse_employee_delete();

-- Older app versions still ask for this.
create or replace function admin_force_delete_employee(p_employee_id uuid)
returns void
language plpgsql
as $$
begin
  raise exception 'Staff records are never deleted. Mark the person resigned or terminated instead.';
end;
$$;

-- ---------------------------------------------------------------------------
-- A leaver's login
-- ---------------------------------------------------------------------------

create or replace function login_deactivated(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from profiles p
    join employees e on e.id = p.employee_id
    where p.id = p_user and p.role <> 'admin' and e.status = 'inactive'
      -- Access lasts to the end of the last working date; someone terminated loses it that day. No date: at once.
      and (e.resigned_at is null
        or e.resigned_at < (now() at time zone 'Asia/Kathmandu')::date
        or (e.resigned_at = (now() at time zone 'Asia/Kathmandu')::date and e.employment_status = 'terminated'))
  );
$$;
revoke all on function login_deactivated(uuid) from public, anon, authenticated;
grant execute on function login_deactivated(uuid) to service_role;

-- About the signed-in person only. The apps ask it at sign-in.
create or replace function my_login_deactivated()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select login_deactivated(auth.uid());
$$;
grant execute on function my_login_deactivated() to anon, authenticated, service_role;

-- Every table, and the stored files: nothing for a leaver, whatever the table's other rules allow. This also covers file
-- storage and live updates, which the request check below does not see.
do $$
declare
  t record;
begin
  for t in
    select n.nspname, c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('r', 'p') and c.relrowsecurity and (n.nspname = 'public' or (n.nspname = 'storage' and c.relname = 'objects'))
  loop
    execute format('drop policy if exists "not a leaver" on %I.%I', t.nspname, t.relname);
    -- In brackets with select, so it is asked once for a query and not once for every row.
    execute format('create policy "not a leaver" on %I.%I as restrictive for all to authenticated using ((select not public.my_login_deactivated()))', t.nspname, t.relname);
  end loop;
end;
$$;

-- Functions that run with the owner's rights skip those rules, so every request is checked before it starts.
create or replace function refuse_leavers()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  gone boolean := false;
begin
  -- A fault in the check must not stop everyone's requests: the table rules above still apply.
  begin
    gone := my_login_deactivated();
  exception when others then
    gone := false;
  end;
  if gone then
    raise exception 'This account has been deactivated' using errcode = '42501';
  end if;
end;
$$;
-- Every request runs it as whoever is asking, so all of them need it.
grant execute on function refuse_leavers() to anon, authenticated, service_role;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticator') then
    alter role authenticator set pgrst.db_pre_request = 'public.refuse_leavers';
  end if;
end;
$$;
notify pgrst, 'reload config';
