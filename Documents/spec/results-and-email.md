# Results and Email

## Templates
- An editable template per final status (Selected, Waitlisted, Not Selected), prefilled with default text for the project's type: shows talk about acts, contests about entries, applications about applications, and custom projects about submissions.
- Changing the project type rewords only the templates still on the old type's default text. Edited templates are kept.
- In the editor, the `{act_title}` chip shows the project's own title label (e.g. "Entry Title").
- Placeholders: `{participant_name}`, `{act_title}`, `{project_name}`, `{organizer_email}`.

## Sending
- **Emails go out only when a manager clicks Send results.** Status changes never send emails automatically.
- Send results sends everything at once.
- Recipients: every participant on the submission who has an email, de-duplicated per send.
- Send through an email service (Resend or similar) from an Edge Function so the API key stays server-side.
- Only once every act has a final status. A confirmation shows how many people get each result.
- One email per distinct address per act, greeting everyone on the act who uses that address ("Hi Ann and Ben"). Replies go to the owner.
- Sending can stop part way, e.g. at the email service's daily limit (Resend's free plan allows 100 a day). **Send Remaining** sends only to people who don't have a sent email yet. A lock stops two managers from sending at once.
- The Email column on Results shows each act's state (Sent, "1 of 2 Sent", Failed, Not Sent).

## Follow-ups
- If a final status changes after results are sent, flag the act. A manager can then send it a follow-up email.
- The flag is derived, not stored: someone needs a follow-up when their latest sent email about the act names a different status than it has now. Changing back clears it.
- A follow-up uses the template for the new status, with "Update:" before the subject and a line after the greeting saying it replaces the earlier email.
- Send one act's follow-up from its decision page, or all of them from Results (**Send Follow-Ups**). Reopened acts wait until they're decided again.

## Email log
- Every email attempted is a row: submission, recipient, status emailed, subject and body as sent, sent at, sent by, the service's message id, outcome (sent or failed) and any error.
- Managers see it under **Email Log** on the Results page.
