-- Category fields and review groups (spec/submission-form.md "Category field",
-- spec/review-workflow.md "Review Groups").
--
-- 1. A single or multiple choice field can be the project's category field:
--    every option is a tag, and the picks go on the submission as category
--    tags (no reviewer). An act with no category answer gets "Other" when the
--    field offers it.
-- 2. Options of a field with answers can be hidden instead of removed.
-- 3. Category tags (field options and tags in a review group) are locked:
--    only managers add or remove them on an act.
-- 4. Review groups: every eligible member of each of an act's groups reviews
--    it. Acts with no grouped category tag go to the Untagged group.
-- 5. The decision rule runs per group; all groups must agree.

-- ============================================================
-- 1-2. Fields
-- ============================================================

alter table project_fields
  add column is_category    boolean not null default false,
  add column hidden_options text[]  not null default '{}';

alter table project_fields
  add constraint project_fields_category_type
    check (not is_category or type in ('choice', 'multi_choice')),
  add constraint project_fields_hidden_options
    check (hidden_options <@ coalesce(options, '{}'));

-- One category field on the form at a time.
create unique index project_fields_one_category
  on project_fields (project_id) where is_category and archived_at is null;

-- is_category is set when the field is added and never changes (like type).
grant update (hidden_options) on project_fields to authenticated;

-- A category field's options are tag names: up to 40 characters, different
-- ignoring case, and each one exists in the tag pool (created if missing).
create function public.category_field_tags() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not new.is_category then
    return null;
  end if;
  if exists (select 1 from unnest(new.options) o where length(o) > 40 or o <> trim(o)) then
    raise exception 'Category options can be up to 40 characters' using errcode = '23514';
  end if;
  if (select count(distinct lower(o)) from unnest(new.options) o) <> cardinality(new.options) then
    raise exception 'Options must be different from each other' using errcode = '23514';
  end if;

  insert into public.tags (project_id, name, created_by)
  select new.project_id, o, public.my_member_id(new.project_id)
  from unnest(new.options) o
  on conflict (project_id, name) do nothing;
  return null;
end;
$$;

create trigger project_fields_category_tags
  after insert or update of options on project_fields
  for each row execute function public.category_field_tags();

-- The public form leaves hidden options out.
create or replace function public.get_public_form_fields(p_slug text)
returns table (id          uuid,
               label       text,
               type        public.field_type,
               required    boolean,
               placeholder text,
               options     text[])
language sql
stable
security definer
set search_path = ''
as $$
  select f.id, f.label, f.type, f.required, f.placeholder,
         case when f.options is not null then
           array(select o from unnest(f.options) with ordinality x(o, n)
                 where not (o = any (f.hidden_options)) order by n)
         end
  from public.project_fields f
  join public.projects pr on pr.id = f.project_id
  where pr.slug = p_slug and f.archived_at is null
  order by f.position;
$$;

-- Same as before, plus: a new answer can't pick a hidden option.
create or replace function public.check_submission_answer() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_field public.project_fields;
begin
  select * into v_field from public.project_fields where id = new.field_id;

  if v_field.project_id is distinct from
     (select s.project_id from public.submissions s where s.id = new.submission_id) then
    raise exception 'This field belongs to a different project' using errcode = '23514';
  end if;

  -- coalesce: a null comparison (e.g. a choice answer with no text) counts as a mismatch.
  if not coalesce(case v_field.type
           when 'short_text'   then new.value_text is not null
           when 'long_text'    then new.value_text is not null
           when 'choice'       then new.value_text = any (v_field.options)
           when 'multi_choice' then new.value_options <@ v_field.options
                                    and (select count(distinct o) from unnest(new.value_options) o)
                                        = cardinality(new.value_options)
           when 'number'       then new.value_number is not null
           when 'checkbox'     then new.value_bool is not null
           when 'date'         then new.value_date is not null
         end, false) then
    raise exception 'Answer does not match the field type (%)', v_field.type
      using errcode = '23514';
  end if;

  if new.value_text = any (v_field.hidden_options) or new.value_options && v_field.hidden_options then
    raise exception 'This form changed while you were filling it in. Reload the page and try again.'
      using errcode = '22023';
  end if;

  return new;
end;
$$;

