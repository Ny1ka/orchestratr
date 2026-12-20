-- Importing a project's spec into the board, and a lighter setup guide.

------------------------------------------------------------------------------------------------------------------------
-- 1. The spec a project is built to: found in the repository, uploaded, or sent by an agent. Members read it (agents
-- fetch it with get_spec); it changes only through import_project_plan.

create table public.project_specs (
  project_id uuid primary key references public.projects (id) on delete cascade,
  source text not null check (source in ('repo', 'upload', 'agent')),
  path text check (char_length(path) <= 500),
  content text not null check (octet_length(content) <= 524288),
  imported_at timestamptz not null default now(),
  imported_by uuid references public.users (id) on delete set null
);
alter table public.project_specs enable row level security;
create policy project_specs_select on public.project_specs for select to authenticated using (public.is_project_member(project_id));
revoke insert, update, delete on public.project_specs from anon, authenticated;
grant select on public.project_specs to authenticated;
grant select, insert, update, delete on public.project_specs to service_role;

-- Which spec item a phase or task came from, so importing again updates instead of duplicating.
alter table public.phases add column spec_key text check (char_length(spec_key) between 1 and 90);
alter table public.tasks add column spec_key text check (char_length(spec_key) between 1 and 90);
create unique index phases_spec_key_idx on public.phases (project_id, spec_key) where spec_key is not null;
create unique index tasks_spec_key_idx on public.tasks (project_id, spec_key) where spec_key is not null;

-- An import writes one "spec imported" line to the activity feed, not one per task and phase.
create or replace function public.log_task_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(current_setting('orx.importing', true), '') = 'on' then
    return new;
  end if;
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

create or replace function public.log_phase_completed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(current_setting('orx.importing', true), '') = 'on' then
    return new;
  end if;
  if new.status = 'done' and old.status is distinct from 'done' then
    insert into public.events (project_id, actor_id, agent, type, payload_json)
    values (new.project_id, auth.uid(), 'human', 'phase_completed', jsonb_build_object('phase_id', new.id, 'name', new.name));
  end if;
  return new;
end;
$$;

/*
 * Merges a plan into the board, like importing a calendar: { "phases": [{ "key", "name", "tasks": [{ "key", "title",
 * "description", "status" }] }] }.
 *  - Phases and tasks match by spec key, then by name or title (case-insensitive); anything unmatched is added.
 *  - A task's status only moves forward (Ready → Done, never back), and never while someone has it claimed.
 *  - Nothing on the board is deleted, except the template's empty phases the first time a spec brings its own.
 *  - Phase statuses follow: all done is Done, the first unfinished phase is Current, the rest Upcoming.
 * spec, when given, is stored as the project's spec: { "source", "path", "content" }.
 * Owners and builders (and their agents) can import.
 */
