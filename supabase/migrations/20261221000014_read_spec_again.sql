-- Reading a spec again: a newer reader (or a comparison with the code) can replace what an earlier import put on the
-- board, instead of only adding to it. Same function, with replace_earlier (default off, so older apps are unchanged).

drop function public.import_project_plan(uuid, jsonb, jsonb);

/*
 * Merges a plan into the board, like importing a calendar: { "phases": [{ "key", "name", "tasks": [{ "key", "title",
 * "description", "status" }] }] }.
 *  - Phases and tasks match by spec key, then by name or title (case-insensitive); anything unmatched is added.
 *  - A task's status only moves forward (Ready → Done, never back), and never while someone has it claimed.
 *  - Nothing on the board is deleted, except the template's empty phases the first time a spec brings its own.
 *  - Phase statuses follow: all done is Done, the first unfinished phase is Current, the rest Upcoming.
 * spec, when given, is stored as the project's spec: { "source", "path", "content" }.
 * replace_earlier reads the spec again in place of the earlier reading (a newer reader, or a comparison with the code):
 *  - A task from an earlier import moves to the phase this plan puts it in. If nobody has touched it (Backlog or
 *    Ready, unassigned, never claimed), its title and description become this reading's.
 *  - An untouched task from an earlier import that this plan doesn't have is removed; a touched one is kept.
 *  - Phases from an earlier import left empty are removed, and the plan's phases come first, in its order.
 *  Tasks and phases made by hand are never moved or removed.
 * Owners and builders (and their agents) can import.
 */
create function public.import_project_plan(target_project_id uuid, plan jsonb, spec jsonb default null, replace_earlier boolean default false) returns jsonb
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
  untouched boolean;
  added_task uuid;
  plan_phases uuid[] := '{}';
  matched_tasks uuid[] := '{}';
  tasks_moved integer := 0;
  tasks_removed integer := 0;
  tasks_kept integer := 0;
  phases_removed integer := 0;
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
    plan_phases := plan_phases || target_phase;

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
        )
        returning id into added_task;
        matched_tasks := matched_tasks || added_task;
        tasks_added := tasks_added + 1;
      elsif existing.id = any (matched_tasks) then
        -- Two items in the plan match the same task: the first one wins.
        tasks_unchanged := tasks_unchanged + 1;
      else
        matched_tasks := matched_tasks || existing.id;
        if replace_earlier and existing.spec_key is not null then
          untouched := existing.status in ('backlog', 'ready') and existing.assignee_id is null
            and not exists (select 1 from public.claims c where c.task_id = existing.id);
          if existing.phase_id is distinct from target_phase then
            tasks_moved := tasks_moved + 1;
          end if;
          update public.tasks t
          set phase_id = target_phase,
              title = case when untouched then left(btrim(task_item ->> 'title'), 200) else t.title end,
              description = case when untouched then left(coalesce(task_item ->> 'description', ''), 10000) else t.description end
          where t.id = existing.id;
        end if;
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

  if replace_earlier then
    -- What the earlier reading added and this one doesn't have: removed if nobody touched it, kept otherwise.
    delete from public.tasks t
    where t.project_id = target_project_id and t.spec_key is not null and not t.id = any (matched_tasks)
      and t.status in ('backlog', 'ready') and t.assignee_id is null
      and not exists (select 1 from public.claims c where c.task_id = t.id);
    get diagnostics tasks_removed = row_count;
    select count(*) into tasks_kept from public.tasks t
    where t.project_id = target_project_id and t.spec_key is not null and not t.id = any (matched_tasks);
    delete from public.phases ph
    where ph.project_id = target_project_id and ph.spec_key is not null and not ph.id = any (plan_phases)
      and not exists (select 1 from public.tasks t where t.phase_id = ph.id);
    get diagnostics phases_removed = row_count;
    -- The plan's phases first, in its order; any others after them, as they were.
    update public.phases ph
    set "order" = coalesce(array_position(plan_phases, ph.id) - 1,
                           cardinality(plan_phases) + (select count(*) from public.phases other
                                                       where other.project_id = target_project_id and not other.id = any (plan_phases)
                                                         and (other."order", other.id::text) < (ph."order", ph.id::text)))
    where ph.project_id = target_project_id;
  end if;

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
    'tasks_added', tasks_added, 'tasks_advanced', tasks_advanced, 'phases_added', phases_added, 'path', spec ->> 'path',
    'tasks_moved', tasks_moved, 'tasks_removed', tasks_removed));

  return jsonb_build_object(
    'phases_added', phases_added, 'phases_replaced', phases_replaced,
    'tasks_added', tasks_added, 'tasks_advanced', tasks_advanced, 'tasks_unchanged', tasks_unchanged,
    'tasks_moved', tasks_moved, 'tasks_removed', tasks_removed, 'tasks_kept', tasks_kept, 'phases_removed', phases_removed);
end;
$$;
revoke all on function public.import_project_plan(uuid, jsonb, jsonb, boolean) from public, anon;
grant execute on function public.import_project_plan(uuid, jsonb, jsonb, boolean) to authenticated;
