# ReachFlow project review

Review date: 2026-12-04. This source-based review accompanies the rebrand and documentation work. Code and AWS documentation are maintained by other contributors in the shared workspace. This review does not assert live service validation.

## Architecture observed

The Next.js App Router UI drives a four-step wizard backed by Zustand. `src/app/api/send/route.ts` creates a campaign job when Sheets tracking is supplied, then sends synchronously or enqueues a campaign via `src/lib/sqs.ts`. Enqueue success means accepted work, not completed delivery. Python applications in `email-campaign/` process work separately from the web host.

Google Sheets is the recipient store, mutable event store and job status backend. `src/lib/sheets.ts` contains credentials, recipient import, canonical A:T tracking mapping, master registry discovery and CampaignJobs operations. `src/lib/sheetsClient.ts` remains a separate JWT client with split credential variables. There is no shared schema migration or transactional database layer.

Open/click routes update seen state; reply marking is now operator-protected. SNS/SES routes validate signatures and allowlisted topics before event handling. Cron reply scanning marks replies and stores content/Message-ID; the active scanner does not call the retained sendImmediateFollowUp helper. Scheduled follow-ups are the active automatic sending path and can send after a reply.

The cron bridge is Python (`aws-lambda/cron-handler.py`), not the JavaScript filename used in older examples. `vercel.json` has no active native cron entries. The GitHub workflow and AWS schedules are separate invocation mechanisms.

## Changes verified by reading current source

| Area | Current evidence | Scope limit |
| --- | --- | --- |
| Operator gate | `src/proxy.ts`, required APP_AUTH_USER/PASSWORD, timing-safe comparison, 401/503 behavior | Temporary Basic Auth, no tenant ownership model |
| Cron | Both cron routes reject absent secrets and require bearer headers | No durable job lock; valid invocation is privileged |
| SNS | `src/lib/sns-validator.ts`, exact AWS_SNS_TOPIC_ARNS allowlist, cryptographic verification and constrained fetches | No established freshness/deduplication ledger |
| Redirect handling | `src/app/api/trk/click/route.ts`, HTTP(S) scheme and credential validation | Unsigned, externally selectable destination remains |
| Input/suppression | `src/lib/input-validation.ts`, spreadsheet ID parsing and imported suppression flags | Syntax validation is not authorization; cron paths differ |
| Queue secrets | `src/lib/sqs.ts`, explicit serialization excludes smtpConfig | Campaign data remains sensitive; worker config is separate |
| Transport | Current SMTP/IMAP code uses normal TLS validation rather than blanket certificate bypass | Live certificate/provider behavior not tested here |

## Remaining work by priority

| Priority | Source-specific issue | Proposed outcome |
| --- | --- | --- |
| High | Public open/click routes take unsigned emailId/sheetId selectors | Signed, expiring recipient-scoped tokens; server-side sheet ownership |
| High | Provider send and Sheets update are separate; entire campaign may be queued together | Durable per-recipient idempotency, retry accounting and bounded queue messages |
| High | Single shared Basic credentials and service-account access | Proper sessions, tenant ownership, roles and audit records |
| High | Suppression checks distributed across sync/worker/cron paths; no implemented unsubscribe lifecycle established | Shared durable suppression policy and functional unsubscribe flow |
| High | Active follow-ups continue after replies using short default post-reply timing | Explicit sequence/stop policy and review/approval controls |
| Medium | Fixed A:T and P:R writes alongside dynamic readers | One validated versioned schema and migration strategy |
| Medium | Primary and legacy Sheets loaders use different credentials | Consolidated client and consistent authentication/errors |
| Medium | Cron overlaps and retries can select identical rows | Distributed locking and idempotent job execution |
| Medium | Signed SNS messages can be replayed without a durable event ledger | Event deduplication and explicit timestamp policy |
| Medium | Click links allow arbitrary HTTP(S) destinations | Bind target to signed recipient link or approved destination policy |
| Medium | Debug logs contain recipient/reply data | Structured redacted logs, access control and retention policy |
| Medium | Gemini prompt input is untrusted; no approval stage | Input/output policy, prompt isolation and human review options |
| Medium | Separate follow-up helper/model/rule logic | Shared tested sequence policy; remove inactive helpers |
| Medium | Large scans and sync sends depend on function lifetime and Sheets quotas | Bounded work, cursoring, backpressure and durable progress |

