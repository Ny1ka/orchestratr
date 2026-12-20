-- RPCs for multi-row state changes. Each one writes an events row.

grant usage on all sequences in schema public to authenticated;

create function public.create_project(
  project_name text,
  project_slug text,
  repo_full_name text,
  default_branch text,
  template text,
  template_phases jsonb,
  template_areas jsonb
) returns public.projects
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  created public.projects;
  phase jsonb;
  area jsonb;
  phase_index integer := 0;
begin
  if caller is null then
    raise exception 'Sign in to create a project' using errcode = '42501';
  end if;

  insert into public.projects (name, slug, repo_full_name, default_branch, template, created_by)
  values (
    btrim(project_name),
    project_slug,
    nullif(btrim(coalesce(repo_full_name, '')), ''),
    coalesce(nullif(btrim(coalesce(default_branch, '')), ''), 'main'),
    template,
    caller
  )
  returning * into created;

  insert into public.memberships (project_id, user_id, role) values (created.id, caller, 'owner');

  for phase in select * from jsonb_array_elements(coalesce(template_phases, '[]'::jsonb)) loop
    insert into public.phases (project_id, name, "order", weight, status)
    values (
      created.id,
      phase ->> 'name',
      phase_index,
      coalesce((phase ->> 'weight')::numeric, 1),
      case when phase_index = 0 then 'current'::public.phase_status else 'upcoming'::public.phase_status end
    );
    phase_index := phase_index + 1;
  end loop;

  for area in select * from jsonb_array_elements(coalesce(template_areas, '[]'::jsonb)) loop
    insert into public.areas (project_id, name, globs, exclusive)
    values (
      created.id,
      area ->> 'name',
      coalesce(array(select jsonb_array_elements_text(area -> 'globs')), '{}'),
      coalesce((area ->> 'exclusive')::boolean, false)
    );
  end loop;

  insert into public.events (project_id, actor_id, agent, type, payload_json)
  values (created.id, caller, 'human', 'project_created', jsonb_build_object('name', created.name, 'template', template));

  return created;
end;
$$;

create function public.hash_invite_token(raw_token text) returns text
language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(raw_token, 'UTF8')), 'hex')
$$;

-- What the join page may show before sign-in: no ids, no member list.
create function public.get_invite_preview(raw_token text)
returns table (project_name text, role public.member_role, is_valid boolean, reason text)
language plpgsql stable security definer set search_path = '' as $$
declare
  invite public.invites;
  project public.projects;
begin
  select * into invite from public.invites i where i.token_hash = public.hash_invite_token(raw_token);
  if not found then
    return query select null::text, null::public.member_role, false, 'not_found'::text;
    return;
  end if;
  select * into project from public.projects p where p.id = invite.project_id;

  return query select
    project.name,
    invite.role,
    invite.revoked_at is null and invite.expires_at > now() and (invite.max_uses is null or invite.uses < invite.max_uses),
    case
      when invite.revoked_at is not null then 'revoked'
      when invite.expires_at <= now() then 'expired'
      when invite.max_uses is not null and invite.uses >= invite.max_uses then 'used_up'
      else null
    end;
end;
$$;

create function public.accept_invite(raw_token text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  invite public.invites;
  project_slug text;
  existing_role public.member_role;
begin
  if caller is null then
    raise exception 'Sign in to join this project' using errcode = '42501';
  end if;

  select * into invite from public.invites i
  where i.token_hash = public.hash_invite_token(raw_token)
  for update;

  if not found then
    raise exception 'This invite link is not valid' using errcode = 'P0002';
  end if;

  select p.slug into project_slug from public.projects p where p.id = invite.project_id;

  select m.role into existing_role from public.memberships m
  where m.project_id = invite.project_id and m.user_id = caller;
  if existing_role is not null then
    return project_slug;
  end if;

  if invite.revoked_at is not null or invite.expires_at <= now()
     or (invite.max_uses is not null and invite.uses >= invite.max_uses) then
    raise exception 'This invite link has expired' using errcode = 'P0001';
  end if;

  insert into public.memberships (project_id, user_id, role) values (invite.project_id, caller, invite.role);
  update public.invites set uses = uses + 1 where id = invite.id;

  insert into public.events (project_id, actor_id, agent, type, payload_json)
  values (invite.project_id, caller, 'human', 'member_joined', jsonb_build_object('role', invite.role));

  return project_slug;
end;
$$;

revoke execute on function public.create_project(text, text, text, text, text, jsonb, jsonb) from public, anon;
revoke execute on function public.accept_invite(text) from public, anon;
revoke execute on function public.hash_invite_token(text) from public, anon;
revoke execute on function public.get_invite_preview(text) from public;
grant execute on function public.create_project(text, text, text, text, text, jsonb, jsonb) to authenticated;
grant execute on function public.accept_invite(text) to authenticated;
grant execute on function public.get_invite_preview(text) to anon, authenticated;

-- Realtime: broadcast row changes for live views. Guarded so the migration also runs outside Supabase.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table
      public.projects, public.memberships, public.phases, public.tasks, public.claims,
      public.sync_reports, public.contract_changes, public.merge_queue, public.releases, public.events;
  end if;
end;
$$;
