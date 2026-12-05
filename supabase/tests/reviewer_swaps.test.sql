-- Tests for 20261209150000_deadline_assignment_and_swaps.sql: automatic
-- assignment at the deadline, manual reviewer changes (swap, add, swap
-- back) and leaving the review rotation.
-- Run with: npx supabase test db

begin;
create extension if not exists pgtap with schema extensions;
select plan(39);

-- People: owner, five reviewers (s6 never signed in), and s4, a participant.
insert into auth.users (id, email, email_confirmed_at) values
  ('c1000000-0000-0000-0000-000000000000', 'sowner@test.com', now()),
  ('c1000001-0000-0000-0000-000000000000', 's1@test.com', now()),
  ('c1000002-0000-0000-0000-000000000000', 's2@test.com', now()),
  ('c1000003-0000-0000-0000-000000000000', 's3@test.com', now()),
  ('c1000004-0000-0000-0000-000000000000', 's4@test.com', now()),
  ('c1000005-0000-0000-0000-000000000000', 's5@test.com', now());
insert into public.site_admins (user_id) values ('c1000000-0000-0000-0000-000000000000');

-- Two projects: D (deadline run) and S (swaps).
set local role authenticated;
set local request.jwt.claims = '{"sub":"c1000000-0000-0000-0000-000000000000","email":"sowner@test.com"}';
select set_config('test.d',
  (select id::text from public.create_project('Deadline', 'deadline-show', now() + interval '7 days')), true);
select set_config('test.s',
  (select id::text from public.create_project('Swaps', 'swap-show', now() + interval '7 days')), true);
reset role;

select set_config('test.owner',
  (select id::text from public.project_members
   where project_id = current_setting('test.s')::uuid and role = 'owner'), true);

insert into public.project_members (id, project_id, user_id, email, role, in_review_rotation)
select m.id::uuid, m.p::uuid, m.uid::uuid, m.email, 'member', true
from (values
  ('d1000001-0000-0000-0000-000000000000', current_setting('test.s'), 'c1000001-0000-0000-0000-000000000000', 's1@test.com'),
  ('d1000002-0000-0000-0000-000000000000', current_setting('test.s'), 'c1000002-0000-0000-0000-000000000000', 's2@test.com'),
  ('d1000003-0000-0000-0000-000000000000', current_setting('test.s'), 'c1000003-0000-0000-0000-000000000000', 's3@test.com'),
  ('d1000004-0000-0000-0000-000000000000', current_setting('test.s'), 'c1000004-0000-0000-0000-000000000000', 's4@test.com'),
  ('d1000005-0000-0000-0000-000000000000', current_setting('test.s'), 'c1000005-0000-0000-0000-000000000000', 's5@test.com'),
  ('d1000006-0000-0000-0000-000000000000', current_setting('test.s'), null, 's6@test.com'),
  ('d1000011-0000-0000-0000-000000000000', current_setting('test.d'), 'c1000001-0000-0000-0000-000000000000', 's1@test.com'),
  ('d1000012-0000-0000-0000-000000000000', current_setting('test.d'), 'c1000002-0000-0000-0000-000000000000', 's2@test.com')
) m(id, p, uid, email);

insert into public.submissions (id, project_id, act_title, description, agreed_at)
values
  ('e1000001-0000-0000-0000-000000000000', current_setting('test.d')::uuid, 'Deadline Act', 'Desc', now()),
  ('e1000002-0000-0000-0000-000000000000', current_setting('test.s')::uuid, 'Swap Act', 'Desc', now());

-- s4 is a participant on the swap act.
insert into public.participants (id, submission_id, position, name) values
  ('f1000001-0000-0000-0000-000000000000', 'e1000002-0000-0000-0000-000000000000', 1, 'Four');
insert into public.participant_emails (participant_id, email) values
  ('f1000001-0000-0000-0000-000000000000', 'S4@test.com');

-- ============================================================
-- Deadline run
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"c1000000-0000-0000-0000-000000000000","email":"sowner@test.com"}';
select throws_ok($$ select public.assign_due_projects() $$,
  '42501', null, 'signed-in users cannot run the deadline assignment');
select throws_ok($$ select * from public.assign_project(current_setting('test.d')::uuid) $$,
  '42501', null, 'signed-in users cannot call assign_project directly');
