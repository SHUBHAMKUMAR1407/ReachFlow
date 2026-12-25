# ReachFlow dashboard foundation

Date: 2026-12-04. This report describes the authenticated application foundation, not production certification or a complete campaign CRM.

## 1. Design overview

The protected application uses a dark navy sidebar and light workspace, with ReachFlow indigo actions, violet focus indicators, restrained borders and shadows. The existing public landing page and split-screen authentication designs remain separate and unchanged by this phase. Fonts and shared primitives are reused. No fictional statistics, growth indicators, notifications or decorative search controls were added.

## 2. Files created and modified

Created:

- `src/app/app/layout.tsx`, `loading.tsx`, `error.tsx`.
- `src/app/app/campaigns/page.tsx`, `campaigns/new/page.tsx`, `campaigns/[id]/page.tsx`, `campaigns/[id]/not-found.tsx`.
- `src/app/app/analytics/page.tsx`, `contacts/page.tsx`, `templates/page.tsx`, `inbox/page.tsx`, `automation/page.tsx`, `integrations/page.tsx`, `suppression/page.tsx`, `settings/page.tsx`.
- `src/app/dashboard.css`.
- `src/components/dashboard/DashboardShell.tsx`, `WorkspaceSwitcher.tsx`, `UserMenu.tsx`, `navigation.ts`, `Shared.tsx`, `Overview.tsx`, `PerformanceChart.tsx`, `CampaignTable.tsx`, `ContactImport.tsx`, `RecordModule.tsx`.
- `src/lib/dashboard/types.ts`, `context.ts`, `queries.ts`, `contacts.ts`, `integrations.ts`.
- `src/app/api/dashboard/contacts/route.ts`.
- `tests/database/dashboard.test.ts`, `scripts/test-dashboard-operator-http.mjs`, this report.

Modified:

- `src/app/app/page.tsx`: wizard entry becomes actual overview.
- `src/app/globals.css`: scoped dashboard stylesheet import.
- `src/components/auth/WorkspaceSettings.tsx`: optional embedded rendering, current wizard link, shell refresh after changes; existing authentication and mutation services retained.
- `src/components/wizard/WizardController.tsx`: obsolete comment cleanup; existing four-step progress and functionality retained.
- `src/lib/database/authorization.ts`: extract reusable, unchanged Basic authentication validation for the legacy shell.
- `src/proxy.ts`: exact contact-import API allowlist entry; protection remains mandatory.
- `package.json`, `package-lock.json`: pinned Recharts 3.11.3, compatible with current React 19.
- `scripts/test-auth-http.mjs`, `scripts/test-database.mjs`: dashboard, isolation and legacy-mode HTTP coverage.
- `README.md`, `SECURITY.md`, `docs/ARCHITECTURE_HARDENING_PLAN.md`: current routes and dashboard boundary documentation.

Pre-existing staged and unstaged work from earlier phases was retained; this is a phase inventory, not a claim that all current Git differences originated here. No migrations, local credentials, cloud resources or license/attribution information were changed.

## 3. Application routing

| Route | Actual behaviour |
| --- | --- |
| `/` | Existing public marketing site |
| `/app` | Protected real overview in PostgreSQL mode; honest legacy-mode notice in Sheets mode |
| `/app/campaigns` | Ten-item paginated campaign records with all-time initial-send statistics |
| `/app/campaigns/[id]` | Workspace-scoped recipient and delivery-job state, read-only |
| `/app/campaigns/new` | Existing working campaign wizard, restricted to sender-management roles in PostgreSQL mode |
| `/app/contacts` | Twenty-row paginated contacts and real bounded CSV import |
| `/app/templates` | Read-only saved template records; standalone management explicitly planned |
| `/app/inbox` | Recorded reply events, not mailbox contents or a reply composer |
| `/app/automation` | Read-only saved follow-up rules |
| `/app/analytics` | Real cohort metrics and interactive chart, 7/30/90 days |
| `/app/integrations` | Owner/admin configuration-presence summaries; no live probes |
| `/app/suppression` | Read-only persistent suppression records |
| `/app/settings` | Existing working profile, security, sessions, workspace and member controls, embedded in the shell |

Existing `/settings`, `/onboarding`, authentication and public signed tracking/unsubscribe routes remain intact. API URLs were not relocated with the wizard.

## 4. Component architecture

Server pages obtain verified workspace contexts and query server-only services. `DashboardShell` handles desktop collapse and the Radix mobile dialog; its state contains only safe user/workspace metadata. `WorkspaceSwitcher` uses real authorised memberships and existing workspace APIs. Switching and logout clear wizard state. `UserMenu` uses the existing authentication client; operator mode accurately explains the absence of Basic-session logout.

