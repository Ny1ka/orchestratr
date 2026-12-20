-- Collaborators connect repositories they don't own, and projects are deleted only with the team's say.

------------------------------------------------------------------------------------------------------------------------
-- 1. Repositories shared with a person.
--
-- GitHub lets only a repository's owner install an App on it. A collaborator uses the owner's installation instead:
-- when they connect GitHub, the github-link function asks GitHub, with their own short-lived token, which
-- installations and repositories they can reach and with what permission, and records the ones they can push to.
-- /connect checks the permission again, live, before Orchestratr commits anything.

-- Whether the installation is on the person's own GitHub account (they own every repository in it).
alter table public.github_installations add column owned boolean not null default false;
-- People see their own connections (the select policy is in 20261220000011) in their account settings.
grant select on public.github_installations to authenticated;

create table public.github_repo_access (
  user_id uuid not null,
  installation_id bigint not null,
  repo_full_name text not null check (repo_full_name ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}$'),
  default_branch text not null default 'main' check (char_length(default_branch) between 1 and 255),
  private boolean not null default false,
  admin boolean not null default false,
  checked_at timestamptz not null default now(),
  primary key (user_id, repo_full_name),
  foreign key (installation_id, user_id) references public.github_installations (installation_id, user_id) on delete cascade
);
alter table public.github_repo_access enable row level security;
revoke all on public.github_repo_access from anon, authenticated;
grant select, insert, update, delete on public.github_repo_access to service_role;

-- Replaces what one person can reach with what GitHub just told the github-link function, in one transaction.
-- installations: [{ "id": 1, "account": "login", "owned": true, "repos": [{ "fullName", "defaultBranch", "private", "admin" }] }]
create function public.save_github_access(target_user_id uuid, installations jsonb) returns void
language plpgsql set search_path = '' as $$
declare
  installation jsonb;
  repo jsonb;
begin
  delete from public.github_installations
  where user_id = target_user_id
    and installation_id not in (select (value ->> 'id')::bigint from jsonb_array_elements(installations));
  delete from public.github_repo_access where user_id = target_user_id;
  for installation in select value from jsonb_array_elements(installations) loop
    insert into public.github_installations (installation_id, user_id, account_login, owned)
    values ((installation ->> 'id')::bigint, target_user_id, left(installation ->> 'account', 100), coalesce((installation ->> 'owned')::boolean, false))
    on conflict (installation_id, user_id) do update set account_login = excluded.account_login, owned = excluded.owned;
    for repo in select value from jsonb_array_elements(coalesce(installation -> 'repos', '[]'::jsonb)) loop
      insert into public.github_repo_access (user_id, installation_id, repo_full_name, default_branch, private, admin)
      values (target_user_id, (installation ->> 'id')::bigint, repo ->> 'fullName', coalesce(repo ->> 'defaultBranch', 'main'),
              coalesce((repo ->> 'private')::boolean, false), coalesce((repo ->> 'admin')::boolean, false))
      on conflict (user_id, repo_full_name) do nothing;
    end loop;
  end loop;
