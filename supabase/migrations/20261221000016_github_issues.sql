-- GitHub is the source of truth for a project's work. Orchestratr keeps a read-only copy of the repository's issues,
-- milestones and pull requests to show progress: filled in by a full sync (github-link /sync) and kept current by
-- webhooks (github-webhook). Members read it; only the backend (service role) writes it.

alter table public.projects
  add column github_synced_at timestamptz,
  add column github_sync_note text check (char_length(github_sync_note) <= 300);

create table public.github_milestones (
  project_id uuid not null references public.projects (id) on delete cascade,
  number integer not null check (number > 0),
  title text not null check (char_length(title) <= 200),
  description text not null default '' check (char_length(description) <= 2000),
  state text not null check (state in ('open', 'closed')),
  due_on timestamptz,
  open_issues integer not null default 0,
  closed_issues integer not null default 0,
  html_url text not null default '',
  updated_at timestamptz,
  primary key (project_id, number)
);

create table public.github_issues (
  project_id uuid not null references public.projects (id) on delete cascade,
  number integer not null check (number > 0),
  title text not null check (char_length(title) <= 500),
  state text not null check (state in ('open', 'closed')),
  state_reason text,
  html_url text not null default '',
  author_login text,
  assignees jsonb not null default '[]' check (jsonb_typeof(assignees) = 'array'),
  labels jsonb not null default '[]' check (jsonb_typeof(labels) = 'array'),
  milestone_number integer,
  comments integer not null default 0,
  created_at timestamptz,
  updated_at timestamptz,
  closed_at timestamptz,
  primary key (project_id, number)
);
create index github_issues_milestone_idx on public.github_issues (project_id, milestone_number);

create table public.github_pulls (
  project_id uuid not null references public.projects (id) on delete cascade,
  number integer not null check (number > 0),
  title text not null check (char_length(title) <= 500),
  state text not null check (state in ('open', 'closed')),
  merged boolean not null default false,
  draft boolean not null default false,
  html_url text not null default '',
  author_login text,
  closes integer[] not null default '{}',
  created_at timestamptz,
  updated_at timestamptz,
  primary key (project_id, number)
);

alter table public.github_milestones enable row level security;
alter table public.github_issues enable row level security;
alter table public.github_pulls enable row level security;
create policy github_milestones_select on public.github_milestones for select to authenticated using (public.is_project_member(project_id));
create policy github_issues_select on public.github_issues for select to authenticated using (public.is_project_member(project_id));
create policy github_pulls_select on public.github_pulls for select to authenticated using (public.is_project_member(project_id));
revoke all on public.github_milestones, public.github_issues, public.github_pulls from anon, authenticated;
grant select on public.github_milestones, public.github_issues, public.github_pulls to authenticated;
grant select, insert, update, delete on public.github_milestones, public.github_issues, public.github_pulls to service_role;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.github_milestones, public.github_issues, public.github_pulls;
  end if;
end;
$$;

