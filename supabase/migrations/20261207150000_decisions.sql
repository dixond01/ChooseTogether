-- Decision rule and final statuses (spec/review-workflow.md).
--
-- 1. decide_submission(): once every reviewer on a submission has voted, the
--    project's decision rule picks the status:
--      any_disagreement_to_owner: all votes the same (and not Maybe) -> that
--        final status; any disagreement or Maybe -> Pending Decision.
--      majority: a choice with more than half the votes (not Maybe) -> that
--        final status; otherwise Pending Decision.
--    A trigger on votes runs it after every vote, vote change or discard.
--    Logged as a system change (changed_by null).
-- 2. set_submission_status(): managers set the final status (or move it back
--    to Pending Decision) at any time, with an optional reason. Logged with
--    the manager as changed_by.

-- Runs the decision rule for one submission. Does nothing while a reviewer
-- still needs to vote, or once the submission has a final status (managers
-- own it from then on).
-- security definer: updates submissions, which has no update policy.
create function public.decide_submission(p_submission_id uuid) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status   public.submission_status;
  v_rule     public.decision_rule;
  v_active   int;
  v_total    int;
  v_top      public.vote_choice;
  v_top_n    int;
  v_distinct int;
  v_has_maybe boolean;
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

  -- Reviewers who count: still on the team, or left with a vote that stands
  -- (same rule as assign_submissions).
  select count(*) into v_active
  from public.assignments a
  join public.project_members m on m.id = a.member_id
  left join public.votes v on v.assignment_id = a.id
  where a.submission_id = p_submission_id
    and (m.revoked_at is null or (v.id is not null and v.discarded_at is null));

  select count(*), count(distinct v.choice), coalesce(bool_or(v.choice = 'maybe'), false)
    into v_total, v_distinct, v_has_maybe
  from public.assignments a
  join public.votes v on v.assignment_id = a.id
  where a.submission_id = p_submission_id and v.discarded_at is null;

  if v_active = 0 or v_total < v_active then
    return;
  end if;

  select v.choice, count(*) into v_top, v_top_n
  from public.assignments a
  join public.votes v on v.assignment_id = a.id
  where a.submission_id = p_submission_id
    and v.discarded_at is null
    and v.choice <> 'maybe'
  group by v.choice
  order by count(*) desc
  limit 1;

  if v_rule = 'majority' then
    if v_top is not null and v_top_n * 2 > v_total then
      v_new := v_top::text::public.submission_status;
      v_reason := 'Majority vote';
    else
      v_new := 'pending_decision';
      v_reason := 'No majority';
    end if;
  else
    if v_distinct = 1 and not v_has_maybe then
      v_new := v_top::text::public.submission_status;
      v_reason := 'Reviewers agreed';
    else
      v_new := 'pending_decision';
      v_reason := case when v_has_maybe then 'A reviewer voted Maybe' else 'Reviewers disagreed' end;
    end if;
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

revoke execute on function public.decide_submission(uuid) from public, anon, authenticated;

create function public.decide_after_vote() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.decide_submission(
    (select a.submission_id from public.assignments a where a.id = new.assignment_id));
  return null;
end;
$$;

create trigger votes_decide
  after insert or update of choice, discarded_at on votes
  for each row execute function public.decide_after_vote();

-- A manager sets a submission's status. p_expected_status (optional) is the
-- status the manager was looking at: if someone changed it since, the call
-- fails instead of silently overwriting their decision.
--
-- Frontend: supabase.rpc('set_submission_status',
--   { p_submission_id, p_status, p_reason, p_expected_status })
create function public.set_submission_status(
  p_submission_id   uuid,
  p_status          public.submission_status,
  p_reason          text default null,
  p_expected_status public.submission_status default null
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_project uuid;
  v_status  public.submission_status;
begin
  select project_id, status into v_project, v_status
  from public.submissions where id = p_submission_id
  for update;

  if v_project is null or not public.is_manager(v_project) then
    raise exception 'Only managers can set a submission''s status' using errcode = '42501';
  end if;

  if not (public.is_final_status(p_status) or p_status = 'pending_decision') then
    raise exception 'Managers can set Selected, Waitlisted, Not Selected or Pending Decision';
  end if;

  if p_expected_status is not null and p_expected_status <> v_status then
    raise exception 'Someone else changed this submission''s status. Reload to see it.'
      using errcode = '40001';
  end if;

  if p_status = v_status then
    return;
  end if;

  perform set_config('app.status_system', '', true);
  perform set_config('app.status_reason', coalesce(btrim(p_reason), ''), true);
  update public.submissions set status = p_status where id = p_submission_id;
  perform set_config('app.status_reason', '', true);
end;
$$;

revoke execute on function public.set_submission_status(uuid, public.submission_status, text, public.submission_status)
  from public, anon;
grant execute on function public.set_submission_status(uuid, public.submission_status, text, public.submission_status)
  to authenticated;

-- "Results" groups submissions by status.
create index if not exists submissions_project_status_idx on submissions (project_id, status);

-- Log rows use the time of the change itself, not the transaction start, so
-- two changes in one transaction (assigned, then decided) keep their order.
create or replace function public.log_status_change() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.decision_log (submission_id, from_status, to_status, changed_by, reason, created_at)
  values (
    new.id, old.status, new.status,
    case when current_setting('app.status_system', true) = 'on' then null
         else public.my_member_id(new.project_id) end,
    nullif(current_setting('app.status_reason', true), ''),
    clock_timestamp()
  );
  return new;
end;
$$;
