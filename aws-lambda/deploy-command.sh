#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
: "${VERCEL_APP_URL:?Set VERCEL_APP_URL}"
: "${CRON_SECRET_TOKEN:?Set CRON_SECRET_TOKEN}"
exec ./deploy-sam.sh