reset role;

select public.assign_due_projects();
select is(
  (select count(*)::int from public.assignments where submission_id = 'e1000001-0000-0000-0000-000000000000'),
  0, 'a project before its deadline is not assigned');

update public.projects set submissions_close_at = now() - interval '1 minute'
where id = current_setting('test.d')::uuid;
select ok(public.assign_due_projects() >= 1, 'the deadline run picks up a project whose deadline passed');
select is(
  (select count(*)::int from public.assignments where submission_id = 'e1000001-0000-0000-0000-000000000000'),
  2, 'its submission gets two reviewers');
select is(
  (select status::text from public.submissions where id = 'e1000001-0000-0000-0000-000000000000'),
  'in_review', 'and moves to In Review');
select isnt(
  (select auto_assigned_at from public.projects where id = current_setting('test.d')::uuid),
  null, 'the project is marked as auto-assigned');

delete from public.assignments where submission_id = 'e1000001-0000-0000-0000-000000000000';
select public.assign_due_projects();
select is(
  (select count(*)::int from public.assignments where submission_id = 'e1000001-0000-0000-0000-000000000000'),
  0, 'the deadline run happens only once');

update public.projects set submissions_close_at = now() + interval '1 day'
where id = current_setting('test.d')::uuid;
select is(
  (select auto_assigned_at from public.projects where id = current_setting('test.d')::uuid),
  null, 'moving the deadline later lets it run again at the new deadline');

-- ============================================================
-- Swaps: setup with s1 and s2 assigned, disagreeing
-- ============================================================
insert into public.assignments (id, submission_id, member_id) values
  ('a1000001-0000-0000-0000-000000000000', 'e1000002-0000-0000-0000-000000000000', 'd1000001-0000-0000-0000-000000000000'),
  ('a1000002-0000-0000-0000-000000000000', 'e1000002-0000-0000-0000-000000000000', 'd1000002-0000-0000-0000-000000000000');
update public.submissions set status = 'in_review' where id = 'e1000002-0000-0000-0000-000000000000';
insert into public.votes (assignment_id, choice, score, notes) values
  ('a1000001-0000-0000-0000-000000000000', 'selected', 5, null),
  ('a1000002-0000-0000-0000-000000000000', 'not_selected', 2, 'I know them');
select is(
  (select status::text from public.submissions where id = 'e1000002-0000-0000-0000-000000000000'),
  'pending_decision', 'setup: the disagreement waits on a manager');
-- s6 stays out of the rotation until the "leaving the rotation" tests.
update public.project_members set in_review_rotation = false where id = 'd1000006-0000-0000-0000-000000000000';

-- ============================================================
-- Who can change reviewers
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"c1000001-0000-0000-0000-000000000000","email":"s1@test.com"}';
select throws_ok($$ select * from public.reviewer_options('e1000002-0000-0000-0000-000000000000') $$,
  '42501', null, 'reviewers cannot list reviewer options');
select throws_ok(
  $$ select public.swap_reviewer('a1000002-0000-0000-0000-000000000000', 'd1000003-0000-0000-0000-000000000000') $$,
  '42501', null, 'reviewers cannot swap');
select throws_ok(
  $$ select public.add_reviewer('e1000002-0000-0000-0000-000000000000', 'd1000003-0000-0000-0000-000000000000') $$,
  '42501', null, 'reviewers cannot add reviewers');
reset role;

-- ============================================================
-- Swap s2 (voted Not Selected) for s3
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"c1000000-0000-0000-0000-000000000000","email":"sowner@test.com"}';
select results_eq(
  $$ select member_id from public.reviewer_options('e1000002-0000-0000-0000-000000000000') order by email $$,
  $$ values ('d1000003-0000-0000-0000-000000000000'::uuid), ('d1000005-0000-0000-0000-000000000000'::uuid) $$,
  'options leave out assigned reviewers, participants and anyone outside the rotation');
select throws_ok(
  $$ select public.swap_reviewer('a1000002-0000-0000-0000-000000000000', 'd1000004-0000-0000-0000-000000000000') $$,
  'That member can''t review this act', 'a participant cannot be swapped in');
select throws_ok(
  $$ select public.swap_reviewer('a1000002-0000-0000-0000-000000000000', current_setting('test.owner')::uuid) $$,
  'That member can''t review this act', 'a manager outside the rotation cannot be swapped in');
