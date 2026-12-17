-- Email-verified customer profiles with phone + PIN sign-in.
-- PINs are Supabase Auth passwords (hashed by Auth), never stored in public.profiles.
alter table public.profiles add column if not exists email text;
alter table public.profiles add column if not exists email_verified_at timestamptz;
create unique index if not exists profiles_email_lower_unique on public.profiles (lower(email)) where email is not null;
create index if not exists profiles_phone_lookup on public.profiles(phone);
create or replace function public.handle_new_auth_user()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_phone text;
begin
 v_phone := coalesce(new.phone, nullif(new.raw_user_meta_data->>'phone',''));
 insert into public.profiles(id,phone,email,full_name,address,zip,email_verified_at)
 values(new.id,v_phone,new.email,coalesce(new.raw_user_meta_data->>'full_name',''),coalesce(new.raw_user_meta_data->>'address',''),coalesce(new.raw_user_meta_data->>'zip',''),
   case when new.email_confirmed_at is not null then now() else null end)
 on conflict(id) do update set
   phone=coalesce(excluded.phone,public.profiles.phone), email=excluded.email,
   full_name=coalesce(nullif(excluded.full_name,''),public.profiles.full_name),
   address=coalesce(excluded.address,public.profiles.address), zip=coalesce(excluded.zip,public.profiles.zip),
   email_verified_at=case when new.email_confirmed_at is not null then coalesce(public.profiles.email_verified_at,now()) else null end,
   updated_at=now();
 return new;
end; $$;
drop trigger if exists on_auth_user_created_trm on auth.users;
create trigger on_auth_user_created_trm after insert or update of phone,email,email_confirmed_at,raw_user_meta_data on auth.users
for each row execute function public.handle_new_auth_user();
create or replace function public.prevent_trm_identity_change()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
 if old.phone is distinct from new.phone then raise exception 'Phone changes require account recovery.'; end if;
 if old.email is distinct from new.email then raise exception 'Email changes require verified account recovery.'; end if;
 if old.email_verified_at is distinct from new.email_verified_at then raise exception 'Email verification is managed by authentication.'; end if;
 return new;
end; $$;
drop trigger if exists trm_profile_identity_immutable on public.profiles;
-- Only the Auth trigger may write identity columns. Customers can edit profile details only.
revoke update on public.profiles from authenticated;
grant update(full_name,address,zip,address_lat,address_lon,address_match,address_verified_at,updated_at) on public.profiles to authenticated;
create table if not exists public.phone_pin_login_limits(
 identity_hash text primary key, attempts integer not null default 0,
 window_started_at timestamptz not null default now(), blocked_until timestamptz
);
alter table public.phone_pin_login_limits enable row level security;
revoke all on public.phone_pin_login_limits from anon,authenticated;
create or replace function public.consume_phone_pin_attempt(p_phone text,p_ip text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare v_hash text; v_row public.phone_pin_login_limits%rowtype;
begin
 v_hash:=encode(digest(coalesce(p_phone,'')||':'||coalesce(p_ip,''),'sha256'),'hex');
 insert into public.phone_pin_login_limits(identity_hash) values(v_hash) on conflict(identity_hash) do nothing;
 select * into v_row from public.phone_pin_login_limits where identity_hash=v_hash for update;
 if v_row.blocked_until is not null and v_row.blocked_until>now() then return false; end if;
 if v_row.window_started_at<now()-interval '15 minutes' then
  update public.phone_pin_login_limits set attempts=1,window_started_at=now(),blocked_until=null where identity_hash=v_hash; return true;
 end if;
 if v_row.attempts>=5 then
  update public.phone_pin_login_limits set blocked_until=now()+interval '15 minutes' where identity_hash=v_hash; return false;
 end if;
 update public.phone_pin_login_limits set attempts=attempts+1 where identity_hash=v_hash; return true;
end; $$;
revoke all on function public.consume_phone_pin_attempt(text,text) from public,anon,authenticated;
grant execute on function public.consume_phone_pin_attempt(text,text) to service_role;

-- Even if a client bypasses the storefront UI, unverified profiles cannot place orders.
create or replace function public.require_verified_trm_email_for_order()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
 if not exists(select 1 from public.profiles p where p.id=new.customer_id and p.email_verified_at is not null) then
  raise exception 'Verify the email address on your customer profile before placing an order.';
 end if;
 return new;
end; $$;
drop trigger if exists trm_order_requires_verified_email on public.orders;
create trigger trm_order_requires_verified_email before insert on public.orders
for each row execute function public.require_verified_trm_email_for_order();
