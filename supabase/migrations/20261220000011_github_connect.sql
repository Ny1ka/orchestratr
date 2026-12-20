-- Connecting GitHub from the app: a person installs the Orchestratr GitHub App once, picks a repository when they
-- create a project, and Orchestratr links it and commits its setup files itself.

-- Which App installations each person connected. Written only by the github-link function (service role), after
-- GitHub confirmed with the person's own token that they can reach the installation. The repo picker lists from these.
create table public.github_installations (
  installation_id bigint not null,
  user_id uuid not null references public.users (id) on delete cascade,
  account_login text not null check (char_length(account_login) between 1 and 100),
  created_at timestamptz not null default now(),
  primary key (installation_id, user_id)
);
create index github_installations_user_idx on public.github_installations (user_id);
alter table public.github_installations enable row level security;
create policy "people see their own GitHub connections" on public.github_installations
  for select to authenticated using (user_id = (select auth.uid()));
revoke insert, update, delete on public.github_installations from anon, authenticated;
grant select, insert, update, delete on public.github_installations to service_role;

-- Whether Orchestratr's setup commit landed in the repo, and why not when it didn't.
alter table public.projects
  add column repo_setup_at timestamptz,
  add column repo_setup_note text check (char_length(repo_setup_note) <= 300);

-- Sets the repo, its branch and the installation together. Two updates, because changing the repo clears the
-- installation (forget_github_link).
create function public.connect_project_repo(target_project_id uuid, repo text, branch text, installation bigint) returns void
language plpgsql set search_path = '' as $$
begin
  update public.projects set repo_full_name = repo, default_branch = branch where id = target_project_id;
  update public.projects
  set github_installation_id = installation, github_protection = null, github_protection_note = null,
      repo_setup_at = null, repo_setup_note = null
  where id = target_project_id;
end;
$$;

create function public.record_repo_setup(target_project_id uuid, done boolean, note text) returns void
language sql set search_path = '' as $$
  update public.projects
  set repo_setup_at = case when done then now() else null end, repo_setup_note = left(note, 300)
  where id = target_project_id
$$;

-- An uninstalled App also disconnects the people who connected it.
create or replace function public.forget_github_installation(installation bigint) returns integer
language plpgsql set search_path = '' as $$
declare
  touched integer;
begin
  update public.projects
  set github_installation_id = null, github_protection = null, github_protection_note = null
  where github_installation_id = installation;
  get diagnostics touched = row_count;
  delete from public.github_installations where installation_id = installation;
  return touched;
end;
$$;

revoke all on function public.connect_project_repo(uuid, text, text, bigint) from public, anon, authenticated;
revoke all on function public.record_repo_setup(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.connect_project_repo(uuid, text, text, bigint) to service_role;
grant execute on function public.record_repo_setup(uuid, boolean, text) to service_role;
