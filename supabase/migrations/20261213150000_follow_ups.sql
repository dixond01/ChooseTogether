-- Follow-ups (spec/results-and-email.md): when an act's final status changes
-- after its result was emailed, it's flagged, and a manager can send a
-- follow-up email with the new result.
--
-- The flag isn't stored: an act needs a follow-up when someone's latest sent
-- email about it (result or follow-up) names a different status than the
-- act has now. Changing it back clears the flag; sending a follow-up clears
-- it for that person. The send-results Edge Function does the sending.

-- Per recipient who needs a follow-up: the act, their address, the status
-- their last email named, and the act's status now. An act that was reopened
-- (no final status) is listed too, but can't be sent until it's decided.
-- Frontend: supabase.rpc('follow_ups_needed', { p_project_id })
create function public.follow_ups_needed(p_project_id uuid)
returns table (submission_id uuid, recipient_email text, status_sent submission_status, status_now submission_status)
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
  with latest as (
    select distinct on (l.submission_id, lower(l.recipient_email::text))
           l.submission_id, lower(l.recipient_email::text) as email, l.status_sent
    from public.email_log l
    join public.submissions s on s.id = l.submission_id
    where s.project_id = p_project_id and l.delivery_status = 'sent'
    order by l.submission_id, lower(l.recipient_email::text), l.sent_at desc
  )
  select x.submission_id, x.email, x.status_sent, s.status
  from latest x
  join public.submissions s on s.id = x.submission_id
  where s.status <> x.status_sent
  order by x.submission_id, x.email;
end;
$$;

revoke execute on function public.follow_ups_needed(uuid) from public, anon;
grant execute on function public.follow_ups_needed(uuid) to authenticated;

-- Called by send-results as the signed-in manager before sending follow-ups.
-- Unlike begin_results_send, other acts may still be undecided. Takes the
-- same send lock and returns the caller's member id. end_results_send
-- releases it.
create function public.begin_follow_up_send(p_project_id uuid) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_manager(p_project_id) then
    raise exception 'Only the owner and co-managers can send follow-ups' using errcode = '42501';
  end if;

  update public.projects
  set results_sending_until = now() + interval '10 minutes'
  where id = p_project_id
    and (results_sending_until is null or results_sending_until < now());
  if not found then
    raise exception 'Emails are already being sent. Try again in a few minutes.';
  end if;

  return public.my_member_id(p_project_id);
end;
$$;

revoke execute on function public.begin_follow_up_send(uuid) from public, anon;
grant execute on function public.begin_follow_up_send(uuid) to authenticated;
