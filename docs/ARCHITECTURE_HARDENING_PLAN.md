# ReachFlow architecture hardening plan

Updated 2026-12-04 after Phase 4. The PostgreSQL foundation below is implemented and tested against a real isolated PostgreSQL 17.7 instance. It is explicitly opt-in; default Sheets behavior and its limitations remain. No process-memory delivery ledger or Sheets lock substitutes for database persistence. The sections below retain the target design and identify work still needed before a shared production service.

## Phase 5 authentication progress

Better Auth now supplies verified email/password registration, scrypt hashing, database sessions, logout/revocation, single-use reset and optional Google OAuth with account linking disabled. Personal workspaces, member invitations, workspace selection/preferences, locked owner transfer and profile/security settings are implemented. User-mode requests derive their active workspace from a verified database session and recheck membership. PostgreSQL defaults to user auth unless legacy operator mode is explicitly selected; the example configuration retains explicit operator mode for existing installations.

The legacy operator gate remains isolated, not a fallback for user sessions. Registered users cannot access shared Sheets, global mailbox credentials or diagnostic APIs. User-mode tracking/SNS paths do not update shared Sheets. SMTP/IMAP egress requires a deployment-owned hostname allowlist, SES needs a trusted workspace sender grant, and credential validation uses TLS. Durable authentication counters enforce limits across app instances without trusting spoofable IP headers. Normal follow-up cron enumerates persisted verified-owner workspaces in oldest-drain order and rechecks each membership; IMAP's existing global-mailbox cron remains explicitly bound to one configured workspace.

Both npm audit scopes report zero advisories after compatible updates, a necessary Nodemailer major security update, removal of two confirmed unused dependencies and scoped transitive fixes. See [Phase 5 report](../AUTHENTICATION_REPORT.md) for exact evidence, tests and remaining limitations. No production services were provisioned or accessed.

Next priorities: independently review the session/tenant boundary, add trusted-ingress abuse controls and security monitoring, implement retention and key rotation, provide per-workspace IMAP/account provisioning and controlled SES administration, add RLS defense and reconcile uncertain deliveries. Complete browser/assistive-technology testing and live OAuth/mail/pooling validation only in an authorized controlled environment. Account deletion remains disabled pending ownership/retention design.

## Phase 4 implementation status (historical baseline)

| Area | Implemented | Remaining |
| --- | --- | --- |
| Persistent foundation | Prisma 7, 18 models, workspace composite foreign keys, reviewed initial migration, fictional guarded seed, pooled server-only client | Managed service provisioning, production backup/restore rehearsal and deployment approval |
| Tenant boundary | Server-bound operator membership, owner/admin/member permissions, branded contexts, live membership rechecks, scoped repositories and real cross-workspace tests | User sessions, invitation/recovery, tenant-aware control plane, RLS and cross-tenant admin audit policy |
| Durable delivery | Campaign/job atomic creation, request idempotency, unique recipient/step identity, fenced leases, bounded retries, uncertain state, ID-only v2 SQS dispatch | Automated provider reconciliation, operational retry/review UI, load testing, queue-age/DLQ alerts |
| Suppression | Persistent workspace/address suppression, hash-only random unsubscribe tokens, read-only GET and idempotent POST, bounce/complaint history, import provenance, admission-time checks | Controlled resubscription, retention, consent policy and standardized one-click contract before advertising headers |
| Tracking and replies | Existing HMAC v1 unchanged; persistent deduplicated events; DB reply adapter; reply/suppression lock race regression | Signing-key rotation/version management, historical backfill and long-lived token policy |
| Credentials | AES-256-GCM account envelope with workspace/account AAD, separate environment key, allowlisted account responses, no credentials in v2 queue | Managed secrets integration, key rotation/re-encryption workflow, account management UI |
| Sheets compatibility | Default implementation retained, explicit scoped contact-import/report-export interfaces, positive suppression imports retained | Reviewed campaign-history migration, consent reconciliation and optional controlled synchronization |

