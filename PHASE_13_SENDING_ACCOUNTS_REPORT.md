# ReachFlow Phase 13 - Sending Accounts and Domain Management

## Scope and entry points

Open **Settings > Sending accounts** at `/app/settings/sending` in PostgreSQL mode. The dashboard navigation, settings, integrations, campaign setup and automation editor provide access to the sender controls. The settings view has Accounts, Domains and Audit log tabs.

Workspace owners and admins manage the sender configuration. Members with campaign permission can select eligible senders. The service resolves the tenant from the authenticated session or the existing operator binding. A submitted workspace ID cannot authorise a request.

### Sending accounts

- Add an authenticated SMTP mailbox or an authorised platform SES sender. Set the display label, sender name, From, optional Reply-To and account limits. Edit descriptive fields without reading or rewriting the stored password. Replacing credentials or changing the mailbox requires a fresh test. Concurrent edits and stale probe results are rejected using a revision check.
- A successful connection test is valid for 24 hours. A failed test clears eligibility. An account is ready only when the workspace, connection, domain and provider-specific checks all permit admission. Selecting the workspace default prioritises it in the campaign and workflow pickers. Existing drafts retain their explicit sender.
- Deactivation removes the account from the picker. Reactivation requires a fresh test. Disconnect additionally replaces the saved envelope with a new encrypted revocation marker. Historical references, attempts and audit records remain. Pending, retryable and claimed work for the disabled account is fenced. In-flight provider calls that crossed admission can still finish. External credentials remain under the provider's control.
- The account list reports rolling reservations, pending jobs, verified deliveries, accepted sends, failures, uncertain outcomes, bounces and complaints. The 30-day signal summary counts distinct jobs using the existing event ledger. SMTP acceptance does not prove delivery. The analytics page remains the detailed delivery reporting path.
- The account and domain controls include confirmation prompts, public DNS copy actions, provider-specific guidance, loading, empty, failure and status states. The settings styles use the existing ReachFlow dashboard components and CSS variables, responsive form columns and scrollable tables.

### Domain verification

1. Register the exact From domain and the SMTP DKIM selector. The server creates a random per-workspace public DNS challenge. Adding a record in ReachFlow does not change a DNS zone.
2. The administrator publishes a TXT value at `_reachflow.<domain>`. The control panel provides the exact public record and copy buttons. The checker resolves that challenge, SPF at the sender domain, the selected DKIM public key, and DMARC at `_dmarc.<domain>`. Split TXT segments are joined. Lookup failures leave the relevant check negative.
3. Ownership, SPF and DMARC checks must pass. SMTP additionally needs the selected DKIM public key. SES uses its verified Easy DKIM status and published provider CNAMEs. The DNS instructions show provider examples. Preserve existing authorised senders when merging SPF and retain stronger DMARC policies.
4. Proof lasts seven days. Selector changes, failed checks and suspension invalidate proof. Resuming a domain requires checking DNS again. Removal requires disconnecting or moving attached identities first. Workspace suspensions and domain status are checked by the worker.

The checks establish a DNS snapshot and basic authentication record readiness. They cannot prove the recipient's eventual SPF evaluation, envelope alignment, DMARC result or the signature on a particular message. They do not write DNS or generate a DKIM private key.

## Architecture and security

