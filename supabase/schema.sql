-- Plutilya Cloud Sync Schema & Row-Level Security (Supabase / Postgres)
-- For a new project, run this in the Supabase SQL Editor, then apply supabase/migrations in order.

create extension if not exists "pgcrypto";

-- 1. Public/Private User Profiles (@username, QR, phone, bio, Trust Score)
create table if not exists public.profiles (
  id             uuid primary key references auth.users(id) on delete cascade,
  username       text unique not null check (username ~ '^[a-z0-9_]{3,20}$'),
  display_name   text not null default '',
  phone_number   text,
  payment_qr_uri text,
  avatar_url     text,
  bio            text,
  is_public      boolean not null default true,
  trust_score    integer not null default 0,
  updated_at     timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "profiles_select_public_or_self"
  on public.profiles for select
  to authenticated
  using (auth.uid() = id or is_public = true);

create or replace function public.is_username_available(candidate text)
returns boolean
language sql
security definer
set search_path = public
as $$
  select not exists (
    select 1 from public.profiles
    where username = lower(trim(candidate))
  );
$$;

grant execute on function public.is_username_available(text) to anon, authenticated;

-- WhatsApp-style lookup by @username or normalized mobile digits (signed-in users only)
create or replace function public.find_users_by_phone_or_username(search_term text)
returns setof public.profiles
language sql
security definer
set search_path = public
as $$
  with cleaned as (
    select
      lower(regexp_replace(trim(search_term), '^@+', '')) as txt,
      regexp_replace(trim(search_term), '[^0-9]', '', 'g') as digits
  )
  select p.*
  from public.profiles p, cleaned c
  where p.is_public = true
    and (
      (c.txt <> '' and (p.username ilike '%' || c.txt || '%' or p.display_name ilike '%' || c.txt || '%'))
      or (
        length(c.digits) >= 7
        and regexp_replace(coalesce(p.phone_number, ''), '[^0-9]', '', 'g') like '%' || right(c.digits, 10)
      )
    )
  limit 12;
$$;

grant execute on function public.find_users_by_phone_or_username(text) to authenticated;

create policy "profiles_insert_self"
  on public.profiles for insert
  with check (auth.uid() = id);

create policy "profiles_update_self"
  on public.profiles for update
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- 2. Cross-Device Synced Expenses (with immutable & unpaid state)
create table if not exists public.expenses (
  id              uuid primary key default gen_random_uuid(),
  sync_id         text unique not null,
  created_by      uuid not null references auth.users(id) on delete cascade,
  amount          numeric(12, 2) not null check (amount >= 0),
  merchant        text not null default '',
  app_name        text,
  category        text not null default 'uncategorized',
  source          text not null default 'manual',
  notes           text,
  payment_state   text not null default 'paid' check (payment_state in ('paid', 'unpaid')),
  is_immutable    boolean not null default false,
  timestamp       timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists idx_cloud_expenses_created_by on public.expenses(created_by);
create index if not exists idx_cloud_expenses_updated_at on public.expenses(updated_at);

alter table public.expenses enable row level security;

create policy "expenses_owner_all"
  on public.expenses for all
  using (auth.uid() = created_by)
  with check (auth.uid() = created_by);

-- 3. Peer Splits & Creator Confirmations (1-on-1 isolated visibility)
create table if not exists public.peer_splits (
  id                uuid primary key default gen_random_uuid(),
  expense_sync_id   text not null references public.expenses(sync_id) on delete cascade,
  creator_id        uuid not null references auth.users(id) on delete cascade,
  participant_id    uuid references auth.users(id) on delete set null,
  participant_label text not null,
  share_amount      numeric(12, 2) not null check (share_amount >= 0),
  direction         text not null default 'owed_to_me' check (direction in ('owed_to_me', 'i_owe')),
  settlement_status text not null default 'unpaid' check (settlement_status in ('unpaid', 'pending_confirmation', 'paid')),
  approval_status   text not null default 'accepted' check (approval_status in ('pending', 'accepted', 'declined')),
  is_immutable      boolean not null default false,
  claimed_paid_at   timestamptz,
  settled_at        timestamptz,
  updated_at        timestamptz not null default now()
);

create index if not exists idx_peer_splits_creator on public.peer_splits(creator_id);
create index if not exists idx_peer_splits_participant on public.peer_splits(participant_id);

alter table public.peer_splits enable row level security;

-- Only creator or the exact participant in that split can view it (1-on-1 isolation)
create policy "peer_splits_select_1on1"
  on public.peer_splits for select
  using (auth.uid() = creator_id or auth.uid() = participant_id);

create policy "expenses_participant_select"
  on public.expenses for select
  using (
    exists (
      select 1 from public.peer_splits ps
      where ps.expense_sync_id = expenses.sync_id
        and ps.participant_id = auth.uid()
    )
  );

-- Creator can insert or confirm/settle any split
create policy "peer_splits_creator_manage"
  on public.peer_splits for all
  using (auth.uid() = creator_id)
  with check (auth.uid() = creator_id);

-- Participant can approve/decline incoming splits or claim non-immutable splits paid
create policy "peer_splits_participant_claim"
  on public.peer_splits for update
  using (auth.uid() = participant_id)
  with check (
    auth.uid() = participant_id
    and approval_status in ('pending', 'accepted', 'declined')
    and (
      settlement_status = 'unpaid'
      or (is_immutable = false and settlement_status = 'pending_confirmation')
    )
  );

-- 4. Friend Requests (WhatsApp-style phone/@username search + explicit approval)
create table if not exists public.friend_requests (
  id           uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  status       text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (requester_id, recipient_id)
);

create index if not exists idx_friend_requests_recipient on public.friend_requests(recipient_id);
create index if not exists idx_friend_requests_requester on public.friend_requests(requester_id);

alter table public.friend_requests enable row level security;

create policy "friend_requests_select_participants"
  on public.friend_requests for select
  to authenticated
  using (auth.uid() = requester_id or auth.uid() = recipient_id);

create policy "friend_requests_insert_requester"
  on public.friend_requests for insert
  to authenticated
  with check (auth.uid() = requester_id and requester_id <> recipient_id);

create policy "friend_requests_update_participants"
  on public.friend_requests for update
  to authenticated
  using (auth.uid() = requester_id or auth.uid() = recipient_id)
  with check (auth.uid() = requester_id or auth.uid() = recipient_id);

create policy "friend_requests_delete_participants"
  on public.friend_requests for delete
  to authenticated
  using (auth.uid() = requester_id or auth.uid() = recipient_id);

-- 5. Group Invites (notify friends before adding them to shared groups)
create table if not exists public.group_invites (
  id            uuid primary key default gen_random_uuid(),
  group_sync_id text not null,
  group_name    text not null,
  inviter_id    uuid not null references auth.users(id) on delete cascade,
  invitee_id    uuid not null references auth.users(id) on delete cascade,
  member_labels text,
  status        text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (group_sync_id, invitee_id)
);

create index if not exists idx_group_invites_invitee on public.group_invites(invitee_id);

alter table public.group_invites enable row level security;

create policy "group_invites_select_participants"
  on public.group_invites for select
  to authenticated
  using (auth.uid() = inviter_id or auth.uid() = invitee_id);

create policy "group_invites_insert_inviter"
  on public.group_invites for insert
  to authenticated
  with check (auth.uid() = inviter_id and inviter_id <> invitee_id);

create policy "group_invites_update_participants"
  on public.group_invites for update
  to authenticated
  using (auth.uid() = inviter_id or auth.uid() = invitee_id)
  with check (auth.uid() = inviter_id or auth.uid() = invitee_id);

-- 6. Table privileges for authenticated role (no anonymous table reads)
grant usage on schema public to anon, authenticated;
revoke all on public.profiles from anon;
grant select, insert, update on public.profiles to authenticated;
grant select, insert, update, delete on public.expenses to authenticated;
grant select, insert, update, delete on public.peer_splits to authenticated;
grant select, insert, update, delete on public.friend_requests to authenticated;
grant select, insert, update on public.group_invites to authenticated;
