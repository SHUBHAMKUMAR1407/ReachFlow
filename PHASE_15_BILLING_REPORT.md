# ReachFlow · Phase 15 billing and usage management

## Scope and adoption

This phase extends the existing verified-user, active-workspace and PostgreSQL architecture. I reviewed AGENTS.md, the prior development reports through Phase 14, the local Next.js guidance, membership and session handling, the send admission path, contact persistence and the role matrix. The earlier implementation already provided billing permissions, workspace ownership and provider-side delivery limits.

Public pricing is at `/pricing`. The landing navigation links to the comparison, registration and sign-in flows. A paid choice carries the plan and interval to `/app/billing`. The onboarding flow can also recover the selection from the same browser tab for 30 minutes. Selection is a preference only. It cannot grant access.

Open **Billing** in dashboard preferences or workspace settings. The dashboard shows the effective tier, Stripe status, trial or period end, cancellation state, usage, remaining capacity, near-limit warnings, plan choices, invoices and billing activity. The public comparison and embedded plan picker share one catalog and responsive component. New loading, empty, provider-unavailable, reauthentication, success, and recovery states use the dashboard design. Hosted actions require owner confirmation.

No real payment, email delivery, rollout, push or production database operation was performed. Stripe account credentials were unavailable. The tests used generated fixtures and a deterministic in-process Stripe transport.

## Catalog and policy decisions

The initial prices, trials and allowances are proposed defaults. Edit `src/lib/billing/catalog.ts` for initial values, or use **Platform administration → Configure plans** for persisted overrides. USD prices are integer cents per entire interval. Trial length ranges from 0 to 90 days. Price changes need corresponding test-mode Stripe prices. The backend checks the billed amount, currency, interval, price shape, quantity and test mode. Existing subscriptions retain their contracted Stripe price. Global changes to features and limits take effect at the next authorization check.

| Tier | Monthly / annual USD | Trial days | Emails per UTC month | Active / new contacts per UTC month | Seats | Owned spaces |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Free | 0 / 0 | 0 | 1,000 | 500 / 500 | 3 | 2 |
| Starter | 19 / 190 | 7 | 10,000 | 2,500 / 2,500 | 5 | 3 |
| Professional | 49 / 490 | 14 | 50,000 | 15,000 / 15,000 | 12 | 5 |
| Business | 119 / 1,190 | 14 | 200,000 | 50,000 / 50,000 | 40 | 10 |
| Enterprise | 299 / 2,990 | 0 | 1,000,000 | 250,000 / 250,000 | 150 | 50 |

- A workspace without a billing row receives Free. Existing data stays available. New quota-consuming actions can be blocked for pre-existing workspaces over Free limits. Review defaults before enabling the migration in another environment. The highest eligible plan owned by the user sets the owned-workspace cap. Joined workspaces do not consume ownership allowance.
- Active contact capacity and new contacts per UTC calendar month are separate controls. Archival releases active capacity. Creating or importing a new record consumes a monthly slot. Editing existing contacts does not. Quota checks cover the contact form, transactional import repository and direct PostgreSQL campaign ingestion.
- Seats include active memberships and distinct, unexpired pending invitation addresses. The server checks reservations, verified acceptance and reactivation. Owned workspace creation and ownership transfers check the receiving owner's capacity.
- Email usage counts distinct jobs at the existing provider-call boundary within each UTC calendar month. Same-month retries of one job count once. This is a conservative admission metric and can include failed or uncertain delivery. It also captures historical attempts stored before this migration. The dashboard warns at 80% and at the limit. The paid history panel covers six UTC months.
- Delivery rechecks the allowance under the sender lock at claim and at the transition to sending. An exhausted budget delays eligibility by an hour. A claim that loses the final slot returns to retry without consuming an attempt or recording a provider call. The existing consent, withdrawal, opt-out, bounce, suppression, sender readiness, provider capacity, tracking and pause checks still apply. Scheduled work can exceed the current allowance in the queue. A plan change cannot recall a call already in flight.
- The feature switches cover workflows, analytics CSV and usage history. Defaults keep existing workflow and report access under normal role checks. History starts on the paid tiers. Disabling workflows blocks design saves and activation, keeps pause/cancel controls available and stops new provider admission for workflow jobs.

## Authorization and storage

