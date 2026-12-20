-- Tasks may only point at people and file areas from their own project.
create function public.check_task_references() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.assignee_id is not null and not exists (
    select 1 from public.memberships m where m.project_id = new.project_id and m.user_id = new.assignee_id
  ) then
    raise exception 'The assignee is not a member of this project' using errcode = '23503';
  end if;

  if cardinality(new.area_ids) > 0 and exists (
    select 1 from unnest(new.area_ids) as area_id
    where not exists (select 1 from public.areas a where a.id = area_id and a.project_id = new.project_id)
  ) then
    raise exception 'A file area does not belong to this project' using errcode = '23503';
  end if;

  new.area_ids := array(select distinct unnest(new.area_ids));
  return new;
end;
$$;

create trigger tasks_check_references before insert or update of assignee_id, area_ids on public.tasks
for each row execute function public.check_task_references();

-- Deleting an area removes it from every task that listed it.
create function public.forget_deleted_area() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.tasks set area_ids = array_remove(area_ids, old.id)
  where project_id = old.project_id and old.id = any(area_ids);
  return old;
end;
$$;

create trigger areas_forget_deleted after delete on public.areas
for each row execute function public.forget_deleted_area();

revoke execute on function public.check_task_references(), public.forget_deleted_area() from public, anon, authenticated;
