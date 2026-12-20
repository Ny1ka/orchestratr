-- Local development seed: a demo Roblox project shaped like the design-system preview.
-- Demo users cannot sign in; sign in with GitHub and accept the printed invite to join the demo.

insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                        confirmation_token, recovery_token, email_change_token_new, email_change)
values
  ('00000000-0000-0000-0000-000000000000', '11111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'nia@example.com',
   '{"provider":"github"}', '{"user_name":"nia-w","full_name":"Nia Wanjiru"}', now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '22222222-2222-4222-8222-222222222222', 'authenticated', 'authenticated', 'aidan@example.com',
   '{"provider":"github"}', '{"user_name":"aidank","full_name":"Aidan Kim"}', now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '33333333-3333-4333-8333-333333333333', 'authenticated', 'authenticated', 'noor@example.com',
   '{"provider":"github"}', '{"user_name":"noor-o","full_name":"Noor Okafor"}', now(), now(), '', '', '', '');

insert into public.projects (id, name, slug, repo_full_name, default_branch, template, current_version, next_task_number, created_by)
values ('aaaaaaaa-0000-4000-8000-000000000001', 'Blockstrike', 'blockstrike', 'example/blockstrike', 'main', 'roblox', 'v0.4.2', 48,
        '11111111-1111-4111-8111-111111111111');

