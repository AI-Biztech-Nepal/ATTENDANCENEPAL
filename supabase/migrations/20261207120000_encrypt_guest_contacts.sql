-- Encrypt customer contacts ("Database only" item 35 of the owner's list). A guest's phone number and email, typed from a paper
-- feedback form, are no longer kept as readable text.
--
--   * They are encrypted (pgcrypto, pgp_sym_encrypt) with a key kept in Supabase Vault (secret 'customer_contacts_key', made here), and
--     stored in customer_guest_secrets, a table NO ONE can read through the API: it has no policy at all. The key can be read only by
--     the functions below, never by a signed-in user.
--   * customer_feedback_guests.guest_phone / guest_email now hold only a placeholder like '(encrypted 3fa9c2)' (or nothing, when there is
--     none); the six letters are a keyed fingerprint, so the audit log still sees that a contact CHANGED, never what it was. The
--     apps keep writing the real number into those two columns; a trigger encrypts it on the way in, so every writer still works
--     (the apps, front_desk_add_feedback(), a SQL insert). Saving a placeholder back leaves what is stored as it is.
--   * Reading the real contacts goes through customer_feedback_guest_contacts(ids), for admin / HR of the same company only, and it
--     writes the privacy-log line itself, so a view can no longer skip the log by calling the database directly.
--   * guest_history() decrypts inside the database. A guest is still told from another by phone: a keyed hash of the number
--     (HMAC-SHA256 with the same Vault key, so ten-digit numbers cannot be guessed back from it) is kept beside it.
--   * Contacts already saved are encrypted by this file. The audit log already stored only "(hidden)" for them.
--
-- NOT encrypted: the guest's name (it is listed and matched in the app), and nothing about employees.
-- Limits: anyone who can run SQL as the project owner (the SQL editor) can still read the key from Vault and decrypt; the key is not
-- rotated by this file. Do not delete or change the Vault secret: contacts cannot be read back without it.
--
-- Needs Vault (Database > Extensions > supabase_vault; the holiday cron already uses it).
-- Run once, in the Supabase SQL editor, after 20261201220000_private_view_log.sql, 20261203140000_hide_customer_names.sql and
-- 20261206210000_staff_roles.sql. Run it BEFORE putting the new web and phone app live (an old app then shows '(encrypted xxxxxx)' in place
-- of a number, and still saves a form without losing it). Re-runnable. Do not run 20261203140000 afterwards (it puts the old guest_history back).

create extension if not exists pgcrypto;

-- ---- The key (made once; a re-run keeps it).
do $$
begin
  if not exists (select 1 from vault.decrypted_secrets where name = 'customer_contacts_key') then
    perform vault.create_secret(
      encode(gen_random_bytes(32), 'hex'),
      'customer_contacts_key',
      'Encrypts the phone numbers and emails of customers. Never delete or change it: the contacts cannot be read back without it.'
    );
  end if;
end;
$$;

create or replace function guest_contacts_key()
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  k text;
begin
  select decrypted_secret into k from vault.decrypted_secrets where name = 'customer_contacts_key';
  if k is null then
    raise exception 'The key for customer contacts (Vault secret customer_contacts_key) is missing';
  end if;
  return k;
end;
$$;

-- A phone number as a keyed hash of its last ten digits: the same number, however it was typed, gives the same hash.
create or replace function guest_phone_hash(p text)
returns bytea
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  n text := guest_phone_key(p);
begin
  if n is null then
    return null;
  end if;
  return hmac(convert_to(n, 'UTF8'), convert_to(guest_contacts_key() || ':phone', 'UTF8'), 'sha256');
end;
$$;

revoke all on function guest_contacts_key() from public, anon, authenticated;
revoke all on function guest_phone_hash(text) from public, anon, authenticated;

-- ---- Where the encrypted contacts live. RLS on and no policy: nothing can read or write it through the API.
create table if not exists customer_guest_secrets (
  feedback_id uuid primary key references customer_feedback(id) on delete cascade,
  phone_enc bytea,
  phone_hash bytea,
  email_enc bytea,
  email_hash bytea
);
create index if not exists idx_customer_guest_secrets_phone on customer_guest_secrets (phone_hash) where phone_hash is not null;
alter table customer_guest_secrets enable row level security;
revoke all on customer_guest_secrets from anon, authenticated;

-- ---- Every write of a guest row goes through here: the real number is checked (the rules the table had), encrypted, and replaced
-- by '(encrypted xxxxxx)' (a keyed fingerprint: it changes when the contact does). Null clears it. A placeholder keeps what is stored (an
-- old app saving a form back, an edit of the name only).
create or replace function guest_contacts_encrypt()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  k text := guest_contacts_key();
  cur customer_guest_secrets;
  p_enc bytea;
  p_hash bytea;
  e_enc bytea;
  e_hash bytea;
begin
  select * into cur from customer_guest_secrets where feedback_id = new.feedback_id;

  if new.guest_phone is null then
    null;
  elsif new.guest_phone like '(encrypted%' then
    if cur.phone_enc is null then
      raise exception 'new row for relation "customer_feedback_guests" violates check constraint "customer_feedback_guests_phone_check"'
        using errcode = 'check_violation', constraint = 'customer_feedback_guests_phone_check';
    end if;
    p_enc := cur.phone_enc;
    p_hash := cur.phone_hash;
  else
    if char_length(new.guest_phone) > 30 or new.guest_phone !~ '^[0-9+()./ -]+$' or new.guest_phone !~ '[0-9].*[0-9].*[0-9].*[0-9].*[0-9]' then
      raise exception 'new row for relation "customer_feedback_guests" violates check constraint "customer_feedback_guests_phone_check"'
        using errcode = 'check_violation', constraint = 'customer_feedback_guests_phone_check';
    end if;
    p_enc := pgp_sym_encrypt(new.guest_phone, k);
    p_hash := guest_phone_hash(new.guest_phone);
  end if;

  if new.guest_email is null then
    null;
  elsif new.guest_email like '(encrypted%' then
    if cur.email_enc is null then
      raise exception 'new row for relation "customer_feedback_guests" violates check constraint "customer_feedback_guests_email_check"'
        using errcode = 'check_violation', constraint = 'customer_feedback_guests_email_check';
    end if;
    e_enc := cur.email_enc;
    e_hash := cur.email_hash;
  else
    if char_length(new.guest_email) > 120 or new.guest_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
      raise exception 'new row for relation "customer_feedback_guests" violates check constraint "customer_feedback_guests_email_check"'
        using errcode = 'check_violation', constraint = 'customer_feedback_guests_email_check';
    end if;
    e_enc := pgp_sym_encrypt(new.guest_email, k);
    e_hash := hmac(convert_to(lower(btrim(new.guest_email)), 'UTF8'), convert_to(k || ':email', 'UTF8'), 'sha256');
  end if;

  if p_enc is null and e_enc is null then
    delete from customer_guest_secrets where feedback_id = new.feedback_id;
  else
    insert into customer_guest_secrets (feedback_id, phone_enc, phone_hash, email_enc, email_hash)
    values (new.feedback_id, p_enc, p_hash, e_enc, e_hash)
    on conflict (feedback_id) do update
      set phone_enc = excluded.phone_enc, phone_hash = excluded.phone_hash, email_enc = excluded.email_enc, email_hash = excluded.email_hash;
  end if;

  new.guest_phone := case when p_enc is not null then '(encrypted ' || coalesce(substr(encode(p_hash, 'hex'), 1, 6), '000000') || ')' end;
  new.guest_email := case when e_enc is not null then '(encrypted ' || coalesce(substr(encode(e_hash, 'hex'), 1, 6), '000000') || ')' end;
  return new;
end;
$$;

-- Guest details removed on their own: their encrypted contacts go too (a deleted form takes both with it).
create or replace function guest_contacts_forget()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from customer_guest_secrets where feedback_id = old.feedback_id;
  return old;
end;
$$;

revoke all on function guest_contacts_encrypt() from public, anon, authenticated;
revoke all on function guest_contacts_forget() from public, anon, authenticated;

drop trigger if exists trg_guest_contacts_encrypt on customer_feedback_guests;
create trigger trg_guest_contacts_encrypt before insert or update on customer_feedback_guests
  for each row execute function guest_contacts_encrypt();

drop trigger if exists trg_guest_contacts_forget on customer_feedback_guests;
create trigger trg_guest_contacts_forget after delete on customer_feedback_guests
  for each row execute function guest_contacts_forget();

-- ---- Contacts already saved: encrypt them, then blank the readable copy. THIS IS THE STEP THAT REMOVES THE PLAIN NUMBERS.
alter table customer_feedback_guests drop constraint if exists customer_feedback_guests_phone_check;
alter table customer_feedback_guests drop constraint if exists customer_feedback_guests_email_check;
drop index if exists idx_customer_feedback_guests_phone;

do $$
declare
  k text := guest_contacts_key();
begin
  -- The log would otherwise keep a line for every guest row changed here.
  perform set_config('audit.skip', 'on', true);
  alter table customer_feedback_guests disable trigger trg_guest_contacts_encrypt;
  alter table customer_feedback_guests disable trigger trg_touch_record_updated;

  insert into customer_guest_secrets (feedback_id, phone_enc, phone_hash, email_enc, email_hash)
  select g.feedback_id,
         case when g.guest_phone is not null and g.guest_phone not like '(encrypted%' then pgp_sym_encrypt(g.guest_phone, k) end,
         case when g.guest_phone is not null and g.guest_phone not like '(encrypted%' then guest_phone_hash(g.guest_phone) end,
         case when g.guest_email is not null and g.guest_email not like '(encrypted%' then pgp_sym_encrypt(g.guest_email, k) end,
         case when g.guest_email is not null and g.guest_email not like '(encrypted%' then hmac(convert_to(lower(btrim(g.guest_email)), 'UTF8'), convert_to(k || ':email', 'UTF8'), 'sha256') end
  from customer_feedback_guests g
  where (g.guest_phone is not null and g.guest_phone not like '(encrypted%') or (g.guest_email is not null and g.guest_email not like '(encrypted%')
  on conflict (feedback_id) do update
    set phone_enc = coalesce(excluded.phone_enc, customer_guest_secrets.phone_enc),
        phone_hash = coalesce(excluded.phone_hash, customer_guest_secrets.phone_hash),
        email_enc = coalesce(excluded.email_enc, customer_guest_secrets.email_enc),
        email_hash = coalesce(excluded.email_hash, customer_guest_secrets.email_hash);

  update customer_feedback_guests g
  set guest_phone = case when g.guest_phone is not null then '(encrypted ' || coalesce(substr(encode(s.phone_hash, 'hex'), 1, 6), '000000') || ')' end,
      guest_email = case when g.guest_email is not null then '(encrypted ' || coalesce(substr(encode(s.email_hash, 'hex'), 1, 6), '000000') || ')' end
  from customer_guest_secrets s
  where s.feedback_id = g.feedback_id
    and ((g.guest_phone is not null and g.guest_phone not like '(encrypted%') or (g.guest_email is not null and g.guest_email not like '(encrypted%'));

  alter table customer_feedback_guests enable trigger trg_guest_contacts_encrypt;
  alter table customer_feedback_guests enable trigger trg_touch_record_updated;
  perform set_config('audit.skip', 'off', true);
end;
$$;

-- What the table keeps checking now (the phone and email rules themselves are in the trigger above).
alter table customer_feedback_guests add constraint customer_feedback_guests_phone_check
  check (coalesce(guest_phone like '(encrypted %', false)) not valid;
alter table customer_feedback_guests add constraint customer_feedback_guests_email_check
  check (guest_email is null or guest_email like '(encrypted %') not valid;

-- ---- Reading the real contacts: admin / HR of the company, and every read is logged (20261201220000_private_view_log.sql).
create or replace function customer_feedback_guest_contacts(p_ids uuid[])
returns table (feedback_id uuid, guest_phone text, guest_email text)
language plpgsql
volatile
security definer
set search_path = public, extensions
as $$
declare
  co uuid := my_company_id();
  k text;
begin
  if p_ids is null or co is null or not coalesce(is_admin_or_hr(), false) then
    return;
  end if;
  k := guest_contacts_key();
  return query
    select s.feedback_id, pgp_sym_decrypt(s.phone_enc, k), pgp_sym_decrypt(s.email_enc, k)
    from customer_guest_secrets s
    join customer_feedback f on f.id = s.feedback_id
    where s.feedback_id = any (p_ids) and f.company_id = co;
  perform log_contact_view('feedback_forms', p_ids);
end;
$$;

-- ---- A guest's history (as in 20261203140000_hide_customer_names.sql), with the contacts decrypted in here and the phone matched by its hash.
create or replace function guest_history(p_feedback_id uuid default null, p_service_id uuid default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, extensions
as $$
declare
  uid uuid := auth.uid();
  co uuid;
  g_name text;
  g_phone text;
  g_email text;
  g_key text;
  g_hash bytea;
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
    select g.guest_name, pgp_sym_decrypt(s.phone_enc, guest_contacts_key()), pgp_sym_decrypt(s.email_enc, guest_contacts_key()), s.phone_hash
    into g_name, g_phone, g_email, g_hash
    from customer_feedback f
    join customer_feedback_guests g on g.feedback_id = f.id
    left join customer_guest_secrets s on s.feedback_id = f.id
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
  left join customer_guest_secrets s on s.feedback_id = f.id
  left join employees e on e.id = f.employee_id
  where f.company_id = co
    and (
      (g_hash is not null and s.phone_hash = g_hash)
      or (nn is not null and guest_name_key(g.guest_name) = nn and (g_hash is null or s.phone_hash is null))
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

revoke all on function customer_feedback_guest_contacts(uuid[]) from public, anon;
revoke all on function guest_history(uuid, uuid) from public, anon;
grant execute on function customer_feedback_guest_contacts(uuid[]) to authenticated;
grant execute on function guest_history(uuid, uuid) to authenticated;

notify pgrst, 'reload schema';
