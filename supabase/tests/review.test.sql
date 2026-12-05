-- Tests for the review schema (20261204150000_review_schema.sql) and
-- assign_submissions() (20261204160000_auto_assignment.sql).
-- Run with: npx supabase test db

begin;
create extension if not exists pgtap with schema extensions;
select plan(35);

-- People: owner, three reviewers, a viewer (rotation off), a revoked reviewer.
insert into auth.users (id, email, email_confirmed_at) values
  ('c0000000-0000-0000-0000-000000000000', 'rowner@test.com', now()),
  ('c0000001-0000-0000-0000-000000000000', 'r1@test.com', now()),
  ('c0000002-0000-0000-0000-000000000000', 'r2@test.com', now()),
  ('c0000003-0000-0000-0000-000000000000', 'r3@test.com', now()),
  ('c0000004-0000-0000-0000-000000000000', 'viewer@test.com', now()),
  ('c0000005-0000-0000-0000-000000000000', 'gone@test.com', now());
insert into public.site_admins (user_id) values ('c0000000-0000-0000-0000-000000000000');

set local role authenticated;
set local request.jwt.claims = '{"sub":"c0000000-0000-0000-0000-000000000000","email":"rowner@test.com"}';
select set_config('test.p',
  (select id::text from public.create_project('Review', 'review-show', now() + interval '7 days')), true);
reset role;

insert into public.project_members (id, project_id, user_id, email, role, in_review_rotation, revoked_at)
select m.id::uuid, current_setting('test.p')::uuid, m.uid::uuid, m.email, 'member', m.rot, m.rev
from (values
  ('d0000001-0000-0000-0000-000000000000', 'c0000001-0000-0000-0000-000000000000', 'r1@test.com',     true,  null::timestamptz),
  ('d0000002-0000-0000-0000-000000000000', 'c0000002-0000-0000-0000-000000000000', 'r2@test.com',     true,  null),
  ('d0000003-0000-0000-0000-000000000000', 'c0000003-0000-0000-0000-000000000000', 'r3@test.com',     true,  null),
  ('d0000004-0000-0000-0000-000000000000', 'c0000004-0000-0000-0000-000000000000', 'viewer@test.com', false, null),
  ('d0000005-0000-0000-0000-000000000000', 'c0000005-0000-0000-0000-000000000000', 'gone@test.com',   true,  now())
) m(id, uid, email, rot, rev);

-- Submissions: 1 has r2 as a participant (conflict, different case),
-- 2 and 3 are normal, 4 already has a final status.
insert into public.submissions (id, project_id, act_title, description, agreed_at, status)
select ('e000000' || n || '-0000-0000-0000-000000000000')::uuid,
       current_setting('test.p')::uuid, 'Act ' || n, 'Desc', now(),
       (case when n = 4 then 'selected' else 'submitted' end)::public.submission_status
from generate_series(1, 4) n;

insert into public.participants (id, submission_id, position, name) values
  ('f0000001-0000-0000-0000-000000000000', 'e0000001-0000-0000-0000-000000000000', 1, 'Pat'),
  ('f0000002-0000-0000-0000-000000000000', 'e0000001-0000-0000-0000-000000000000', 2, 'R Two'),
  ('f0000003-0000-0000-0000-000000000000', 'e0000002-0000-0000-0000-000000000000', 1, 'Sam');
insert into public.participant_emails (participant_id, email) values
  ('f0000001-0000-0000-0000-000000000000', 'pat@test.com'),
  ('f0000002-0000-0000-0000-000000000000', 'R2@Test.com'),
  ('f0000003-0000-0000-0000-000000000000', 'sam@test.com');

insert into public.tags (id, project_id, name)
values ('a0000001-0000-0000-0000-000000000000', current_setting('test.p')::uuid, 'Comedy');

-- ============================================================
-- Who can assign
-- ============================================================
set local role anon;
select throws_ok($$ select * from public.assign_submissions(current_setting('test.p')::uuid) $$,
  '42501', null, 'anonymous visitors cannot assign');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"c0000001-0000-0000-0000-000000000000","email":"r1@test.com"}';
select throws_ok($$ select * from public.assign_submissions(current_setting('test.p')::uuid) $$,
  '42501', 'Only managers can assign submissions', 'reviewers cannot assign');
reset role;

-- ============================================================
-- First run: 3 open submissions x 2 reviewers, 3 eligible reviewers
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"c0000000-0000-0000-0000-000000000000","email":"rowner@test.com"}';
select results_eq(
  $$ select assigned_count, short_count from public.assign_submissions(current_setting('test.p')::uuid) $$,
  $$ values (6, 0) $$,
  'the owner assigns 6 reviewers and no submission is short');
reset role;

select is(
  (select count(*)::int from public.assignments
    where submission_id = 'e0000001-0000-0000-0000-000000000000'
      and member_id = 'd0000002-0000-0000-0000-000000000000'),
  0, 'a reviewer whose email matches a participant (any case) is not assigned');