-- New projects can start with a category field: same as before, plus
-- "is_category" on a field.
create or replace function public.apply_project_settings(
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
    insert into public.project_fields (project_id, label, type, required, position, placeholder, options, is_category)
    values (
      p_project_id,
      trim(v_field ->> 'label'),
      (v_field ->> 'type')::public.field_type,
      coalesce((v_field ->> 'required')::boolean, false),
      v_pos,
      nullif(trim(v_field ->> 'placeholder'), ''),
      case when jsonb_typeof(v_field -> 'options') = 'array'
           then array(select trim(o) from jsonb_array_elements_text(v_field -> 'options') o) end,
      coalesce((v_field ->> 'is_category')::boolean, false)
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


-- ============================================================
-- 3. Category tags on submissions
-- ============================================================

-- A category tag has no reviewer (from the form) or the manager who set it.
-- Removing one keeps the row (discarded_at), so the history stays.
alter table submission_tags drop constraint submission_tags_pkey;
alter table submission_tags
  add column id uuid not null default gen_random_uuid() primary key,
  add column category boolean not null default false,
  alter column member_id drop not null,
  add constraint submission_tags_reviewer check (category or member_id is not null);

create unique index submission_tags_review_once
  on submission_tags (submission_id, tag_id, member_id) where not category;
create unique index submission_tags_category_once
  on submission_tags (submission_id, tag_id) where category and discarded_at is null;

create or replace function public.check_submission_tag_project() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (
    select 1
    from public.submissions s
    join public.tags t on t.project_id = s.project_id
    where s.id = new.submission_id and t.id = new.tag_id
      and (new.member_id is null
           or exists (select 1 from public.project_members m
                      where m.id = new.member_id and m.project_id = s.project_id))
  ) then
    raise exception 'Tag and member must belong to the submission''s project';
  end if;
  return new;
end;
$$;

-- ============================================================
-- 4. Review groups
-- ============================================================

create table review_groups (
  id         uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  name       text not null check (length(trim(name)) between 1 and 60),
  -- The catch-all group for acts with no grouped category tag. Created with
  -- the project's first group and removed with its last.
  untagged   boolean not null default false,
  created_at timestamptz not null default now(),
  check (untagged or lower(trim(name)) <> 'untagged')
);

create unique index review_groups_name on review_groups (project_id, lower(name));
create unique index review_groups_one_untagged on review_groups (project_id) where untagged;

-- tag_id: no cascade, so a tag in a group can't be deleted (the trigger on
-- tags below explains why). NO ACTION still lets a project delete cascade.
create table review_group_tags (
  group_id uuid not null references review_groups(id) on delete cascade,
  tag_id   uuid not null unique references tags(id),
  primary key (group_id, tag_id)
);

create table review_group_members (
  group_id  uuid not null references review_groups(id) on delete cascade,
  member_id uuid not null references project_members(id) on delete cascade,
  primary key (group_id, member_id)
);

create index review_group_members_member_id_idx on review_group_members (member_id);

-- Which of an act's groups an assignment reviews for. A reviewer in two of
-- the act's groups has one assignment and two rows.
create table assignment_groups (
  assignment_id uuid not null references assignments(id) on delete cascade,
  group_id      uuid not null references review_groups(id) on delete cascade,
  primary key (assignment_id, group_id)
);

create index assignment_groups_group_id_idx on assignment_groups (group_id);

-- Tags and members belong to the group's project; Untagged has no tags.
create function public.check_review_group_row() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_group public.review_groups;
begin
  select * into v_group from public.review_groups where id = new.group_id;
  if tg_table_name = 'review_group_tags' then
    if v_group.untagged then
      raise exception 'The Untagged group has no tags' using errcode = '23514';
    end if;
    if not exists (select 1 from public.tags t where t.id = new.tag_id and t.project_id = v_group.project_id) then
      raise exception 'Tag must belong to the group''s project' using errcode = '23514';
    end if;
  elsif not exists (select 1 from public.project_members m
                    where m.id = new.member_id and m.project_id = v_group.project_id) then
    raise exception 'Member must belong to the group''s project' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger review_group_tags_check
  before insert or update on review_group_tags
  for each row execute function public.check_review_group_row();
create trigger review_group_members_check
  before insert or update on review_group_members
  for each row execute function public.check_review_group_row();

-- The Untagged group comes and goes with the other groups.
create function public.keep_untagged_group() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if not new.untagged then
      insert into public.review_groups (project_id, name, untagged)
      values (new.project_id, 'Untagged', true)
      on conflict do nothing;
    end if;
  elsif not old.untagged
        and exists (select 1 from public.projects where id = old.project_id)
        and not exists (select 1 from public.review_groups
                        where project_id = old.project_id and not untagged) then
    delete from public.review_groups where project_id = old.project_id and untagged;
  end if;
  return null;
end;
$$;

create trigger review_groups_keep_untagged
  after insert or delete on review_groups
  for each row execute function public.keep_untagged_group();

create function public.protect_untagged_group() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (select 1 from public.projects where id = old.project_id)
     and exists (select 1 from public.review_groups
                 where project_id = old.project_id and not untagged and id <> old.id) then
    raise exception 'The Untagged group stays while there are other groups' using errcode = '23514';
  end if;
  return old;
end;
$$;

create trigger review_groups_protect_untagged
  before delete on review_groups
  for each row when (old.untagged)
  execute function public.protect_untagged_group();

-- ------------------------------------------------------------
-- Category tags
-- ------------------------------------------------------------

-- A tag is a category tag when it's an option of a category field (hidden
-- fields too: acts still carry it) or in a review group.
create function public.is_category_tag(p_tag_id uuid) returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.review_group_tags gt where gt.tag_id = p_tag_id)
      or exists (select 1
                 from public.tags t
                 join public.project_fields f on f.project_id = t.project_id
                 where t.id = p_tag_id and f.is_category
                   and lower(t.name::text) in (select lower(o) from unnest(f.options) o));
