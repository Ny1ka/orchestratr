-- M2 coordination: claims, leases, heartbeats, sync reports, contract changes and merge requests.
-- Every client (CLI, MCP server, dashboard) calls these same functions, so the rules live in one place.

alter table public.claims add column progress_note text check (progress_note is null or char_length(progress_note) <= 200);
alter table public.claims add column progress_at timestamptz;

-- Coordination functions log their own event (claim_started, merge_queued...), so the generic task_moved
-- event is skipped for the card moves they cause.
create or replace function public.log_task_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.events (project_id, actor_id, agent, type, payload_json)
    values (new.project_id, auth.uid(), 'human', 'task_created',
            jsonb_build_object('task_id', new.id, 'task_number', new.number, 'title', new.title));
  elsif new.status is distinct from old.status and coalesce(current_setting('orx.coordinated_move', true), '') <> 'on' then
    insert into public.events (project_id, actor_id, agent, type, payload_json)
    values (new.project_id, auth.uid(), 'human', 'task_moved',
            jsonb_build_object('task_id', new.id, 'task_number', new.number, 'title', new.title,
                               'from', old.status, 'to', new.status));
  end if;
  return new;
end;
$$;

create function public.task_default_globs(target_task_id uuid) returns text[]
language sql stable security invoker set search_path = '' as $$
  select coalesce(array_agg(distinct glob), '{}')
  from public.tasks t
  cross join lateral unnest(t.area_ids) as area_id
  join public.areas a on a.id = area_id
  cross join lateral unnest(a.globs) as glob
  where t.id = target_task_id
$$;

-- A free task to offer instead: ready before backlog, current phase first, then priority and board order.
create function public.suggest_free_task(target_project_id uuid, excluding_task_id uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('task_id', t.id, 'number', t.number, 'title', t.title)
  from public.tasks t
  left join public.phases p on p.id = t.phase_id
  where t.project_id = target_project_id
    and t.id <> excluding_task_id
    and t.status in ('ready', 'backlog')
    and not exists (select 1 from public.claims c where c.task_id = t.id and c.state = 'active')
  order by (t.status = 'ready') desc, (p.status = 'current') desc nulls last, t.priority desc, t."order", t.number
  limit 1
$$;

create function public.claim_task(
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

  -- Exclusive areas (Studio assets and the like) belong to one active claim at a time.
  select a.name as area_name, u.display_name as holder_name into locked
  from public.areas a
  join public.tasks other on other.project_id = task.project_id and a.id = any(other.area_ids) and other.id <> task.id
  join public.claims c on c.task_id = other.id and c.state = 'active'
  join public.users u on u.id = c.user_id
  where a.exclusive and a.id = any(task.area_ids)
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

create function public.heartbeat(claim_ids uuid[]) returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  touched integer;
begin
  update public.claims set last_heartbeat = now()
  where id = any(claim_ids) and user_id = auth.uid() and state = 'active';
  get diagnostics touched = row_count;
  update public.leases set expires_at = now() + interval '4 hours'
  where claim_id = any(claim_ids)
    and exists (select 1 from public.claims c where c.id = claim_id and c.user_id = auth.uid() and c.state = 'active');
  return touched;
end;
$$;

create function public.release_claim(target_claim_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  claim public.claims;
begin
  select * into claim from public.claims c where c.id = target_claim_id and c.user_id = auth.uid() and c.state = 'active';
  if not found then
    raise exception 'No active claim of yours with that id' using errcode = 'P0002';
  end if;
  perform set_config('orx.coordinated_move', 'on', true);
  update public.claims set state = 'released' where id = claim.id;
  delete from public.leases where claim_id = claim.id;
  delete from public.merge_queue where claim_id = claim.id and state = 'queued';
  update public.tasks
  set status = case when status in ('in_progress', 'in_review') then 'ready'::public.task_status else status end,
      assignee_id = case when assignee_id = auth.uid() then null else assignee_id end
  where id = claim.task_id;
end;
$$;

create function public.declare_files(target_claim_id uuid, extra_globs text[]) returns text[]
language plpgsql security invoker set search_path = '' as $$
declare
  claim public.claims;
  merged text[];
begin
  select * into claim from public.claims c where c.id = target_claim_id and c.user_id = auth.uid() and c.state = 'active';
  if not found then
    raise exception 'No active claim of yours with that id' using errcode = 'P0002';
  end if;
  update public.leases set globs = array(select distinct g from unnest(globs || extra_globs) as g order by g),
                           expires_at = now() + interval '4 hours'
  where claim_id = claim.id
  returning globs into merged;
  if merged is null then
    insert into public.leases (project_id, claim_id, globs)
    values (claim.project_id, claim.id, array(select distinct g from unnest(extra_globs) as g order by g))
    returning globs into merged;
  end if;
  return merged;
end;
$$;

-- Everyone's active work in one call: who, which task, which branch, which globs.
create function public.active_work(target_project_id uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'claim_id', c.id, 'task_id', c.task_id, 'number', t.number, 'title', t.title, 'user_id', c.user_id,
    'user_name', u.display_name, 'agent', c.agent, 'branch', c.branch, 'started_at', c.started_at,
    'last_heartbeat', c.last_heartbeat, 'progress_note', c.progress_note,
    'globs', coalesce((select to_jsonb(l.globs) from public.leases l where l.claim_id = c.id limit 1), '[]'::jsonb)
  ) order by c.started_at), '[]'::jsonb)
  from public.claims c
  join public.tasks t on t.id = c.task_id
  join public.users u on u.id = c.user_id
  where c.project_id = target_project_id and c.state = 'active'
$$;

create function public.list_tasks(target_project_id uuid, only_statuses public.task_status[] default null) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'task_id', t.id, 'number', t.number, 'title', t.title, 'status', t.status, 'description', t.description,
    'phase', p.name, 'assignee', assignee.display_name,
    'areas', coalesce((select jsonb_agg(a.name order by a.name) from public.areas a where a.id = any(t.area_ids)), '[]'::jsonb),
    'claimed_by', holder.display_name
  ) order by (t.status = 'ready') desc, (p.status = 'current') desc nulls last, t.priority desc, t."order", t.number), '[]'::jsonb)
  from public.tasks t
  left join public.phases p on p.id = t.phase_id
  left join public.users assignee on assignee.id = t.assignee_id
  left join lateral (
    select u.display_name from public.claims c join public.users u on u.id = c.user_id
    where c.task_id = t.id and c.state = 'active' limit 1
  ) holder on true
  where t.project_id = target_project_id and (only_statuses is null or t.status = any(only_statuses))