select set_eq(
  $$ select member_id from public.assignments where submission_id = 'e0000001-0000-0000-0000-000000000000' $$,
  $$ values ('d0000001-0000-0000-0000-000000000000'::uuid), ('d0000003-0000-0000-0000-000000000000'::uuid) $$,
  'the conflicted submission gets the other two reviewers');
select is(
  (select count(*)::int from public.assignments a
     join public.project_members m on m.id = a.member_id
    where m.project_id = current_setting('test.p')::uuid
      and (m.role <> 'member' or not m.in_review_rotation or m.revoked_at is not null)),
  0, 'the owner, viewers and revoked members are never assigned');
select results_eq(
  $$ select count(a.id)::int from public.submissions s
       left join public.assignments a on a.submission_id = s.id
      where s.project_id = current_setting('test.p')::uuid
      group by s.id order by s.id $$,
  $$ values (2), (2), (2), (0) $$,
  'each open submission has 2 reviewers; the final one has none');
select results_eq(
  $$ select count(*)::int from public.assignments
      where member_id in ('d0000001-0000-0000-0000-000000000000',
                          'd0000002-0000-0000-0000-000000000000',
                          'd0000003-0000-0000-0000-000000000000')
      group by member_id $$,
  $$ values (2), (2), (2) $$,
  'the load is spread evenly');
select results_eq(
  $$ select status::text from public.submissions
      where project_id = current_setting('test.p')::uuid order by id $$,
  $$ values ('in_review'), ('in_review'), ('in_review'), ('selected') $$,
  'assigned submissions move to In Review');
select results_eq(
  $$ select from_status::text, to_status::text, changed_by, reason from public.decision_log
      where submission_id = 'e0000002-0000-0000-0000-000000000000' $$,
  $$ values ('submitted', 'in_review', null::uuid, 'Assigned for review') $$,
  'the move is logged as a system change with a reason');

-- ============================================================
-- Re-running only fills gaps
-- ============================================================
create temp table first_run as select * from public.assignments;

set local role authenticated;
set local request.jwt.claims = '{"sub":"c0000000-0000-0000-0000-000000000000","email":"rowner@test.com"}';
select results_eq(
  $$ select assigned_count, short_count from public.assign_submissions(current_setting('test.p')::uuid) $$,
  $$ values (0, 0) $$,
  're-running with no gaps assigns nothing');
reset role;

-- Now ask for 4 reviewers: only 3 are eligible (2 for the conflicted one).
update public.projects set reviewers_per_submission = 4 where id = current_setting('test.p')::uuid;
set local role authenticated;
set local request.jwt.claims = '{"sub":"c0000000-0000-0000-0000-000000000000","email":"rowner@test.com"}';
select results_eq(
  $$ select assigned_count, short_count from public.assign_submissions(current_setting('test.p')::uuid) $$,
  $$ values (2, 3) $$,
  'with too few eligible reviewers it fills what it can and reports the short ones');
reset role;

select is(
  (select count(*)::int from first_run f
    where not exists (select 1 from public.assignments a
                      where a.id = f.id and a.member_id = f.member_id
                        and a.submission_id = f.submission_id)),
  0, 'existing assignments are never reshuffled');
select is(
  (select count(*)::int from public.decision_log), 3,
  'submissions already In Review are not logged again');

-- A revoked reviewer's unvoted assignment is replaced.
update public.projects set reviewers_per_submission = 2 where id = current_setting('test.p')::uuid;
insert into public.submissions (id, project_id, act_title, description, agreed_at)
values ('e0000005-0000-0000-0000-000000000000', current_setting('test.p')::uuid, 'Act 5', 'Desc', now());
insert into public.assignments (submission_id, member_id) values
  ('e0000005-0000-0000-0000-000000000000', 'd0000005-0000-0000-0000-000000000000');
set local role authenticated;
set local request.jwt.claims = '{"sub":"c0000000-0000-0000-0000-000000000000","email":"rowner@test.com"}';
select results_eq(
  $$ select assigned_count from public.assign_submissions(current_setting('test.p')::uuid) $$,
  $$ values (2) $$,
  'a revoked reviewer without a vote does not count toward the total');
reset role;

-- ============================================================
-- Votes
-- Submission 2 now has r1, r2 and r3.
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"c0000001-0000-0000-0000-000000000000","email":"r1@test.com"}';
select lives_ok($$
  insert into public.votes (assignment_id, choice, score)
  select id, 'selected', 5 from public.assignments
   where submission_id = 'e0000002-0000-0000-0000-000000000000'
     and member_id = 'd0000001-0000-0000-0000-000000000000' $$,
  'a reviewer votes on their own assignment');
