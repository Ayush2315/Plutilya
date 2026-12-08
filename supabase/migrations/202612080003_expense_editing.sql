begin;

create table if not exists public.expense_revisions (
  previous_sync_id text primary key references public.expenses(sync_id),
  next_sync_id text not null unique references public.expenses(sync_id),
  owner_id uuid not null references auth.users(id) on delete cascade
);
alter table public.expense_revisions enable row level security;
revoke all on public.expense_revisions from public, anon, authenticated;

create or replace function public.edit_ledger_receipt(
  receipt_key text, expected jsonb, details jsonb, replacement jsonb default null,
  item_payments jsonb default '[]'::jsonb, bill_shares jsonb default '[]'::jsonb
)
returns text language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  original public.expenses;
  next_key text := replacement->>'sync_id';
  title text := btrim(details->>'merchant');
  next_category text := btrim(details->>'category');
  next_app text := nullif(btrim(details->>'app_name'), '');
  next_notes text := nullif(btrim(details->>'notes'), '');
begin
  if actor is null then raise exception 'Sign in to edit a receipt' using errcode = '42501'; end if;
  if title is null or char_length(title) not between 1 and 120
    or next_category is null or char_length(next_category) not between 1 and 80
    or char_length(next_app) > 80 or char_length(next_notes) > 1000 then
    raise exception 'Check the description, category, and notes' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text, 10821));
  select * into original from public.expenses e where e.sync_id = receipt_key and e.created_by = actor;
  if not found then raise exception 'Only the receipt creator can edit it' using errcode = '42501'; end if;
  if original.deleted_at is not null then
    if replacement is not null and exists (
      select 1 from public.expense_revisions r where r.previous_sync_id = receipt_key
        and r.next_sync_id = next_key and r.owner_id = actor
    ) then return next_key; end if;
    raise exception 'This receipt was already revised or withdrawn. Reopen it to see the latest version.' using errcode = '40001';
  end if;
  if replacement is null and (original.merchant, original.category, original.app_name, original.notes)
    is not distinct from (title, next_category, next_app, next_notes) then return receipt_key; end if;

  if (original.amount, original.merchant, original.category, original.app_name, original.notes, original.payment_state, original.is_immutable)
    is distinct from ((expected->>'amount')::numeric, expected->>'merchant', expected->>'category', expected->>'app_name',
      expected->>'notes', expected->>'payment_state', (expected->>'is_immutable')::boolean) then
    raise exception 'This receipt changed on another device. Reopen it and try again.' using errcode = '40001';
  end if;

  if replacement is null then
    update public.expenses set merchant = title, category = next_category, app_name = next_app, notes = next_notes
      where sync_id = receipt_key;
    update public.peer_splits set updated_at = clock_timestamp() where expense_sync_id = receipt_key;
    update public.peer_item_payments set updated_at = clock_timestamp() where expense_sync_id = receipt_key;
    return receipt_key;
  end if;

  if exists (select 1 from public.peer_splits p where p.expense_sync_id = receipt_key and p.settlement_status <> 'unpaid')
    or exists (select 1 from public.peer_item_payments p where p.expense_sync_id = receipt_key
      and ((p.payer_ref <> p.debtor_ref and p.settlement_status <> 'unpaid')
        or (p.query_text is not null and p.query_reply is null))) then
    raise exception 'A payment or an open query has locked changes to this split. You can still edit the bill details.' using errcode = '55000';
  end if;
  if next_key is null or next_key !~ '^plu_[a-zA-Z0-9_-]{1,100}$' or next_key = receipt_key
    or exists (select 1 from public.expenses where sync_id = next_key)
    or jsonb_typeof(item_payments) is distinct from 'array' or jsonb_array_length(item_payments) > 10000
    or jsonb_typeof(bill_shares) is distinct from 'array' or jsonb_array_length(bill_shares) > 1000 then
    raise exception 'Invalid receipt revision' using errcode = '22023';
  end if;

  perform public.write_ledger_expenses(jsonb_build_array(
    replacement || jsonb_build_object('merchant', title, 'category', next_category, 'app_name', next_app,
      'notes', next_notes, 'timestamp', original.timestamp, 'source', original.source, 'deleted', false)
  ));
  insert into public.peer_item_payments(id, expense_sync_id, creator_id, line_index,
    payer_id, debtor_id, payer_ref, debtor_ref, payer_label, debtor_label, share_quantity, share_amount)
  select p.id, next_key, actor, p.line_index, p.payer_id, p.debtor_id, p.payer_ref, p.debtor_ref,
    p.payer_label, p.debtor_label, p.share_quantity, p.share_amount
  from jsonb_to_recordset(item_payments) p(id uuid, line_index integer, payer_id uuid, debtor_id uuid,
    payer_ref text, debtor_ref text, payer_label text, debtor_label text, share_quantity numeric, share_amount numeric);
  insert into public.peer_splits(id, expense_sync_id, creator_id, participant_id, participant_label, share_amount, direction, is_immutable)
  select p.id, next_key, actor, p.participant_id, p.participant_label, p.share_amount, p.direction,
    coalesce((replacement->>'is_immutable')::boolean, false)
  from jsonb_to_recordset(bill_shares) p(id uuid, participant_id uuid, participant_label text, share_amount numeric, direction text);

  insert into public.expense_revisions(previous_sync_id, next_sync_id, owner_id) values (receipt_key, next_key, actor);
  perform public.write_ledger_expenses(jsonb_build_array(jsonb_build_object('sync_id', receipt_key, 'deleted', true)));
  return next_key;
end;
$$;

revoke execute on function public.edit_ledger_receipt(text,jsonb,jsonb,jsonb,jsonb,jsonb) from public, anon;
grant execute on function public.edit_ledger_receipt(text,jsonb,jsonb,jsonb,jsonb,jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;
