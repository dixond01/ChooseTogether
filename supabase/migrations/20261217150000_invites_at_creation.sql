-- Team invites at project creation (see Documents/spec/roles-and-auth.md).
--
-- New Project has a Team step: the owner lists people to invite, each with a
-- role. They're part of the settings object, so they go with create_project()
-- (site admins) or are saved on the project request and added when it's
-- approved. Each becomes a project_members row here; the sign-in emails are
-- sent by the app (direct creation) or decide-project-request (approval),
-- because only Auth can send magic links.
--
--   "invites": [{ "email": "a@b.co", "role": "member" | "co_manager", "in_review_rotation": true }]

-- Adds the invited people to a new project's team. The owner's own email and
-- repeats are skipped. Bad entries raise, so the whole creation rolls back
-- (and a request with them is refused when it's sent; see check_request_settings()).
-- Not an API endpoint: only insert_project_with_owner() calls it.
create function public.add_project_invites(
  p_project_id  uuid,
  p_owner_email text,
  p_settings    jsonb
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invites jsonb := coalesce(p_settings -> 'invites', '[]');
  v_invite  jsonb;
  v_email   text;
  v_role    public.member_role;
begin
  if jsonb_typeof(v_invites) <> 'array' then
    raise exception 'invites must be a list' using errcode = '22023';
  end if;
  if jsonb_array_length(v_invites) > 200 then
    raise exception 'Invite up to 200 people when creating a project' using errcode = '22023';
  end if;

  for v_invite in select * from jsonb_array_elements(v_invites) loop
    v_email := lower(trim(v_invite ->> 'email'));
    if v_email is null or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      raise exception '"%" isn''t a valid email address', coalesce(v_invite ->> 'email', '')
        using errcode = '22023';
    end if;
    -- The owner is set by creation; nobody is invited as owner.
    v_role := coalesce((v_invite ->> 'role')::public.member_role, 'member');
    if v_role = 'owner' then
      raise exception 'Invite people as co-managers or members' using errcode = '22023';
    end if;
    continue when v_email = lower(p_owner_email);

    -- in_review_rotation: given, or the default_review_rotation trigger's
    -- default for the role (members on, co-managers off).
    insert into public.project_members (project_id, email, role, in_review_rotation)
    values (p_project_id, v_email, v_role, (v_invite ->> 'in_review_rotation')::boolean)
    on conflict (project_id, email) do nothing;
  end loop;
end;
$$;

revoke execute on function public.add_project_invites(uuid, text, jsonb) from public, anon, authenticated;

-- Same as before, plus the invites.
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
  perform public.add_project_invites(v_project.id, p_owner_email, p_settings);

  select * into v_project from public.projects where id = v_project.id;
  return v_project;
end;
$$;
