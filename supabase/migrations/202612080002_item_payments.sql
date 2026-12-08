begin;

create table if not exists public.peer_item_payments (
  id uuid primary key,
  expense_sync_id text not null references public.expenses(sync_id) on delete cascade,
  creator_id uuid not null references auth.users(id) on delete cascade,
  line_index integer not null check (line_index between 0 and 999),
  payer_id uuid references auth.users(id) on delete cascade,
  debtor_id uuid references auth.users(id) on delete cascade,
  payer_ref text not null check (length(payer_ref) between 1 and 80),
  debtor_ref text not null check (length(debtor_ref) between 1 and 80),
  payer_label text not null check (length(payer_label) between 1 and 160),
  debtor_label text not null check (length(debtor_label) between 1 and 160),
  share_quantity numeric not null check (share_quantity > 0),
  share_amount numeric(12,2) not null check (share_amount > 0),
  payer_approval text not null default 'pending' check (payer_approval in ('pending','accepted','declined')),
  debtor_approval text not null default 'pending' check (debtor_approval in ('pending','accepted','declined')),
  settlement_status text not null default 'unpaid' check (settlement_status in ('unpaid','pending_confirmation','paid')),
  claimed_paid_at timestamptz,
  settled_at timestamptz,
  query_text text check (length(query_text) between 1 and 500),
  query_reply text check (length(query_reply) between 1 and 500),
  updated_at timestamptz not null default clock_timestamp(),
  unique (expense_sync_id, line_index, payer_ref, debtor_ref)
);

create index if not exists idx_item_payment_creator on public.peer_item_payments(creator_id, updated_at, id);
create index if not exists idx_item_payment_payer on public.peer_item_payments(payer_id, updated_at, id);
create index if not exists idx_item_payment_debtor on public.peer_item_payments(debtor_id, updated_at, id);
create index if not exists idx_item_payment_receipt on public.peer_item_payments(expense_sync_id, payer_id, debtor_id);

alter table public.peer_item_payments enable row level security;
revoke all on public.peer_item_payments from public, anon, authenticated;
grant select, insert on public.peer_item_payments to authenticated;
drop policy if exists peer_item_payment_read on public.peer_item_payments;
create policy peer_item_payment_read on public.peer_item_payments for select to authenticated
  using ((select auth.uid()) in (creator_id, payer_id, debtor_id));
drop policy if exists peer_item_payment_create on public.peer_item_payments;
create policy peer_item_payment_create on public.peer_item_payments for insert to authenticated
  with check (creator_id = (select auth.uid()));

drop policy if exists item_bill_recipient on public.expenses;
create policy item_bill_recipient on public.expenses for select to authenticated using (
  exists (select 1 from public.peer_item_payments p where p.expense_sync_id = sync_id
      and (select auth.uid()) in (p.payer_id, p.debtor_id))
);

drop policy if exists shared_receipt_items on public.expense_receipts;
create policy shared_receipt_items on public.expense_receipts for select to authenticated using (
  exists (select 1 from public.peer_item_payments p where p.expense_sync_id = expense_receipts.expense_sync_id
    and (select auth.uid()) in (p.payer_id, p.debtor_id)
    and p.payer_approval <> 'declined' and p.debtor_approval <> 'declined')
  or exists (select 1 from public.peer_splits p where p.expense_sync_id = expense_receipts.expense_sync_id
    and p.participant_id = (select auth.uid()) and p.approval_status <> 'declined')
);