insert into public.memberships (project_id, user_id, role) values
  ('aaaaaaaa-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'owner'),
  ('aaaaaaaa-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'builder'),
  ('aaaaaaaa-0000-4000-8000-000000000001', '33333333-3333-4333-8333-333333333333', 'builder');

insert into public.phases (id, project_id, name, "order", weight, target_date, status) values
  ('bbbbbbbb-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001', 'Prototype', 0, 1, '2026-11-30', 'done'),
  ('bbbbbbbb-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-000000000001', 'Core gameplay', 1, 1, '2027-01-10', 'current'),
  ('bbbbbbbb-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-000000000001', 'Polish', 2, 1, '2027-01-24', 'upcoming'),
  ('bbbbbbbb-0000-4000-8000-000000000004', 'aaaaaaaa-0000-4000-8000-000000000001', 'Launch', 3, 1, '2027-02-01', 'upcoming');

insert into public.areas (id, project_id, name, globs, exclusive) values
  ('cccccccc-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001', 'Server', '{src/ServerScriptService/**,src/ServerStorage/**}', false),
  ('cccccccc-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-000000000001', 'Client', '{src/StarterPlayer/**}', false),
  ('cccccccc-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-000000000001', 'Shared', '{src/ReplicatedStorage/Shared/**}', false),
  ('cccccccc-0000-4000-8000-000000000004', 'aaaaaaaa-0000-4000-8000-000000000001', 'UI', '{src/StarterGui/**,src/ReplicatedStorage/UI/**}', false),
  ('cccccccc-0000-4000-8000-000000000005', 'aaaaaaaa-0000-4000-8000-000000000001', 'Assets', '{assets/**}', true);

-- Prototype: 8 done
insert into public.tasks (project_id, number, phase_id, title, status, "order", area_ids)
select 'aaaaaaaa-0000-4000-8000-000000000001', n, 'bbbbbbbb-0000-4000-8000-000000000001', title, 'done', n,
       '{cccccccc-0000-4000-8000-000000000001}'
from (values (1, 'Rojo project layout'), (2, 'Spawn and respawn loop'), (3, 'Basic movement tuning'), (4, 'Test map blockout'),
             (5, 'Hitscan weapon prototype'), (6, 'Team assignment'), (7, 'Round state machine'), (8, 'Debug HUD')) as t(n, title);

-- Core gameplay: 6 done, 3 in progress, 1 in review, 1 ready
insert into public.tasks (id, project_id, number, phase_id, title, status, assignee_id, "order", area_ids) values
  ('dddddddd-0000-4000-8000-000000000042', 'aaaaaaaa-0000-4000-8000-000000000001', 42, 'bbbbbbbb-0000-4000-8000-000000000002', 'Bomb plant and defuse timer', 'in_progress', '11111111-1111-4111-8111-111111111111', 1, '{cccccccc-0000-4000-8000-000000000003}'),
  ('dddddddd-0000-4000-8000-000000000039', 'aaaaaaaa-0000-4000-8000-000000000001', 39, 'bbbbbbbb-0000-4000-8000-000000000002', 'Weapon recoil patterns', 'in_review', '33333333-3333-4333-8333-333333333333', 2, '{cccccccc-0000-4000-8000-000000000003}'),
  ('dddddddd-0000-4000-8000-000000000047', 'aaaaaaaa-0000-4000-8000-000000000001', 47, 'bbbbbbbb-0000-4000-8000-000000000002', 'Round-end scoreboard UI', 'in_progress', '22222222-2222-4222-8222-222222222222', 3, '{cccccccc-0000-4000-8000-000000000004}'),
  ('dddddddd-0000-4000-8000-000000000044', 'aaaaaaaa-0000-4000-8000-000000000001', 44, 'bbbbbbbb-0000-4000-8000-000000000002', 'Buy menu economy', 'in_progress', null, 4, '{cccccccc-0000-4000-8000-000000000001}'),
  ('dddddddd-0000-4000-8000-000000000046', 'aaaaaaaa-0000-4000-8000-000000000001', 46, 'bbbbbbbb-0000-4000-8000-000000000002', 'Spectator camera', 'ready', null, 5, '{cccccccc-0000-4000-8000-000000000002}');

insert into public.tasks (project_id, number, phase_id, title, status, "order", area_ids)
select 'aaaaaaaa-0000-4000-8000-000000000001', n, 'bbbbbbbb-0000-4000-8000-000000000002', title, 'done', n,
       '{cccccccc-0000-4000-8000-000000000003}'
from (values (9, 'Damage and armor model'), (10, 'Ammo and reload'), (11, 'Kill feed'), (12, 'Team scores'),
             (13, 'Round timer'), (45, 'Ammo pickups')) as t(n, title);

-- Polish: 6 backlog; Launch: 4 backlog
insert into public.tasks (project_id, number, phase_id, title, status, "order")
select 'aaaaaaaa-0000-4000-8000-000000000001', n, 'bbbbbbbb-0000-4000-8000-000000000003', title, 'backlog', n
from (values (14, 'Hit markers and sounds'), (15, 'Weapon view models'), (16, 'Map lighting pass'), (17, 'Settings menu'),
             (18, 'Crosshair options'), (19, 'Performance budget')) as t(n, title);
insert into public.tasks (project_id, number, phase_id, title, status, "order")
select 'aaaaaaaa-0000-4000-8000-000000000001', n, 'bbbbbbbb-0000-4000-8000-000000000004', title, 'backlog', n
from (values (20, 'Analytics events'), (21, 'Store page assets'), (22, 'Moderation tools'), (23, 'Launch checklist')) as t(n, title);

insert into public.claims (id, project_id, task_id, user_id, agent, branch, started_at, last_heartbeat, state) values
  ('eeeeeeee-0000-4000-8000-000000000042', 'aaaaaaaa-0000-4000-8000-000000000001', 'dddddddd-0000-4000-8000-000000000042', '11111111-1111-4111-8111-111111111111', 'claude-code', 'orx/42-bomb-timer', now() - interval '38 minutes', now() - interval '2 minutes', 'active'),
  ('eeeeeeee-0000-4000-8000-000000000039', 'aaaaaaaa-0000-4000-8000-000000000001', 'dddddddd-0000-4000-8000-000000000039', '33333333-3333-4333-8333-333333333333', 'claude-code', 'orx/39-recoil', now() - interval '65 minutes', now() - interval '20 minutes', 'active'),
  ('eeeeeeee-0000-4000-8000-000000000047', 'aaaaaaaa-0000-4000-8000-000000000001', 'dddddddd-0000-4000-8000-000000000047', '22222222-2222-4222-8222-222222222222', 'codex', 'orx/47-scoreboard', now() - interval '12 minutes', now() - interval '1 minute', 'active');

insert into public.leases (project_id, claim_id, globs) values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'eeeeeeee-0000-4000-8000-000000000042', '{src/ReplicatedStorage/Shared/Combat/**}'),
  ('aaaaaaaa-0000-4000-8000-000000000001', 'eeeeeeee-0000-4000-8000-000000000039', '{src/ReplicatedStorage/Shared/Combat/**}'),
  ('aaaaaaaa-0000-4000-8000-000000000001', 'eeeeeeee-0000-4000-8000-000000000047', '{src/StarterGui/Scoreboard/**}');

insert into public.sync_reports (project_id, claim_id, base_sha, result, details_json) values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'eeeeeeee-0000-4000-8000-000000000042', '9f2c1ab', 'overlap',
   '{"files":["src/ReplicatedStorage/Shared/Combat/Damage.luau","src/ReplicatedStorage/Shared/Combat/Weapons.luau"],"with_claim":"eeeeeeee-0000-4000-8000-000000000039"}'),
  ('aaaaaaaa-0000-4000-8000-000000000001', 'eeeeeeee-0000-4000-8000-000000000047', '9f2c1ab', 'clean', '{}');