These are architectural observations and planned improvements, not an exhaustive vulnerability assessment. A scheme check or helper test should not be presented as resolving all redirect, suppression or authorization concerns.

## Identifier and provenance audit

The original root README called the application QuickMail; the original package was smtp_mail. Its license section contained only `[Add your license here]`. No author, upstream repository or open-source license is invented. Historical HireZapp sample marketing content and testimonials are not attribution evidence.

Original utilities/deployment material contained account-specific queue/ARN/host information. Those files belong to the code/AWS owners; this documentation does not reproduce the identifiers or claim that all history has been scrubbed. Assigned examples use reserved example.com domains and placeholders, never borrowed service-account addresses or production account IDs. Account IDs are not necessarily secrets, but should not be reused as executable deployment defaults. If actual credentials were committed, removal alone is insufficient: rotate them and assess repository history privately.

## Validation record

The coordinating contributor reported:

- Dependencies installed with `npm ci`. The already-installed SES v2 SDK was explicitly declared as a direct dependency because the provider imports it; no additional package installation was needed.
- Initial TypeScript run had four API errors. API fixes subsequently passed TypeScript checking, as reported by that contributor.
- ESLint flat configuration was repaired so lint runs. It still reports **91 errors and 100 warnings** on the final run, mainly existing explicit-any/style debt. Rules were not disabled to manufacture a clean result.
- Final offline test run: **5 passed**, reported by the coordinating contributor. [tests/security.test.cjs](tests/security.test.cjs) includes explicit queue serialization that omits legacy SMTP credentials. Final `npm run typecheck` also passed, as reported.
- Final `npm run build` passed with exit 0: compilation, TypeScript and all 25 pages completed. The initial sandbox run failed on ancestor directory access; a later elevated run succeeded after explicitly scoping Turbopack and output tracing to the project root.

The test file covers operator fail-closed/invalid credential behavior, SNS topic/host rejection without network, RSA verification/tamper rejection with a mocked certificate fetch, imported suppression flags, and queue credential serialization. These are targeted offline tests, not provider integration coverage. They do not establish cron route coverage, live certificate-chain behavior, delivery, tracking accuracy, tenant isolation or deployed hosting correctness.

Documentation verification checks assigned-file relative links, reserved examples and consistency against the latest source. No deployment, live cron invocation, provider connection or outbound email is part of this documentation work. `npm ls --depth=0` exited 0 with all direct dependencies resolved; several platform/optional support packages were listed as extraneous. Python tests and SAM validation could not run because Python and SAM are unavailable in this environment. The contributor also reported no tracked customer CSV/environment keys; a private-key header literal in src/app/api/sheets/meta is validation text, not an actual credential. This is not proof that every historical revision is free of sensitive data. Final validation results should replace pending entries only when confirmed by the coordinating contributor.


Local production smoke checks passed: unauthenticated UI/config/reply requests return 401; authenticated UI returns 200 and includes ReachFlow and the official tagline. No sending, cron or provider-test endpoints were invoked.

Typography uses a CSS font stack preferring Inter, then Plus Jakarta Sans, with system fallbacks. No external font download is required at build time; self-host a licensed font file for guaranteed identical typography on machines without either font installed.

Independent static review identified two worker regressions and the final code addresses both: SMTP acceptance restores the legacy follow-up eligibility fields; removed rows skip sending, initial suppression checks run before sends, and a late recheck failure records a failed recipient without replaying earlier successful sends. The expanded Python suite contains 17 tests, which remain unexecuted because Python is unavailable. General send idempotency remains unresolved.