`Overview`, `CampaignTable`, `RecordModule` and shared presentation components render safe records. Recharts is isolated in the client `PerformanceChart`, with real metric toggles, tooltips, keyboard-accessible chart support and an exact-value table. `ContactImport` handles CSV parsing and submits validated rows to the new scoped server endpoint. Shared skeleton and error states never substitute sample statistics.

## 5. Database-backed functionality and metric definitions

- Overview uses a repeatable-read transaction, verified membership, workspace predicates and UTC calendar boundaries: today plus the preceding 6, 29 or 89 UTC dates, through the current instant.
- **Sent** is an `EmailJob` persisted as `SENT` with `sentAt` in the range. This means provider acceptance, not inbox delivery. Initial messages and follow-ups are included.
- **Verified deliveries** counts distinct cohort jobs with stored SES `DELIVERED` observations. An SMTP acceptance or a delivery observation from another source is not counted as verified SES delivery.
- **Open/click/reply rates** count distinct accepted jobs with the corresponding recorded event, divided by all accepted jobs in the selected send cohort; repeated observations do not inflate rates. Zero denominator gives 0%. Observations through now are grouped by send date, not observation date. Privacy proxies and automated activity are explained in the UI.
- **Active campaigns** counts stored `RUNNING`/`SCHEDULED` campaign statuses across all dates and is explicitly labelled that way; it does not infer worker health.
- Campaign table rates are all-time, initial-job-only rates. They intentionally differ from the overview, which includes follow-ups and applies date ranges.
- Checklist completion derives from verified user state and actual workspace/account/contact/campaign records. An active saved account is not advertised as a tested connection.
- Contact import accepts 1–100 rows, bounded fields and a 256-KB request limit. All rows validate before an atomic transaction; existing positive suppression handling is reused, false flags cannot clear an active suppression, and an audit entry records the row count. No send job is created by import.

No database or persistence mode is enabled automatically. The platform does not read or migrate real Sheets/customer data when opening the dashboard.

## 6. Campaign wizard integration

The working wizard is rendered inside the protected shell at `/app/campaigns/new`. Existing SMTP/SES setup, recipient import, visual/HTML editors, preview, tracking, submission and durable processing were retained. Its existing four-step progress indicator remains functional. Workspace selection comes from server-validated sessions or explicit operator bindings, never a new client-controlled authority.

The current wizard creates/saves encrypted sender accounts, so owners/admins can open it in PostgreSQL mode; members receive a clear sender-permission explanation. Assigned-sender reuse for ordinary members is a future extension, not a permission bypass. Shared Sheets operations remain operator-only.

## 7. Workspace and permission enforcement

The existing proxy remains the entry gate. Every page obtains a server-verified context, and data services recheck membership rather than relying only on a cached layout. SQL and Prisma queries scope by workspace; nested relations retain the existing composite foreign-key isolation. Missing or foreign campaign identifiers never return campaign content. Integration summaries require `integration:manage`, and CSV import requires `contacts:write`, same-origin user requests and a durable per-user rate limit (10 attempts per 10 minutes). Errors do not echo submitted rows, credentials or provider diagnostics.

No encrypted credential field, password, token, provider endpoint or raw secret is selected into dashboard output. Platform integration booleans are visible only to owner/admin roles and distinguish configuration presence from connectivity. HMAC tracking, suppression, fenced jobs, uncertain outcomes and ID-only SQS dispatch are unchanged.

| Mode | Available dashboard behaviour |
| --- | --- |
| Users + PostgreSQL | Workspace-scoped overview, records, CSV import, authorised sender wizard and existing settings |
| Operator + PostgreSQL | Explicit Basic credentials and database workspace binding; scoped records/wizard; no user-session switching or invitation controls |
| Operator + Sheets | Existing isolated wizard; PostgreSQL modules show unavailable notices, not invented zeros |
| Users + Sheets | Remains an invalid, fail-closed configuration |

## 8. Responsive design and accessibility

CSS implements desktop/sidebar, tablet and mobile breakpoints, bounded content width, responsive metric/integration grids and horizontally scrollable tables inside their panels. At narrow widths the sidebar becomes a Radix dialog drawer. No global horizontal-overflow hiding is used to mask layout problems. Requested 360/390/768/1024/1440/1920 widths remain targets requiring visual verification.

