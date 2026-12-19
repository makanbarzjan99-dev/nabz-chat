-- ============================================================================
-- Nabz Chat (نبض چت) - Supabase Database Schema, RLS Policies & Realtime Setup
-- ============================================================================
-- Run this entire script in your Supabase project's SQL Editor.
-- Also make sure in Authentication -> Providers -> Email:
--   Disable "Confirm email" so username-only signup works immediately.
-- ============================================================================

-- 1. Extensions
create extension if not exists pgcrypto;

-- 2. Profiles Table
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique,
  display_name text not null,
  avatar_type text not null default 'initials' check (avatar_type in ('initials', 'preset', 'custom')),
  avatar_value text not null default '',
  avatar_color text not null default '#6366f1',
  is_online boolean not null default false,
  last_seen timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_profiles_username_lower on public.profiles (lower(username));

-- 3. Contacts Table (Private Friend / Connection Requests)
create table if not exists public.contacts (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles(id) on delete cascade,
  addressee_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint contacts_no_self check (requester_id <> addressee_id)
);

-- Prevent duplicate contact pairs regardless of direction
create unique index if not exists idx_contacts_unique_pair
  on public.contacts (least(requester_id, addressee_id), greatest(requester_id, addressee_id));

create index if not exists idx_contacts_requester on public.contacts (requester_id);
create index if not exists idx_contacts_addressee on public.contacts (addressee_id);

-- 4. Messages Table (1-to-1 Private Chat)
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles(id) on delete cascade,
  receiver_id uuid not null references public.profiles(id) on delete cascade,
  content text not null check (char_length(trim(content)) > 0),
  is_read boolean not null default false,
  created_at timestamptz not null default now(),
  constraint messages_no_self check (sender_id <> receiver_id)
);

create index if not exists idx_messages_pair_time
  on public.messages (least(sender_id, receiver_id), greatest(sender_id, receiver_id), created_at desc);

create index if not exists idx_messages_receiver_unread
  on public.messages (receiver_id, is_read) where is_read = false;

-- 5. Call Signals Table (WebRTC Signaling & Call Events)
create table if not exists public.call_signals (
  id uuid primary key default gen_random_uuid(),
  call_id uuid not null,
  caller_id uuid not null references public.profiles(id) on delete cascade,
  callee_id uuid not null references public.profiles(id) on delete cascade,
  call_type text not null default 'audio' check (call_type in ('audio', 'video')),
  signal_type text not null check (signal_type in ('offer', 'answer', 'ice-candidate', 'reject', 'end', 'busy')),
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint call_signals_no_self check (caller_id <> callee_id)
);

create index if not exists idx_call_signals_callee_time
  on public.call_signals (callee_id, created_at desc);

create index if not exists idx_call_signals_call_id
  on public.call_signals (call_id);

-- 6. Helper Functions
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists trg_contacts_updated_at on public.contacts;
create trigger trg_contacts_updated_at
  before update on public.contacts
  for each row execute function public.set_updated_at();

-- Helper: Check if two users are accepted contacts
create or replace function public.are_accepted_contacts(user_a uuid, user_b uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.contacts c
    where c.status = 'accepted'
      and (
        (c.requester_id = user_a and c.addressee_id = user_b)
        or
        (c.requester_id = user_b and c.addressee_id = user_a)
      )
  );
$$;

-- Helper: Check if two users have any contact relationship (pending or accepted)
create or replace function public.has_contact_link(user_a uuid, user_b uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.contacts c
    where c.status in ('pending', 'accepted')
      and (
        (c.requester_id = user_a and c.addressee_id = user_b)
        or
        (c.requester_id = user_b and c.addressee_id = user_a)
      )
  );
$$;

