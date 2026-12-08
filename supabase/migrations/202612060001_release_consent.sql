begin;

-- Keep phone discovery exact and return only the fields needed to identify a match.
create or replace function public.find_users_by_phone_or_username(search_term text)
returns setof public.profiles
language sql
stable
security definer
set search_path = ''
as $$
  with query as (
    select lower(regexp_replace(btrim(search_term), '^@+', '')) as handle,
           regexp_replace(search_term, '[^0-9]', '', 'g') as digits,
           btrim(search_term) ~ '^[+0-9() -]+$' as looks_like_phone
  )
  select p.id, p.username, p.display_name, null::text, null::text,
         null::text, null::text, p.is_public, 0, p.updated_at
  from public.profiles p
  cross join query q
  where (select auth.uid()) is not null
    and p.is_public
    and p.id <> (select auth.uid())
    and (
      (q.handle ~ '^[a-z0-9_]{3,20}$' and p.username = q.handle)
      or (q.looks_like_phone and p.phone_number is not null
          and (length(q.digits) = 10 or q.digits ~ '^91[0-9]{10}$')
          and right(q.digits, 10) = right(regexp_replace(p.phone_number, '[^0-9]', '', 'g'), 10))
    )
  order by p.username
  limit 12;
$$;

create index if not exists idx_public_profiles_phone_suffix
  on public.profiles ((right(regexp_replace(phone_number, '[^0-9]', '', 'g'), 10)))
  where is_public and phone_number is not null;

revoke execute on function public.find_users_by_phone_or_username(text) from public, anon;
grant execute on function public.find_users_by_phone_or_username(text) to authenticated;
revoke all on public.profiles, public.expenses, public.peer_splits,
  public.friend_requests, public.group_invites from anon;
drop policy if exists "profiles_select_public_or_self" on public.profiles;
drop policy if exists "profiles_select_self" on public.profiles;
create policy "profiles_select_self" on public.profiles for select
  to authenticated using (auth.uid() = id);

-- The base table contains contact details. Other users read the directory projection.
create or replace view public.profile_directory with (security_barrier = true) as
  select p.id, p.username, p.display_name, null::text as phone_number, p.payment_qr_uri,
         p.avatar_url, p.bio, p.is_public, p.trust_score, p.updated_at
  from public.profiles p
  where p.is_public and (select auth.uid()) is not null;
revoke all on public.profile_directory from public, anon, authenticated;
grant select on public.profile_directory to authenticated;

drop policy if exists "friend_requests_update_participants" on public.friend_requests;
drop policy if exists "friend_requests_respond" on public.friend_requests;
create policy "friend_requests_respond" on public.friend_requests for update
  to authenticated using (auth.uid() = recipient_id) with check (auth.uid() = recipient_id);

drop policy if exists "group_invites_update_participants" on public.group_invites;
drop policy if exists "group_invites_respond" on public.group_invites;
create policy "group_invites_respond" on public.group_invites for update
  to authenticated using (auth.uid() = invitee_id) with check (auth.uid() = invitee_id);

create or replace function public.enforce_invitation_response()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is null then return new; end if;

  if tg_op = 'INSERT' then
    if new.status <> 'pending' then
      raise exception 'New invitations must be pending' using errcode = '42501';
    end if;
  elsif (to_jsonb(new) - array['status', 'updated_at'])
        is distinct from (to_jsonb(old) - array['status', 'updated_at'])
    or (new.status <> old.status and
        (old.status <> 'pending' or new.status not in ('accepted', 'declined'))) then
    raise exception 'Only a response to a pending invitation is permitted' using errcode = '42501';
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists enforce_friend_request_response on public.friend_requests;
create trigger enforce_friend_request_response before insert or update on public.friend_requests
  for each row execute function public.enforce_invitation_response();

drop trigger if exists enforce_group_invite_response on public.group_invites;
create trigger enforce_group_invite_response before insert or update on public.group_invites
  for each row execute function public.enforce_invitation_response();

