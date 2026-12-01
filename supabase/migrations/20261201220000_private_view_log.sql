-- Privacy log: who was shown private details, and when. A line is written every time someone is shown the name of a colleague
-- who gave feedback, or a guest's phone number or email. The owner's rule (D-05): reviewer names are for investigations and
-- every view is logged; customer contacts are for admin and HR only.
--
-- How each view is caught:
--   * reviewer names only leave the database through colleague_feedback_givers(): it now writes the line itself, for whoever
--     asks (admin, HR, or the employee reading who reviewed them);
--   * a guest's history with the phone and email comes from guest_history(): it writes the line when it hands them to admin / HR
--     (an employee never gets them, so nothing is written for an employee);
--   * the phone and email on typed-in feedback forms, and the phone numbers in an imported bookings file, are read from their
--     tables by admin / HR; the app then calls log_contact_view(), which counts what is really there and writes the line.
-- A table read made outside the app is not caught: row-level security cannot hide single columns, and admin / HR may read those
-- tables.
--
-- Only the admin reads the log. Nobody can change or remove a line. The same view by the same person within a minute (a page
-- read twice) is written once.
--
-- Run once, in the Supabase SQL editor, after 20261125120000_feedback_names.sql and 20261125160000_guest_names_and_history.sql.
-- Re-runnable.

-- ---------------------------------------------------------------------------
-- The log
-- ---------------------------------------------------------------------------

create table if not exists private_view_log (
  id bigint generated always as identity primary key,
  company_id uuid not null references companies(id) on delete cascade,
  -- Who was shown it: their sign-in, and their name and role as they were at that moment.
  viewer_user uuid references profiles(id) on delete set null,
  viewer_name text,
  viewer_role text,
  kind text not null check (kind in ('reviewer_names', 'customer_contacts')),
  source text not null check (source in ('colleague_feedback', 'guest_history', 'feedback_forms', 'bookings_import')),
  -- The employees whose records were shown: whose colleague feedback, whose customer forms or bookings.
  subject_ids uuid[] not null default '{}',
  -- The records shown: the feedback, the forms, the import, or the form / booking row a guest's history was opened from.
  record_ids uuid[] not null default '{}',
  -- How many names, or how many guests' contacts, were shown.
  items integer not null check (items > 0),
  -- Words for the line: the guest's name for a history, the file name for an import.
  detail text,
  viewed_at timestamptz not null default now()
);
create index if not exists idx_private_view_log_company_time on private_view_log (company_id, viewed_at desc);
create index if not exists idx_private_view_log_viewer_time on private_view_log (viewer_user, viewed_at desc);

alter table private_view_log enable row level security;
drop policy if exists "private_view_log: admin reads" on private_view_log;
create policy "private_view_log: admin reads" on private_view_log
  for select using (is_admin() and company_id = my_company_id());
-- No insert, update or delete policy, and no grant for them either: a line is only written by the functions below.
revoke insert, update, delete, truncate on private_view_log from public, anon, authenticated;

-- Writes one line for the person signed in. Not callable from the app: only the functions in this file call it.
create or replace function write_private_view(p_kind text, p_source text, p_subjects uuid[], p_records uuid[], p_items integer, p_detail text default null)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  co uuid;
  who_role text;
  who_name text;
  recs uuid[] := array(select distinct r from unnest(coalesce(p_records, '{}'::uuid[])) r where r is not null order by r);
  subs uuid[] := array(select distinct s from unnest(coalesce(p_subjects, '{}'::uuid[])) s where s is not null order by s);
