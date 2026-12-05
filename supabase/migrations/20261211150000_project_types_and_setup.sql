-- Project types and full setup at creation (see Documents/spec/projects-and-settings.md).
--
-- Owners now pick a project type when they create a project. The app fills in
-- that type's preset settings, and the owner can change any of them before
-- creating. Every setting is sent with create_project() (admins) or saved on
-- the project request (everyone else) and applied when it's approved.

-- ============================================================
-- Project type
-- ============================================================

-- Fixed codes; labels live in the UI. 'show' is what turns on show settings
-- (target length, later the timeline).
create type project_type as enum ('show', 'contest', 'applications', 'other');

alter table projects add column project_type project_type not null default 'other';

-- show_enabled was the old on/off switch for show settings. The type replaces
-- it; show_enabled stays as a read-only copy so older readers keep working.
update projects set project_type = 'show' where show_enabled;
alter table projects drop column show_enabled;
alter table projects add column show_enabled boolean
  generated always as (project_type = 'show') stored;

-- ============================================================
-- Applying settings
-- ============================================================

-- Applies a settings object to a new project. Keys that are left out keep the
-- column defaults; a key set to null clears a nullable setting (no limit).
-- Bad values fail on their casts and the table checks, so nothing is
-- half-applied: the caller's transaction rolls back.
--
-- {
--   "project_type": "show",
--   "title_label": "Act Title", "description_label": ..., "participant_label": ...,
--   "participants_label": ..., "file_label": ...,
--   "file_requirement": "required", "accepted_kinds": ["video"],
--   "max_participants": 8 | null, "max_duration_seconds": 300 | null,
--   "agreement_text": "..." | null,
--   "reviewers_per_submission": 2, "decision_rule": "majority", "score_required": true,
--   "retention_policy": "until_results_sent", "retention_grace_days": 0,
--   "target_show_seconds": 5400 | null,
--   "fields": [{ "label", "type", "required", "placeholder", "options" }],
--   "tags": ["Solo", "Group"]
-- }
--
-- Not an API endpoint: only insert_project_with_owner() calls it.
create function public.apply_project_settings(
  p_project_id uuid,
  p_owner_id   uuid,  -- project_members.id, recorded as the starter tags' author
  p_settings   jsonb
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s jsonb := coalesce(p_settings, '{}');
  v_field jsonb;
  v_pos   int := 0;
  v_tag   text;
begin
  if jsonb_typeof(s) <> 'object' then
    raise exception 'Settings must be an object' using errcode = '22023';
  end if;

  update public.projects p set
    project_type       = coalesce((s ->> 'project_type')::public.project_type, p.project_type),
    title_label        = coalesce(s ->> 'title_label', p.title_label),
    description_label  = coalesce(s ->> 'description_label', p.description_label),
    participant_label  = coalesce(s ->> 'participant_label', p.participant_label),
    participants_label = coalesce(s ->> 'participants_label', p.participants_label),
    file_label         = coalesce(s ->> 'file_label', p.file_label),
    file_requirement   = coalesce((s ->> 'file_requirement')::public.file_requirement, p.file_requirement),
    accepted_kinds     = case when jsonb_typeof(s -> 'accepted_kinds') = 'array'
                              then array(select jsonb_array_elements_text(s -> 'accepted_kinds'))::public.media_kind[]
                              else p.accepted_kinds end,
    max_participants   = case when s ? 'max_participants'
                              then (s ->> 'max_participants')::int else p.max_participants end,
    max_duration_seconds = case when s ? 'max_duration_seconds'
                              then (s ->> 'max_duration_seconds')::int else p.max_duration_seconds end,
    agreement_text     = case when s ? 'agreement_text'
                              then nullif(trim(s ->> 'agreement_text'), '') else p.agreement_text end,
    reviewers_per_submission = coalesce((s ->> 'reviewers_per_submission')::int, p.reviewers_per_submission),
    decision_rule      = coalesce((s ->> 'decision_rule')::public.decision_rule, p.decision_rule),
    score_required     = coalesce((s ->> 'score_required')::boolean, p.score_required),
    retention_policy   = coalesce((s ->> 'retention_policy')::public.retention_policy, p.retention_policy),
    retention_grace_days = coalesce((s ->> 'retention_grace_days')::int, p.retention_grace_days),
    target_show_seconds = case when s ? 'target_show_seconds'
                              then (s ->> 'target_show_seconds')::int else p.target_show_seconds end
  where p.id = p_project_id;

  if s ? 'fields' and jsonb_typeof(s -> 'fields') <> 'array' then
    raise exception 'fields must be a list' using errcode = '22023';
  end if;
  for v_field in select * from jsonb_array_elements(coalesce(s -> 'fields', '[]')) loop
    v_pos := v_pos + 1;
    insert into public.project_fields (project_id, label, type, required, position, placeholder, options)
    values (
      p_project_id,
      trim(v_field ->> 'label'),
      (v_field ->> 'type')::public.field_type,
      coalesce((v_field ->> 'required')::boolean, false),
      v_pos,
      nullif(trim(v_field ->> 'placeholder'), ''),
      case when jsonb_typeof(v_field -> 'options') = 'array'
           then array(select trim(o) from jsonb_array_elements_text(v_field -> 'options') o) end
    );
  end loop;

  if s ? 'tags' and jsonb_typeof(s -> 'tags') <> 'array' then
    raise exception 'tags must be a list' using errcode = '22023';
  end if;
  for v_tag in select regexp_replace(trim(t), '\s+', ' ', 'g')
               from jsonb_array_elements_text(coalesce(s -> 'tags', '[]')) t loop
    if v_tag = '' or length(v_tag) > 40 then
      raise exception 'Tags need a name of up to 40 characters' using errcode = '22023';
    end if;
    insert into public.tags (project_id, name, created_by)
    values (p_project_id, v_tag, p_owner_id)
    on conflict (project_id, name) do nothing;
  end loop;
end;
$$;

revoke execute on function public.apply_project_settings(uuid, uuid, jsonb) from public, anon, authenticated;

-- Same as before, plus the settings.
drop function public.insert_project_with_owner(text, text, timestamptz, uuid, text);

create function public.insert_project_with_owner(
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
  insert into public.projects (name, slug, submissions_close_at)
  values (p_name, p_slug, p_submissions_close_at)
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

revoke execute on function public.insert_project_with_owner(text, text, timestamptz, uuid, text, jsonb)
  from public, anon, authenticated;

-- Frontend: supabase.rpc('create_project', { p_name, p_slug, p_submissions_close_at, p_settings }).
-- A taken slug returns error code 23505 (unique violation).
drop function public.create_project(text, text, timestamptz);

create function public.create_project(
  p_name                 text,
  p_slug                 text,
  p_submissions_close_at timestamptz,
  p_settings             jsonb default '{}'
) returns public.projects
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'You must be signed in to create a project';
  end if;
  if not public.is_site_admin() then
    raise exception 'New projects need approval. Send a project request instead.'
      using errcode = '42501';
  end if;

  return public.insert_project_with_owner(
    p_name, p_slug, p_submissions_close_at, auth.uid(), auth.jwt() ->> 'email', p_settings);
end;
$$;

-- ============================================================
-- Requests carry their settings
-- ============================================================

alter table project_requests add column settings jsonb not null default '{}';

-- Checks a request's settings when it's saved, by creating the project for
-- real and rolling it back. That way an admin's approval can't fail later on
-- a bad setting, and the checks are exactly the ones creation uses.
create function public.check_request_settings() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform public.insert_project_with_owner(
      'Settings check', 'settings-check-' || replace(gen_random_uuid()::text, '-', ''),
      new.submissions_close_at, new.user_id, new.email::text, new.settings);
    raise exception using errcode = 'P0001', message = 'settings-ok';
  exception when others then
    if sqlerrm <> 'settings-ok' then
      raise exception 'These settings can''t be used: %', sqlerrm using errcode = '22023';
    end if;
  end;
  return new;
end;
$$;

revoke execute on function public.check_request_settings() from public, anon, authenticated;

create trigger project_requests_check_settings
  before insert or update of settings on project_requests
  for each row execute function public.check_request_settings();

-- Same as before, but approval applies the request's settings.
create or replace function public.decide_project_request(
  p_request_id uuid,
  p_approve    boolean,
  p_note       text default null
) returns public.project_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.project_requests;
  v_project public.projects;
  v_slug    text;
  v_n       int := 1;
begin
  if not public.is_site_admin() then
    raise exception 'Only site admins can decide project requests' using errcode = '42501';
  end if;

  -- for update: two admins clicking at once can't both approve.
  select * into v_request from public.project_requests where id = p_request_id for update;
  if not found then
    raise exception 'Request not found' using errcode = 'P0002';
  end if;
  if v_request.status <> 'pending' then
    raise exception 'This request was already %', v_request.status using errcode = '55000';
  end if;

  if p_approve then
    v_slug := v_request.slug;
    while exists (select 1 from public.projects where slug = v_slug) loop
      v_n := v_n + 1;
      v_slug := v_request.slug || '-' || v_n;
    end loop;

    v_project := public.insert_project_with_owner(
      v_request.project_name, v_slug, v_request.submissions_close_at,
      v_request.user_id, v_request.email::text, v_request.settings);
  end if;

  update public.project_requests
     set status        = case when p_approve then 'approved' else 'denied' end::public.request_status,
         decision_note = nullif(trim(p_note), ''),
         decided_at    = now(),
         project_id    = v_project.id
   where id = p_request_id
  returning * into v_request;

  return v_request;
end;
$$;