select lives_ok(
  $$ select public.swap_reviewer('a1000002-0000-0000-0000-000000000000', 'd1000003-0000-0000-0000-000000000000', '  Knows the act  ') $$,
  'the owner swaps s2 for s3');
select throws_ok(
  $$ select public.swap_reviewer('a1000002-0000-0000-0000-000000000000', 'd1000005-0000-0000-0000-000000000000') $$,
  'This reviewer is no longer on the act', 'swapping an assignment that is already gone says so');
select results_eq(
  $$ select kind, old_member_id, new_member_id, changed_by, reason, vote_choice::text, vote_score::int, vote_notes, vote_restored
     from public.reviewer_changes $$,
  $$ values ('swap', 'd1000002-0000-0000-0000-000000000000'::uuid, 'd1000003-0000-0000-0000-000000000000'::uuid,
             current_setting('test.owner')::uuid, 'Knows the act', 'not_selected', 2, 'I know them', false) $$,
  'the swap is logged with the removed vote');
reset role;

select results_eq(
  $$ select member_id, assigned_by from public.assignments
     where submission_id = 'e1000002-0000-0000-0000-000000000000' order by member_id $$,
  $$ values ('d1000001-0000-0000-0000-000000000000'::uuid, null::uuid),
            ('d1000003-0000-0000-0000-000000000000'::uuid, current_setting('test.owner')::uuid) $$,
  's3 replaces s2, marked as assigned by the owner');
select results_eq(
  $$ select to_status::text, reason, changed_by from public.decision_log
     where submission_id = 'e1000002-0000-0000-0000-000000000000' order by created_at desc, id limit 1 $$,
  $$ values ('in_review', 'Reviewer swapped', current_setting('test.owner')::uuid) $$,
  'the act goes back to In Review, logged as the owner''s change');

-- ============================================================
-- s2 stays off automatically, but a manager can put them back
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"c1000000-0000-0000-0000-000000000000","email":"sowner@test.com"}';
select results_eq(
  $$ select was_on_act, restored_vote::text from public.reviewer_options('e1000002-0000-0000-0000-000000000000')
     where member_id = 'd1000002-0000-0000-0000-000000000000' $$,
  $$ values (true, 'not_selected') $$,
  'a swapped-off reviewer is offered again, with the vote they would get back');
update public.projects set reviewers_per_submission = 4 where id = current_setting('test.s')::uuid;
select results_eq(
  $$ select assigned_count, short_count from public.assign_submissions(current_setting('test.s')::uuid) $$,
  $$ values (1, 1) $$,
  'auto-assignment adds s5 but does not put the swapped-off s2 back');
update public.projects set reviewers_per_submission = 2 where id = current_setting('test.s')::uuid;

select lives_ok(
  $$ select public.swap_reviewer(
       (select id from public.assignments where submission_id = 'e1000002-0000-0000-0000-000000000000'
          and member_id = 'd1000003-0000-0000-0000-000000000000'),
       'd1000002-0000-0000-0000-000000000000', 'Mistake') $$,
  'the owner swaps s2 back in for s3');
reset role;
select results_eq(
  $$ select v.choice::text, v.score::int, v.notes from public.votes v
     join public.assignments a on a.id = v.assignment_id
     where a.submission_id = 'e1000002-0000-0000-0000-000000000000' and a.member_id = 'd1000002-0000-0000-0000-000000000000' $$,
  $$ values ('not_selected', 2, 'I know them') $$,
  'swapping s2 back restores their vote');
select results_eq(
  $$ select vote_restored, vote_choice from public.reviewer_changes
     where old_member_id = 'd1000003-0000-0000-0000-000000000000' $$,
  $$ values (true, null::public.vote_choice) $$,
  'the swap back is logged as restoring a vote (s3 had none to remove)');
select is(
  (select coalesce(public.pick_reviewer('e1000002-0000-0000-0000-000000000000') <> 'd1000003-0000-0000-0000-000000000000', true)),
  true, 's3, swapped off by a manager, is not picked automatically');

