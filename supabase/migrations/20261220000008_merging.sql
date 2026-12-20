-- M3: GitHub App link, merge queue worker state, releases from tags, webhook inbox.

-- GitHub link. Only the web app's verified install flow and the worker (service role) write these.
alter table public.projects
  add column github_installation_id bigint,
  add column github_protection text check (github_protection in ('on', 'unavailable', 'failed')),
  add column github_protection_note text check (char_length(github_protection_note) <= 300);

-- Owners edit project details, never the GitHub link, the version (it mirrors tags) or task numbering.
revoke update on public.projects from authenticated;
grant update (name, repo_full_name, default_branch, template) on public.projects to authenticated;

-- A different repo or branch is a different link: drop the installation and protection state.
create function public.forget_github_link() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.repo_full_name is distinct from old.repo_full_name then
    new.github_installation_id := null;
    new.github_protection := null;
    new.github_protection_note := null;
  elsif new.default_branch is distinct from old.default_branch then
    new.github_protection := null;
    new.github_protection_note := null;
  end if;
  return new;
end;
$$;

create trigger projects_forget_github_link before update of repo_full_name, default_branch on public.projects
for each row execute function public.forget_github_link();

alter table public.merge_queue
  add column head_sha text,
  add column base_sha text,
  add column merged_sha text,
  add column report_json jsonb not null default '{}',
  add column attempts integer not null default 0,
  add column checks_started_at timestamptz,
  add column locked_until timestamptz,
  add column updated_at timestamptz not null default now();

create trigger merge_queue_touch before update on public.merge_queue
for each row execute function public.touch_updated_at();

alter table public.releases
  add column previous_tag text,
  add column files_changed integer not null default 0,
  add column task_numbers integer[] not null default '{}';

-- GitHub webhooks land here (web app, service role) and the worker processes them.
create table public.github_inbox (
  id bigint generated always as identity primary key,
  delivery_id text not null unique,
  event text not null,
  payload jsonb not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  error text
);
create index github_inbox_pending_idx on public.github_inbox (id) where processed_at is null;
alter table public.github_inbox enable row level security;
revoke all on public.github_inbox from anon, authenticated;

-- Keep queue positions 1..n among live entries after one leaves.
create function public.compact_merge_queue(target_project_id uuid) returns void
language sql set search_path = '' as $$
  update public.merge_queue q set position = ranked.new_position
  from (
    select id, row_number() over (order by position, created_at) as new_position
    from public.merge_queue
    where project_id = target_project_id and state in ('queued', 'rebasing', 'checking')
  ) ranked
  where q.id = ranked.id and q.position <> ranked.new_position
$$;

-- The worker's next job: the head of a linked project's queue whose lock has run out.
create function public.merge_queue_next(lock_seconds integer) returns jsonb
language plpgsql set search_path = '' as $$
declare
  entry public.merge_queue;
  result jsonb;
begin
  select q.* into entry
  from public.merge_queue q
  join public.projects p on p.id = q.project_id
  where q.state in ('queued', 'rebasing', 'checking')
    and p.github_installation_id is not null and p.repo_full_name is not null
    and (q.locked_until is null or q.locked_until < now())
    and q.position = (select min(o.position) from public.merge_queue o
                      where o.project_id = q.project_id and o.state in ('queued', 'rebasing', 'checking'))
  order by q.locked_until nulls first, q.created_at
  limit 1
  for update of q skip locked;
  if not found then
    return null;
  end if;

  update public.merge_queue set locked_until = now() + make_interval(secs => lock_seconds)
  where id = entry.id;

  select jsonb_build_object(
    'id', entry.id, 'state', entry.state, 'pr_number', entry.pr_number, 'head_sha', entry.head_sha,
    'base_sha', entry.base_sha, 'checks_started_at', entry.checks_started_at, 'attempts', entry.attempts,
    'project', jsonb_build_object('id', p.id, 'name', p.name, 'repo', p.repo_full_name, 'default_branch', p.default_branch,
                                  'installation_id', p.github_installation_id),
    'claim', jsonb_build_object('id', c.id, 'branch', c.branch, 'user_id', c.user_id, 'agent', c.agent),
    'task', jsonb_build_object('id', t.id, 'number', t.number, 'title', t.title, 'description', t.description)
  ) into result
  from public.projects p
  join public.claims c on c.id = entry.claim_id
  join public.tasks t on t.id = c.task_id
  where p.id = entry.project_id;
  return result;