create function public.import_project_plan(target_project_id uuid, plan jsonb, spec jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  phase_item jsonb;
  task_item jsonb;
  target_phase uuid;
  next_phase_order integer;
  existing public.tasks;
  new_status public.task_status;
  phases_added integer := 0;
  phases_replaced integer := 0;
  tasks_added integer := 0;
  tasks_advanced integer := 0;
  tasks_unchanged integer := 0;
  first_open uuid;
  rank_of constant jsonb := '{"backlog": 0, "ready": 1, "in_progress": 2, "in_review": 3, "done": 4}';
begin
  if coalesce(public.project_role(target_project_id) in ('owner', 'builder'), false) is false then
    raise exception 'Only owners and builders can import a spec' using errcode = '42501';
  end if;
  if jsonb_typeof(plan -> 'phases') is distinct from 'array' or jsonb_array_length(plan -> 'phases') = 0 then
    raise exception 'The spec has no phases or tasks to import' using errcode = 'P0001';
  end if;
  if jsonb_array_length(plan -> 'phases') > 40
     or (select count(*) from jsonb_array_elements(plan -> 'phases') p, jsonb_array_elements(p -> 'tasks')) > 500 then
    raise exception 'The spec is too big to import (at most 40 phases and 500 tasks)' using errcode = 'P0001';
  end if;
  perform set_config('orx.importing', 'on', true);

  -- The first import replaces the template's empty starter phases; later imports leave every phase alone.
  delete from public.phases ph
  where ph.project_id = target_project_id and ph.spec_key is null
    and not exists (select 1 from public.tasks t where t.phase_id = ph.id)
    and not exists (select 1 from public.phases other where other.project_id = target_project_id and other.spec_key is not null);
  get diagnostics phases_replaced = row_count;
  select coalesce(max("order") + 1, 0) into next_phase_order from public.phases where project_id = target_project_id;

  for phase_item in select value from jsonb_array_elements(plan -> 'phases') loop
    target_phase := null;
    select ph.id into target_phase from public.phases ph
    where ph.project_id = target_project_id
      and (ph.spec_key = phase_item ->> 'key' or lower(btrim(ph.name)) = lower(btrim(phase_item ->> 'name')))
    order by (ph.spec_key = phase_item ->> 'key') desc nulls last
    limit 1;
    if target_phase is null then
      insert into public.phases (project_id, name, "order", weight, status, spec_key)
      values (target_project_id, left(btrim(phase_item ->> 'name'), 60), next_phase_order, 1, 'upcoming', left(phase_item ->> 'key', 90))
      returning id into target_phase;
      next_phase_order := next_phase_order + 1;
      phases_added := phases_added + 1;
    else
      update public.phases set spec_key = left(phase_item ->> 'key', 90)
      where id = target_phase and spec_key is null
        and not exists (select 1 from public.phases other where other.project_id = target_project_id and other.spec_key = phase_item ->> 'key');
    end if;

    for task_item in select value from jsonb_array_elements(coalesce(phase_item -> 'tasks', '[]')) loop
      new_status := coalesce(nullif(task_item ->> 'status', ''), 'backlog')::public.task_status;
      existing := null;
      select t.* into existing from public.tasks t
      where t.project_id = target_project_id
        and (t.spec_key = task_item ->> 'key' or lower(btrim(t.title)) = lower(btrim(task_item ->> 'title')))
      order by (t.spec_key = task_item ->> 'key') desc nulls last
      limit 1;

      if existing.id is null then
        insert into public.tasks (project_id, phase_id, title, description, status, "order", spec_key)
        values (
          target_project_id, target_phase, left(btrim(task_item ->> 'title'), 200), left(coalesce(task_item ->> 'description', ''), 10000),
          new_status,
          coalesce((select max(t."order") from public.tasks t where t.project_id = target_project_id and t.status = new_status), 0) + 1,
          left(task_item ->> 'key', 90)
        );
        tasks_added := tasks_added + 1;
      else
        update public.tasks t
        set spec_key = coalesce(t.spec_key, case when exists (
              select 1 from public.tasks other where other.project_id = target_project_id and other.spec_key = task_item ->> 'key'
            ) then null else left(task_item ->> 'key', 90) end),
            phase_id = coalesce(t.phase_id, target_phase),
            description = case when t.description = '' then left(coalesce(task_item ->> 'description', ''), 10000) else t.description end
        where t.id = existing.id;
        if (rank_of ->> new_status::text)::int > (rank_of ->> existing.status::text)::int
           and not exists (select 1 from public.claims c where c.task_id = existing.id and c.state = 'active') then
          update public.tasks set status = new_status where id = existing.id;
          tasks_advanced := tasks_advanced + 1;
        else
          tasks_unchanged := tasks_unchanged + 1;
        end if;
      end if;
    end loop;
  end loop;

  -- Phase statuses follow the tasks: one current phase at most, so clear it before choosing.
  update public.phases ph
  set status = case when exists (select 1 from public.tasks t where t.phase_id = ph.id)
                     and not exists (select 1 from public.tasks t where t.phase_id = ph.id and t.status <> 'done')
                    then 'done'::public.phase_status else 'upcoming'::public.phase_status end
  where ph.project_id = target_project_id;
  select ph.id into first_open from public.phases ph
  where ph.project_id = target_project_id and ph.status <> 'done'
  order by ph."order"
  limit 1;
  if first_open is not null then
    update public.phases set status = 'current' where id = first_open;
  end if;

  if spec is not null and coalesce(spec ->> 'content', '') <> '' then
    insert into public.project_specs (project_id, source, path, content, imported_at, imported_by)
    values (target_project_id, coalesce(spec ->> 'source', 'upload'), left(spec ->> 'path', 500), spec ->> 'content', now(), caller)
    on conflict (project_id) do update
      set source = excluded.source, path = excluded.path, content = excluded.content, imported_at = now(), imported_by = caller;
  end if;

  perform set_config('orx.importing', 'off', true);
  insert into public.events (project_id, actor_id, type, payload_json)
  values (target_project_id, caller, 'spec_imported', jsonb_build_object(
    'tasks_added', tasks_added, 'tasks_advanced', tasks_advanced, 'phases_added', phases_added, 'path', spec ->> 'path'));

  return jsonb_build_object(
    'phases_added', phases_added, 'phases_replaced', phases_replaced,
    'tasks_added', tasks_added, 'tasks_advanced', tasks_advanced, 'tasks_unchanged', tasks_unchanged);
end;
$$;
revoke all on function public.import_project_plan(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.import_project_plan(uuid, jsonb, jsonb) to authenticated;

------------------------------------------------------------------------------------------------------------------------
-- 2. The setup guide asks people to look at the board and the invite section, not to fill them: a project can be
-- one person working from a spec. These record that someone has seen each page.

create table public.setup_marks (
  project_id uuid not null references public.projects (id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  mark text not null check (mark in ('board', 'invites')),
  created_at timestamptz not null default now(),
  primary key (project_id, user_id, mark)
);
alter table public.setup_marks enable row level security;
create policy setup_marks_select on public.setup_marks for select to authenticated using (user_id = (select auth.uid()));
revoke insert, update, delete on public.setup_marks from anon, authenticated;
grant select on public.setup_marks to authenticated;

create function public.mark_setup_seen(target_project_id uuid, which text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if public.project_role(target_project_id) is null or which not in ('board', 'invites') then
    return;
  end if;
  insert into public.setup_marks (project_id, user_id, mark) values (target_project_id, auth.uid(), which) on conflict do nothing;
end;
$$;
revoke all on function public.mark_setup_seen(uuid, text) from public, anon;
grant execute on function public.mark_setup_seen(uuid, text) to authenticated;
