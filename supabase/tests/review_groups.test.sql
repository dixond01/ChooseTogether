-- Tests for category fields and review groups
-- (20261219150000_categories_and_review_groups.sql).
-- Run with: npx supabase test db

begin;
create extension if not exists pgtap with schema extensions;
select plan(41);

insert into auth.users (id, email, email_confirmed_at) values
  ('c3000000-0000-0000-0000-000000000000', 'gowner@test.com', now()),
  ('c3000001-0000-0000-0000-000000000000', 'g1@test.com', now()),
  ('c3000002-0000-0000-0000-000000000000', 'g2@test.com', now()),
  ('c3000003-0000-0000-0000-000000000000', 'g3@test.com', now()),
  ('c3000004-0000-0000-0000-000000000000', 'g4@test.com', now());
insert into public.site_admins (user_id) values ('c3000000-0000-0000-0000-000000000000');

create function pg_temp.as_user(n int) returns void language sql as $$
  select set_config('request.jwt.claims',
    format('{"sub":"c300000%s-0000-0000-0000-000000000000","email":"%s"}', n,
           case n when 0 then 'gowner@test.com' else 'g' || n || '@test.com' end),
    true);
$$;

set local role authenticated;
select pg_temp.as_user(0);
select set_config('test.p',
  (select id::text from public.create_project('Groups', 'groups-show', now() + interval '7 days')), true);
reset role;

update public.projects set decision_rule = 'majority', slug = 'groups-show'
where id = current_setting('test.p')::uuid;

insert into public.project_members (id, project_id, user_id, email, role, in_review_rotation) values
  ('d3000001-0000-0000-0000-000000000000', current_setting('test.p')::uuid, 'c3000001-0000-0000-0000-000000000000', 'g1@test.com', 'member', true),
  ('d3000002-0000-0000-0000-000000000000', current_setting('test.p')::uuid, 'c3000002-0000-0000-0000-000000000000', 'g2@test.com', 'member', true),
  ('d3000003-0000-0000-0000-000000000000', current_setting('test.p')::uuid, 'c3000003-0000-0000-0000-000000000000', 'g3@test.com', 'member', true),
  ('d3000004-0000-0000-0000-000000000000', current_setting('test.p')::uuid, 'c3000004-0000-0000-0000-000000000000', 'g4@test.com', 'member', true);

create function pg_temp.tag(p_name text) returns uuid language sql as $$
  select id from public.tags
  where project_id = current_setting('test.p')::uuid and lower(name::text) = lower(p_name);
$$;
create function pg_temp.reviewers(p_sub text) returns text language sql as $$
  select coalesce(string_agg(substr(member_id::text, 8, 1), ',' order by member_id), '')
  from public.assignments where submission_id = ('e30000' || p_sub || '-0000-0000-0000-000000000000')::uuid;
$$;
create function pg_temp.sub(p_sub text) returns uuid language sql as $$
  select ('e30000' || p_sub || '-0000-0000-0000-000000000000')::uuid;
$$;
create function pg_temp.vote(p_sub text, p_member int, p_choice text) returns void language sql as $$
  insert into public.votes (assignment_id, choice)
  select a.id, p_choice::public.vote_choice from public.assignments a
  where a.submission_id = pg_temp.sub(p_sub)
    and a.member_id = ('d300000' || p_member || '-0000-0000-0000-000000000000')::uuid;
$$;

-- ------------------------------------------------------------
-- Category field
-- ------------------------------------------------------------
set local role authenticated;
select pg_temp.as_user(0);
insert into public.project_fields (id, project_id, label, type, position, options, is_category)
values ('f3000001-0000-0000-0000-000000000000', current_setting('test.p')::uuid, 'Category',
        'multi_choice', 1, '{Dance,Music,Other}', true);

select is((select count(*)::int from public.tags where project_id = current_setting('test.p')::uuid), 3,
  'a category field creates a tag for each option');

select throws_ok($$
  insert into public.project_fields (project_id, label, type, position, options, is_category)
  values (current_setting('test.p')::uuid, 'Second', 'choice', 2, '{A,B}', true) $$,
  '23505', null, 'only one visible category field per project');

select throws_ok($$
  update public.project_fields set options = '{Dance,Music,Other,dance}'
  where id = 'f3000001-0000-0000-0000-000000000000' $$,
  '23514', null, 'category options must differ ignoring case');

