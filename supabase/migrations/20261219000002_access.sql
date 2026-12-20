-- Row-level security: every project-scoped row is visible to members and writable by role.

create function public.project_role(target_project_id uuid) returns public.member_role
language sql stable security definer set search_path = '' as $$
  select m.role from public.memberships m
  where m.project_id = target_project_id and m.user_id = auth.uid()
$$;

create function public.is_project_member(target_project_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.project_role(target_project_id) is not null
$$;

create function public.can_build(target_project_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.project_role(target_project_id) in ('owner', 'builder'), false)
$$;

create function public.is_project_owner(target_project_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.project_role(target_project_id) = 'owner', false)
$$;

create function public.shares_project_with(other_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships mine
    join public.memberships theirs on theirs.project_id = mine.project_id
    where mine.user_id = auth.uid() and theirs.user_id = other_user_id
  )
$$;

alter table public.users enable row level security;
alter table public.projects enable row level security;
alter table public.memberships enable row level security;
alter table public.invites enable row level security;
alter table public.phases enable row level security;
alter table public.areas enable row level security;
alter table public.tasks enable row level security;
alter table public.claims enable row level security;
alter table public.leases enable row level security;
alter table public.sync_reports enable row level security;
alter table public.contract_changes enable row level security;
alter table public.merge_queue enable row level security;
alter table public.releases enable row level security;
alter table public.events enable row level security;

-- users
create policy users_select on public.users for select to authenticated
  using (id = auth.uid() or public.shares_project_with(id));
create policy users_update_self on public.users for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- projects: created only through create_project()
create policy projects_select on public.projects for select to authenticated
  using (public.is_project_member(id));
create policy projects_update on public.projects for update to authenticated
  using (public.is_project_owner(id)) with check (public.is_project_owner(id));
create policy projects_delete on public.projects for delete to authenticated
  using (public.is_project_owner(id));

-- memberships: joined only through create_project() and accept_invite()
create policy memberships_select on public.memberships for select to authenticated
  using (public.is_project_member(project_id));
create policy memberships_update on public.memberships for update to authenticated
  using (public.is_project_owner(project_id)) with check (public.is_project_owner(project_id));
create policy memberships_delete on public.memberships for delete to authenticated
  using (public.is_project_owner(project_id) or user_id = auth.uid());

-- invites: owners only
create policy invites_select on public.invites for select to authenticated
  using (public.is_project_owner(project_id));
create policy invites_insert on public.invites for insert to authenticated
  with check (public.is_project_owner(project_id) and created_by = auth.uid() and uses = 0 and revoked_at is null);
create policy invites_update on public.invites for update to authenticated
  using (public.is_project_owner(project_id)) with check (public.is_project_owner(project_id));
create policy invites_delete on public.invites for delete to authenticated
  using (public.is_project_owner(project_id));

-- phases and areas: everyone reads, owners edit
create policy phases_select on public.phases for select to authenticated using (public.is_project_member(project_id));
create policy phases_write on public.phases for all to authenticated
  using (public.is_project_owner(project_id)) with check (public.is_project_owner(project_id));
create policy areas_select on public.areas for select to authenticated using (public.is_project_member(project_id));
create policy areas_write on public.areas for all to authenticated
  using (public.is_project_owner(project_id)) with check (public.is_project_owner(project_id));

-- tasks: everyone reads, builders edit
create policy tasks_select on public.tasks for select to authenticated using (public.is_project_member(project_id));
create policy tasks_write on public.tasks for all to authenticated
  using (public.can_build(project_id)) with check (public.can_build(project_id));

-- claims: everyone reads; a builder writes only their own
create policy claims_select on public.claims for select to authenticated using (public.is_project_member(project_id));
create policy claims_insert on public.claims for insert to authenticated
  with check (public.can_build(project_id) and user_id = auth.uid());
create policy claims_update on public.claims for update to authenticated
  using (public.can_build(project_id) and user_id = auth.uid())
  with check (public.can_build(project_id) and user_id = auth.uid());

-- claim children: readable by members, written by the claim's owner
create function public.owns_claim(target_claim_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.claims c
    where c.id = target_claim_id and c.user_id = auth.uid() and public.can_build(c.project_id)
  )
$$;

create policy leases_select on public.leases for select to authenticated using (public.is_project_member(project_id));
create policy leases_write on public.leases for all to authenticated
  using (public.owns_claim(claim_id)) with check (public.owns_claim(claim_id));
create policy sync_reports_select on public.sync_reports for select to authenticated using (public.is_project_member(project_id));
create policy sync_reports_insert on public.sync_reports for insert to authenticated with check (public.owns_claim(claim_id));
create policy contract_changes_select on public.contract_changes for select to authenticated using (public.is_project_member(project_id));
create policy contract_changes_insert on public.contract_changes for insert to authenticated with check (public.owns_claim(claim_id));

-- merge_queue and releases: read-only to members; the worker writes with the service role
create policy merge_queue_select on public.merge_queue for select to authenticated using (public.is_project_member(project_id));
create policy releases_select on public.releases for select to authenticated using (public.is_project_member(project_id));

-- events: members read; builders append as themselves
create policy events_select on public.events for select to authenticated using (public.is_project_member(project_id));
create policy events_insert on public.events for insert to authenticated
  with check (public.can_build(project_id) and actor_id = auth.uid());

-- Explicit grants rather than relying on platform defaults.
revoke all on all tables in schema public from anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
revoke execute on all functions in schema public from public, anon;
grant execute on function public.project_role(uuid), public.is_project_member(uuid), public.can_build(uuid),
  public.is_project_owner(uuid), public.shares_project_with(uuid), public.owns_claim(uuid) to authenticated;