begin
  if uid is null or coalesce(p_items, 0) <= 0 then
    return;
  end if;
  select p.company_id, p.role, coalesce(e.name, nullif(btrim(p.full_name), ''))
  into co, who_role, who_name
  from profiles p
  left join employees e on e.id = p.employee_id
  where p.id = uid;
  if co is null then
    return;
  end if;
  -- The same thing shown to the same person again within a minute is one view.
  if exists (
    select 1 from private_view_log l
    where l.viewer_user = uid and l.kind = p_kind and l.source = p_source and l.record_ids = recs
      and l.viewed_at > now() - interval '1 minute'
  ) then
    return;
  end if;
  insert into private_view_log (company_id, viewer_user, viewer_name, viewer_role, kind, source, subject_ids, record_ids, items, detail)
  values (co, uid, who_name, who_role, p_kind, p_source, subs, recs, p_items, nullif(btrim(coalesce(p_detail, '')), ''));
end;
$$;

revoke all on function write_private_view(text, text, uuid[], uuid[], integer, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Reviewer names: the same rows as before (20261125120000_feedback_names.sql), now written to the log
-- ---------------------------------------------------------------------------

create or replace function colleague_feedback_givers(p_ids uuid[])
returns table (id uuid, giver_name text)
language plpgsql
volatile
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  named uuid[];
  subjects uuid[];
begin
  return query
    select f.id, coalesce(e.name, nullif(btrim(p.full_name), ''))
    from colleague_feedback f
    left join employees e on e.id = f.reviewer_employee
    left join profiles p on p.id = f.reviewer_user
    where f.id = any(p_ids)
      and (
        f.subject_id = (select employee_id from profiles where id = auth.uid())
        or (is_admin_or_hr() and f.company_id = my_company_id())
      );

  -- Only the pieces that came with a name were a reviewer name shown.
  select coalesce(array_agg(f.id), '{}'), coalesce(array_agg(distinct f.subject_id), '{}')
  into named, subjects
  from colleague_feedback f
  left join employees e on e.id = f.reviewer_employee
  left join profiles p on p.id = f.reviewer_user
  where f.id = any(p_ids)
    and coalesce(e.name, nullif(btrim(p.full_name), '')) is not null
    and (
      f.subject_id = (select employee_id from profiles where id = auth.uid())
      or (is_admin_or_hr() and f.company_id = my_company_id())
    );
  perform write_private_view('reviewer_names', 'colleague_feedback', subjects, named, coalesce(array_length(named, 1), 0));
end;
$$;

revoke all on function colleague_feedback_givers(uuid[]) from public, anon;
grant execute on function colleague_feedback_givers(uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- A guest's history: the same as before (20261125160000_guest_names_and_history.sql), now written to the log when the phone
-- or email is handed to admin / HR
-- ---------------------------------------------------------------------------

create or replace function guest_history(p_feedback_id uuid default null, p_service_id uuid default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  me uuid;
  co uuid;
  manager boolean := is_admin_or_hr();
  g_name text;
  g_phone text;
  g_email text;
  g_key text;
  np text;
  nn text;
  visits jsonb;
  forms jsonb;
  served uuid[];
begin
  select employee_id, company_id into me, co from profiles where id = uid;
  if uid is null or co is null then
    raise exception 'Sign in to see a guest''s history';
  end if;

  if p_feedback_id is not null then
    select g.guest_name, g.guest_phone, g.guest_email into g_name, g_phone, g_email
    from customer_feedback f
    join customer_feedback_guests g on g.feedback_id = f.id
    where f.id = p_feedback_id and f.company_id = co and (manager or f.employee_id = me);
  elsif p_service_id is not null then
    select s.customer_name, s.customer_phone, s.customer_key into g_name, g_phone, g_key
    from service_records s
    where s.id = p_service_id and s.company_id = co and (manager or s.employee_id = me);
  end if;
  if not found or (g_name is null and g_phone is null and g_key is null) then
    raise exception 'That guest was not found';
  end if;

  np := guest_phone_key(g_phone);
  nn := guest_name_key(g_name);

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id, 'day', s.performed_on, 'employee_id', s.employee_id, 'employee_name', e.name,
           'service', s.service, 'minutes', s.minutes)
         order by s.performed_on desc, s.created_at desc), '[]'::jsonb)
  into visits
  from service_records s
  left join employees e on e.id = s.employee_id
  where s.company_id = co
    and (manager or s.employee_id = me)
    and (
      (np is not null and guest_phone_key(s.customer_phone) = np)
      or (nn is not null and guest_name_key(s.customer_name) = nn and (np is null or guest_phone_key(s.customer_phone) is null))
      or (g_key is not null and s.customer_key = g_key)
    );

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', f.id, 'day', f.given_on, 'employee_id', f.employee_id, 'employee_name', e.name,
           'rating', f.rating, 'recommend', f.recommend, 'comment', f.comment, 'reference', f.reference)
         order by f.given_on desc, f.created_at desc), '[]'::jsonb)
  into forms
  from customer_feedback f
  join customer_feedback_guests g on g.feedback_id = f.id
  left join employees e on e.id = f.employee_id
  where f.company_id = co
    and (manager or f.employee_id = me)
    and (
      (np is not null and guest_phone_key(g.guest_phone) = np)
      or (nn is not null and guest_name_key(g.guest_name) = nn and (np is null or guest_phone_key(g.guest_phone) is null))
    );

  if manager and (nullif(btrim(coalesce(g_phone, '')), '') is not null or nullif(btrim(coalesce(g_email, '')), '') is not null) then
    select coalesce(array_agg(distinct (x ->> 'employee_id')::uuid), '{}')
    into served
    from jsonb_array_elements(visits || forms) x
    where x ->> 'employee_id' is not null;
    perform write_private_view('customer_contacts', 'guest_history', served, array[coalesce(p_feedback_id, p_service_id)], 1, g_name);
  end if;

  return jsonb_build_object(
    'name', g_name,
    'phone', case when manager then g_phone end,
    'email', case when manager then g_email end,
    'visits', visits,
    'forms', forms
  );