end;
$$;

-- A queue entry landed on the default branch: close the claim, finish the task, free the lease.
create function public.merge_queue_finish(entry_id uuid, merged_commit text) returns void
language plpgsql set search_path = '' as $$
declare
  entry public.merge_queue;
  claim public.claims;
  task public.tasks;
begin
  select * into entry from public.merge_queue where id = entry_id for update;
  if not found or entry.state not in ('queued', 'rebasing', 'checking') then
    raise exception 'Merge queue entry is not live' using errcode = 'P0002';
  end if;
  select * into claim from public.claims where id = entry.claim_id;
  select * into task from public.tasks where id = claim.task_id;

  perform set_config('orx.coordinated_move', 'on', true);
  update public.merge_queue set state = 'merged', merged_sha = merged_commit, locked_until = null where id = entry.id;
  update public.claims set state = 'merged' where id = claim.id and state = 'active';
  delete from public.leases where claim_id = claim.id;
  update public.tasks set status = 'done' where id = task.id;
  perform public.compact_merge_queue(entry.project_id);

  insert into public.events (project_id, actor_id, agent, type, payload_json)
  values (entry.project_id, claim.user_id, claim.agent, 'merged',
          jsonb_build_object('task_id', task.id, 'task_number', task.number, 'title', task.title, 'branch', claim.branch,
                             'pr_number', entry.pr_number, 'sha', merged_commit));
end;
$$;

-- A queue entry can't land: hand it back to its owner with the report. The claim stays active.
create function public.merge_queue_bounce(entry_id uuid, report jsonb) returns void
language plpgsql set search_path = '' as $$
declare
  entry public.merge_queue;
  claim public.claims;
  task public.tasks;
begin
  select * into entry from public.merge_queue where id = entry_id for update;
  if not found or entry.state not in ('queued', 'rebasing', 'checking') then
    raise exception 'Merge queue entry is not live' using errcode = 'P0002';
  end if;
  select * into claim from public.claims where id = entry.claim_id;
  select * into task from public.tasks where id = claim.task_id;

  perform set_config('orx.coordinated_move', 'on', true);
  update public.merge_queue set state = 'bounced', report_json = report, locked_until = null where id = entry.id;
  update public.tasks set status = 'in_progress' where id = task.id and status = 'in_review';
  perform public.compact_merge_queue(entry.project_id);

  insert into public.events (project_id, actor_id, agent, type, payload_json)
  values (entry.project_id, claim.user_id, claim.agent, 'merge_bounced',
          jsonb_build_object('task_id', task.id, 'task_number', task.number, 'title', task.title, 'branch', claim.branch,
                             'reason', report->>'reason', 'files', coalesce(jsonb_array_length(report->'files'), 0)));
end;
$$;

-- A pull request for a task branch was merged outside the queue (on GitHub): record it the same way.
create function public.mark_branch_merged(target_project_id uuid, merged_branch text, merged_commit text, merged_pr integer)
returns boolean
language plpgsql set search_path = '' as $$
declare
  claim public.claims;
  task public.tasks;
begin
  select * into claim from public.claims
  where project_id = target_project_id and branch = merged_branch and state = 'active'
  for update;
  if not found then
    return false;
  end if;
  select * into task from public.tasks where id = claim.task_id;

  perform set_config('orx.coordinated_move', 'on', true);
  update public.merge_queue set state = 'cancelled', locked_until = null
  where claim_id = claim.id and state in ('queued', 'rebasing', 'checking');
  update public.claims set state = 'merged' where id = claim.id;
  delete from public.leases where claim_id = claim.id;
  update public.tasks set status = 'done' where id = task.id;
  perform public.compact_merge_queue(target_project_id);

  insert into public.events (project_id, actor_id, agent, type, payload_json)
  values (target_project_id, claim.user_id, claim.agent, 'merged',
          jsonb_build_object('task_id', task.id, 'task_number', task.number, 'title', task.title, 'branch', claim.branch,
                             'pr_number', merged_pr, 'sha', merged_commit, 'outside_queue', true));
  return true;
end;
$$;

-- A tag on the default branch becomes a release; the newest version becomes the project's current version.
create function public.record_release(
  target_project_id uuid,
  release_tag text,
  release_sha text,
  changelog text,
  previous text,
  changed_files integer,
  numbers integer[],
  make_current boolean
) returns boolean
language plpgsql set search_path = '' as $$
declare
  inserted boolean;
