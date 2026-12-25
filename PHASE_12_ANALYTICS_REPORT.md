# ReachFlow Phase 12 - Advanced analytics and reporting

## Where to use it

Open **Analytics** at `/app/analytics` in an authenticated PostgreSQL workspace. Campaign details link to the individual report. A saved workflow links to its automation report. The earlier campaign review, workflow history, follow-up rules and dashboard remain available. Legacy storage mode retains its existing notice.

1. Choose the inclusive UTC dates and a day, Monday-start week or calendar month. The default is 30 days and the maximum is 366 days. Filters stay in the URL.
2. Use the campaign or workflow table to search, sort and page. Select two to five rows on the current page to compare volumes and rates. Open a name to examine a single campaign or workflow. The delivery log offers status filters and search by campaign name or recipient.
3. Switch the trend chart between delivery, engagement, first recorded signals and, for workflows, execution outcomes. The chart has series controls, a date inspection slider, tooltips and a tabular alternative. Empty windows, loading and failed requests have separate states.
4. Owners and admins can export the selected report from `/api/manage/analytics`. Exports use the same query filters and ordering across all matching pages. The campaign CSV includes message outcomes, audience metrics and rates. The automation report includes run outcomes and an additional step table for one selected workflow. Delivery CSV contains per-job status, step, recipient, attempts, supported observations and redacted reason categories. Exports use the existing quoted, spreadsheet-safe CSV encoder and a 25,000-row ceiling.

## Measurement rules

| Measure | Calculation and evidence |
| --- | --- |
| Campaign inventory | Workspace campaigns and workflows are counted separately. The filtered table includes records created during the window, records with matching messages or enrolments, and explicitly selected records. |
| Sent | One persisted SENT job with a known acceptance timestamp, including follow-ups. Repeated attempts and provider SENT notifications do not add sends. Undated acceptances are flagged separately. |
| Delivery | Distinct jobs with SES delivery evidence. Acceptance through SMTP or SES alone does not establish delivery. An absent callback leaves delivery unknown. |
| Negative outcomes | Terminal failed jobs, suppression, uncertain outcomes, SES rejection, bounces and complaints retain separate counts. Provider signals can overlap job states. The delivery log shows allowed diagnostic categories, with a fallback when details are absent. |
| Opens and clicks | One observation per eligible accepted job per signal, divided by tracked accepted jobs. Automated scanners, image caching and privacy proxies affect these estimates. The dashboard identifies tracking coverage and uses N/A when no denominator exists. |
| Replies, complaints and unsubscribes | Message-linked observations divided by accepted sends. Replies depend on mailbox evidence. New token-based opt-outs have a message reference. Older contact-only and manual events stay unassigned and appear as a workspace-level note. |
| Dates | Sent jobs use their send time. Other jobs use the last recorded state update. The cohort includes late events received through the report snapshot. The first-signals chart groups the earliest eligible observation by its event date within the selected range. Late signals outside the chart window can still change the send cohort. No extrapolation fills in missing provider events. |
| Links | Each tracked message contributes at most one click per destination and step. Only fingerprints matching static anchors in the selected email content receive link numbers. The report displays positions and counts without disclosing destination URLs. |
| Automation | Enrolments use the recorded consent timestamp. The selected enrolment cohort shows current completed, active, failed or uncertain, cancelled and other stopped outcomes. A workflow with no email jobs can still have enrolments. Per-step reach uses distinct recipients with a trail entry, including yes/no decisions. Mail performance uses the separate message window. |

## Architecture and access

- `src/lib/management/reports.ts` implements the shared PostgreSQL report and CSV service. It rechecks live workspace membership inside a repeatable-read transaction. It resolves each selected ID in that workspace and binds filter values. Unknown fields, invalid identifiers, duplicate keys, unsupported sorts and invalid ranges are rejected.
- The query reduces events to one observation per job and type before joining to message totals. Workspace and recipient predicates protect attribution. Message and enrolment aggregates are independent so a multi-step sequence cannot multiply run counts. PostgreSQL performs the grouping, sort and pagination. The UI uses 15 rows per page and fills missing time buckets with zeroes. The chart components receive aggregate points.
- Workspace members have aggregate access. Recipient reports and CSV exports require the existing audit-read permission. The earlier campaign page masks addresses for members and its CSV handler rechecks export rights. CSV responses use private, no-store headers.
- The existing processor associates newly issued unsubscribe tokens with their job. The public opt-out path retains the earlier consent and suppression behaviour. New tracking records respect disabled tracking, withdrawal, archived contacts and suppression. Click grouping uses a campaign-and-step-scoped digest. Provider diagnostics and raw tracking destinations stay out of report results.
- The existing verified SES notification route records explicit rejections and allowlisted bounce classifications. The reporting path consumes stored SMTP, SES, engagement, mailbox and workflow evidence. It does not contact a provider, send campaigns or change worker schedules.
- Existing management, API and dashboard components were extended. The report UI uses the ReachFlow dashboard shell, responsive grids, scrollable tables, accessible controls, chart data tables and per-route loading and error components.