insert into public.merge_queue (project_id, claim_id, pr_number, position, state) values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'eeeeeeee-0000-4000-8000-000000000039', 61, 1, 'queued');

insert into public.releases (project_id, tag, sha, changelog_md, previous_tag, files_changed, task_numbers, created_at) values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'v0.4.0', '1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d', E'- Team assignment (#6)\n- Round state machine (#7)', null, 14, '{6,7}', now() - interval '9 days'),
  ('aaaaaaaa-0000-4000-8000-000000000001', 'v0.4.1', '5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f80', E'- Damage and armor model (#9)\n- Ammo and reload (#10)', 'v0.4.0', 9, '{9,10}', now() - interval '4 days'),
  ('aaaaaaaa-0000-4000-8000-000000000001', 'v0.4.2', '9f2c1ab3d4e5f60718293a4b5c6d7e8f90a1b2c3', E'- Kill feed (#11)\n- Team scores (#12)\n- Round timer (#13)\n- 1 other commit', 'v0.4.1', 12, '{11,12,13}', now() - interval '2 hours');

-- Demo invite: token "demo-invite-token-for-local-dev-only-000000" (local seed only, never in production).
insert into public.invites (project_id, token_hash, role, expires_at, max_uses, created_by)
values ('aaaaaaaa-0000-4000-8000-000000000001', public.hash_invite_token('demo-invite-token-for-local-dev-only-000000'),
        'builder', now() + interval '30 days', null, '11111111-1111-4111-8111-111111111111');

-- Replace the events the triggers just logged with a hand-written history that has realistic times.
delete from public.events where project_id = 'aaaaaaaa-0000-4000-8000-000000000001';

insert into public.events (project_id, actor_id, agent, type, payload_json, created_at) values
  ('aaaaaaaa-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'claude-code', 'merged', '{"task_number":6,"title":"Team assignment","pr_number":46}', now() - interval '10 days 4 hours'),
  ('aaaaaaaa-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'codex', 'merged', '{"task_number":7,"title":"Round state machine","pr_number":47}', now() - interval '9 days 6 hours'),
  ('aaaaaaaa-0000-4000-8000-000000000001', '33333333-3333-4333-8333-333333333333', 'claude-code', 'merged', '{"task_number":9,"title":"Damage and armor model","pr_number":49}', now() - interval '6 days 2 hours'),
  ('aaaaaaaa-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'claude-code', 'merged', '{"task_number":10,"title":"Ammo and reload","pr_number":50}', now() - interval '4 days 5 hours'),
  ('aaaaaaaa-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'codex', 'merged', '{"task_number":11,"title":"Kill feed","pr_number":51}', now() - interval '3 days 1 hour'),
  ('aaaaaaaa-0000-4000-8000-000000000001', '33333333-3333-4333-8333-333333333333', 'claude-code', 'merged', '{"task_number":12,"title":"Team scores","pr_number":52}', now() - interval '2 days 3 hours'),
  ('aaaaaaaa-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'claude-code', 'merged', '{"task_number":13,"title":"Round timer","pr_number":53}', now() - interval '1 day 2 hours'),
  ('aaaaaaaa-0000-4000-8000-000000000001', '33333333-3333-4333-8333-333333333333', 'claude-code', 'claim_started', '{"task_number":39,"title":"Weapon recoil patterns","branch":"orx/39-recoil"}', now() - interval '65 minutes'),
  ('aaaaaaaa-0000-4000-8000-000000000001', null, null, 'release_created', '{"tag":"v0.4.2"}', now() - interval '2 hours'),
  ('aaaaaaaa-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'claude-code', 'claim_started', '{"task_number":42,"title":"Bomb plant and defuse timer","branch":"orx/42-bomb-timer"}', now() - interval '38 minutes'),
  ('aaaaaaaa-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'codex', 'claim_started', '{"task_number":47,"title":"Round-end scoreboard UI","branch":"orx/47-scoreboard"}', now() - interval '12 minutes'),
  ('aaaaaaaa-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'claude-code', 'sync_overlap', '{"area":"Shared/Combat","files":2}', now() - interval '9 minutes'),
  ('aaaaaaaa-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'codex', 'merged', '{"task_number":45,"title":"Ammo pickups","branch":"orx/45-ammo-pickups","pr_number":58}', now() - interval '4 minutes');
