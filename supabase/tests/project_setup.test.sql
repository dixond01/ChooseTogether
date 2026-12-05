-- Tests for project types and full setup at creation
-- (20261211150000_project_types_and_setup.sql).
-- Run with: npx supabase test db

begin;
create extension if not exists pgtap with schema extensions;
select plan(26);

insert into auth.users (id, email, email_confirmed_at) values
  ('d1111111-1111-1111-1111-111111111111', 'setup-admin@test.com', now()),
  ('d2222222-2222-2222-2222-222222222222', 'setup-requester@test.com', now());
insert into public.site_admins (user_id) values ('d1111111-1111-1111-1111-111111111111');

set local role authenticated;
set local request.jwt.claims = '{"sub":"d1111111-1111-1111-1111-111111111111","email":"setup-admin@test.com"}';

-- ============================================================
-- Creating with settings
-- ============================================================

select is(
  (select project_type::text from public.create_project('Plain', 'setup-plain', now() + interval '7 days')),
  'other',
  'a project created without settings is type other');

select lives_ok(
  $$ select public.create_project('Gala', 'setup-gala', now() + interval '7 days', '{
       "project_type": "show",
       "title_label": "Act Title",
       "participant_label": "Performer", "participants_label": "Performers",
       "accepted_kinds": ["video"],
       "max_participants": 8, "max_duration_seconds": 300,
       "agreement_text": "  I agree.  ",
       "reviewers_per_submission": 3, "decision_rule": "majority", "score_required": true,
       "retention_policy": "after_conversion", "retention_grace_days": 14,
       "target_show_seconds": 5400,
       "fields": [
         {"label": "Stage Needs", "type": "long_text", "placeholder": "Mics, piano"},
         {"label": "Group Size", "type": "choice", "required": true, "options": ["Solo", "Group"]}
       ],
       "tags": ["Solo", "  Group   Act ", "solo"]
     }'::jsonb) $$,
  'an admin can create a project with settings');

select is((select project_type::text from public.projects where slug = 'setup-gala'), 'show', 'type is set');
select is((select show_enabled from public.projects where slug = 'setup-gala'), true, 'a show has show settings on');
select is((select show_enabled from public.projects where slug = 'setup-plain'), false, 'other types do not');
select is((select title_label from public.projects where slug = 'setup-gala'), 'Act Title', 'labels are set');
select is((select description_label from public.projects where slug = 'setup-gala'), 'Description',
  'labels left out keep their defaults');
select is((select accepted_kinds::text from public.projects where slug = 'setup-gala'), '{video}', 'accepted kinds are set');
select is(
  (select row(max_participants, max_duration_seconds, reviewers_per_submission, retention_grace_days, target_show_seconds)::text
     from public.projects where slug = 'setup-gala'),
  '(8,300,3,14,5400)',
  'numbers are set');
select is(
  (select row(decision_rule, score_required, retention_policy)::text from public.projects where slug = 'setup-gala'),
  '(majority,t,after_conversion)',
  'rules are set');
select is((select agreement_text from public.projects where slug = 'setup-gala'), 'I agree.', 'agreement text is trimmed');

select is(
  (select array_agg(label || ':' || position order by position)::text from public.project_fields f
     join public.projects p on p.id = f.project_id where p.slug = 'setup-gala'),
  '{"Stage Needs:1","Group Size:2"}',
  'custom fields are added in order');

select is(
  (select array_agg(t.name::text order by t.name)::text from public.tags t
     join public.projects p on p.id = t.project_id where p.slug = 'setup-gala'),
  '{"Group Act",Solo}',
  'starter tags are added once each, with spacing cleaned up');

select is(
  (select count(*) from public.tags t join public.projects p on p.id = t.project_id
     join public.project_members m on m.id = t.created_by
    where p.slug = 'setup-gala' and m.role = 'owner')::int,
  2,
  'starter tags are recorded as added by the owner');

