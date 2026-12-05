-- Review schema: assignments, votes, per-reviewer tags and the decision log,
-- with RLS. See Documents/erd.md (section 3) and spec/review-workflow.md.
-- Auto-assignment is in the next migration.

create type vote_choice as enum ('selected', 'waitlisted', 'not_selected', 'maybe');

-- ============================================================
-- Helpers
-- ============================================================

-- The signed-in user's project_members.id in a project, or null if they have
-- no access. Same matching rules as my_role() (linked user_id first, then a
-- confirmed email on a pending invite).
-- security definer: used inside RLS policies on tables that read
-- project_members, so it must skip RLS itself.
create function public.my_member_id(p_project_id uuid) returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.id
  from public.project_members m
  where m.project_id = p_project_id
    and m.revoked_at is null
    and (
      m.user_id = auth.uid()
      or (m.user_id is null
          and lower(m.email::text) = lower(auth.jwt() ->> 'email')
          and exists (select 1 from auth.users u
                      where u.id = auth.uid() and u.email_confirmed_at is not null))
    )
  order by m.user_id is null
  limit 1;
$$;

create function public.is_final_status(p_status public.submission_status) returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_status in ('selected', 'waitlisted', 'not_selected');
$$;

-- ============================================================
-- Tables
-- ============================================================

create table assignments (
  id            uuid primary key default gen_random_uuid(),
  submission_id uuid not null references submissions(id) on delete cascade,
  member_id     uuid not null references project_members(id) on delete cascade,
  -- null = automatic. Set when a manager swaps reviewers by hand.
  assigned_by   uuid references project_members(id) on delete cascade,
  assigned_at   timestamptz not null default now(),
  unique (submission_id, member_id)
);

-- "My queue" and the fewest-assignments count.
create index assignments_member_id_idx on assignments (member_id);

-- The member must be in the submission's project.
create function public.check_assignment_project() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (
    select 1
    from public.submissions s
    join public.project_members m on m.project_id = s.project_id
    where s.id = new.submission_id and m.id = new.member_id
  ) then
    raise exception 'Reviewer is not a member of this submission''s project';
  end if;
  return new;
end;
$$;

create trigger assignments_same_project
  before insert or update on assignments
  for each row execute function public.check_assignment_project();

-- One vote per assignment. Editable until a manager sets a final status,
-- then read-only. Votes hang off assignments, so they survive a member being
-- demoted out of the review rotation.
create table votes (
  id            uuid primary key default gen_random_uuid(),
  assignment_id uuid not null unique references assignments(id) on delete cascade,
  choice        vote_choice not null,
  score         smallint check (score between 1 and 5),
  notes         text,
  voted_at      timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  -- Set if a manager discards the vote when removing a member. Discarded
  -- votes don't count toward decisions.
  discarded_at  timestamptz
);

-- Enforces the rules RLS can't express on its own: votes lock once the
-- submission has a final status, the score is required when the project
-- says so, and updated_at moves on every change.
-- Runs for the service role too.
create function public.check_vote() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_status         public.submission_status;
  v_score_required boolean;
begin
  if tg_op = 'UPDATE' and new.assignment_id <> old.assignment_id then
    raise exception 'A vote cannot move to another assignment';
  end if;

  select s.status, p.score_required
    into v_status, v_score_required
  from public.assignments a
  join public.submissions s on s.id = a.submission_id
  join public.projects p    on p.id = s.project_id
  where a.id = new.assignment_id;

  -- Discarding is a manager action and stays allowed after a final status.
  if public.is_final_status(v_status)
     and not (tg_op = 'UPDATE'
              and (to_jsonb(new) - 'discarded_at') = (to_jsonb(old) - 'discarded_at')) then
    raise exception 'Votes are locked once a final status is set';
  end if;

  -- Only when the reviewer is voting, so turning the setting on later doesn't
  -- block discarding an older vote that has no score.
  if v_score_required and new.score is null
     and (tg_op = 'INSERT' or new.choice is distinct from old.choice
          or new.score is distinct from old.score) then
    raise exception 'A score from 1 to 5 is required for this project';
  end if;

  if tg_op = 'UPDATE' then
    new.updated_at := now();
    new.voted_at   := old.voted_at;
  end if;
  return new;
end;
$$;

create trigger votes_check
  before insert or update on votes
  for each row execute function public.check_vote();

-- Tags are stored per reviewer. The submission shows the combined set:
--   select distinct tag_id from submission_tags
--   where submission_id = ? and discarded_at is null
create table submission_tags (
  submission_id uuid not null references submissions(id) on delete cascade,
  tag_id        uuid not null references tags(id) on delete cascade,
  member_id     uuid not null references project_members(id) on delete cascade,
  created_at    timestamptz not null default now(),
  discarded_at  timestamptz,
  primary key (submission_id, tag_id, member_id)
);

create index submission_tags_tag_id_idx on submission_tags (tag_id);

-- The tag and the member must both belong to the submission's project.
create function public.check_submission_tag_project() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (
    select 1
    from public.submissions s
    join public.tags t            on t.project_id = s.project_id
    join public.project_members m on m.project_id = s.project_id
    where s.id = new.submission_id and t.id = new.tag_id and m.id = new.member_id
  ) then
    raise exception 'Tag and member must belong to the submission''s project';
  end if;
  return new;
end;
$$;

create trigger submission_tags_same_project
  before insert or update on submission_tags
  for each row execute function public.check_submission_tag_project();

