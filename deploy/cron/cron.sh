#!/bin/sh
# Calls the app's scheduled jobs: POST $APP_URL/api/cron/<job> with `Authorization: Bearer $CRON_SECRET`, each job on
# its own interval in minutes (the schedule of scripts/cron-local.ts and deploy/README.md). The secret is never printed.
: "${CRON_SECRET:?CRON_SECRET is not set}"
APP_URL="${APP_URL:-http://app:3000}"
JOBS="escalate:5 publish-articles:5 visit-reminders:15 reservation-expiry:15 site-update-emails:15 send-brief:15 cleanup:1440"

echo "cron started: $APP_URL"
# Let the app finish starting before the first round.
sleep 30
minute=0
while true; do
  for job in $JOBS; do
    name="${job%%:*}"
    every="${job##*:}"
    if [ $((minute % every)) -eq 0 ]; then
      code="$(curl -s -o /dev/null -m 120 -w '%{http_code}' -X POST -H "Authorization: Bearer $CRON_SECRET" "$APP_URL/api/cron/$name")" || code="failed"
      echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $name $code"
    fi
  done
  minute=$(( (minute + 1) % 1440 ))
  sleep 60
done