create or replace function public.enforce_peer_split_consent()
returns trigger
language plpgsql
set search_path = ''
as $$
declare actor uuid := auth.uid();
begin
  if actor is null then return new; end if;

  if tg_op = 'INSERT' then
    if new.creator_id <> actor or not exists (
      select 1 from public.expenses e
      where e.sync_id = new.expense_sync_id and e.created_by = actor
    ) then
      raise exception 'A split must reference your own expense' using errcode = '42501';
    end if;
    if new.participant_id = actor then
      raise exception 'A shared split needs another participant' using errcode = '42501';
    end if;
    if new.participant_id is not null and not exists (
      select 1 from public.friend_requests f
      where f.status = 'accepted' and (
        (f.requester_id = actor and f.recipient_id = new.participant_id) or
        (f.recipient_id = actor and f.requester_id = new.participant_id)
      )
    ) and not exists (
      select 1 from public.peer_splits s
      where s.id = new.id and s.creator_id = actor
        and s.expense_sync_id = new.expense_sync_id and s.participant_id = new.participant_id
    ) then
      raise exception 'Sharing expenses requires an accepted friendship' using errcode = '42501';
    end if;
    new.approval_status := case when new.participant_id is null then 'accepted' else 'pending' end;
  elsif actor = old.creator_id then
    if (new.id, new.expense_sync_id, new.creator_id, new.participant_id)
       is distinct from (old.id, old.expense_sync_id, old.creator_id, old.participant_id) then
      raise exception 'Split participants and expense cannot be reassigned' using errcode = '42501';
    end if;
    new.approval_status := old.approval_status;
    if old.participant_id is not null and
       (new.share_amount, new.direction, new.is_immutable)
       is distinct from (old.share_amount, old.direction, old.is_immutable) then
      new.approval_status := 'pending';
      new.settlement_status := 'unpaid';
      new.claimed_paid_at := null;
      new.settled_at := null;
    end if;
  elsif actor = old.participant_id then
    if (to_jsonb(new) - array['approval_status', 'settlement_status', 'claimed_paid_at', 'updated_at'])
       is distinct from (to_jsonb(old) - array['approval_status', 'settlement_status', 'claimed_paid_at', 'updated_at']) then
      raise exception 'The participant cannot edit split details' using errcode = '42501';
    end if;
    if new.approval_status <> old.approval_status and
       (old.approval_status <> 'pending' or new.approval_status not in ('accepted', 'declined')) then
      raise exception 'Only pending splits can be approved or declined' using errcode = '42501';
    end if;
    if (new.settlement_status, new.claimed_paid_at)
       is distinct from (old.settlement_status, old.claimed_paid_at) then
      if old.approval_status <> 'accepted' or old.is_immutable
         or old.direction <> 'owed_to_me'
         or old.settlement_status <> 'unpaid' or new.settlement_status <> 'pending_confirmation' then
        raise exception 'Only an accepted and unpaid share can be claimed' using errcode = '42501';
      end if;
      new.claimed_paid_at := now();
    end if;
  else
    raise exception 'Only split members can update it' using errcode = '42501';
  end if;

  new.updated_at := now();
  return new;
end;
$$;

-- The trigger checks permitted field changes and status transitions.
drop policy if exists "peer_splits_participant_claim" on public.peer_splits;
create policy "peer_splits_participant_claim" on public.peer_splits for update
  to authenticated using (auth.uid() = participant_id) with check (auth.uid() = participant_id);

drop trigger if exists enforce_peer_split_consent on public.peer_splits;
create trigger enforce_peer_split_consent before insert or update on public.peer_splits
  for each row execute function public.enforce_peer_split_consent();

create index if not exists idx_peer_splits_expense_participant
  on public.peer_splits(expense_sync_id, participant_id);
create index if not exists idx_expenses_owner_page on public.expenses(created_by, id);
create index if not exists idx_peer_splits_creator_page on public.peer_splits(creator_id, id);
create index if not exists idx_peer_splits_participant_page on public.peer_splits(participant_id, id);
create index if not exists idx_friend_requests_requester_page on public.friend_requests(requester_id, id);
create index if not exists idx_friend_requests_recipient_page on public.friend_requests(recipient_id, id);
create index if not exists idx_group_invites_invitee_page on public.group_invites(invitee_id, id);

commit;
