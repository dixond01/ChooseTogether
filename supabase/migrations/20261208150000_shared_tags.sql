-- Shared tag pool: any team member can add a tag while reviewing; only
-- managers delete tags (the existing "managers manage tags" policy), and
-- deleting one removes it from every submission (submission_tags cascades).
-- See Documents/spec/review-workflow.md.

-- Who added the tag. Members who leave the team are only revoked (their row
-- stays), so this keeps pointing at them and the UI can say they left. If a
-- member row is ever deleted outright, the tag stays and loses its author.
-- Tags from before this migration have no author.
alter table tags
  add column created_by uuid references project_members(id) on delete set null,
  add column created_at timestamptz not null default now();

create index tags_created_by_idx on tags (created_by);

-- Adds a tag to the project's pool, or returns the existing one with the same
-- name (names are case-insensitive), so two reviewers typing "Comedy" get one
-- tag. Returns the tag id.
-- security definer: members other than managers have no insert policy on
-- tags; this is the only way they add one, and it always records the caller.
create function public.add_tag(p_project_id uuid, p_name text) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member uuid := public.my_member_id(p_project_id);
  v_name   text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_id     uuid;
begin
  if v_member is null then
    raise exception 'Only team members can add tags' using errcode = '42501';
  end if;
  if v_name = '' then
    raise exception 'A tag needs a name' using errcode = '22023';
  end if;
  if length(v_name) > 40 then
    raise exception 'Tags can be up to 40 characters' using errcode = '22023';
  end if;

  insert into public.tags (project_id, name, created_by)
  values (p_project_id, v_name, v_member)
  on conflict (project_id, name) do nothing
  returning id into v_id;

  if v_id is null then
    -- lower() on both sides: citext's case-insensitive = isn't on this empty search_path.
    select id into v_id from public.tags
    where project_id = p_project_id and lower(name::text) = lower(v_name);
  end if;
  return v_id;
end;
$$;

revoke execute on function public.add_tag(uuid, text) from public, anon;
grant execute on function public.add_tag(uuid, text) to authenticated;