Dependencies: user authentication must produce a trusted user identity before selecting memberships; it must not accept a client workspace as authority. Workers resolve tenant/account from the job, while cron remains bound to the configured operator workspace. Every campaign is now persisted before its SQS wake-up. The authenticated recurring outbox drain is required even when SQS is enabled, for missed wake-ups and expired-lease recovery. Campaign admission requires a recent successful workspace drain heartbeat; this is not proof of future availability. No schedules have been enabled.

Real integration tests cover simultaneous claims, duplicate enqueue/replay, crash lease recovery, ambiguous send outcomes, cross-workspace reads/foreign keys, revoked membership, concurrent unsubscribe/provider/tracking events, suppression imports and a reply committed while admission waits for its lock. A provider accepting mail before the outcome commits is still unavoidably uncertain. See [Phase 4 evidence and rollout](../DATABASE_ARCHITECTURE_REPORT.md).

## 1. Durable delivery and idempotency

Introduce tenant, campaign, recipient, sequence-step and delivery-attempt records. Give each intended send a database-enforced unique key `(tenant_id, campaign_id, recipient_id, sequence_step_id)`. Allocate stable message IDs when creating the intended send rather than regenerating them on SQS retry.

Use a transactional outbox to record work with campaign changes. Queue messages carry intended-send identifiers, not entire unbounded recipient lists or credentials. Workers claim sends with conditional updates and expiring leases, and persist outcomes, retry counts, provider message IDs and attempt timestamps. Isolate failures per intended send using SQS partial-batch responses and retain the DLQ.

A provider may accept a message before the worker crashes or the outcome transaction commits. A unique database key alone cannot guarantee exactly-once external delivery. Record uncertain outcomes and reconcile provider events; retry only under an explicit policy, using provider idempotency features where actually supported. Never use an in-memory set or a claimed Sheets row as a durable guarantee.

Acceptance tests: simultaneous workers claim one send; queue replay does not resend completed work; crash before provider call is recoverable; ambiguous acceptance is recorded and reviewed; suppression during a lease prevents delivery; DLQ replay preserves stable identity.

## 2. Complete unsubscribe and suppression lifecycle

Create a tenant-scoped suppression table keyed by normalized recipient identity, with reason, source, creation time and audit history. Unsubscribe, complaint, permanent bounce and operator suppression must converge on this table. Define global-versus-list suppression policy explicitly; a reply is not itself consent to more follow-ups.

Use a stable contact capability independent of mutable tracking emailId or spreadsheet row numbers. Phase 4 implements random 256-bit tokens stored only as hashes, bound to workspace/contact; later campaigns do not invalidate old tokens. A GET link renders a confirmation page without mutation so link scanners do not unsubscribe recipients inadvertently. A deliberate POST persists an idempotent suppression; implement and test the standardized one-click POST contract before advertising it through List-Unsubscribe headers. Never use a placeholder URL as a working unsubscribe claim.

Check authoritative suppression at job creation and immediately before each initial/follow-up send across SMTP and SES. Import existing Sheets suppression flags with provenance and reconcile SES bounce/complaint events. Provide a controlled resubscription process and retention policy.

Acceptance tests: old links still work after another campaign changes emailId; concurrent unsubscribe/send is resolved consistently; repeat POST is idempotent; tokens cannot target another recipient/list/tenant; scans do not mutate state; delivery is blocked across every sending path.

## 3. Tenant ownership and operator authentication migration

Keep the present fail-closed single-operator Basic gate until a reviewed session/authentication system replaces it. Introduce tenant membership, roles and tenant ownership for campaign, recipient, template, credential reference, webhook and delivery-attempt records. Enforce ownership in server queries and, where supported, database row policies; never accept tenantId or sheetId from a browser as proof of ownership.

Move credential material into a managed secret store with narrow runtime roles. Queue only credential references. Provision SES/SNS topic ownership through a trusted control plane. Keep public tracking narrowly scoped to signed claims, and keep cron/system authentication separate from user sessions.

