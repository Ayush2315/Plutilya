begin;

alter table public.expenses add column if not exists personal_share numeric(12,2);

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

    if entry->>'personal_share' is not null and
      ((entry->>'personal_share')::numeric < 0 or (entry->>'personal_share')::numeric > (entry->>'amount')::numeric)
    then raise exception 'Personal share must be within the bill total' using errcode = '22023'; end if;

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
      notes, payment_state, is_immutable, timestamp, personal_share)
    values (
      expense_key, actor, (entry->>'amount')::numeric, entry->>'merchant', entry->>'app_name',
      entry->>'category', entry->>'source', entry->>'notes', entry->>'payment_state',
      (entry->>'is_immutable')::boolean, (entry->>'timestamp')::timestamptz, (entry->>'personal_share')::numeric
    )
    on conflict (sync_id) do update set payment_state = case
      when public.expenses.payment_state = 'paid' then 'paid' else excluded.payment_state end,
      personal_share = coalesce(excluded.personal_share, public.expenses.personal_share)
    where public.expenses.created_by = actor and public.expenses.deleted_at is null
    returning id into record_id;

    if record_id is not null and jsonb_array_length(receipt) > 0 then
      insert into public.expense_receipts(expense_sync_id, items) values (expense_key, receipt)
      on conflict (expense_sync_id) do nothing;
    end if;
  end loop;
end;
$$;

drop function if exists public.read_ledger_expense_changes(timestamptz, uuid, integer);
create function public.read_ledger_expense_changes(after_time timestamptz, after_id uuid, page_size integer)
returns table (
  id uuid, sync_id text, amount numeric, merchant text, app_name text, category text,
  source text, notes text, payment_state text, is_immutable boolean, "timestamp" timestamptz,
  updated_at timestamptz, deleted_at timestamptz, items jsonb, personal_share numeric
)
language sql stable set search_path = '' as $$
  select e.id, e.sync_id, e.amount, e.merchant, e.app_name, e.category,
    e.source, e.notes, e.payment_state, e.is_immutable, e.timestamp,
    e.updated_at, e.deleted_at, coalesce(r.items, '[]'::jsonb), e.personal_share
  from public.expenses e
  left join public.expense_receipts r on r.expense_sync_id = e.sync_id
  where e.created_by = (select auth.uid())
    and (after_time is null or (e.updated_at, e.id) > (after_time, after_id))
  order by e.updated_at, e.id
  limit greatest(1, least(coalesce(page_size, 100), 100));
$$;


revoke execute on function public.read_ledger_expense_changes(timestamptz, uuid, integer) from public, anon;
grant execute on function public.read_ledger_expense_changes(timestamptz, uuid, integer) to authenticated;

create or replace function public.handle_identity(value text) returns text
language sql immutable strict set search_path = '' as $$
  select replace(lower(btrim(value)), '_', '');
$$;

create or replace function public.phone_identity(value text) returns text
language sql immutable strict set search_path = '' as $$
  select case
    when digits ~ '^(0091|91|0)?[6-9][0-9]{9}$' then right(digits, 10)
    else null end
  from (select regexp_replace(value, '[^0-9]', '', 'g') as digits) p;
$$;

create index if not exists idx_profiles_handle_identity on public.profiles (public.handle_identity(username));
create index if not exists idx_profiles_phone_identity on public.profiles (public.phone_identity(phone_number));

create or replace function public.enforce_profile_identity()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  handle_key text := public.handle_identity(new.username);
  phone_key text := public.phone_identity(new.phone_number);
  prior_username text;
  prior_phone text;
begin
  select p.username, p.phone_number into prior_username, prior_phone from public.profiles p where p.id = new.id;
  if new.username is distinct from prior_username then
    if length(handle_key) < 3 then raise exception 'Username needs at least three letters or digits' using errcode='22023'; end if;
    perform pg_advisory_xact_lock(507256, hashtext(handle_key));
    if exists (select 1 from public.profiles p where p.id <> new.id and public.handle_identity(p.username) = handle_key)
    then raise exception 'This username or a similar spelling is already taken' using errcode='23505'; end if;
  end if;
  if new.phone_number is distinct from prior_phone then
    if nullif(btrim(new.phone_number), '') is not null and phone_key is null
    then raise exception 'Enter a valid Indian mobile number or leave it blank' using errcode='22023'; end if;
    if phone_key is not null then
      perform pg_advisory_xact_lock(507257, hashtext(phone_key));
      if exists (select 1 from public.profiles p where p.id <> new.id and public.phone_identity(p.phone_number) = phone_key)
      then raise exception 'This mobile number is already linked to an account' using errcode='23505'; end if;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists enforce_profile_identity on public.profiles;
