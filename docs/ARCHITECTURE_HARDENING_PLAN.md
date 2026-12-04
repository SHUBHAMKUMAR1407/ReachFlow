# ReachFlow architecture hardening plan

This plan is deliberately not implemented using process memory or Google Sheets locks. Signed public tracking is implemented in this phase. The following work needs persistent application data and explicit ownership contracts.

## 1. Durable delivery and idempotency

Introduce tenant, campaign, recipient, sequence-step and delivery-attempt records. Give each intended send a database-enforced unique key `(tenant_id, campaign_id, recipient_id, sequence_step_id)`. Allocate stable message IDs when creating the intended send rather than regenerating them on SQS retry.

Use a transactional outbox to record work with campaign changes. Queue messages carry intended-send identifiers, not entire unbounded recipient lists or credentials. Workers claim sends with conditional updates and expiring leases, and persist outcomes, retry counts, provider message IDs and attempt timestamps. Isolate failures per intended send using SQS partial-batch responses and retain the DLQ.

A provider may accept a message before the worker crashes or the outcome transaction commits. A unique database key alone cannot guarantee exactly-once external delivery. Record uncertain outcomes and reconcile provider events; retry only under an explicit policy, using provider idempotency features where actually supported. Never use an in-memory set or a claimed Sheets row as a durable guarantee.

Acceptance tests: simultaneous workers claim one send; queue replay does not resend completed work; crash before provider call is recoverable; ambiguous acceptance is recorded and reviewed; suppression during a lease prevents delivery; DLQ replay preserves stable identity.

## 2. Complete unsubscribe and suppression lifecycle

Create a tenant-scoped suppression table keyed by normalized recipient identity, with reason, source, creation time and audit history. Unsubscribe, complaint, permanent bounce and operator suppression must converge on this table. Define global-versus-list suppression policy explicitly; a reply is not itself consent to more follow-ups.

Use a signed, stable recipient/list token independent of mutable tracking emailId or spreadsheet row numbers. A GET link renders a confirmation page without mutation so link scanners do not unsubscribe recipients inadvertently. A deliberate POST persists an idempotent suppression; implement and test the standardized one-click POST contract before advertising it through List-Unsubscribe headers. Never use a placeholder URL as a working unsubscribe claim.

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

Unsigned historical pixels still return an image but cannot write state; unsigned historical click links now return 403. Changing the signing secret invalidates previously signed links. Plan rollout and any controlled reissue deliberately; there is no insecure legacy bypass. Long-lived observation links have no timestamp expiry in this phase; key versioning/rotation and a durable event ledger should be designed together.