create or replace function public.validate_peer_item_payment()
returns trigger language plpgsql set search_path = '' as $$
declare actor uuid := auth.uid();
begin
  perform pg_advisory_xact_lock(hashtextextended(new.creator_id::text, 10821));
  if actor is distinct from new.creator_id or not exists (
    select 1 from public.expenses e join public.expense_receipts r on r.expense_sync_id = e.sync_id
    where e.sync_id = new.expense_sync_id and e.created_by = actor and e.deleted_at is null
      and new.line_index < jsonb_array_length(r.items)
  ) then raise exception 'The item must belong to your active receipt' using errcode = '42501'; end if;
  if (new.payer_id is not null and new.payer_ref <> new.payer_id::text)
    or (new.debtor_id is not null and new.debtor_ref <> new.debtor_id::text)
    or (new.payer_id is null and new.payer_ref !~ '^offline_[a-zA-Z0-9_-]+$')
    or (new.debtor_id is null and new.debtor_ref !~ '^offline_[a-zA-Z0-9_-]+$') then
    raise exception 'Invalid participant reference' using errcode = '22023';
  end if;
  if exists (select 1 from public.peer_splits p where p.expense_sync_id = new.expense_sync_id) then
    raise exception 'This receipt already uses a bill-level split' using errcode = '22023';
  end if;
  if exists (select 1 from public.peer_item_payments p
    where p.expense_sync_id = new.expense_sync_id and p.line_index = new.line_index and p.payer_ref <> new.payer_ref) then
    raise exception 'Each receipt item has one payer' using errcode = '22023';
  end if;
  if new.share_amount + (select coalesce(sum(p.share_amount), 0) from public.peer_item_payments p
      where p.expense_sync_id = new.expense_sync_id and p.id <> new.id)
      > (select e.amount from public.expenses e where e.sync_id = new.expense_sync_id) then
    raise exception 'Item shares exceed the receipt total' using errcode = '22023';
  end if;
  if exists (
    select 1 from unnest(array[new.payer_id, new.debtor_id]) member(id)
    where member.id is not null and member.id <> actor and not exists (
      select 1 from public.friend_requests f where f.status = 'accepted'
        and ((f.requester_id = actor and f.recipient_id = member.id)
          or (f.recipient_id = actor and f.requester_id = member.id))
    )
  ) and not exists (select 1 from public.peer_item_payments p where p.id = new.id and p.creator_id = actor
    and p.expense_sync_id = new.expense_sync_id and p.payer_ref = new.payer_ref and p.debtor_ref = new.debtor_ref) then
    raise exception 'Sharing items requires approved contacts' using errcode = '42501';
  end if;
  new.payer_approval := case when new.payer_id is null or new.payer_id = actor then 'accepted' else 'pending' end;
  new.debtor_approval := case when new.debtor_id is null or new.debtor_id = actor then 'accepted' else 'pending' end;
  new.settlement_status := case when new.payer_ref = new.debtor_ref then 'paid' else 'unpaid' end;
  new.claimed_paid_at := null;
  new.settled_at := case when new.payer_ref = new.debtor_ref then clock_timestamp() end;
  new.query_text := null;
  new.query_reply := null;
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

drop trigger if exists validate_peer_item_payment on public.peer_item_payments;
create trigger validate_peer_item_payment before insert on public.peer_item_payments
  for each row execute function public.validate_peer_item_payment();

create or replace function public.require_bill_level_split()
returns trigger language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.creator_id::text, 10821));
  if exists (select 1 from public.peer_item_payments where expense_sync_id = new.expense_sync_id) then
    raise exception 'This receipt already uses item payments' using errcode = '22023';
  end if;
  return new;
end;
$$;
drop trigger if exists require_bill_level_split on public.peer_splits;
create trigger require_bill_level_split before insert on public.peer_splits
  for each row execute function public.require_bill_level_split();

create or replace function public.respond_to_itemized_receipt(receipt_key text, approve boolean)
returns setof public.peer_item_payments language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid();
declare decision text := case when approve then 'accepted' else 'declined' end;
declare owner_id uuid;
begin
  select e.created_by into owner_id from public.expenses e where e.sync_id = receipt_key;
  if actor is null or owner_id is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 10821));
  if not exists (select 1 from public.expenses where sync_id = receipt_key and deleted_at is null) then return; end if;
  return query update public.peer_item_payments p set
    payer_approval = case when p.payer_id = actor and p.payer_approval = 'pending' then decision else p.payer_approval end,
    debtor_approval = case when p.debtor_id = actor and p.debtor_approval = 'pending' then decision else p.debtor_approval end,
    updated_at = clock_timestamp()
    where p.expense_sync_id = receipt_key and (
      (p.payer_id = actor and p.payer_approval = 'pending') or
      (p.debtor_id = actor and p.debtor_approval = 'pending')
    )
    returning p.*;
