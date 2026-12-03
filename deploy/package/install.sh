#!/bin/sh
# Loads the Galaxy Star images and starts the stack. Run after ./make-env.sh:
#
#   ./install.sh
#
# Safe to run again: it loads the images and applies `docker compose up -d` (database migrations run by themselves).
set -eu
cd "$(dirname "$0")"

command -v docker >/dev/null 2>&1 || { echo "Docker is not installed." >&2; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "The Docker compose plugin is not installed." >&2; exit 1; }
[ -f .env ] || { echo ".env is missing: run ./make-env.sh first." >&2; exit 1; }

if [ -f images/SHA256SUMS ]; then
  echo "Checking the files..."
  (cd images && sha256sum -c SHA256SUMS)
fi

echo "Loading the images (a few minutes)..."
gunzip -c images/galaxy-star-images.tar.gz | docker load

echo "Starting..."
docker compose up -d
docker compose ps
echo
echo "Next: create the first Super Admin (README.md, step 6)."
