# Google Sheets setup

ReachFlow uses Sheets for recipients, tracking state and campaign jobs. The authoritative mapping is `SHEET_COLUMNS` in `src/lib/sheets.ts`; several readers/writers still use positional ranges.

## Credentials and sharing

Create an operator-owned Google service account and enable the Sheets API in its project. Configure complete JSON via `GOOGLE_SERVICE_ACCOUNT_KEY_BASE64` or `GOOGLE_SERVICE_ACCOUNT_KEY`; a local file may use `GOOGLE_SERVICE_ACCOUNT_KEY_FILE`. See [credential precedence](ENVIRONMENT_SETUP.md).

Share each campaign spreadsheet and optional master spreadsheet with the JSON `client_email` as **Editor**. Viewer access cannot write tracking or create CampaignJobs. Do not make sheets publicly editable. The spreadsheet ID is between `/d/` and `/edit` in its URL, not the numeric tab `gid`.

## Canonical tracking tab

Create a tab such as Sheet1 with these exact row-1 headers in this order:

```text
email,firstName,productName,discountCode,emailId,delivered,deliveredAt,seen,seenAt,replied,repliedAt,bounced,bounceReason,complaint,suppressed,followUpCount,lastFollowUpAt,status,replyContent,replyMessageId
```

| Column | Header | Purpose |
| --- | --- | --- |
| A | email | Recipient address |
| B | firstName | Personalization |
| C | productName | Product context |
| D | discountCode | Optional personalization |
| E | emailId | Provider/message identifier for event matching |
| F | delivered | Delivery state |
| G | deliveredAt | Delivery timestamp |
| H | seen | Pixel/click observation |
| I | seenAt | Observation timestamp |
| J | replied | Reply state |
| K | repliedAt | Reply timestamp |
| L | bounced | Bounce state |
| M | bounceReason | Bounce detail |
| N | complaint | Complaint state |
| O | suppressed | Suppression state |
| P | followUpCount | Follow-up count, initially 0 |
| Q | lastFollowUpAt | Latest follow-up time |
| R | status | Application status text |
| S | replyContent | Stored reply text; sensitive data |
| T | replyMessageId | Reply Message-ID for threading |

For a documentation row, use `recipient@example.com`, `Alex`, `Example product`, and `EXAMPLE` in A:D. Leave generated IDs/timestamps empty; use FALSE flags and a count of 0. This reserved address is not a delivery destination; use a mailbox you control for actual tests.

Use uppercase TRUE/FALSE and unambiguous ISO timestamps. Cron logic still compares several string flags to TRUE, even though newer import suppression helpers accept other forms.

Do not reorder A:T. `getRecipientsFromSheet` resolves headers and recognizes alternate email labels, and follow-up reads search headers, but reply scanning and updates still use fixed A:R, P:R and S:T positions. Header flexibility in one reader does not establish schema independence. Explicitly select the tab: some readers silently fall back to the first tab if the requested title is absent.

## CampaignJobs

`ensureCampaignJobsSheet` creates this tab when needed. If provisioning manually, use A:I:

```text
campaignId,subject,recipientCount,sentCount,failedCount,status,startedAt,completedAt,error
```

Statuses include pending, processing, completed and failed. A job row or enqueue response is not proof of delivery. Existing tabs are not migrated automatically; check manually created headers.

## Optional master registry

Set `MASTER_SPREADSHEET_ID` and `MASTER_SHEET_NAME` (default Sheet1). Suggested headers:

```text
spreadsheetId,sheetName,active,type,campaignName,lastProcessed,error
```

Rows refer to campaign spreadsheet/tab pairs. `type` selects REPLIES, FOLLOWUP or BOTH. Set `active` explicitly: a missing/blank value defaults to active; TRUE, YES and 1 also enable it. Use FALSE to disable. The master reader also accepts labels such as Spreadsheet ID and Campaign Name.

Cron routes select an explicit request spreadsheet first, otherwise the master registry, otherwise `DEFAULT_TRACKING_SHEET_ID` and `DEFAULT_SHEET_NAME`. Inspect campaign-specific errors rather than assuming every registry entry succeeded.

## Operating limits

Back up sheets before schema changes. Duplicate addresses/IDs, concurrent jobs and partial writes can produce inconsistent state. Sheets cannot atomically combine sending, suppression checks and status updates. Restrict access to reply text, minimize retention and redact production rows from bug reports. See [Project review](PROJECT_REVIEW.md) for remaining storage and idempotency work.