-- Log access.
set local role authenticated;
set local request.jwt.claims = '{"sub":"c1000000-0000-0000-0000-000000000000","email":"sowner@test.com"}';
select is((select count(*)::int from public.reviewer_changes), 2, 'managers can read the change log');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"c1000001-0000-0000-0000-000000000000","email":"s1@test.com"}';
select is((select count(*)::int from public.reviewer_changes), 0, 'reviewers cannot read the change log');
reset role;
select throws_ok($$ update public.reviewer_changes set reason = 'x' $$,
  'The reviewer change log is append-only', 'the change log cannot be edited');

-- ============================================================
-- Adding a reviewer
-- ============================================================
-- Reviewers now: s1 (Selected), s2 (Not Selected, restored), s5 (no vote).
-- The owner joins the rotation and adds themselves.
update public.project_members set in_review_rotation = true where id = current_setting('test.owner')::uuid;
set local role authenticated;
set local request.jwt.claims = '{"sub":"c1000000-0000-0000-0000-000000000000","email":"sowner@test.com"}';
select lives_ok(
  $$ select public.add_reviewer('e1000002-0000-0000-0000-000000000000', current_setting('test.owner')::uuid, 'Tie-breaker') $$,
  'the owner adds themselves as a reviewer');
reset role;
select results_eq(
  $$ select kind, old_member_id, new_member_id, reason from public.reviewer_changes
     where kind = 'add' $$,
  $$ values ('add', null::uuid, current_setting('test.owner')::uuid, 'Tie-breaker') $$,
  'the addition is logged');
select is(
  (select count(*)::int from public.assignments where submission_id = 'e1000002-0000-0000-0000-000000000000'), 4,
  'the act now has four reviewers');

-- ============================================================
-- Leaving the review rotation
-- ============================================================
-- s6 joins; then s5 (no vote yet) leaves: s6 takes over s5's act.
update public.project_members set in_review_rotation = true where id = 'd1000006-0000-0000-0000-000000000000';
update public.project_members set in_review_rotation = false where id = 'd1000005-0000-0000-0000-000000000000';
select results_eq(
  $$ select old_member_id, new_member_id from public.reviewer_changes where kind = 'stopped_reviewing' $$,
  $$ values ('d1000005-0000-0000-0000-000000000000'::uuid, 'd1000006-0000-0000-0000-000000000000'::uuid) $$,
  'a reviewer leaving the rotation hands their unvoted act to another reviewer');
select is(
  (select count(*)::int from public.assignments where submission_id = 'e1000002-0000-0000-0000-000000000000'
     and member_id = 'd1000005-0000-0000-0000-000000000000'), 0,
  'and is taken off it');

-- s1 leaves too: they voted, so they stay on the act.
update public.project_members set in_review_rotation = false where id = 'd1000001-0000-0000-0000-000000000000';
select is(
  (select count(*)::int from public.assignments where submission_id = 'e1000002-0000-0000-0000-000000000000'
     and member_id = 'd1000001-0000-0000-0000-000000000000'), 1,
  'a reviewer who already voted keeps the act and their vote');

-- The owner leaves: no one is free, so the act is left a reviewer short.
update public.project_members set in_review_rotation = false where id = current_setting('test.owner')::uuid;
select results_eq(
  $$ select old_member_id, new_member_id from public.reviewer_changes
     where kind = 'stopped_reviewing' and old_member_id = current_setting('test.owner')::uuid $$,
  $$ values (current_setting('test.owner')::uuid, null::uuid) $$,
  'with no one free, the act is left a reviewer short');

-- ============================================================
-- No changes once final
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"c1000000-0000-0000-0000-000000000000","email":"sowner@test.com"}';
select public.set_submission_status('e1000002-0000-0000-0000-000000000000', 'selected');
select throws_ok(
  $$ select public.swap_reviewer(
       (select id from public.assignments where submission_id = 'e1000002-0000-0000-0000-000000000000'
          and member_id = 'd1000006-0000-0000-0000-000000000000'),
       'd1000003-0000-0000-0000-000000000000') $$,
  'Reopen this act before changing its reviewers', 'acts with a final status cannot be swapped');
select throws_ok(
  $$ select public.add_reviewer('e1000002-0000-0000-0000-000000000000', 'd1000003-0000-0000-0000-000000000000') $$,
  'Reopen this act before changing its reviewers', 'or have reviewers added');
reset role;

select * from finish();
rollback;
