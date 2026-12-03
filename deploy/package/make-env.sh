#!/bin/sh
# Creates .env with strong random secrets. Run it once:
#
#   ./make-env.sh <domain> <certificate-email> "<sender, e.g. Galaxy Star <no-reply@domain>>" <resend-api-key>
#
# Example: ./make-env.sh galaxystar.et ops@galaxystar.et "Galaxy Star <no-reply@galaxystar.et>" re_xxxxxxxx
#
# It refuses to overwrite an existing .env (never change BETTER_AUTH_SECRET on a live system). It never prints a secret.
set -eu
cd "$(dirname "$0")"

if [ "$#" -ne 4 ]; then
  echo 'Usage: ./make-env.sh <domain> <certificate-email> "<mail sender>" <resend-api-key>' >&2
  exit 2
fi
if [ -e .env ]; then
  echo ".env already exists: left as it is." >&2
  exit 1
fi
command -v openssl >/dev/null 2>&1 || { echo "openssl is needed (apt install openssl)." >&2; exit 1; }

domain="$1"; acme="$2"; from="$3"; resend="$4"
secret() { openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\n'; }

umask 077
{
  echo "SITE_DOMAIN=$domain"
  echo "SITE_URL=https://$domain"
  echo "ACME_EMAIL=$acme"
  echo "APP_ENV=production"
  echo "MYSQL_DATABASE=galaxy_star"
  echo "MYSQL_USER=galaxy_star"
  echo "MYSQL_PASSWORD=$(secret)"
  echo "MYSQL_ROOT_PASSWORD=$(secret)"
  echo "REVALIDATE_SECRET=$(secret)"
  echo "CRON_SECRET=$(secret)"
  echo "BETTER_AUTH_SECRET=$(secret)"
  echo "TURNSTILE_SECRET_KEY="
  echo "RESEND_API_KEY=$resend"
  echo "MAIL_FROM=$from"
} > .env
chmod 600 .env
echo ".env written (permissions 600). Keep a private copy of it: BETTER_AUTH_SECRET must never change."
