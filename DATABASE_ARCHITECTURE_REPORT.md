# ReachFlow database architecture report

Date: 2026-12-04. Phase 4 implements an opt-in PostgreSQL foundation in the existing application. Validation used real, isolated PostgreSQL 17.7 instances and fictional fixtures. No production database, customer data, real email provider, AWS resource, production cron job, commit, push or deployment was used. Existing local environment files were not modified. ReachFlow branding, attribution and license evidence remain intact.

## 1. Architecture overview

`PERSISTENCE_MODE` selects `sheets` (default) or `postgres`. A connection URL alone never enables PostgreSQL or migrates data. Existing Sheets workflows remain available. PostgreSQL mode persists campaign creation and initial EmailJobs in one transaction before optional SQS wake-ups. The authenticated application processor claims a job, decrypts its account, prepares content/tracking, rechecks suppression and policy, commits SENDING, calls SMTP/SES, then records the result. No provider call occurs inside a database transaction.

Prisma/client/adapter versions are pinned to 7.10.1, compatible with the tested Node 22.17 and existing TypeScript/Next.js 16.2.9 setup. Generated TypeScript client code is ignored by Git and regenerated at install/build. Database modules are server-only. The connection is lazy, cached across development reloads and reused per application process; it never connects during import/build. Runtime uses the PostgreSQL driver adapter with maximum three connections, connection/idle timeouts and bounded interactive transactions. Prisma CLI configuration uses DIRECT_URL when supplied, otherwise DATABASE_URL. No migrations run automatically in install/build.

Authentication remains the operator Basic gate. Database tenancy is prepared through server-bound operator UUIDs and verified membership, not new user-facing tenant APIs. Cron uses its existing separate bearer. SQS v2 workers use a new separate system bearer and resolve all account/workspace details from the stored job ID.

## 2. Schema and relationships

All requested models are present, plus DeliveryAttempt for retry/lease evidence. Workspace-owned records carry workspaceId and timestamps; composite workspace foreign keys prevent cross-workspace references. UUIDs identify resources. Enums constrain roles, providers, campaigns, recipients, jobs, attempts, event types and suppression reasons.

| Model | Purpose and important constraints |
| --- | --- |
| User | Globally unique email; memberships; no temporary password implementation |
| Workspace | Unique slug and owned records |
| WorkspaceMember | Unique workspace/user pair; OWNER, ADMIN or MEMBER |
| EmailAccount | Workspace sender identity/provider; authenticated encrypted credentials; inactive by default |
| Contact | Unique normalized email within a workspace; import attributes |
| ContactList | Workspace contact grouping |
| ContactListMember | Unique workspace/list/contact membership; composite ownership foreign keys |
| Campaign | Workspace account/list/template references; unique workspace/requestKey and content hash |
| CampaignRecipient | Contact/campaign membership, immutable normalized address snapshot, personalization and unique emailId |
| EmailTemplate | Workspace subject/HTML content |
| EmailEvent | Workspace event history; unique workspace/dedupKey; scoped optional contact/recipient/job references |
| FollowUpRule | Unique workspace/campaign/step; delay, template/content, active and stop-on-reply policy |
| EmailJob | Unique workspace/recipient/step and stable unique deliveryId; status, attempts, availability and lease fence |
| DeliveryAttempt | Unique job/attempt number and lease token; admission/outcome timestamps and failure evidence |
| SuppressionEntry | Unique workspace/normalized address; active reason/source and revocation metadata |
| UnsubscribeToken | Unique SHA-256 token digest; workspace/contact ownership; expiry/revocation/use timestamps |
| IntegrationSetting | Unique workspace/provider/settingKey; nonsecret integration metadata and outbox heartbeat |
| AuditLog | Workspace action/entity metadata; optional scoped actor membership |

The initial migration adds indexes for tenant queries, due jobs, lease recovery, recipient/campaign state and event histories. SQL CHECK constraints protect attempt bounds, lease/state consistency, normalized identities, nonempty steps/request keys, token digests, content hashes, credential-envelope shape and valid delays. Referential actions and ownership constraints are explicit in the schema/migration. Credential CHECKs validate envelope shape, not cryptographic authenticity; the application verifies GCM tags.

