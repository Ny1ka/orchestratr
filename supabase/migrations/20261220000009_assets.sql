-- M4: exclusive asset areas. Overlapping exclusive areas lock each other, not only identical ones.

-- The literal part of a glob, up to its first wildcard.
create function public.glob_literal_prefix(glob text) returns text
language sql immutable set search_path = '' as $$
  select coalesce(substring(glob from '^[^*?\[]*'), '')
$$;

-- Conservative overlap, mirroring packages/core globsOverlap: two literal paths overlap only when equal;
-- otherwise the literal prefixes overlap when one starts with the other.
create function public.globs_may_overlap(left_globs text[], right_globs text[]) returns boolean
language sql immutable set search_path = '' as $$
  select exists (
    select 1
    from unnest(left_globs) as l(glob), unnest(right_globs) as r(glob)
    where case
      when l.glob !~ '[*?\[]' and r.glob !~ '[*?\[]' then l.glob = r.glob
      else starts_with(public.glob_literal_prefix(l.glob), public.glob_literal_prefix(r.glob))
        or starts_with(public.glob_literal_prefix(r.glob), public.glob_literal_prefix(l.glob))
    end
  )
$$;

create or replace function public.claim_task(
  target_task_id uuid,
  claim_agent public.agent_kind,
  claim_branch text,
  claim_worktree_path text,
  claim_globs text[]
) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  caller uuid := auth.uid();
  task public.tasks;
  holder record;
  locked record;
  new_claim_id uuid;
  new_lease_id uuid;
  lease_globs text[];
begin
  if caller is null then
    raise exception 'Sign in to claim a task' using errcode = '42501';
  end if;
  -- Branch names end up in other people's git commands, so keep them to plain orx/ names.
  if claim_branch !~ '^orx/[a-z0-9][a-z0-9._/-]{0,120}$' or claim_branch ~ '\.\.|//|\.lock$|/$' then
    raise exception 'Branch names must look like orx/42-short-title' using errcode = '22023';
  end if;

  select * into task from public.tasks t where t.id = target_task_id;
  if not found then
    raise exception 'Task not found' using errcode = 'P0002';
  end if;
  if not public.can_build(task.project_id) then
    raise exception 'Only builders can claim tasks' using errcode = '42501';
  end if;
  select * into task from public.tasks t where t.id = target_task_id for update;
  perform set_config('orx.coordinated_move', 'on', true);
  if task.status = 'done' then
    return jsonb_build_object('status', 'unavailable', 'reason', 'done',
                              'suggestion', public.suggest_free_task(task.project_id, task.id));
  end if;

  select c.id, c.user_id, c.branch, c.started_at, u.display_name into holder
  from public.claims c join public.users u on u.id = c.user_id
  where c.task_id = task.id and c.state = 'active';
  if found then
    if holder.user_id = caller then
      return jsonb_build_object('status', 'already_yours', 'claim_id', holder.id, 'branch', holder.branch);
    end if;
    return jsonb_build_object('status', 'taken', 'claimant', holder.display_name, 'claimed_at', holder.started_at,
                              'branch', holder.branch, 'suggestion', public.suggest_free_task(task.project_id, task.id));
  end if;

  -- Exclusive areas (Studio assets and the like) belong to one active claim at a time. "Assets" (assets/**) and
  -- "Assets/Map" (assets/Map.rbxm) cover the same files, so overlapping exclusive areas lock each other too.
  select held.name as area_name, u.display_name as holder_name into locked
  from public.areas mine
  join public.areas held on held.project_id = task.project_id and held.exclusive
    and (held.id = mine.id or public.globs_may_overlap(held.globs, mine.globs))
  join public.tasks other on other.project_id = task.project_id and held.id = any(other.area_ids) and other.id <> task.id
  join public.claims c on c.task_id = other.id and c.state = 'active'
  join public.users u on u.id = c.user_id
  where mine.exclusive and mine.id = any(task.area_ids)
  limit 1;
  if found then
    return jsonb_build_object('status', 'area_locked', 'area', locked.area_name, 'claimant', locked.holder_name,
                              'suggestion', public.suggest_free_task(task.project_id, task.id));
  end if;

  lease_globs := coalesce(nullif(claim_globs, '{}'), public.task_default_globs(task.id));

  begin
    insert into public.claims (project_id, task_id, user_id, agent, branch, worktree_path)
    values (task.project_id, task.id, caller, claim_agent, claim_branch, claim_worktree_path)
    returning id into new_claim_id;
  exception when unique_violation then
    select u.display_name into holder from public.claims c join public.users u on u.id = c.user_id
    where c.task_id = task.id and c.state = 'active';
    return jsonb_build_object('status', 'taken', 'claimant', holder.display_name,
                              'suggestion', public.suggest_free_task(task.project_id, task.id));
  end;

  insert into public.leases (project_id, claim_id, globs) values (task.project_id, new_claim_id, lease_globs)
  returning id into new_lease_id;

  update public.tasks
  set status = case when status in ('backlog', 'ready') then 'in_progress'::public.task_status else status end,
      assignee_id = caller
  where id = task.id;

  return jsonb_build_object('status', 'claimed', 'claim_id', new_claim_id, 'lease_id', new_lease_id,
                            'project_id', task.project_id, 'task_id', task.id, 'number', task.number,
                            'title', task.title, 'branch', claim_branch, 'globs', to_jsonb(lease_globs));
end;
$$;

-- One area per name in a project, so "Assets/Map" means one thing.
create unique index areas_project_name_key on public.areas (project_id, lower(name));
