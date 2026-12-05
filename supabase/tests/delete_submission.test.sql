-- Tests for 20261212150000_delete_submission.sql: who can delete a
-- submission, what goes with it, and when it's blocked.
-- Run with: npx supabase test db

begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

insert into auth.users (id, email, email_confirmed_at) values
  ('d3000000-0000-0000-0000-000000000000', 'downer@test.com', now()),
  ('d3000001-0000-0000-0000-000000000000', 'drev@test.com', now()),
  ('d3000002-0000-0000-0000-000000000000', 'dout@test.com', now());
insert into public.site_admins (user_id) values ('d3000000-0000-0000-0000-000000000000');

set local role authenticated;
set local request.jwt.claims = '{"sub":"d3000000-0000-0000-0000-000000000000","email":"downer@test.com"}';
select set_config('test.p',
  (select id::text from public.create_project('Deletes', 'delete-show', now() + interval '7 days')), true);
reset role;

insert into public.project_members (id, project_id, user_id, email, role, in_review_rotation)
values ('d4000001-0000-0000-0000-000000000000', current_setting('test.p')::uuid,
        'd3000001-0000-0000-0000-000000000000', 'drev@test.com', 'member', true);

-- Act 1: reviewed, with a file, tag and history. Act 2: results emailed.
insert into public.submissions (id, project_id, act_title, description, agreed_at)
values
  ('e3000001-0000-0000-0000-000000000000', current_setting('test.p')::uuid, 'Juggler', 'D', now()),
  ('e3000002-0000-0000-0000-000000000000', current_setting('test.p')::uuid, 'Singer', 'D', now());
insert into public.participants (id, submission_id, position, name) values
  ('f3000001-0000-0000-0000-000000000000', 'e3000001-0000-0000-0000-000000000000', 1, 'Ann'),
  ('f3000002-0000-0000-0000-000000000000', 'e3000002-0000-0000-0000-000000000000', 1, 'Bo');
insert into public.participant_emails (participant_id, email) values
  ('f3000001-0000-0000-0000-000000000000', 'ann@test.com'),
  ('f3000002-0000-0000-0000-000000000000', 'bo@test.com');
insert into public.media_files (id, submission_id, kind, original_key, original_mime, original_size_bytes, converted_key)
values ('a3000001-0000-0000-0000-000000000000', 'e3000001-0000-0000-0000-000000000000', 'video',
        'originals/p/juggler.mov', 'video/quicktime', 100, 'converted/p/juggler.mp4');
insert into public.processing_jobs (media_file_id, status)
values ('a3000001-0000-0000-0000-000000000000', 'done');
insert into public.assignments (id, submission_id, member_id)
values ('b3000001-0000-0000-0000-000000000000', 'e3000001-0000-0000-0000-000000000000',
        'd4000001-0000-0000-0000-000000000000');
insert into public.votes (assignment_id, choice) values ('b3000001-0000-0000-0000-000000000000', 'selected');
insert into public.tags (id, project_id, name)
values ('c3000001-0000-0000-0000-000000000000', current_setting('test.p')::uuid, 'Funny');
insert into public.submission_tags (submission_id, tag_id, member_id)
values ('e3000001-0000-0000-0000-000000000000', 'c3000001-0000-0000-0000-000000000000',
        'd4000001-0000-0000-0000-000000000000');
update public.submissions set status = 'selected' where id = 'e3000001-0000-0000-0000-000000000000';
update public.submissions set status = 'not_selected', last_emailed_status = 'not_selected'
where id = 'e3000002-0000-0000-0000-000000000000';
insert into public.email_log (submission_id, recipient_email, status_sent, subject, body, delivery_status)
values ('e3000002-0000-0000-0000-000000000000', 'bo@test.com', 'not_selected', 's', 'b', 'sent');

-- ============================================================
-- Who can delete
-- ============================================================
set local role anon;
select throws_ok($$ select * from public.delete_submission('e3000001-0000-0000-0000-000000000000') $$,
  '42501', null, 'the public cannot delete submissions');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"d3000001-0000-0000-0000-000000000000","email":"drev@test.com"}';
select throws_ok($$ select * from public.delete_submission('e3000001-0000-0000-0000-000000000000') $$,
  '42501', null, 'reviewers cannot delete submissions');
select results_eq(
  $$ with d as (delete from public.submissions where id = 'e3000001-0000-0000-0000-000000000000' returning 1)
     select count(*)::int from d $$,
  $$ values (0) $$,
  'reviewers cannot delete rows directly either (RLS has no delete policy)');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"d3000002-0000-0000-0000-000000000000","email":"dout@test.com"}';
select throws_ok($$ select * from public.delete_submission('e3000001-0000-0000-0000-000000000000') $$,
  '42501', null, 'people outside the project cannot delete submissions');
reset role;

-- ============================================================
-- When it's blocked
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"d3000000-0000-0000-0000-000000000000","email":"downer@test.com"}';
select throws_ok($$ select * from public.delete_submission('e3000002-0000-0000-0000-000000000000') $$,
  '55000', null, 'an act whose results were emailed cannot be deleted');
reset role;

update public.projects set results_sending_until = now() + interval '5 minutes'
where id = current_setting('test.p')::uuid;
set local role authenticated;
set local request.jwt.claims = '{"sub":"d3000000-0000-0000-0000-000000000000","email":"downer@test.com"}';
select throws_ok($$ select * from public.delete_submission('e3000001-0000-0000-0000-000000000000') $$,
  'Results are being sent right now. Try again when sending finishes.',
  'nothing is deleted while results are being sent');
reset role;
update public.projects set results_sending_until = null where id = current_setting('test.p')::uuid;

-- ============================================================
-- Deleting
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"d3000000-0000-0000-0000-000000000000","email":"downer@test.com"}';
select results_eq(
  $$ select * from public.delete_submission('e3000001-0000-0000-0000-000000000000') $$,
  $$ values ('originals/p/juggler.mov', 'converted/p/juggler.mp4') $$,
  'a manager deletes a decided act and gets its R2 keys back');
reset role;

select is((select count(*)::int from public.submissions where id = 'e3000001-0000-0000-0000-000000000000'),
  0, 'the submission is gone');
select is(
  (select count(*)::int from public.participants where submission_id = 'e3000001-0000-0000-0000-000000000000')
  + (select count(*)::int from public.participant_emails where participant_id = 'f3000001-0000-0000-0000-000000000000')
  + (select count(*)::int from public.media_files where submission_id = 'e3000001-0000-0000-0000-000000000000')
  + (select count(*)::int from public.processing_jobs where media_file_id = 'a3000001-0000-0000-0000-000000000000'),
  0, 'participants, emails, the file record and jobs go with it');
select is(
  (select count(*)::int from public.assignments where submission_id = 'e3000001-0000-0000-0000-000000000000')
  + (select count(*)::int from public.votes where assignment_id = 'b3000001-0000-0000-0000-000000000000')
  + (select count(*)::int from public.submission_tags where submission_id = 'e3000001-0000-0000-0000-000000000000')
  + (select count(*)::int from public.decision_log where submission_id = 'e3000001-0000-0000-0000-000000000000'),
  0, 'assignments, votes, tags and history go with it');
select is((select count(*)::int from public.tags where id = 'c3000001-0000-0000-0000-000000000000'),
  1, 'the tag itself stays in the project''s pool');
select is((select count(*)::int from public.submissions where id = 'e3000002-0000-0000-0000-000000000000'),
  1, 'other acts are untouched');

select * from finish();
rollback;
