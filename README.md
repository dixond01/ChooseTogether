# ChooseTogether
## Project Summary
ChooseTogether streamlines crowd submission flow for a variety of needs, from talent shows to photo albums to short story collections. Project managers define the rules of the project, participants send submissions in a native form, and reviewers work together to decide which submissions get accepted. ChooseTogether is a web application, available at choosetogether.app, and anyone can sign in with an email, request to create a project, and add reviewers.
## Diagrams
### Workflow
![How ChooseTogether works: Submit, Convert, Assign, Review, then reviewers agree or the owner decides, Final decision, Results emailed](Documents/images/workflow.svg)

### System Architecture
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
    EF -. "verify" .-> TS
    EF -- "invoke async (job id)" --> W
    CRON -- "assign_project()" --> DB
    CRON -- "pg_net + Vault secret" --> SWEEP
    SWEEP -. "re-invoke stuck jobs" .-> W
    SWEEP -- "delete expired originals" --> R2
    W -- "claim job, update status" --> DB
    W -- "download original / upload MP4" --> R2
```

### Submission Flow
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

### Data Model (ERD Overview)
Arrows point from the parent ("one") to the child ("many"). The full ERD with every column is in [erd.md](Documents/erd.md).

```mermaid
flowchart LR
    subgraph People["1. People & Projects"]
        auth_users --> project_members
        auth_users --> project_requests
        auth_users --> site_admins
        projects --> project_members
        projects --> tags
        projects --> project_fields
    end
    subgraph Intake["2. Intake"]
        submissions --> participants
        participants --> participant_emails
        submissions --> media_files
        media_files --> processing_jobs
        submissions --> submission_answers
    end
    subgraph Review["3. Review"]
        assignments --> votes
        submission_tags
        decision_log
        reviewer_changes
    end
    subgraph Results["4. Results"]
        email_templates
        email_log
    end
    projects --> submissions
    project_fields --> submission_answers
    submissions --> assignments
    project_members --> assignments
    submissions --> submission_tags
    tags --> submission_tags
    submissions --> decision_log
    submissions --> reviewer_changes
    projects --> email_templates
    submissions --> email_log
