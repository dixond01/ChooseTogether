-- Tests for the decision rule and manager status changes
-- (20261207150000_decisions.sql).
-- Run with: npx supabase test db

begin;
create extension if not exists pgtap with schema extensions;
select plan(22);

insert into auth.users (id, email, email_confirmed_at) values
  ('c1000000-0000-0000-0000-000000000000', 'downer@test.com', now()),
  ('c1000001-0000-0000-0000-000000000000', 'd1@test.com', now()),
  ('c1000002-0000-0000-0000-000000000000', 'd2@test.com', now()),
  ('c1000003-0000-0000-0000-000000000000', 'd3@test.com', now()),
  ('c1000005-0000-0000-0000-000000000000', 'dgone@test.com', now());
insert into public.site_admins (user_id) values ('c1000000-0000-0000-0000-000000000000');

set local role authenticated;
set local request.jwt.claims = '{"sub":"c1000000-0000-0000-0000-000000000000","email":"downer@test.com"}';
select set_config('test.p',
  (select id::text from public.create_project('Decide', 'decide-show', now() + interval '7 days')), true);
reset role;

insert into public.project_members (id, project_id, user_id, email, role, in_review_rotation, revoked_at)
select m.id::uuid, current_setting('test.p')::uuid, m.uid::uuid, m.email, 'member', true, m.rev
from (values
  ('d1000001-0000-0000-0000-000000000000', 'c1000001-0000-0000-0000-000000000000', 'd1@test.com',    null::timestamptz),
  ('d1000002-0000-0000-0000-000000000000', 'c1000002-0000-0000-0000-000000000000', 'd2@test.com',    null),
  ('d1000003-0000-0000-0000-000000000000', 'c1000003-0000-0000-0000-000000000000', 'd3@test.com',    null),
  ('d1000005-0000-0000-0000-000000000000', 'c1000005-0000-0000-0000-000000000000', 'dgone@test.com', null)
) m(id, uid, email, rev);

-- Submissions 1-6, all In Review.
insert into public.submissions (id, project_id, act_title, description, agreed_at, status)
select ('e100000' || n || '-0000-0000-0000-000000000000')::uuid,
       current_setting('test.p')::uuid, 'Act ' || n, 'Desc', now(), 'in_review'
from generate_series(1, 6) n;

-- Reviewers: 1-3 get d1 and d2; 4-5 get d1, d2 and d3; 6 gets d1 and dgone.
insert into public.assignments (id, submission_id, member_id)
select ('a' || s || r || '00000-0000-0000-0000-000000000000')::uuid,
       ('e100000' || s || '-0000-0000-0000-000000000000')::uuid,
       ('d100000' || r || '-0000-0000-0000-000000000000')::uuid
from (values (1,1),(1,2),(2,1),(2,2),(3,1),(3,2),(4,1),(4,2),(4,3),(5,1),(5,2),(5,3),(6,1),(6,5)) x(s, r);

-- dgone leaves before voting. Removing a member now hands their acts to
-- someone else (member_removal.test.sql); this checks the case where the act
-- keeps the departed reviewer (removed before handoffs existed), so the
-- handoff is switched off for this one removal.
alter table public.project_members disable trigger project_members_release_on_removal;
update public.project_members set revoked_at = now() where id = 'd1000005-0000-0000-0000-000000000000';
alter table public.project_members enable trigger project_members_release_on_removal;

-- Casts (or changes) a vote. Votes from SQL here bypass RLS; the triggers still run.
create function pg_temp.vote(s int, r int, c public.vote_choice) returns void
language sql as $$
  insert into public.votes (assignment_id, choice, score)
  values (('a' || s || r || '00000-0000-0000-0000-000000000000')::uuid, c, 3)
  on conflict (assignment_id) do update set choice = excluded.choice;
$$;

create function pg_temp.status(s int) returns public.submission_status
language sql as $$
  select status from public.submissions where id = ('e100000' || s || '-0000-0000-0000-000000000000')::uuid;
$$;

create function pg_temp.last_log(s int) returns table (to_status public.submission_status, changed_by uuid, reason text)
language sql as $$
  select to_status, changed_by, reason from public.decision_log
  where submission_id = ('e100000' || s || '-0000-0000-0000-000000000000')::uuid
  order by created_at desc, id desc limit 1;
$$;

-- ============================================================
-- Default rule: any disagreement goes to the owner
-- ============================================================
select pg_temp.vote(1, 1, 'selected');
select is(pg_temp.status(1), 'in_review', 'nothing is decided while a reviewer still needs to vote');

