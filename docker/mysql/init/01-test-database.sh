#!/bin/bash
# Runs once, when the MySQL data volume is created for the first time
# (the official image runs everything in /docker-entrypoint-initdb.d at that point).
#
# Creates the "<database>_test" database used by `pnpm test` and gives the app user full rights on it.
# The main database and the app user are created by the image from MYSQL_DATABASE / MYSQL_USER / MYSQL_PASSWORD.
set -euo pipefail

MYSQL_PWD="${MYSQL_ROOT_PASSWORD}" mysql --protocol=socket -uroot <<SQL
CREATE DATABASE IF NOT EXISTS \`${MYSQL_DATABASE}_test\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
GRANT ALL PRIVILEGES ON \`${MYSQL_DATABASE}_test\`.* TO '${MYSQL_USER}'@'%';
SQL

echo "galaxy-star init: created ${MYSQL_DATABASE}_test"