create trigger enforce_profile_identity before insert or update of username, phone_number on public.profiles
  for each row execute function public.enforce_profile_identity();

create or replace function public.is_username_available(candidate text)
returns boolean language sql stable security definer set search_path = '' as $$
  select length(public.handle_identity(candidate)) >= 3 and not exists (
    select 1 from public.profiles p where public.handle_identity(p.username) = public.handle_identity(candidate)
      and p.id is distinct from (select auth.uid())
  );
$$;

-- Keep existing identities intact. An ambiguous legacy phone lookup returns no account.
create or replace function public.find_users_by_phone_or_username(search_term text)
returns setof public.profiles language sql stable security definer set search_path = '' as $$
  with q as (select lower(regexp_replace(btrim(search_term), '^@+', '')) as handle,
    case when btrim(search_term) ~ '^[+0-9() -]+$' then public.phone_identity(search_term) end as phone)
  select p.id, p.username, p.display_name, null::text, null::text, null::text, null::text,
    p.is_public, 0, p.updated_at
  from public.profiles p cross join q
  where (select auth.uid()) is not null and p.is_public and p.id <> (select auth.uid())
    and (p.username = q.handle or (q.phone is not null and public.phone_identity(p.phone_number) = q.phone
      and (select count(*) from public.profiles all_profiles
           where public.phone_identity(all_profiles.phone_number) = q.phone) = 1))
  order by p.username = q.handle desc, p.username
  limit 1;
$$;

create or replace function public.read_shared_groups()
returns table (group_sync_id text, group_name text, owner_id uuid, members jsonb)
language sql stable security definer set search_path = '' as $$
  with actor as (select auth.uid() as id),
  visible as (
    select distinct on (i.group_sync_id) i.group_sync_id, i.group_name, i.inviter_id
    from public.group_invites i cross join actor a
    where a.id is not null and (i.inviter_id = a.id or (i.invitee_id = a.id and i.status = 'accepted'))
    order by i.group_sync_id, i.updated_at desc, i.id
  )
  select v.group_sync_id, v.group_name, v.inviter_id, coalesce((
    select jsonb_agg(jsonb_build_object('id', member.id, 'status', member.status,
      'name', coalesce(nullif(p.display_name, ''), p.username, 'Group member')))
    from (
      select v.inviter_id as id, 'accepted'::text as status
      union all
      select i.invitee_id, i.status from public.group_invites i
        where i.group_sync_id = v.group_sync_id and i.inviter_id = v.inviter_id
          and (i.status = 'accepted' or v.inviter_id = a.id)
    ) member
    left join public.profiles p on p.id = member.id
  ), '[]'::jsonb)
  from visible v cross join actor a;
$$;
revoke execute on function public.read_shared_groups() from public, anon;
grant execute on function public.read_shared_groups() to authenticated;

drop policy if exists group_invites_owner_remove on public.group_invites;
create policy group_invites_owner_remove on public.group_invites for delete to authenticated
  using ((select auth.uid()) = inviter_id);
grant delete on public.group_invites to authenticated;

create or replace function public.prevent_crossed_friend_request()
returns trigger language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(least(new.requester_id, new.recipient_id)::text
    || ':' || greatest(new.requester_id, new.recipient_id)::text, 8612));
  if exists (select 1 from public.friend_requests r
    where r.requester_id = new.recipient_id and r.recipient_id = new.requester_id
      and r.status in ('pending', 'accepted'))
  then raise exception 'A connection request already exists' using errcode = '23505'; end if;
  return new;
end;
$$;
drop trigger if exists prevent_crossed_friend_request on public.friend_requests;
create trigger prevent_crossed_friend_request before insert on public.friend_requests
  for each row execute function public.prevent_crossed_friend_request();

commit;
