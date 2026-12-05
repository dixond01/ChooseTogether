-- Tests for multiple-choice custom fields
-- (20261211170000_multi_choice_type.sql, 20261211170100_multi_choice_answers.sql).
-- Run with: npx supabase test db

begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

insert into auth.users (id, email, email_confirmed_at) values
  ('f1111111-1111-1111-1111-111111111111', 'mowner@test.com', now());
insert into public.site_admins (user_id) values ('f1111111-1111-1111-1111-111111111111');

set local role authenticated;
set local request.jwt.claims = '{"sub":"f1111111-1111-1111-1111-111111111111","email":"mowner@test.com"}';
select set_config('test.p',
  (select id::text from public.create_project('Multi', 'multi-show', now() + interval '7 days',
     '{"file_requirement": "none"}'::jsonb)), true);

-- ============================================================
-- Field definitions
-- ============================================================

select lives_ok(
  $$ insert into public.project_fields (id, project_id, label, type, required, position, options)
     values ('ee000000-0000-0000-0000-000000000001', current_setting('test.p')::uuid,
             'Instruments', 'multi_choice', true, 1, '{Piano,Guitar,Drums}') $$,
  'a manager can add a multiple-choice field');

select throws_ok(
  $$ insert into public.project_fields (project_id, label, type, position)
     values (current_setting('test.p')::uuid, 'No options', 'multi_choice', 2) $$,
  '23514', null,
  'a multiple-choice field needs options');

-- ============================================================
-- Answers
-- ============================================================
reset role;
set local role service_role;

create temp table r as
  select * from public.create_submission(current_setting('test.p')::uuid, 'Band', 'We play', false,
    '[{"name":"Ana","email":"ana@test.com"}]',
    '[{"field_id":"ee000000-0000-0000-0000-000000000001","value_options":["Piano","Drums"]}]',
    null);

select is(
  (select value_options::text from public.submission_answers
    where submission_id = (select submission_id from r)),
  '{Piano,Drums}',
  'several picks are saved, in order');

select is(
  (select value_text from public.submission_answers
    where submission_id = (select submission_id from r)),
  null,
  'and nothing else is filled in');

select throws_ok(
  $$ select * from public.create_submission(current_setting('test.p')::uuid, 'Band', 'We play', false,
       '[{"name":"Ana","email":"ana@test.com"}]',
       '[{"field_id":"ee000000-0000-0000-0000-000000000001","value_options":["Piano","Kazoo"]}]',
       null) $$,
  '23514', null,
  'a pick that is not an option is refused');

select throws_ok(
  $$ select * from public.create_submission(current_setting('test.p')::uuid, 'Band', 'We play', false,
       '[{"name":"Ana","email":"ana@test.com"}]',
       '[{"field_id":"ee000000-0000-0000-0000-000000000001","value_options":["Piano","Piano"]}]',
       null) $$,
  '23514', null,
  'the same option twice is refused');

select throws_ok(
  $$ select * from public.create_submission(current_setting('test.p')::uuid, 'Band', 'We play', false,
       '[{"name":"Ana","email":"ana@test.com"}]',
       '[{"field_id":"ee000000-0000-0000-0000-000000000001","value_options":[]}]',
       null) $$,
  '23514', null,
  'an empty list of picks is refused');

select throws_ok(
  $$ select * from public.create_submission(current_setting('test.p')::uuid, 'Band', 'We play', false,
       '[{"name":"Ana","email":"ana@test.com"}]', '[]', null) $$,
  '22023', 'Fill in "Instruments".',
  'a required multiple-choice field needs at least one pick');

select throws_ok(
  $$ select * from public.create_submission(current_setting('test.p')::uuid, 'Band', 'We play', false,
       '[{"name":"Ana","email":"ana@test.com"}]',
       '[{"field_id":"ee000000-0000-0000-0000-000000000001","value_text":"Piano"}]',
       null) $$,
  '23514', null,
  'a single text answer does not fit a multiple-choice field');

-- ============================================================
-- Options once there are answers
-- ============================================================
select throws_ok(
  $$ update public.project_fields set options = '{Piano,Guitar}'
      where id = 'ee000000-0000-0000-0000-000000000001' $$,
  '23514', null,
  'options with answers can''t be removed');

select * from finish();
rollback;
