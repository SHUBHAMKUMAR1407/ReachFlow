# ReachFlow environment setup

## Phase 5 user authentication

Normal multi-tenant operation uses **AUTH_MODE=users** and **PERSISTENCE_MODE=postgres**. Legacy single-operator installations use **AUTH_MODE=operator** explicitly and retain Basic Auth. Modes are mutually exclusive: Basic credentials never authorize a user-mode request, and user sessions never authorize legacy operator routes. Without AUTH_MODE, PostgreSQL defaults to users and Sheets defaults to operator. The example file deliberately retains explicit operator mode for existing installations; change both settings during a reviewed cutover.

Set a private AUTH_SECRET (at least 32 random characters) and AUTH_URL (exact application origin). Generate a separate secret with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Use loopback HTTP only for development and HTTPS for production. Do not reuse encryption, tracking, worker or cron keys. Apply both Prisma migrations with `npm run db:migrate` before enabling users; install/build never apply migrations. Existing User rows are not automatically verified or linked to credentials: do not grant their workspace ownership based on a registration email alone.

For local development, use AUTH_EMAIL_TRANSPORT=capture with `npm run dev`. Verification/reset/invitation messages are written as private JSON files under ignored `.tmp/auth-mail`; open only your fictional test user's capture to obtain its link. This is an actual local delivery transport, not a verification bypass. Treat captured links as secrets and apply retention/access controls. Capture throws outside NODE_ENV=development. No development capture endpoint exposes mail to browsers.

Production requires AUTH_EMAIL_TRANSPORT=smtp and dedicated AUTH_EMAIL_FROM, AUTH_SMTP_HOST, AUTH_SMTP_PORT, AUTH_SMTP_USER and AUTH_SMTP_PASS. This sender is separate from marketing accounts and never adds tracking pixels. Port 587 requires STARTTLS; port 465 uses implicit TLS with certificate verification. Configure sender reputation, delivery monitoring and provider quotas yourself; none were provisioned or contacted here. Password users must verify their email before signing in. Resend verification is available on /verify-email; reset links expire after 30 minutes, verification links after one hour, invitations after 48 hours.