begin
  insert into public.releases (project_id, tag, sha, changelog_md, previous_tag, files_changed, task_numbers)
  values (target_project_id, release_tag, release_sha, changelog, previous, changed_files, numbers)
  on conflict (project_id, tag) do nothing;
  inserted := found;
  if not inserted then
    return false;
  end if;
  if make_current then
    update public.projects set current_version = release_tag where id = target_project_id;
  end if;
  insert into public.events (project_id, actor_id, agent, type, payload_json)
  values (target_project_id, null, null, 'release_created',
          jsonb_build_object('tag', release_tag, 'sha', release_sha, 'tasks', coalesce(array_length(numbers, 1), 0)));
  return true;
end;
$$;

-- Owners link an installation only through the web app, after GitHub confirms they can see it and the repo.
create function public.link_github_installation(target_project_id uuid, installation bigint) returns void
language sql set search_path = '' as $$
  update public.projects
  set github_installation_id = installation, github_protection = null, github_protection_note = null
  where id = target_project_id
$$;

create function public.forget_github_installation(installation bigint) returns integer
language plpgsql set search_path = '' as $$
declare
  touched integer;
begin
  update public.projects
  set github_installation_id = null, github_protection = null, github_protection_note = null
  where github_installation_id = installation;
  get diagnostics touched = row_count;
  return touched;
end;
$$;

revoke all on function public.compact_merge_queue(uuid) from public, anon, authenticated;
revoke all on function public.merge_queue_next(integer) from public, anon, authenticated;
revoke all on function public.merge_queue_finish(uuid, text) from public, anon, authenticated;
revoke all on function public.merge_queue_bounce(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.mark_branch_merged(uuid, text, text, integer) from public, anon, authenticated;
revoke all on function public.record_release(uuid, text, text, text, text, integer, integer[], boolean) from public, anon, authenticated;
revoke all on function public.link_github_installation(uuid, bigint) from public, anon, authenticated;
revoke all on function public.forget_github_installation(bigint) from public, anon, authenticated;
grant execute on function public.compact_merge_queue(uuid) to service_role;
grant execute on function public.merge_queue_next(integer) to service_role;
grant execute on function public.merge_queue_finish(uuid, text) to service_role;
grant execute on function public.merge_queue_bounce(uuid, jsonb) to service_role;
grant execute on function public.mark_branch_merged(uuid, text, text, integer) to service_role;
grant execute on function public.record_release(uuid, text, text, text, text, integer, integer[], boolean) to service_role;
grant execute on function public.link_github_installation(uuid, bigint) to service_role;
grant execute on function public.forget_github_installation(bigint) to service_role;
grant all on public.github_inbox to service_role;

-- Re-requesting a merge after a bounce reuses the claim; compact positions when a queued entry is released too.
create or replace function public.release_claim(target_claim_id uuid) returns void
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
  update public.merge_queue set state = 'cancelled', locked_until = null
  where claim_id = claim.id and state in ('queued', 'rebasing', 'checking');
  perform public.compact_merge_queue(claim.project_id);
  update public.tasks
  set status = case when status in ('in_progress', 'in_review') then 'ready'::public.task_status else status end,
      assignee_id = case when assignee_id = auth.uid() then null else assignee_id end
  where id = claim.task_id;
end;
$$;

-- Each person's own view of where their claims stand in the queue, including the last bounce report.
create function public.my_merge_status(target_project_id uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'entry_id', q.id, 'claim_id', q.claim_id, 'state', q.state, 'position', q.position, 'pr_number', q.pr_number,
    'report', q.report_json, 'updated_at', q.updated_at
  ) order by q.updated_at desc), '[]'::jsonb)
  from public.merge_queue q
  join public.claims c on c.id = q.claim_id
  where q.project_id = target_project_id and c.user_id = auth.uid() and q.updated_at > now() - interval '7 days'
$$;

-- The newest merge on the default branch, so every agent knows when main moved.
create function public.last_merge(target_project_id uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('entry_id', q.id, 'claim_id', q.claim_id, 'sha', q.merged_sha, 'at', q.updated_at,
                            'number', t.number, 'title', t.title, 'by', u.display_name)
  from public.merge_queue q
  join public.claims c on c.id = q.claim_id
  join public.tasks t on t.id = c.task_id
  join public.users u on u.id = c.user_id
  where q.project_id = target_project_id and q.state = 'merged'
  order by q.updated_at desc
  limit 1
$$;
