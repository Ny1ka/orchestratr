-- Everything a project page shows, in one round trip. Pages used to make three or four in a row (the project, then its
-- phases, tasks, claims and the rest, then the sync reports for the active claims), so every click waited ~0.5-1 s.
-- security invoker: the caller's own row-level security decides what comes back, exactly as with separate queries.
-- Returns null when the project doesn't exist or the caller can't see it.

create function public.project_snapshot(target_slug text, event_limit integer default 50) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with project as (
    select p.id, p.name, p.slug, p.repo_full_name, p.default_branch, p.template, p.current_version, p.github_installation_id,
           p.github_protection, p.github_protection_note, p.repo_setup_at, p.repo_setup_note, p.deletion_requested_at,
           p.deletion_requested_by, p.created_at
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
            limit least(greatest(event_limit, 0), 200)) e), '[]'::jsonb)
  ) end
$$;
revoke all on function public.project_snapshot(text, integer) from public, anon;
grant execute on function public.project_snapshot(text, integer) to authenticated;
