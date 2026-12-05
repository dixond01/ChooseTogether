-- Tests for the shared tag pool (20261208150000_shared_tags.sql).
-- Run with: npx supabase test db

begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

insert into auth.users (id, email, email_confirmed_at) values
  ('c2000000-0000-0000-0000-000000000000', 'towner@test.com', now()),
  ('c2000001-0000-0000-0000-000000000000', 't1@test.com', now()),
  ('c2000002-0000-0000-0000-000000000000', 't2@test.com', now()),
  ('c2000009-0000-0000-0000-000000000000', 'outsider@test.com', now());
insert into public.site_admins (user_id) values ('c2000000-0000-0000-0000-000000000000');

set local role authenticated;
set local request.jwt.claims = '{"sub":"c2000000-0000-0000-0000-000000000000","email":"towner@test.com"}';
select set_config('test.p',
  (select id::text from public.create_project('Tags', 'tags-show', now() + interval '7 days')), true);
reset role;

insert into public.project_members (id, project_id, user_id, email, role, in_review_rotation)
values
  ('d2000001-0000-0000-0000-000000000000', current_setting('test.p')::uuid, 'c2000001-0000-0000-0000-000000000000', 't1@test.com', 'member', true),
  ('d2000002-0000-0000-0000-000000000000', current_setting('test.p')::uuid, 'c2000002-0000-0000-0000-000000000000', 't2@test.com', 'member', true);

insert into public.submissions (id, project_id, act_title, description, agreed_at, status)
values ('e2000001-0000-0000-0000-000000000000', current_setting('test.p')::uuid, 'Act', 'Desc', now(), 'in_review');
insert into public.assignments (submission_id, member_id) values
  ('e2000001-0000-0000-0000-000000000000', 'd2000001-0000-0000-0000-000000000000'),
  ('e2000001-0000-0000-0000-000000000000', 'd2000002-0000-0000-0000-000000000000');

create function pg_temp.as_user(n int) returns void language sql as $$
  select set_config('request.jwt.claims',
    format('{"sub":"c200000%s-0000-0000-0000-000000000000","email":"%s"}', n,
           case n when 0 then 'towner@test.com' when 9 then 'outsider@test.com' else 't' || n || '@test.com' end),
    true);
$$;

-- ------------------------------------------------------------
-- Reviewers add tags to the pool
-- ------------------------------------------------------------
set local role authenticated;
select pg_temp.as_user(1);
select set_config('test.t', public.add_tag(current_setting('test.p')::uuid, '  Stage   Combat ')::text, true);

select is((select name::text from public.tags where id = current_setting('test.t')::uuid), 'Stage Combat',
  'a reviewer can add a tag; spaces are tidied');
select is((select created_by from public.tags where id = current_setting('test.t')::uuid),
  'd2000001-0000-0000-0000-000000000000'::uuid, 'the tag records who added it');

select pg_temp.as_user(2);
select is(public.add_tag(current_setting('test.p')::uuid, 'stage combat'), current_setting('test.t')::uuid,
  'adding a name that exists (any case) returns the existing tag');
select is((select count(*)::int from public.tags where project_id = current_setting('test.p')::uuid), 1,
  'no duplicate tag is created');
select is((select created_by from public.tags where id = current_setting('test.t')::uuid),
  'd2000001-0000-0000-0000-000000000000'::uuid, 'the first author is kept');

select throws_ok($$ select public.add_tag(current_setting('test.p')::uuid, '   ') $$,
  '22023', null, 'an empty name is rejected');
select throws_ok($$ select public.add_tag(current_setting('test.p')::uuid, repeat('x', 41)) $$,
  '22023', null, 'names over 40 characters are rejected');

select pg_temp.as_user(9);
select throws_ok($$ select public.add_tag(current_setting('test.p')::uuid, 'Nope') $$,
  '42501', null, 'someone outside the team cannot add tags');

-- ------------------------------------------------------------
-- Only managers delete tags, and deleting cascades
-- ------------------------------------------------------------
-- Both reviewers put the tag on the submission.
reset role;
insert into public.submission_tags (submission_id, tag_id, member_id) values
  ('e2000001-0000-0000-0000-000000000000', current_setting('test.t')::uuid, 'd2000001-0000-0000-0000-000000000000');
set local role authenticated;

select pg_temp.as_user(1);
delete from public.tags where id = current_setting('test.t')::uuid;
reset role;
select is((select count(*)::int from public.tags where id = current_setting('test.t')::uuid), 1,
  'a reviewer cannot delete a tag from the pool');
set local role authenticated;

select pg_temp.as_user(0);
delete from public.tags where id = current_setting('test.t')::uuid;
reset role;
select is((select count(*)::int from public.tags where id = current_setting('test.t')::uuid), 0,
  'a manager can delete a tag');
select is((select count(*)::int from public.submission_tags where tag_id = current_setting('test.t')::uuid), 0,
  'deleting a tag removes it from every submission');

-- ------------------------------------------------------------
-- When the author leaves the team
-- ------------------------------------------------------------
set local role authenticated;
select pg_temp.as_user(2);
select set_config('test.t2', public.add_tag(current_setting('test.p')::uuid, 'Juggling')::text, true);
reset role;
update public.project_members set revoked_at = now() where id = 'd2000002-0000-0000-0000-000000000000';

select is((select created_by from public.tags where id = current_setting('test.t2')::uuid),
  'd2000002-0000-0000-0000-000000000000'::uuid, 'a tag stays in the pool, with its author, after they leave');

set local role authenticated;
select pg_temp.as_user(2);
select throws_ok($$ select public.add_tag(current_setting('test.p')::uuid, 'Late') $$,
  '42501', null, 'someone who left the team cannot add tags');
reset role;

delete from public.project_members where id = 'd2000002-0000-0000-0000-000000000000';
select is((select created_by from public.tags where id = current_setting('test.t2')::uuid), null::uuid,
  'if the member row is ever deleted, the tag stays without an author');

select * from finish();
rollback;
