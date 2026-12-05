-- Tests for 20261210150000_email_log.sql: the send lock and checks, the
-- per-act email status, and who can read the email log.
-- Run with: npx supabase test db

begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

insert into auth.users (id, email, email_confirmed_at) values
  ('c2000000-0000-0000-0000-000000000000', 'eowner@test.com', now()),
  ('c2000001-0000-0000-0000-000000000000', 'erev@test.com', now());
insert into public.site_admins (user_id) values ('c2000000-0000-0000-0000-000000000000');

set local role authenticated;
set local request.jwt.claims = '{"sub":"c2000000-0000-0000-0000-000000000000","email":"eowner@test.com"}';
select set_config('test.p',
  (select id::text from public.create_project('Emails', 'email-show', now() + interval '7 days')), true);
reset role;

insert into public.project_members (project_id, user_id, email, role, in_review_rotation)
values (current_setting('test.p')::uuid, 'c2000001-0000-0000-0000-000000000000', 'erev@test.com', 'member', true);

-- ============================================================
-- Readiness checks
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"c2000000-0000-0000-0000-000000000000","email":"eowner@test.com"}';
select throws_ok($$ select public.begin_results_send(current_setting('test.p')::uuid) $$,
  'There are no acts to send results for', 'a project with no acts cannot send');
reset role;

-- Act 1: two participants, one sharing an email (de-duplicated). Act 2: one.
insert into public.submissions (id, project_id, act_title, description, agreed_at, status)
values
  ('e2000001-0000-0000-0000-000000000000', current_setting('test.p')::uuid, 'Duet', 'D', now(), 'selected'),
  ('e2000002-0000-0000-0000-000000000000', current_setting('test.p')::uuid, 'Solo', 'D', now(), 'in_review');
insert into public.participants (id, submission_id, position, name) values
  ('f2000001-0000-0000-0000-000000000000', 'e2000001-0000-0000-0000-000000000000', 1, 'Ann'),
  ('f2000002-0000-0000-0000-000000000000', 'e2000001-0000-0000-0000-000000000000', 2, 'Ben'),
  ('f2000003-0000-0000-0000-000000000000', 'e2000001-0000-0000-0000-000000000000', 3, 'Cal'),
  ('f2000004-0000-0000-0000-000000000000', 'e2000002-0000-0000-0000-000000000000', 1, 'Dee');
insert into public.participant_emails (participant_id, email) values
  ('f2000001-0000-0000-0000-000000000000', 'ann@test.com'),
  ('f2000002-0000-0000-0000-000000000000', 'Ann@Test.com'),
  ('f2000003-0000-0000-0000-000000000000', 'cal@test.com'),
  ('f2000004-0000-0000-0000-000000000000', 'dee@test.com');

set local role authenticated;
set local request.jwt.claims = '{"sub":"c2000000-0000-0000-0000-000000000000","email":"eowner@test.com"}';
select throws_ok($$ select public.begin_results_send(current_setting('test.p')::uuid) $$,
  '1 act is not decided yet', 'sending waits until every act is decided');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"c2000001-0000-0000-0000-000000000000","email":"erev@test.com"}';
select throws_ok($$ select public.begin_results_send(current_setting('test.p')::uuid) $$,
  '42501', null, 'reviewers cannot send results');
select throws_ok($$ select * from public.results_email_status(current_setting('test.p')::uuid) $$,
  '42501', null, 'reviewers cannot see who was emailed');
reset role;

update public.submissions set status = 'not_selected' where id = 'e2000002-0000-0000-0000-000000000000';

-- ============================================================
-- The send lock
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"c2000000-0000-0000-0000-000000000000","email":"eowner@test.com"}';
select is(public.begin_results_send(current_setting('test.p')::uuid),
  (select id from public.project_members where project_id = current_setting('test.p')::uuid and role = 'owner'),
  'the owner starts a send and gets their member id back');
select throws_ok($$ select public.begin_results_send(current_setting('test.p')::uuid) $$,
  'Results are already being sent. Try again in a few minutes.', 'a second send waits for the first');
select throws_ok($$ select public.end_results_send(current_setting('test.p')::uuid, true) $$,
  '42501', null, 'signed-in users cannot end a send');
reset role;

select public.end_results_send(current_setting('test.p')::uuid, false);
select results_eq(
  $$ select results_sending_until, results_sent_at from public.projects where id = current_setting('test.p')::uuid $$,
  $$ values (null::timestamptz, null::timestamptz) $$,
  'ending a send with nothing sent releases the lock and leaves results unsent');

update public.projects set results_sending_until = now() - interval '1 minute'
where id = current_setting('test.p')::uuid;
set local role authenticated;
set local request.jwt.claims = '{"sub":"c2000000-0000-0000-0000-000000000000","email":"eowner@test.com"}';
select lives_ok($$ select public.begin_results_send(current_setting('test.p')::uuid) $$,
  'an expired lock (a crashed send) does not block the next one');
reset role;
select public.end_results_send(current_setting('test.p')::uuid, true);
select isnt((select results_sent_at from public.projects where id = current_setting('test.p')::uuid),
  null, 'ending a send that sent something marks results as sent');

-- ============================================================
-- Per-act status and log access
-- ============================================================
insert into public.email_log (submission_id, recipient_email, status_sent, subject, body, delivery_status, error)
values
  ('e2000001-0000-0000-0000-000000000000', 'ann@test.com', 'selected', 's', 'b', 'sent', null),
  ('e2000001-0000-0000-0000-000000000000', 'cal@test.com', 'selected', 's', 'b', 'failed', 'quota'),
  ('e2000002-0000-0000-0000-000000000000', 'dee@test.com', 'not_selected', 's', 'b', 'failed', 'quota'),
  ('e2000002-0000-0000-0000-000000000000', 'DEE@test.com', 'not_selected', 's', 'b', 'sent', null);

set local role authenticated;
set local request.jwt.claims = '{"sub":"c2000000-0000-0000-0000-000000000000","email":"eowner@test.com"}';
select results_eq(
  $$ select submission_id, recipients, sent, failed from public.results_email_status(current_setting('test.p')::uuid)
     order by submission_id $$,
  $$ values ('e2000001-0000-0000-0000-000000000000'::uuid, 2, 1, 1),
            ('e2000002-0000-0000-0000-000000000000'::uuid, 1, 1, 0) $$,
  'status counts distinct emails, and a later success clears an earlier failure');
select is((select count(*)::int from public.email_log), 4, 'managers can read the email log');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"c2000001-0000-0000-0000-000000000000","email":"erev@test.com"}';
select is((select count(*)::int from public.email_log), 0, 'reviewers cannot read the email log');
select throws_ok(
  $$ insert into public.email_log (submission_id, recipient_email, status_sent, subject, body, delivery_status)
     values ('e2000001-0000-0000-0000-000000000000', 'x@test.com', 'selected', 's', 'b', 'sent') $$,
  '42501', null, 'the browser cannot write to the email log');
reset role;

select * from finish();
rollback;
