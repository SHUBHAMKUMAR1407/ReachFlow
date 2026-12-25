# ReachFlow · Final QA report

**Decision for Phase 17 production deployment: NO-GO.** The application passed the final isolated functional checks below. Open dependency advisories, provider verification and recovery evidence still block release.

## Test environment

- Windows, Node 22, production Next.js build and loopback-only embedded PostgreSQL 17.7. Better Auth users were generated in an isolated database. Email verification, invitation fixtures and resets used fictional addresses, a loopback SMTP capture server or an injected test transport. The database harness removes payment configuration and substitutes the database connection for child processes.
- The database harness verifies the loopback host and random database prefix. The real application served production requests locally. Subscription tests generated synthetic Stripe test objects, signature timestamps and transaction IDs in memory. All admitted sends in functional testing used fictional contacts and mock transports. No provider credentials or live customer data were needed.
- This exercise did not alter the user's real application database, deploy code, push Git changes, configure real DNS, initiate a real email delivery or create a Stripe charge.

## Measured checks

| Check | Baseline before edits | Phase 16 result |
| --- | --- | --- |
| ESLint with zero warning allowance | Passed | Passed after cleaning up unused bindings from log redaction |
| TypeScript without emitting | Passed | Passed |
| Unit / policy tests | 31 passed | 33 passed, including two streaming body boundary regressions |
| Disposable PostgreSQL tests | 95 passed | 95 passed, including expanded filter checks |
| Authenticated, public and API HTTP checks | 181 passed | 191 passed in the production-server harness |
| Operator dashboard HTTP checks | 8 passed | 8 passed in an isolated process |
| Production build | Existing Phase 15 production output exercised | Fresh Prisma generation and Next.js production build passed, 36 pages/routes in the build listing, approximately 90.2 seconds elapsed on the last timed run |
| Migration validation | 9 migrations | 10 migrations on a fresh database. Repeat deploy, migration status, schema drift and two job-free seed passes passed |
| Headless browser | Keyboard login and 23 route variants checked before production-source edits, plus 5 public auth screens | Chrome passed page traversal, keyboard login, onboarding, pricing toggle, popup and role controls, template preview and billing-disabled assertions |
| npm audit, full lockfile | 14 high and 4 moderate | **Failed security gate** with 12 high and 1 moderate, zero critical. No force downgrade. |

Unit, database, authenticated HTTP and operator counts describe distinct harnesses. Browser results are included as an additional interaction and rendering pass, rather than counted as another set of API tests. Repeated runs are not added together.

## Journey evidence

| Area | Exercised | Boundary |
| --- | --- | --- |
| Public site, pricing and navigation | Public SSR, landing and pricing traversal, annual toggle, auth entry, switching widths, sign-in and protected redirects | External OAuth and hosted checkout remain unverified. |
| Registration, login, reset and onboarding | API registration, offline verification link, synthetic password login, keyboard entry in Chrome, workspace selection, rotation/revocation and recovery | A registration verification link was handled by the HTTP harness. Native autofill and assistive-technology walkthrough remain open. |
| Workspace, team and permissions | Creation, switch, rename, invitation rotation, expiry, revocation, decline, transfer, removal and stale-access checks. Chrome opened the invitation dialog and permission matrix. | Member mutations and role denials were exercised at service and API level. No invitation left the local capture setup. |
| Overview, lists and contacts | Rendered dashboard, list and contact routes, synthetic imports, duplicate handling, tags, consent, scoped suppressions, page boundaries, export and cross-workspace checks | Empty and small data fixtures dominate the HTTP benchmark. Bulk production-scale memory remains unmeasured. |
| Templates and editor | Starter gallery, preview and close, design route, import, duplication, template revision conflicts, block operations, HTML filtering, and draft persistence | Pointer drag/drop, touch precision, all undo sequences and email-client rendering remain open. |
| Campaigns | Created a synthetic draft, exercised test/preview, details, scheduling and lifecycle checks. Database tests simulated job claiming, retry and send results. | No external inbox, SES or SMTP provider acceptance was requested. |
| Automation | Browser visited list and builder. HTTP and database tests covered workflow setup, timed steps, revisions, branches, consent withdrawal, cancellation, mocked delivery and duplicate prevention. | No persistent schedule was enabled. Long-running worker reliability and provider failures need a staging soak. |
| Analytics and reports | Aggregate and delivery views, date filtering, CSV, workspace selection, stale authorization and job/event statistics. | Synthetic events cannot establish provider coverage, bot filtering or real reply accuracy. |
| Sending accounts and domains | Rendering, offline configuration validation, verification and failure conditions, encrypted storage, workspace scope, redaction and quota behavior. | Actual SMTP/IMAP negotiation, IAM, DNS propagation and SES sender approval remain open. |
| Subscriptions | Offline synthetic test-mode checkout, idempotent requests and events, status refresh, monthly/annual plan changes, renewal, failed payment recovery, cancellation, test invoices, portal, quotas and role isolation. Unconfigured checkout was disabled in Chrome. | **Stripe-hosted checkout was not run.** Test keys were unavailable. No charge, card or external customer was created. |