```

## Demo GIF
This demos the review flow.
<img width="1918" height="910" alt="ChooseTogether_Review_Demo" src="https://github.com/user-attachments/assets/be370f06-1ea7-4200-bb61-e8fdf5d366f9" />

## Key Learnings
- This project gave me an invaluable opportunity to build an application from database architecture to services to UI design. I had to figure out how each element tied in to the larger design, as well as what the data looked like in the database and R2.
- Programming with AI can help me bring my ideas to life, but I have to be careful with how I use it. I split the project into chunks and went through them one-by-one with a new context window each time, and while this strategy worked, there were sometimes disagreements between agents that could have been settled with a better AGENTS.md or more robust rules. The next time I use AI heavily, I want to establish more programming rules and a design workflow so I don't have to repeat the same commands over again, and agents will use a pattern to present me with information and decisions.
- File storage is a complicated issue, especially when files need to be displayed in the browser. Phone submissions come with incompatible file types that have to be converted by a worker, and both files need to be stored in the cloud somewhere. I originally assumed each file would be stored as bytes or text in the database, but an R2 bucket gives me more storage, and linking to the file's location in the database keeps queries fast.
- Real applications need robust testing. I tried to test the application at every stage, but I didn't have time to investigate all the edge cases, and I'm sure there are parts of the application that don't work as intended. Real applications need iterative, focused testing to root out every bug, and I regret that I didn't have the time to do this because I'm sure it would have turned out much better than it did. 
## Integration with AI
Currently, this project does not integrate with AI. I hope to build out a feature to allow projects to order their submissions based on criteria they define, such as the order of acts in a variety show. This would use AI to interact with the user to come up with a good order and present it visually. This feature has not been implemented yet, however.
## AI Role in Building
AI was my programming and ideation tool in this project. I gave it general tasks (ex. "Build the follow-up email functionality," "Emphasize the submit button"), and I made every significant design and architecture decision, tested the application, and directed the AI at every step. I often asked for recommendations from the AI and chose the best option for my vision. 
## Why This Project Interests Me
This is an application I hope will help my church activities committee as we prepare for our January variety show. We were worried about organizing, storing, and reviewing each submission, and I hope this solution solves the biggest problems.
## Technical Explanation
The frontend is a React + TypeScript app built with Vite and hosted on GitHub Pages. Supabase provides the Postgres database, magic-link sign-in, Row Level Security (RLS) and Edge Functions. Files are stored in a private Cloudflare R2 bucket, an ffmpeg worker on AWS Lambda converts videos and audio so they play in the browser, Resend sends email, and Cloudflare Turnstile blocks bots on the public form. Full details are in [system_design.md](Documents/system_design.md) and [erd.md](Documents/erd.md).

### Failover Strategy
- Every service is managed (Supabase, R2, Lambda, Resend, GitHub Pages), so there are no servers of my own to fail over.
- A submission doesn't depend on conversion. If the Lambda call fails, the submission is still saved and its conversion job waits as `queued`.
- A pg_cron job runs every 5 minutes. It requeues jobs whose Lambda crashed or timed out (their lease expired), re-invokes jobs that were never picked up, and marks a job `failed` after 3 attempts. A team member can then run Reprocess, which retries in a safer mode as long as the original file still exists.
- Free Supabase projects pause after about a week without activity. The 5-minute sweep calls an Edge Function through the public API, and a daily GitHub Actions workflow (`.github/workflows/keep-alive.yml`) also queries the REST API from outside Supabase, so the project stays awake between shows.
- Every email is logged with Resend's message ID and a sent or failed result, so failed sends can be found and sent again.

### Scaling
- The database load is small: about 300 submissions and 10 reviewers for the talent show. Foreign keys and `(project_id, status)` are indexed.
- Video conversion is the heavy part, and Lambda conversion scales it out. Each upload gets its own invocation, so a last-minute rush of 50 videos converts in parallel instead of in a line. Lambda's concurrency limit can be lowered to cap cost.
- New projects need site admin approval, which keeps storage and email costs on the free tiers under control.

### Performance
- The converter picks its ffmpeg preset from the video's estimated work (length × resolution). Short videos get a slower, higher-quality preset, and long ones a faster preset that still finishes within Lambda's 15-minute limit. A 3:53 phone video that timed out on `medium` now converts in about 6 minutes on `veryfast`.
- Converted MP4s stream directly from R2, and files that already play in browsers skip conversion and link to the original.
- The frontend is on GitHub Pages, and the database stores only file locations, not file bytes.

### Authentication
- Team members sign in with Supabase magic links, so there are no passwords to store.
- Access comes from `project_members` rows: owner, co-manager, reviewer or viewer. RLS policies match the signed-in email to those rows, so the database enforces permissions even if someone calls it directly. Revoked members are denied even with a valid session.
- Participant emails are visible only to managers, enforced by RLS rather than hidden in the UI.
- Performers never sign in. The public form goes through an Edge Function that checks Turnstile, the deadline and the form rules.
- The browser only has the Supabase URL, the anon key and the Turnstile site key. The service role, R2, AWS and Resend keys stay in Edge Functions and Lambda, and every function a signed-in user calls checks their token and role first.

### Concurrency
- **Conversion jobs:** a Lambda claims its job with a conditional update (`queued` → `running` only if still queued), so if AWS delivers an invocation twice, only one copy does the work. A partial unique index allows only one open job per file.
- **Reviewer assignment:** runs in one transaction that locks the project row, with a unique `(submission_id, member_id)` constraint, so a double-click or overlapping cron run can't assign a reviewer twice. Manual reviewer swaps take the same locks in the same order as votes, so they can't deadlock.
- **Decisions:** a status change carries the status the manager saw. If another manager changed it first, the second change is refused instead of overwriting it. Every change is written to the append-only decision log.
- **Sending results:** a 10-minute per-project lock stops two managers from sending at once, and deleting an act or project waits until sending finishes.
- **Reprocess vs. file cleanup:** both lock the file's row, so an original can't be deleted while a Reprocess job is using it.
