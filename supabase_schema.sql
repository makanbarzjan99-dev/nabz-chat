-- ============================================================================
-- Nabz Chat v2 (نبض چت) - Supabase Schema, RLS, RPC, Storage & Realtime
-- ============================================================================
-- Run this entire script in Supabase SQL Editor (safe for fresh install & v1 upgrade).
-- Also in Authentication -> Providers -> Email:
--   Disable "Confirm email" so username-only signup works immediately.
-- ============================================================================

create extension if not exists pgcrypto;

-- 1. Profiles Table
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

-- 2. Contacts Table (Private Friend / Connection Requests)
create table if not exists public.contacts (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles(id) on delete cascade,
  addressee_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint contacts_no_self check (requester_id <> addressee_id)
);

create unique index if not exists idx_contacts_unique_pair
  on public.contacts (least(requester_id, addressee_id), greatest(requester_id, addressee_id));

create index if not exists idx_contacts_requester on public.contacts (requester_id);
create index if not exists idx_contacts_addressee on public.contacts (addressee_id);

-- 3. Private Groups & Group Members
create table if not exists public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) >= 2),
  avatar_color text not null default '#6366f1',
  created_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.group_members (
  group_id uuid not null references public.groups(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'member' check (role in ('admin', 'member')),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create index if not exists idx_group_members_user on public.group_members (user_id);

-- 4. Messages Table (1-to-1, Saved Messages, Private Groups, Media/Voice, Reply/Edit/Delete/Reactions)
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles(id) on delete cascade,
  receiver_id uuid references public.profiles(id) on delete cascade,
  group_id uuid references public.groups(id) on delete cascade,
  content text not null default '',
  message_type text not null default 'text' check (message_type in ('text', 'image', 'file', 'voice')),
  media_url text,
  media_name text,
  media_size integer,
  reply_to_id uuid references public.messages(id) on delete set null,
  edited_at timestamptz,
  is_deleted boolean not null default false,
  reactions jsonb not null default '{}'::jsonb,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

-- Safe upgrade migrations if upgrading from v1
alter table public.messages drop constraint if exists messages_no_self;
alter table public.messages drop constraint if exists messages_content_check;
alter table public.messages alter column receiver_id drop not null;
alter table public.messages add column if not exists group_id uuid references public.groups(id) on delete cascade;
alter table public.messages add column if not exists message_type text not null default 'text';
alter table public.messages add column if not exists media_url text;
alter table public.messages add column if not exists media_name text;
alter table public.messages add column if not exists media_size integer;
alter table public.messages add column if not exists reply_to_id uuid references public.messages(id) on delete set null;
alter table public.messages add column if not exists edited_at timestamptz;
alter table public.messages add column if not exists is_deleted boolean not null default false;
alter table public.messages add column if not exists reactions jsonb not null default '{}'::jsonb;

create index if not exists idx_messages_pair_time
  on public.messages (least(sender_id, receiver_id), greatest(sender_id, receiver_id), created_at desc)
  where group_id is null;

create index if not exists idx_messages_group_time
  on public.messages (group_id, created_at desc)
  where group_id is not null;

create index if not exists idx_messages_receiver_unread
  on public.messages (receiver_id, is_read) where is_read = false and group_id is null;

-- 5. Call Signals Table (WebRTC Signaling)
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

create index if not exists idx_call_signals_callee_time on public.call_signals (callee_id, created_at desc);
create index if not exists idx_call_signals_call_id on public.call_signals (call_id);

-- 6. Helper Functions & Triggers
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

drop trigger if exists trg_groups_updated_at on public.groups;
create trigger trg_groups_updated_at
  before update on public.groups
  for each row execute function public.set_updated_at();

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

create or replace function public.is_group_member(p_group_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.group_members gm
    where gm.group_id = p_group_id
      and gm.user_id = p_user_id
  );
$$;

create or replace function public.is_group_admin(p_group_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.group_members gm
    where gm.group_id = p_group_id
      and gm.user_id = p_user_id
      and gm.role = 'admin'
  );
$$;

create or replace function public.shares_group_with(user_a uuid, user_b uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.group_members g1
    join public.group_members g2 on g1.group_id = g2.group_id
    where g1.user_id = user_a
      and g2.user_id = user_b
  );
$$;

-- Exact-Match User Lookup RPC (Prevents public user directory scraping)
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

-- Atomic Emoji Reaction Toggle RPC
create or replace function public.toggle_message_reaction(p_message_id uuid, p_emoji text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_msg public.messages%rowtype;
  v_reactions jsonb;
  v_users jsonb;
  v_uid_text text;
  v_new_users jsonb;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  select * into v_msg from public.messages where id = p_message_id;
  if not found then
    raise exception 'Message not found';
  end if;

  if not (
    v_msg.sender_id = v_uid
    or v_msg.receiver_id = v_uid
    or (v_msg.group_id is not null and public.is_group_member(v_msg.group_id, v_uid))
  ) then
    raise exception 'Permission denied';
  end if;

  v_uid_text := v_uid::text;
  v_reactions := coalesce(v_msg.reactions, '{}'::jsonb);
  v_users := coalesce(v_reactions -> p_emoji, '[]'::jsonb);

  if v_users @> to_jsonb(v_uid_text) then
    select coalesce(jsonb_agg(elem), '[]'::jsonb)
    into v_new_users
    from jsonb_array_elements(v_users) elem
    where elem <> to_jsonb(v_uid_text);
  else
    v_new_users := v_users || to_jsonb(v_uid_text);
  end if;

  if jsonb_array_length(v_new_users) = 0 then
    v_reactions := v_reactions - p_emoji;
  else
    v_reactions := jsonb_set(v_reactions, array[p_emoji], v_new_users, true);
  end if;

  update public.messages
  set reactions = v_reactions
  where id = p_message_id;

  return v_reactions;
end;
$$;

grant execute on function public.toggle_message_reaction(uuid, text) to authenticated;

-- 7. Row Level Security (RLS)
alter table public.profiles enable row level security;
alter table public.contacts enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.messages enable row level security;
alter table public.call_signals enable row level security;

-- Profiles RLS: ONLY self + linked contacts + shared private group members
drop policy if exists "profiles_select_self_or_contact" on public.profiles;
create policy "profiles_select_self_or_contact"
  on public.profiles
  for select
  to authenticated
  using (
    auth.uid() = id
    or public.has_contact_link(auth.uid(), id)
    or public.shares_group_with(auth.uid(), id)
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

-- Groups RLS
drop policy if exists "groups_select_member" on public.groups;
create policy "groups_select_member"
  on public.groups
  for select
  to authenticated
  using (
    created_by = auth.uid()
    or public.is_group_member(id, auth.uid())
  );

drop policy if exists "groups_insert_authenticated" on public.groups;
create policy "groups_insert_authenticated"
  on public.groups
  for insert
  to authenticated
  with check (created_by = auth.uid());

drop policy if exists "groups_update_admin" on public.groups;
create policy "groups_update_admin"
  on public.groups
  for update
  to authenticated
  using (created_by = auth.uid() or public.is_group_admin(id, auth.uid()));

drop policy if exists "groups_delete_admin" on public.groups;
create policy "groups_delete_admin"
  on public.groups
  for delete
  to authenticated
  using (created_by = auth.uid() or public.is_group_admin(id, auth.uid()));

-- Group Members RLS
drop policy if exists "group_members_select_member" on public.group_members;
create policy "group_members_select_member"
  on public.group_members
  for select
  to authenticated
  using (public.is_group_member(group_id, auth.uid()));

drop policy if exists "group_members_insert_admin_or_creator" on public.group_members;
create policy "group_members_insert_admin_or_creator"
  on public.group_members
  for insert
  to authenticated
  with check (
    (
      user_id = auth.uid()
      and exists (select 1 from public.groups g where g.id = group_id and g.created_by = auth.uid())
    )
    or (
      (
        public.is_group_admin(group_id, auth.uid())
        or exists (select 1 from public.groups g where g.id = group_id and g.created_by = auth.uid())
      )
      and public.are_accepted_contacts(auth.uid(), user_id)
    )
  );

drop policy if exists "group_members_delete_self_or_admin" on public.group_members;
create policy "group_members_delete_self_or_admin"
  on public.group_members
  for delete
  to authenticated
  using (
    user_id = auth.uid()
    or public.is_group_admin(group_id, auth.uid())
  );

-- Messages RLS: Saved Messages + 1-to-1 Accepted Contacts + Private Groups
drop policy if exists "messages_select_participants" on public.messages;
create policy "messages_select_participants"
  on public.messages
  for select
  to authenticated
  using (
    auth.uid() = sender_id
    or auth.uid() = receiver_id
    or (group_id is not null and public.is_group_member(group_id, auth.uid()))
  );

drop policy if exists "messages_insert_accepted_contacts" on public.messages;
create policy "messages_insert_accepted_contacts"
  on public.messages
  for insert
  to authenticated
  with check (
    auth.uid() = sender_id
    and (
      (group_id is null and receiver_id = auth.uid())
      or (group_id is null and receiver_id is not null and public.are_accepted_contacts(sender_id, receiver_id))
      or (group_id is not null and receiver_id is null and public.is_group_member(group_id, auth.uid()))
    )
  );

drop policy if exists "messages_update_read_by_receiver" on public.messages;
drop policy if exists "messages_update_participants" on public.messages;
create policy "messages_update_participants"
  on public.messages
  for update
  to authenticated
  using (
    auth.uid() = sender_id
    or auth.uid() = receiver_id
    or (group_id is not null and public.is_group_member(group_id, auth.uid()))
  )
  with check (
    auth.uid() = sender_id
    or auth.uid() = receiver_id
    or (group_id is not null and public.is_group_member(group_id, auth.uid()))
  );

-- Call Signals RLS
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

-- 8. Enable Supabase Realtime on All Tables
do $$
declare
  tbl text;
begin
  foreach tbl in array array['profiles', 'contacts', 'groups', 'group_members', 'messages', 'call_signals']
  loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
end;
$$;

-- 9. Storage Buckets (avatars + chat-media)
insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true), ('chat-media', 'chat-media', true)
on conflict (id) do nothing;

drop policy if exists "avatars_public_read" on storage.objects;
create policy "avatars_public_read"
  on storage.objects for select
  using (bucket_id in ('avatars', 'chat-media'));

drop policy if exists "avatars_authenticated_upload" on storage.objects;
create policy "avatars_authenticated_upload"
  on storage.objects for insert to authenticated
  with check (
    bucket_id in ('avatars', 'chat-media')
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "avatars_authenticated_update" on storage.objects;
create policy "avatars_authenticated_update"
  on storage.objects for update to authenticated
  using (
    bucket_id in ('avatars', 'chat-media')
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "avatars_authenticated_delete" on storage.objects;
create policy "avatars_authenticated_delete"
  on storage.objects for delete to authenticated
  using (
    bucket_id in ('avatars', 'chat-media')
    and (storage.foldername(name))[1] = auth.uid()::text
  );
