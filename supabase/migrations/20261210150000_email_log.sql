-- Sending results and the email log (spec/results-and-email.md).
--
-- The send-results Edge Function does the sending (the email API key stays
-- server-side). This migration gives it:
--   - email_log: one row per email attempted, with the outcome
--   - begin_results_send() / end_results_send(): permission and readiness
--     checks, and a lock so two managers can't send at once
--   - results_email_status(): per-act counts for the Results page
--
-- Sending can stop part way (e.g. the email service's daily limit). Running
-- it again sends only to recipients who don't have a sent email yet.

create type email_kind as enum ('results', 'follow_up');

create table email_log (
  id                  uuid primary key default gen_random_uuid(),
  submission_id       uuid not null references submissions(id) on delete cascade,
  kind                email_kind not null default 'results',
  recipient_email     extensions.citext not null,
  -- The final status the email was about.
  status_sent         submission_status not null
                        check (status_sent in ('selected', 'waitlisted', 'not_selected')),
  subject             text not null,
  body                text not null,
  sent_by             uuid references project_members(id) on delete set null,
  sent_at             timestamptz not null default now(),
  -- The email service's id, for matching delivery updates later.
  provider_message_id text,
  -- sent = accepted by the email service; failed = it refused (see error).
  -- Later delivery updates (delivered, bounced) can be added here.
  delivery_status     text not null check (delivery_status in ('sent', 'failed')),
  error               text
);

create index email_log_submission_id_idx on email_log (submission_id, sent_at);

-- Recipients are participant emails, so only managers can read the log.
-- Rows are written only by the Edge Function (service role).
alter table email_log enable row level security;

create policy "managers read email log" on email_log
  for select to authenticated
  using (exists (
    select 1 from public.submissions s
    where s.id = email_log.submission_id and public.is_manager(s.project_id)
  ));

revoke insert, update, delete on email_log from anon, authenticated;

-- While a send is running. Cleared when it ends; a crashed send's lock
-- expires on its own after 10 minutes.
alter table projects add column results_sending_until timestamptz;

-- Called by send-results as the signed-in manager (their token, RLS on), so
-- is_manager() decides access. Checks every act has a final status, then
-- takes the send lock. Returns the caller's member id (for email_log.sent_by).
create function public.begin_results_send(p_project_id uuid) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_open  int;
  v_total int;
begin
  if not public.is_manager(p_project_id) then
    raise exception 'Only the owner and co-managers can send results' using errcode = '42501';
  end if;

  select count(*), count(*) filter (where not public.is_final_status(status))
    into v_total, v_open
  from public.submissions where project_id = p_project_id;

  if v_total = 0 then
    raise exception 'There are no acts to send results for';
  end if;
  if v_open > 0 then
    raise exception '% % not decided yet', v_open, case when v_open = 1 then 'act is' else 'acts are' end;
  end if;

  update public.projects
  set results_sending_until = now() + interval '10 minutes'
  where id = p_project_id
    and (results_sending_until is null or results_sending_until < now());
  if not found then
    raise exception 'Results are already being sent. Try again in a few minutes.';
  end if;

  return public.my_member_id(p_project_id);
end;
$$;

revoke execute on function public.begin_results_send(uuid) from public, anon;
grant execute on function public.begin_results_send(uuid) to authenticated;

-- Called by send-results (service role) when it's done. Releases the lock,
-- and marks results as sent once any email has gone out.
create function public.end_results_send(p_project_id uuid, p_any_sent boolean) returns void
language sql
security definer
set search_path = ''
as $$
  update public.projects
  set results_sending_until = null,
      results_sent_at = case when p_any_sent then coalesce(results_sent_at, now()) else results_sent_at end
  where id = p_project_id;
$$;

revoke execute on function public.end_results_send(uuid, boolean) from public, anon, authenticated;
grant execute on function public.end_results_send(uuid, boolean) to service_role;

-- Per act: how many people should get its result email (distinct participant
-- emails), how many have one sent, and how many have only failed attempts.
-- Frontend: supabase.rpc('results_email_status', { p_project_id })
create function public.results_email_status(p_project_id uuid)
returns table (submission_id uuid, recipients int, sent int, failed int)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_manager(p_project_id) then
    raise exception 'Only managers can see who was emailed' using errcode = '42501';
  end if;

  return query
  with r as (
    select distinct pt.submission_id, lower(pe.email::text) as email
    from public.submissions s
    join public.participants pt on pt.submission_id = s.id
    join public.participant_emails pe on pe.participant_id = pt.id
    where s.project_id = p_project_id
  ), outcome as (
    select r.submission_id, r.email,
           bool_or(l.delivery_status = 'sent') as any_sent,
           bool_or(l.delivery_status = 'failed') as any_failed
    from r
    left join public.email_log l
      on l.submission_id = r.submission_id and l.kind = 'results'
     and lower(l.recipient_email::text) = r.email
    group by r.submission_id, r.email
  )
  select o.submission_id,
         count(*)::int,
         count(*) filter (where o.any_sent)::int,
         count(*) filter (where o.any_failed and not coalesce(o.any_sent, false))::int
  from outcome o
  group by o.submission_id;
end;
$$;

revoke execute on function public.results_email_status(uuid) from public, anon;
grant execute on function public.results_email_status(uuid) to authenticated;
