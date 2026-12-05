-- Finishes assignment (spec/review-workflow.md):
-- 1. Automatic assignment once at the submission deadline (pg_cron).
-- 2. Managers change an act's reviewers by hand: swap one for another (e.g.
--    a conflict the email check misses) or add one (e.g. the act is short).
--    Swapping someone back restores the vote they had.
-- 3. A member who leaves the review rotation hands their unvoted acts to
--    other reviewers.
-- Every change is logged in reviewer_changes, with any vote it removed.

-- ============================================================
-- Reviewer change log
-- ============================================================

-- Append-only. A removed assignment (and its vote) is deleted, so the vote
-- is copied here and never lost.
--   kind 'swap':              old -> new, by a manager
--   kind 'add':               new only, by a manager
--   kind 'stopped_reviewing': old -> new (or null if no one was free), when
--                             the old member left the review rotation
create table reviewer_changes (
  id             uuid primary key default gen_random_uuid(),
  submission_id  uuid not null references submissions(id) on delete cascade,
  kind           text not null check (kind in ('swap', 'add', 'stopped_reviewing')),
  old_member_id  uuid references project_members(id) on delete cascade,
  new_member_id  uuid references project_members(id) on delete cascade,
  changed_by     uuid references project_members(id) on delete cascade,
  reason         text,
  -- The old reviewer's vote, if they had one that counted.
  vote_choice    vote_choice,
  vote_score     smallint,
  vote_notes     text,
  voted_at       timestamptz,
  -- The new reviewer had been removed before and got their vote back.
  vote_restored  boolean not null default false,
  -- clock_timestamp(), not now(): several changes in one transaction must
  -- still order correctly ("the latest change" decides who can come back).
  created_at     timestamptz not null default clock_timestamp(),
  check (case kind
           when 'swap' then old_member_id is not null and new_member_id is not null
           when 'add'  then old_member_id is null and new_member_id is not null
           else old_member_id is not null
         end)
);

create index reviewer_changes_submission_id_idx on reviewer_changes (submission_id, created_at);

create function public.prevent_reviewer_change_edits() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'The reviewer change log is append-only';
end;
$$;

create trigger reviewer_changes_append_only
  before update on reviewer_changes
  for each row execute function public.prevent_reviewer_change_edits();

alter table reviewer_changes enable row level security;

-- Managers only: it can hold a removed reviewer's notes. Rows are written
-- only by the functions below.
create policy "managers read reviewer changes" on reviewer_changes
  for select to authenticated
  using (exists (
    select 1 from public.submissions s
    where s.id = reviewer_changes.submission_id and public.is_manager(s.project_id)
  ));

-- ============================================================
-- Picking and placing reviewers
-- ============================================================

-- The eligible reviewer with the fewest assignments in the project (ties
-- random), or null. Eligible: active, in the review rotation, not already
-- on the act, not a participant (by email), and not swapped off it by a
-- manager (unless a manager has put them back since).
create function public.pick_reviewer(p_submission_id uuid) returns uuid
language sql
volatile
security definer
set search_path = ''
as $$
  select m.id
  from public.submissions s
  join public.project_members m on m.project_id = s.project_id
  where s.id = p_submission_id
    and m.revoked_at is null
    and m.in_review_rotation
    and not exists (select 1 from public.assignments a
                    where a.submission_id = s.id and a.member_id = m.id)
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
          limit 1), false) = false
  order by (select count(*) from public.assignments a where a.member_id = m.id),
           random()
  limit 1;
$$;

revoke execute on function public.pick_reviewer(uuid) from public, anon, authenticated;

-- The last vote a member had on an act when they were taken off it (null
-- if they had none, or were never taken off).
create function public.removed_vote(p_submission_id uuid, p_member_id uuid)
returns public.reviewer_changes
language sql
stable
security definer
set search_path = ''
as $$
  select c.*
  from public.reviewer_changes c
  where c.submission_id = p_submission_id
    and p_member_id in (c.old_member_id, c.new_member_id)
  order by c.created_at desc
  limit 1;
$$;

revoke execute on function public.removed_vote(uuid, uuid) from public, anon, authenticated;

