# AI and follow-up behavior

The active automatic sender is `src/app/api/cron/followups/route.ts`. The reply scanner in `src/app/api/cron/check-replies/route.ts` records replies; unused immediate-send helpers were removed during the quality phase. No human approval inbox is implemented.

## Prerequisites

Configure TRACKING_SIGNING_SECRET (at least 32 random UTF-8 bytes, matching the worker) before sending signed tracking links. Configure the [canonical Sheets schema](GOOGLE_SHEETS_SETUP.md), provider credentials, sender identity, tracking origin and `CRON_SECRET_TOKEN`. Configure IMAP for reply scanning. Add `GEMINI_API_KEY` only when sending recipient/reply context to Gemini is intended.

Authenticate both cron endpoints with `Authorization: Bearer <CRON_SECRET_TOKEN>`, separately from operator Basic Auth. Use [scheduler examples](examples/cron-setup-examples.md) after controlled testing. Do not put secrets in URLs.

## Scheduled eligibility

The follow-ups route skips suppressed, bounced or complained recipients, rows without delivered state/time, and recipients with followUpCount at least 4. These are sheet-state checks, not a transactional global suppression service.

| State | Timing in source |
| --- | --- |
| No recorded reply | FOLLOWUP_MIN_DAYS, default 2 days since last follow-up or delivery |
| Replied, no previous follow-up | FOLLOWUP_REPLIED_MIN_MINUTES, default 2 minutes since reply |
| Replied, previous follow-up | FOLLOWUP_REPLIED_MIN_HOURS, default 24 hours since last follow-up or reply |

Scheduler interval adds latency. A six-hour schedule does not provide a two-minute response. A recorded reply does **not** automatically stop this sequence.

Optional POST JSON accepts `spreadsheetId`, `sheetName`, `smtpConfig`, `followUpRules` and `useAI`. Rule objects contain condition, delayHours, subject and htmlTemplate. Defaults mention 48-hour seen_no_reply and 72-hour delivered_not_seen rules, but actual eligibility also uses the environment-driven logic above. Do not describe the rule objects as a complete consistent sequence engine.

## AI and templates

Scheduled AI is enabled when a key exists unless the request sets `useAI: false`. All three web generation paths use `GEMINI_MODEL`, defaulting to `gemini-2.5-flash`. Set `GEMINI_API_KEY` to a key from your own Google project and optionally select a supported model using `GEMINI_MODEL`. The default is not a guarantee of current account availability. Validate model support before enabling automation. Missing-key and generation-error paths include template fallbacks; inspect output in controlled tests.

Prompts may include names, product details, discounts, original subject, follow-up count and stored reply context. Treat all sheet and reply text as untrusted model input. Generated HTML and factual claims need review; automatic paths do not enforce a human approval step or robust prompt-injection boundary.

`useAI: false` applies to that follow-ups request. The reply scanner does not send immediate replies. Removing the Gemini key disables AI generation, not template-based mail. Disable invoking schedules/workers to stop automatic sends and review outstanding work.

## Threading and consistency

Scheduled code constructs threading headers from emailId and replyMessageId and writes P:R after sending. Reply text and its Message-ID reside in S:T. SMTP and SES identifiers differ; email-client threading is not guaranteed. The reply checker records reply state; generation/sending occurs in the scheduled follow-up processor.

Concurrent runs can select the same row before either updates its count. Provider success followed by a failed sheet write can cause another send. Durable locking, idempotency, a shared reply policy and approval workflow remain planned work. See [Project review](PROJECT_REVIEW.md).


