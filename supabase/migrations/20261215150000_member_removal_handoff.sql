-- A member removed from the team hands off their unvoted acts, just like one
-- who leaves the review rotation (spec/review-workflow.md). Before this, a
-- removal (revoked_at) left their acts a reviewer short until a manager
-- noticed. Votes they already cast stay and keep counting.

-- Same as before, plus a reason on the log row when the member was removed,
-- so History can tell "left the team" from "stopped reviewing".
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

create trigger project_members_release_on_removal
  after update of revoked_at on project_members
  for each row
  when (old.revoked_at is null and new.revoked_at is not null)
  execute function public.release_assignments();