- `src/lib/management/sending.ts` extends the previous account management operation via `/api/manage/accounts`. GET returns a safe workspace-specific projection with private, no-store caching. POST uses the existing authenticated, origin-checked and rate-limited JSON boundary. A field allowlist, format and length checks, bounded integers, role checks and workspace-scoped lookups protect mutations.
- Configuration operations and probe results write redacted sender audit entries with actor, action, entity and timestamp. The page lists the most recent 40 sender actions. Connection details, raw errors and secret inputs are excluded from audit payloads.
- Existing AES-256-GCM encryption binds saved credentials to workspace and account IDs using authenticated data. The settings view has no password readback. SMTP password inputs are write-only, cleared after submission and omitted when leaving a saved login unchanged. Provider error codes map to fixed troubleshooting messages. Disconnection removes the usable saved credential. This action does not rotate the deployment key or revoke the external mailbox password.
- SMTP uses the existing deployment host allowlist for stored connections. Ports 465 and 587 use TLS and mandatory STARTTLS respectively, certificate validation and bounded timeouts. The sender mailbox must match the SMTP login. Nodemailer verification authenticates and closes the transport without submitting a message.
- SES uses the deployment AWS credential chain, configured region and the existing exact workspace verified-sender grant. The connection check uses GetAccount and GetEmailIdentity, checks production access, health, identity, Easy DKIM and provider quota evidence, and reads DNS CNAMEs. The dashboard displays public DNS instructions. AWS secrets stay on the server.
- `src/lib/database/sender.ts` centralises selection and eligibility. Campaign launch, schedule, resume, workflow activation and resume reuse sender checks. The campaign composer, workspace wizard and workflow builder read verified sender choices. Sender names and reply-to values flow through the existing processor and provider interfaces. The worker checks identity and configuration revision again before handing a message to a provider.
- The existing delivery system retains the unique outbox key, provider lease fence, durable attempt history, suppression and reply checks, and uncertain-outcome policy. The sending guard also checks consent, withdrawal, archived contacts and changed delivery addresses. Traditional campaign confirmation now persists the operator's consent attestation per recipient. A workflow-specific cancellation rule was narrowed to workflow recipients so traditional campaign suppression retains its prior admission semantics.
- Workspace locks serialise account changes and quota reservations. The attempt ledger counts claimed work and calls in the rolling window. Workspace and per-account daily ceilings, account minute ceilings and Phase 11 workflow limits apply concurrently. SES also uses a shared transaction lock, provider quota snapshot and local reservations. Rate-limited jobs are deferred before spending a delivery attempt. The final gate rechecks reservations, sender availability and suspension. Unknown provider outcomes remain uncertain for reconciliation. SES SDK sends use one attempt per worker admission.
- Existing complaint, bounce, unsubscribe and suppression processing remains operational in offline tests. The administrative controls support suspending workspace or domain sending, and deactivating or disconnecting individual accounts. Active account secrets, SMTP passwords, AWS credentials and mailbox secrets stay out of the settings DTO.
- SMTP and SES configuration by environment remains available in server-managed paths. Operator SMTP can reference deployment settings without copying the password into a workspace credential. IMAP remains the existing server-managed mailbox and reply-scanning integration. A reply-to address only routes responses and does not provision a new inbox. The PostgreSQL wizard and API bridge use an eligible sender plus explicit audience consent. Legacy Sheets/operator delivery remains a separate deployment mode outside the PostgreSQL policy ledger.

## Schema and adoption

The additive `sending_accounts` migration extends Workspace, EmailAccount and Campaign and introduces SendingDomain. It adds suspension and daily limits, a nullable unique preferred account per workspace, credential source and revision, provider test results and usage limits, disconnection timestamps, public DKIM selectors, sender address approval, a domain challenge and health records, and an index on workspace provider-call time. Domain uniqueness and record lookups are scoped by workspace.

The migration and regenerated client were checked in disposable PostgreSQL databases. The migration preserves earlier account ciphertext. It does not create verification or consent evidence for old records. Before any future rollout, review scheduled work, apply the migration through the existing release process, confirm the encryption key and allowed SMTP endpoints, verify domains and retest connections. Previous records without evidence cannot pass final admission until authorised. Review historical queues lacking recipient consent instead of inventing that history.

Server dependencies include the existing EMAIL_CREDENTIALS_ENCRYPTION_KEY, tenant host allowlist, workspace SES grant, AWS SES region, SMTP deployment settings, tracking settings and outbox heartbeat. Optional server controls SMTP_DAILY_LIMIT and SMTP_PER_MINUTE lower account limits. A malformed configured deployment limit fails closed. Workspace limits default to 1,000 per rolling 24 hours and new accounts default to 250 per rolling 24 hours and 30 per minute.