$$;

revoke execute on function public.is_category_tag(uuid) from public, anon;
grant execute on function public.is_category_tag(uuid) to authenticated;

-- The project's category tags, for the review and decision pages.
-- Frontend: supabase.rpc('category_tag_ids', { p_project_id })
create function public.category_tag_ids(p_project_id uuid) returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select t.id from public.tags t
  where t.project_id = p_project_id and public.is_member(p_project_id)
    and public.is_category_tag(t.id);
$$;

revoke execute on function public.category_tag_ids(uuid) from public, anon;
grant execute on function public.category_tag_ids(uuid) to authenticated;

-- A tag that's a form option or in a group can't be deleted: the form would
-- lose an option, or acts would silently leave their group.
create function public.protect_category_tag() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (select 1 from public.projects where id = old.project_id) then
    return old; -- the project is being deleted
  end if;
  if exists (select 1 from public.review_group_tags gt where gt.tag_id = old.id) then
    raise exception '"%" is in a review group. Take it out of the group first.', old.name
      using errcode = '23503';
  end if;
  if exists (select 1 from public.project_fields f
             where f.project_id = old.project_id and f.is_category
               and lower(old.name::text) in (select lower(o) from unnest(f.options) o)) then
    raise exception '"%" is an option on the form, so it can''t be deleted.', old.name
      using errcode = '23503';
  end if;
  return old;
end;
$$;

create trigger tags_protect_category
  before delete on tags
  for each row execute function public.protect_category_tag();

-- Reviewers add and remove only their own, non-category tags.
drop policy "reviewers add own tags" on submission_tags;
create policy "reviewers add own tags" on submission_tags
  for insert to authenticated
  with check (
    not submission_tags.category
    and not public.is_category_tag(submission_tags.tag_id)
    and exists (
      select 1 from public.submissions s
      where s.id = submission_tags.submission_id
        and submission_tags.member_id = public.my_member_id(s.project_id)
        and (public.is_manager(s.project_id)
             or exists (select 1 from public.assignments a
                        where a.submission_id = s.id
                          and a.member_id = submission_tags.member_id))));

drop policy "members remove own tags" on submission_tags;
create policy "members remove own tags" on submission_tags
  for delete to authenticated
  using (
    not submission_tags.category
    and exists (
      select 1 from public.submissions s
      where s.id = submission_tags.submission_id
        and submission_tags.member_id = public.my_member_id(s.project_id)));

-- Picks on the category field become category tags.
create function public.tag_category_answer() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_field public.project_fields;
begin
  select * into v_field from public.project_fields where id = new.field_id;
  if v_field.is_category then
    insert into public.submission_tags (submission_id, tag_id, member_id, category)
    select new.submission_id, t.id, null, true
    from public.tags t
    where t.project_id = v_field.project_id
      and lower(t.name::text) in (select lower(x)
                                  from unnest(coalesce(new.value_options, array[new.value_text])) x)
    on conflict do nothing;
  end if;
  return null;
end;
$$;

create trigger submission_answers_category_tags
  after insert on submission_answers
  for each row execute function public.tag_category_answer();

-- An act with no category answer gets "Other" if the category field offers
-- it. Deferred to the end of the transaction, after create_submission()
-- has inserted the answers.
create function public.tag_other_by_default() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.submissions where id = new.id)
     or exists (select 1 from public.submission_tags where submission_id = new.id and category) then
    return null;
  end if;

  insert into public.submission_tags (submission_id, tag_id, member_id, category)
  select new.id, t.id, null, true
  from public.project_fields f
  join public.tags t on t.project_id = f.project_id and lower(t.name::text) = 'other'
  where f.project_id = new.project_id and f.is_category and f.archived_at is null
    and exists (select 1 from unnest(f.options) o where lower(o) = 'other')
    and not exists (select 1 from unnest(f.hidden_options) o where lower(o) = 'other')
  limit 1
  on conflict do nothing;
  return null;
end;
$$;

create constraint trigger submissions_other_category
  after insert on submissions
  deferrable initially deferred
  for each row execute function public.tag_other_by_default();

-- ------------------------------------------------------------
-- Which groups an act is in, and who may review it
-- ------------------------------------------------------------

-- True when the project has review groups (besides Untagged).
create function public.group_mode(p_project_id uuid) returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.review_groups
                 where project_id = p_project_id and not untagged);
$$;