The user session determines the workspace. The request must match that workspace, and administrative actions recheck live membership in the transaction. Owners manage billing. Admins can inspect status, invoices and usage. Other roles lack billing access. The existing origin check, rate limiter, current-password or recent OAuth check, and secure server-side permission checks apply. The browser receives invoice summaries, owner-only hosted destinations and sanitized status fields. Payment cards go directly to Stripe. No raw card, bearer key, webhook secret or complete provider payload is persisted.

The optional site administrator is the exact user ID configured in `BILLING_ADMIN_USER_ID`, also required to own the selected workspace. This role can maintain the five global tier definitions, inspect platform totals by tier/status, and suspend or restore paid entitlements locally. A suspension changes effective access. Remote renewal continues until explicitly canceled. Cross-workspace summary results contain counts only. To manage another workspace directly requires its own owner session. Operator and legacy Sheets dashboards have no subscription controls.

The additive migration `prisma/migrations/202612280001_billing/migration.sql` creates four tables:

- `BillingPlan` stores validated catalog overrides.
- `BillingAccount` binds at most one current customer, checkout and subscription to one workspace. It records the active price, period, status, trial use, cancel flag and administrative hold.
- `BillingOperation` records unique command IDs and scopes successful requests to their workspace.
- `BillingEvent` stores unique Stripe event IDs, type, processing status and timestamps. The existing audit log records actor and action within the same transaction. No raw event body is retained.

Usage comes from existing delivery, contact, invitation, ownership and membership data. The migration adds no sending jobs and requires no customer backfill. The production build regenerated the Prisma client. Only disposable migration targets were exercised.

## Stripe test configuration

The native server transport uses the Stripe v1 REST API with the pinned `2025-09-30.clover` version, a test secret key, request timeouts, per-mutation idempotency keys and restricted redirect hosts. The supported components are subscription Checkout, Customer Portal payment-method update, subscription updates, invoice listing and signed webhooks. The UI remains usable for local tracking while test configuration is absent.

For a future sandbox exercise, supply these variables through private server configuration. No values belong in the browser, client bundles, Git or this report.

| Key | Purpose |
| --- | --- |
| `AUTH_MODE=users` and `PERSISTENCE_MODE=postgres` | Existing authenticated PostgreSQL mode |
| `AUTH_URL` | Existing canonical application origin for return links and origin validation |
| `STRIPE_SECRET_KEY` | Test secret with `sk_test_` prefix. The transport rejects live keys. |
| `STRIPE_WEBHOOK_SECRET` | Signing secret for this test webhook endpoint |
| `STRIPE_PRICE_<TIER>_<INTERVAL>` | USD recurring price IDs for STARTER, PROFESSIONAL, BUSINESS and ENTERPRISE. Use MONTHLY and ANNUAL for each tier, for example `STRIPE_PRICE_STARTER_MONTHLY`. |
| `BILLING_ADMIN_USER_ID` | Optional platform administrator's verified user UUID |

Configure one test-mode Stripe customer portal with payment-method updates enabled. Restrict other self-service changes to avoid out-of-band prices. The webhook endpoint is `POST /api/billing/webhook`. Subscribe to checkout session completion, expiry and asynchronous payment outcomes, customer subscription lifecycle events, and invoice finalization, payment, action-required, failure and void events. Use the same test account and a compatible snapshot API version. Configure plain USD licensed recurring prices, quantity one, billed every month or year. No Stripe account settings were modified during development.

## Lifecycle and reliability

A single workspace billing lock serializes provider commands, reconciliation and the workspace deletion guard. Command IDs, account versions and Stripe idempotency keys protect retries. Hosted Checkout binds the locally selected workspace to an application-created customer and server-verified price. The success redirect grants no entitlement. Owners can reopen the same checkout, close a pending session or refresh Stripe status. Deletion requires the current checkout and subscription to have ended. Existing subscriptions change in place with immediate proration and payment confirmation. Cancellation is scheduled for period end and can be reversed while pending. Billing history shows up to 24 recent USD invoices, payment status and amounts. Card updates use the hosted portal.

The webhook route bounds the payload, verifies the exact signed bytes with HMAC-SHA256, checks a five-minute timestamp window, supports multiple v1 signatures and rejects live objects. A stored customer mapping, workspace reference, subscription item and test price bind each update. The server retrieves current Stripe state under the same lock used for subscription changes. Event insertion and state changes commit together. Duplicate event IDs are acknowledged once, out-of-order payloads do not overwrite newer state, and retryable processing failures return a non-success response. Authorized owners can explicitly reconcile if an event was delayed. Active and trial access expires at the recorded boundary. Overdue, unpaid, incomplete, paused, suspended or ended agreements fall back to Free until an eligible status is confirmed.

