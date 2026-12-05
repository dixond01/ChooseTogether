-- Tests for 20261214150000_reprocess_and_retention.sql: request_reprocess(),
-- claim_expired_originals() and restore_original().
-- Run with: npx supabase test db

begin;
create extension if not exists pgtap with schema extensions;
select plan(24);

insert into auth.users (id, email, email_confirmed_at) values
  ('c4000000-0000-0000-0000-000000000000', 'rowner@test.com', now()),
  ('c4000001-0000-0000-0000-000000000000', 'rrev@test.com', now()),
  ('c4000002-0000-0000-0000-000000000000', 'rstranger@test.com', now());
insert into public.site_admins (user_id) values ('c4000000-0000-0000-0000-000000000000');

set local role authenticated;
set local request.jwt.claims = '{"sub":"c4000000-0000-0000-0000-000000000000","email":"rowner@test.com"}';
select set_config('test.p',
  (select id::text from public.create_project('Redo', 'redo-show', now() + interval '7 days')), true);
reset role;

insert into public.project_members (id, project_id, user_id, email, role, in_review_rotation)
values ('c4100001-0000-0000-0000-000000000000', current_setting('test.p')::uuid,
        'c4000001-0000-0000-0000-000000000000', 'rrev@test.com', 'member', true);

insert into public.submissions (id, project_id, act_title, description, agreed_at)
select ('e400000' || n || '-0000-0000-0000-000000000000')::uuid,
       current_setting('test.p')::uuid, 'Act ' || n, 'D', now()
from generate_series(1, 7) n;

-- 1 converted video        2 PNG shown from its original   3 original already deleted
-- 4 still uploading        5 converted 3 days ago          6 conversion failed
-- 7 converted 3 days ago, with a Reprocess still queued
insert into public.media_files (id, submission_id, kind, original_key, original_mime, original_size_bytes,
                                converted_key, processing_status, original_deleted_at) values
  ('a4000001-0000-0000-0000-000000000000', 'e4000001-0000-0000-0000-000000000000', 'video', 'originals/r/1.mov', 'video/quicktime', 10, 'converted/r/1.mp4', 'ready', null),
  ('a4000002-0000-0000-0000-000000000000', 'e4000002-0000-0000-0000-000000000000', 'image', 'originals/r/2.png', 'image/png', 10, 'originals/r/2.png', 'ready', null),
  ('a4000003-0000-0000-0000-000000000000', 'e4000003-0000-0000-0000-000000000000', 'video', 'originals/r/3.mov', 'video/quicktime', 10, 'converted/r/3.mp4', 'ready', now()),
  ('a4000004-0000-0000-0000-000000000000', 'e4000004-0000-0000-0000-000000000000', 'video', 'originals/r/4.mov', 'video/quicktime', 10, null, 'pending', null),
  ('a4000005-0000-0000-0000-000000000000', 'e4000005-0000-0000-0000-000000000000', 'video', 'originals/r/5.mov', 'video/quicktime', 10, 'converted/r/5.mp4', 'ready', null),
  ('a4000006-0000-0000-0000-000000000000', 'e4000006-0000-0000-0000-000000000000', 'video', 'originals/r/6.mov', 'video/quicktime', 10, null, 'failed', null),
  ('a4000007-0000-0000-0000-000000000000', 'e4000007-0000-0000-0000-000000000000', 'video', 'originals/r/7.mov', 'video/quicktime', 10, 'converted/r/7.mp4', 'ready', null);

insert into public.processing_jobs (media_file_id, status, finished_at) values
  ('a4000001-0000-0000-0000-000000000000', 'done', now() - interval '1 day'),
  ('a4000002-0000-0000-0000-000000000000', 'done', now() - interval '3 days'),
  ('a4000003-0000-0000-0000-000000000000', 'done', now() - interval '3 days'),
  ('a4000004-0000-0000-0000-000000000000', 'awaiting_upload', null),
  ('a4000005-0000-0000-0000-000000000000', 'done', now() - interval '3 days'),
  ('a4000006-0000-0000-0000-000000000000', 'failed', now() - interval '3 days'),
  ('a4000007-0000-0000-0000-000000000000', 'done', now() - interval '3 days'),
  ('a4000007-0000-0000-0000-000000000000', 'queued', null);

-- ============================================================
-- request_reprocess: who can call it
-- ============================================================
set local role anon;
select throws_ok($$ select public.request_reprocess('e4000001-0000-0000-0000-000000000000') $$,
  '42501', null, 'anonymous visitors cannot reprocess');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"c4000002-0000-0000-0000-000000000000","email":"rstranger@test.com"}';
select throws_ok($$ select public.request_reprocess('e4000001-0000-0000-0000-000000000000') $$,
  '42501', null, 'someone outside the project cannot reprocess');
select throws_ok($$ select * from public.claim_expired_originals() $$,
  '42501', null, 'signed-in users cannot claim originals for deletion');