Semantic navigation, breadcrumbs, active-page indicators, labelled native workspace selection, visible focus outlines, tooltips in collapsed mode, skip link, table captions/headers, accessible status/error messaging and chart data alternatives are present. The mobile dialog traps focus and supports Escape; the profile disclosure supports Escape and focus return. Reduced-motion preferences disable dashboard animations/transitions. Motion is limited to subtle page entrance, sidebar transitions, hover states and skeleton opacity; chart line animation is disabled.

## 9. Tests and build results

| Check | Executed result |
| --- | --- |
| `npm run build` | Passed, including Prisma client generation and the production Next.js build; all new protected routes compiled |
| `tsc --noEmit` | Passed after the final code changes |
| `eslint --max-warnings=0` | Passed: zero errors and zero warnings |
| `node --test tests/*.test.cjs` | 31 passed |
| Real PostgreSQL integration suite | 32 passed, including four new dashboard tests |
| Fresh isolated PostgreSQL 17.7 migration checks | Both migrations applied, repeat deploy succeeded, no schema drift; two guarded fictional seed passes created no delivery jobs |
| User authentication/dashboard HTTP suite | 86 passed against the production build and disposable database |
| Legacy operator dashboard HTTP suite | 8 passed; no integration invoked |
| Offline Python scheduler/worker tests | 4 + 37 = 41 passed using the existing cached Python 3.12 runtime |
| Full npm audit | Zero low/moderate/high/critical advisories for the checked lockfile |
| Production-only npm audit | Zero low/moderate/high/critical advisories |
| Browser visual/responsive checks | Blocked: browser access host unavailable |

Dashboard tests cover zero-state analytics, UTC boundaries, 7/90-day inclusion, duplicate message observations, SES-only verified deliveries, initial-only campaign table statistics, cross-workspace exclusion, atomic imports, audit entries, suppression preservation and revoked memberships. Existing PostgreSQL tests retain concurrent claims/retries, ambiguous sends, suppression/event deduplication, roles/invitations, authentication and session coverage. HTTP checks include every sidebar destination, date selection, the relocated wizard, missing campaign handling, unauthenticated access, invalid origins, actual CSV import and contact isolation after workspace switching. The public landing and auth rendering checks remain in that suite. Tests used fictional records and local authentication mail capture; no email was delivered externally.

An early fixture used a non-envelope credential string and was corrected to use the existing authenticated-encryption helper. The first missing-campaign HTTP assertion assumed an unstreamed 404; the final suite verifies the actual Next.js streaming not-found contract. Both issues were resolved before the final passing run. Stale generated development route types were regenerated after adding the application layout; no TypeScript exclusions or lint suppressions were added.

Commands use the installed Node/npm CLI when PowerShell npm startup probes encounter restricted external paths. The isolated PostgreSQL harness required permission to start local processes outside the sandbox; it never uses an existing database URL. Browser discovery returned **“The browser access host is unavailable”**. Therefore rendered HTML and HTTP behaviour can be checked, but browser visual responsiveness, hydration interactions, hover appearance and screenshots are not verified.

## 10. Remaining planned modules

Campaign draft editing, pause/resume/delete and uncertain-delivery reconciliation; standalone sender management and member-assigned senders; contact-list CRUD, large import jobs and reporting exports; saved-template CRUD; mailbox conversation bodies/reply composition; standalone sequence editing; controlled resubscription; ownership-aware Sheets connection management; advanced analytics and operational alerts remain planned. Existing working editors, sending and automation paths were not replaced with simulated controls.

## 11. Known limitations and blockers

- Visual/browser testing is blocked by the disconnected browser access host. Keyboard interaction and focus behaviour rely on native/Radix primitives but need rendered-browser review.
- Next.js can return a 200 streaming shell before rendering a campaign not-found boundary; the final UI is generic and discloses no campaign. Tests check this framework behaviour instead of assuming every streamed not-found has a 404 status.
- Records and metrics refresh on navigation/date selection/page refresh; no polling, live notifications or real-time claim is made.
- Campaign status reflects stored state, which may need future lifecycle reconciliation. Open/click events are observations, not proof a human read a message.
- Integration configuration presence does not verify IAM, provider connectivity, queue deployment, sender grants, billing or live mailbox access.
- Prior authentication, ingress, key-rotation, retention, RLS, consent and operational readiness limitations remain. No exactly-once-delivery or production-readiness claim is made.

## 12. Recommended next phase

First complete rendered browser review at all target widths, then add reusable encrypted sender management and assigned-sender permissions so members can create campaigns safely. Follow with draft lifecycle/actions, large contact/list workflows and an audited reconciliation interface for uncertain deliveries. Reuse current scoped services and extend real PostgreSQL tests before enabling each mutation. Keep cloud/provider validation separate and explicitly authorised.
