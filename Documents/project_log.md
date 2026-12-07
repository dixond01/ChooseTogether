# Project Log
|**Date**|**Hr:Min**|**Summary**|
|---|---|---|
|11/19|4:00|Initial design|
|11/20|1:15|Project setup: Supabase, Vite React + TS app, R2 bucket, repo structure, GitHub Pages deploy|
|11/20|3:00|Database schema: People & Projects and Intake tables, RLS policies, local Supabase, pgTAP tests|
|11/24|0:30|Fixed delete cascade, all 59 tests passing, pushed schema to live Supabase, generated TS types|
|11/24|3:00|Owner magic-link sign-in, project list/create and settings screens; new visual design (fonts, plum palette, logo)|
|11/25|2:00|Team invites (invite Edge Function, Team settings), Resend email, custom domain choosetogether.app, admin approval for new projects|
|11/25|1:00|Flexible submission forms (custom fields, field labels, accepted file types), public submission form UI with validation and duration check, settings regrouped (Form Fields, Tags, Show toggle)|
|11/25|1:00|Submit and upload Edge Functions (one-transaction save, signed R2 uploads, Turnstile spam check), upload progress and retry on the public form, R2/Turnstile live setup and deploy|
|11/27|1:00|ffmpeg conversion worker on AWS Lambda (Docker image via SAM): job claiming with leases, video/audio/HEIC conversion, safe mode for Reprocess, upload function invokes it; tests in the Lambda image and pgTAP; deployed and verified with a live upload|
|11/27|0:40|pg_cron sweep for stuck conversion jobs: sweep-jobs Edge Function called every 5 minutes via pg_net with a Vault secret, requeues expired leases and fails after 3 attempts, re-invokes lost queued jobs; pgTAP tests|
|12/2|1:15|Reviewed classmates' presentations|
|12/2–12/4|3:00|Intake testing with real files from several browsers and phones (iPhone and Android): iPhone photo picker wait note and "Choose One File" label; converter timeout fix (3:53 video timed out with x264 medium, now converts in 6¼ min with veryfast; preset picked from estimated run time so long or unknown-length videos finish); source format logging; checked email privacy, server validation and 5 GB limit, files that need no conversion link to their originals; 5-minute max length set|
|12/4|1:00|Collaborated with a classmate|
|12/4|2:00|Review schema (assignments, votes, tags, decision log, RLS) and auto-assignment with conflict check; review list, queue and detail pages with voting, scores and tags, refined in a design review; media-url playback function|
|12/4|4:00|Decision rule and decision log; redesigned Overview, Results and manager decision pages; shared tag pool; deployed live|
|12/5|5:00|Final Cleanups, Demo Testing, Demo Recording|
|12/6|2:00|Demo to real users, add review by category feature|
