#!/bin/sh
# Nightly database backup: a compressed dump in ./backups, the last 14 kept. The uploaded photos (volume `media`) are
# copied too. Run it from cron, for example at 02:00:
#
#   0 2 * * * /opt/galaxy-star/backup.sh >> /opt/galaxy-star/backups/backup.log 2>&1
set -eu
cd "$(dirname "$0")"
mkdir -p backups
stamp="$(date -u +%Y%m%d-%H%M)"

docker compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysqldump -uroot --single-transaction --routines --triggers "$MYSQL_DATABASE"' \
  | gzip > "backups/db-$stamp.sql.gz"

docker run --rm -v galaxy-star-prod_media:/media:ro -v "$(pwd)/backups:/out" alpine \
  tar czf "/out/media-$stamp.tar.gz" -C /media .

find backups -name 'db-*.sql.gz' -mtime +14 -delete
find backups -name 'media-*.tar.gz' -mtime +14 -delete
echo "$(date -u +%FT%TZ) backup $stamp done"
