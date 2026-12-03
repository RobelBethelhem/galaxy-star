#!/usr/bin/env bash
# Builds the production images and assembles the folder handed to the owner's developer: the images as one file,
# docker-compose.yml, Caddyfile, the install scripts and the README. No source code, no secrets (.env is made on the
# server by make-env.sh). Docker must be running.
#
#   deploy/make-package.sh [output folder]      default: ../galaxy-star-deploy
#
# The images are built for linux/amd64 (a normal Intel/AMD server).
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${1:-../galaxy-star-deploy}"
export DOCKER_BUILDKIT=1

docker build --platform linux/amd64 -t galaxy-star-app:latest --target runner .
docker build --platform linux/amd64 -t galaxy-star-migrate:latest --target migrator .
docker build --platform linux/amd64 -t galaxy-star-cron:latest deploy/cron
docker build --platform linux/amd64 -t galaxy-star-caddy:latest deploy/caddy

mkdir -p "$OUT/images"
docker save galaxy-star-app:latest galaxy-star-migrate:latest galaxy-star-cron:latest galaxy-star-caddy:latest \
  | gzip -6 > "$OUT/images/galaxy-star-images.tar.gz"
(cd "$OUT/images" && sha256sum galaxy-star-images.tar.gz > SHA256SUMS)

for f in docker-compose.yml make-env.sh install.sh backup.sh README.md .env.example; do
  cp "deploy/package/$f" "$OUT/$f"
done
cp deploy/Caddyfile "$OUT/Caddyfile"
chmod +x "$OUT"/*.sh

# A package must never carry a secret.
if ls "$OUT"/.env >/dev/null 2>&1; then echo "a .env is in the package: remove it" >&2; exit 1; fi
echo "Package written to $OUT"
ls -lh "$OUT" "$OUT/images"
