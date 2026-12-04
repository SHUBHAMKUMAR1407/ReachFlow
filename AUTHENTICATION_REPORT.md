# ReachFlow authentication and tenant isolation report

Date: 2026-12-04. Phase 5 adds working user authentication and workspace management to the Phase 4 foundation. No production resources or customer data were accessed, no external emails were delivered, and no AWS/Google resources were provisioned. Tests used fictional accounts, isolated PostgreSQL and local mail capture. Local credential files, original attribution and license information were preserved. Nothing was committed, pushed or deployed.

## 1. Authentication architecture

Better Auth **1.7.29** is integrated through its Prisma PostgreSQL adapter. Existing User, Workspace, WorkspaceMember and authorization services are reused. A lazy server-only auth factory keeps generation/build independent of database availability. `/api/auth/[...all]` exposes an explicit allowlist of registration, sign-in, session, sign-out, verification, reset, change-password and Google callback endpoints. Application APIs resolve a verified database session and current workspace membership server-side.

AUTH_MODE selects mutually exclusive `users` or `operator` operation. User mode requires PostgreSQL; it never falls back to Basic credentials or shared Sheets access. Legacy operator mode retains the original fail-closed gate and integrations. With no AUTH_MODE, PostgreSQL selects users and Sheets selects operator. `.env.example` retains explicit operator mode for existing installations; a deliberate normal-user cutover changes both AUTH_MODE and PERSISTENCE_MODE.

