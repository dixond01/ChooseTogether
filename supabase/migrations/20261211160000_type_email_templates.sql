-- Default email templates per project type (see Documents/spec/results-and-email.md).
-- Shows keep the original "act" wording; contests, applications and custom
-- projects get wording that fits them. A template nobody has edited follows
-- the project's type when it changes; edited templates are never touched.

-- The default subject and body for one type and final status.
-- Placeholders are filled in when the email is sent:
-- {participant_name}, {act_title}, {project_name}, {organizer_email}.
create function public.default_email_template(
  p_type   public.project_type,
  p_status public.submission_status
) returns table (subject text, body text)
language sql
immutable
set search_path = ''
as $$
  select t.subject, t.body
  from (values
    -- Show: the original defaults, unchanged.
    ('show'::public.project_type, 'selected'::public.submission_status,
     'You''re in {project_name}!',
     E'Hi {participant_name},\n\n'
     'Congratulations! "{act_title}" has been selected for {project_name}. '
     'We''ll be in touch soon with next steps.\n\n'
     'Questions? Email {organizer_email}.'),
    ('show', 'waitlisted',
     '{project_name}: you''re on the waitlist',
     E'Hi {participant_name},\n\n'
     'Thank you for submitting "{act_title}" to {project_name}. '
     'Your act is on our waitlist, and we''ll let you know if a spot opens up.\n\n'
     'Questions? Email {organizer_email}.'),
    ('show', 'not_selected',
     'Thank you for submitting to {project_name}',
     E'Hi {participant_name},\n\n'
     'Thank you for sharing "{act_title}" with us. We had many wonderful submissions, '
     'and unfortunately we couldn''t include every act in {project_name}.\n\n'
     'Questions? Email {organizer_email}.'),

    ('contest', 'selected',
     '{project_name}: your entry was selected!',
     E'Hi {participant_name},\n\n'
     'Congratulations! Your entry "{act_title}" has been selected in {project_name}. '
     'We''ll be in touch soon with next steps.\n\n'
     'Questions? Email {organizer_email}.'),
    ('contest', 'waitlisted',
     '{project_name}: your entry is on the waitlist',
     E'Hi {participant_name},\n\n'
     'Thank you for entering "{act_title}" in {project_name}. '
     'Your entry is on our waitlist, and we''ll let you know if anything changes.\n\n'
     'Questions? Email {organizer_email}.'),
    ('contest', 'not_selected',
     'Thank you for entering {project_name}',
     E'Hi {participant_name},\n\n'
     'Thank you for entering "{act_title}" in {project_name}. We received many strong entries, '
     'and unfortunately yours wasn''t selected this time.\n\n'
     'Questions? Email {organizer_email}.'),

    ('applications', 'selected',
     'Your application to {project_name} was accepted',
     E'Hi {participant_name},\n\n'
     'Congratulations! Your application "{act_title}" to {project_name} has been accepted. '
     'We''ll be in touch soon with next steps.\n\n'
     'Questions? Email {organizer_email}.'),
    ('applications', 'waitlisted',
     '{project_name}: your application is on the waitlist',
     E'Hi {participant_name},\n\n'
     'Thank you for applying to {project_name}. Your application "{act_title}" is on our waitlist, '
     'and we''ll let you know if a spot opens up.\n\n'
     'Questions? Email {organizer_email}.'),
    ('applications', 'not_selected',
     'Your application to {project_name}',
     E'Hi {participant_name},\n\n'
     'Thank you for applying to {project_name} with "{act_title}". We received many strong applications, '
     'and unfortunately we can''t offer you a place this time.\n\n'
     'Questions? Email {organizer_email}.'),

    ('other', 'selected',
     'You''re in {project_name}!',
     E'Hi {participant_name},\n\n'
     'Congratulations! "{act_title}" has been selected for {project_name}. '
     'We''ll be in touch soon with next steps.\n\n'
     'Questions? Email {organizer_email}.'),
    ('other', 'waitlisted',
     '{project_name}: you''re on the waitlist',
     E'Hi {participant_name},\n\n'
     'Thank you for submitting "{act_title}" to {project_name}. '
     'Your submission is on our waitlist, and we''ll let you know if a spot opens up.\n\n'
     'Questions? Email {organizer_email}.'),
    ('other', 'not_selected',
     'Thank you for submitting to {project_name}',
     E'Hi {participant_name},\n\n'
     'Thank you for sharing "{act_title}" with us. We received many wonderful submissions, '
     'and unfortunately we couldn''t select every one for {project_name}.\n\n'
     'Questions? Email {organizer_email}.')
  ) as t(type, status, subject, body)
  where t.type = p_type and t.status = p_status;
$$;

-- Same as before, but the text depends on the project's type.
create or replace function public.add_default_email_templates(p_project_id uuid) returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.email_templates (project_id, status, subject, body)
  select p.id, s.status, d.subject, d.body
  from public.projects p
  cross join (values ('selected'::public.submission_status), ('waitlisted'), ('not_selected')) as s(status)
  cross join lateral public.default_email_template(p.project_type, s.status) d
  where p.id = p_project_id
  on conflict (project_id, status) do nothing;
$$;

-- The templates trigger runs right after the project row is inserted, so the
-- type has to be in that insert (not set afterwards by apply_project_settings).
create or replace function public.insert_project_with_owner(
  p_name                 text,
  p_slug                 text,
  p_submissions_close_at timestamptz,
  p_owner_id             uuid,
  p_owner_email          text,
  p_settings             jsonb default '{}'
) returns public.projects
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_project public.projects;
  v_member  uuid;
begin
  insert into public.projects (name, slug, submissions_close_at, project_type)
  values (p_name, p_slug, p_submissions_close_at,
          coalesce((p_settings ->> 'project_type')::public.project_type, 'other'))
  returning * into v_project;

  -- in_review_rotation left out: the default_review_rotation trigger sets it.
  insert into public.project_members (project_id, user_id, email, role)
  values (v_project.id, p_owner_id, p_owner_email, 'owner')
  returning id into v_member;

  perform public.apply_project_settings(v_project.id, v_member, p_settings);

  select * into v_project from public.projects where id = v_project.id;
  return v_project;
end;
$$;

-- When the type changes, templates still on the old type's default text
-- switch to the new type's. Edited templates stay as they are.
create function public.retype_email_templates() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.email_templates e
     set (subject, body) = (select n.subject, n.body
                              from public.default_email_template(new.project_type, e.status) n)
   where e.project_id = new.id
     and (e.subject, e.body) = (select o.subject, o.body
                                  from public.default_email_template(old.project_type, e.status) o);
  return new;
end;
$$;

revoke execute on function public.retype_email_templates() from public, anon, authenticated;
revoke execute on function public.default_email_template(public.project_type, public.submission_status)
  from public, anon, authenticated;

create trigger projects_retype_email_templates
  after update of project_type on projects
  for each row when (old.project_type is distinct from new.project_type)
  execute function public.retype_email_templates();

-- Existing projects got the show wording whatever their type. Untouched ones
-- now get their type's wording.
update public.email_templates e
   set (subject, body) = (select n.subject, n.body
                            from public.projects p
                            cross join lateral public.default_email_template(p.project_type, e.status) n
                           where p.id = e.project_id)
 where e.project_id in (select id from public.projects where project_type <> 'show')
   and (e.subject, e.body) = (select o.subject, o.body from public.default_email_template('show', e.status) o);
