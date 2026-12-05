-- Tests for 20261216150000_delete_project.sql: only the owner deletes a
-- project, only through delete_project(), which returns the R2 keys to remove.
-- (The cascade itself is checked in rls_and_constraints.test.sql.)
-- Run with: npx supabase test db

begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

insert into auth.users (id, email, email_confirmed_at) values
  ('c3000000-0000-0000-0000-000000000000', 'pdowner@test.com', now()),
  ('c3000001-0000-0000-0000-000000000000', 'pdco@test.com', now());
insert into public.site_admins (user_id) values ('c3000000-0000-0000-0000-000000000000');

set local role authenticated;
set local request.jwt.claims = '{"sub":"c3000000-0000-0000-0000-000000000000","email":"pdowner@test.com"}';
select set_config('test.p',
  (select id::text from public.create_project('Doomed', 'doomed-show', now() + interval '7 days')), true);
reset role;

insert into public.project_members (project_id, user_id, email, role)
values (current_setting('test.p')::uuid, 'c3000001-0000-0000-0000-000000000000', 'pdco@test.com', 'co_manager');

-- Three files: converted, original already deleted by retention, not converted yet.
insert into public.submissions (id, project_id, act_title, description, agreed_at) values
  ('e3000001-0000-0000-0000-000000000000', current_setting('test.p')::uuid, 'A', 'Desc', now()),
  ('e3000002-0000-0000-0000-000000000000', current_setting('test.p')::uuid, 'B', 'Desc', now()),
  ('e3000003-0000-0000-0000-000000000000', current_setting('test.p')::uuid, 'C', 'Desc', now());
insert into public.media_files
  (submission_id, kind, original_key, original_mime, original_size_bytes, converted_key, original_deleted_at)
values
  ('e3000001-0000-0000-0000-000000000000', 'video', 'originals/pd1.mov', 'video/quicktime', 1, 'converted/pd1.mp4', null),
  ('e3000002-0000-0000-0000-000000000000', 'video', 'originals/pd2.mov', 'video/quicktime', 1, 'converted/pd2.mp4', now()),
  ('e3000003-0000-0000-0000-000000000000', 'video', 'originals/pd3.mov', 'video/quicktime', 1, null, null);

-- ============================================================
-- Who can delete
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"c3000001-0000-0000-0000-000000000000","email":"pdco@test.com"}';
select throws_ok($$ select * from public.delete_project(current_setting('test.p')::uuid) $$,
  '42501', null, 'a co-manager cannot delete the project');

set local request.jwt.claims = '{"sub":"c3000000-0000-0000-0000-000000000000","email":"pdowner@test.com"}';
delete from public.projects where id = current_setting('test.p')::uuid;
reset role;
select is((select count(*)::int from public.projects where id = current_setting('test.p')::uuid), 1,
  'not even the owner can delete the row directly, which would skip the files');

-- ============================================================
-- Not while results are being sent
-- ============================================================
update public.projects set results_sending_until = now() + interval '5 minutes'
where id = current_setting('test.p')::uuid;
set local role authenticated;
select throws_ok($$ select * from public.delete_project(current_setting('test.p')::uuid) $$,
  '55000', null, 'a project cannot be deleted while results are being sent');
reset role;
update public.projects set results_sending_until = null where id = current_setting('test.p')::uuid;

-- ============================================================
-- The owner deletes it
-- ============================================================
set local role authenticated;
select results_eq(
  $$ select original_key, converted_key from public.delete_project(current_setting('test.p')::uuid)
     order by converted_key nulls last $$,
  $$ values ('originals/pd1.mov', 'converted/pd1.mp4'),
            (null::text, 'converted/pd2.mp4'),
            ('originals/pd3.mov', null::text) $$,
  'returns every file still in R2, skipping originals retention already deleted');
reset role;
select is((select count(*)::int from public.projects where id = current_setting('test.p')::uuid), 0,
  'the project is gone');
select is((select count(*)::int from public.media_files
           where original_key like 'originals/pd%'), 0, 'and its file records with it');

set local role authenticated;
select throws_ok($$ select * from public.delete_project(current_setting('test.p')::uuid) $$,
  '42501', null, 'a deleted (or unknown) project gives the same error as a forbidden one');
reset role;

select * from finish();
rollback;
