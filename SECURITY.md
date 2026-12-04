# ReachFlow security boundaries

This document describes the current source and outstanding hardening work. It is not a claim of a completed security audit or production certification.

## Operator authentication

`src/proxy.ts` provides temporary single-operator HTTP Basic authentication. `APP_AUTH_USER` and `APP_AUTH_PASSWORD` are required in **all environments**. Protected requests return 503 when either is absent and 401 for missing/incorrect credentials. Credential comparison uses node:crypto timingSafeEqual after checking byte lengths. Use HTTPS outside local development.

This is not tenant authentication: there are no user roles, session revocation, account recovery or tenant ownership checks. For authenticated non-GET/HEAD/OPTIONS requests, a supplied Origin that differs from the request origin is rejected. An absent Origin is accepted for authenticated non-browser clients. Browser API requests with cross-site or same-site (rather than same-origin) Sec-Fetch-Site are rejected, including legacy GET mutations. This is defense in depth; session-based CSRF protection belongs to the tenant-authentication phase.

The current public exceptions are exact `/api/trk/open`, `/api/trk/click`, and `/api/trk/unsubscribe` paths, plus `/api/ses/` and `/api/cron/` prefixes. The unsubscribe exception is not evidence of an implemented unsubscribe route. `/api/trk/reply` is protected by Basic Auth. Static framework/image/icon exclusions are defined in the proxy matcher. Additional hosting-level protection can still block public endpoints.

## Cron authentication

Both `src/app/api/cron/check-replies/route.ts` and `src/app/api/cron/followups/route.ts` require `Authorization: Bearer <CRON_SECRET_TOKEN>` for GET and POST. Missing server token fails closed. Query-token authentication has been removed. The operator password is not a cron credential. Keep the bearer value in scheduler secret storage and out of URLs, logs and committed examples.

Cron endpoints are privileged operations, not health probes. They access mailbox/Sheets state and scheduled follow-ups send email. Disable all schedules to pause automatic work, then review queues separately.

## SNS trust boundary

`src/lib/sns-validator.ts` enforces an exact topic allowlist from comma-separated `AWS_SNS_TOPIC_ARNS` (with a legacy singular fallback). An absent allowlist rejects messages. The validator checks supported message types, required signed fields, signature versions and RSA signature integrity.

Certificate fetches require HTTPS and the SNS hostname derived from the allowed topic's region/partition, with a constrained PEM path, no credentials, no redirects and a timeout. Subscription confirmation verifies the signature and restricts the destination host/action/topic/token before fetching. The SES handlers call validation before processing events. These are implemented controls, not proof that a live subscription or certificate chain has been tested in this environment. Replay deduplication/freshness policy remains a separate concern.

## Credentials and data

Use private server environment variables for SMTP/IMAP passwords, AWS credentials, Google JSON, Gemini keys and cron secrets. Base64 is not encryption. `NEXT_PUBLIC_BASE_URL` is intentionally public; do not put secrets in NEXT_PUBLIC variables. The configuration endpoints expose host/user metadata but omit passwords; they remain operator-protected.

`src/lib/sqs.ts` serializes explicit campaign fields and omits legacy smtpConfig even when passed by an untyped caller. The worker must obtain SMTP credentials from its own server environment. Queue payloads still contain recipients and content; restrict queue access, retention and diagnostic output. The main send route currently validates explicit SES key variables, even where other components can use AWS role/default credentials.

Sheets S:T store reply content and reply Message-ID. Detailed cron reply/recipient dumps and provider threading logs have been removed. Some operational paths still log sheet/campaign identifiers. Apply retention/access controls and redact production data from reports. Prompts may send this context to Gemini; there is no enforced human approval stage or strong prompt-injection boundary.

## Remaining architectural issues

- Open/click links now require versioned HMAC-SHA256 signatures binding action, emailId, sheet, tab and destination. Invalid/unsigned pixels cannot mutate Sheets and invalid/unsigned clicks return 403. These capabilities can still be replayed or forwarded; they are not tenant ownership or a durable event ledger.
- Click targets are constrained to HTTP(S) without credentials and bound to the signed original target. Changing a target invalidates the signature. A recipient can still forward a valid capability.
- Sheets reads, suppression decisions, provider sends and tracking writes are not atomic. Overlap/retry can duplicate sends; no durable exactly-once ledger or distributed lock is established.
- SNS signature/topic validation does not itself provide replay deduplication or a durable event ledger.
- Fixed-position sheet writes coexist with header-based reads. Schema drift can corrupt state and suppression decisions.
- Full tenant authentication, rate limiting, comprehensive request-size/schema enforcement, audit history, a unified suppression store and a working unsubscribe lifecycle remain planned work.
- AI output and untrusted reply text still need a shared review/content policy. Active Gemini paths remain available; unused immediate-reply helpers were removed after confirming no callers.

Signed tracking requires TRACKING_SIGNING_SECRET (at least 32 random UTF-8 bytes) shared by the application and worker. No signing key is exposed in the browser or SQS body. Missing signing configuration blocks sending before integration side effects. Existing unsigned clicks now return 403; old unsigned pixels render without writes. Rotating the key invalidates prior signed links.

Prioritize explicit spreadsheet ownership, durable idempotency/suppression and tenant auth before a shared public service. The detailed persistent-data implementation plan is [Architecture hardening](docs/ARCHITECTURE_HARDENING_PLAN.md). Detailed source references are in [Project review](PROJECT_REVIEW.md).

## Reporting and evidence

Do not open a public report containing credentials, private account IDs or recipient data. Use an available private maintainer channel; this repository does not establish a verified security contact or response SLA. Preserve original license/attribution evidence described in the [README](README.md#attribution-and-license-evidence).

The offline checks are [tests/security.test.cjs](tests/security.test.cjs). They cover selected contracts with stubs/mocked fetch, not a full deployed attack surface. See [validation record](PROJECT_REVIEW.md#validation-record) for exact known results.
