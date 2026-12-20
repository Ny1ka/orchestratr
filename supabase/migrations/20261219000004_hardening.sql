-- Hardening after the M0 security pass.

-- 1. Events are written only by the database (RPCs and triggers) or the service role, so the feed cannot be spoofed.
drop policy events_insert on public.events;
revoke insert, update, delete on public.events from authenticated;

create function public.log_invite_created() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.events (project_id, actor_id, agent, type, payload_json)
  values (new.project_id, auth.uid(), 'human', 'invite_created',
          jsonb_build_object('role', new.role, 'expires_at', new.expires_at, 'max_uses', new.max_uses));
  return new;
end;
$$;

create trigger invites_log_created after insert on public.invites
for each row execute function public.log_invite_created();

-- 2. A project always keeps at least one owner.
create function public.keep_an_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.role = 'owner' and (tg_op = 'DELETE' or new.role <> 'owner' or new.project_id <> old.project_id) then
    if not exists (
      select 1 from public.memberships m
      where m.project_id = old.project_id and m.role = 'owner' and m.user_id <> old.user_id
    ) and exists (select 1 from public.projects p where p.id = old.project_id) then
      raise exception 'A project needs at least one owner' using errcode = 'P0001';
    end if;
  end if;
  return coalesce(new, old);
end;
$$;

create trigger memberships_keep_an_owner before update or delete on public.memberships
for each row execute function public.keep_an_owner();

-- 3. People can rename themselves but not change their GitHub identity.
revoke update on public.users from authenticated;
grant update (display_name) on public.users to authenticated;

-- 4. Memberships only change role; they never move between projects or users.
revoke update on public.memberships from authenticated;
grant update (role) on public.memberships to authenticated;

revoke execute on function public.log_invite_created(), public.keep_an_owner() from public, anon, authenticated;