## 3. Files created and modified

New files:

- `prisma.config.ts`; `prisma/schema.prisma`; `prisma/seed.ts`; `prisma/migrations/migration_lock.toml`; `prisma/migrations/202612040001_initial/migration.sql`.
- `src/lib/database/`: `config.ts`, `client.ts`, `authorization.ts`, `repositories.ts`, `campaigns.ts`, `credentials.ts`, `delivery.ts`, `processor.ts`, `outbox.ts`, `automation.ts`, `replies.ts`, `suppression.ts`, `events.ts`, `bridge.ts`.
- `src/lib/persistence/interfaces.ts`, `src/lib/persistence/sheets.ts`.
- `src/app/api/internal/email-jobs/process/route.ts`, `src/app/api/trk/unsubscribe/route.ts`.
- `scripts/test-database.mjs`; `tests/credentials.test.cjs`; `tests/database/fixtures.ts` and `admission`, `delivery`, `imports`, `ownership`, `processor`, `suppression` `.test.ts` files.
- This report.

Modified files:

- Configuration: `.env.example`, `.gitignore`, `package.json`, `package-lock.json`, `eslint.config.mjs`, `vercel.json`.
- API routes: `send`, `campaign/[id]/status`, `cron/followups`, `cron/check-replies`, `smtp-config`, `trk/open`, `trk/click`, `trk/reply`, `ses/notify`, `ses/bounce`, `ses/complaint`, `ses/delivery` (each `src/app/api/.../route.ts`).
- Authentication/queue/providers: `src/proxy.ts`, `src/lib/sqs.ts`, `src/lib/sns-validator.ts`, `src/lib/email-providers/smtp-provider.ts`, `src/lib/email-providers/ses-provider.ts`.
- Wizard compatibility only: `src/components/wizard/01-StepSmtpConfig.tsx`, `04-StepReviewSend.tsx`, `src/store/wizardStore.ts`. No UI redesign; PostgreSQL mode permits CSV without a sheet and retains submission idempotency keys on retry.
- Worker: `email-campaign/lambda_processor/handler.py`, `email-campaign/template.yaml`, `email-campaign/tests/unit/test_handler.py`.
- Test loader: `tests/helpers/load-ts.cjs`.
- Documentation: `ENVIRONMENT_SETUP.md`, `SECURITY.md`, `docs/ARCHITECTURE_HARDENING_PLAN.md`.

Generated client/build output and disposable database fixtures are ignored. Prior phase reports remain historical validation records, not claims about this phase.

## 4. Database setup