-- The act's review groups: those holding one of its category tags, or
-- Untagged if none does. Empty when the project has no groups.
create function public.submission_groups(p_submission_id uuid) returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  with g as (
    select distinct gt.group_id
    from public.submission_tags st
    join public.review_group_tags gt on gt.tag_id = st.tag_id
    where st.submission_id = p_submission_id and st.category and st.discarded_at is null
  )
  select group_id from g
  union all
  select rg.id
  from public.submissions s
  join public.review_groups rg on rg.project_id = s.project_id and rg.untagged
  where s.id = p_submission_id and not exists (select 1 from g);
$$;

revoke execute on function public.submission_groups(uuid) from public, anon;
grant execute on function public.submission_groups(uuid) to authenticated;

-- Same eligibility as pick_reviewer(), except "not already on the act":
-- active, in the rotation, not a participant, not swapped off by a manager.
create function public.can_review(p_submission_id uuid, p_member_id uuid) returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.submissions s
    join public.project_members m on m.project_id = s.project_id
    where s.id = p_submission_id and m.id = p_member_id
      and m.revoked_at is null
      and m.in_review_rotation
      and not exists (select 1
                      from public.participants pt
                      join public.participant_emails pe on pe.participant_id = pt.id
                      where pt.submission_id = s.id
                        and lower(pe.email::text) = lower(m.email::text))
      and coalesce((
            select c.kind = 'swap' and c.old_member_id = m.id
            from public.reviewer_changes c
            where c.submission_id = s.id and m.id in (c.old_member_id, c.new_member_id)
            order by c.created_at desc
            limit 1), false) = false);
$$;

revoke execute on function public.can_review(uuid, uuid) from public, anon, authenticated;

-- True once assignment has run for the project (a run at the deadline, the
-- button, or any reviewer on any act). Before that, group changes don't
-- assign anything.
create function public.assignment_started(p_project_id uuid) returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.projects where id = p_project_id and auto_assigned_at is not null)
      or exists (select 1 from public.assignments a
                 join public.submissions s on s.id = a.submission_id
                 where s.project_id = p_project_id);
$$;

revoke execute on function public.assignment_started(uuid) from public, anon, authenticated;

-- ------------------------------------------------------------
-- Keeping an act's reviewers in step with its groups
-- ------------------------------------------------------------

