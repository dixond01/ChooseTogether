-- Deleting a submission (spec/review-workflow.md, "Deleting a submission").
--
-- Managers delete spam, duplicates and withdrawn acts. The row goes for good:
-- participants, emails, answers, the file record, conversion jobs,
-- assignments, votes, tags, the decision log and reviewer changes all cascade.
--
-- The delete-submission Edge Function calls this as the signed-in manager,
-- then removes the returned R2 objects (the database can't reach R2).
--
-- Blocked once any result email was attempted for the act: the email log
-- must keep every email, and its rows hang off the submission.

create function public.delete_submission(p_submission_id uuid)
returns table (original_key text, converted_key text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_project_id uuid;
begin
  select s.project_id into v_project_id
  from public.submissions s
  where s.id = p_submission_id
  for update;

  -- Same answer for "doesn't exist" and "not yours", so ids can't be probed.
  if v_project_id is null or not public.is_manager(v_project_id) then
    raise exception 'Only the owner and co-managers can delete submissions' using errcode = '42501';
  end if;

  if exists (select 1 from public.projects p
             where p.id = v_project_id and p.results_sending_until > now()) then
    raise exception 'Results are being sent right now. Try again when sending finishes.'
      using errcode = '55000';
  end if;

  if exists (select 1 from public.email_log e where e.submission_id = p_submission_id) then
    raise exception 'Results were already emailed for this act, so it can''t be deleted. Change its status instead.'
      using errcode = '55000';
  end if;

  return query
    select f.original_key, f.converted_key
    from public.media_files f
    where f.submission_id = p_submission_id;

  delete from public.submissions where id = p_submission_id;
end;
$$;

revoke execute on function public.delete_submission(uuid) from public, anon;
grant execute on function public.delete_submission(uuid) to authenticated;
