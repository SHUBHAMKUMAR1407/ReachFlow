# ReachFlow cron setup examples

These are examples, not enabled schedules. `vercel.json` has `crons: []`. Both endpoints mutate Sheets; scheduled follow-ups send mail, including after recorded replies. Read [AI behavior](../AI_FOLLOWUP_GUIDE.md) first.

## HTTP contract

Use GET `/api/cron/check-replies` or `/api/cron/followups` over HTTPS with `Authorization: Bearer <CRON_SECRET_TOKEN>`. POST is also supported for explicit JSON settings. Missing server secrets fail closed. Basic credentials do not replace the cron bearer secret.

Both routes are bearer-only. Query-token authentication has been removed; do not place secrets in URLs or logs.

For an operator-authorized live run only:

```sh
curl --fail-with-body --silent --show-error \
  -H "Authorization: Bearer ${CRON_SECRET_TOKEN}" \
  "${REACHFLOW_BASE_URL}/api/cron/check-replies"

curl --fail-with-body --silent --show-error \
  -H "Authorization: Bearer ${CRON_SECRET_TOKEN}" \
  "${REACHFLOW_BASE_URL}/api/cron/followups"
```

Set REACHFLOW_BASE_URL to a canonical HTTPS origin such as `https://reachflow.example.com`, without trailing slash. Supply the token from a secret store; avoid shell tracing and secret output.

## Generic scheduler

Configure two GET jobs with the bearer header. Illustrative UTC expressions: `*/5 * * * *` for reply scans and `0 */6 * * *` for follow-ups. Choose intervals/timeouts appropriate for your provider and workload; no free-tier, pricing or timing guarantee is implied. Avoid overlapping invocations and inspect per-campaign errors beyond HTTP status.

## GitHub Actions example

Store REACHFLOW_BASE_URL and CRON_SECRET_TOKEN as secrets:

```yaml
name: ReachFlow reply checks
on:
  schedule:
    - cron: '*/5 * * * *'
  workflow_dispatch:
permissions: {}
concurrency:
  group: reachflow-reply-checks
  cancel-in-progress: false
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - name: Invoke reply checker
        env:
          REACHFLOW_BASE_URL: ${{ secrets.REACHFLOW_BASE_URL }}
          CRON_SECRET_TOKEN: ${{ secrets.CRON_SECRET_TOKEN }}
        run: |
          curl --fail-with-body --silent --show-error \
            -H "Authorization: Bearer ${CRON_SECRET_TOKEN}" \
            "${REACHFLOW_BASE_URL}/api/cron/check-replies"
```

For follow-ups, change the schedule, concurrency group and endpoint. The separately maintained `.github/workflows/cron-jobs.yml` may use different secret names; inspect it before enabling. Do not prepend a second scheme to an origin already containing https://.

## AWS bridge and Vercel

Use the actual Python bridge `aws-lambda/cron-handler.py` and [AWS documentation](../aws-lambda/README.md). Historical examples referencing cron-handler.js do not match this tree. Illustrative EventBridge inputs are `{"endpoint":"check-replies"}` and `{"endpoint":"followups"}`. Ensure the bridge sends the bearer header and uses resources owned by your deployment.

For native Vercel cron, verify the platform supplies the exact bearer value expected by CRON_SECRET_TOKEN. A scheduled URL alone does not establish authentication. Check current hosting limits for the intended account before enabling.

## Validation and shutdown

Use fixtures or a controlled environment to test rejection of missing/incorrect bearer tokens. A valid invocation is a live operation, not a harmless health probe. Track duration, counts and errors without logging secrets or reply text. Disable all schedules to pause automation, then review workers and queued work separately; code rollback cannot recall sent mail.

