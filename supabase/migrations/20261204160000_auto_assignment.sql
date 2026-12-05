-- Automatic reviewer assignment with a conflict check (spec/review-workflow.md).
--
-- For now it runs only when a manager clicks "Assign Current Submissions".
-- A run at the submission deadline can call the same function later.
--
-- Rules:
--   - Each submission that isn't final gets up to reviewers_per_submission
--     reviewers. Re-running only fills in missing ones: existing assignments
--     and votes are never reshuffled.
--   - Eligible: not revoked, in the review rotation, not already on the
--     submission, and their email isn't any participant's email (conflict).
--   - Each slot goes to the eligible member with the fewest assignments in
--     the project so far (counting the ones made in this run), ties random.
--   - Files that are still processing or failed are assigned anyway.
--   - An assignment by a revoked member counts toward the total only if it
--     has a vote that wasn't discarded; otherwise it's replaced.
--   - A Submitted submission that has a reviewer moves to In Review, logged
--     as a system change.
--
-- Frontend: supabase.rpc('assign_submissions', { p_project_id })
-- Returns one row: how many assignments were made, and how many submissions
-- still have fewer reviewers than wanted (not enough eligible members).
create function public.assign_submissions(p_project_id uuid)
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
  if not public.is_manager(p_project_id) then
    raise exception 'Only managers can assign submissions' using errcode = '42501';
  end if;

  -- Lock the project so two clicks can't both fill the same slots.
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
      select m.id into v_member
      from public.project_members m
      where m.project_id = p_project_id
        and m.revoked_at is null
        and m.in_review_rotation
        and not exists (select 1 from public.assignments a
                        where a.submission_id = v_sub.id and a.member_id = m.id)
        and not exists (select 1
                        from public.participants pt
                        join public.participant_emails pe on pe.participant_id = pt.id
                        where pt.submission_id = v_sub.id
                          and lower(pe.email::text) = lower(m.email::text))
      order by (select count(*) from public.assignments a where a.member_id = m.id),
               random()
      limit 1;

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

revoke execute on function public.assign_submissions(uuid) from public, anon;
grant execute on function public.assign_submissions(uuid) to authenticated;