For personal Gmail in user mode, include `smtp.gmail.com` in `TENANT_EMAIL_HOST_ALLOWLIST`. Open Sending accounts > Add account > Personal Gmail. Enter your own Gmail address and a [Google app password](https://myaccount.google.com/apppasswords) in the encrypted workspace form. Choose Connect account, then Test connection. TLS on port 465 is fixed. The connection test authenticates without submitting a message and expires after 24 hours. The From and Reply-to address must match the authenticated mailbox. Other domains still require DNS verification. IMAP reply scanning is configured separately.

On a local development server at localhost:3000, set `LOCAL_FOLLOWUPS_ENABLED=true` and a private `CRON_SECRET_TOKEN` to run the follow-up processor after startup and every two minutes after the previous run completes. The worker can deliver approved, due campaigns. It stops with the dev server and never runs in a production build.


Registered users cannot access global Sheets/configuration/diagnostic endpoints. SMTP connections require an exact hostname in TENANT_EMAIL_HOST_ALLOWLIST and port 465/587; IMAP connection tests require the allowlist and port 993. Never allow internal infrastructure or metadata hosts. Users must supply their own credentials; operator environment credentials are not substituted. SES identities must be deliberately provisioned by a trusted deployment administrator through a workspace IntegrationSetting with provider `ses`, settingKey `verified-sender`, externalId set to the verified sender address, and active=true. No registered-user API can grant this setting. Scope runtime IAM to approved identities. This is controlled provisioning, not automatic AWS identity verification.

Visit /register, verify the captured/delivered email, then /login. Personal workspace creation is automatic. /onboarding and /settings provide switching, workspace creation/rename/preferences, secure invitations, member roles, ownership transfer, profile/password and session management. Sensitive changes require a fresh sign-in (15 minutes); password accounts also verify the current password. Invitations must be accepted while signed in with their exact verified email. If sign-in is needed after opening an invitation, reopen the invitation link after signing in. Account deletion and email-address changes remain disabled.

Authentication throttling uses atomic PostgreSQL counters shared across instances: eight sensitive POST requests per account/path per ten minutes, plus 100 per path per ten minutes. Requests without an email share an anonymous bucket. No spoofable IP header is trusted. These conservative shared limits can cause denial of service at high volume; configure a reviewed trusted-ingress/IP limiter before large public rollout. Settings, connection tests and Gemini generation also have durable limits. Expired buckets need an operational cleanup policy.

User-mode follow-up cron enumerates persisted verified-owner workspaces in oldest-drain order, rechecks each membership, and processes bounded batches. It never takes a tenant selector from a public request. Workspace heartbeats remain required for sending admission. Existing global-mailbox IMAP cron remains a deliberately configured single-workspace operator binding; registered users cannot read its configuration. Per-workspace persistent IMAP setup remains future work. Do not enable schedules or real providers just to test authentication.

### Optional Google OAuth

### Google login and personal Gmail

1. In a Google Cloud project, [enable Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com). Configure Google Auth Platform branding, audience (External) and add your Gmail as a test user while testing.
2. Run `npm run google:setup` for the two exact callback addresses derived from AUTH_URL. [Create a Web application OAuth client](https://console.cloud.google.com/auth/clients/create). Use AUTH_URL's origin as the JavaScript origin and register both authorized redirect URIs. On localhost these are `http://localhost:3000/api/auth/callback/google` and `http://localhost:3000/api/gmail/callback`.
3. Download the JSON once. Run `npm run google:setup -- "path/to/client_secret.json"` from the project root. The helper checks both callbacks and sets AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET in .env.local. Keep this file and the JSON private. Restart the app. In production set both values in server secrets and use HTTPS. Apply pending migrations and configure EMAIL_CREDENTIALS_ENCRYPTION_KEY for mailbox storage.
4. Continue with Google requests identity access. Existing password users can sign in as usual. A workspace owner or admin can choose Sending accounts > Add account > Gmail API > Connect Gmail, then authorize the personal @gmail.com sender. This grants the workspace permission to send with gmail.send. Track campaign replies optionally requests gmail.metadata to check headers of campaign threads for 30 days. Run the follow-up scheduler for automatic checks. Google sign-in alone grants no sending rights.
5. Disconnect deletes the stored grant. To revoke the app's permissions across Google connections, use [Google Account](https://myaccount.google.com/connections). Testing-mode Gmail refresh tokens normally expire after seven days. Use Reconnect Gmail when prompted. Before public release review [Gmail scope requirements](https://developers.google.com/workspace/gmail/api/auth/scopes) and [token expiration](https://developers.google.com/identity/protocols/oauth2#expiration).

### Validation commands

Run `npm test`, `npm run db:validate`, `npm run typecheck`, `npm run lint`, `npm run build`, and `npm run test:db`. For compiled-app HTTP authentication smoke checks against the disposable database, build first, set REACHFLOW_TEST_HTTP=true in your shell, then run `npm run test:db`; unset the test flag afterward. The HTTP smoke server serves compiled production assets with NODE_ENV=production and delivers only to an in-process loopback SMTP capture server; it is not an external-mail or HTTPS deployment test. The harness overrides database URLs and disables providers. See [AUTHENTICATION_REPORT.md](AUTHENTICATION_REPORT.md) for executed results and limitations.

## Legacy operator local setup

Use Node 22.12 or newer in the Node 22 LTS line (the database foundation was tested on 22.17). Run `npm ci` from the root. Copy `.env.example` to `.env.local` only if that file does not already exist, and replace placeholders privately. Do not commit populated environment files or key JSON. Installation generates the Prisma client but never runs migrations.

```dotenv
APP_AUTH_USER=reachflow-operator
APP_AUTH_PASSWORD=replace-with-long-unique-secret
NEXT_PUBLIC_BASE_URL=http://localhost:3000
EMAIL_PROVIDER=smtp
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_USER=operator@example.com
SMTP_PASS=replace-with-provider-password
```

These are placeholders, not working accounts. Run `npm run dev`, open `http://localhost:3000`, and enter the Basic Auth credentials. Restart the server after environment changes. Both app-auth variables are required in operator mode in development, preview and production; user mode instead requires the authentication configuration above.

## Configuration by feature

| Variables | Source contract |
| --- | --- |
| `APP_AUTH_USER`, `APP_AUTH_PASSWORD` | `src/proxy.ts`: missing either blocks protected routes with 503; bad credentials return 401 |
| `NEXT_PUBLIC_BASE_URL` | Absolute app origin for tracking links; use HTTPS for external recipients; public value |
| `EMAIL_PROVIDER` | Explicitly choose `smtp` or `ses`; provider inference differs between paths |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | Server SMTP config; send route defaults port to 587 |
| `GOOGLE_SERVICE_ACCOUNT_KEY_BASE64` | Complete service-account JSON, base64 encoded; encoding is not encryption |
| `GOOGLE_SERVICE_ACCOUNT_KEY` | Alternative complete inline JSON |
| `GOOGLE_SERVICE_ACCOUNT_KEY_FILE` | Alternative local key path; not a Vercel provisioning mechanism |
| `DEFAULT_TRACKING_SHEET_ID`, `DEFAULT_SHEET_NAME` | Default cron/event spreadsheet and tab |
| `MASTER_SPREADSHEET_ID`, `MASTER_SHEET_NAME` | Optional campaign registry; master tab defaults to Sheet1 |
| `AWS_SES_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | SES configuration; the send route explicitly validates these names |
| `EMAIL_SENDER_ADDRESS`, `EMAIL_SENDER_NAME`, `AWS_SES_CONFIGURATION_SET` | Sender identity, display name and optional SES event configuration set |
| `AWS_SESSION_TOKEN` | Optional session token when using temporary explicit AWS credentials; confirm support in each selected sender/worker path |
| `AWS_SQS_QUEUE_URL`, `AWS_SQS_REGION` | Enables queue submission; region falls back to SES region, then us-east-1; worker is separate |
| `AWS_SNS_TOPIC_ARNS` | Comma-separated exact allowed SNS topic ARNs, enforced with signature validation |
| `TRACKING_SIGNING_SECRET` | Required private random secret of at least 32 UTF-8 bytes; identical on app and SQS worker; signs open/click links |
| `CRON_SECRET_TOKEN` | Required cron bearer secret; separate from operator password |
| `IMAP_HOST`, `IMAP_PORT`, `IMAP_USER`, `IMAP_PASS`, `IMAP_TLS` | Reply mailbox; port defaults to 993; TLS enabled unless explicitly false |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Optional AI generation; model defaults to gemini-2.5-flash; prompt context leaves the application |
| `FOLLOWUP_MIN_DAYS` | Non-replied recipient delay, default 2 days |
| `FOLLOWUP_REPLIED_MIN_MINUTES` | First scheduled post-reply delay, default 2 minutes |
| `FOLLOWUP_REPLIED_MIN_HOURS` | Later scheduled post-reply delay, default 24 hours |

The primary loader in `src/lib/sheets.ts` tries an existing key file, then base64 JSON, then inline JSON. Configure one method to avoid selecting stale credentials. The follow-up route also has credential-loading code. The legacy `src/lib/sheetsClient.ts` constructs JWT auth from `GOOGLE_SERVICE_ACCOUNT_EMAIL` and `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY`. It does not load GOOGLE_SERVICE_ACCOUNT_FILE; use its documented split credentials or the primary loader. These names are not interchangeable with the primary loader.

SNS also recognizes a legacy singular `AWS_SNS_TOPIC_ARN` fallback; use the plural allowlist consistently. Follow-up sender code contains `FROM_EMAIL` and `AWS_SES_FROM_EMAIL` fallbacks; prefer `EMAIL_SENDER_ADDRESS`. The local IMAP script has an `API_URL` setting; inspect its authentication and live side effects before execution.

## Setup order

1. Configure operator access before using operator or diagnostic routes.
2. Configure Sheets and share only intended private spreadsheets with the service account as Editor. Follow the [canonical schema](GOOGLE_SHEETS_SETUP.md).
3. Configure one email provider and a sender identity. Tests that contact providers or send messages require controlled accounts and recipients.
4. Set a stable public base URL before generating tracking links.
5. Set TRACKING_SIGNING_SECRET on the web app and worker before sending. Generate a private value with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` and store it as a secret; never commit it. Unsigned old click links will return 403 and unsigned pixels cannot update Sheets. Signing-key rotation invalidates old signed links.
6. Enable SQS only after its separate worker, credentials, retries and DLQ are reviewed. Async SMTP requires server-side SMTP configuration in both app and worker.
7. Add IMAP and optional Gemini last. Keep schedules disabled until [automatic sending behavior](AI_FOLLOWUP_GUIDE.md) is understood.

Run `npm test`, `npm run typecheck`, `npm run lint`, and `npm run build` for local checks. These do not establish live provider connectivity. Public endpoint exceptions have independent contracts; read [SECURITY.md](SECURITY.md). The root `.env.example` is maintained separately from this guide.

## PostgreSQL mode (explicit opt-in)

`PERSISTENCE_MODE=sheets` remains the default. Merely setting a database URL does not migrate data or change storage. PostgreSQL mode uses a durable outbox and requires an authenticated recurring drain; it does not send synchronously from campaign submission. Sheets imports and exports remain available through server-side adapters. No automatic customer-data migration or dual writing is enabled.

| Variable | Requirement |
| --- | --- |
| `PERSISTENCE_MODE` | `sheets` (default) or `postgres`; use the same mode on the application and Python worker |
| `DATABASE_URL` | Private PostgreSQL runtime connection URL; a transaction-compatible pooler may be used |
| `DIRECT_URL` | Optional direct PostgreSQL connection for CLI migrations; required when the runtime pooler does not support migration/session operations |
| `EMAIL_CREDENTIALS_ENCRYPTION_KEY` | Canonical base64 encoding of exactly 32 random bytes; mandatory when creating or processing database email accounts |
| `OPERATOR_USER_ID`, `OPERATOR_WORKSPACE_ID` | Existing database UUIDs binding Basic Auth to a real workspace membership; never accept these from browser input |
| `WORKER_SECRET_TOKEN` | Separate random secret of at least 32 characters, shared only with the v2 worker; required when using that worker |
| `REACHFLOW_APP_URL` | HTTPS origin of the application for the Python v2 worker; no path, query, fragment or credentials |
| `REACHFLOW_ALLOW_SEED` | Default `false`; local fictional seed requires `true` plus `NODE_ENV=development` |

Keep the existing app-auth, tracking, provider and cron variables. PostgreSQL mode does not require Google credentials unless deliberately importing/exporting Sheets. `NEXT_PUBLIC_BASE_URL` still defines public tracking/unsubscribe links; use HTTPS outside loopback development. Generate the encryption key privately with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`. Store it in a secret manager separately from database backups. Losing it loses access to stored sender credentials; replacing it without re-encrypting records makes those records unusable. Do not reuse it as a tracking or worker secret.

### Local database and migrations

Install PostgreSQL 17 locally, or optionally run a local Docker container (neither is provisioned by this repository):

```sh
docker run --name reachflow-local -e POSTGRES_USER=reachflow -e POSTGRES_PASSWORD=local-development-only -e POSTGRES_DB=reachflow -p 127.0.0.1:5432:5432 -v reachflow-local-data:/var/lib/postgresql/data -d postgres:17
```

Set the matching local `DATABASE_URL` privately. The example password is for a loopback development database only. Then run:

```sh
npm run db:generate
npm run db:validate
npm run db:migrate
```

For fictional development data only, set `NODE_ENV=development` and `REACHFLOW_ALLOW_SEED=true` in your shell, then run `npm run db:seed`. The seed refuses non-loopback databases and creates only fictional draft data, with no accounts or email jobs. Restore the seed flag to `false`. Its sample operator UUID is `00000000-0000-4000-8000-000000000001` and workspace UUID is `00000000-0000-4000-8000-000000000002`; these are development fixtures, not production identities.

`npm run test:db` instead starts its own real isolated PostgreSQL 17.7 instance with random credentials and a new database, applies/checks migrations, seeds twice, runs database tests, and stops the server. It never uses an existing database URL. It requires permission to start a local process and retains ignored `.tmp` fixtures for inspection. No provider is contacted. Do not substitute a production URL for testing.

### Managed PostgreSQL / Vercel

Choose a provider yourself; this change does not create a service. Configure TLS according to that provider's instructions, a pooled runtime `DATABASE_URL`, and a direct migration `DIRECT_URL` if necessary. Prisma uses the PostgreSQL driver adapter with a small lazy pool (maximum three connections per process); size total deployment concurrency and provider capacity together. Never disable certificate verification as a workaround. Do not expose either URL through `NEXT_PUBLIC_` variables or application responses.

Review and back up the target database, then run `npm run db:migrate` from a controlled release job using the migration role. Use a separate least-privileged runtime role in production. Do not run `migrate dev`, seed, or migration reset against production. Build/install generate the client without connecting or changing the schema. Vercel configuration still has no active schedules.

For legacy operator-mode database campaign sending, create trusted production users/workspaces/memberships through a controlled administrative process, configure the operator UUID binding and encryption key, and deliberately configure recurring bearer-authenticated `/api/cron/followups` requests at intervals shorter than ten minutes. This endpoint sends due mail: do not invoke it as a production smoke test. Its successful drain writes a workspace-specific heartbeat; campaign submission rejects missing/stale heartbeats. A recent heartbeat is not a guarantee of future scheduler availability, so monitor pending-job age, failures and uncertain outcomes.

For SQS, deploy the reviewed v2 worker only in a separately approved phase with matching `PersistenceMode`, `AppUrl` and `WorkerSecret` SAM parameters. V2 messages contain only version and job UUID; the worker calls the app's private bearer-authenticated processing endpoint over HTTPS. Disable campaign admission and schedules and drain/reconcile legacy v1 queues before switching modes; PostgreSQL workers intentionally reject legacy payloads to the retry/DLQ path. Do not switch back to Sheets to retry an uncertain delivery. See [database architecture report](DATABASE_ARCHITECTURE_REPORT.md) for cutover limitations.

