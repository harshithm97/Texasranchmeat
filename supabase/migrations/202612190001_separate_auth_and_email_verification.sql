-- Separate Supabase authentication from Texas Ranch Meat's order-eligibility email verification.
-- Existing non-null profile.email_verified_at values are preserved.
create table if not exists public.email_verification_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);
create index if not exists email_verification_tokens_user_created
  on public.email_verification_tokens(user_id, created_at desc);
alter table public.email_verification_tokens enable row level security;
revoke all on public.email_verification_tokens from public, anon, authenticated;
grant all on public.email_verification_tokens to service_role;

-- Auth confirmation is deliberately NOT copied into the application's verification timestamp.
create or replace function public.handle_new_auth_user()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_phone text;
begin
 v_phone := coalesce(new.phone, nullif(new.raw_user_meta_data->>'phone',''));
 insert into public.profiles(id,phone,email,full_name,address,zip,email_verified_at)
 values(new.id,v_phone,new.email,coalesce(new.raw_user_meta_data->>'full_name',''),
        coalesce(new.raw_user_meta_data->>'address',''),coalesce(new.raw_user_meta_data->>'zip',''),null)
 on conflict(id) do update set
   phone=coalesce(excluded.phone,public.profiles.phone),
   email=coalesce(excluded.email,public.profiles.email),
   full_name=coalesce(nullif(excluded.full_name,''),public.profiles.full_name),
   address=coalesce(nullif(excluded.address,''),public.profiles.address),
   zip=coalesce(nullif(excluded.zip,''),public.profiles.zip),
   email_verified_at=case when new.email is distinct from old.email then null else public.profiles.email_verified_at end,
   updated_at=now();
 return new;
end; $$;
drop trigger if exists on_auth_user_created_trm on auth.users;
create trigger on_auth_user_created_trm
after insert or update of phone,email,email_confirmed_at,raw_user_meta_data on auth.users
for each row execute function public.handle_new_auth_user();

-- Verification is written only by the service-role Edge Function after a valid one-time token.
create or replace function public.complete_trm_email_verification(p_user_id uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
 update public.profiles set email_verified_at=coalesce(email_verified_at,now()), updated_at=now()
 where id=p_user_id;
 return found;
end; $$;
revoke all on function public.complete_trm_email_verification(uuid) from public, anon, authenticated;
grant execute on function public.complete_trm_email_verification(uuid) to service_role;

-- Keep the existing order INSERT trigger as the final enforcement boundary.
