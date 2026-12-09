-- Texas Ranch Meat: WhatsApp Business inbox and automation.
-- Customer messages arrive through the whatsapp-webhook Edge Function and
-- replies leave through whatsapp-send. Meta credentials live only in
-- Supabase Edge Function secrets, never in this schema or the browser.
create extension if not exists pgcrypto;

create table if not exists public.whatsapp_contacts (
  id uuid primary key default gen_random_uuid(),
  wa_id text not null unique check (wa_id ~ '^[0-9]{11,15}$'),
  profile_name text not null default '',
  phone_e164 text generated always as ('+' || wa_id) stored,
  profile_id uuid references public.profiles(id) on delete set null,
  opted_out boolean not null default false,
  tags text[] not null default '{}',
  notes text not null default '',
  last_inbound_at timestamptz,
  last_outbound_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.whatsapp_conversations (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null unique references public.whatsapp_contacts(id) on delete cascade,
  status text not null default 'open'
    check (status in ('open', 'needs_human', 'closed')),
  automation_enabled boolean not null default true,
  unread_count integer not null default 0 check (unread_count >= 0),
  last_message_at timestamptz,
  last_message_preview text not null default '',
  assigned_to uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.whatsapp_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.whatsapp_conversations(id) on delete cascade,
  contact_id uuid not null references public.whatsapp_contacts(id) on delete cascade,
  whatsapp_message_id text unique,
  direction text not null check (direction in ('inbound', 'outbound')),
  source text not null default 'customer'
    check (source in ('customer', 'admin', 'automation', 'system')),
  message_type text not null default 'text',
  body text not null default '',
  status text not null default 'received'
    check (status in ('received', 'queued', 'sent', 'delivered', 'read', 'failed')),
  error text,
  raw jsonb not null default '{}'::jsonb,
  sent_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.whatsapp_automation_rules (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  match_type text not null default 'contains'
    check (match_type in ('exact', 'contains', 'starts_with', 'fallback')),
  keywords text[] not null default '{}',
  reply text not null,
  action text not null default 'reply'
    check (action in ('reply', 'handoff', 'opt_out', 'opt_in')),
  priority integer not null default 50,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists whatsapp_messages_conversation_created_idx
  on public.whatsapp_messages (conversation_id, created_at desc);
create index if not exists whatsapp_conversations_last_message_idx
  on public.whatsapp_conversations (last_message_at desc nulls last);
create index if not exists whatsapp_contacts_profile_idx
  on public.whatsapp_contacts (profile_id);

create or replace function public.whatsapp_set_updated_at()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists whatsapp_contacts_updated_at on public.whatsapp_contacts;
create trigger whatsapp_contacts_updated_at before update on public.whatsapp_contacts
for each row execute procedure public.whatsapp_set_updated_at();
drop trigger if exists whatsapp_conversations_updated_at on public.whatsapp_conversations;
create trigger whatsapp_conversations_updated_at before update on public.whatsapp_conversations
for each row execute procedure public.whatsapp_set_updated_at();
drop trigger if exists whatsapp_messages_updated_at on public.whatsapp_messages;
create trigger whatsapp_messages_updated_at before update on public.whatsapp_messages
for each row execute procedure public.whatsapp_set_updated_at();
drop trigger if exists whatsapp_rules_updated_at on public.whatsapp_automation_rules;
create trigger whatsapp_rules_updated_at before update on public.whatsapp_automation_rules
for each row execute procedure public.whatsapp_set_updated_at();

insert into public.whatsapp_automation_rules
  (name, match_type, keywords, reply, action, priority) values
('Opt out', 'exact', array['stop','unsubscribe','opt out'],
 'You have been opted out of Texas Ranch Meat WhatsApp updates. Reply START to opt back in.', 'opt_out', 1),
('Opt in', 'exact', array['start','subscribe','opt in'],
 'Welcome back to Texas Ranch Meat on WhatsApp. Reply MENU for prices, ORDER to place an order, or AGENT to talk to our team.', 'opt_in', 2),
('Human handoff', 'contains', array['agent','human','person','call me','representative'],
 'Thanks, {{name}}. A member of the Texas Ranch Meat team will reply here shortly. For urgent help, call us at 949-295-4650.', 'handoff', 3),
('Menu and prices', 'contains', array['menu','price','prices','catalog','catalogue','cuts','goat','chicken'],
 'Here is today''s ranch collection with live prices and stock: https://texasranchmeat.com/#shop' || E'\n' || 'Reply ORDER when you are ready, or AGENT if you want help choosing a cut.', 'reply', 10),
('Place an order', 'contains', array['order','buy','purchase','checkout','basket'],
 'You can place your Sunday delivery order here: https://texasranchmeat.com/#shop' || E'\n' || 'Add your cuts to the basket, confirm your delivery address, and we will message you order updates on WhatsApp.', 'reply', 11),
('Delivery', 'contains', array['delivery','deliver','shipping','sunday','area','zip'],
 'We deliver on Sundays across our Dallas-area service zone. Add your delivery address and ZIP code to your profile at https://texasranchmeat.com/profile/ before checkout so we can confirm your area.', 'reply', 12),
('Order status', 'contains', array['status','tracking','track','where is my'],
 'You can see your latest order and its stage here: https://texasranchmeat.com/orders/' || E'\n' || 'If anything looks wrong, reply AGENT and our team will check it for you.', 'reply', 13),
('Payment', 'contains', array['pay','payment','zelle','venmo','cash','card'],
 'We accept Zelle, Venmo, card, and cash on Sunday. Choose your payment method at checkout; reply AGENT if you need help completing payment.', 'reply', 14),
('Welcome', 'contains', array['hi','hello','hey','namaste'],
 'Hello {{name}}, welcome to Texas Ranch Meat. Reply MENU for today''s cuts and prices, ORDER to place a Sunday delivery order, DELIVERY for delivery details, or AGENT to talk to our team.', 'reply', 20),
('Fallback', 'fallback', array[]::text[],
 'Thanks for messaging Texas Ranch Meat. Reply MENU for prices, ORDER to place an order, DELIVERY for Sunday delivery details, or AGENT to talk to our team.', 'reply', 99)
on conflict (name) do nothing;

alter table public.whatsapp_contacts enable row level security;
alter table public.whatsapp_conversations enable row level security;
alter table public.whatsapp_messages enable row level security;
alter table public.whatsapp_automation_rules enable row level security;

-- Admins read and manage the inbox from the browser. Inserts of messages and
-- all Meta API work happen in Edge Functions with the service role, which
-- bypasses RLS; no browser client can forge a customer message.
drop policy if exists "admins read whatsapp contacts" on public.whatsapp_contacts;
create policy "admins read whatsapp contacts" on public.whatsapp_contacts
  for select to authenticated using (public.is_trm_admin());
drop policy if exists "admins update whatsapp contacts" on public.whatsapp_contacts;
create policy "admins update whatsapp contacts" on public.whatsapp_contacts
  for update to authenticated
  using (public.is_trm_admin()) with check (public.is_trm_admin());

drop policy if exists "admins read whatsapp conversations" on public.whatsapp_conversations;
create policy "admins read whatsapp conversations" on public.whatsapp_conversations
  for select to authenticated using (public.is_trm_admin());
drop policy if exists "admins update whatsapp conversations" on public.whatsapp_conversations;
create policy "admins update whatsapp conversations" on public.whatsapp_conversations
  for update to authenticated
  using (public.is_trm_admin()) with check (public.is_trm_admin());

drop policy if exists "admins read whatsapp messages" on public.whatsapp_messages;
create policy "admins read whatsapp messages" on public.whatsapp_messages
  for select to authenticated using (public.is_trm_admin());

drop policy if exists "admins read whatsapp rules" on public.whatsapp_automation_rules;
create policy "admins read whatsapp rules" on public.whatsapp_automation_rules
  for select to authenticated using (public.is_trm_admin());
drop policy if exists "admins manage whatsapp rules" on public.whatsapp_automation_rules;
create policy "admins manage whatsapp rules" on public.whatsapp_automation_rules
  for insert to authenticated with check (public.is_trm_admin());
drop policy if exists "admins update whatsapp rules" on public.whatsapp_automation_rules;
create policy "admins update whatsapp rules" on public.whatsapp_automation_rules
  for update to authenticated
  using (public.is_trm_admin()) with check (public.is_trm_admin());
drop policy if exists "admins delete whatsapp rules" on public.whatsapp_automation_rules;
create policy "admins delete whatsapp rules" on public.whatsapp_automation_rules
  for delete to authenticated using (public.is_trm_admin());

grant select, update on public.whatsapp_contacts to authenticated;
grant select, update on public.whatsapp_conversations to authenticated;
grant select on public.whatsapp_messages to authenticated;
grant select, insert, update, delete on public.whatsapp_automation_rules to authenticated;

-- Live inbox updates in the admin dashboard (RLS still applies to subscribers).
do $$
begin
  alter publication supabase_realtime add table public.whatsapp_conversations;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.whatsapp_messages;
exception when duplicate_object then null;
end $$;
