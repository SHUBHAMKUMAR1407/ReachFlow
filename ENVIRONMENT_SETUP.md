# ReachFlow environment setup

## Local setup

Install a runtime compatible with the installed Next.js 16 release; Node 22 LTS is the setup baseline. Run `npm ci` from the root. Copy `.env.example` to `.env.local` and replace placeholders privately. Do not commit populated environment files or key JSON.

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

These are placeholders, not working accounts. Run `npm run dev`, open `http://localhost:3000`, and enter the Basic Auth credentials. Restart the server after environment changes. Both app-auth variables are required in development, preview and production.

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

