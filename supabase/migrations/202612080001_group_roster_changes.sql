begin;

create index if not exists idx_group_invites_owner_group on public.group_invites(inviter_id, group_sync_id);

create or replace function public.read_shared_group_changes(known jsonb)
returns jsonb
language sql stable security definer set search_path = '' as $$
  with supplied as (select case when jsonb_typeof(known) = 'object' then known else '{}'::jsonb end as revisions),
  visible as materialized (
    select g.group_sync_id, g.group_name, g.owner_id,
      coalesce((select jsonb_agg(member order by member->>'id') from jsonb_array_elements(g.members) member), '[]'::jsonb) as members
    from public.read_shared_groups() g
  ), versioned as materialized (
    select v.*, md5(jsonb_build_array(v.group_name, v.owner_id, v.members)::text) as revision from visible v
  )
  select case when (select auth.uid()) is null then null else jsonb_build_object(
    'groups', coalesce((select jsonb_agg(to_jsonb(v)) from versioned v cross join supplied s
      where (s.revisions->>v.group_sync_id) is distinct from v.revision), '[]'::jsonb),
    'removed', coalesce((select jsonb_agg(old_id) from supplied s cross join jsonb_object_keys(s.revisions) old_id
      where not exists (select 1 from visible v where v.group_sync_id = old_id)), '[]'::jsonb)
  ) end;
$$;

revoke execute on function public.read_shared_group_changes(jsonb) from public, anon;
grant execute on function public.read_shared_group_changes(jsonb) to authenticated;

commit;
