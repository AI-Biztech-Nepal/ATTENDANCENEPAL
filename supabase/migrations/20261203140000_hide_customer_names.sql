-- Employees are not shown who a customer was ("KPI Task System — Workflow Design", section 1: customer contacts are for HR and
-- the Super Admin). This takes back the employee's half of 20261125120000_feedback_names.sql and
-- 20261125160000_guest_names_and_history.sql:
--
--   * customer_feedback_guest_names() answers admin / HR only;
--   * guest_history() is for admin / HR only.
--
-- An employee still reads the forms about them (rating, comment, day, reference), without the customer's name. A name someone
-- typed into a comment or the reference stays. Colleague feedback keeps its names.
--
-- Run once, in the Supabase SQL editor, after 20261201220000_private_view_log.sql and 20261201310000_no_booking_import.sql.
-- Re-runnable.

-- Until 20261201310000 has run, my_customer_visits() still hands an employee the names saved by the old bookings import.
do $$
begin
  if exists (select 1 from pg_proc where oid = to_regprocedure('public.my_customer_visits(date, date, date)') and 'customer_name' = any (proargnames)) then
    raise exception 'Run 20261201310000_no_booking_import.sql first, then this file. Nothing was changed.';
  end if;
end;
$$;

create or replace function customer_feedback_guest_names(p_ids uuid[])
returns table (feedback_id uuid, guest_name text)
language sql
stable
security definer
set search_path = public
as $$
  select g.feedback_id, g.guest_name
  from customer_feedback_guests g
  join customer_feedback f on f.id = g.feedback_id
  where g.feedback_id = any(p_ids) and is_admin_or_hr() and f.company_id = my_company_id();
$$;

-- As in 20261201220000_private_view_log.sql, for admin / HR only.
create or replace function guest_history(p_feedback_id uuid default null, p_service_id uuid default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  co uuid;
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
  select company_id into co from profiles where id = uid;
  if uid is null or co is null then
    raise exception 'Sign in to see a guest''s history';
  end if;
  if not coalesce(is_admin_or_hr(), false) then
    raise exception 'Only an admin or HR can see a guest''s history';
  end if;

  if p_feedback_id is not null then
    select g.guest_name, g.guest_phone, g.guest_email into g_name, g_phone, g_email
    from customer_feedback f
    join customer_feedback_guests g on g.feedback_id = f.id
    where f.id = p_feedback_id and f.company_id = co;
  elsif p_service_id is not null then
    select s.customer_name, s.customer_phone, s.customer_key into g_name, g_phone, g_key
    from service_records s
    where s.id = p_service_id and s.company_id = co;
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
    and (
      (np is not null and guest_phone_key(g.guest_phone) = np)
      or (nn is not null and guest_name_key(g.guest_name) = nn and (np is null or guest_phone_key(g.guest_phone) is null))
    );

  if nullif(btrim(coalesce(g_phone, '')), '') is not null or nullif(btrim(coalesce(g_email, '')), '') is not null then
    select coalesce(array_agg(distinct (x ->> 'employee_id')::uuid), '{}')
    into served
    from jsonb_array_elements(visits || forms) x
    where x ->> 'employee_id' is not null;
    perform write_private_view('customer_contacts', 'guest_history', served, array[coalesce(p_feedback_id, p_service_id)], 1, g_name);
  end if;

  return jsonb_build_object(
    'name', g_name,
    'phone', g_phone,
    'email', g_email,
    'visits', visits,
    'forms', forms
  );
end;
$$;

revoke all on function customer_feedback_guest_names(uuid[]) from public, anon;
revoke all on function guest_history(uuid, uuid) from public, anon;
grant execute on function customer_feedback_guest_names(uuid[]) to authenticated;
grant execute on function guest_history(uuid, uuid) to authenticated;

notify pgrst, 'reload schema';