-- Exact-Match User Lookup RPC (Prevents public user list scraping)
create or replace function public.find_user_by_username(p_username text)
returns table (
  id uuid,
  username text,
  display_name text,
  avatar_type text,
  avatar_value text,
  avatar_color text
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  if p_username is null or char_length(trim(p_username)) < 2 then
    return;
  end if;

  return query
  select
    p.id,
    p.username,
    p.display_name,
    p.avatar_type,
    p.avatar_value,
    p.avatar_color
  from public.profiles p
  where lower(p.username) = lower(trim(p_username))
    and p.id <> auth.uid()
  limit 1;
end;
$$;

grant execute on function public.find_user_by_username(text) to authenticated;

-- 7. Row Level Security (RLS)
alter table public.profiles enable row level security;
alter table public.contacts enable row level security;
alter table public.messages enable row level security;
alter table public.call_signals enable row level security;

-- Profiles RLS: ONLY self + linked contacts can be viewed (NO public directory)
drop policy if exists "profiles_select_self_or_contact" on public.profiles;
create policy "profiles_select_self_or_contact"
  on public.profiles
  for select
  to authenticated
  using (
    auth.uid() = id
    or public.has_contact_link(auth.uid(), id)
  );

drop policy if exists "profiles_insert_self" on public.profiles;
create policy "profiles_insert_self"
  on public.profiles
  for insert
  to authenticated
  with check (auth.uid() = id);

drop policy if exists "profiles_update_self" on public.profiles;
create policy "profiles_update_self"
  on public.profiles
  for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- Contacts RLS
drop policy if exists "contacts_select_own" on public.contacts;
create policy "contacts_select_own"
  on public.contacts
  for select
  to authenticated
  using (auth.uid() = requester_id or auth.uid() = addressee_id);

drop policy if exists "contacts_insert_requester" on public.contacts;
create policy "contacts_insert_requester"
  on public.contacts
  for insert
  to authenticated
  with check (
    auth.uid() = requester_id
    and requester_id <> addressee_id
    and status = 'pending'
  );

drop policy if exists "contacts_update_addressee" on public.contacts;
create policy "contacts_update_addressee"
  on public.contacts
  for update
  to authenticated
  using (auth.uid() = addressee_id)
  with check (auth.uid() = addressee_id and status in ('accepted', 'rejected'));

drop policy if exists "contacts_delete_participants" on public.contacts;
create policy "contacts_delete_participants"
  on public.contacts
  for delete
  to authenticated
  using (auth.uid() = requester_id or auth.uid() = addressee_id);

-- Messages RLS: Strictly 1-to-1 between accepted contacts
drop policy if exists "messages_select_participants" on public.messages;
create policy "messages_select_participants"
  on public.messages
  for select
  to authenticated
  using (auth.uid() = sender_id or auth.uid() = receiver_id);

drop policy if exists "messages_insert_accepted_contacts" on public.messages;
create policy "messages_insert_accepted_contacts"
  on public.messages
  for insert
  to authenticated
  with check (
    auth.uid() = sender_id
    and public.are_accepted_contacts(sender_id, receiver_id)
  );

drop policy if exists "messages_update_read_by_receiver" on public.messages;
create policy "messages_update_read_by_receiver"
  on public.messages
  for update
  to authenticated
  using (auth.uid() = receiver_id)
  with check (auth.uid() = receiver_id);

-- Call Signals RLS: Strictly between accepted contacts
drop policy if exists "call_signals_select_participants" on public.call_signals;
create policy "call_signals_select_participants"
  on public.call_signals
  for select
  to authenticated
  using (auth.uid() = caller_id or auth.uid() = callee_id);

drop policy if exists "call_signals_insert_accepted_contacts" on public.call_signals;
create policy "call_signals_insert_accepted_contacts"
  on public.call_signals
  for insert
  to authenticated
  with check (
    auth.uid() = caller_id
    and public.are_accepted_contacts(caller_id, callee_id)
  );

drop policy if exists "call_signals_delete_participants" on public.call_signals;
create policy "call_signals_delete_participants"
  on public.call_signals
  for delete
  to authenticated
  using (auth.uid() = caller_id or auth.uid() = callee_id);

-- 8. Enable Supabase Realtime on Tables
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'profiles'
  ) then
    alter publication supabase_realtime add table public.profiles;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'contacts'
  ) then
    alter publication supabase_realtime add table public.contacts;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'
  ) then
    alter publication supabase_realtime add table public.messages;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'call_signals'
  ) then
    alter publication supabase_realtime add table public.call_signals;
  end if;
end;
$$;

-- 9. Optional Storage Bucket for Custom Avatars
insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true)
on conflict (id) do nothing;

drop policy if exists "avatars_public_read" on storage.objects;
create policy "avatars_public_read"
  on storage.objects
  for select
  using (bucket_id = 'avatars');

drop policy if exists "avatars_authenticated_upload" on storage.objects;
create policy "avatars_authenticated_upload"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "avatars_authenticated_update" on storage.objects;
create policy "avatars_authenticated_update"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "avatars_authenticated_delete" on storage.objects;
create policy "avatars_authenticated_delete"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
