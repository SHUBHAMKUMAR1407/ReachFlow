# ReachFlow on Vercel

This is a deployment procedure, not a record of a completed deployment. No deployment or outbound mail was performed for this documentation work.

## Prepare and configure

1. Complete [environment setup](ENVIRONMENT_SETUP.md), [Sheets setup](GOOGLE_SHEETS_SETUP.md), and [security review](SECURITY.md).
2. Run the local checks in the README and resolve release blockers. See [recorded findings](PROJECT_REVIEW.md#validation-record); no clean build or lint result is implied.
3. Import the repository using the Next.js preset and repository root. The Python directories are separate AWS applications, not the web root.
4. Select a runtime compatible with the installed Next.js release; Node 22 LTS is the setup baseline. Use `npm run build`.

## Environment variables

Use the [complete configuration table](ENVIRONMENT_SETUP.md#configuration-by-feature). Set variables in each intended deployment environment and redeploy after changes.

- Always set `APP_AUTH_USER` and `APP_AUTH_PASSWORD`, including Preview. Missing credentials fail closed in all environments.
- Set `NEXT_PUBLIC_BASE_URL` to the canonical HTTPS origin used in email links. A transient/protected preview hostname is unsuitable for real recipient tracking.
- Use base64 or inline Google JSON. A workstation key path does not create a secret file on Vercel.
- Configure the chosen provider, sender identity and private Sheets.
- Set `TRACKING_SIGNING_SECRET` (at least 32 random UTF-8 bytes, identical to the worker) before sending. Unsigned historical clicks return 403; plan the migration described in SECURITY.md.
- Set `CRON_SECRET_TOKEN` before scheduling and `AWS_SNS_TOPIC_ARNS` before accepting SNS events.
- Keep keys, provider passwords, AWS credentials and cron secrets out of `NEXT_PUBLIC_*` variables.

Use the separate [AWS scheduler docs](aws-lambda/README.md) and [worker docs](email-campaign/README.md) for resource provisioning. Installing npm dependencies does not create AWS queues, identities or subscriptions.

## Runtime and scheduling

The checked-in `vercel.json` requests 60 seconds for send/reply-check functions and 300 seconds for follow-ups. These are requested limits, not guarantees for any hosting plan. Verify the current account/runtime limits before scheduling. Large synchronous sends can exceed a request lifetime; SQS requires a validated separate worker.

The checked-in `crons` array is empty. See [bearer-header scheduler examples](examples/cron-setup-examples.md). The application expects `Authorization: Bearer <CRON_SECRET_TOKEN>`; do not assume a platform's automatic secret feature uses the same variable name or value. Verify its actual header contract before adding native cron entries.

Reply checking records replies; scheduled follow-ups can send after a recorded reply. Avoid overlapping runs: there is no established durable lock or exactly-once send contract.

## Release checks

Verify protected pages reject missing/incorrect credentials, and missing app-auth configuration returns 503. Verify unauthenticated cron requests are rejected. Verify SNS rejects invalid signatures and non-allowlisted topics. Use fixtures or a dedicated controlled environment for checks that can mutate Sheets or send mail.

Additional platform deployment protection can block tracking pixels, cron or SNS before the Next.js proxy runs. Check recipient/webhook reachability deliberately. See [security boundaries](SECURITY.md) for the exact proxy exceptions.

## Troubleshooting and rollback

| Symptom | Check |
| --- | --- |
| Operator pages return 503 | Both app-auth variables exist for this deployment |
| Browser returns 401 | Basic credentials; cached browser credentials may need a fresh session |
| Cron rejected | Matching CRON_SECRET_TOKEN in the bearer header |
| Sheets returns 403 | API enabled; share with the JSON client_email as Editor |
| Tracking missing | Correct public origin, canonical schema and no external gate |
| Queued but not sent | Worker mapping, region, credentials, logs and DLQ |
| Timeout | Campaign/mailbox size, provider latency and actual runtime limits |

Disable all external schedules before rollback. Restore a reviewed application revision and matching environment configuration. Code rollback cannot undo sent messages, queued jobs or sheet mutations. Review outstanding worker jobs separately before re-enabling automation.

