# ReachFlow campaign worker

SAM provisions SQS, a DLQ and a TypeScript worker on Node.js 22. Queues have the requested fixed names and the worker function name is generated; read CampaignQueueUrl, CampaignDLQUrl and CampaignProcessorFunctionName from outputs. Configure the application's AWS_SQS_QUEUE_URL with that output.

Jobs contain campaignId, subject, htmlContent, recipients, emailProvider (smtp or ses), fromAddress, and optional tracking/master sheet identifiers. Do not include smtpConfig or credentials. SMTP_HOST, SMTP_PORT, SMTP_USER and SMTP_PASS belong exclusively in the worker environment. Credential SAM parameters use NoEcho. Port 465 uses TLS; other ports require STARTTLS. SES uses AWS_SES_REGION and AWS_SES_CONFIGURATION_SET. GOOGLE_SERVICE_ACCOUNT_KEY is server-only JSON.

The worker checks suppressed, bounced, complaint, unsubscribed and status flags, then rereads the tracking sheet before sending. All suppression lookups are preflighted before any sends; transient preflight failures retry safely without a sent prefix. A confirmed missing row is treated as suppressed and skipped. Each eligible recipient is rechecked before sending. A late recheck failure skips that recipient and increments failedCount without retrying the whole campaign; review failed recipients separately. Keep the A:R recipient schema, with suppression in O.

SES acceptance means Sent; SES delivered and deliveredAt fields are set only by SNS delivery events. For SMTP only, successful server acceptance sets delivered=true and deliveredAt to the acceptance timestamp so the existing cron follow-up eligibility continues to work. These SMTP fields do not prove inbox delivery. Configure the SES configuration set to publish delivery/bounce/complaint events to SNS and subscribe the application's /api/ses/notify HTTPS endpoint. That endpoint validates SNS signatures and updates sheets; this worker does not accept public SNS HTTP payloads. SMTP requires provider-specific delivery feedback.

Use STACK_NAME and AWS_REGION with ../monitor-sqs.sh, or override QUEUE_URL, DLQ_URL and LAMBDA_FUNCTION. The monitor only reads resources. SQS retries may duplicate earlier successful sends if a later recipient fails; durable idempotency is not provided.

From the repository root, run `npm ci`, `npm test` and `npm run build:workers`. SAM uses Make and the root dependencies to bundle the processor. The independent legacy sender bundle is in `dist/sender/app.js`, with entry point `app.lambda_handler`.

The optional integration check (`npm run test:aws`) reads worker stack outputs and is skipped unless REACHFLOW_RUN_AWS_TESTS=1 is explicitly set; no live AWS checks were run. Nothing was deployed.

The cron template uses reachflow-stack. The independently managed worker template uses reachflow-campaign-stack: deploying two complete templates to the same stack would reconcile away resources owned by the other template. Keeping separate stacks preserves the existing architecture. Do not deploy one template over the other.

The requested physical names are reachflow-cron-handler, reachflow-campaign-queue and reachflow-campaign-dlq. These names are fixed per account/region; use a different account/region for another installation, or explicitly change the names before provisioning. Queue URLs and ARNs still come from stack outputs/references. The worker defaults to the existing SES configuration set reachflow-email-config; provision that set and its SNS event destinations separately, as before. This template does not create or rename the existing SES configuration set.

Runtime logging omits recipient addresses, row values, sheet identifiers, message bodies and raw provider exceptions. SMTP failures expose only a generic message in logs and results; SQS handler failures rethrow a generic error without the original exception chain. Remaining operational logs include invocation lifecycle, aggregate send counts and generic workflow/classification status. AWS service access/audit logs and previously retained CloudWatch logs have separate retention and access policies; this edit does not erase historical logs.

Signed tracking requires TRACKING_SIGNING_SECRET on the worker and the same private value on Next.js. The SAM parameter ParamTrackingSigningSecret is NoEcho and requires a minimum length of 32. Use at least 32 random UTF-8 bytes. Do not place the key in a queue message, public environment variable or committed parameter override. HMAC links bind action, message, sheet, tab and target; unsigned historical clicks are rejected by the updated web app.
