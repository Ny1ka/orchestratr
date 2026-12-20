-- M1 dashboard: task numbering, event logging by trigger, current-phase switching.

-- Every task a signed-in client creates gets the project's next number, whatever it sent. Trusted
-- server-side inserts (seed, worker with the service role) may supply their own.
create function public.assign_task_number() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.number is not null and auth.uid() is null then
    update public.projects set next_task_number = greatest(next_task_number, new.number + 1) where id = new.project_id;
    return new;
  end if;
  update public.projects
  set next_task_number = next_task_number + 1
  where id = new.project_id
  returning next_task_number - 1 into new.number;
  return new;
end;
$$;

create trigger tasks_assign_number before insert on public.tasks
for each row execute function public.assign_task_number();

-- The task number never changes after creation, and tasks stay in their project.
create function public.freeze_task_identity() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.number := old.number;
  new.project_id := old.project_id;
  return new;
end;
$$;

create trigger tasks_freeze_identity before update on public.tasks
for each row execute function public.freeze_task_identity();

create function public.log_task_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.events (project_id, actor_id, agent, type, payload_json)
    values (new.project_id, auth.uid(), 'human', 'task_created',
            jsonb_build_object('task_id', new.id, 'task_number', new.number, 'title', new.title));
  elsif new.status is distinct from old.status then
    insert into public.events (project_id, actor_id, agent, type, payload_json)
    values (new.project_id, auth.uid(), 'human', 'task_moved',
            jsonb_build_object('task_id', new.id, 'task_number', new.number, 'title', new.title,
                               'from', old.status, 'to', new.status));
  end if;
  return new;
end;
$$;

create trigger tasks_log_change after insert or update on public.tasks
for each row execute function public.log_task_change();

create function public.log_phase_completed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'done' and old.status is distinct from 'done' then
    insert into public.events (project_id, actor_id, agent, type, payload_json)
    values (new.project_id, auth.uid(), 'human', 'phase_completed', jsonb_build_object('phase_id', new.id, 'name', new.name));
  end if;
  return new;
end;
$$;

create trigger phases_log_completed after update on public.phases
for each row execute function public.log_phase_completed();

create function public.log_claim_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  task_title text;
  task_number integer;
begin
  select t.title, t.number into task_title, task_number from public.tasks t where t.id = new.task_id;
  if tg_op = 'INSERT' then
    insert into public.events (project_id, actor_id, agent, type, payload_json)
    values (new.project_id, new.user_id, new.agent, 'claim_started',
            jsonb_build_object('task_id', new.task_id, 'task_number', task_number, 'title', task_title, 'branch', new.branch));
  elsif new.state is distinct from old.state and new.state = 'released' then
    insert into public.events (project_id, actor_id, agent, type, payload_json)
    values (new.project_id, new.user_id, new.agent, 'claim_released',
            jsonb_build_object('task_id', new.task_id, 'task_number', task_number, 'title', task_title, 'branch', new.branch));
  end if;
  return new;
end;
$$;

create trigger claims_log_change after insert or update on public.claims
for each row execute function public.log_claim_change();

-- Exactly one current phase: clear the old one before marking the new one. Owners only (RLS on phases).
create function public.set_current_phase(target_phase_id uuid) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  target_project_id uuid;
begin
  select p.project_id into target_project_id from public.phases p where p.id = target_phase_id;
  if target_project_id is null or not public.is_project_owner(target_project_id) then
    raise exception 'Only owners can change the current phase' using errcode = '42501';
  end if;
  update public.phases set status = 'upcoming'
  where project_id = target_project_id and status = 'current' and id <> target_phase_id;
  update public.phases set status = 'current' where id = target_phase_id;
end;
$$;

-- Phase order is rewritten in one call so a reorder is never half applied.
create function public.reorder_phases(target_project_id uuid, ordered_phase_ids uuid[]) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if not public.is_project_owner(target_project_id) then
    raise exception 'Only owners can reorder phases' using errcode = '42501';
  end if;
  update public.phases p
  set "order" = ordering.position - 1
  from unnest(ordered_phase_ids) with ordinality as ordering(phase_id, position)
  where p.id = ordering.phase_id and p.project_id = target_project_id;
end;
$$;

revoke execute on function public.assign_task_number(), public.freeze_task_identity(), public.log_task_change(),
  public.log_phase_completed(), public.log_claim_change() from public, anon, authenticated;
revoke execute on function public.set_current_phase(uuid), public.reorder_phases(uuid, uuid[]) from public, anon;
grant execute on function public.set_current_phase(uuid), public.reorder_phases(uuid, uuid[]) to authenticated;

-- The board shows assignees, so builders need to read profile rows of their teammates (already covered by
-- users_select). Areas are now realtime too, for the settings view.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.areas, public.leases;
  end if;
end;
$$;
