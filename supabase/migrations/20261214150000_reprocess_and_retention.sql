-- Reprocess and original-file retention (spec/files-and-conversion.md).
--
--   request_reprocess(submission)   any member, from the review pages (through
--                                   the reprocess Edge Function, which then
--                                   invokes the Lambda). Queues a safe-mode job.
--   claim_expired_originals()       sweep-jobs Edge Function (service role):
--                                   marks originals the retention setting no
--                                   longer keeps, and returns their R2 keys.
--   restore_original(file)          sweep-jobs, when removing one from R2 failed.
--
-- Both sides lock the media_files row, so a Reprocess and a retention delete
-- can't cross: a file with an open job is never deleted, and a deleted
-- original can't be reprocessed.

-- Returns the new job's id, or null when the file already has an open job
-- (extra clicks do nothing). Sets the file back to pending; if the safe-mode
-- run fails, finish_job keeps the earlier conversion and marks it ready again.
create function public.request_reprocess(p_submission_id uuid) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_project uuid;
  v_file    public.media_files;
  v_member  uuid;
  v_job     uuid;
begin
  select project_id into v_project from public.submissions where id = p_submission_id;
  if v_project is null or not public.is_member(v_project) then
    raise exception 'Submission not found, or you no longer have access.' using errcode = '42501';
  end if;

  select * into v_file from public.media_files where submission_id = p_submission_id for update;
  if not found then
    raise exception 'This submission has no file.' using errcode = 'P0002';
  end if;
  if v_file.original_deleted_at is not null then
    raise exception 'The original file was deleted, so it can''t be reprocessed.' using errcode = '55000';
  end if;
  if not public.needs_conversion(v_file.kind, v_file.original_mime, v_file.original_key) then
    raise exception 'This file is shown as it was uploaded, so there is nothing to reprocess.' using errcode = '22023';
  end if;
  -- Still uploading: the first conversion hasn't started yet.
  if exists (select 1 from public.processing_jobs
             where media_file_id = v_file.id and status = 'awaiting_upload') then
    return null;
  end if;

  v_member := public.my_member_id(v_project);

  insert into public.processing_jobs (media_file_id, requested_by, mode, status)
  values (v_file.id, v_member, 'safe', 'queued')
  on conflict (media_file_id) where status in ('awaiting_upload', 'queued', 'running') do nothing
  returning id into v_job;

  if v_job is not null then
    update public.media_files set processing_status = 'pending' where id = v_file.id;
  end if;
  return v_job;
end;
$$;

revoke execute on function public.request_reprocess(uuid) from public, anon;
grant execute on function public.request_reprocess(uuid) to authenticated;

-- Originals the project's retention setting no longer keeps:
--   after_conversion     the last successful conversion finished more than
--                        retention_grace_days ago
--   until_results_sent   a results email for this act was sent
--   forever              never
-- Only files with their own converted copy (converted_key differs from
-- original_key: text and ordinary images are shown from the original itself),
-- and none with a job still open.
-- Marks them deleted (which disables Reprocess) and returns what to remove
-- from R2. If that fails, sweep-jobs calls restore_original().
create function public.claim_expired_originals(p_limit int default 100)
returns table (media_file_id uuid, original_key text)
language sql
security definer
set search_path = ''
as $$
  with due as (
    select f.id
    from public.media_files f
    join public.submissions s on s.id = f.submission_id
    join public.projects p on p.id = s.project_id
    where f.original_deleted_at is null
      and f.processing_status = 'ready'
      and f.converted_key is not null
      and f.converted_key <> f.original_key
      and not exists (
        select 1 from public.processing_jobs j
        where j.media_file_id = f.id and j.status in ('awaiting_upload', 'queued', 'running'))
      and case p.retention_policy
        when 'after_conversion' then
          (select max(j.finished_at) from public.processing_jobs j
           where j.media_file_id = f.id and j.status = 'done')
            <= now() - make_interval(days => p.retention_grace_days)
        when 'until_results_sent' then exists (
          select 1 from public.email_log l
          where l.submission_id = s.id and l.kind = 'results' and l.delivery_status = 'sent')
        else false
      end
    order by f.id
    limit p_limit
    for update of f skip locked
  )
  update public.media_files f
     set original_deleted_at = now()
    from due
   where f.id = due.id
  returning f.id, f.original_key;
$$;

create function public.restore_original(p_media_file_id uuid) returns void
language sql
security definer
set search_path = ''
as $$
  update public.media_files set original_deleted_at = null where id = p_media_file_id;
$$;

revoke execute on function public.claim_expired_originals(int) from public, anon, authenticated;
revoke execute on function public.restore_original(uuid) from public, anon, authenticated;
grant execute on function public.claim_expired_originals(int) to service_role;
grant execute on function public.restore_original(uuid) to service_role;
