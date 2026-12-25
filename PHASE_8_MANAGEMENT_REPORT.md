# ReachFlow Phase 8 — Campaign and contact management

The authenticated PostgreSQL dashboard now supports campaign review and contact management end to end. Work is local and uncommitted. This report includes functionality already present in the working tree and identifies the additions made during this pass.

## Campaign management

The campaign table supports search, status and creation-date filters, ordering, archived records and 25-row pagination. Search now matches subjects as well as names. Scheduled time appears in UTC. Draft editing uses revision checks. Duplication creates a draft. Pause, resume, cancellation and archiving follow the existing lifecycle rules. The database uses RUNNING for running campaigns and COMPLETED for completed campaigns.

Campaign details use persisted recipients, job outcomes, tracking events and audit history. The report distinguishes provider acceptance from verified delivery, shows opens, clicks, replies, failures and suppressions, and supports CSV download.

**New safe test mode** is available in the review step of the composer, including before a sender is configured. It validates contact and list ownership, deduplicates the audience, excludes archived contacts and active suppressions, and checks personalization across the initial message and active follow-ups. It renders a sample for the first eligible address using the same substitution and escaping functions as the worker. The existing sandboxed preview blocks remote assets and tracking. The test returns before draft, recipient, audit or job creation. It never invokes a provider. Explicit launch and scheduling retain separate confirmation and operational checks.

## Contact management

The contact table now opens a profile with identity, company, phone, job title, subscription state, tags, list memberships, custom fields and the latest 100 recorded email events. List and tag links open filtered segments. Named field controls replace hand-editing JSON. Selected contacts can be added to or removed from lists directly from filtered results.

CSV import includes mapping, preview, per-row validation, normalized duplicate detection, skip/update handling and a downloadable error report. Updates retain unrelated custom fields and validate field and tag lengths. A positive opt-out on a duplicate is respected even in skip mode. Archived records remain archived. The advanced importer accepts up to 500 rows and 30 source columns, with 1 MB limits on both file and encoded request.

Search covers both names, email, company, job title and phone. Combine it with tags, list membership, archive and suppression filters. Filtered export covers all matching pages up to 5,000 contacts, with lists, tags, suppression and JSON custom fields. Larger exports require narrower filters. CSV cells use the existing spreadsheet formula protection.

Workspace owners and admins can record an unsubscribe from a contact with evidence. The transaction verifies the current address, protects existing active suppression reasons, records activity and audit history, and marks corresponding recipients unsubscribed while retaining bounce and complaint states. Existing manual suppression management remains available.

## Data, permissions and UI

Reviewed the staged management migration and Prisma schema against the existing migrations. The current tables, indexes and composite tenant keys cover this work. No additional migration was needed. Tests applied migrations only to disposable loopback PostgreSQL clusters.

Management requests use the verified session or bound operator context. Services recheck membership and permissions, scope queries by workspace and validate identifiers, filters, transitions and record inputs. The API checks JSON content type, malformed bodies and request size. Invalid page filters offer a reset link. The dashboard uses existing navigation, scrollable tables, loading and empty states, dialogs, status messages and responsive form layouts.

## Validation

| Check | Result |
| --- | --- |
| ESLint with zero warnings allowed | Passed |
| TypeScript with no emit | Passed |
| Production build with Prisma generation and Next.js Turbopack | Passed, 34 static pages generated |
| Node unit and security tests | 31 passed |
| Disposable PostgreSQL integration tests | 46 passed |
| Migration deploy, repeat deploy, schema drift and two fictional seed runs | Passed |
| Authentication and management HTTP/rendering suite | 99 checks passed |
| Isolated operator dashboard HTTP suite | 8 checks passed |
| Unstaged diff whitespace check | Passed with a Git line-ending notice for management.css |

New checks cover personalized test output and zero draft/job/event creation, foreign-workspace rejection, unsubscribe permissions and repeat requests, suppression preservation, partial CSV updates, duplicate flags, field limits, filtered multi-page export, formula escaping, list assignment and invalid filters. HTTP tests used fictional records and local mail capture. No real email was sent, no credentials were overwritten and no deployment or push occurred.

## Remaining work

- Verify responsive layouts, keyboard navigation, dialog focus and interactive editor behavior in a browser. HTTP rendering checks covered the production app. Visual review at mobile, tablet and desktop widths is pending.
- The draft audience is capped at 1,000 contacts. The composer picker loads up to 1,000 contacts and 1,000 lists. Larger audiences and exports would need paginated selection and background processing.
- Test mode checks a point-in-time audience and renders an example. It does not connect to providers or check inbox placement. Live SES, SMTP, worker and webhook operation remain unverified. Provider credentials and external infrastructure were outside this local run.