$$;

create function public.project_context(target_project_id uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'project', jsonb_build_object('id', pr.id, 'name', pr.name, 'slug', pr.slug, 'version', pr.current_version,
                                  'default_branch', pr.default_branch, 'template', pr.template, 'repo', pr.repo_full_name),
    'my_role', public.project_role(pr.id),
    'phases', coalesce((select jsonb_agg(jsonb_build_object('name', p.name, 'status', p.status, 'target_date', p.target_date) order by p."order")
                        from public.phases p where p.project_id = pr.id), '[]'::jsonb),
    'areas', coalesce((select jsonb_agg(jsonb_build_object('name', a.name, 'globs', a.globs, 'exclusive', a.exclusive) order by a.name)
                       from public.areas a where a.project_id = pr.id), '[]'::jsonb),
    'active_work', public.active_work(pr.id),
    'contract_changes', coalesce((
      select jsonb_agg(jsonb_build_object('id', cc.id, 'kind', cc.kind, 'name', cc.name, 'summary', cc.summary,
                                          'by', u.display_name, 'task', t.title, 'at', cc.created_at,
                                          'acknowledged', auth.uid() = any(cc.acknowledged_by)) order by cc.created_at desc)
      from public.contract_changes cc
      join public.claims c on c.id = cc.claim_id
      join public.users u on u.id = c.user_id
      join public.tasks t on t.id = c.task_id
      where cc.project_id = pr.id and cc.created_at > now() - interval '14 days'), '[]'::jsonb)
  )
  from public.projects pr
  where pr.id = target_project_id
$$;

