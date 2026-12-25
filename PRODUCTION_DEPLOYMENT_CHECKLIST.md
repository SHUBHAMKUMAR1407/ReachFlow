# ReachFlow Phase 17 deployment checklist

**Phase 16 decision — NO-GO.** This checklist describes work for authorized operators. It grants no authority to deploy, switch Stripe to live mode, contact users, enable cron or deliver mail. Mark a box only with an evidence link, approver and UTC date in the release record. Secrets belong in the environment's secret store.

## 1. Resolve release blockers

- [ ] Engineering and security own triage of the remaining npm advisories. Record exact dependency paths, patched releases, active exposure and the review decision. Re-run the whole suite with the reviewed lockfile. A green compiler does not close an advisory.
- [ ] A second reviewer checks tenant scoping, provider privacy, seat quotas, auth hooks, billing role changes, raw webhook verification and suppression on the release revision. Review the operator, legacy Sheets, Lambda and alternate entry points separately. Record which are disabled.
- [ ] Product approves pricing, allowances, trial durations, over-limit handling, grandfathering, support for downgraded tenants, and UTC boundaries. Review workspaces that would exceed Free policy before adoption.
- [ ] Provider owners supply isolated sandbox evidence for checkout, portal, renewal, SCA challenges, failed payment recovery, cancel/restore, repeated signatures, authorized sender setup, invalid identities and provider event reconciliation. The adapter enforces test payments. Taking money would require separate approved development and review.
- [ ] Product, accessibility and QA owners accept real-device testing, screen-reader testing, full registration and recovery, team administration, mobile editing, long campaigns and keyboard controls on the target browsers.
- [ ] Operations confirms rollback rehearsal, an encrypted backup restored in isolation, point-in-time recovery, measured recovery objectives, observability, load headroom and incident staffing. Record open issues and obtain explicit release approval.

## 2. Environment separation

**Staging** uses a separate database and identities. Use synthetic verified accounts and fictional domains, isolated loopback or test-only mail capture, disabled workers, synthetic Stripe events and a test account. Deny outbound SMTP, SES and Google Sheets access unless covered by a separate sandbox exercise. Never point staging at the production queue, databases, tenant secrets or recipient lists.

**Production candidate** must use the same immutable build and migration files as the approved staging revision. Keep payment actions disabled while the integration is test-only. Keep workspace/account sending paused until sender identity, consent, quota, verified health and operational controls are signed off. The public premium prices and marketing claims require business approval.

| Configuration | Check without printing values |
| --- | --- |
| `PERSISTENCE_MODE=postgres`, `AUTH_MODE=users` | Require both in the launch environment. Missing modes can select the legacy Sheets/operator paths. Do not expose Basic/operator compatibility APIs to public users. |
| `DATABASE_URL` | Private TLS PostgreSQL with verified certificate, least-privilege runtime role, separate migration role and bounded pool budget. Account for all replicas and workers. |
| `AUTH_URL`, `AUTH_SECRET`, `NEXT_PUBLIC_BASE_URL` | Use the approved HTTPS origin, exact OAuth callbacks and independent high-entropy auth secret. Public variables are compiled into the browser. Allowlist trusted ingress and discard spoofed forwarding headers. |
| `AUTH_SMTP_*` and OAuth | Staging mail capture only. Verify registration, recovery, team invitations, expiry, revocation and account recovery under the approved policy. Configure only approved identity providers. |
| `EMAIL_CREDENTIALS_ENCRYPTION_KEY` | Protected 32-byte key in the format expected by the sender credential service. Back it up separately. Rehearse decrypt/rotate/re-encrypt and recovery. Never replace it in place without a coordinated migration. |
| `TRACKING_SIGNING_SECRET` | Stable secret distinct from session, webhook and encryption keys. Confirm unsubscribe and suppression still work with tracking off. Retain verification capability for issued links. |
| `WORKER_SECRET_TOKEN` | Long random private worker credential, distinct per environment. Restrict network access, protect schedules, cap concurrent drainers and record last successful outbox drain. |
| `CRON_SECRET_TOKEN` | Private cron authorization. Keep cron separate from worker admission. Verify endpoint schedules against reviewed worker code before enabling. |
| `READINESS_TOKEN` | Dedicated bearer credential, 32 or more characters. Send only in a private authorization header. Keep it distinct from worker and login credentials. |
| Provider identities | Review the Phase 13 report. Confirm approved from/reply-to addresses, DNS, SES region/sandbox, quotas, verified SMTP transport, AWS least-privilege identity, mock reply handling and webhook configuration. Avoid unused static credentials. |
| Stripe | Review Phase 15 server-only test keys, matching USD price IDs, webhook signing secret, portal configuration and optional `BILLING_ADMIN_USER_ID`. Keep live keys absent. No credential values appear in this document. |

- [ ] Validate config without logging values. Apply managed TLS and HSTS after HTTPS readiness. Enforce request size, timeout, connection and IP budgets at the gateway, including public tracking endpoints. Confirm trusted origin, first-party cookies, no-store responses and TLS termination in staging. Do not cache authenticated HTML, RSC payloads or exports at a shared CDN.
- [ ] Keep tracking links and billing, auth and session callbacks out of access-log query strings. Redact authorization, cookies, tokens, entire request bodies, recipient identities, invoice links, OAuth verification URLs, credentials and raw provider messages in application, ingress, database and APM logs.

## 3. Build and migrations

