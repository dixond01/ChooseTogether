-- Tests for 20261213150000_follow_ups.sql: which acts need a follow-up
-- email, and the follow-up send lock.
-- Run with: npx supabase test db

begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

insert into auth.users (id, email, email_confirmed_at) values
  ('c3000000-0000-0000-0000-000000000000', 'fowner@test.com', now()),
  ('c3000001-0000-0000-0000-000000000000', 'frev@test.com', now());
insert into public.site_admins (user_id) values ('c3000000-0000-0000-0000-000000000000');

set local role authenticated;
set local request.jwt.claims = '{"sub":"c3000000-0000-0000-0000-000000000000","email":"fowner@test.com"}';
select set_config('test.p',
  (select id::text from public.create_project('Follow', 'follow-show', now() + interval '7 days')), true);
reset role;

insert into public.project_members (project_id, user_id, email, role, in_review_rotation)
values (current_setting('test.p')::uuid, 'c3000001-0000-0000-0000-000000000000', 'frev@test.com', 'member', true);

-- Act 1 (Ann, Cal) and act 2 (Dee) were emailed; act 3 is still undecided.
insert into public.submissions (id, project_id, act_title, description, agreed_at, status)
values
  ('e3000001-0000-0000-0000-000000000000', current_setting('test.p')::uuid, 'Duet', 'D', now(), 'selected'),
  ('e3000002-0000-0000-0000-000000000000', current_setting('test.p')::uuid, 'Solo', 'D', now(), 'not_selected'),
  ('e3000003-0000-0000-0000-000000000000', current_setting('test.p')::uuid, 'Trio', 'D', now(), 'in_review');
insert into public.email_log (submission_id, recipient_email, status_sent, subject, body, delivery_status, sent_at)
values
  ('e3000001-0000-0000-0000-000000000000', 'ann@test.com', 'selected', 's', 'b', 'sent', now() - interval '2 days'),
  ('e3000001-0000-0000-0000-000000000000', 'cal@test.com', 'selected', 's', 'b', 'sent', now() - interval '2 days'),
  ('e3000002-0000-0000-0000-000000000000', 'dee@test.com', 'not_selected', 's', 'b', 'sent', now() - interval '2 days');

set local role authenticated;
set local request.jwt.claims = '{"sub":"c3000000-0000-0000-0000-000000000000","email":"fowner@test.com"}';
select is((select count(*)::int from public.follow_ups_needed(current_setting('test.p')::uuid)), 0,
  'no act needs a follow-up while statuses match what was sent');
reset role;

-- Act 1 moves to the waitlist; act 2 is reopened.
update public.submissions set status = 'waitlisted' where id = 'e3000001-0000-0000-0000-000000000000';
update public.submissions set status = 'pending_decision' where id = 'e3000002-0000-0000-0000-000000000000';

set local role authenticated;
set local request.jwt.claims = '{"sub":"c3000000-0000-0000-0000-000000000000","email":"fowner@test.com"}';
select results_eq(
  $$ select submission_id, recipient_email, status_sent::text, status_now::text
     from public.follow_ups_needed(current_setting('test.p')::uuid) $$,
  $$ values ('e3000001-0000-0000-0000-000000000000'::uuid, 'ann@test.com', 'selected', 'waitlisted'),
            ('e3000001-0000-0000-0000-000000000000'::uuid, 'cal@test.com', 'selected', 'waitlisted'),
            ('e3000002-0000-0000-0000-000000000000'::uuid, 'dee@test.com', 'not_selected', 'pending_decision') $$,
  'a changed or reopened act is flagged for everyone who was emailed');
reset role;

-- A failed follow-up doesn't clear the flag; a sent one does, for that person.
insert into public.email_log (submission_id, kind, recipient_email, status_sent, subject, body, delivery_status, error)
values
  ('e3000001-0000-0000-0000-000000000000', 'follow_up', 'ann@test.com', 'waitlisted', 's', 'b', 'sent', null),
  ('e3000001-0000-0000-0000-000000000000', 'follow_up', 'CAL@test.com', 'waitlisted', 's', 'b', 'failed', 'quota');
-- Act 2 goes back to what was sent.
update public.submissions set status = 'not_selected' where id = 'e3000002-0000-0000-0000-000000000000';

set local role authenticated;
set local request.jwt.claims = '{"sub":"c3000000-0000-0000-0000-000000000000","email":"fowner@test.com"}';
select results_eq(
  $$ select submission_id, recipient_email from public.follow_ups_needed(current_setting('test.p')::uuid) $$,
  $$ values ('e3000001-0000-0000-0000-000000000000'::uuid, 'cal@test.com') $$,
  'a sent follow-up clears the flag; a failed one and changing back behave as expected');
reset role;

-- Changing again after a follow-up flags it again.
update public.submissions set status = 'selected' where id = 'e3000001-0000-0000-0000-000000000000';
set local role authenticated;
set local request.jwt.claims = '{"sub":"c3000000-0000-0000-0000-000000000000","email":"fowner@test.com"}';
select results_eq(
  $$ select recipient_email, status_sent::text from public.follow_ups_needed(current_setting('test.p')::uuid) $$,
  $$ values ('ann@test.com', 'waitlisted') $$,
  'the latest sent email is what counts');

-- ============================================================
-- The follow-up send lock
-- ============================================================
select is(public.begin_follow_up_send(current_setting('test.p')::uuid),
  (select id from public.project_members where project_id = current_setting('test.p')::uuid and role = 'owner'),
  'follow-ups can be sent while other acts are undecided');
select throws_ok($$ select public.begin_follow_up_send(current_setting('test.p')::uuid) $$,
  'Emails are already being sent. Try again in a few minutes.', 'a second send waits for the first');
select throws_ok($$ select public.begin_results_send(current_setting('test.p')::uuid) $$,
  'P0001', null, 'results and follow-ups share one lock');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"c3000001-0000-0000-0000-000000000000","email":"frev@test.com"}';
select throws_ok($$ select * from public.follow_ups_needed(current_setting('test.p')::uuid) $$,
  '42501', null, 'reviewers cannot see who needs a follow-up');
select throws_ok($$ select public.begin_follow_up_send(current_setting('test.p')::uuid) $$,
  '42501', null, 'reviewers cannot send follow-ups');
reset role;

select * from finish();
rollback;