## Database migration

The additive `analytics` migration adds REJECTED to EmailEventType, a nullable unsubscribe token job reference protected by a workspace-composite foreign key, and workspace-leading indexes on token job, job send and update times, and recipient consent time. No historic event or existing consent was rewritten. Legacy tokens remain valid without job references. The new schema requires the migration before using the new code against an application database.

The test harness applied the six migrations to a disposable local PostgreSQL cluster, repeated application, checked status and schema drift and ran two offline seeds. No application or production migration was executed.

## Validation evidence

Before implementation I read AGENTS.md, reviewed the prior development reports and installed Next.js guidance, inspected the current schema, dashboard queries, workflow scheduler, job processor, provider events and tracking logic. The Phase 8-11 baseline passed ESLint, TypeScript, 31 Node tests, 62 PostgreSQL tests, 130 authenticated HTTP/rendering checks and 8 isolated operator checks.

| Final check | Observed result |
| --- | --- |
| ESLint with zero warnings | Passed |
| TypeScript without emit | Passed |
| Production build and Prisma generation | Passed, 34 static pages |
| Node unit and security suite | 31 passed |
| Disposable PostgreSQL integration suite | 72 passed |
| Authentication HTTP and server-rendering checks | 137 passed |
| Isolated operator checks | 8 passed |
| Prisma migration deployment, repeat deployment, schema drift and seed repeatability | Passed on disposable databases |
| Offline React rendering | 9 populated renders covering three views and 1, 7 and 366 daily points. Checked accessible chart control markup, escaping, rates, comparison markup and recipient visibility. |
| Git tracked-diff whitespace check | Passed with line-ending notices |

The new integration tests exercise duplicate observations and replays, late and future signals, missing evidence, disabled tracking, opt-out attribution and withdrawal, permanent bounces, SES rejection, uncertain outcomes, workspace boundaries, membership downgrade and revocation, formula-safe CSV, pagination, sorting, filtering, comparisons, UTC midnight boundaries, branch paths and enrolled contacts without jobs. A Phase 11 mock-provider test now verifies the analytics output of its two accepted sends. Authenticated HTTP coverage includes the report page, selected workflow, CSV headers and rejected inputs.

Validation caught a timezone mismatch at UTC midnight. The report transaction now uses UTC for both bound date parameters and SQL buckets. A separate enrolment-only chart test exposed a null aggregate when one half of a full join was empty. Coalescing both halves preserved the run statistics. The final suite passed after those corrections.

All testing used local synthetic data, offline capture and mocked delivery. The existing staged and unstaged work was retained. No real email was sent, credentials changed, production data touched, application migration applied, deployment made, commit created or changes pushed.

## Remaining limitations

- Server rendering and HTTP behaviour were checked. Browser pointer interactions, focus order, screen readers and visual layout across desktop, tablet and phone widths still need an interactive pass.
- Live AWS SES, SMTP, webhook subscriptions and mailbox coverage were not exercised. Missing delivery proof, missing opt-out references and incomplete failure diagnostics cannot be recovered from earlier records. Unknown provider outcomes require reconciliation.
- The sender cohort includes all recorded follow-ups. A message is the counting unit. One person may have multiple sends. Removing tracking eligibility prevents current reporting of historical opens and clicks for that campaign. Previously recorded events are retained.
- Link rankings inspect at most the first 101 destination groups in click order. Historical events without the new fingerprint, personalised URLs or changed HTML may not map to a link position. Overall distinct click counts can exceed the displayed link coverage.
- The report reads the live ledger on demand. There is no scheduled report email or background export. Comparisons are bounded to five selections, interactive pages to 15 rows and a date query to 366 days. Large-workspace production latency, query plans and concurrent export load have not been benchmarked.