Use Node 22.12 or newer in the Node 22 line, install dependencies with `npm ci`, configure a dedicated local PostgreSQL instance and private DATABASE_URL. PostgreSQL 17 is the tested baseline. A loopback Docker example, managed-provider/TLS guidance and pooled/direct URL instructions are in [environment setup](ENVIRONMENT_SETUP.md#postgresql-mode-explicit-opt-in).

Run `npm run db:generate`, `npm run db:validate`, then `npm run db:migrate` against the intended local database. The fictional seed requires both NODE_ENV=development and REACHFLOW_ALLOW_SEED=true and refuses non-loopback hosts. Run `npm run db:seed` only for local sample data; it creates no account, campaign recipient, unsubscribe token or email job. Two seed runs were verified idempotent and job-free. It is not a production bootstrap mechanism.

For production, create trusted user/workspace/membership records through a controlled administrative process; no unauthenticated bootstrap endpoint was added. Provisioning, remote TLS/pooling verification, backup/restore and production migration are manual tasks requiring separate approval.

## 5. Migration and rollout

The checked-in initial SQL migration is transactional and creates a new schema; it does not read/import Sheets. `npm run db:migrate` uses `prisma migrate deploy`; development authoring uses `db:migrate:dev`. Use a direct connection and a separate migration role where required. Never run development reset or seed against production. There is no destructive down migration; use reviewed forward changes or a tested database restore.

Before cutover: disable new campaigns and schedules, reconcile/drain legacy queues, review any uncertain outcomes, explicitly import and reconcile authorized data/suppression, configure server membership/key bindings, and enable a reviewed recurring authenticated outbox drain. A successful workspace drain must have occurred within ten minutes before PostgreSQL campaign submission is accepted. SQS is an optional wake-up, not the durable source of truth. The recurring drain remains necessary for missed queue publications and lease recovery, and must be monitored. No schedule was enabled here.

SAM parameters `PersistenceMode`, `AppUrl` and NoEcho `WorkerSecret` prepare the Python v2 dispatcher. Messages carry only a job UUID/version. Legacy mode remains the default; PostgreSQL mode rejects v1 messages to retry/DLQ instead of sending outside the durable ledger. Review legacy IAM/provider permissions when deploying v2. During rollback, stop admission/dispatch/schedules, retain the database, and reconcile jobs; changing the mode does not transfer jobs to Sheets or make uncertain sends safe to replay.

## 6. Environment requirements

New implementation variables, all private except the existing public application origin:

| Variable | Use |
| --- | --- |
| PERSISTENCE_MODE | Explicit sheets/postgres switch; sheets default |
| DATABASE_URL | Runtime PostgreSQL connection, optionally pooled |
| DIRECT_URL | Optional direct Prisma migration connection |
| EMAIL_CREDENTIALS_ENCRYPTION_KEY | Base64 of exactly 32 random bytes, separate from records/backups |
| OPERATOR_USER_ID / OPERATOR_WORKSPACE_ID | Trusted server-side membership binding |
| WORKER_SECRET_TOKEN | Separate at-least-32-character worker-to-app bearer |
| REACHFLOW_APP_URL | HTTPS origin for Python dispatcher |
| REACHFLOW_ALLOW_SEED | Explicit local fictional seed opt-in |

Existing APP_AUTH_USER/PASSWORD, TRACKING_SIGNING_SECRET, NEXT_PUBLIC_BASE_URL, provider configuration and CRON_SECRET_TOKEN remain required for their respective features. Sheets credentials are needed only when deliberately using that integration in PostgreSQL mode. Gemini/IMAP configuration remains server-side and optional by feature. `.env.example` contains placeholders/comments only; populated environment files remain ignored and were not overwritten.

## 7. Tenant isolation

WorkspaceContext carries a module-private brand, frozen identity and live verified membership. Repositories scope every resource query to the context workspace and recheck permissions. The operator obtains identity solely from private server configuration after explicit Basic verification. Client workspace IDs are not accepted as authorization. OWNER has all defined permissions; ADMIN cannot delete/transfer a workspace; MEMBER can read, import contacts and request sends but cannot manage credentials/integrations/membership/suppression/audit. Campaign creation currently also creates a sender account, so it requires account-management permission.

Composite foreign keys enforce tenant ownership even if a caller attempts an invalid relation. Real tests cover cross-workspace reads/writes, list membership foreign keys, per-workspace uniqueness and revoked/downgraded membership. Trusted worker services intentionally resolve workspace from job identity under separate system authentication. Raw Prisma access remains privileged. No RLS or complete user sessions/invitations/account recovery were introduced; these are requirements before shared public tenancy.

## 8. Email credential encryption

AES-256-GCM encrypts account credential JSON with a fresh 12-byte nonce, 16-byte tag and authenticated data binding envelope version, workspace UUID and account UUID. Database rows store versioned nonce/tag/ciphertext only. A key cannot be derived from the database. Decryption fails for altered ciphertext, scope, version or key; offline tests cover these cases. Safe account selects omit the encrypted field entirely.

Only the server processor decrypts SMTP credentials. SES account metadata is encrypted too; AWS authentication remains the trusted application runtime role/environment. Neither v2 SQS bodies nor HTTP responses contain credentials. Existing environment-based IMAP remains a single-operator mailbox; per-workspace IMAP account management is not silently substituted. External secrets-manager integration and key rotation/re-encryption need a reviewed next-phase workflow.

## 9. Idempotency, retries and leases

Campaign request keys are unique per workspace; a canonical content hash rejects reuse for different content. The wizard retains an Idempotency-Key on failed submission; other callers must do the same. Omitting the header creates a new request identity. Each recipient/step has one persistent job and stable delivery UUID/Message-ID. Transactions commit campaign/account/recipients/jobs together, with an audit entry, or roll back all of them.

States are PENDING, CLAIMED, SENDING, RETRY, SENT, FAILED, SUPPRESSED and UNCERTAIN. Claiming uses conditional updates and database time, increments a bounded attempt count and writes DeliveryAttempt with a random lease fence. Competing claims have one winner. Stale owners cannot finish a newer claim. Expired CLAIMED attempts can recover; expired SENDING attempts become UNCERTAIN without automatic resend. Preparation failures can retry with capped exponential delay; ambiguous provider failures never opt into retry. Default maximum is three attempts, with a database-enforced upper bound of ten.

Suppression, reply and disabled campaign/account/rule policy are rechecked immediately before SENDING. SMTP connection/greeting/socket inactivity timeouts are configured for database workers; these are not a hard total send deadline. Cron checks its batch budget between jobs, not during an in-flight provider request. Hosting termination is handled through persisted lease/uncertainty semantics, not an exactly-once promise.

If a provider accepts an email and the process crashes before committing success, the outcome cannot be known from the database alone. Conservative UNCERTAIN handling may require manual provider reconciliation and can sacrifice automatic delivery rather than risk a duplicate. Stable Message-ID alone is not provider idempotency. Automated reconciliation and a review/retry UI remain unfinished.

## 10. Unsubscribe and suppression

Every database-mode message gets a workspace/contact-bound 256-bit random unsubscribe capability. Only its SHA-256 digest is retained; it remains valid across subsequent campaigns unless explicitly revoked/expired. GET returns the same confirmation page for every token and performs no database access. POST is idempotent, returns a generic response, activates workspace-wide suppression, and records event/audit history once. Malformed, unknown, expired and revoked tokens cannot create suppression.

Verified SES bounce/complaint events persist suppression and deduplicated event history atomically. All reported bounces are conservatively suppressed. Explicit contact imports preserve positive suppression flags; later false flags cannot clear active suppression. Initial and follow-up sends share the authoritative admission check. A transaction advisory lock serializes suppression/reply updates with admission, and admission rereads state after acquiring it. Changes committed before admission stop the send; changes after admission cannot recall an in-flight message.

No ordinary campaign/import operation clears suppression. Standardized one-click headers, controlled resubscription, consent/retention policies and management UI are deliberately deferred, not implemented as unsafe temporary overrides. Default Sheets mode retains its earlier suppression behavior and does not inherit PostgreSQL persistence guarantees.

## 11. Google Sheets and tracking compatibility

Existing Sheets code remains in place. New ContactImportSource/ReportingSink interfaces separate explicit contact reading/report writing from application persistence. Adapters require verified workspace permission and an explicit tab, reject a silent fallback, preserve import attributes and write reports using RAW to prevent spreadsheet formula evaluation. They do not automatically synchronize or import real data. Campaign-history import and optional sync remain a reviewed migration task, not a finished feature.

Existing CSV import/editors/Zustand/provider/IMAP/Gemini routes remain. Database-mode follow-ups use persisted rules and templates, respect suppression/reply policies, and retain optional Gemini generation with a configured template fallback. Rule/account-management UI is not part of this phase. IMAP reply scanning adapts database campaign/recipient identities and persists deduplicated REPLIED events without storing reply bodies.

TypeScript/Python HMAC v1 serialization and existing signature tests are unchanged. Database delivery IDs resolve persistent OPENED/CLICKED events without exposing recipient/workspace data. First observations deduplicate by delivery/action/destination digest; raw click URLs are not stored in the ledger. Provider events deduplicate by notification identity. Historical unsigned pixels remain inert, unsigned clicks return 403, and rotating the signing secret invalidates previous signatures. Historical signed Sheets links retain their signed Sheets target while that integration is configured. A forwarded valid capability remains usable; event history does not prove a unique human read/click.

## 12. Executed validation

| Check | Actual result |
| --- | --- |
| Prisma schema validation | Passed (`npm run db:validate`) |
| Prisma client generation | Passed during generation/build |
| Isolated database | Real PostgreSQL 17.7, loopback-only, random database/credentials, stopped after run |
| Migration validation | Fresh deploy passed; status up-to-date; repeat deploy no pending migrations; schema diff no differences |
| Fictional seed | Two successful runs; zero EmailJobs after each |
| Database tests | 24/24 passed using real PostgreSQL; fake provider factories, no messages sent |
| TypeScript | `npm run typecheck` passed; production build type check also passed |
| ESLint | Zero errors and zero warnings (`--max-warnings=0`) |
| Root Node tests | 30/30 passed, including prior security/HMAC/IMAP/send tests and two encryption tests |
| Python worker tests | 37/37 passed with mocked network/providers |
| Python cron tests | 4/4 passed offline |
| Production build | `npm run build` passed, including the new worker/unsubscribe routes |
| Local production smoke | 15 checks passed: protected UI/authenticated rendering, safe persistence metadata, sending/cron/worker rejection, malformed worker ID, unsigned tracking and read-only unsubscribe GET/invalid-token POST |
| SAM CLI validation | Not run: SAM CLI is not installed |
| Template fallback check | YAML parsed and selected naming/mode/NoEcho assertions passed; not equivalent to SAM validation |

`npm run test:db` never uses configured application URLs. It overrides URLs with a newly created isolated local database and disables provider credentials. The production-server smoke used fictional credentials and an unreachable loopback database; only routes that do not touch integrations were exercised. No live SMTP, SES, IMAP, Gemini, Google, SNS, SQS, remote pooler or deployed-worker connectivity was tested.

No application ESLint rule was disabled. Generated client/test fixture directories are excluded as generated artifacts. No `any`, ts-ignore, ts-nocheck or blanket eslint-disable was added in the database implementation. Git path checks retain only the placeholder `.env.example` among tracked environment/credential-file candidates; disposable fixtures and generated code remain ignored. A selected-pattern scan of 175 tracked/new eligible paths flagged one existing PEM-format validation string in `src/app/api/sheets/meta/route.ts:57`; inspection confirmed it checks delimiters and contains no private key. No actual credential match was found by that limited scan. This is not a comprehensive secret audit. `git diff --check` passed; Git emitted only Windows line-ending conversion notices.

## 13. Remaining blockers and limitations

- No production PostgreSQL service, real tenant bootstrap, scheduler, worker deployment or migration has been provisioned/executed. Admission will fail closed until membership/key configuration and a recent deliberate outbox drain exist.
- SAM CLI is missing. AWS template transform/IAM/deployment validation and live integration tests remain unexecuted.
- Current dependency installation reports 63 advisories (16 moderate, 43 high, 4 critical), matching the existing baseline count. Newly introduced Prisma Effect/test-runner advisories were addressed through a scoped Effect override and current tsx version; this is not a clean dependency audit. A separate compatibility-tested dependency remediation phase is needed.
- This is a single-operator application with prepared tenant data boundaries, not complete public multi-tenant authentication. RLS, rate limits, request/payload limits, invitations, sessions/revocation and operational tenant controls remain.
- Default Sheets mode remains non-transactional. No bulk campaign-history migration, automatic sync or consent backfill has occurred. Do not run both storage modes against the same recipients without a reviewed reconciliation plan.
- Persistent accounts are currently created per campaign; reusable account/IMAP profiles, rule-management UI, pagination beyond bounded batches, larger-scale scheduling fairness and operational dashboards remain future work. The current cron is bound to one configured operator workspace; multi-workspace scheduling needs a trusted control plane.
- UNCERTAIN delivery reconciliation, key rotation, retention, backup restore, resubscription, standardized one-click unsubscribe and alerts require further work. SMTP/SES acceptance does not prove inbox delivery. No exactly-once guarantee is claimed.

## 14. Recommended next phase

Implement reviewed user/session authentication and workspace onboarding on top of the existing membership/repository boundary. Add secure reusable sender/IMAP account management, controlled operator administration and RLS defense; test cross-tenant sessions and worker authorization end to end. In parallel, remediate dependency advisories, establish backup/key-rotation/queue monitoring, and build an audited UNCERTAIN reconciliation/resubscription workflow. Only then perform an explicitly authorized, small-workspace provider/cutover trial with controlled recipients and a reviewed rollback procedure.