select pg_temp.vote(1, 2, 'selected');
select is(pg_temp.status(1), 'selected', 'reviewers who agree set the final status');
select results_eq($$ select changed_by, reason from pg_temp.last_log(1) $$,
  $$ values (null::uuid, 'Reviewers agreed') $$,
  'an automatic decision is logged as a system change with a reason');

select pg_temp.vote(2, 1, 'selected');
select pg_temp.vote(2, 2, 'waitlisted');
select is(pg_temp.status(2), 'pending_decision', 'a disagreement goes to Pending Decision');
select is((select reason from pg_temp.last_log(2)), 'Reviewers disagreed', 'logged as a disagreement');

select pg_temp.vote(3, 1, 'maybe');
select pg_temp.vote(3, 2, 'maybe');
select is(pg_temp.status(3), 'pending_decision', 'Maybe goes to Pending Decision, even when everyone says it');

select pg_temp.vote(3, 1, 'selected');
select pg_temp.vote(3, 2, 'selected');
select is(pg_temp.status(3), 'selected', 'changing votes to agree settles a pending submission');

select pg_temp.vote(6, 1, 'not_selected');
select is(pg_temp.status(6), 'not_selected',
  'a reviewer who left without voting does not hold up the decision');

-- ============================================================
-- Majority rule
-- ============================================================
update public.projects set decision_rule = 'majority' where id = current_setting('test.p')::uuid;

select pg_temp.vote(4, 1, 'selected');
select pg_temp.vote(4, 2, 'selected');
select pg_temp.vote(4, 3, 'not_selected');
select is(pg_temp.status(4), 'selected', 'with the majority rule, 2 of 3 decide');
select is((select reason from pg_temp.last_log(4)), 'Majority vote', 'logged as a majority vote');

select pg_temp.vote(5, 1, 'selected');
select pg_temp.vote(5, 2, 'maybe');
select pg_temp.vote(5, 3, 'waitlisted');
select is(pg_temp.status(5), 'pending_decision', 'with no majority, it goes to Pending Decision');

-- ============================================================
-- Managers set the status
-- ============================================================
set local role anon;
select throws_ok($$ select public.set_submission_status('e1000002-0000-0000-0000-000000000000', 'selected') $$,
  '42501', null, 'anonymous visitors cannot set a status');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"c1000001-0000-0000-0000-000000000000","email":"d1@test.com"}';
select throws_ok($$ select public.set_submission_status('e1000002-0000-0000-0000-000000000000', 'selected') $$,
  '42501', 'Only managers can set a submission''s status', 'reviewers cannot set a status');
select throws_ok($$ select public.decide_submission('e1000002-0000-0000-0000-000000000000') $$,
  '42501', null, 'members cannot run the decision rule directly');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"c1000000-0000-0000-0000-000000000000","email":"downer@test.com"}';
select lives_ok($$ select public.set_submission_status('e1000002-0000-0000-0000-000000000000',
                    'waitlisted', '  Fits the show length  ', 'pending_decision') $$,
  'the owner settles a pending submission');
select throws_ok($$ select public.set_submission_status('e1000002-0000-0000-0000-000000000000',
                    'selected', null, 'pending_decision') $$,
  '40001', null, 'a stale expected status is refused instead of overwriting');
select throws_ok($$ select public.set_submission_status('e1000002-0000-0000-0000-000000000000', 'in_review') $$,
  'P0001', 'Managers can set Selected, Waitlisted, Not Selected or Pending Decision',
  'managers cannot set In Review or Submitted');
select lives_ok($$ select public.set_submission_status('e1000001-0000-0000-0000-000000000000', 'pending_decision') $$,
  'a manager can reopen a final status');
select lives_ok($$ select public.set_submission_status('e1000004-0000-0000-0000-000000000000', 'not_selected') $$,
  'a manager can change a final status decided by the reviewers');
reset role;
select is(pg_temp.status(4), 'not_selected', 'the manager''s change replaces the reviewers'' decision');

select is(pg_temp.status(2), 'waitlisted', 'the manager''s status is saved');
select results_eq($$ select changed_by, reason from pg_temp.last_log(2) $$,
  $$ select id, 'Fits the show length' from public.project_members
     where project_id = current_setting('test.p')::uuid and role = 'owner' $$,
  'the manager and the trimmed reason are logged');

select * from finish();
rollback;
