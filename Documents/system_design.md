# ChooseTogether System Design

## Architecture

```mermaid
flowchart LR
    subgraph Clients
        P["Performer<br/>(public form)"]
        T["Team member<br/>(owner, co-manager, reviewer, viewer)"]
    end

    FE["React + TS app<br/>(GitHub Pages)"]

    subgraph Supabase
        AUTH["Auth<br/>(magic links)"]
        DB[("Postgres<br/>+ RLS")]
        EF["Edge Functions<br/>submit · upload · media-url · reprocess<br/>invite-member · request-project · decide-project-request<br/>send-results · delete-submission · delete-project"]
        SWEEP["sweep-jobs<br/>(Edge Function)"]
        CRON["pg_cron, every 5 min<br/>(assign at deadline, call sweep)"]
    end

    R2[("Cloudflare R2<br/>originals/ · converted/")]
    W["AWS Lambda<br/>(ffmpeg converter)"]
    MAIL["Resend<br/>(email)"]
    AI["AI API<br/>(stretch, not built)"]
    TS["Turnstile<br/>(bot check)"]

    P --> FE
    T --> FE
    FE -- "sign in" --> AUTH
    FE -- "reads/writes (RLS)" --> DB
    FE -- "privileged actions" --> EF
    FE -- "upload/play via signed URLs" --> R2
    FE -. "bot check" .-> TS
    EF --> DB
    EF -- "sign URLs" --> R2
    EF --> MAIL
    EF --> AI
    EF -. "verify" .-> TS
    EF -- "invoke async (job id)" --> W
    CRON -- "assign_project()" --> DB
    CRON -- "pg_net + Vault secret" --> SWEEP
    SWEEP -. "re-invoke stuck jobs" .-> W
    SWEEP -- "delete expired originals" --> R2
    W -- "claim job, update status" --> DB
    W -- "download original / upload MP4" --> R2
```

## Main flows

### Submitting (public)

```mermaid
sequenceDiagram
    actor P as Performer
    participant FE as React app
    participant EF as Edge Function
    participant DB as Postgres
    participant R2 as R2
    participant W as Lambda

    P->>FE: Fill form, pick file
    FE->>FE: Validate fields, participants, duration
    FE->>EF: submit (form data + Turnstile token)
    EF->>EF: Verify Turnstile, deadline, rules
    EF->>DB: Insert submission, participants, media_file, job (one transaction)
    EF-->>FE: Signed upload URL
    FE->>R2: Upload original directly
    FE->>EF: Upload complete
    EF->>DB: Mark job queued
    EF-)W: Invoke async (job id)
    W->>DB: Claim job (queued → running, with lease)
    W->>R2: Download original, upload converted MP4
    W->>DB: Set ready + duration
```

### Requesting a project
1. The site is public, so anyone can sign in, but a new project needs approval. A signed-in user fills in the request (name, link, deadline, project type and setup answers). `request-project` saves it and emails the site admin.
2. The admin approves or denies it in the app (`decide-project-request`). Approving creates the project with the requester as owner and the type's default settings and email templates. The requester is emailed either way.

### Inviting and signing in
1. A manager adds an email and role. The `invite-member` Edge Function inserts the `project_members` row and has Supabase Auth email a magic link.
2. The member clicks the link and gets a Supabase session, with no password.
3. RLS matches the session's email to `project_members` rows to decide access. A revoked row (`revoked_at`) is denied even with a valid session.

### Reviewing
1. The team member opens the app and is signed in through Supabase Auth.
2. RLS returns only their project's data, with participant emails hidden from non-managers.
3. For playback, an Edge Function returns a **short-lived signed URL** for the converted file. Videos are never public.
4. Votes and tags are written directly to Postgres under RLS. A trigger recomputes the submission status under the decision rule and writes the decision log.

### Assigning reviewers
1. At the submission deadline, the pg_cron job runs `assign_project()` once (moving the deadline later lets it run again). Managers can also run it from the Submissions list (Assign Current Submissions).
2. Each act goes to the eligible reviewers with the fewest assignments, skipping anyone whose email matches a participant's. Re-running only fills gaps.
3. Managers swap or add reviewers on an act. A reviewer who leaves the rotation or the team hands their unvoted acts to the next free reviewer. Every change is logged in `reviewer_changes` with any vote it removed.

### Deciding and sending results
1. Agreeing reviewers set the final status automatically; anything else goes to Pending Decision for a manager. Managers can change any status later, and every change is logged.
2. When every act has a final status, a manager clicks Send on Results. `send-results` takes a per-project send lock, fills each status's template, sends through Resend and writes one `email_log` row per recipient (sent or failed).
3. If a status changes after its email went out, the act is flagged for a follow-up (worked out from the email log), and the manager sends it the same way.

### Reprocess, retention and deleting
- **Reprocess:** a team member can rerun a failed or broken conversion (`reprocess` queues a safe-mode job) while the original still exists.
- **Retention:** the 5-minute sweep deletes originals the project's setting no longer keeps (default: once that act's results were emailed), but only when a converted copy exists and no job is open. It marks the file first, which turns Reprocess off, and undoes the mark if R2 refuses.
- **Deleting:** managers delete a submission (`delete-submission`) and the owner deletes a project (`delete-project`). The database function checks access and returns the R2 keys, the rows cascade, then the function deletes the files. An act whose results were emailed can't be deleted, so the email log stays complete.