select throws_ok(
  $$ select public.create_project('Bad', 'setup-bad', now() + interval '7 days',
       '{"reviewers_per_submission": 0}'::jsonb) $$,
  '23514', null,
  'settings must pass the table checks');

select throws_ok(
  $$ select public.create_project('Bad', 'setup-bad', now() + interval '7 days',
       '{"fields": [{"label": "Pick", "type": "choice", "options": ["Only one"]}]}'::jsonb) $$,
  '23514', null,
  'custom fields must pass their checks');

select is((select count(*) from public.projects where slug = 'setup-bad')::int, 0,
  'a failed setup creates nothing');

-- ============================================================
-- Requests carry settings
-- ============================================================
reset role;
set local role service_role;

select throws_ok(
  $$ insert into public.project_requests (user_id, email, project_name, slug, submissions_close_at, note, settings)
     values ('d2222222-2222-2222-2222-222222222222', 'setup-requester@test.com', 'Bad', 'setup-bad-req',
             now() + interval '7 days', 'hi', '{"decision_rule": "coin_flip"}') $$,
  '22023', null,
  'a request with unusable settings is refused when it is sent');

insert into public.project_requests (id, user_id, email, project_name, slug, submissions_close_at, note, settings)
values ('d3333333-0000-0000-0000-000000000001', 'd2222222-2222-2222-2222-222222222222', 'setup-requester@test.com',
        'Art Contest', 'setup-art', now() + interval '7 days', 'Art', '{"project_type": "contest", "tags": ["Paint"]}');

reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"d1111111-1111-1111-1111-111111111111","email":"setup-admin@test.com"}';
select public.decide_project_request('d3333333-0000-0000-0000-000000000001', true);

reset role;
set local role service_role;
select is(
  (select p.project_type::text || ':' || (select count(*) from public.tags t where t.project_id = p.id)
     from public.projects p join public.project_requests r on r.project_id = p.id
    where r.id = 'd3333333-0000-0000-0000-000000000001'),
  'contest:1',
  'approving a request applies its settings');

select is((select count(*) from public.projects where name = 'Settings check')::int, 0,
  'checking request settings leaves no project behind');

-- ============================================================
-- Email templates follow the type
-- ============================================================

select is(
  (select subject from public.email_templates e join public.projects p on p.id = e.project_id
    where p.slug = 'setup-art' and e.status = 'selected'),
  '{project_name}: your entry was selected!',
  'a contest gets the contest templates');

select is(
  (select count(*) from public.email_templates e join public.projects p on p.id = e.project_id
    where p.slug = 'setup-gala' and e.body like '%act%')::int,
  3,
  'a show keeps the act wording');

select ok(
  (select body not like '%act is%' and body not like '%every act%' from public.email_templates e
     join public.projects p on p.id = e.project_id
    where p.slug = 'setup-plain' and e.status = 'waitlisted'),
  'a custom project does not mention acts');

-- A manager edits one template, then changes the type.
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"d1111111-1111-1111-1111-111111111111","email":"setup-admin@test.com"}';

update public.email_templates set subject = 'Our own subject'
 where status = 'selected'
   and project_id = (select id from public.projects where slug = 'setup-plain');
update public.projects set project_type = 'applications' where slug = 'setup-plain';

select is(
  (select subject from public.email_templates e join public.projects p on p.id = e.project_id
    where p.slug = 'setup-plain' and e.status = 'waitlisted'),
  '{project_name}: your application is on the waitlist',
  'changing the type switches untouched templates to the new wording');

select is(
  (select subject from public.email_templates e join public.projects p on p.id = e.project_id
    where p.slug = 'setup-plain' and e.status = 'selected'),
  'Our own subject',
  'edited templates are kept');

select throws_ok(
  $$ select * from public.default_email_template('show', 'selected') $$,
  '42501', null,
  'the default text lookup is not an API endpoint');

select * from finish();
rollback;
