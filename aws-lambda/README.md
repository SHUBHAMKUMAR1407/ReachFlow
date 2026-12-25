# ReachFlow AWS cron operations

The SAM template provisions the TypeScript cron handler on Node.js 22 and two EventBridge rules at two-minute intervals. The cron function has the requested fixed name; rule names derive from the stack and outputs expose resource identifiers. Existing stacks are not renamed automatically. Name changes can replace resources: review a change set and drain old queues during a separately authorized migration.

Configure VERCEL_APP_URL and CRON_SECRET_TOKEN in the server environment. The token must match the application cron token. Never commit parameter overrides, credentials or application-specific domains. Rotate the previously committed cron token in both environments; deleting it from these files does not revoke it or remove history.

For a future authorized deployment, install dependencies with `npm ci` at the repository root, then use `npm run deploy:cron` (SAM CLI and Make required) with VERCEL_APP_URL and CRON_SECRET_TOKEN supplied through a protected environment. The helper requests change-set review. Do not save secret overrides to samconfig.toml or shell history. No deployment is part of this change.

Use sam logs -n CronHandlerFunction --stack-name reachflow-stack for logs. Discover function names through CronHandlerFunctionName rather than copying account ARNs. Use a deployment role scoped to the stack's CloudFormation, Lambda, EventBridge, IAM pass-role and artifact bucket operations; do not grant AdministratorAccess as a troubleshooting shortcut.

The manual GitHub workflow uses repository secrets and has no scheduled trigger. Keep a single scheduler enabled. See ../email-campaign/README.md for SQS SMTP environment configuration, suppression and SES/SNS delivery events.

The cron template uses reachflow-stack. The independently managed worker template uses reachflow-campaign-stack: deploying two complete templates to the same stack would reconcile away resources owned by the other template. Keeping separate stacks preserves the existing architecture. Do not deploy one template over the other.

The requested physical names are reachflow-cron-handler, reachflow-campaign-queue and reachflow-campaign-dlq. These names are fixed per account/region; use a different account/region for another installation, or explicitly change the names before provisioning. Queue URLs and ARNs still come from stack outputs/references. The worker defaults to the existing SES configuration set reachflow-email-config; provision that set and its SNS event destinations separately, as before. This template does not create or rename the existing SES configuration set.

Cron authentication is bearer-only: both the Lambda caller and manual GitHub workflow send Authorization: Bearer <CRON_SECRET_TOKEN>. The secret is never appended to a URL. Follow-up API processing can take 300 seconds; HTTP clients allow 330 seconds and the cron Lambda allows 360 seconds. The two-minute schedules can overlap while a previous run is still active; coordinate application locking or schedule changes separately.