select throws_ok($$
  update public.project_fields set options = array['Dance', 'Music', 'Other', repeat('x', 41)]
  where id = 'f3000001-0000-0000-0000-000000000000' $$,
  '23514', null, 'category options follow the 40-character tag limit');

select throws_ok($$
  update public.project_fields set is_category = false
  where id = 'f3000001-0000-0000-0000-000000000000' $$,
  '42501', null, 'is_category can''t change after the field is added');

select throws_ok($$ delete from public.tags where id = pg_temp.tag('Music') $$,
  '23503', '"Music" is an option on the form, so it can''t be deleted.',
  'a tag that is a form option can''t be deleted');

update public.project_fields set options = '{Dance,Music,Other,Comedy}', hidden_options = '{Music}'
where id = 'f3000001-0000-0000-0000-000000000000';
reset role;

select is((select options from public.get_public_form_fields('groups-show')),
  '{Dance,Other,Comedy}'::text[], 'the public form leaves hidden options out');

-- Answers become category tags.
insert into public.submissions (id, project_id, act_title, description, agreed_at) values
  (pg_temp.sub('01'), current_setting('test.p')::uuid, 'Tap', 'd', now()),
  (pg_temp.sub('02'), current_setting('test.p')::uuid, 'Song and dance', 'd', now()),
  (pg_temp.sub('03'), current_setting('test.p')::uuid, 'Skipped it', 'd', now()),
  (pg_temp.sub('04'), current_setting('test.p')::uuid, 'Own act', 'd', now()),
  (pg_temp.sub('05'), current_setting('test.p')::uuid, 'Funny dance', 'd', now());
insert into public.submission_answers (submission_id, field_id, value_options) values
  (pg_temp.sub('01'), 'f3000001-0000-0000-0000-000000000000', '{Dance}'),
  (pg_temp.sub('04'), 'f3000001-0000-0000-0000-000000000000', '{Dance}'),
  (pg_temp.sub('05'), 'f3000001-0000-0000-0000-000000000000', '{Dance,Comedy}');

select is((select count(*)::int from public.submission_tags
           where submission_id = pg_temp.sub('01') and category and member_id is null
             and tag_id = pg_temp.tag('Dance')), 1,
  'a pick on the category field goes on the act as a category tag');

select throws_ok($$
  insert into public.submission_answers (submission_id, field_id, value_options)
  values (pg_temp.sub('02'), 'f3000001-0000-0000-0000-000000000000', '{Music}') $$,
  '22023', null, 'a new answer can''t pick a hidden option');

-- Unhide Music; act 02 picks both.
update public.project_fields set hidden_options = '{}' where id = 'f3000001-0000-0000-0000-000000000000';
insert into public.submission_answers (submission_id, field_id, value_options)
values (pg_temp.sub('02'), 'f3000001-0000-0000-0000-000000000000', '{Dance,Music}');

-- The deferred "Other" trigger runs now instead of at commit.
set constraints public.submissions_other_category immediate;
select is((select array_agg(tag_id) from public.submission_tags
           where submission_id = pg_temp.sub('03') and category),
  array[pg_temp.tag('Other')], 'an act with no category answer gets Other');
select is((select count(*)::int from public.submission_tags
           where submission_id = pg_temp.sub('01') and category), 1,
  'an act with an answer doesn''t also get Other');
set constraints public.submissions_other_category deferred;

-- Act 04 has reviewer 1 as a participant.
insert into public.participants (id, submission_id, position, name)
values ('a3000004-0000-0000-0000-000000000000', pg_temp.sub('04'), 1, 'Reviewer One');
insert into public.participant_emails (participant_id, email)
values ('a3000004-0000-0000-0000-000000000000', 'g1@test.com');

-- ------------------------------------------------------------
-- Reviewers can't touch category tags
-- ------------------------------------------------------------
insert into public.assignments (submission_id, member_id) values (pg_temp.sub('01'), 'd3000004-0000-0000-0000-000000000000');

set local role authenticated;
select pg_temp.as_user(4);
select throws_ok($$
  insert into public.submission_tags (submission_id, tag_id, member_id)
  values (pg_temp.sub('01'), pg_temp.tag('Music'), 'd3000004-0000-0000-0000-000000000000') $$,
  '42501', null, 'a reviewer can''t add a category tag');
delete from public.submission_tags where submission_id = pg_temp.sub('01') and category;
select is((select count(*)::int from public.submission_tags where submission_id = pg_temp.sub('01') and category), 1,
  'a reviewer can''t remove a category tag');
