# The scheduled jobs of the production stack: a tiny container that calls the app's /api/cron/* routes on their
# intervals (the same schedule as `pnpm cron:local`, scripts/cron-local.ts). Nothing else runs in it.
FROM alpine:3.21
RUN apk add --no-cache curl tzdata
COPY cron.sh /usr/local/bin/cron.sh
RUN chmod +x /usr/local/bin/cron.sh
USER nobody
CMD ["/usr/local/bin/cron.sh"]
