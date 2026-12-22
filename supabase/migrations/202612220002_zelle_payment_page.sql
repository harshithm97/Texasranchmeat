-- Zelle payment details managed by administrators.
create table if not exists public.payment_settings (
  id text primary key default 'default' check (id = 'default'),
  zelle_link text,
  zelle_qr_path text,
  updated_at timestamptz not null default now()
);
alter table public.payment_settings enable row level security;
drop policy if exists "Public can read payment settings" on public.payment_settings;
create policy "Public can read payment settings" on public.payment_settings
  for select to anon, authenticated using (true);
drop policy if exists "Admins manage payment settings" on public.payment_settings;
create policy "Admins manage payment settings" on public.payment_settings
  for all to authenticated
  using (exists(select 1 from public.admin_users a where a.user_id=auth.uid()))
  with check (exists(select 1 from public.admin_users a where a.user_id=auth.uid()));
insert into public.payment_settings(id) values('default') on conflict(id) do nothing;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('payment-assets','payment-assets',true,5242880,array['image/png','image/jpeg','image/webp'])
on conflict(id) do update set public=true,file_size_limit=5242880,allowed_mime_types=array['image/png','image/jpeg','image/webp'];

drop policy if exists "Public can view payment assets" on storage.objects;
create policy "Public can view payment assets" on storage.objects
 for select to anon,authenticated using (bucket_id='payment-assets');
drop policy if exists "Admins upload payment assets" on storage.objects;
create policy "Admins upload payment assets" on storage.objects
 for insert to authenticated with check (
  bucket_id='payment-assets' and exists(select 1 from public.admin_users a where a.user_id=auth.uid())
);
drop policy if exists "Admins update payment assets" on storage.objects;
create policy "Admins update payment assets" on storage.objects
 for update to authenticated using (
  bucket_id='payment-assets' and exists(select 1 from public.admin_users a where a.user_id=auth.uid())
 ) with check (
  bucket_id='payment-assets' and exists(select 1 from public.admin_users a where a.user_id=auth.uid())
);
drop policy if exists "Admins delete payment assets" on storage.objects;
create policy "Admins delete payment assets" on storage.objects
 for delete to authenticated using (
  bucket_id='payment-assets' and exists(select 1 from public.admin_users a where a.user_id=auth.uid())
);