-- Brings one act's reviewers in line with its groups (group mode only; acts
-- with a final status are left alone):
--   - members of its groups who can review it and aren't on it are added;
--   - reviewers who haven't voted and can't review it any more come off
--     (p_reason is logged for them, e.g. 'Left the team');
--   - automatic reviewers who haven't voted and aren't in its groups come off;
--   - reviewers who voted stay; their group rows only grow;
--   - reviewers a manager put on by hand stay.
-- Returns how many reviewers were added, and how many of the act's groups
-- have no one who can review it.
create function public.sync_review_groups(
  p_submission_id uuid, p_reason text default null,
  out placed int, out short int
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status   public.submission_status;
  v_project  uuid;
  v_by       uuid;
  v_groups   uuid[];
  v_a        record;
  v_member   uuid;
  v_id       uuid;
  v_unvoted  boolean := false;
begin
  placed := 0;
  short := 0;
  select s.status, s.project_id into v_status, v_project
  from public.submissions s where s.id = p_submission_id
  for update;
  if v_status is null or public.is_final_status(v_status) or not public.group_mode(v_project) then
    return;
  end if;

  v_by := public.my_member_id(v_project);
  v_groups := array(select public.submission_groups(p_submission_id));

  for v_a in
    select a.id, a.member_id, a.assigned_by,
           exists (select 1 from public.votes v
                   where v.assignment_id = a.id and v.discarded_at is null) as voted,
           public.can_review(p_submission_id, a.member_id) as ok,
           array(select gm.group_id from public.review_group_members gm
                 where gm.member_id = a.member_id and gm.group_id = any (v_groups)) as mine
    from public.assignments a
    where a.submission_id = p_submission_id
  loop
    if v_a.ok and cardinality(v_a.mine) > 0 then
      insert into public.assignment_groups (assignment_id, group_id)
      select v_a.id, g from unnest(v_a.mine) g
      on conflict do nothing;
      if not v_a.voted then
        delete from public.assignment_groups
        where assignment_id = v_a.id and not (group_id = any (v_a.mine));
      end if;
    elsif not v_a.voted and (not v_a.ok or v_a.assigned_by is null) then
      delete from public.assignments where id = v_a.id;
      insert into public.reviewer_changes
        (submission_id, kind, old_member_id, changed_by, reason)
      values
        (p_submission_id, 'stopped_reviewing', v_a.member_id, v_by,
         case when v_a.ok then 'Not in this act''s review groups' else p_reason end);
    end if;
  end loop;

  for v_member in
    select gm.member_id
    from public.review_group_members gm
    where gm.group_id = any (v_groups)
      and not exists (select 1 from public.assignments a
                      where a.submission_id = p_submission_id and a.member_id = gm.member_id)
    group by gm.member_id
    having public.can_review(p_submission_id, gm.member_id)
    order by min(gm.member_id::text)
  loop
    perform public.place_reviewer(p_submission_id, v_member, null);
    select a.id into v_id from public.assignments a
    where a.submission_id = p_submission_id and a.member_id = v_member;
    insert into public.assignment_groups (assignment_id, group_id)
    select v_id, gm.group_id from public.review_group_members gm
    where gm.member_id = v_member and gm.group_id = any (v_groups);
    placed := placed + 1;
    if not exists (select 1 from public.votes v where v.assignment_id = v_id and v.discarded_at is null) then
      v_unvoted := true;
    end if;
  end loop;

  select count(*) into short
  from unnest(v_groups) g
  where not exists (select 1 from public.review_group_members gm
                    where gm.group_id = g and public.can_review(p_submission_id, gm.member_id));

  -- A restored vote may already have moved the act on.
  select status into v_status from public.submissions where id = p_submission_id;
  if (v_status = 'submitted' and exists (select 1 from public.assignments a
                                         where a.submission_id = p_submission_id))
     or (v_status = 'pending_decision' and v_unvoted) then
    perform set_config('app.status_system', 'on', true);
    perform set_config('app.status_reason',
      case when v_status = 'submitted' then 'Assigned for review' else 'Review groups changed' end, true);
    update public.submissions set status = 'in_review' where id = p_submission_id;
    perform set_config('app.status_system', '', true);
    perform set_config('app.status_reason', '', true);
  end if;

  -- Removing reviewers who hadn't voted may leave every vote in.
  perform public.decide_submission(p_submission_id);
end;
$$;

revoke execute on function public.sync_review_groups(uuid, text) from public, anon, authenticated;

-- Re-syncs every open act of a project once assignment has started.
create function public.sync_project_groups(p_project_id uuid) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sub uuid;
begin
  if not exists (select 1 from public.projects where id = p_project_id)
     or not public.assignment_started(p_project_id) then
    return;
  end if;
  perform 1 from public.projects where id = p_project_id for update;
  for v_sub in
    select s.id from public.submissions s
    where s.project_id = p_project_id and not public.is_final_status(s.status)
    order by s.submitted_at, s.id
  loop
    perform public.sync_review_groups(v_sub);
  end loop;
end;
$$;

revoke execute on function public.sync_project_groups(uuid) from public, anon, authenticated;

-- A group's tags or members changed: re-sync the project (once per statement).
create function public.sync_after_group_change() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_project uuid;
begin
  for v_project in
    select distinct rg.project_id
    from (select group_id from changed) c
    join public.review_groups rg on rg.id = c.group_id
  loop
    perform public.sync_project_groups(v_project);
  end loop;
  return null;
end;
$$;

create trigger review_group_tags_added
  after insert on review_group_tags referencing new table as changed
  for each statement execute function public.sync_after_group_change();
create trigger review_group_tags_removed
  after delete on review_group_tags referencing old table as changed
  for each statement execute function public.sync_after_group_change();
create trigger review_group_members_added
  after insert on review_group_members referencing new table as changed
  for each statement execute function public.sync_after_group_change();
create trigger review_group_members_removed
  after delete on review_group_members referencing old table as changed
  for each statement execute function public.sync_after_group_change();

-- Deleting a group: its tag and member rows go with it, so re-sync here.
create function public.sync_after_group_delete() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_project uuid;
begin
  for v_project in select distinct project_id from changed loop
    perform public.sync_project_groups(v_project);
  end loop;
  return null;
end;
$$;

create trigger review_groups_removed
  after delete on review_groups referencing old table as changed
  for each statement execute function public.sync_after_group_delete();

-- A manager sets an act's category tags (the whole set). Removed ones are
-- kept with discarded_at. Re-syncs the act's reviewers once assignment has
-- started.
-- Frontend: supabase.rpc('set_submission_categories', { p_submission_id, p_tag_ids })
create function public.set_submission_categories(p_submission_id uuid, p_tag_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_project uuid;
  v_ids     uuid[] := coalesce(p_tag_ids, '{}');
begin
  select project_id into v_project from public.submissions where id = p_submission_id;
  if v_project is null or not public.is_manager(v_project) then
    raise exception 'Only managers can change an act''s categories' using errcode = '42501';
  end if;
  perform 1 from public.projects where id = v_project for update;

  if exists (select 1 from unnest(v_ids) t
             where not exists (select 1 from public.tags x where x.id = t and x.project_id = v_project)
                or not public.is_category_tag(t)) then
    raise exception 'Only category tags can be set here' using errcode = '22023';
  end if;

  update public.submission_tags set discarded_at = now()
  where submission_id = p_submission_id and category and discarded_at is null
    and not (tag_id = any (v_ids));

  insert into public.submission_tags (submission_id, tag_id, member_id, category)
  select p_submission_id, t, public.my_member_id(v_project), true
  from (select distinct unnest(v_ids) t) x
  on conflict do nothing;

  if public.assignment_started(v_project) then
    perform public.sync_review_groups(p_submission_id);
  end if;
end;
$$;

revoke execute on function public.set_submission_categories(uuid, uuid[]) from public, anon;
grant execute on function public.set_submission_categories(uuid, uuid[]) to authenticated;

-- ------------------------------------------------------------
-- Assignment
-- ------------------------------------------------------------

-- Same as before for projects without groups. In group mode, each open act
-- is synced with its groups; short_count counts acts with a group no one
-- can review.
create or replace function public.assign_project(p_project_id uuid)
returns table (assigned_count int, short_count int)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wanted   int;
  v_sub      record;
  v_missing  int;
  v_member   uuid;
  v_sync     record;
  v_assigned int := 0;
  v_short    int := 0;
begin
  -- Lock the project so two runs can't both fill the same slots.
  select reviewers_per_submission into v_wanted
  from public.projects where id = p_project_id
  for update;

  if public.group_mode(p_project_id) then
    for v_sub in
      select s.id from public.submissions s
      where s.project_id = p_project_id and not public.is_final_status(s.status)
      order by s.submitted_at, s.id
    loop
      select * into v_sync from public.sync_review_groups(v_sub.id);
      v_assigned := v_assigned + v_sync.placed;
      if v_sync.short > 0 then
        v_short := v_short + 1;
      end if;
    end loop;
    return query select v_assigned, v_short;
    return;
  end if;

  for v_sub in
    select s.id, s.status
    from public.submissions s
    where s.project_id = p_project_id
      and not public.is_final_status(s.status)
    order by s.submitted_at, s.id
  loop
    select v_wanted - count(*) into v_missing
    from public.assignments a
    join public.project_members m on m.id = a.member_id
    left join public.votes v on v.assignment_id = a.id
    where a.submission_id = v_sub.id
      and (m.revoked_at is null or (v.id is not null and v.discarded_at is null));

    while v_missing > 0 loop
      v_member := public.pick_reviewer(v_sub.id);
      exit when v_member is null;

      insert into public.assignments (submission_id, member_id)
      values (v_sub.id, v_member);
      v_assigned := v_assigned + 1;
      v_missing  := v_missing - 1;
    end loop;

    if v_missing > 0 then
      v_short := v_short + 1;
    end if;

    if v_sub.status = 'submitted'
       and exists (select 1 from public.assignments a where a.submission_id = v_sub.id) then
      perform set_config('app.status_system', 'on', true);
      perform set_config('app.status_reason', 'Assigned for review', true);
      update public.submissions set status = 'in_review' where id = v_sub.id;
      perform set_config('app.status_system', '', true);
      perform set_config('app.status_reason', '', true);
    end if;
  end loop;

  return query select v_assigned, v_short;
end;
$$;

-- Same as before without groups. In group mode, the member's acts are
-- re-synced instead of handed to the next free reviewer: no one outside the
-- groups takes their place.
create or replace function public.release_assignments() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a      record;
  v_new    uuid;
  v_reason text := case when old.revoked_at is null and new.revoked_at is not null
                        then 'Left the team' end;
begin
  if public.group_mode(new.project_id) then
    for v_a in
      select distinct a.submission_id, s.submitted_at
      from public.assignments a
      join public.submissions s on s.id = a.submission_id
      where a.member_id = new.id
        and not public.is_final_status(s.status)
        and not exists (select 1 from public.votes v
                        where v.assignment_id = a.id and v.discarded_at is null)
      order by s.submitted_at
    loop
      perform public.sync_review_groups(v_a.submission_id, v_reason);
    end loop;
    return null;
  end if;

  for v_a in
    select a.id, a.submission_id
    from public.assignments a
    join public.submissions s on s.id = a.submission_id
    where a.member_id = new.id
      and not public.is_final_status(s.status)
      and not exists (select 1 from public.votes v
                      where v.assignment_id = a.id and v.discarded_at is null)
    order by s.submitted_at
    for update of s
  loop
    delete from public.assignments where id = v_a.id;
    -- pick_reviewer skips revoked members, so the removed member is never picked.
    v_new := public.pick_reviewer(v_a.submission_id);
    if v_new is not null then
      perform public.place_reviewer(v_a.submission_id, v_new, null);
    end if;
    insert into public.reviewer_changes
      (submission_id, kind, old_member_id, new_member_id, changed_by, reason)
    values
      (v_a.submission_id, 'stopped_reviewing', new.id, v_new,
       public.my_member_id(new.project_id), v_reason);
  end loop;
  return null;
end;
$$;

-- A group member who joins the rotation gets their groups' acts.
create function public.sync_on_rotation_join() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.review_group_members where member_id = new.id) then
    perform public.sync_project_groups(new.project_id);
  end if;
  return null;
end;
$$;

create trigger project_members_join_rotation
  after update of in_review_rotation on project_members
  for each row
  when (not old.in_review_rotation and new.in_review_rotation and new.revoked_at is null)
  execute function public.sync_on_rotation_join();

-- Same as before, plus the new reviewer takes the old one's groups.
create or replace function public.swap_reviewer(
  p_assignment_id uuid,
  p_new_member_id uuid,
  p_reason        text default null
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sub      uuid;
  v_old      uuid;
  v_change   record;
  v_by       uuid;
  v_vote     public.votes%rowtype;
  v_restored boolean;
  v_groups   uuid[];
begin
  -- Lock the assignment first, in the same order a vote takes its locks
  -- (assignment, then submission): a vote being saved on it finishes first,
  -- and the two can't deadlock.
  select a.submission_id, a.member_id into v_sub, v_old
  from public.assignments a where a.id = p_assignment_id
  for update;
  if v_sub is null then
    raise exception 'This reviewer is no longer on the act' using errcode = 'P0002';
  end if;

  select * into v_change from public.start_reviewer_change(v_sub, p_new_member_id);
  v_by := public.my_member_id(v_change.project_id);

  select * into v_vote from public.votes
  where assignment_id = p_assignment_id and discarded_at is null;
  v_groups := array(select group_id from public.assignment_groups where assignment_id = p_assignment_id);

  delete from public.assignments where id = p_assignment_id;
  perform public.reopen_for_review(v_sub, v_change.status, 'Reviewer swapped');
  -- Before the log row below, so removed_vote() still sees their old removal.
  v_restored := public.place_reviewer(v_sub, p_new_member_id, v_by);

  insert into public.assignment_groups (assignment_id, group_id)
  select a.id, g
  from public.assignments a, unnest(v_groups) g
  where a.submission_id = v_sub and a.member_id = p_new_member_id
  on conflict do nothing;

  insert into public.reviewer_changes
    (submission_id, kind, old_member_id, new_member_id, changed_by, reason,
     vote_choice, vote_score, vote_notes, voted_at, vote_restored)
  values
    (v_sub, 'swap', v_old, p_new_member_id, v_by, nullif(trim(coalesce(p_reason, '')), ''),
     v_vote.choice, v_vote.score, v_vote.notes, v_vote.voted_at, v_restored);
end;
$$;

-- ============================================================
-- 5. Decision rule per group
-- ============================================================

-- The decision rule on one set of votes: a final status, or Pending Decision,
-- with the reason to log.
create function public.apply_decision_rule(
  p_rule public.decision_rule, p_choices public.vote_choice[],
  out status public.submission_status, out reason text
)
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_total     int := cardinality(p_choices);
  v_distinct  int;
  v_has_maybe boolean;
  v_top       public.vote_choice;
  v_top_n     int;
begin
  select count(distinct c), coalesce(bool_or(c = 'maybe'), false)
    into v_distinct, v_has_maybe
  from unnest(p_choices) c;

  select c, count(*) into v_top, v_top_n
  from unnest(p_choices) c
  where c <> 'maybe'
  group by c
  order by count(*) desc
  limit 1;

  if p_rule = 'majority' then
    if v_top is not null and v_top_n * 2 > v_total then
      status := v_top::text::public.submission_status;
      reason := 'Majority vote';
    else
      status := 'pending_decision';
      reason := 'No majority';
    end if;
  else
    if v_distinct = 1 and not v_has_maybe then
      status := v_top::text::public.submission_status;
      reason := 'Reviewers agreed';
    else
      status := 'pending_decision';
      reason := case when v_has_maybe then 'A reviewer voted Maybe' else 'Reviewers disagreed' end;
    end if;
  end if;
end;
$$;

-- Same trigger and conditions as before. The votes are split by group: each
-- of the act's current groups, plus one bucket for votes not tied to any of
-- them (all votes, when the project has no groups). The rule runs on each
-- bucket; a final status needs every bucket to reach the same one.
create or replace function public.decide_submission(p_submission_id uuid) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status   public.submission_status;
  v_rule     public.decision_rule;
  v_active   int;
  v_total    int;
  v_bucket   record;
  v_result   record;
  v_buckets  int := 0;
  v_final    public.submission_status;
  v_final_reason   text;
  v_pending_reason text;
  v_disagree boolean := false;
  v_new      public.submission_status;
  v_reason   text;
begin
  select s.status, p.decision_rule into v_status, v_rule
  from public.submissions s
  join public.projects p on p.id = s.project_id
  where s.id = p_submission_id
  for update of s;

  if v_status is null or v_status not in ('in_review', 'pending_decision') then
    return;
  end if;

  -- Reviewers who count: still on the team, or left with a vote that stands.
  select count(*) into v_active
  from public.assignments a
  join public.project_members m on m.id = a.member_id
  left join public.votes v on v.assignment_id = a.id
  where a.submission_id = p_submission_id
    and (m.revoked_at is null or (v.id is not null and v.discarded_at is null));

  select count(*) into v_total
  from public.assignments a
  join public.votes v on v.assignment_id = a.id
  where a.submission_id = p_submission_id and v.discarded_at is null;

  if v_active = 0 or v_total < v_active then
    return;
  end if;

  for v_bucket in
    with cast_votes as (
      select a.id, v.choice
      from public.assignments a
      join public.votes v on v.assignment_id = a.id
      where a.submission_id = p_submission_id and v.discarded_at is null
    ),
    cur as (select public.submission_groups(p_submission_id) as g),
    b as (
      select ag.group_id as bucket, cv.choice
      from cast_votes cv
      join public.assignment_groups ag on ag.assignment_id = cv.id
      where ag.group_id in (select g from cur)
      union all
      select null, cv.choice
      from cast_votes cv
      where not exists (select 1 from public.assignment_groups ag
                        where ag.assignment_id = cv.id and ag.group_id in (select g from cur))
    )
    select bucket, array_agg(choice) as choices
    from b
    group by bucket
    order by bucket nulls last
  loop
    v_buckets := v_buckets + 1;
    select * into v_result from public.apply_decision_rule(v_rule, v_bucket.choices);
    if v_result.status = 'pending_decision' then
      v_pending_reason := coalesce(v_pending_reason, v_result.reason);
    elsif v_final is null then
      v_final := v_result.status;
      v_final_reason := v_result.reason;
    elsif v_final <> v_result.status then
      v_disagree := true;
    end if;
  end loop;

  if v_pending_reason is not null then
    v_new := 'pending_decision';
    v_reason := v_pending_reason;
  elsif v_disagree then
    v_new := 'pending_decision';
    v_reason := 'Review groups disagreed';
  else
    v_new := v_final;
    v_reason := case when v_buckets > 1 then 'Review groups agreed' else v_final_reason end;
  end if;

  if v_new is distinct from v_status then
    perform set_config('app.status_system', 'on', true);
    perform set_config('app.status_reason', v_reason, true);
    update public.submissions set status = v_new where id = p_submission_id;
    perform set_config('app.status_system', '', true);
    perform set_config('app.status_reason', '', true);
  end if;
end;
$$;

-- ============================================================
-- Row Level Security
-- ============================================================

alter table review_groups        enable row level security;
alter table review_group_tags    enable row level security;
alter table review_group_members enable row level security;
alter table assignment_groups    enable row level security;

-- The team sees the groups (who reviews what is already team-visible).
create policy "members read review groups" on review_groups
  for select to authenticated using (public.is_member(project_id));
create policy "managers add review groups" on review_groups
  for insert to authenticated with check (public.is_manager(project_id) and not untagged);
create policy "managers rename review groups" on review_groups
  for update to authenticated
  using (public.is_manager(project_id)) with check (public.is_manager(project_id));
create policy "managers delete review groups" on review_groups
  for delete to authenticated using (public.is_manager(project_id));

revoke insert, update on review_groups from anon, authenticated;
grant insert (id, project_id, name) on review_groups to authenticated;
grant update (name) on review_groups to authenticated;

create policy "members read group tags" on review_group_tags
  for select to authenticated
  using (exists (select 1 from public.review_groups g
                 where g.id = review_group_tags.group_id and public.is_member(g.project_id)));
create policy "managers add group tags" on review_group_tags
  for insert to authenticated
  with check (exists (select 1 from public.review_groups g
                      where g.id = review_group_tags.group_id and public.is_manager(g.project_id)));
create policy "managers remove group tags" on review_group_tags
  for delete to authenticated
  using (exists (select 1 from public.review_groups g
                 where g.id = review_group_tags.group_id and public.is_manager(g.project_id)));

create policy "members read group members" on review_group_members
  for select to authenticated
  using (exists (select 1 from public.review_groups g
                 where g.id = review_group_members.group_id and public.is_member(g.project_id)));
create policy "managers add group members" on review_group_members
  for insert to authenticated
  with check (exists (select 1 from public.review_groups g
                      where g.id = review_group_members.group_id and public.is_manager(g.project_id)));
create policy "managers remove group members" on review_group_members
  for delete to authenticated
  using (exists (select 1 from public.review_groups g
                 where g.id = review_group_members.group_id and public.is_manager(g.project_id)));

revoke update on review_group_tags, review_group_members from anon, authenticated;

-- Written only by the functions above.
create policy "members read assignment groups" on assignment_groups
  for select to authenticated
  using (exists (select 1 from public.review_groups g
                 where g.id = assignment_groups.group_id and public.is_member(g.project_id)));

revoke insert, update, delete on assignment_groups from anon, authenticated;
