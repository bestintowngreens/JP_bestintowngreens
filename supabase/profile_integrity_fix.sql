-- ============================================================
-- Profile fixes: name and phone captured at signup, one phone and one
-- email per account, and customers can edit their own name and phone.
-- Run the STEP 1 checks first. If they return rows, fix those duplicates
-- before running the rest.
-- ============================================================

-- STEP 1: duplicates (should return no rows)
select phone, count(*) from public.profiles where phone is not null and phone <> '' group by phone having count(*) > 1;
select lower(email), count(*) from public.profiles where email is not null and email <> '' group by lower(email) having count(*) > 1;

-- STEP 2: columns the app reads and writes
alter table public.profiles
  add column if not exists email text,
  add column if not exists gender text,
  add column if not exists date_of_birth date,
  add column if not exists customer_code text,
  add column if not exists requested_profile_fields text[] not null default '{}';

-- STEP 3: uniqueness: one phone per account, one email per account
create unique index if not exists profiles_phone_unique
  on public.profiles(phone) where phone is not null and phone <> '';
create unique index if not exists profiles_email_unique
  on public.profiles(lower(email)) where email is not null and email <> '';

-- STEP 4: new signups copy name, phone and email from the signup form
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_name  text := nullif(trim(coalesce(new.raw_user_meta_data->>'full_name', '')), '');
  v_phone text := nullif(trim(coalesce(new.raw_user_meta_data->>'phone', new.phone, '')), '');
begin
  insert into public.profiles (id, full_name, phone, email, role)
  values (new.id, v_name, v_phone, new.email, 'customer')
  on conflict (id) do update set
    full_name = coalesce(public.profiles.full_name, excluded.full_name),
    phone     = coalesce(public.profiles.phone, excluded.phone),
    email     = coalesce(public.profiles.email, excluded.email);
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- STEP 5: fill in what already exists for accounts created before this fix
insert into public.profiles (id, full_name, phone, email, role)
select u.id,
       nullif(trim(coalesce(u.raw_user_meta_data->>'full_name', '')), ''),
       nullif(trim(coalesce(u.raw_user_meta_data->>'phone', u.phone, '')), ''),
       u.email,
       'customer'
from auth.users u
where not exists (select 1 from public.profiles p where p.id = u.id)
on conflict (id) do nothing;

update public.profiles p
set full_name = nullif(trim(coalesce(u.raw_user_meta_data->>'full_name', '')), '')
from auth.users u
where u.id = p.id and (p.full_name is null or trim(p.full_name) = '');

update public.profiles p
set email = u.email
from auth.users u
where u.id = p.id and (p.email is null or p.email = '');

-- STEP 6: customers may edit their own name, phone, email and gender
-- (role and other columns stay protected by row-level security)
grant update (full_name, phone, email, gender, requested_profile_fields) on public.profiles to authenticated;
