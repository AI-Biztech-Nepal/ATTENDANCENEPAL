-- No booking import. The owner's documents say there is no booking system, and that customer names and phone numbers are never
-- imported from a booking file. Rebooking is counted from the Service log, where a customer is only a reference number.
--
--   * Names and phone numbers already imported are ERASED, and each customer on an imported booking gets a random code in place
--     of the one made from their phone number or name. THIS CANNOT BE UNDONE. The bookings stay, so the rebooking figures of
--     imported months do not change. Copies of those names in the audit log and the privacy log are erased too.
--   * No app can import any more, and a booking can never hold a name or phone number again, however it is written.
--   * An employee's rebooking counts the Service log too, from the day after the company's last imported booking.
-- Names and phone numbers typed from paper feedback forms are not touched: the documents ask for those.
--
-- Run once, in the Supabase SQL editor, after every file before it, and put the web and phone app that go with it live first.
-- Re-runnable.

do $$
begin
  -- The log would otherwise keep every old name as the "from" of a change.
  perform set_config('audit.skip', 'on', true);

  -- One code for each customer of each company, the same on all their rows. Nothing about the person goes into it.
  with codes as materialized (
    select company_id, customer_key as old_key, 'x:' || replace(gen_random_uuid()::text, '-', '') as new_key
    from service_records
    where customer_key is not null and customer_key not like 'x:%'
    group by company_id, customer_key
  )
  update service_records s set customer_key = c.new_key
  from codes c
  where s.company_id is not distinct from c.company_id and s.customer_key = c.old_key;

  -- row_key said which customer a row was for, in the same words.
  update service_records set customer_name = null, customer_phone = null, row_key = id::text
  where customer_name is not null or customer_phone is not null or row_key <> id::text;

  if to_regclass('public.audit_log') is not null then
    update audit_log set changes = changes - 'customer_name' - 'customer_phone' - 'customer_key' - 'row_key'
    where table_name = 'service_records' and changes ?| array['customer_name', 'customer_phone', 'customer_key', 'row_key'];
  end if;

  -- A history opened from a booking was logged with the guest's name. Who looked, and when, stays.
  if to_regclass('public.private_view_log') is not null then
    update private_view_log l set detail = null
    where l.source = 'guest_history' and l.detail is not null
      and exists (select 1 from service_records s where s.id = any (l.record_ids));
  end if;

  perform set_config('audit.skip', 'off', true);
end;
$$;

alter table service_records drop constraint if exists service_records_no_personal_details;
alter table service_records add constraint service_records_no_personal_details
  check (customer_name is null and customer_phone is null and (customer_key is null or customer_key like 'x:%'));

-- Older app versions still have the Import screen.
create or replace function refuse_booking_import()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- Anyone signed in to an app. The SQL editor and the server are not signed in.
  if auth.uid() is not null then
    raise exception 'Booking files are no longer imported. Rebooking is counted from the Service log. Update the app.';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_no_import on service_imports;
create trigger trg_no_import before insert on service_imports
  for each row execute function refuse_booking_import();
drop trigger if exists trg_no_import on service_records;
create trigger trg_no_import before insert on service_records
  for each row execute function refuse_booking_import();

-- ---------------------------------------------------------------------------
-- An employee's visits, for their rebooking (admin-web/lib/rebookingVisits.ts follows the same rule for Admin and HR)
-- ---------------------------------------------------------------------------

-- The returned columns changed, which "create or replace" cannot do.
drop function if exists my_customer_visits(date, date, date);

-- Every visit, to anyone in the company, between p_from and p_to, by the customers the signed-in employee served between
-- p_from and p_served_to. customer_key is a stand-in (the id of one of the employee's own visits by that customer) and `mine`
-- says whether a visit was theirs; who did the others is never said. For their own visits in the Service log it also gives the
-- customer's reference number.
create function my_customer_visits(p_from date, p_served_to date, p_to date)
returns table (customer_key text, performed_on date, mine boolean, id uuid, customer_ref text)
language sql
stable
security definer
set search_path = public
as $$
  with me as (select employee_id, company_id from profiles where id = auth.uid()),
  imported as (
    select max(r.performed_on) as last_day from service_records r, me where r.company_id = me.company_id
  ),
  visits as (
    -- Bookings imported before the import was removed.
    select r.id, r.employee_id, r.performed_on, r.customer_key as real_key, null::text as ref
    from service_records r, me
    where r.company_id = me.company_id and r.customer_key is not null
    union all
    -- The Service log, from the day after the last imported booking, so that no visit is counted twice.
    select k.id, k.employee_id, k.session_date, 's:' || k.customer_ref, k.customer_ref
    from kpi_sessions k, me, imported i
    where k.company_id = me.company_id and (i.last_day is null or k.session_date > i.last_day)
  ),
  served as (
    -- The same stand-in on every call, so the app can read the result in pages.
    select v.real_key, min(v.id::text) as stand_in
    from visits v, me
    where v.employee_id = me.employee_id and v.performed_on between p_from and p_served_to
    group by v.real_key
  )
  select s.stand_in,
         v.performed_on,
         coalesce(v.employee_id = me.employee_id, false),
         case when v.employee_id = me.employee_id then v.id end,
         case when v.employee_id = me.employee_id then v.ref end
  from visits v
  join served s on s.real_key = v.real_key
  cross join me
  where v.performed_on between p_from and p_to
  order by v.performed_on, v.id;
$$;

revoke all on function my_customer_visits(date, date, date) from public, anon;
grant execute on function my_customer_visits(date, date, date) to authenticated;