## Validation

I reviewed AGENTS.md, the installed Next.js server/client and route-handler documentation, all earlier development reports, the existing migrations, authentication and workspace authorisation, SMTP/SES adapters, credential storage, processor, IMAP configuration and reply scanner, tracking, event attribution and suppression logic before editing.

The Phase 8-12 baseline passed lint, TypeScript, 31 unit tests, 72 PostgreSQL checks, 137 authentication HTTP/rendering checks and 8 isolated operator checks. The baseline HTTP run used the existing production build. Phase 13 was rebuilt and tested again against isolated data.

| Final validation | Result |
| --- | --- |
| ESLint with zero warnings allowed | Passed |
| TypeScript without emit | Passed |
| Production build including Prisma generation | Passed, 34 static pages |
| Unit and security tests | 31 passed |
| Disposable PostgreSQL integration suite | 88 passed |
| Authentication HTTP and rendering checks | 146 passed |
| Isolated operator HTTP checks | 8 passed |
| Seven migrations, repeated deployment, schema drift check and two offline seed passes | Passed on disposable databases |
| Offline React account panel rendering | Six states checked with synthetic records, including escaping, retry guidance, action availability and credential omission |
| Git whitespace check | Passed, with existing line-ending notices |

Sixteen new database tests cover sender creation, encrypted storage and scope binding, failed DNS, unknown hosts, malformed fields, password retention and replacement, activation, deactivation, default ordering, audit entries, delayed probe fencing, workspace and role changes, fake SMTP verification, fake SES grants and DKIM, quota exhaustion, workspace suspension, consent and suppression rechecks, expiry, disconnect, reply-to, provider outcomes, bounce and complaint aggregation and operator configuration. Existing worker tests use fictional, pre-approved metadata where needed. The HTTP suite covers the settings page, scoped account listing, cache policy, DNS setup and removal, invalid inputs, confirmation checks and origin enforcement.

Corrections made during validation included replacing an invalid empty credential string with an encrypted revocation marker, scoping workflow cancellation to enrolled workflow recipients, aligning the mock DKIM CNAME with its synthetic selector, and updating test payloads to match the stricter action validation. The final PostgreSQL, HTTP, TypeScript, ESLint and build checks passed.

## Boundaries and remaining work

- Tests used mock provider functions, synthetic encrypted credentials, simulated DNS and worker calls, a loopback-only database and offline HTTP capture. No real mail was delivered, live DNS changed, existing secrets overwritten, external provider account modified, production database migrated, deployment made, changes committed or push performed.
- SMTP verification checks authentication and transport. It cannot prove that a relay will accept a particular envelope sender or deliver to an inbox. AWS IAM, provider production status, public DNS propagation, IMAP and postmaster feedback with live accounts are unverified. Provider-side controls still apply.
- Connection and DNS tests are explicit actions with expiry. External outages, revoked credentials and DNS changes can precede the next negative check. For uninterrupted operation, arrange rechecks within the listed validity windows. There is no new always-on provider polling service.
- SMTP limits are configured ceilings. SMTP exposes no standard remote quota query. SES snapshots can become stale when other systems use the same AWS quota. The shared guard is conservative, and cannot reserve throughput outside this database. No multi-region SES failover was added.
- A provider request already admitted can complete after suspension. The existing uncertain-delivery review policy still requires operator reconciliation. Bounce and complaint visibility depends on trusted events reaching the application. DNS examples need adaptation for each provider and region.
- Consent is the existing authorised user's attestation and stored timestamp. This phase adds no independent double opt-in collection. DNS proof establishes control of a domain. Individual SMTP permissions and SES grants remain provider dependent.
- Rendered markup and API access were exercised. Desktop, tablet and phone screenshots, real clipboard behaviour, keyboard focus in dialogs, touch interaction and full end-to-end browser review remain manual checks.