-- Upserts rows from GitHub. An older copy never overwrites a newer one (webhooks can arrive out of order).
create function public.upsert_github_rows(target_project_id uuid, issues jsonb, pulls jsonb, milestones jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.github_milestones (project_id, number, title, description, state, due_on, open_issues, closed_issues, html_url, updated_at)
  select target_project_id, m.number, left(m.title, 200), left(coalesce(m.description, ''), 2000), m.state, nullif(m.due_on, '')::timestamptz,
         coalesce(m.open_issues, 0), coalesce(m.closed_issues, 0), coalesce(m.html_url, ''), nullif(m.updated_at, '')::timestamptz
  from jsonb_to_recordset(coalesce(milestones, '[]')) as m(number integer, title text, description text, state text, due_on text,
       open_issues integer, closed_issues integer, html_url text, updated_at text)
  on conflict (project_id, number) do update
    set title = excluded.title, description = excluded.description, state = excluded.state, due_on = excluded.due_on,
        open_issues = excluded.open_issues, closed_issues = excluded.closed_issues, html_url = excluded.html_url, updated_at = excluded.updated_at
    where github_milestones.updated_at is null or excluded.updated_at is null or excluded.updated_at >= github_milestones.updated_at;

  insert into public.github_issues (project_id, number, title, state, state_reason, html_url, author_login, assignees, labels,
                                    milestone_number, comments, created_at, updated_at, closed_at)
  select target_project_id, i.number, left(i.title, 500), i.state, i.state_reason, coalesce(i.html_url, ''), i.author_login,
         coalesce(i.assignees, '[]'), coalesce(i.labels, '[]'), i.milestone_number, coalesce(i.comments, 0),
         nullif(i.created_at, '')::timestamptz, nullif(i.updated_at, '')::timestamptz, nullif(i.closed_at, '')::timestamptz
  from jsonb_to_recordset(coalesce(issues, '[]')) as i(number integer, title text, state text, state_reason text, html_url text,
       author_login text, assignees jsonb, labels jsonb, milestone_number integer, comments integer, created_at text, updated_at text, closed_at text)
  on conflict (project_id, number) do update
    set title = excluded.title, state = excluded.state, state_reason = excluded.state_reason, html_url = excluded.html_url,
        author_login = excluded.author_login, assignees = excluded.assignees, labels = excluded.labels,
        milestone_number = excluded.milestone_number, comments = excluded.comments, created_at = excluded.created_at,
        updated_at = excluded.updated_at, closed_at = excluded.closed_at
    where github_issues.updated_at is null or excluded.updated_at is null or excluded.updated_at >= github_issues.updated_at;

  insert into public.github_pulls (project_id, number, title, state, merged, draft, html_url, author_login, closes, created_at, updated_at)
  select target_project_id, p.number, left(p.title, 500), p.state, coalesce(p.merged, false), coalesce(p.draft, false),
         coalesce(p.html_url, ''), p.author_login, coalesce((select array_agg(value::integer) from jsonb_array_elements_text(p.closes)), '{}'),
         nullif(p.created_at, '')::timestamptz, nullif(p.updated_at, '')::timestamptz
  from jsonb_to_recordset(coalesce(pulls, '[]')) as p(number integer, title text, state text, merged boolean, draft boolean,
       html_url text, author_login text, closes jsonb, created_at text, updated_at text)
  on conflict (project_id, number) do update
    set title = excluded.title, state = excluded.state, merged = excluded.merged, draft = excluded.draft, html_url = excluded.html_url,
        author_login = excluded.author_login, closes = excluded.closes, created_at = excluded.created_at, updated_at = excluded.updated_at
    where github_pulls.updated_at is null or excluded.updated_at is null or excluded.updated_at >= github_pulls.updated_at;
end;
$$;

/*
 * A full sync: everything the repository has now. When complete (the listing wasn't cut short), rows it no longer has
 * (deleted or transferred issues, deleted milestones) go. Pull requests are kept either way.
 */
create function public.apply_github_sync(target_project_id uuid, issues jsonb, pulls jsonb, milestones jsonb, complete boolean default true) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.upsert_github_rows(target_project_id, issues, pulls, milestones);
  if not complete then
    update public.projects set github_synced_at = now(), github_sync_note = null where id = target_project_id;
    return;
  end if;
  delete from public.github_issues gi
  where gi.project_id = target_project_id
    and gi.number not in (select (value ->> 'number')::integer from jsonb_array_elements(coalesce(issues, '[]')));
  delete from public.github_milestones gm
  where gm.project_id = target_project_id
    and gm.number not in (select (value ->> 'number')::integer from jsonb_array_elements(coalesce(milestones, '[]')));
  update public.projects set github_synced_at = now(), github_sync_note = null where id = target_project_id;
end;
$$;

create function public.record_github_sync_failure(target_project_id uuid, note text) returns void
language sql security definer set search_path = '' as $$
  update public.projects set github_sync_note = left(note, 300) where id = target_project_id;
$$;

/*
 * One webhook event, for every project connected to the repository through that installation: kind is 'issue',
 * 'pull' or 'milestone'; removed deletes the row (a deleted or transferred issue, a deleted milestone). Returns how
 * many projects it reached.
 */
create function public.apply_github_event(repo text, installation bigint, kind text, removed boolean, item jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  target uuid;
  reached integer := 0;
begin
  if kind not in ('issue', 'pull', 'milestone') then
    raise exception 'Unknown GitHub row kind %', kind using errcode = '22023';
  end if;
  for target in
    select p.id from public.projects p
    where lower(p.repo_full_name) = lower(repo) and p.github_installation_id = installation and p.deleted_at is null
  loop
    if removed then
      if kind = 'issue' then delete from public.github_issues where project_id = target and number = (item ->> 'number')::integer;
      elsif kind = 'milestone' then delete from public.github_milestones where project_id = target and number = (item ->> 'number')::integer;
      else delete from public.github_pulls where project_id = target and number = (item ->> 'number')::integer;
      end if;
    else
      perform public.upsert_github_rows(
        target,
        case when kind = 'issue' then jsonb_build_array(item) else '[]' end,
        case when kind = 'pull' then jsonb_build_array(item) else '[]' end,
        case when kind = 'milestone' then jsonb_build_array(item) else '[]' end);
    end if;
    reached := reached + 1;
  end loop;
  return reached;
end;
$$;

revoke all on function public.upsert_github_rows(uuid, jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.apply_github_sync(uuid, jsonb, jsonb, jsonb, boolean) from public, anon, authenticated;
revoke all on function public.record_github_sync_failure(uuid, text) from public, anon, authenticated;
revoke all on function public.apply_github_event(text, bigint, text, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.apply_github_sync(uuid, jsonb, jsonb, jsonb, boolean) to service_role;
grant execute on function public.record_github_sync_failure(uuid, text) to service_role;
grant execute on function public.apply_github_event(text, bigint, text, boolean, jsonb) to service_role;

-- The project snapshot carries the GitHub copy too, still in one round trip.
create or replace function public.project_snapshot(target_slug text, event_limit integer default 50) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with project as (
    select p.id, p.name, p.slug, p.repo_full_name, p.default_branch, p.template, p.current_version, p.github_installation_id,
           p.github_protection, p.github_protection_note, p.repo_setup_at, p.repo_setup_note, p.deletion_requested_at,
           p.deletion_requested_by, p.created_at, p.github_synced_at, p.github_sync_note
    from public.projects p
    where p.slug = target_slug
  ),
  active_claims as (
    select c.id, c.task_id, c.user_id, c.agent, c.branch, c.started_at, c.last_heartbeat
    from public.claims c join project on c.project_id = project.id
    where c.state = 'active'
  )
  select case when not exists (select 1 from project) then null else jsonb_build_object(
    'project', (select to_jsonb(project) from project),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
               'role', m.role, 'joined_at', m.joined_at,
               'user', jsonb_build_object('id', u.id, 'github_login', u.github_login, 'display_name', u.display_name, 'avatar_url', u.avatar_url))
             order by m.joined_at)
      from public.memberships m join project on m.project_id = project.id join public.users u on u.id = m.user_id), '[]'::jsonb),
    'phases', coalesce((
      select jsonb_agg(jsonb_build_object('id', ph.id, 'name', ph.name, 'order', ph."order", 'weight', ph.weight, 'target_date', ph.target_date, 'status', ph.status)
             order by ph."order")
      from public.phases ph join project on ph.project_id = project.id), '[]'::jsonb),
    'areas', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'globs', a.globs, 'exclusive', a.exclusive) order by a.name)
      from public.areas a join project on a.project_id = project.id), '[]'::jsonb),
    'tasks', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', t.id, 'number', t.number, 'title', t.title, 'description', t.description, 'status', t.status, 'order', t."order",
               'phase_id', t.phase_id, 'area_ids', t.area_ids, 'assignee_id', t.assignee_id, 'updated_at', t.updated_at))
      from public.tasks t join project on t.project_id = project.id), '[]'::jsonb),
    'claims', coalesce((select jsonb_agg(to_jsonb(active_claims)) from active_claims), '[]'::jsonb),
    'syncReports', coalesce((
      select jsonb_agg(jsonb_build_object('claim_id', s.claim_id, 'result', s.result, 'details_json', s.details_json, 'created_at', s.created_at)
             order by s.created_at desc)
      from public.sync_reports s where s.claim_id in (select id from active_claims)), '[]'::jsonb),
    'mergeQueue', coalesce((
      select jsonb_agg(jsonb_build_object('claim_id', q.claim_id, 'position', q.position, 'state', q.state, 'updated_at', q.updated_at))
      from public.merge_queue q join project on q.project_id = project.id
      where q.state in ('queued', 'rebasing', 'checking', 'bounced')), '[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(to_jsonb(e) order by e.created_at desc)
      from (select ev.id, ev.type, ev.actor_id, ev.payload_json, ev.created_at
            from public.events ev join project on ev.project_id = project.id
            order by ev.created_at desc
            limit least(greatest(event_limit, 0), 200)) e), '[]'::jsonb),
    'issues', coalesce((
      select jsonb_agg(jsonb_build_object(
               'number', i.number, 'title', i.title, 'state', i.state, 'state_reason', i.state_reason, 'html_url', i.html_url,
               'author_login', i.author_login, 'assignees', i.assignees, 'labels', i.labels, 'milestone_number', i.milestone_number,
               'comments', i.comments, 'created_at', i.created_at, 'updated_at', i.updated_at, 'closed_at', i.closed_at)
             order by i.number desc)
      from public.github_issues i join project on i.project_id = project.id), '[]'::jsonb),
    -- Open pull requests decide what's in review; recent ones show in the activity.
    'pulls', coalesce((
      select jsonb_agg(jsonb_build_object(
               'number', pr.number, 'title', pr.title, 'state', pr.state, 'merged', pr.merged, 'draft', pr.draft, 'html_url', pr.html_url,
               'author_login', pr.author_login, 'closes', to_jsonb(pr.closes), 'created_at', pr.created_at, 'updated_at', pr.updated_at)
             order by pr.number desc)
      from public.github_pulls pr join project on pr.project_id = project.id
      where pr.state = 'open' or pr.updated_at > now() - interval '30 days'), '[]'::jsonb),
    'milestones', coalesce((
      select jsonb_agg(jsonb_build_object(
               'number', ms.number, 'title', ms.title, 'description', ms.description, 'state', ms.state, 'due_on', ms.due_on,
               'open_issues', ms.open_issues, 'closed_issues', ms.closed_issues, 'html_url', ms.html_url, 'updated_at', ms.updated_at)
             order by ms.number)
      from public.github_milestones ms join project on ms.project_id = project.id), '[]'::jsonb)
  ) end
$$;
