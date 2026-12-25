# ReachFlow Phase 11 — Email automation and follow-up workflows

## Implementation

Open **Automation** at `/app/automation`. The dashboard links to the existing campaign follow-up controls under `?view=rules`. The workflow list shows status, audience size, email count, start time, timezone and send limit. Select a workflow to manage it and inspect recipient history.

- The responsive canvas starts with manual enrolment. Add an email from the Phase 10 gallery, customise its subject, add a delay or branch, move steps and remove steps. Saving resolves template IDs and revisions in the workspace and snapshots the approved HTML into existing follow-up rules. Saved emails have sandboxed desktop and mobile previews. Later template edits leave active content intact.
- Branches check opens, clicks, company or an exact tag. Yes continues to the next step. No skips a configurable number of subsequent steps and can end the run. Only forward moves are possible. Engagement checks use recorded events for this recipient in this workflow at evaluation time. Include a delay before an engagement check to allow time for events to arrive.
- Save and edit drafts, copy a workflow into a new draft, activate now or schedule, pause, resume, cancel and inspect completed runs. Copying clears audience, consent and start time. Live definitions are frozen to preserve delivery history. A new draft is required for content changes after activation.
- Local start times use the selected IANA timezone. The server resolves them to a UTC instant and rejects ambiguous or nonexistent local minutes. A future start shows as scheduled in the list. Delays are elapsed minutes measured from the previous accepted send or scheduled wake. Pause blocks new admissions. Elapsed time continues during a pause.
- Execution details show consent time, withdrawal, current step, decision and wait history, due time, durable job states, attempt counts, send timestamps and redacted failure codes. Refresh to see worker changes. Workflow completion indicates every enrolment has a terminal outcome. Review the individual outcomes for failures and suppressions.

## Storage, scheduling and delivery

The additive `workflows` migration extends Campaign and CampaignRecipient and indexes due work by workspace and next check. It stores workflow settings, ordered steps, recipient cursors, consent and withdrawal timestamps, next checks, outcomes and execution history. Existing rows default to ordinary campaigns. The migration was applied only to disposable test databases. The target PostgreSQL database needs the migration before this version runs.

The existing authenticated follow-up cron advances eligible workspace recipients, then uses the existing database outbox and leased processor. Legacy follow-up scheduling and campaign reconciliation exclude workflow definitions. A campaign row lock serialises lifecycle actions and cursor advancement. The cursor, trail and job insert commit together. The existing unique workspace, recipient and step key prevents duplicate intents. Each email waits for the previous email's accepted outcome. Durable claims, lease fencing, attempt records and uncertain-outcome handling remain in the worker. An ambiguous provider response stops further steps for investigation.

The worker reuses the SMTP and AWS SES adapters, existing credentials, personalisation, tracking, unsubscribe links and suppression checks. Workflow content uses saved templates with AI rewriting disabled. Claiming reserves capacity under the campaign lock. The rolling 24-hour cap includes outstanding claims and recent provider admissions, including ambiguous attempts. Excess jobs are deferred without spending a retry. Provider quotas must be accounted for across other campaigns and workflows using the same sender.

## Permissions and consent

The existing authenticated management route accepts workflow commands at `POST /api/manage/automation`. Origin, content type, body limits and rate checks come from the existing management boundary. The server resolves workspace identity and rechecks campaign sending permission. Ownership checks cover workflow, sender, template, contact and recipient references. Revisions protect against stale edits. Ordinary campaign transitions, direct job enqueue and legacy rule switches reject workflow mutations.

Activation requires explicit live confirmation, an attestation of documented opt-in for every saved address, a functioning sender, recent worker heartbeat, tracking configuration, complete personalisation and an eligible audience. Enrolment stores the confirmed address and time. Management actions and per-recipient withdrawals use audit records. An enrolment withdrawal stops that workflow. Workspace unsubscribe, complaint, bounce and manual suppression stop affected enrolments across workflows. The admission transaction rechecks eligibility after locking and before provider handoff. Replies, archived contacts and changed addresses also stop future sends.

## Validation

I reviewed AGENTS.md, project reports, installed Next.js guidance, the existing schema and migrations, and the automation, delivery and suppression paths before editing. The Phase 8–10 baseline passed ESLint, TypeScript, 31 unit tests, 53 PostgreSQL tests, 120 authenticated HTTP/rendering checks and eight operator checks before Phase 11 changes.

| Final check | Result |
| --- | --- |
| ESLint with zero warnings allowed | Passed |
| TypeScript without emit | Passed |
| Production build including Prisma generation | Passed, 34 static pages |
| Node unit and security tests | 31 passed |
| Isolated PostgreSQL suite | 62 passed |
| Authenticated HTTP and rendering checks | 130 passed |
| Operator dashboard HTTP checks | 8 passed |
| Five migrations, repeat application, migration status, drift check and two offline seed passes | Passed |
| Git whitespace check on tracked changes | Passed with existing line-ending notices |

Nine new database tests cover timezone conversion including daylight saving gaps and overlaps, future starts, tenant boundaries, revisions, consent, suppression, simultaneous scheduler ticks, mock delivery, replay, waits, both branch outcomes, completion, lease fencing, pause and resume, cancellation, withdrawal, concurrent capacity reservations and uncertain provider outcomes. HTTP checks exercise the dashboard, earlier rule view, builder, draft creation and editing, stale revisions, invalid timezones, missing confirmation and origin enforcement. An early test found an execution-history character incompatible with the test database encoding. History now uses ASCII separators.

Validation used isolated loopback PostgreSQL, fictional contacts, injected providers and offline capture. No real mail was sent. Credentials were preserved. No deployment, commit or push was performed.

## Remaining limitations

- An authenticated recurring worker must be running for execution. This phase did not enable a schedule. Each pass considers up to 50 due enrolments per workspace and retains the existing 20-job drain. Cron frequency, backlog and provider latency affect actual send times.
- The builder supports at most 20 steps including 10 email actions, delays of 1 minute to 30 days, 250 recipients, the first 1,000 active contacts in the picker and a per-workflow limit of 1–500 attempts per rolling day. Enrolment is a fixed audience. List-change triggers and continuous enrolment are future work.
- Consent is an authorised user's attestation backed by their external records. The workflow does not collect independent double opt-in evidence. Follow-up decisions depend on observed reply, open and click events. Tracking protection, automated link checks and late event ingestion can affect branches.
- Cancellation, pause and withdrawal cannot recall an email already admitted to the provider. Uncertain results require manual reconciliation. Live SES, SMTP, inbox and scheduler behaviour, interactive browser use and visual checks at different viewport sizes remain unverified.