Reference material: [Checkout](https://docs.stripe.com/api/checkout/sessions/create), [subscription changes](https://docs.stripe.com/api/subscriptions/update), [billing portal](https://docs.stripe.com/api/customer_portal/sessions/create), [webhook signatures](https://docs.stripe.com/webhooks/signature), [idempotency](https://docs.stripe.com/api/idempotent_requests).

## Validation evidence

Before changes I reran the Phase 8–14 regression suite. ESLint, TypeScript, 31 unit tests, 91 PostgreSQL tests, 173 authenticated HTTP/rendering checks and eight operator checks passed. These covered campaign/contact management, email design, templates, automation, analytics, sender/domain management and team access.

| Final check | Result |
| --- | --- |
| `npm run lint` | Passed, zero warnings |
| `npm run typecheck` | Passed |
| `npm test` | 31 passed |
| `npm run build` | Prisma generation, production compilation, Next.js type check and 36 pages passed |
| Isolated PostgreSQL 17 harness with HTTP enabled | 95/95 database tests, nine migrations, repeat application, drift check and two job-free seed passes |
| Production HTTP/rendering harness | 181 authenticated/public checks and 8 isolated operator checks passed |
| Whitespace check on selected modified tracked files | Passed. Git reported the existing line-ending conversion notice for the Prisma schema. |

The new tests in `tests/database/billing.test.ts` cover signature byte integrity, clock skew, rotated signatures, rejecting live events, price confirmation, checkout concurrency, recovery of an open checkout, expiring checkout, workspace deletion protection, webhook deduplication, failed-event rollback and retry, trial activation, renewal, delayed events, upgrade and downgrade, payment failure and recovery, payment-method portal, scheduled cancellation and reversal, ended subscriptions, invoice ownership, downgrade on expiry, plan configuration, admin scope, ownership limits, invitation reservations, archival, tenant isolation and stale permissions. The delivery regression in `tests/database/delivery.test.ts` exercises two claimed jobs competing for a final slot, verifies one admission and checks that the deferred job has no provider-call record. HTTP checks exercise the public pricing tiers, dashboard rendering, role and workspace mismatches, unconfigured billing and rejection of unsigned webhook requests. The harness strips inherited payment configuration and uses local synthetic data.

During validation I removed an unused import, narrowed nullable lease tokens in the delivery test and corrected an admin test that temporarily created a workspace with no owner. I added checkout closure and deletion guards, extended the offline lifecycle and admin tests, then repeated the production build and database/HTTP runs. The disposable database harness stopped its local servers and retained temporary test directories under the ignored test folder.

## Remaining limitations

- The HTTP adapter and provider response assumptions have **offline coverage only**. Actual Stripe sandbox Checkout, authentication challenges, proration, invoice links, portal configuration, delivery retries and webhook connectivity still require a configured Stripe test account. Synthetic success responses cannot establish Stripe account compatibility. Test keys were absent throughout this work.
- Authenticated rendering checks covered the production pages. Browser interactions, keyboard navigation, mobile screenshots, and the complete registration-to-hosted-checkout round trip remain unverified.
- This implementation assumes a single recurring USD subscription item per workspace, licensed quantity one and one test Stripe account. It has no per-seat overage charges, taxes, coupons, multi-currency, refund workflow or usage-based invoicing. A trial is available once per workspace when configured.
- Failed payment handling follows the authoritative Stripe subscription state. Stripe controls retry timing. There is no automatic outbound dunning email or periodic polling job. The owner can refresh manually. If reconciliation is unavailable, access falls back to Free when the recorded period expires.
- Platform suspension is local. Billing follows the workspace through ownership transfer, so the new owner can manage the existing customer. Completed external requests and jobs already at the provider boundary cannot be rolled back by a workspace transaction. Provider requests are bounded and serialized but can hold a connection during Stripe latency. The command and event ledgers are append-only and need a retention policy at scale.
- Owner dashboards display in-app usage notifications. Local usage depends on retained database records. Historical hard deletes would affect reports. No browser notification service, general ledger, external metering stream, automatic price creation, live-mode support or production deployment is included.