create function public.acknowledge_contract_changes(change_ids uuid[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  touched integer;
begin
  update public.contract_changes
  set acknowledged_by = array_append(acknowledged_by, auth.uid())
  where id = any(change_ids) and public.is_project_member(project_id) and not (auth.uid() = any(acknowledged_by));
  get diagnostics touched = row_count;
  return touched;
end;
$$;

create function public.log_progress(target_claim_id uuid, note text) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  update public.claims set progress_note = left(btrim(note), 200), progress_at = now(), last_heartbeat = now()
  where id = target_claim_id and user_id = auth.uid() and state = 'active';
  if not found then
    raise exception 'No active claim of yours with that id' using errcode = 'P0002';
  end if;
end;
$$;

-- The merge queue is otherwise worker-only, so joining it goes through this definer function.
create function public.request_merge(target_claim_id uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  claim public.claims;
  existing integer;
  next_position integer;
  task_title text;
  task_number integer;
begin
  select * into claim from public.claims c where c.id = target_claim_id and c.user_id = auth.uid() and c.state = 'active';
  if not found or not public.can_build(claim.project_id) then
    raise exception 'No active claim of yours with that id' using errcode = 'P0002';
  end if;

  select q.position into existing from public.merge_queue q where q.claim_id = claim.id and q.state in ('queued', 'rebasing', 'checking');
  if existing is not null then
    return existing;
  end if;

  perform pg_advisory_xact_lock(hashtext(claim.project_id::text));
  select coalesce(max(q.position), 0) + 1 into next_position
  from public.merge_queue q where q.project_id = claim.project_id and q.state in ('queued', 'rebasing', 'checking');

  perform set_config('orx.coordinated_move', 'on', true);
  insert into public.merge_queue (project_id, claim_id, position, state) values (claim.project_id, claim.id, next_position, 'queued');
  update public.tasks set status = 'in_review' where id = claim.task_id and status <> 'done';
  update public.claims set last_heartbeat = now() where id = claim.id;

  select t.title, t.number into task_title, task_number from public.tasks t where t.id = claim.task_id;
  insert into public.events (project_id, actor_id, agent, type, payload_json)
  values (claim.project_id, claim.user_id, claim.agent, 'merge_queued',
          jsonb_build_object('task_id', claim.task_id, 'task_number', task_number, 'title', task_title,
                             'branch', claim.branch, 'position', next_position));
  return next_position;
end;
$$;

-- Overlap and conflict reports reach the activity feed when a claim's state changes, not on every heartbeat.
create function public.log_sync_report() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  previous public.sync_result;
  claim public.claims;
  task_title text;
  task_number integer;
begin
  select r.result into previous from public.sync_reports r
  where r.claim_id = new.claim_id and r.id <> new.id order by r.created_at desc limit 1;
  if new.result = 'clean' or new.result is not distinct from previous then
    return new;
  end if;
  select * into claim from public.claims c where c.id = new.claim_id;
  select t.title, t.number into task_title, task_number from public.tasks t where t.id = claim.task_id;
  insert into public.events (project_id, actor_id, agent, type, payload_json)
  values (new.project_id, claim.user_id, claim.agent,
          case when new.result = 'conflict' then 'sync_conflict' else 'sync_overlap' end,
          jsonb_build_object('task_id', claim.task_id, 'task_number', task_number, 'title', task_title, 'branch', claim.branch,
                             'area', new.details_json ->> 'area',
                             'files', jsonb_array_length(coalesce(new.details_json -> 'files', '[]'::jsonb))));
  return new;
end;
$$;

create trigger sync_reports_log after insert on public.sync_reports
for each row execute function public.log_sync_report();

create function public.log_contract_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  claim public.claims;
begin
  select * into claim from public.claims c where c.id = new.claim_id;
  insert into public.events (project_id, actor_id, agent, type, payload_json)
  values (new.project_id, claim.user_id, claim.agent, 'contract_changed',
          jsonb_build_object('kind', new.kind, 'name', new.name, 'summary', new.summary, 'branch', claim.branch));
  return new;
end;
$$;

create trigger contract_changes_log after insert on public.contract_changes
for each row execute function public.log_contract_change();

revoke execute on function public.log_sync_report(), public.log_contract_change() from public, anon, authenticated;
revoke execute on function
  public.task_default_globs(uuid), public.suggest_free_task(uuid, uuid),
  public.claim_task(uuid, public.agent_kind, text, text, text[]), public.heartbeat(uuid[]), public.release_claim(uuid),
  public.declare_files(uuid, text[]), public.active_work(uuid), public.list_tasks(uuid, public.task_status[]),
  public.project_context(uuid), public.acknowledge_contract_changes(uuid[]), public.log_progress(uuid, text),
  public.request_merge(uuid)
from public, anon;
grant execute on function
  public.task_default_globs(uuid), public.suggest_free_task(uuid, uuid),
  public.claim_task(uuid, public.agent_kind, text, text, text[]), public.heartbeat(uuid[]), public.release_claim(uuid),
  public.declare_files(uuid, text[]), public.active_work(uuid), public.list_tasks(uuid, public.task_status[]),
  public.project_context(uuid), public.acknowledge_contract_changes(uuid[]), public.log_progress(uuid, text),
  public.request_merge(uuid)
to authenticated;