select throws_ok($$
  insert into public.votes (assignment_id, choice)
  select id, 'maybe' from public.assignments
   where submission_id = 'e0000002-0000-0000-0000-000000000000'
     and member_id = 'd0000003-0000-0000-0000-000000000000' $$,
  '42501', null, 'a reviewer cannot vote on someone else''s assignment');
select throws_ok($$ update public.votes set discarded_at = now() $$,
  '42501', null, 'a reviewer cannot discard votes');
select lives_ok($$ update public.votes set choice = 'waitlisted' $$,
  'a reviewer can change their vote before a final status');
reset role;

select is(
  (select choice::text from public.votes v join public.assignments a on a.id = v.assignment_id
    where a.member_id = 'd0000001-0000-0000-0000-000000000000'),
  'waitlisted', 'the vote change was saved');

set local role authenticated;
set local request.jwt.claims = '{"sub":"c0000002-0000-0000-0000-000000000000","email":"r2@test.com"}';
select is((select count(*)::int from public.votes), 0,
  'a reviewer sees no other votes before casting their own');
select lives_ok($$
  insert into public.votes (assignment_id, choice)
  select id, 'not_selected' from public.assignments
   where submission_id = 'e0000002-0000-0000-0000-000000000000'
     and member_id = 'd0000002-0000-0000-0000-000000000000' $$,
  'the second reviewer votes');
select is((select count(*)::int from public.votes), 2,
  'after voting, a reviewer sees the other votes on that submission');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"c0000004-0000-0000-0000-000000000000","email":"viewer@test.com"}';
select is((select count(*)::int from public.votes), 0, 'viewers see no votes');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"c0000000-0000-0000-0000-000000000000","email":"rowner@test.com"}';
select is((select count(*)::int from public.votes), 2, 'managers see every vote');
reset role;

-- Score required
update public.projects set score_required = true where id = current_setting('test.p')::uuid;
set local role authenticated;
set local request.jwt.claims = '{"sub":"c0000003-0000-0000-0000-000000000000","email":"r3@test.com"}';
select throws_ok($$
  insert into public.votes (assignment_id, choice)
  select id, 'selected' from public.assignments
   where submission_id = 'e0000002-0000-0000-0000-000000000000'
     and member_id = 'd0000003-0000-0000-0000-000000000000' $$,
  'P0001', 'A score from 1 to 5 is required for this project',
  'a score is required when the project says so');
reset role;

-- Final status locks votes (set by server code: no signed-in user)
select set_config('request.jwt.claims', '', true);
update public.submissions set status = 'selected' where id = 'e0000002-0000-0000-0000-000000000000';
set local role authenticated;
set local request.jwt.claims = '{"sub":"c0000001-0000-0000-0000-000000000000","email":"r1@test.com"}';
select throws_ok($$ update public.votes set choice = 'selected' $$,
  'P0001', 'Votes are locked once a final status is set', 'votes lock after a final status');
reset role;
select lives_ok($$ update public.votes set discarded_at = now()
                    where assignment_id in (select id from public.assignments
                                             where member_id = 'd0000002-0000-0000-0000-000000000000') $$,
  'discarding a vote still works after a final status');

-- ============================================================
-- Decision log
-- ============================================================
select is(
  (select changed_by from public.decision_log
    where submission_id = 'e0000002-0000-0000-0000-000000000000' and to_status = 'selected'),
  null, 'a status change from server code is logged with no member');
select throws_ok($$ update public.decision_log set reason = 'edited' $$,
  'P0001', 'The decision log is append-only', 'the decision log cannot be edited');

-- ============================================================
-- Tags
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"c0000001-0000-0000-0000-000000000000","email":"r1@test.com"}';
select lives_ok($$
  insert into public.submission_tags (submission_id, tag_id, member_id) values
    ('e0000002-0000-0000-0000-000000000000', 'a0000001-0000-0000-0000-000000000000',
     'd0000001-0000-0000-0000-000000000000') $$,
  'a reviewer tags a submission they are assigned to');
select throws_ok($$
  insert into public.submission_tags (submission_id, tag_id, member_id) values
    ('e0000002-0000-0000-0000-000000000000', 'a0000001-0000-0000-0000-000000000000',
     'd0000002-0000-0000-0000-000000000000') $$,
  '42501', null, 'a reviewer cannot add tags as someone else');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"c0000004-0000-0000-0000-000000000000","email":"viewer@test.com"}';
select throws_ok($$
  insert into public.submission_tags (submission_id, tag_id, member_id) values
    ('e0000002-0000-0000-0000-000000000000', 'a0000001-0000-0000-0000-000000000000',
     'd0000004-0000-0000-0000-000000000000') $$,
  '42501', null, 'a member cannot tag a submission they are not assigned to');
select is((select count(*)::int from public.submission_tags), 1,
  'the whole team sees tags');
select is((select count(*)::int from public.decision_log), 5,
  'the whole team sees the decision log');
reset role;

select * from finish();
rollback;
