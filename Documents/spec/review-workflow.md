# Review Workflow

## Assignment
- Automatic assignment is the main way. It runs **once at the submission deadline** (pg_cron checks every 5 minutes; moving the deadline later lets it run again), and managers also have an **"Assign current submissions"** button.
- Each submission goes to the **N eligible reviewers with the fewest current assignments**.
- **Conflict check:** a reviewer whose email matches any participant email on a submission is never assigned to it.
- Re-running only fills in missing assignments. Existing assignments and votes are never reshuffled.
- Managers change an act's reviewers under **Change Reviewers** on its submission page, until it has a final status:
  - **Swap** one reviewer for another (e.g. a conflict the emails don't catch), or **Add Reviewer** (e.g. the act is short). Only reviewers in the rotation, and not participants, can be put on.
  - The panel shows how many reviewers count against the target ("1 of 2"); someone who left the team without voting doesn't count.
  - A swapped-off reviewer's vote stops counting but is logged. Swapping them back restores it. Automatic assignment never puts them back by itself.
  - An act waiting on a manager goes back to In Review for the new reviewer's vote.
- When a member leaves the rotation (e.g. a manager turns off Review Acts) or is removed from the team, their acts that still need their vote go to the next eligible reviewer, or are left short if no one is free. Votes they already cast stay.

## Reviewing
- **Reviewing and deciding are separate.** Owners and co-managers decide on the decision page. They review only if they turn on **Review Acts** for themselves in Team settings, which puts them in the rotation; their vote then counts as one reviewer's Like any reviewer, they see other votes on an act only after voting on it.
- **Queue mode** shows the next assigned submission without a vote. **List mode** sorts and filters by status, tag, voted/not voted and duration.
- The detail view shows the player, act title, description, stage & equipment needs, participant **names** (no emails), duration and tags.
- Each reviewer gives:
  - a vote: Selected / Waitlisted / Not Selected, or Maybe
  - a 1–5 score (required if the project setting is on)
  - notes (optional)
  - tags from the project's shared tag pool, or a new tag they create while reviewing
- Tags are stored per reviewer, and the submission shows the **combined, de-duplicated** set. A reviewer can't add a tag another reviewer already put on the submission, and can only remove their own.
- **Shared tag pool:** any team member can add a tag (`add_tag`); names are case-insensitive, so an existing name is reused. Each tag records who added it (`created_by`). Only managers delete tags, which removes them from every submission. When the author leaves the team, the tag stays and shows them as having left.

## Statuses
Submitted → In Review → **Pending Decision** → **Selected / Waitlisted / Not Selected**

- Store fixed codes (`submitted`, `in_review`, `pending_decision`, `selected`, `waitlisted`, `not_selected`) and show labels in the UI.
- With the default decision rule, any disagreement or Maybe moves the submission to Pending Decision. With the majority rule, a majority decides.
- Only managers set the final status. They can change it at any time, e.g. when the show length changes. Changes after results are sent are flagged for follow-up emails.
- **Decision log:** every status change is a new row (who, when, from → to, reason). Never overwrite history.
- **Time budget:** show the total duration of selected acts against the target show length (e.g. "84 / 90 min").

## Deleting a Submission
- Managers delete spam, duplicates and withdrawn acts from the Submissions list (trash icon on each row), after a confirmation that says what will be lost: votes and notes, removal from reviewers' lists, and the final status if it has one.
- Deleting is permanent and removes everything about the act: participants and their emails, answers, the file (in R2 too), assignments, votes, tags and its decision log. Tags themselves stay in the project's pool.
- Reviewers' queues and vote counts update on their own; reviewers aren't reassigned to make up for it.
- **Blocked once results were emailed** for the act (any email log row), so the email log stays complete. Change its status instead. Also blocked while results are being sent.
- A file still uploading or converting can reach R2 after the delete; the converter removes its own output when it finds the job gone. An upload that finishes after the delete stays in R2 as an orphan.