select throws_ok($$ select public.set_submission_categories(pg_temp.sub('01'), array[pg_temp.tag('Music')]) $$,
  '42501', null, 'only managers set an act''s categories');
reset role;
delete from public.assignments where submission_id = pg_temp.sub('01');

-- ------------------------------------------------------------
-- Groups
-- ------------------------------------------------------------
-- Dance: 1, 2. Music: 2, 3. Comedy: 4. Untagged: 4. Other is in no group.
set local role authenticated;
select pg_temp.as_user(0);
insert into public.review_groups (id, project_id, name) values
  ('b3000001-0000-0000-0000-000000000000', current_setting('test.p')::uuid, 'Dance'),
  ('b3000002-0000-0000-0000-000000000000', current_setting('test.p')::uuid, 'Music'),
  ('b3000003-0000-0000-0000-000000000000', current_setting('test.p')::uuid, 'Comedy');
select set_config('test.untagged',
  (select id::text from public.review_groups where project_id = current_setting('test.p')::uuid and untagged), true);

select ok(current_setting('test.untagged') <> '', 'the first group creates the Untagged group');
select throws_ok($$
  insert into public.review_groups (project_id, name) values (current_setting('test.p')::uuid, 'untagged') $$,
  '23514', null, '"Untagged" is reserved');
select throws_ok($$
  insert into public.review_group_tags (group_id, tag_id) values (current_setting('test.untagged')::uuid, pg_temp.tag('Other')) $$,
  '23514', null, 'the Untagged group has no tags');

insert into public.review_group_tags (group_id, tag_id) values
  ('b3000001-0000-0000-0000-000000000000', pg_temp.tag('Dance')),
  ('b3000002-0000-0000-0000-000000000000', pg_temp.tag('Music')),
  ('b3000003-0000-0000-0000-000000000000', pg_temp.tag('Comedy'));
select throws_ok($$
  insert into public.review_group_tags (group_id, tag_id) values ('b3000002-0000-0000-0000-000000000000', pg_temp.tag('Dance')) $$,
  '23505', null, 'a tag is in at most one group');

insert into public.review_group_members (group_id, member_id) values
  ('b3000001-0000-0000-0000-000000000000', 'd3000001-0000-0000-0000-000000000000'),
  ('b3000001-0000-0000-0000-000000000000', 'd3000002-0000-0000-0000-000000000000'),
  ('b3000002-0000-0000-0000-000000000000', 'd3000002-0000-0000-0000-000000000000'),
  ('b3000002-0000-0000-0000-000000000000', 'd3000003-0000-0000-0000-000000000000'),
  ('b3000003-0000-0000-0000-000000000000', 'd3000004-0000-0000-0000-000000000000'),
  (current_setting('test.untagged')::uuid, 'd3000004-0000-0000-0000-000000000000');

select is((select count(*)::int from public.assignments a join public.submissions s on s.id = a.submission_id
           where s.project_id = current_setting('test.p')::uuid), 0,
  'setting up groups before assignment assigns nothing');

select results_eq($$ select * from public.assign_submissions(current_setting('test.p')::uuid) $$,
  $$ values (10, 0) $$, 'assignment puts every group member on every act in their groups');
reset role;

select is(pg_temp.reviewers('01'), '1,2', 'a Dance act goes to everyone in Dance');
select is(pg_temp.reviewers('02'), '1,2,3', 'an act in two groups goes to both groups');
select is((select count(*)::int from public.assignment_groups ag join public.assignments a on a.id = ag.assignment_id
           where a.submission_id = pg_temp.sub('02') and a.member_id = 'd3000002-0000-0000-0000-000000000000'), 2,
  'a reviewer in both groups has one assignment that counts for both');
select is(pg_temp.reviewers('03'), '4', 'an act with no grouped category tag goes to Untagged');
select is(pg_temp.reviewers('04'), '2', 'a group member who is a participant is skipped, with no replacement');
select is((select status::text from public.submissions where id = pg_temp.sub('01')), 'in_review',
  'assigned acts move to In Review');

-- ------------------------------------------------------------
-- Decision rule per group (majority rule)
-- ------------------------------------------------------------
select pg_temp.vote('01', 1, 'selected');
select pg_temp.vote('01', 2, 'selected');
select is((select status::text from public.submissions where id = pg_temp.sub('01')), 'selected',
  'one group agreeing decides the act');