end;
$$;

revoke all on function guest_history(uuid, uuid) from public, anon;
grant execute on function guest_history(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Contacts the app read from a table: it says what it showed, and this counts what is really there
-- ---------------------------------------------------------------------------

-- p_source 'feedback_forms': p_ids are customer forms whose guest details were shown (the phone and email count).
-- p_source 'bookings_import': p_ids are imports whose rows were shown (the phone numbers count).
-- Returns how many guests' contacts were logged (0 when there were none, or for anyone but admin / HR, who never see them).
create or replace function log_contact_view(p_source text, p_ids uuid[])
returns integer
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  co uuid := my_company_id();
  n integer := 0;
  subjects uuid[];
  recs uuid[];
  files text;
begin
  if not is_admin_or_hr() or co is null or p_ids is null then
    return 0;
  end if;
  if p_source = 'feedback_forms' then
    select count(*), coalesce(array_agg(distinct f.employee_id), '{}'), coalesce(array_agg(f.id), '{}')
    into n, subjects, recs
    from customer_feedback f
    join customer_feedback_guests g on g.feedback_id = f.id
    where f.id = any(p_ids) and f.company_id = co
      and (nullif(btrim(coalesce(g.guest_phone, '')), '') is not null or nullif(btrim(coalesce(g.guest_email, '')), '') is not null);
  elsif p_source = 'bookings_import' then
    select count(*), coalesce(array_agg(distinct s.employee_id), '{}'), coalesce(array_agg(distinct s.import_id), '{}')
    into n, subjects, recs
    from service_records s
    where s.import_id = any(p_ids) and s.company_id = co
      and nullif(btrim(coalesce(s.customer_phone, '')), '') is not null;
    select string_agg(i.file_name, ', ' order by i.created_at) into files
    from service_imports i
    where i.id = any(recs) and i.company_id = co;
  else
    raise exception 'Unknown kind of record: %', p_source;
  end if;
  perform write_private_view('customer_contacts', p_source, subjects, recs, n, files);
  return n;
end;
$$;

revoke all on function log_contact_view(text, uuid[]) from public, anon;
grant execute on function log_contact_view(text, uuid[]) to authenticated;
