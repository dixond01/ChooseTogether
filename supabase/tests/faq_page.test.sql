-- Tests for the FAQ page (20261218150000_faq_page.sql).
-- Run with: npx supabase test db

begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

insert into auth.users (id, email, email_confirmed_at) values
  ('b1111111-1111-1111-1111-111111111111', 'qowner@test.com',  now()),
  ('b3333333-3333-3333-3333-333333333333', 'qmember@test.com', now());
insert into public.site_admins (user_id) values ('b1111111-1111-1111-1111-111111111111');

set local role authenticated;
set local request.jwt.claims = '{"sub":"b1111111-1111-1111-1111-111111111111","email":"qowner@test.com"}';
select set_config('test.project_id',
  (select id::text from public.create_project('Recital', 'recital', now() + interval '7 days')), true);

reset role;
set local role service_role;
insert into public.project_members (project_id, email, role, user_id) values
  (current_setting('test.project_id')::uuid, 'qmember@test.com', 'member',
   'b3333333-3333-3333-3333-333333333333');

select is((select faq_enabled from public.projects where slug = 'recital'), false, 'the FAQ is off by default');
select is((select faq from public.projects where slug = 'recital'), '[]'::jsonb, 'the FAQ starts empty');

-- ============================================================
-- Validation
-- ============================================================
select throws_ok($$ update public.projects set faq = '{}' where slug = 'recital' $$,
  '23514', null, 'the FAQ must be a list');
select throws_ok($$ update public.projects set faq = '[{}]' where slug = 'recital' $$,
  '23514', null, 'an item needs a question and an answer');
select throws_ok($$ update public.projects set faq = '[{"question": "  ", "answer": "Yes"}]' where slug = 'recital' $$,
  '23514', null, 'a question can''t be blank');
select throws_ok($$ update public.projects set faq = '[{"question": "Q?", "answer": 5}]' where slug = 'recital' $$,
  '23514', null, 'an answer must be text');
select throws_ok($$ update public.projects set faq = '[{"question": "Q?", "answer": "A", "x": 1}]' where slug = 'recital' $$,
  '23514', null, 'an item has no other keys');

-- ============================================================
-- Who can change it
-- ============================================================
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"b3333333-3333-3333-3333-333333333333","email":"qmember@test.com"}';
update public.projects set faq_enabled = true where slug = 'recital';
reset role;
select is((select faq_enabled from public.projects where slug = 'recital'), false, 'a reviewer can''t turn the FAQ on');

set local role authenticated;
set local request.jwt.claims = '{"sub":"b1111111-1111-1111-1111-111111111111","email":"qowner@test.com"}';
update public.projects
   set faq = '[{"question": "When is the show?", "answer": "December 20."}]'
 where slug = 'recital';
select is((select jsonb_array_length(faq) from public.projects where slug = 'recital'), 1, 'a manager can add questions');

-- ============================================================
-- Public page
-- ============================================================
reset role;
set local role anon;
select is((select count(*) from public.get_public_faq('recital')), 0::bigint, 'a switched-off FAQ isn''t public');

reset role;
set local role service_role;
update public.projects set faq_enabled = true where slug = 'recital';
reset role;
set local role anon;
select is((select faq -> 0 ->> 'question' from public.get_public_faq('recital')), 'When is the show?',
  'anyone can read a switched-on FAQ');
select is((select count(*) from public.get_public_faq('no-such-form')), 0::bigint, 'an unknown link has no FAQ');

select * from finish();
rollback;