end;
$$;
revoke all on function public.save_github_access(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.save_github_access(uuid, jsonb) to service_role;

-- Linking a repository records whether the person linking it administers it. Branch protection changes the
-- repository's own settings, so the worker turns it on only then; otherwise the project says it's the owner's call.
drop function public.connect_project_repo(uuid, text, text, bigint);
create function public.connect_project_repo(target_project_id uuid, repo text, branch text, installation bigint, repo_admin boolean)
returns void
language plpgsql set search_path = '' as $$
begin
  update public.projects set repo_full_name = repo, default_branch = branch where id = target_project_id;
  update public.projects
  set github_installation_id = installation,
      github_protection = case when repo_admin then null else 'unavailable' end,
      github_protection_note = case when repo_admin then null
        else 'Only an admin of the repository can turn on branch protection. The orx hooks and the merge queue still guard the branch.' end,
      repo_setup_at = null, repo_setup_note = null
  where id = target_project_id;
end;
$$;
revoke all on function public.connect_project_repo(uuid, text, text, bigint, boolean) from public, anon, authenticated;
grant execute on function public.connect_project_repo(uuid, text, text, bigint, boolean) to service_role;

------------------------------------------------------------------------------------------------------------------------
-- 2. Deleting a project.
--
-- An owner asks (typing the project's name). Every other owner must approve; builders approve or object, and a
-- builder who hasn't answered in 7 days counts as approving. One objection cancels the request. Once agreed, the
-- project goes to the trash: hidden from everyone, restorable by an owner for 30 days, then deleted for good. A project
-- with no one else to ask goes straight to the trash. The GitHub repository is never touched.

alter table public.projects
  add column deletion_requested_at timestamptz,
  add column deletion_requested_by uuid references public.users (id) on delete set null,
  add column deleted_at timestamptz,
  add column purge_after timestamptz;

create table public.project_deletion_votes (
  project_id uuid not null references public.projects (id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  voted_at timestamptz not null default now(),
  primary key (project_id, user_id)
);
alter table public.project_deletion_votes enable row level security;
create policy project_deletion_votes_select on public.project_deletion_votes for select to authenticated
  using (public.is_project_member(project_id));
revoke insert, update, delete on public.project_deletion_votes from anon, authenticated;
grant select on public.project_deletion_votes to authenticated;
grant select, insert, update, delete on public.project_deletion_votes to service_role;

-- Projects are deleted only through the functions below.
drop policy projects_delete on public.projects;
revoke delete on public.projects from authenticated;

-- A project in the trash belongs to no one: every policy and helper built on project_role() stops seeing it.
create or replace function public.project_role(target_project_id uuid) returns public.member_role
language sql stable security definer set search_path = '' as $$
  select m.role from public.memberships m
  join public.projects p on p.id = m.project_id
  where m.project_id = target_project_id and m.user_id = auth.uid() and p.deleted_at is null
$$;

-- While a deletion is waiting, nobody starts new work in the project, and nobody joins one in the trash.
create function public.pause_work_during_deletion() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.projects p where p.id = new.project_id and (p.deletion_requested_at is not null or p.deleted_at is not null)) then
    raise exception 'This project is being deleted, so new claims are paused' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger claims_pause_during_deletion before insert on public.claims
for each row execute function public.pause_work_during_deletion();

create function public.refuse_joining_trashed_project() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.projects p where p.id = new.project_id and p.deleted_at is not null) then
    raise exception 'This project was deleted' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger memberships_refuse_trashed before insert on public.memberships
for each row execute function public.refuse_joining_trashed_project();

-- Moves an agreed deletion to the trash. Called after every vote and change, and hourly for the 7-day rule.
create function public.settle_project_deletion(target_project_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  project public.projects;
  owners_waiting integer;
  builders_waiting integer;
begin
  select * into project from public.projects where id = target_project_id for update;
  if project.id is null or project.deletion_requested_at is null or project.deleted_at is not null then
    return false;
  end if;

  select
    count(*) filter (where m.role = 'owner' and v.user_id is null),
    count(*) filter (where m.role = 'builder' and v.user_id is null)
  into owners_waiting, builders_waiting
  from public.memberships m
  left join public.project_deletion_votes v on v.project_id = m.project_id and v.user_id = m.user_id
  where m.project_id = target_project_id;

  if owners_waiting > 0 or (builders_waiting > 0 and now() < project.deletion_requested_at + interval '7 days') then
    return false;
  end if;

  update public.projects set deleted_at = now(), purge_after = now() + interval '30 days' where id = target_project_id;
  update public.claims set state = 'released' where project_id = target_project_id and state in ('active', 'stale');
  update public.merge_queue set state = 'cancelled' where project_id = target_project_id and state in ('queued', 'rebasing', 'checking');
  insert into public.events (project_id, actor_id, type, payload_json)
  values (target_project_id, null, 'project_deleted', jsonb_build_object('purge_after', now() + interval '30 days'));
  return true;
end;
$$;

create function public.request_project_deletion(target_project_id uuid, confirm_name text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  project public.projects;
begin
  if public.project_role(target_project_id) is distinct from 'owner' then
    raise exception 'Only an owner can delete this project' using errcode = '42501';
  end if;
  select * into project from public.projects where id = target_project_id for update;
  if project.deletion_requested_at is not null then
    raise exception 'Deleting this project was already asked for' using errcode = 'P0001';
  end if;
  if btrim(coalesce(confirm_name, '')) <> project.name then
    raise exception 'Type the project''s name exactly to delete it' using errcode = 'P0001';
  end if;

  update public.projects set deletion_requested_at = now(), deletion_requested_by = caller where id = target_project_id;
  delete from public.project_deletion_votes where project_id = target_project_id;
  insert into public.project_deletion_votes (project_id, user_id) values (target_project_id, caller);
  insert into public.events (project_id, actor_id, type) values (target_project_id, caller, 'deletion_requested');
  return case when public.settle_project_deletion(target_project_id) then 'deleted' else 'waiting' end;
end;
$$;

-- approve = false is an objection: it cancels the request for everyone.
create function public.vote_project_deletion(target_project_id uuid, approve boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  caller_role public.member_role := public.project_role(target_project_id);
begin
  if caller_role is null or caller_role = 'viewer' then
    raise exception 'Only owners and builders have a say in deleting this project' using errcode = '42501';
  end if;
  if not exists (select 1 from public.projects where id = target_project_id and deletion_requested_at is not null) then
    raise exception 'Nobody has asked to delete this project' using errcode = 'P0001';
  end if;

  if not approve then
    update public.projects set deletion_requested_at = null, deletion_requested_by = null where id = target_project_id;
    delete from public.project_deletion_votes where project_id = target_project_id;
    insert into public.events (project_id, actor_id, type) values (target_project_id, caller, 'deletion_objected');
    return 'kept';
  end if;

  insert into public.project_deletion_votes (project_id, user_id) values (target_project_id, caller) on conflict do nothing;
  insert into public.events (project_id, actor_id, type) values (target_project_id, caller, 'deletion_approved');
  return case when public.settle_project_deletion(target_project_id) then 'deleted' else 'waiting' end;
end;
$$;

-- The person who asked, or any owner, can take the request back.
create function public.cancel_project_deletion(target_project_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
begin
  if not exists (
    select 1 from public.projects p
    where p.id = target_project_id and p.deletion_requested_at is not null and p.deleted_at is null
      and (public.project_role(target_project_id) = 'owner' or p.deletion_requested_by = caller)
  ) then
    raise exception 'There is no deletion request you can cancel' using errcode = 'P0001';
  end if;
  update public.projects set deletion_requested_at = null, deletion_requested_by = null where id = target_project_id;
  delete from public.project_deletion_votes where project_id = target_project_id;
  insert into public.events (project_id, actor_id, type) values (target_project_id, caller, 'deletion_cancelled');
end;
$$;

-- Projects in the trash that the caller owned, newest first.
create function public.my_deleted_projects()
returns table (id uuid, name text, slug text, deleted_at timestamptz, purge_after timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.id, p.name, p.slug, p.deleted_at, p.purge_after
  from public.projects p
  join public.memberships m on m.project_id = p.id and m.user_id = auth.uid() and m.role = 'owner'
  where p.deleted_at is not null and p.purge_after > now()
  order by p.deleted_at desc
$$;

create function public.restore_project(target_project_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  restored_slug text;
begin
  update public.projects p
  set deleted_at = null, purge_after = null, deletion_requested_at = null, deletion_requested_by = null
  where p.id = target_project_id and p.deleted_at is not null and p.purge_after > now()
    and exists (select 1 from public.memberships m where m.project_id = p.id and m.user_id = caller and m.role = 'owner')
  returning p.slug into restored_slug;
  if restored_slug is null then
    raise exception 'Only an owner can restore this project, within 30 days of deleting it' using errcode = 'P0001';
  end if;
  delete from public.project_deletion_votes where project_id = target_project_id;
  insert into public.events (project_id, actor_id, type) values (target_project_id, caller, 'project_restored');
  return restored_slug;
end;
$$;

-- Leaving: claims are let go, and a waiting deletion no longer waits on the person who left.
create function public.leave_project(target_project_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  caller_role public.member_role := public.project_role(target_project_id);
begin
  if caller_role is null then
    raise exception 'You are not in this project' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.memberships where project_id = target_project_id and user_id <> caller) then
    raise exception 'You are the only one in this project. Delete it instead' using errcode = 'P0001';
  end if;
  if caller_role = 'owner' and not exists (
    select 1 from public.memberships m where m.project_id = target_project_id and m.user_id <> caller and m.role = 'owner'
  ) then
    raise exception 'Make someone else an owner before you leave' using errcode = 'P0001';
  end if;

  update public.claims set state = 'released' where project_id = target_project_id and user_id = caller and state in ('active', 'stale');
  delete from public.project_deletion_votes where project_id = target_project_id and user_id = caller;
  delete from public.memberships where project_id = target_project_id and user_id = caller;
  insert into public.events (project_id, actor_id, type) values (target_project_id, caller, 'member_left');
  perform public.settle_project_deletion(target_project_id);
end;
$$;

-- Hourly: deletions whose 7 days are up go to the trash, and the trash older than 30 days is deleted for good.
create function public.process_project_deletions() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  waiting uuid;
  trashed integer := 0;
  purged integer;
begin
  for waiting in select id from public.projects where deletion_requested_at is not null and deleted_at is null loop
    if public.settle_project_deletion(waiting) then
      trashed := trashed + 1;
    end if;
  end loop;
  delete from public.projects where deleted_at is not null and purge_after <= now();
  get diagnostics purged = row_count;
  return jsonb_build_object('trashed', trashed, 'purged', purged);
end;
$$;

revoke all on function public.pause_work_during_deletion(), public.refuse_joining_trashed_project() from public, anon, authenticated;
revoke all on function public.settle_project_deletion(uuid), public.process_project_deletions() from public, anon, authenticated;
grant execute on function public.process_project_deletions() to service_role;
revoke all on function public.request_project_deletion(uuid, text), public.vote_project_deletion(uuid, boolean),
  public.cancel_project_deletion(uuid), public.my_deleted_projects(), public.restore_project(uuid), public.leave_project(uuid)
  from public, anon;
grant execute on function public.request_project_deletion(uuid, text), public.vote_project_deletion(uuid, boolean),
  public.cancel_project_deletion(uuid), public.my_deleted_projects(), public.restore_project(uuid), public.leave_project(uuid)
  to authenticated;

-- The hourly pass runs inside Postgres (pg_cron), so nothing else has to be hosted. Skipped where pg_cron isn't
-- available (the test database); the waiting rule is also checked after every vote.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('orchestratr-project-deletions', '17 * * * *', 'select public.process_project_deletions()');
  end if;
end;
$$;