Better Auth was selected because its maintained primitives cover email/password verification, reset, revocable database sessions and optional OAuth without implementing a custom password or session protocol. Configuration follows the [Prisma integration guide](https://www.prisma.io/docs/guides/authentication/better-auth/nextjs) and [Better Auth session documentation](https://better-auth.com/docs/concepts/session-management). Library configuration was also checked against installed type definitions and source. These references do not replace local testing.

## 2. Files created and modified

New Phase 5 files:

- `src/lib/auth/`: `mode.ts`, `server.ts`, `context.ts`, `client.ts`, `mail.ts`, `rate-limit.ts`, `workspaces.ts`, `email-policy.ts`.
- `src/app/api/auth/[...all]/route.ts`, `src/app/api/account/route.ts`, `src/app/api/workspaces/route.ts`.
- Authentication pages: `src/app/login/page.tsx`, `register/page.tsx`, `forgot-password/page.tsx`, `reset-password/page.tsx`, `verify-email/page.tsx`, `onboarding/page.tsx`, `settings/page.tsx`.
- `src/components/auth/AuthForm.tsx`, `WorkspaceSettings.tsx`.
- `prisma/migrations/202612040002_authentication/migration.sql`.
- `tests/database/authentication.test.ts`, `scripts/test-auth-http.mjs`, this report.

Modified for Phase 5:

- `package.json`, `package-lock.json`, `.env.example`, `prisma/schema.prisma`.
- `src/proxy.ts`; `src/lib/database/authorization.ts`, `bridge.ts`, `automation.ts`, `delivery.ts`, `processor.ts`.
- Existing routes: `campaign/[id]/status`, `trk/reply`, `trk/open`, `trk/click`, `ses/notify`, `ses/bounce`, `ses/complaint`, `ses/delivery`, `test-all-connections`, `generate-html` under `src/app/api/`.
- `src/lib/email-providers/smtp-provider.ts`; `src/components/wizard/InlineRichTextEditor.tsx` for updated dependency type compatibility; `src/app/page.tsx`, `src/app/globals.css` for settings access and authentication styling.
- `tests/security.test.cjs`, `scripts/test-database.mjs`.
- `README.md`, `ENVIRONMENT_SETUP.md`, `SECURITY.md`, `docs/ARCHITECTURE_HARDENING_PLAN.md`.

The workspace already contained uncommitted Phase 4 changes. Its earlier schema, migration, services and tests were preserved; a Git diff against HEAD therefore includes earlier work as well as this phase. Generated Prisma/Next output and disposable test files remain ignored.

## 3. Database changes

The additive second migration introduces Session, Account, Verification, AuthRateBucket and WorkspaceInvitation. User gains emailVerified/image; Workspace gains preferences; AuditLog gains actorUserId to preserve historical attribution when a member is removed. Removing a member clears only the live membership reference on their audit rows after copying historical identity; it does not delete those rows. A regression check exercises removal after ownership-transfer audit activity.

Sessions have user foreign keys, unique tokens and user/expiry indexes. Accounts have user foreign keys and unique provider/account identity. Verification identifiers and expirations are indexed. Rate buckets have a primary key and window index. Invitations have workspace ownership, unique token hashes, email/expiry indexes and a database CHECK prohibiting OWNER invitations. Existing UUID/composite workspace constraints remain intact. Session.activeWorkspaceId is a selector, not an authorization grant; every use validates membership. Invitation.invitedBy records historical membership identity, which is revalidated on acceptance.

Fresh migration deployment, repeat deployment, schema drift comparison and two job-free fictional seed passes were executed on real disposable PostgreSQL 17.7. No production migration or automatic data import occurred.

## 4. Session and password security

The installed library uses salted scrypt; no custom hashing protocol or plaintext password storage was added. Passwords must be 12–128 characters; UI guidance recommends a unique passphrase. HTTP-only SameSite=Lax cookies are Secure for HTTPS AUTH_URL. Loopback HTTP is supported for development; non-loopback HTTP and origins containing credentials/path/query/fragment are rejected.

Database sessions expire after seven days with hourly rolling refresh. Cookie session caching is disabled, so logout/reset/revocation is checked against the database on protected requests. A 15-minute fresh-session boundary applies to sensitive operations. Password accounts also verify their current password for invitations, member changes, ownership transfer and explicit session revocation. Password changes use the library's current-password validation and revoke other sessions. Google-only accounts must recently sign in again for sensitive changes.

Active-session UI lists safe device/expiry/ID metadata; the application API does not return session tokens. Revocation is scoped to the signed-in user. Profile fields are bounded, and the profile API accepts HTTPS image URLs without server-side fetching. Account deletion and email-address changes are disabled.

Atomic PostgreSQL counters enforce eight sensitive POST requests per normalized email/path per ten minutes and 100 shared requests per sensitive path per ten minutes. Requests lacking email use an anonymous bucket. Counters are HMAC-keyed, persist across instances and fail closed if storage is unavailable. Workspace/settings/connection-test/Gemini operations have additional durable limits. No spoofable IP header is trusted. This intentionally conservative shared limit has an availability tradeoff; reviewed trusted-ingress/IP throttling and retention/cleanup are still needed for large public service operation. The library's in-memory limiter is disabled in favor of this tested durable HTTP boundary; trusted internal auth.api callers apply application limits where exposed through settings APIs.

## 5. Registration and verification

Registration creates a real password account and automatically creates its personal workspace/OWNER membership. It does not grant memberships in existing workspaces based on a submitted email. Sign-in is blocked until verification. Registration and resend responses are generic to reduce enumeration. `/verify-email` displays confirmation before calling the verification endpoint; it also supports requesting another verification email.

Verification links are signed by the library, expire after one hour and do not automatically create sessions. Reusing an already-verified link is idempotent rather than a fresh login capability. Tampered verification tokens are rejected. Password users explicitly log in after verification. Google is optional, configured only when both private OAuth variables exist; account linking is disabled rather than merging by email. Real provider consent/state/token exchange was not exercised offline.

## 6. Password reset

Forgot-password returns the same public response for present/absent accounts. A cryptographically random capability is delivered in a dedicated untracked email; verification identifiers are hashed in PostgreSQL. Reset validity is 30 minutes. The library consumes reset capabilities atomically, and parallel reset tests confirm only one succeeds. Successful reset revokes existing sessions; subsequent use of the token and the previous password fails. Password reset does not expose the account ID or token through an application response or log.

Authentication mail uses dedicated AUTH_SMTP variables, not a marketing account or campaign queue. Development-only file capture is opt-in under ignored `.tmp/auth-mail`, never served through an API. Production rejects that transport. Production HTTP tests instead used a loopback-only SMTP capture server with fictional sender/recipients; no mail was relayed externally and no tracking pixels were added.

## 7. Workspace management

The onboarding/settings interface supports personal/additional workspaces, renaming, authorized switching, timezone preferences, expiring invitations, acceptance, member removal/role changes and ownership transfer. The selected workspace is persisted in the authenticated server session; switch requests validate membership first. Switching clears in-memory campaign-wizard state. Logout clears that state as well.

Invitations contain 32 random bytes, store only SHA-256 digests and expire after 48 hours. Acceptance requires the exact verified email and a still-authorized inviter. Reinviting revokes outstanding predecessors. A workspace transaction advisory lock serializes membership and transfer operations; acceptance is single-use, and existing memberships are never upgraded by accepting another invitation. Failed invitation delivery revokes its token. If a recipient must sign in first, they reopen the invitation link afterward; automatic return-link preservation is not implemented.

Ownership transfer requires reauthentication and an existing verified target member. It promotes the target and demotes the old owner atomically. Ordinary removal/role updates cannot target owners or the acting member, so the last owner cannot accidentally disappear through those APIs. Audit history survives removal of members who previously performed audited work.

## 8. Role-based access control

| Role | Server-side policy |
| --- | --- |
| Owner | Workspace management, admin/member invitations and role updates, verified ownership transfer, existing account/integration/campaign permissions |
| Admin | Workspace rename/preferences, member invitations/removal, existing account/integration/campaign permissions; cannot grant admin/owner or modify owners/admins |
| Member | Scoped reads, contact import and existing campaign-send permission; no membership/account/integration/suppression/audit management |

The existing campaign path creates an encrypted account per submission and consequently also requires account-management permission. A Member cannot create a sender merely by holding campaign-send permission. Reusable sender-account assignment/UI remains a subsequent application feature rather than silently granting credential-management privileges.

## 9. Tenant isolation coverage

Branded server contexts, live membership checks and composite workspace foreign keys remain authoritative. Campaign/status/reply service callers now select either verified user-session context or explicit operator context. Public tracking and verified provider events derive workspace from persisted delivery IDs, never a client workspace selector. SQS still carries only version/job ID and uses its separate system bearer. Lease recovery during a workspace drain is now workspace-scoped.

Registered users have an explicit application-API allowlist. Shared Sheets import/metadata/diagnostic routes are denied. SMTP/IMAP metadata responses omit operator host/user configuration. Existing signed tracking and SNS callbacks cannot update shared Sheets in user mode. Contacts/lists/templates/events/rules/jobs/suppression/integration/audit resources remain behind scoped repositories or privileged system services; no unscoped CRUD endpoints were added.

Tenant SMTP/IMAP hosts need an exact administrator-owned allowlist and permitted TLS ports. Users must supply their own SMTP credentials; no global fallback occurs. SES requires a trusted administrator-provisioned workspace verified-sender setting; registered owners cannot grant themselves the deployment's SES identity. Scope IAM and egress at deployment too. Connection checks validate TLS certificates. Existing global-mailbox IMAP automation stays a deliberately configured one-workspace binding; per-workspace persistent IMAP provisioning remains unfinished.

User-mode follow-up cron enumerates persisted verified-owner workspaces in oldest-drain order, rechecks each membership and processes bounded batches. No public client chooses its workspace. Heartbeat admission and uncertain-delivery protections remain. This is bounded scheduling, not a tested high-volume fairness/SLA guarantee.

## 10. Legacy migration

1. Keep AUTH_MODE=operator while reviewing existing data, queues, Basic credentials and configuration. Apply the additive migration to a reviewed target through the normal controlled deployment process.
2. Configure AUTH_SECRET, exact AUTH_URL, dedicated transactional email and PostgreSQL. Use separate encryption/tracking/cron/worker secrets. Prove email ownership through registration/verification or a controlled recovery process; do not assign existing workspace ownership merely from an unverified registration claim.
3. Explicitly set AUTH_MODE=users with PERSISTENCE_MODE=postgres. Basic credentials then grant no access, even if retained in the environment. Shared legacy APIs are denied rather than inherited by new users.
4. Configure allowlisted tenant mail hosts, trusted SES sender grants/IAM and deliberate scheduler operation. Do not enable live providers or cron just to test login.
5. Before any rollback to operator mode, stop admission/schedules and reconcile durable jobs/uncertain outcomes. Switching authentication/storage modes does not migrate data or make a send safe to retry.

There is no normal-user administrative bypass or public bootstrap endpoint. Legacy global Sheets remains available only in its isolated operator deployment/mode until an ownership-aware integration control plane exists.

## 11. Dependency audit and remediation

Actual npm audit results on 2026-12-04:

| Scope | Critical before | High before | Moderate before | Low before | Total before | Total after |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Full installed dependency tree | 4 | 43 | 16 | 0 | 63 | **0** |
| Production (`--omit=dev`) | 3 | 37 | 8 | 0 | 48 | **0** |

The full tree had 15 additional reported package findings relative to production; these included tooling-only paths. npm totals include affected parents/meta-vulnerabilities and are not a count of unique CVEs. Before/after audits were actually fetched from the registry; zero means no reported advisories for this lockfile at that time, not proof of no vulnerabilities.

A final repeat initially encountered registry DNS errors. A subsequent retry succeeded for both full and production scopes with zero findings against the final synchronized lockfile; failed requests were not counted as clean audits.

| Chain / exposure | Remediation and compatibility evidence |
| --- | --- |
| Next.js runtime/server/image/cache advisories, including critical findings | Compatible Next 16 update to 16.5.0 with matching eslint-config-next; build and authentication/proxy HTTP tests passed |
| AWS SDK → XML parser/core/credential dependencies | SES/SESv2/SQS all resolve to 3.1184.0; updated fixed XML chain; offline sender/queue tests and compilation passed |
| Nodemailer parser/TLS/SMTP injection and cross-transport credential risks | Necessary major update to 10.6.3; transporter typing adapted; local SMTP authentication mail flow and mocked existing send tests passed |
| mailparser/linkify/markdown parsing and editor prototype/XSS chains | mailparser 3.15.2 and Tiptap 3.35.1 within existing major ranges; type compatibility fixed and build passed; no live IMAP tested |
| Unused @vercel/blob → multipart/undici and unused sns-validator package | Confirmed no runtime imports; removed dependencies. Existing ReachFlow SNS signature implementation remains intact and its tests pass |
| IMAP → utf7 → vulnerable semver 5 | Scoped override to semver 5.7.2, preserving the 5.x API; avoided the audit's suggested IMAP downgrade; existing IMAP lifecycle tests passed |
| googleapis/google-auth/gaxios/common → uuid 9 | Scoped gaxios/googleapis-common overrides to CommonJS-compatible uuid 11.1.1, preserving used v4 behavior; avoided a broad Google API major rewrite; type/build checks passed, live Google requests untested |
| ESLint/build chains: cross-spawn, YAML, braces, flatted, PostCSS, source maps and related parents | Compatible lockfile refresh within existing major ranges; lint/type/build passed. ESLint remains 9.39.5; its deprecation/support notice warrants a later tooling migration despite no current audit finding |

React/React DOM remain 19.1.0; Prisma/client/adapter remain 7.10.1. Better Auth is pinned to 1.7.29. Existing scoped Prisma Effect remediation remains. Direct vulnerable dependency minimums were raised to the tested fixed versions; package-lock was synchronized. `npm audit fix --force` was never run. No advisories remain open in either final npm audit scope. Overrides should be removed when parent packages naturally adopt fixed versions after compatibility testing.

Evidence applies to modified checkout based on HEAD `5567f907fb77f9d29097c985e864781c1acc664e`, not a deployment. Baseline audit SHA-256: `9b2311a4ecc7954e72633bbaeaaea04dbc776ff4ea0bc350239c58917d2e20f1`. Final package-lock.json SHA-256: `9ac145eb1ff70115d2a2d7845dc2c85e816926d968336d24f69e169aafa3b055`. Full raw audit output is retained locally under ignored `.tmp/audit-phase5-*.json`; it contains public package findings, not private credentials. A complete immutable pre-update lockfile copy was not retained, so the baseline evidence is the executed audit output and recorded versions rather than an invented baseline lock digest.

## 12. Environment variables

New variables actually used: AUTH_MODE, AUTH_SECRET, AUTH_URL, optional AUTH_GOOGLE_ID/AUTH_GOOGLE_SECRET, AUTH_EMAIL_TRANSPORT, AUTH_EMAIL_FROM, AUTH_SMTP_HOST/AUTH_SMTP_PORT/AUTH_SMTP_USER/AUTH_SMTP_PASS, and TENANT_EMAIL_HOST_ALLOWLIST. Existing database, credential-encryption, HMAC, cron, worker and provider variables remain. REACHFLOW_TEST_HTTP is a test-harness flag, not production configuration. No populated local environment files were overwritten.

AUTH_SECRET must be random and separate from email-encryption/tracking/worker keys. AUTH_URL is server-side, exact-origin configuration. Google credentials are server-only and optional; neither credential reaches the browser. AUTH_EMAIL_TRANSPORT=capture is local development only, while production uses smtp. `.env.example` contains placeholders/comments. Detailed local/production/Google callback setup is in [ENVIRONMENT_SETUP.md](ENVIRONMENT_SETUP.md#phase-5-user-authentication).

## 13. Local setup

Use Node 22.12+ in the tested Node 22 line (validation runtime 22.17). Run `npm ci`, configure a dedicated local PostgreSQL URL and apply `npm run db:migrate`. Generate client/schema checks with `db:generate`/`db:validate`. Set AUTH_MODE=users, PERSISTENCE_MODE=postgres, random AUTH_SECRET, loopback AUTH_URL and development capture. Run `npm run dev`, register, open your fictional account's ignored capture, verify and sign in. No mock verification bypass exists.

For offline regression, build then set REACHFLOW_TEST_HTTP=true and run `npm run test:db`. The harness creates a real random loopback database, never reuses an existing URL, applies both migrations, checks drift/redeploy, seeds twice without jobs, runs tests and optionally serves the compiled app against a local SMTP capture server. It stops servers afterward. See environment setup for production TLS/pooling, dedicated sender, Google OAuth and cutover instructions. No paid service is required for these local tests.

## 14. Executed tests and build

| Check | Result |
| --- | --- |
| Prisma schema/client | Validation/generation passed |
| Migration / seed | Real PostgreSQL 17.7 fresh two-migration deployment, status, repeat deployment, zero drift and two job-free seeds passed |
| Database tests | 28/28 passed: previous 24 plus authentication lifecycle, atomic limiting, invitation/role/owner protection and HTTPS-cookie/origin coverage; includes audit-preserving member removal assertion |
| Root Node tests | 31/31 passed, including existing HMAC/SNS/send/IMAP checks plus user/operator migration boundary |
| Python | 37 worker + 4 cron tests passed offline |
| TypeScript | `npm run typecheck` passed; production build also checked types |
| ESLint | Zero errors and warnings with `--max-warnings=0` |
| Production build | `npm run build` passed with authentication/workspace routes |
| Compiled-app HTTP smoke | 52 checks passed against isolated PostgreSQL and loopback SMTP capture: registration/duplicate response, verification, login/reset/logout, positive session revocation with token-free metadata, authorized switching/rename/profile, unauthorized API/legacy/CSRF denial and real HTTP rate limiting |
| Dependency audit | Full and production-only scopes both zero reported advisories |
| Browser visual / responsive viewport checks | Attempted, blocked: browser access host unavailable. HTTP rendering/mobile-user-agent checks passed, but these do not prove viewport layout, keyboard interactions or assistive-technology behavior |

No real provider/campaign/production cron/cloud tests were executed. An initial compiled-build test correctly rejected development capture; the harness was corrected to use loopback SMTP under NODE_ENV=production. This did not weaken the production capture restriction. Google OAuth, remote TLS/pooling, live provider deliverability, AWS SAM/deployment and real-browser accessibility checks remain unexecuted. SAM CLI remains unavailable from the prior phase.

`git diff --check` passed (only Windows line-ending notices). A limited credential-pattern scan of 199 eligible tracked/new paths found no matches; this is not a comprehensive secret audit. Ignore checks confirmed that local env files, mail capture and generated Prisma output remain outside Git.

## 15. Remaining limitations and blockers

- This is not a production-readiness certification. A controlled deployment must independently review tenant/session boundaries, secret management, IAM/egress and operational controls.
- Browser screenshots, actual viewport/keyboard/reduced-motion behavior and assistive-technology checks could not be completed because browser access was unavailable. No visual success is claimed from HTTP-only rendering.
- Live Google OAuth, SMTP/SES deliverability, managed PostgreSQL pooling/TLS and AWS deployment were not tested or provisioned. External credentials/consent/sender setup remains manual.
- Shared/anonymous auth throttles intentionally favor safety but permit availability abuse and limit high-volume legitimate traffic. Add deployment-verified ingress/IP limiting, cleanup and monitoring. Comprehensive edge request limits, CAPTCHA/abuse escalation and auth security-event monitoring are not complete.
- RLS, MFA/passkeys, key rotation, account deletion/retention and audited uncertain-delivery reconciliation remain future work. Legacy Sheets is still single-operator and not shared with registered users.
- Per-workspace IMAP/account provisioning, reusable sender assignment, self-service trusted SES administration and fully ownership-aware Sheets imports are unfinished application features. Current campaign creation requires sender-management permission; Member sending needs a subsequent assigned-account flow.
- Large-scale scheduler fairness/load and transactional-auth email retry/outbox monitoring need operational work. Authentication mail is delivered synchronously; generic responses do not guarantee delivery. Verification JWTs are expiring/idempotent capabilities, not a separately persisted single-use ledger.
- Dependency audit zero is time-bound registry evidence. Scoped overrides and deprecated ESLint 9 need ongoing maintenance, and Node/runtime/browser native dependencies require their own patch process.

## 16. Recommended next phase

Conduct an independent tenant/session review and authorized staging deployment with trusted ingress limits, alerting, backup/restore and secret-rotation procedures. Complete real-browser accessibility/responsive checks and controlled OAuth/mail/pooling validation. Then implement reusable workspace sender/IMAP provisioning, RLS defense, assigned-account Member sending, consent/resubscription and uncertain-delivery operations. Add MFA/passkeys and a reviewed account-retention/deletion policy before broad public rollout.