## Browser QA

The additional driver in `scripts/phase16-browser.mjs` uses a fresh headless Chromium profile, local fictional authentication, a loopback-only test origin, blocked HTTPS requests and keyboard events. A cold initial login run timed out before reaching onboarding. The driver now waits for a rendered workspace selection and supports form submission fallback. Later runs observed HTTP 200 and completed onboarding. The first text-only label heuristic flagged dashboard icon and hidden controls. Chrome's accessibility tree was used to check computed names instead.

| Pages inspected | Observed routes |
| --- | --- |
| Public and account | `/`, `/pricing`, `/login`, `/register`, `/forgot-password`, `/reset-password`, `/verify-email`, `/onboarding`, `/settings` |
| Dashboard and campaigns | `/app`, `/app/campaigns`, `/app/campaigns/new`, `/app/campaigns/setup`, `/app/campaigns/:id`, `/app/campaigns/:id/edit`design=true` |
| Contacts and design | `/app/contacts`, `/app/lists`, `/app/templates`, `/app/inbox`, `/app/suppression` |
| Automation and analytics | `/app/automation`, `/app/automation`flow=new`, `/app/analytics` |
| Administration | `/app/integrations`, `/app/settings`, `/app/settings/sending`, `/app/team`, `/app/billing` |

The browser harness traversed all 27 page files and one additional workflow state at 1366, 768 and 390 CSS pixels. Five public auth routes had no horizontal overflow. For the other 23 route variants, the final checks found zero document overflow above tolerance, no detected local broken images, no matched application-error text and no missing accessible names among the measured interactive roles. Chrome reported zero runtime exceptions. The harness checked focus movement, keyboard sign-in, pricing interaction, mobile navigation, the member dialog and role matrix, template preview and escape dismissal. Authenticated pages were checked as a fictional owner. Additional access paths were checked using the API fixtures.

These are automated DOM and accessibility-tree results. They cannot assess every crop, text contrast, chart legend, focus ring visibility, nested scroll region or visual alignment. The public reset and verification pages were inspected in their empty-token states. The HTTP tests handled valid and invalid tokens. Desktop Chrome emulation does not constitute approval on Safari, Firefox, physical mobile devices or screen readers. Loading skeletons, reduced-motion behavior and programmatic error messages received code review. No exhaustive visual-state or WCAG conformance claim is made.

## Reproduction

From an approved local development machine, with the existing pinned project dependencies installed, build the app before the HTTP harness. Use the repository's isolated script exclusively for the test database. A Chromium-family executable must be installed and permitted to create a fresh, local test profile.

```powershell
npm.cmd run lint
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
$env:REACHFLOW_TEST_HTTP = 'true'
$env:REACHFLOW_TEST_BROWSER_UI = 'true'
$env:REACHFLOW_BENCHMARK = 'true'
node scripts/test-database.mjs
npm.cmd audit --registry=https://registry.npmjs.org
```

The optional browser harness uses installed Chrome or Edge. `REACHFLOW_TEST_BROWSER` can point to a dedicated trusted Chromium executable. Optional local PNG capture is controlled by `REACHFLOW_QA_SCREENSHOTS`. The fixture guards require the synthetic database and loopback origin. Keep generated profiles, PostgreSQL test directories and logs private. The existing harness stops its processes but retains local artifacts for diagnosis. Never share a profile, captured cookie or raw database directory.

## Observed failures and retesting

- The baseline browser keyboard submission initially timed out on the login screen. The wait was made hydration-aware and the final harness observed a 200 login response. The browser fixture is separate from the admin and operator credential fixtures.
- The post-redaction lint run found unused debug variables and catch bindings. A follow-up lint pass caught one remaining SNS binding. I removed it, then repeated ESLint and non-emitting TypeScript validation.
- The benchmark was deliberately repeated without simultaneous lint, typechecking or extensive database tests after a slower full-suite sample. The report includes both observations.
- Local migration, rendering and workflow tests passed on synthetic fixtures. No high-volume memory threshold, restore drill, hosted Stripe payment or external deliverability check was performed.

## Follow-up priorities

1. Resolve dependency advisories and verify the exact deployable set of packages. The dependency scan initially failed to reach the registry from the sandbox. An authorized registry query produced the counts above.
2. Exercise genuine Stripe test-mode checkout and signed provider callbacks using an approved isolated tenant. Signed fixtures remain the only payment evidence for this phase. Run a separately authorized sandbox mail-provider validation with delivery disabled.
3. Run large-tenant contact and event tests plus concurrent traffic on a staging-scale installation. Verify p95, pool pressure, import memory and queue lag. Rehearse restore and rollback before launch.
4. Complete multi-browser visual, focus and real-device validation. Confirm operator and user modes remain isolated. The Phase 16 report contains the security, migration and performance analysis. The release owner should record the blocker resolution and review the launch gates again.