end;
$$;

create or replace function public.update_item_payment(payment_id uuid, action text)
returns setof public.peer_item_payments language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid();
declare owner_id uuid;
begin
  select p.creator_id into owner_id from public.peer_item_payments p
    where p.id = payment_id and actor in (p.creator_id, p.payer_id, p.debtor_id);
  if owner_id is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 10821));
  return query update public.peer_item_payments p set
    settlement_status = case when action = 'claim' then 'pending_confirmation'
      when action = 'confirm' then 'paid' else 'unpaid' end,
    claimed_paid_at = case when action = 'claim' then coalesce(p.claimed_paid_at, clock_timestamp()) end,
    settled_at = case when action = 'confirm' then coalesce(p.settled_at, clock_timestamp()) end,
    updated_at = clock_timestamp()
    where p.id = payment_id and p.payer_ref <> p.debtor_ref
      and p.payer_approval = 'accepted' and p.debtor_approval = 'accepted'
      and exists (select 1 from public.expenses where sync_id = p.expense_sync_id and deleted_at is null)
      and (
        (action = 'claim' and actor = p.debtor_id and p.settlement_status in ('unpaid', 'pending_confirmation'))
        or (action = 'confirm' and actor = coalesce(p.payer_id, p.creator_id)
          and (p.debtor_id is null or p.settlement_status in ('pending_confirmation', 'paid')))
        or (action = 'decline' and actor = coalesce(p.payer_id, p.creator_id)
          and p.settlement_status in ('pending_confirmation', 'unpaid'))
      )
    returning p.*;
end;
$$;

create or replace function public.touch_withdrawn_item_payments()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.peer_item_payments set updated_at = clock_timestamp() where expense_sync_id = new.sync_id;
  return new;
end;
$$;

create or replace function public.send_item_payment_query(payment_id uuid, message text, reply boolean)
returns setof public.peer_item_payments language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid();
declare clean_message text := btrim(message);
declare owner_id uuid;
begin
  if clean_message is null or char_length(clean_message) not between 1 and 500 then
    raise exception 'Enter a message of up to 500 characters' using errcode = '22023';
  end if;
  select p.creator_id into owner_id from public.peer_item_payments p
    where p.id = payment_id and actor in (p.debtor_id, p.payer_id, p.creator_id);
  if owner_id is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 10821));
  return query update public.peer_item_payments p set
    query_text = case when reply then p.query_text else clean_message end,
    query_reply = case when reply then clean_message else null end,
    updated_at = clock_timestamp()
    where p.id = payment_id and p.payer_ref <> p.debtor_ref and p.payer_id is not null
      and (reply and p.payer_id = actor and p.query_text is not null and p.query_reply is null
        or not reply and p.debtor_id = actor and p.query_text is null)
      and exists (select 1 from public.expenses e where e.sync_id = p.expense_sync_id and e.deleted_at is null)
    returning p.*;
end;
$$;

drop trigger if exists touch_withdrawn_item_payments on public.expenses;
create trigger touch_withdrawn_item_payments after update on public.expenses for each row
  when (old.deleted_at is null and new.deleted_at is not null) execute function public.touch_withdrawn_item_payments();

revoke execute on function public.validate_peer_item_payment() from public, anon, authenticated;
revoke execute on function public.touch_withdrawn_item_payments() from public, anon, authenticated;
revoke execute on function public.require_bill_level_split() from public, anon, authenticated;
revoke execute on function public.respond_to_itemized_receipt(text, boolean) from public, anon;
revoke execute on function public.update_item_payment(uuid, text) from public, anon;
revoke execute on function public.send_item_payment_query(uuid, text, boolean) from public, anon;
grant execute on function public.respond_to_itemized_receipt(text, boolean) to authenticated;
grant execute on function public.update_item_payment(uuid, text) to authenticated;
grant execute on function public.send_item_payment_query(uuid, text, boolean) to authenticated;

notify pgrst, 'reload schema';
commit;
