-- Tests for 20261215150000_member_removal_handoff.sql: removing a member
-- hands their unvoted acts to other reviewers.
-- Run with: npx supabase test db

begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

insert into auth.users (id, email, email_confirmed_at) values
  ('c2000000-0000-0000-0000-000000000000', 'rowner@test.com', now()),
  ('c2000001-0000-0000-0000-000000000000', 'r1@test.com', now()),
  ('c2000002-0000-0000-0000-000000000000', 'r2@test.com', now()),
  ('c2000003-0000-0000-0000-000000000000', 'r3@test.com', now());
insert into public.site_admins (user_id) values ('c2000000-0000-0000-0000-000000000000');

set local role authenticated;
set local request.jwt.claims = '{"sub":"c2000000-0000-0000-0000-000000000000","email":"rowner@test.com"}';
select set_config('test.p',
  (select id::text from public.create_project('Removal', 'removal-show', now() + interval '7 days')), true);
reset role;

select set_config('test.owner',
  (select id::text from public.project_members
   where project_id = current_setting('test.p')::uuid and role = 'owner'), true);
-- Keep the owner out of the rotation so only r1–r3 can be picked.
update public.project_members set in_review_rotation = false where id = current_setting('test.owner')::uuid;

insert into public.project_members (id, project_id, user_id, email, role, in_review_rotation)
select m.id::uuid, current_setting('test.p')::uuid, m.uid::uuid, m.email, 'member', true
from (values
  ('d2000001-0000-0000-0000-000000000000', 'c2000001-0000-0000-0000-000000000000', 'r1@test.com'),
  ('d2000002-0000-0000-0000-000000000000', 'c2000002-0000-0000-0000-000000000000', 'r2@test.com'),
  ('d2000003-0000-0000-0000-000000000000', 'c2000003-0000-0000-0000-000000000000', 'r3@test.com')
) m(id, uid, email);

-- Act A: r1 (voted) and r2 (not yet). Act B: r1 and r2, already Selected.
insert into public.submissions (id, project_id, act_title, description, agreed_at) values
  ('e2000001-0000-0000-0000-000000000000', current_setting('test.p')::uuid, 'Act A', 'Desc', now()),
  ('e2000002-0000-0000-0000-000000000000', current_setting('test.p')::uuid, 'Act B', 'Desc', now());
insert into public.assignments (id, submission_id, member_id) values
  ('a2000001-0000-0000-0000-000000000000', 'e2000001-0000-0000-0000-000000000000', 'd2000001-0000-0000-0000-000000000000'),
  ('a2000002-0000-0000-0000-000000000000', 'e2000001-0000-0000-0000-000000000000', 'd2000002-0000-0000-0000-000000000000'),
  ('a2000003-0000-0000-0000-000000000000', 'e2000002-0000-0000-0000-000000000000', 'd2000001-0000-0000-0000-000000000000'),
  ('a2000004-0000-0000-0000-000000000000', 'e2000002-0000-0000-0000-000000000000', 'd2000002-0000-0000-0000-000000000000');
update public.submissions set status = 'in_review';
insert into public.votes (assignment_id, choice) values
  ('a2000001-0000-0000-0000-000000000000', 'selected');
update public.submissions set status = 'selected' where id = 'e2000002-0000-0000-0000-000000000000';

-- ============================================================
-- The owner removes r2: Act A goes to r3, Act B (final) is left alone.
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"c2000000-0000-0000-0000-000000000000","email":"rowner@test.com"}';
update public.project_members set revoked_at = now() where id = 'd2000002-0000-0000-0000-000000000000';
reset role;

select results_eq(
  $$ select member_id from public.assignments
     where submission_id = 'e2000001-0000-0000-0000-000000000000' order by member_id $$,
  $$ values ('d2000001-0000-0000-0000-000000000000'::uuid), ('d2000003-0000-0000-0000-000000000000'::uuid) $$,
  'a removed member''s unvoted act goes to another reviewer');
select results_eq(
  $$ select kind, old_member_id, new_member_id, changed_by, reason from public.reviewer_changes
     where submission_id = 'e2000001-0000-0000-0000-000000000000' $$,
  $$ values ('stopped_reviewing', 'd2000002-0000-0000-0000-000000000000'::uuid,
             'd2000003-0000-0000-0000-000000000000'::uuid, current_setting('test.owner')::uuid,
             'Left the team') $$,
  'the handoff is logged as the manager''s change, with reason Left the team');
select is(
  (select count(*)::int from public.assignments
   where submission_id = 'e2000002-0000-0000-0000-000000000000'
     and member_id = 'd2000002-0000-0000-0000-000000000000'), 1,
  'an act with a final status keeps its reviewers');

-- ============================================================
-- The owner removes r1, who voted: the vote and assignment stay.
-- ============================================================
update public.project_members set revoked_at = now() where id = 'd2000001-0000-0000-0000-000000000000';
select is(
  (select count(*)::int from public.assignments where id = 'a2000001-0000-0000-0000-000000000000'), 1,
  'a removed member who already voted stays on the act');
select is(
  (select count(*)::int from public.votes where assignment_id = 'a2000001-0000-0000-0000-000000000000'), 1,
  'and their vote is kept');
select is(
  (select count(*)::int from public.reviewer_changes
   where old_member_id = 'd2000001-0000-0000-0000-000000000000'), 0,
  'nothing is logged when there was nothing to hand off');

-- ============================================================
-- Removing r3 with no one free leaves the act a reviewer short.
-- ============================================================
update public.project_members set revoked_at = now() where id = 'd2000003-0000-0000-0000-000000000000';
select results_eq(
  $$ select new_member_id from public.reviewer_changes
     where old_member_id = 'd2000003-0000-0000-0000-000000000000' $$,
  $$ values (null::uuid) $$,
  'with no one free, the act is left a reviewer short');

-- Leaving the rotation still logs no reason.
update public.project_members set revoked_at = null, in_review_rotation = true
where id = 'd2000003-0000-0000-0000-000000000000';
insert into public.assignments (submission_id, member_id)
values ('e2000001-0000-0000-0000-000000000000', 'd2000003-0000-0000-0000-000000000000');
update public.project_members set in_review_rotation = false where id = 'd2000003-0000-0000-0000-000000000000';
select is(
  (select reason from public.reviewer_changes
   where old_member_id = 'd2000003-0000-0000-0000-000000000000' order by created_at desc limit 1),
  null, 'leaving the rotation has no Left the team reason');

select * from finish();
rollback;
