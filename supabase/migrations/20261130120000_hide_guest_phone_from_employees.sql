-- An employee must not read a guest's phone number. Until now they could read their own booking rows (20261123160000), which
-- hold customer_phone and customer_key (the phone's digits, 'p:9800000001'), and my_customer_visits() handed the key out too.
--
-- Row-level security cannot hide single columns, and admin / HR share the employee's database role, so:
--   * the employee's read of service_records goes (admin / HR keep theirs);
--   * my_customer_visits() is how an employee reads bookings now. Its customer_key is the id of one of the employee's own
--     visits with that guest: a random id that says which visits are the same guest and nothing else. For their own visits it
--     also gives the row's id and the guest's name, for the rebooking report.
-- guest_history() already gives an employee the name and never the phone, so it stays as it is.
--
-- Run once, in the Supabase SQL editor, after 20261125160000_guest_names_and_history.sql, and put the web and phone app that
-- go with it live at the same time. Re-runnable. Do not run 20261123160000 again after this: it gives the read back.

drop policy if exists "service_records: employee reads their own" on service_records;

-- The returned columns changed, which "create or replace" cannot do.
drop function if exists my_customer_visits(date, date, date);

-- Every service, by anyone in the company, between p_from and p_to, for the customers the signed-in employee served between
-- p_from and p_served_to. `mine` says whether the visit was theirs; who performed the others is never said.
create function my_customer_visits(p_from date, p_served_to date, p_to date)
returns table (customer_key text, performed_on date, mine boolean, id uuid, customer_name text)
language sql
stable
security definer
set search_path = public
as $$
  with me as (select employee_id, company_id from profiles where id = auth.uid()),
  served as (
    -- The same stand-in on every call, so the app can read the result in pages.
    select r.customer_key as real_key, min(r.id::text) as stand_in
    from service_records r, me
    where r.employee_id = me.employee_id and r.customer_key is not null
      and r.performed_on between p_from and p_served_to
    group by r.customer_key
  )
  select s.stand_in,
         r.performed_on,
         coalesce(r.employee_id = me.employee_id, false),
         case when r.employee_id = me.employee_id then r.id end,
         case when r.employee_id = me.employee_id then r.customer_name end
  from service_records r
  join served s on s.real_key = r.customer_key
  cross join me
  where r.company_id = me.company_id
    and r.performed_on between p_from and p_to
  order by r.performed_on, r.id;
$$;

revoke all on function my_customer_visits(date, date, date) from public, anon;
grant execute on function my_customer_visits(date, date, date) to authenticated;
