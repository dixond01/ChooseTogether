-- Tests for team invites at project creation (20261217150000_invites_at_creation.sql).
-- Run with: npx supabase test db

begin;
create extension if not exists pgtap with schema extensions;
select plan(11);

insert into auth.users (id, email, email_confirmed_at) values
  ('ab111111-1111-1111-1111-111111111111', 'iadmin@test.com', now()),
  ('ab222222-2222-2222-2222-222222222222', 'irequester@test.com', now());
insert into public.site_admins (user_id) values ('ab111111-1111-1111-1111-111111111111');

set local role authenticated;
set local request.jwt.claims = '{"sub":"ab111111-1111-1111-1111-111111111111","email":"iadmin@test.com"}';

select lives_ok(
  $$ select public.create_project('Team', 'invite-team', now() + interval '7 days', '{
       "invites": [
         {"email": " Rev@Test.com ", "role": "member", "in_review_rotation": true},
         {"email": "viewer@test.com", "role": "member", "in_review_rotation": false},
         {"email": "co@test.com", "role": "co_manager"},
         {"email": "rev@test.com", "role": "member", "in_review_rotation": true},
         {"email": "iadmin@test.com", "role": "member"}
       ]
     }'::jsonb) $$,
  'an admin can create a project with invites');

select is(
  (select array_agg(m.email::text || ':' || m.role || ':' || m.in_review_rotation order by m.email)::text
     from public.project_members m join public.projects p on p.id = m.project_id
    where p.slug = 'invite-team' and m.role <> 'owner'),
  '{co@test.com:co_manager:false,rev@test.com:member:true,viewer@test.com:member:false}',
  'each invitee is on the team once, with their role (lowercased, owner skipped)');

select is(
  (select count(*) from public.project_members m join public.projects p on p.id = m.project_id
    where p.slug = 'invite-team' and m.role <> 'owner' and m.user_id is null)::int,
  3,
  'invitees are linked to an account only when they first sign in');

select is(
  (select role::text from public.project_members m join public.projects p on p.id = m.project_id
    where p.slug = 'invite-team' and m.email = 'iadmin@test.com'),
  'owner',
  'inviting the owner''s own email leaves them the owner');

select throws_ok(
  $$ select public.create_project('Bad', 'invite-bad', now() + interval '7 days',
       '{"invites": [{"email": "not-an-email", "role": "member"}]}'::jsonb) $$,
  '22023', '"not-an-email" isn''t a valid email address',
  'a bad email is refused');

select throws_ok(
  $$ select public.create_project('Bad', 'invite-bad', now() + interval '7 days',
       '{"invites": [{"email": "x@test.com", "role": "owner"}]}'::jsonb) $$,
  '22023', 'Invite people as co-managers or members',
  'nobody is invited as owner');

select throws_ok(
  $$ select public.create_project('Bad', 'invite-bad', now() + interval '7 days',
       '{"invites": "x@test.com"}'::jsonb) $$,
  '22023', 'invites must be a list',
  'invites must be a list');

select is((select count(*) from public.projects where slug = 'invite-bad')::int, 0,
  'a refused invite creates nothing');

-- ============================================================
-- Requests
-- ============================================================
reset role;
set local role service_role;

select throws_ok(
  $$ insert into public.project_requests (user_id, email, project_name, slug, submissions_close_at, note, settings)
     values ('ab222222-2222-2222-2222-222222222222', 'irequester@test.com', 'Bad', 'invite-bad-req',
             now() + interval '7 days', 'hi', '{"invites": [{"email": "nope"}]}') $$,
  '22023', null,
  'a request with a bad invite is refused when it is sent');

insert into public.project_requests (id, user_id, email, project_name, slug, submissions_close_at, note, settings)
values ('ab333333-0000-0000-0000-000000000001', 'ab222222-2222-2222-2222-222222222222', 'irequester@test.com',
        'Club', 'invite-club', now() + interval '7 days', 'Club',
        '{"invites": [{"email": "friend@test.com", "role": "member", "in_review_rotation": true}]}');

reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"ab111111-1111-1111-1111-111111111111","email":"iadmin@test.com"}';
select public.decide_project_request('ab333333-0000-0000-0000-000000000001', true);

reset role;
set local role service_role;
select is(
  (select array_agg(m.email::text || ':' || m.role order by m.role, m.email)::text
     from public.project_members m
     join public.project_requests r on r.project_id = m.project_id
    where r.id = 'ab333333-0000-0000-0000-000000000001'),
  '{irequester@test.com:owner,friend@test.com:member}',
  'approving a request adds its invitees alongside the requester as owner');

select is(
  (select count(*) from public.project_members where email = 'friend@test.com' and project_id is null)::int,
  0,
  'checking request settings left no stray members behind');

select * from finish();
rollback;
