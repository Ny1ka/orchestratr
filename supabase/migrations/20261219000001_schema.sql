-- Orchestratr core schema. Table names follow docs/MASTER_PROMPT.md; extra columns are noted in docs/DECISIONS.md.

create type public.member_role as enum ('owner', 'builder', 'viewer');
create type public.task_status as enum ('backlog', 'ready', 'in_progress', 'in_review', 'done');
create type public.phase_status as enum ('upcoming', 'current', 'done');
create type public.agent_kind as enum ('claude-code', 'codex', 'cursor', 'human', 'other');
create type public.claim_state as enum ('active', 'stale', 'released', 'merged');
create type public.sync_result as enum ('clean', 'overlap', 'conflict');
create type public.merge_queue_state as enum ('queued', 'rebasing', 'checking', 'merged', 'bounced', 'cancelled');

create table public.users (
  id uuid primary key references auth.users (id) on delete cascade,
  github_login text,
  display_name text not null,
  avatar_url text,
  created_at timestamptz not null default now()
);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) between 2 and 48),
  repo_full_name text check (repo_full_name is null or repo_full_name ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}$'),
  default_branch text not null default 'main',
  template text not null default 'blank',
  current_version text,
  next_task_number integer not null default 1,
  created_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.memberships (
  project_id uuid not null references public.projects (id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  role public.member_role not null,
  joined_at timestamptz not null default now(),
  primary key (project_id, user_id)
);
create index memberships_user_idx on public.memberships (user_id);

create table public.invites (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  role public.member_role not null check (role <> 'owner'),
  expires_at timestamptz not null,
  max_uses integer check (max_uses is null or max_uses > 0),
  uses integer not null default 0 check (uses >= 0),
  revoked_at timestamptz,
  created_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index invites_project_idx on public.invites (project_id);

create table public.phases (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  "order" integer not null,
  weight numeric not null default 1 check (weight >= 0),
  target_date date,
  status public.phase_status not null default 'upcoming',
  unique (project_id, id)
);
create index phases_project_idx on public.phases (project_id, "order");
create unique index phases_one_current_idx on public.phases (project_id) where status = 'current';

create table public.areas (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  globs text[] not null default '{}',
  exclusive boolean not null default false,
  unique (project_id, name)
);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  number integer not null,
  phase_id uuid,
  title text not null check (char_length(title) between 1 and 200),
  description text not null default '',
  status public.task_status not null default 'backlog',
  assignee_id uuid references public.users (id) on delete set null,
  area_ids uuid[] not null default '{}',
  priority integer not null default 0,
  "order" double precision not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, id),
  unique (project_id, number),
  foreign key (project_id, phase_id) references public.phases (project_id, id) on delete set null (phase_id)
);
create index tasks_board_idx on public.tasks (project_id, status, "order");

create table public.claims (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  task_id uuid not null,
  user_id uuid not null references public.users (id) on delete cascade,
  agent public.agent_kind not null default 'human',
  branch text not null,
  worktree_path text,
  started_at timestamptz not null default now(),
  last_heartbeat timestamptz not null default now(),
  state public.claim_state not null default 'active',
  unique (project_id, id),
  foreign key (project_id, task_id) references public.tasks (project_id, id) on delete cascade
);
create unique index claims_one_active_per_task_idx on public.claims (task_id) where state = 'active';
create index claims_project_state_idx on public.claims (project_id, state);

create table public.leases (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  claim_id uuid not null,
  globs text[] not null default '{}',
  expires_at timestamptz not null default now() + interval '4 hours',
  foreign key (project_id, claim_id) references public.claims (project_id, id) on delete cascade
);
create index leases_claim_idx on public.leases (claim_id);

create table public.sync_reports (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  claim_id uuid not null,
  base_sha text not null,
  result public.sync_result not null,
  details_json jsonb not null default '{}',
  created_at timestamptz not null default now(),
  foreign key (project_id, claim_id) references public.claims (project_id, id) on delete cascade
);
create index sync_reports_claim_idx on public.sync_reports (claim_id, created_at desc);

create table public.contract_changes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  claim_id uuid not null,
  kind text not null,
  name text not null,
  summary text not null default '',
  created_at timestamptz not null default now(),
  acknowledged_by uuid[] not null default '{}',
  foreign key (project_id, claim_id) references public.claims (project_id, id) on delete cascade
);
create index contract_changes_project_idx on public.contract_changes (project_id, created_at desc);

create table public.merge_queue (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  claim_id uuid not null,
  pr_number integer,
  position integer not null,
  state public.merge_queue_state not null default 'queued',
  checks_json jsonb not null default '{}',
  created_at timestamptz not null default now(),
  foreign key (project_id, claim_id) references public.claims (project_id, id) on delete cascade
);
create index merge_queue_project_idx on public.merge_queue (project_id, position);

create table public.releases (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  tag text not null,
  sha text not null,
  changelog_md text not null default '',
  created_at timestamptz not null default now(),
  unique (project_id, tag)
);

create table public.events (
  id bigint generated always as identity primary key,
  project_id uuid not null references public.projects (id) on delete cascade,
  actor_id uuid references public.users (id) on delete set null,
  agent public.agent_kind,
  type text not null,
  payload_json jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index events_project_idx on public.events (project_id, created_at desc);

-- Keep tasks.updated_at current.
create function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger tasks_touch_updated_at before update on public.tasks
for each row execute function public.touch_updated_at();

-- Mirror GitHub identity from auth.users into public.users on sign-up.
create function public.handle_new_auth_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  insert into public.users (id, github_login, display_name, avatar_url)
  values (
    new.id,
    meta ->> 'user_name',
    coalesce(nullif(meta ->> 'full_name', ''), nullif(meta ->> 'name', ''), meta ->> 'user_name', split_part(coalesce(new.email, ''), '@', 1), 'New user'),
    meta ->> 'avatar_url'
  )
  on conflict (id) do update
    set github_login = excluded.github_login,
        avatar_url = excluded.avatar_url;
  return new;
end;
$$;

create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_auth_user();