-- Combined it's 2 of 3 Selected, but Music is split.
select pg_temp.vote('02', 1, 'selected');
select pg_temp.vote('02', 2, 'selected');
select pg_temp.vote('02', 3, 'not_selected');
select is((select status::text from public.submissions where id = pg_temp.sub('02')), 'pending_decision',
  'each group needs its own majority');

-- Dance says Selected, Comedy says Not Selected.
select pg_temp.vote('05', 1, 'selected');
select pg_temp.vote('05', 2, 'selected');
select pg_temp.vote('05', 4, 'not_selected');
select is((select reason from public.decision_log where submission_id = pg_temp.sub('05')
           and to_status = 'pending_decision'), 'Review groups disagreed',
  'groups that reach different results leave the act Pending Decision');

-- ------------------------------------------------------------
-- Keeping reviewers in step
-- ------------------------------------------------------------
set local role authenticated;
select pg_temp.as_user(0);
select throws_ok($$ select public.set_submission_categories(pg_temp.sub('03'), array[pg_temp.tag('Rock')]) $$,
  '22023', null, 'only category tags can be set on an act');
select public.set_submission_categories(pg_temp.sub('03'), array[pg_temp.tag('Music')]);
reset role;

select is(pg_temp.reviewers('03'), '2,3', 'moving an act to another group swaps its unvoted reviewers');
select is((select reason from public.reviewer_changes where submission_id = pg_temp.sub('03')
           and old_member_id = 'd3000004-0000-0000-0000-000000000000'),
  'Not in this act''s review groups', 'the reviewer taken off is logged');
select is((select count(*)::int from public.submission_tags
           where submission_id = pg_temp.sub('03') and tag_id = pg_temp.tag('Other') and discarded_at is not null), 1,
  'the removed category tag is kept as discarded');

-- Swap gives the new reviewer the old one's group.
set local role authenticated;
select pg_temp.as_user(0);
select public.swap_reviewer(
  (select id from public.assignments where submission_id = pg_temp.sub('04') and member_id = 'd3000002-0000-0000-0000-000000000000'),
  'd3000004-0000-0000-0000-000000000000', 'Test');
reset role;
select is((select array_agg(ag.group_id) from public.assignment_groups ag join public.assignments a on a.id = ag.assignment_id
           where a.submission_id = pg_temp.sub('04') and a.member_id = 'd3000004-0000-0000-0000-000000000000'),
  array['b3000001-0000-0000-0000-000000000000'::uuid], 'a swapped-in reviewer takes the old one''s group');

-- Removing a member from a group takes them off its unvoted acts only.
set local role authenticated;
select pg_temp.as_user(0);
delete from public.review_group_members
where group_id = 'b3000002-0000-0000-0000-000000000000' and member_id = 'd3000003-0000-0000-0000-000000000000';
reset role;
select is(pg_temp.reviewers('03'), '2', 'a member taken out of a group leaves its unvoted acts');
select is(pg_temp.reviewers('02'), '1,2,3', 'their cast votes stay');

-- Leaving the rotation: no one outside the group takes over.
update public.project_members set in_review_rotation = false where id = 'd3000002-0000-0000-0000-000000000000';
select is(pg_temp.reviewers('03'), '', 'a group act isn''t handed to someone outside the group');

-- Adding a member to a group puts them on its acts.
set local role authenticated;
select pg_temp.as_user(0);
insert into public.review_group_members (group_id, member_id)
values ('b3000002-0000-0000-0000-000000000000', 'd3000003-0000-0000-0000-000000000000');
reset role;
select is(pg_temp.reviewers('03'), '3', 'a member added to a group gets its acts');

-- ------------------------------------------------------------
-- Deleting
-- ------------------------------------------------------------
set local role authenticated;
select pg_temp.as_user(0);
select throws_ok($$ delete from public.tags where id = pg_temp.tag('Comedy') $$,
  '23503', null, 'a tag in a group can''t be deleted');
select throws_ok($$ delete from public.review_groups where id = current_setting('test.untagged')::uuid $$,
  '23514', null, 'the Untagged group stays while there are other groups');
delete from public.review_groups where project_id = current_setting('test.p')::uuid and not untagged;
select is((select count(*)::int from public.review_groups where project_id = current_setting('test.p')::uuid), 0,
  'deleting the last group removes Untagged');
reset role;

select * from finish();
rollback;
