# Projects and Settings

Each project has its own team, tags, form and settings. Managers can edit the settings (see `roles-and-auth.md`).

## Creating a project

New Project is step by step: **Project Type → Basics → Team → Submission Form → Reviewing → Files → Show** (Show only for shows). Picking a type fills in that type's preset, and every later step shows those values ready to change. Once the basics are filled in, the owner can create the project from any step. Switching type after changing settings asks first, because it replaces them with the new type's preset.

| Type (`project_type`) | Preset |
|---|---|
| Show (`show`) | Labels Act Title / Act Description / Performer(s) / Audition Video; video only, 5 min max; scoring on; 90 min target show; a "Stage & Equipment Needs" paragraph field; tags Solo, Group, Music, Singing, Humor. |
| Contest (`contest`) | Labels Entry Title / Entrant(s) / Entry; all file kinds; 3 reviewers; majority decides; scoring on. |
| Applications (`applications`) | Labels Application Title / About You / Applicant(s) / Supporting Document; 1 participant; file optional (image or document); scoring on. |
| Custom (`other`) | The defaults in the table below. |

Everything chosen is sent as one settings object: `create_project(..., p_settings)` for site admins, or saved on the project request and applied when an admin approves it. The database checks a request's settings when it's sent, so approval can't fail on a bad setting. Email templates start from the type's defaults (see `results-and-email.md`). The Team step's emails and roles go in the settings object as `invites`; the members are added when the project is created, and their sign-in links are sent right away for an admin or when the request is approved (see `roles-and-auth.md`).

| Setting | Default / example | Notes |
|---|---|---|
| Submission deadline (`submissions_close_at`) | required | The form closes after it, and managers can extend it. Auto-assignment runs at the deadline. |
| Max participants | null = no limit | Counts every participant on a submission. |
| Max duration (video/audio) | e.g. 300 s | Checked in the browser before upload. There is no max file size. Only shown when video or audio is accepted. |
| Form labels | Title, Description, Participant / Participants, File | Labels for the core form fields (e.g. "Act Title", "Authors"). UI text only. |
| File | **required**; accepts video, audio, image, text | `file_requirement` (`required`, `optional`, `none`) and `accepted_kinds` (at least one). |
| Form fields | none | Custom fields added per project. See `submission-form.md`. |
| Reviewers per submission (N) | 2 | |
| Decision rule | **any disagreement → owner** | Alternative: majority decides. |
| Score required | per project (on for the talent show) | A 1–5 score with each vote. |
| Tags | shared pool | e.g. solo, group, music, singing, humor. Managers and reviewers add tags; only managers delete them (removing them from every submission). |
| Original-file retention | **keep until results are sent** | Other options: delete after conversion (optional grace period in days), or keep forever. Warn in the settings screen that deleting originals disables Reprocess. |
| Project type (`project_type`) | `other` | Chosen at creation and changeable in Basics. Only `show` projects see the Show section (`show_enabled` is a read-only copy of `project_type = 'show'`). |
| Target show length | e.g. 90 min | Used for the time budget and the timeline. |
| Agreement text | per project | Shown with the form's checkbox. |
| Email templates | default text for the type | One per final status. See `results-and-email.md`. |