## Frontend hosting (GitHub Pages)
- The React app is built by Vite and deployed by a **GitHub Actions workflow** on every push to `main`. The site is served at the custom domain `https://choosetogether.app/` (`www.choosetogether.app` and the old `github.io/ChooseTogether/` address redirect to it).
- **Routing:** Pages is static and can't serve deep links like `/project/123/review` on refresh, so the app uses a **hash router** (`/#/project/123/review`).
- **Base path:** `vite.config.ts` sets `base: '/'` because the custom domain serves the app from the root.
- **Auth redirects:** `https://choosetogether.app/` (and `localhost` for development) must be in Supabase Auth's allowed redirect URLs, so magic links return to the app.
- **Config:** only the Supabase URL and anon key are built into the site. They're public by design, and RLS protects the data. All other keys stay in Edge Functions and Lambda.
- Videos stream from R2, not Pages, so Pages bandwidth limits aren't a concern.

## Security boundaries
| Zone | Who | Can do |
|---|---|---|
| Public | Anyone with the form link | Submit only, through an Edge Function that checks Turnstile, the deadline and the rules. No direct table access. |
| Signed in, no project | Anyone with a magic link | Request a project. Site admins (a table only the database reads) approve requests. |
| Team | Signed-in members | RLS-scoped reads/writes for their own projects. Role checks for manager actions. Emails hidden from non-managers. |
| Server-only | Edge Functions, Lambda | Service-role DB key, R2 keys, Resend key, AI key, AWS invoke credentials (scoped to invoking only this function). Never sent to the browser. Every function a signed-in user calls checks their token and role first. Some then run as that user, so RLS still applies (media-url, reprocess, deletes); others need the service role for things users can't do directly (sending email, Auth invites, public submit, the sweep). |
| Scheduled | pg_cron, sweep-jobs | The sweep is called with a shared secret kept in Supabase Vault, not with a user's token. |
| Storage | R2 | Private bucket. All access goes through short-lived signed URLs. |

## Scaling and performance
- **Database load is tiny**: 300 submissions and about 10 reviewers. Add indexes on the foreign keys plus `(project_id, status)`.
- **Video conversion is the heavy part, and Lambda handles it by scaling out.**
  - Each upload gets its own Lambda invocation, so conversions run **in parallel and continuously** as submissions arrive. A last-minute rush of 50 videos converts at the same time instead of one after another.
  - Settings: x264 at CRF 20 with 3 GB memory (more CPU) and the 15-minute limit. The preset is picked from the video's estimated work (length × pixels per second), so short videos get a slower, better preset and long or unknown-length ones a faster one that still finishes. A 3:53 phone video that timed out with `medium` converts in about 6 minutes with `veryfast`.
  - Lambda's account concurrency limit can be lowered on purpose to cap cost.
- Uploads go straight to R2, so large files never load the app's server.

## Concurrency
- **Claiming jobs:** a Lambda claims its job with a conditional update (`UPDATE … SET status='running', lease_until=… WHERE id=? AND status='queued'`). If AWS retries or delivers an invocation twice, only one copy wins and the other exits. A partial unique index allows only one open job per file.
- **Stuck jobs:** a job `running` past its lease (e.g. 20 minutes) is requeued and re-invoked by the pg_cron sweep, so a crashed or timed-out run doesn't block it forever. After a few attempts it's marked `failed`.
- **Assignment:** locks the project row and runs in one transaction with `UNIQUE(submission_id, member_id)`, so a double-click or cron overlap can't double-assign. Manual reviewer changes take the same locks, in the same order as a vote (assignment, then submission), so they can't interleave or deadlock.
- **Decisions:** `set_submission_status` takes an optional expected status. If another manager changed it first, the second one gets an error instead of overwriting it. Every change is logged either way.
- **Sending results:** `results_sending_until` is a per-project lock (10 minutes), so two managers can't send at once, and deleting an act or project is refused until sending finishes.
- **Reprocess vs. retention:** both lock the `media_files` row, so an original is never deleted while a Reprocess job is open, and a deleted original can't be reprocessed.

## Failover and reliability
- R2 and Supabase are managed services, so there are no servers to fail over.
- **Free Supabase projects pause after about a week of inactivity**, and the free tier has limited backups. Two things keep the project active: the 5-minute pg_cron sweep calls an Edge Function through the public API, and a daily **GitHub Actions keep-alive workflow** (`keep-alive.yml`) reads one row through the REST API with the anon key, from outside Supabase. GitHub turns off scheduled workflows after 60 days without repo activity, so re-enable it in the Actions tab if that happens. Run a scheduled `pg_dump` backup during the show period.
- If Lambda invocation fails, submissions still succeed and wait as `queued`, and the sweep retries them.
- Emails are logged with the provider's message ID, so failed sends can be found and retried.

## Costs (approximate; check current free tiers)
| Service | Expected cost |
|---|---|
| Supabase (DB, Auth, Edge Functions) | Free tier |
| Frontend hosting (GitHub Pages) | Free (public repo; ~1 GB site, ~100 GB/month soft bandwidth) |
| Cloudflare R2 | ~10 GB free. 150+ GB with originals is about $2–3/month during the show, less after retention cleanup |
| Resend | Free tier (daily limit; ~300–900 emails could take more than one day) |
| Turnstile | Free |
| AWS Lambda | Possibly within the always-free allowance (~400k GB-s/month). Estimate ~450k–600k GB-s for 300 videos, so maybe a couple of dollars over. Outbound data (~60–90 GB) fits AWS's 100 GB/month free. Check the current free-tier terms for your account. |
| AI API (stretch) | Cents per suggestion run |

## New technologies (flagged per AGENTS.md)
Supabase (Auth, RLS, Edge Functions on Deno, pg_cron, pg_net, Vault), Cloudflare R2 + signed URLs, ffmpeg, AWS Lambda with an ffmpeg layer or container image, Resend, Cloudflare Turnstile, Vite, GitHub Pages + GitHub Actions (deploy and daily keep-alive workflows).