1. Review the staged and unstaged diff, ignored test fixtures and package lock. Build from an approved clean release artifact. Use supported Node and npm versions, a secure registry and a locked install. Rehearse `npm ci`, Prisma generation, `npm run lint`, `npm run typecheck`, `npm test` and `npm run build`. Verify static assets and the public directory accompany standalone output. Set a sensible memory/worker cap on the build host.
2. Run `npm run test:db` on a disposable machine with the fictional fixture and HTTP switches in the QA report. Confirm the expected migration count, repeat application, zero schema drift, seed idempotency and fresh production login. Keep the seed and test harness away from customer databases.
3. Before staging rollout, rehearse restoring an isolated copy and applying the reviewed migration set. Check `npx prisma migrate status` and inspect SQL and query plans. The Phase 16 event index is additive. A normal index build can block writes on a large event table. Benchmark lock duration against a representative copy and arrange a maintenance window or separately reviewed online-index procedure. Set bounded lock and statement timeouts. Avoid running concurrent migration jobs.
4. For an approved release only, obtain the backup evidence below, pause new admission and drain or fence workers. Use one migrator with `npm run db:migrate`, check status, drift and indexes, then start the matching application. Do not use development migrations, reset, schema push or sample seeds on a production database. Verify the previous app remains compatible with the additive changes before routing traffic.
5. Validate `GET /api/health/live` (204) and protected `GET /api/health/ready` (204). The readiness probe checks PostgreSQL access and required workspace/billing columns. A missing or wrong credential returns 401. Unsupported persistence or an unavailable database returns 503 without diagnostics. The probes do not certify mail, worker or billing health.
6. Rehearse supervised staged canaries with fictional tenants, verified permissions, draft preview, suppressed recipient exclusion, invoice isolation and contact export. Review errors, session invalidation and p95 latency before the next canary. Re-enable a worker only after verifying that no second environment can claim the same jobs. No production migration or traffic change has been authorized here.

## 4. Backup and recovery runbook

- [ ] Database owner records the protected recovery location, retention policy, recovery point objective (RPO), recovery time objective (RTO), last successful snapshot and tested restore time. Proposed initial objectives for approval are **15 minutes RPO and 4 hours RTO**. These are targets.
- [ ] Use a managed encrypted physical backup with continuous WAL archiving for point-in-time recovery and a separate periodic encrypted logical backup. Protect the encryption key separately. Preserve the migration directory and release manifest with the recovery record. Protect billing mappings, consent evidence, token hashes, attempts, suppression state and webhook IDs as sensitive data.
- [ ] Run logical backup with PostgreSQL tools compatible with the server version and named, access-restricted service profiles. No inline credentials. Examples for a database administrator on an approved isolated restore system:

```sh
pg_dump --dbname=service=approved_backup_source --format=custom --no-owner --no-acl --file=reachflow-rehearsal.dump
pg_restore --list reachflow-rehearsal.dump
pg_restore --dbname=service=empty_isolated_restore --exit-on-error --single-transaction --no-owner --no-acl reachflow-rehearsal.dump
```

- [ ] Verify the destination is empty, disposable and network-isolated, and disable workers, real SMTP/SES, inbound hooks, cron, Sheets, billing and OAuth before restoration. Secure the dump and listing. Verify integrity by checksum or managed snapshot verification. Restore encrypted backups using a separate authorized key path. Validate migration status, tenant counts, indexes and FK constraints, synthetic decryption, suppression, credentials metadata, roles, tenant separation and invoice mappings. Record restore start, recovered timestamp, end, missing interval and operator.
- [ ] Reconcile provider admissions since the recovery point before any restart. Reapply recorded unsubscribes, complaints, withdrawals and revoked memberships. Treat uncertain jobs as quarantined. Never bulk reset them to pending. Reconcile billing from authoritative provider state and dedupe events. Invalidate sessions and outstanding capabilities as appropriate. Rotate compromised secrets through the approved recovery procedure. Preserve forensic evidence with restricted access.

## 5. Monitoring, rollback and release decision

| Monitor | Initial alert or action to calibrate in staging |
| --- | --- |
| Live/ready, response time and HTTP errors | Two failed probes or a five-minute elevated 5xx rate. Distinguish 401 probe misconfiguration from 503 dependency failure. Track response p50, p95 and p99 per route family. |
| PostgreSQL | Alert on pool wait timeouts, lock duration, saturation, slow queries, deadlocks, disk headroom, failed backups or WAL archiving. Watch query cost at realistic export sizes. |
| Worker and automation | Monitor oldest eligible job, stalled claims, attempts, retry rate, pause/withdrawal enforcement, uncertain status, drain heartbeat age, DLQ and workflow failures. Alert on any unexplained uncertain delivery or missing worker heartbeat. |
| Identity and consent | Alert on repeated authentication denials, unusual exports, elevated role changes, stale sender checks, unsubscribe failures, elevated complaints or cross-tenant anomalies. Stop sending on a consent or isolation defect. |
| Billing | Alert on webhook 4xx/5xx, prolonged checkout, failed renewals, stale paid periods, unexpected downgrades and operation retries. Cross-check local entitlement and provider test state before any manual repair. |

For rollback, stop promotion and pause scheduling/admission. Record the UTC incident window, deployment ID, schema version and last good worker heartbeat. Preserve sanitized logs and database state. Route traffic to the last verified compatible build and restore the previous approved environment bindings. Do not reverse applied migration history or drop data as a first response. Use a separately reviewed forward fix for incompatible schemas or an isolated point-in-time restore with explicit incident-lead approval. Check tracking/unsubscribe, role changes, suppression, queue deduplication and billing reconciliation before reopening. Resume in stages with one worker cohort and a named operator. Record the final gate decision and unresolved risks.

**Release sign-off:** security ___ · database owner ___ · deliverability ___ · billing ___ · QA/accessibility ___ · incident lead ___ · release owner ___ · UTC ___.
