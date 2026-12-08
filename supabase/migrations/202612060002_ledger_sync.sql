begin;

alter table public.expenses add column if not exists deleted_at timestamptz;
create index if not exists idx_expenses_change_page on public.expenses(created_by, updated_at, id);
create index if not exists idx_peer_creator_changes on public.peer_splits(creator_id, updated_at, id);
create index if not exists idx_peer_participant_changes on public.peer_splits(participant_id, updated_at, id);
create index if not exists idx_friend_requester_changes on public.friend_requests(requester_id, updated_at, id);
create index if not exists idx_friend_recipient_changes on public.friend_requests(recipient_id, updated_at, id);
create index if not exists idx_group_invitee_changes on public.group_invites(invitee_id, updated_at, id);

create table if not exists public.expense_receipts (
  expense_sync_id text primary key references public.expenses(sync_id) on delete cascade,
  items jsonb not null check (jsonb_typeof(items) = 'array')
);
alter table public.expense_receipts enable row level security;
drop policy if exists expense_receipts_owner on public.expense_receipts;
create policy expense_receipts_owner on public.expense_receipts for all to authenticated
  using (exists (
    select 1 from public.expenses e where e.sync_id = expense_sync_id and e.created_by = (select auth.uid())
  ))
  with check (exists (
    select 1 from public.expenses e where e.sync_id = expense_sync_id and e.created_by = (select auth.uid())
  ));
revoke all on public.expense_receipts from public, anon, authenticated;
grant select on public.expense_receipts to authenticated;
revoke delete on public.expenses from authenticated;

create or replace function public.stamp_ledger_expense()
returns trigger language plpgsql set search_path = '' as $$
begin
  -- Serialize writes per owner so a cursor never advances past a delayed commit.
  perform pg_advisory_xact_lock(hashtextextended(new.created_by::text, 10821));
  if tg_op = 'UPDATE' and old.deleted_at is not null then
    if new.deleted_at is distinct from old.deleted_at then
      raise exception 'A withdrawn expense cannot be restored' using errcode = '42501';
    end if;
    return old;
  end if;
  new.updated_at := clock_timestamp();
  return new;
end;
$$;
drop trigger if exists stamp_ledger_expense on public.expenses;
create trigger stamp_ledger_expense before insert or update on public.expenses
  for each row execute function public.stamp_ledger_expense();

create or replace function public.write_ledger_expenses(entries jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  entry jsonb;
  receipt jsonb;
  record_id uuid;
  expense_key text;
  withdrawing boolean;
begin
  if actor is null then raise exception 'Sign-in required' using errcode = '42501'; end if;
  if jsonb_typeof(entries) is distinct from 'array' or jsonb_array_length(entries) > 50 then
    raise exception 'Invalid expense batch' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text, 10821));

  for entry in select value from jsonb_array_elements(entries) loop
    expense_key := entry->>'sync_id';
    if expense_key is null or expense_key !~ '^[a-zA-Z0-9_-]{1,120}$' then
      raise exception 'Invalid expense reference' using errcode = '22023';
    end if;
    withdrawing := coalesce((entry->>'deleted')::boolean, false);
    if withdrawing then
      insert into public.expenses(sync_id, created_by, amount, deleted_at)
      values (expense_key, actor, 0, clock_timestamp())
      on conflict (sync_id) do update set deleted_at = excluded.deleted_at
      where public.expenses.created_by = actor and public.expenses.deleted_at is null;
      delete from public.expense_receipts r where r.expense_sync_id = expense_key
        and exists (select 1 from public.expenses e where e.sync_id = expense_key and e.created_by = actor);
      continue;
    end if;

    receipt := coalesce(entry->'items', '[]'::jsonb);
    if jsonb_typeof(receipt) is distinct from 'array' or jsonb_array_length(receipt) > 1000
      or exists (
        select 1 from jsonb_array_elements(receipt) line
        where jsonb_typeof(line->'item_name') is distinct from 'string'
          or length(line->>'item_name') > 500
          or jsonb_typeof(line->'unit_price') is distinct from 'number'
          or jsonb_typeof(line->'quantity') is distinct from 'number'
          or (line->>'unit_price')::numeric < 0 or (line->>'quantity')::numeric <= 0
      ) then raise exception 'Invalid receipt lines' using errcode = '22023';
    end if;

    record_id := null;
    insert into public.expenses(sync_id, created_by, amount, merchant, app_name, category, source,
      notes, payment_state, is_immutable, timestamp)
    values (
      expense_key, actor, (entry->>'amount')::numeric, entry->>'merchant', entry->>'app_name',
      entry->>'category', entry->>'source', entry->>'notes', entry->>'payment_state',
      (entry->>'is_immutable')::boolean, (entry->>'timestamp')::timestamptz
    )
    on conflict (sync_id) do update set payment_state = case
      when public.expenses.payment_state = 'paid' then 'paid' else excluded.payment_state end
    where public.expenses.created_by = actor and public.expenses.deleted_at is null
    returning id into record_id;

    if record_id is not null and jsonb_array_length(receipt) > 0 then
      insert into public.expense_receipts(expense_sync_id, items) values (expense_key, receipt)
      on conflict (expense_sync_id) do nothing;
    end if;
  end loop;
end;
$$;

create or replace function public.read_ledger_expense_changes(after_time timestamptz, after_id uuid, page_size integer)
returns table (
  id uuid, sync_id text, amount numeric, merchant text, app_name text, category text,
  source text, notes text, payment_state text, is_immutable boolean, "timestamp" timestamptz,
  updated_at timestamptz, deleted_at timestamptz, items jsonb
)
language sql stable set search_path = '' as $$
  select e.id, e.sync_id, e.amount, e.merchant, e.app_name, e.category,
    e.source, e.notes, e.payment_state, e.is_immutable, e.timestamp,
    e.updated_at, e.deleted_at, coalesce(r.items, '[]'::jsonb)
  from public.expenses e
  left join public.expense_receipts r on r.expense_sync_id = e.sync_id
  where e.created_by = (select auth.uid())
    and (after_time is null or (e.updated_at, e.id) > (after_time, after_id))
  order by e.updated_at, e.id
  limit greatest(1, least(coalesce(page_size, 100), 100));
$$;

create or replace function public.require_live_peer_expense()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and pg_trigger_depth() > 1 and
    (to_jsonb(new) - 'updated_at') = (to_jsonb(old) - 'updated_at') then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended(new.creator_id::text, 10821));
  perform 1 from public.expenses e
    where e.sync_id = new.expense_sync_id and e.deleted_at is null;
  if not found then raise exception 'This shared bill was withdrawn' using errcode = '42501'; end if;
  return new;
end;
$$;
drop trigger if exists require_live_peer_expense on public.peer_splits;
create trigger require_live_peer_expense before insert or update on public.peer_splits
  for each row execute function public.require_live_peer_expense();

create or replace function public.touch_withdrawn_shares()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.peer_splits set updated_at = clock_timestamp() where expense_sync_id = new.sync_id;
  return new;
end;
$$;
drop trigger if exists touch_withdrawn_shares on public.expenses;
create trigger touch_withdrawn_shares after update on public.expenses for each row
  when (old.deleted_at is null and new.deleted_at is not null)
  execute function public.touch_withdrawn_shares();

revoke execute on function public.write_ledger_expenses(jsonb) from public, anon;
revoke execute on function public.read_ledger_expense_changes(timestamptz, uuid, integer) from public, anon;
grant execute on function public.write_ledger_expenses(jsonb) to authenticated;
grant execute on function public.read_ledger_expense_changes(timestamptz, uuid, integer) to authenticated;

commit;
