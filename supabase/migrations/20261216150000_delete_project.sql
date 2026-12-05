-- Deleting a project, with its files in R2.
--
-- Before this, the owner deleted the project row straight from the browser.
-- The rows cascaded, but every original and converted file stayed in R2.
-- Now the delete-project Edge Function calls this as the signed-in owner,
-- then removes the returned R2 objects (the database can't reach R2). The
-- direct delete policy is dropped so the files can't be skipped.
--
-- A file still uploading or converting can land in R2 after this runs. The
-- converter removes its own output when it finds the job gone (worker/).

create function public.delete_project(p_project_id uuid)
returns table (original_key text, converted_key text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sending timestamptz;
begin
  -- Same answer for "doesn't exist" and "not yours", so ids can't be probed.
  if public.my_role(p_project_id) is distinct from 'owner' then
    raise exception 'Only the owner can delete this project.' using errcode = '42501';
  end if;

  select p.results_sending_until into v_sending
  from public.projects p where p.id = p_project_id
  for update;
  if v_sending > now() then
    raise exception 'Results are being sent right now. Try again when sending finishes.'
      using errcode = '55000';
  end if;

  -- Deleted originals are already gone from R2; their converted copies aren't.
  return query
    select case when f.original_deleted_at is null then f.original_key end, f.converted_key
    from public.media_files f
    join public.submissions s on s.id = f.submission_id
    where s.project_id = p_project_id;

  delete from public.projects where id = p_project_id;
end;
$$;

revoke execute on function public.delete_project(uuid) from public, anon;
grant execute on function public.delete_project(uuid) to authenticated;

drop policy "owner deletes project" on projects;