select throws_ok($$ select public.restore_original('a4000001-0000-0000-0000-000000000000') $$,
  '42501', null, 'signed-in users cannot restore originals');
reset role;

-- ============================================================
-- request_reprocess: a reviewer clicks it
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"c4000001-0000-0000-0000-000000000000","email":"rrev@test.com"}';
select set_config('test.job',
  public.request_reprocess('e4000001-0000-0000-0000-000000000000')::text, true);
select isnt(current_setting('test.job'), null, 'a reviewer can reprocess a converted video');
select is(public.request_reprocess('e4000001-0000-0000-0000-000000000000'), null,
  'a second click while the job is open does nothing');
select throws_ok($$ select public.request_reprocess('e4000002-0000-0000-0000-000000000000') $$,
  '22023', null, 'a file shown from its original cannot be reprocessed');
select throws_ok($$ select public.request_reprocess('e4000003-0000-0000-0000-000000000000') $$,
  '55000', null, 'a file whose original was deleted cannot be reprocessed');
select is(public.request_reprocess('e4000004-0000-0000-0000-000000000000'), null,
  'a file still uploading is left alone');
select ok(public.request_reprocess('e4000006-0000-0000-0000-000000000000') is not null,
  'a file whose conversion failed can be reprocessed');
reset role;

select results_eq(
  $$ select mode::text, status::text, requested_by from public.processing_jobs
     where id = current_setting('test.job')::uuid $$,
  $$ values ('safe', 'queued', 'c4100001-0000-0000-0000-000000000000'::uuid) $$,
  'the job is queued in safe mode and records who asked');
select is((select processing_status::text from public.media_files where id = 'a4000001-0000-0000-0000-000000000000'),
  'pending', 'the file shows as processing again');
select is((select count(*)::int from public.processing_jobs
           where media_file_id = 'a4000001-0000-0000-0000-000000000000' and status = 'queued'),
  1, 'only one open job for the file');
select is((select status::text from public.processing_jobs
           where media_file_id = 'a4000004-0000-0000-0000-000000000000'),
  'awaiting_upload', 'the uploading file keeps its single job');

-- The reprocess of file 1 fails: the earlier conversion stays in use.
set local role service_role;
select is((select count(*)::int from public.claim_job(current_setting('test.job')::uuid)), 1, 'the worker claims the job');
select ok(public.finish_job(current_setting('test.job')::uuid, false, null, null, 'safe mode failed'), 'the worker records the failure');
reset role;
select is((select processing_status::text from public.media_files where id = 'a4000001-0000-0000-0000-000000000000'),
  'ready', 'a failed reprocess keeps the earlier conversion');

-- ============================================================
-- Retention: keep until results are sent (the default)
-- ============================================================
set local role service_role;
select is((select count(*)::int from public.claim_expired_originals()), 0,
  'nothing is deleted before results are sent');
reset role;

insert into public.email_log (submission_id, recipient_email, status_sent, subject, body, delivery_status)
values
  ('e4000001-0000-0000-0000-000000000000', 'a@test.com', 'selected', 's', 'b', 'sent'),
  ('e4000002-0000-0000-0000-000000000000', 'b@test.com', 'selected', 's', 'b', 'sent'),
  ('e4000005-0000-0000-0000-000000000000', 'c@test.com', 'selected', 's', 'b', 'failed');

set local role service_role;
select results_eq(
  $$ select media_file_id, original_key from public.claim_expired_originals() $$,
  $$ values ('a4000001-0000-0000-0000-000000000000'::uuid, 'originals/r/1.mov') $$,
  'only the act with a sent result email and its own converted copy is claimed');
select isnt((select original_deleted_at from public.media_files where id = 'a4000001-0000-0000-0000-000000000000'),
  null, 'the claimed original is marked deleted');
select is((select count(*)::int from public.claim_expired_originals()), 0,
  'a claimed original is not returned twice');
select public.restore_original('a4000001-0000-0000-0000-000000000000');
select is((select original_deleted_at from public.media_files where id = 'a4000001-0000-0000-0000-000000000000'),
  null, 'restore_original undoes the mark after a failed R2 delete');
reset role;

-- ============================================================
-- Retention: keep forever, then delete after conversion (2-day grace)
-- ============================================================
update public.projects set retention_policy = 'forever' where id = current_setting('test.p')::uuid;
set local role service_role;
select is((select count(*)::int from public.claim_expired_originals()), 0,
  'keep forever deletes nothing');
reset role;

update public.projects set retention_policy = 'after_conversion', retention_grace_days = 2
where id = current_setting('test.p')::uuid;
set local role service_role;
-- 1: converted a day ago. 2: no copy of its own. 3: already gone.
-- 6: failed (Reprocess queued). 7: Reprocess queued.
select results_eq(
  $$ select media_file_id from public.claim_expired_originals() $$,
  $$ values ('a4000005-0000-0000-0000-000000000000'::uuid) $$,
  'after conversion: only files past the grace period with no open job are claimed');
reset role;

select * from finish();
rollback;