-- Append-only status history. Rows are written only by the trigger below.
create table decision_log (
  id            uuid primary key default gen_random_uuid(),
  submission_id uuid not null references submissions(id) on delete cascade,
  from_status   submission_status not null,
  to_status     submission_status not null,
  -- null = the system (e.g. assignment moving a submission to In Review).
  changed_by    uuid references project_members(id) on delete cascade,
  reason        text,
  created_at    timestamptz not null default now()
);

create index decision_log_submission_id_idx on decision_log (submission_id, created_at);

-- History can't be rewritten. Deletes stay allowed so deleting a project cascades.
create function public.prevent_decision_log_edits() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'The decision log is append-only';
end;
$$;

create trigger decision_log_append_only
  before update on decision_log
  for each row execute function public.prevent_decision_log_edits();

-- Every status change adds a log row.
-- Callers can pass details for the row with transaction-local settings:
--   app.status_reason  the reason text
--   app.status_system  'on' = log it as a system change (changed_by null)
-- Otherwise changed_by is the signed-in member (null for the service role).
-- security definer: inserts into decision_log, which has no insert policy.
create function public.log_status_change() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.decision_log (submission_id, from_status, to_status, changed_by, reason)
  values (
    new.id, old.status, new.status,
    case when current_setting('app.status_system', true) = 'on' then null
         else public.my_member_id(new.project_id) end,
    nullif(current_setting('app.status_reason', true), '')
  );
  return new;
end;
$$;

create trigger submissions_log_status
  after update of status on submissions
  for each row
  when (old.status is distinct from new.status)
  execute function public.log_status_change();

-- ============================================================
-- Row Level Security
-- ============================================================

alter table assignments     enable row level security;
alter table votes           enable row level security;
alter table submission_tags enable row level security;
alter table decision_log    enable row level security;

-- assignments --------------------------------------------------
-- The team can see who reviews what. Writes go through assign_submissions()
-- (and, later, manual swaps).

create policy "members read assignments" on assignments
  for select to authenticated
  using (exists (
    select 1 from public.submissions s
    where s.id = assignments.submission_id and public.is_member(s.project_id)
  ));

-- votes --------------------------------------------------------
-- A reviewer sees other reviewers' votes on a submission only after casting
-- their own, so votes stay independent. Managers see every vote.

-- True when the signed-in user may see every vote on a submission.
-- security definer: reads votes from inside the votes policy, which would
-- otherwise recurse.
create function public.can_see_votes(p_submission_id uuid) returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select public.is_manager(s.project_id)
        or exists (
             select 1
             from public.assignments a
             join public.votes v on v.assignment_id = a.id
             where a.submission_id = s.id
               and a.member_id = public.my_member_id(s.project_id)
               and v.discarded_at is null)
    from public.submissions s
    where s.id = p_submission_id
  ), false);
$$;

create policy "read own or revealed votes" on votes
  for select to authenticated
  using (exists (
    select 1
    from public.assignments a
    join public.submissions s on s.id = a.submission_id
    where a.id = votes.assignment_id
      and (a.member_id = public.my_member_id(s.project_id)
           or public.can_see_votes(s.id))
  ));

create policy "reviewers cast own vote" on votes
  for insert to authenticated
  with check (exists (
    select 1
    from public.assignments a
    join public.submissions s on s.id = a.submission_id
    where a.id = votes.assignment_id
      and a.member_id = public.my_member_id(s.project_id)
  ));

create policy "reviewers change own vote" on votes
  for update to authenticated
  using (exists (
    select 1
    from public.assignments a
    join public.submissions s on s.id = a.submission_id
    where a.id = votes.assignment_id
      and a.member_id = public.my_member_id(s.project_id)
  ))
  with check (exists (
    select 1
    from public.assignments a
    join public.submissions s on s.id = a.submission_id
    where a.id = votes.assignment_id
      and a.member_id = public.my_member_id(s.project_id)
  ));

-- Columns a reviewer may write. discarded_at is for managers (removal flow, later).
revoke insert, update on votes from authenticated;
grant insert (assignment_id, choice, score, notes) on votes to authenticated;
grant update (choice, score, notes) on votes to authenticated;

-- submission_tags ----------------------------------------------
-- Tags are visible to the whole team (list mode filters by them).
-- A member adds and removes only their own tags, on submissions they're
-- assigned to (managers on any submission).

create policy "members read submission tags" on submission_tags
  for select to authenticated
  using (exists (
    select 1 from public.submissions s
    where s.id = submission_tags.submission_id and public.is_member(s.project_id)
  ));

create policy "reviewers add own tags" on submission_tags
  for insert to authenticated
  with check (exists (
    select 1 from public.submissions s
    where s.id = submission_tags.submission_id
      and submission_tags.member_id = public.my_member_id(s.project_id)
      and (public.is_manager(s.project_id)
           or exists (select 1 from public.assignments a
                      where a.submission_id = s.id
                        and a.member_id = submission_tags.member_id))
  ));

create policy "members remove own tags" on submission_tags
  for delete to authenticated
  using (exists (
    select 1 from public.submissions s
    where s.id = submission_tags.submission_id
      and submission_tags.member_id = public.my_member_id(s.project_id)
  ));

revoke insert, update on submission_tags from authenticated;
grant insert (submission_id, tag_id, member_id) on submission_tags to authenticated;

-- decision_log -------------------------------------------------

create policy "members read decision log" on decision_log
  for select to authenticated
  using (exists (
    select 1 from public.submissions s
    where s.id = decision_log.submission_id and public.is_member(s.project_id)
  ));