Acceptance tests: cross-tenant reads/writes/queues are denied; revoked sessions stop working; webhook signatures and owned topics remain mandatory; operator API requests enforce CSRF policy; secrets never enter browser bundles, queue bodies or diagnostics.

## 4. Migration, rollout and consistency

Start with stable IDs, versioned schema and migrations. Import and validate the canonical Sheets schema, suppression and campaign history before enabling dual-read comparison. Avoid uncontrolled dual writes. Backfill stable recipient identities, reconcile pending queue work and preserve audit history. Roll out worker processing to a small controlled tenant and provide a queue-drain/rollback procedure before wider use.

Unify follow-up stop/delay policy and support distributed scheduling leases. Persist event IDs for SNS replay deduplication. Add bounded batch sizes, queue payload limits, cursoring, structured redacted logs, retention and operational alerts. Keep live provider tests separate and explicitly authorized.

## Signed tracking operational contract implemented now

TRACKING_SIGNING_SECRET must contain at least 32 random UTF-8 bytes and match on Next.js and the Python worker. Version 1 HMAC-SHA256 binds action, emailId, spreadsheet, tab and click target using compact UTF-8 JSON. It authorizes that exact observation or redirect, not tenant access or email delivery. Signed links can still be replayed and transferred. Keep HTTPS and treat tokens as bearer capabilities.

Unsigned historical pixels still return an image but cannot write state; unsigned historical click links return 403. Changing the signing secret invalidates previously signed links. Plan rollout and any controlled reissue deliberately; there is no insecure legacy bypass. Long-lived observation links have no timestamp expiry. PostgreSQL now supplies the durable event ledger; key versioning/rotation remains outstanding. Signed historical Sheets links retain their signed storage selector and can still update Sheets while that integration is configured.

## Controlled rollout and next phase

Dashboard foundation now exists at `/app`, with the unchanged wizard at `/app/campaigns/new`, scoped PostgreSQL analytics, read-only activity modules, bounded CSV contact import and embedded existing user/workspace settings. User authentication, invitations and tenant selection listed below have been implemented in Phase 5; remaining work is operational hardening and safe self-service module expansion. See `DASHBOARD_REPORT.md` for current mode support, metrics and validation limitations. Shared Sheets is still operator-only, and no automatic migration or worker deployment occurs.

1. Review the migration and configure a dedicated PostgreSQL instance, separate migration/runtime roles, TLS/pooling and encrypted backup/restore procedures. Run migrations explicitly; install/build never deploy them.
2. Create real users/workspaces/memberships through a trusted administrative process. Keep the operator Basic gate. Configure a separately backed-up encryption key and the operator UUID binding. Never seed production.
3. Stop campaign admission and schedules; reconcile outstanding legacy jobs and uncertain provider outcomes. Do not reinterpret v1 recipient payloads as v2 jobs. No data is imported automatically.
4. For a controlled workspace, explicitly import contacts and positive suppression flags, reconcile consent/history, and validate reports. Campaign-history migration needs a reviewed mapping and dry run before any bulk import.
5. Review/enable recurring authenticated outbox draining and optional v2 SQS dispatch only after deployment approval. Observe a successful drain heartbeat before accepting campaigns. Monitor pending age, attempts, UNCERTAIN jobs and the DLQ. Provider tests require separate authorization and controlled recipients.
6. Implement session authentication, tenant selection/invitations and account-management services using the existing ownership layer. Add RLS defense, rate limits, managed-key rotation, controlled resubscription and operational reconciliation before shared public access.

Rollback is operational: disable admission and dispatch, stop schedules, inventory DB and queue states, reconcile SENDING/UNCERTAIN work, and preserve the database for audit. Switching to Sheets does not move pending DB jobs or make an uncertain send safe to replay. This migration has no destructive down script; use reviewed forward migrations or a tested restore procedure.