-- Puts a member on an act. If they were taken off it earlier with a vote,
-- that vote comes back (and the decision rule runs on it, via votes_decide).
-- Returns whether a vote was restored.
create function public.place_reviewer(p_submission_id uuid, p_member_id uuid, p_by uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_last     public.reviewer_changes;
  v_required boolean;
  v_id       uuid;
begin
  insert into public.assignments (submission_id, member_id, assigned_by)
  values (p_submission_id, p_member_id, p_by)
  returning id into v_id;

  v_last := public.removed_vote(p_submission_id, p_member_id);
  if v_last.id is null or v_last.old_member_id is distinct from p_member_id
     or v_last.vote_choice is null then
    return false;
  end if;

  -- A vote without a score can't come back once scores are required.
  select p.score_required into v_required
  from public.submissions s join public.projects p on p.id = s.project_id
  where s.id = p_submission_id;
  if v_required and v_last.vote_score is null then
    return false;
  end if;

  insert into public.votes (assignment_id, choice, score, notes, voted_at)
  values (v_id, v_last.vote_choice, v_last.vote_score, v_last.vote_notes, v_last.voted_at);
  return true;
end;
$$;

revoke execute on function public.place_reviewer(uuid, uuid, uuid) from public, anon, authenticated;

-- ============================================================
-- Assignment, shared by the button and the deadline run
-- ============================================================

-- Same rules as before (see 20261204160000_auto_assignment.sql), with the
-- eligibility in pick_reviewer().
-- No permission check: only assign_submissions() and the deadline run call it.
create function public.assign_project(p_project_id uuid)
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
  v_assigned int := 0;
  v_short    int := 0;
begin
  -- Lock the project so two runs can't both fill the same slots.
  select reviewers_per_submission into v_wanted
  from public.projects where id = p_project_id
  for update;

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

revoke execute on function public.assign_project(uuid) from public, anon, authenticated;

-- The "Assign Current Submissions" button.
-- Frontend: supabase.rpc('assign_submissions', { p_project_id })
create or replace function public.assign_submissions(p_project_id uuid)
returns table (assigned_count int, short_count int)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_manager(p_project_id) then
    raise exception 'Only managers can assign submissions' using errcode = '42501';
  end if;
  return query select * from public.assign_project(p_project_id);
end;
$$;

-- ============================================================
-- Automatic assignment at the deadline
-- ============================================================

-- Set when the deadline run has assigned the project. Moving the deadline
-- to a future time clears it, so the run happens again at the new deadline.
alter table projects add column auto_assigned_at timestamptz;

create function public.reset_auto_assignment() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.submissions_close_at is distinct from old.submissions_close_at
     and new.submissions_close_at > now() then
    new.auto_assigned_at := null;
  end if;
  return new;
end;
$$;

create trigger projects_reset_auto_assignment
  before update of submissions_close_at on projects
  for each row execute function public.reset_auto_assignment();

-- Assigns every project whose deadline has passed and that hasn't been
-- auto-assigned yet. Returns how many projects it ran for.
create function public.assign_due_projects() returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_project uuid;
  v_count   int := 0;
begin
  for v_project in
    select id from public.projects
    where submissions_close_at <= now() and auto_assigned_at is null
    order by submissions_close_at
    for update skip locked
  loop
    perform public.assign_project(v_project);
    update public.projects set auto_assigned_at = now() where id = v_project;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- Only pg_cron (as postgres) runs it.
revoke execute on function public.assign_due_projects() from public, anon, authenticated, service_role;

-- Existing projects whose deadline already passed were assigned by hand;
-- don't run them again.
update projects set auto_assigned_at = now() where submissions_close_at <= now();

select cron.schedule('assign-at-deadline', '*/5 * * * *', 'select public.assign_due_projects()');

-- ============================================================
-- Manual changes
-- ============================================================

-- Who a manager can put on a submission: active reviewers in the review
-- rotation (managers join it from Team settings) who aren't on it and aren't
-- a participant (by email). Someone swapped off it can be put back:
-- restored_vote is the vote they'd get back. Fewest assignments first.
-- Frontend: supabase.rpc('reviewer_options', { p_submission_id })
create function public.reviewer_options(p_submission_id uuid)
returns table (member_id uuid, email text, assignment_count int,
               was_on_act boolean, restored_vote public.vote_choice)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_project uuid;
begin
  select project_id into v_project from public.submissions where id = p_submission_id;
  if v_project is null or not public.is_manager(v_project) then
    raise exception 'Only managers can change reviewers' using errcode = '42501';
  end if;

  return query
  select m.id, m.email::text,
         (select count(*)::int from public.assignments a where a.member_id = m.id),
         r.id is not null and r.old_member_id = m.id,
         case when r.old_member_id = m.id then r.vote_choice end
  from public.project_members m
  left join lateral public.removed_vote(p_submission_id, m.id) r on true
  where m.project_id = v_project
    and m.revoked_at is null
    and m.in_review_rotation
    and not exists (select 1 from public.assignments a
                    where a.submission_id = p_submission_id and a.member_id = m.id)
    and not exists (select 1
                    from public.participants pt
                    join public.participant_emails pe on pe.participant_id = pt.id
                    where pt.submission_id = p_submission_id
                      and lower(pe.email::text) = lower(m.email::text))
  order by 3, 2;
end;
$$;

revoke execute on function public.reviewer_options(uuid) from public, anon;
grant execute on function public.reviewer_options(uuid) to authenticated;

-- Locks a submission for a manual change and checks it's allowed.
-- Returns the project id and the status before the change.
create function public.start_reviewer_change(
  p_submission_id uuid, p_member_id uuid,
  out project_id uuid, out status public.submission_status
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Lock the project (as assign_project does), then the submission,
  -- so a manual change, an assignment run and a vote can't interleave.
  select s.project_id into project_id from public.submissions s where s.id = p_submission_id;
  if project_id is null or not public.is_manager(project_id) then
    raise exception 'Only managers can change reviewers' using errcode = '42501';
  end if;
  perform 1 from public.projects p where p.id = project_id for update;
  select s.status into status from public.submissions s where s.id = p_submission_id for update;

  if public.is_final_status(status) then
    raise exception 'Reopen this act before changing its reviewers';
  end if;
  if not exists (select 1 from public.reviewer_options(p_submission_id) o
                 where o.member_id = p_member_id) then
    raise exception 'That member can''t review this act';
  end if;
end;
$$;

revoke execute on function public.start_reviewer_change(uuid, uuid) from public, anon, authenticated;

-- An act waiting on a manager goes back to In Review for a new reviewer's
-- vote, logged as the manager's change.
create function public.reopen_for_review(p_submission_id uuid, p_status public.submission_status, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_status in ('submitted', 'pending_decision') then
    perform set_config('app.status_reason', p_reason, true);
    update public.submissions set status = 'in_review' where id = p_submission_id;
    perform set_config('app.status_reason', '', true);
  end if;
end;
$$;

revoke execute on function public.reopen_for_review(uuid, public.submission_status, text) from public, anon, authenticated;

-- A manager replaces one reviewer on an act with another.
--   - Not allowed once the act has a final status (reopen it first).
--   - The old reviewer's vote is copied to reviewer_changes, then the old
--     assignment is deleted.
--   - If the new reviewer was swapped off earlier, their vote comes back.
-- Frontend: supabase.rpc('swap_reviewer',
--   { p_assignment_id, p_new_member_id, p_reason })
create function public.swap_reviewer(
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

  delete from public.assignments where id = p_assignment_id;
  perform public.reopen_for_review(v_sub, v_change.status, 'Reviewer swapped');
  -- Before the log row below, so removed_vote() still sees their old removal.
  v_restored := public.place_reviewer(v_sub, p_new_member_id, v_by);

  insert into public.reviewer_changes
    (submission_id, kind, old_member_id, new_member_id, changed_by, reason,
     vote_choice, vote_score, vote_notes, voted_at, vote_restored)
  values
    (v_sub, 'swap', v_old, p_new_member_id, v_by, nullif(trim(coalesce(p_reason, '')), ''),
     v_vote.choice, v_vote.score, v_vote.notes, v_vote.voted_at, v_restored);
end;
$$;

revoke execute on function public.swap_reviewer(uuid, uuid, text) from public, anon;
grant execute on function public.swap_reviewer(uuid, uuid, text) to authenticated;

-- A manager adds a reviewer to an act (e.g. it's short of reviewers).
-- Same checks as a swap. If the act was waiting on a manager (or not yet in
-- review), it goes to In Review for the new vote.
-- Frontend: supabase.rpc('add_reviewer', { p_submission_id, p_member_id, p_reason })
create function public.add_reviewer(
  p_submission_id uuid,
  p_member_id     uuid,
  p_reason        text default null
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_change   record;
  v_by       uuid;
  v_restored boolean;
begin
  select * into v_change from public.start_reviewer_change(p_submission_id, p_member_id);
  v_by := public.my_member_id(v_change.project_id);

  perform public.reopen_for_review(p_submission_id, v_change.status, 'Reviewer added');
  v_restored := public.place_reviewer(p_submission_id, p_member_id, v_by);

  insert into public.reviewer_changes
    (submission_id, kind, new_member_id, changed_by, reason, vote_restored)
  values
    (p_submission_id, 'add', p_member_id, v_by, nullif(trim(coalesce(p_reason, '')), ''), v_restored);
end;
$$;

revoke execute on function public.add_reviewer(uuid, uuid, text) from public, anon;
grant execute on function public.add_reviewer(uuid, uuid, text) to authenticated;

-- ============================================================
-- Leaving the review rotation
-- ============================================================

-- When a member leaves the rotation (e.g. a manager turns off Review Acts),
-- their acts that still need their vote go to other reviewers. Votes they
-- already cast stay. If no one is free, the act is left a reviewer short
-- (managers see it under Change Reviewers).
create function public.release_assignments() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a   record;
  v_new uuid;
begin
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
    v_new := public.pick_reviewer(v_a.submission_id);
    if v_new is not null then
      perform public.place_reviewer(v_a.submission_id, v_new, null);
    end if;
    insert into public.reviewer_changes
      (submission_id, kind, old_member_id, new_member_id, changed_by)
    values
      (v_a.submission_id, 'stopped_reviewing', new.id, v_new, public.my_member_id(new.project_id));
  end loop;
  return null;
end;
$$;

create trigger project_members_release_assignments
  after update of in_review_rotation on project_members
  for each row
  when (old.in_review_rotation and not new.in_review_rotation)
  execute function public.release_assignments();
