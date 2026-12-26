#!/usr/bin/env bash
# Creates the app on Fly.io if needed and deploys it. Needs flyctl, signed in or with FLY_API_TOKEN set.
#   ./deploy.sh [app name] [organisation]
set -euo pipefail
cd "$(dirname "$0")"
APP=${1:-yeti-push}
ORG=${2:-personal}
REGION=$(sed -n "s/^primary_region = '\(.*\)'/\1/p" fly.toml)
FLY=$(command -v fly || command -v flyctl)

$FLY status -a "$APP" >/dev/null 2>&1 || $FLY apps create "$APP" --org "$ORG"
if ! $FLY volumes list -a "$APP" --json | grep -q '"name": *"data"'; then
  $FLY volumes create data -a "$APP" --region "$REGION" --size 1 --yes
fi
if ! $FLY secrets list -a "$APP" --json | grep -q ADMIN_PASSWORD; then
  PASSWORD=${ADMIN_PASSWORD:-$(openssl rand -base64 24 | tr -d '/+=')}
  printf 'ADMIN_PASSWORD=%s\n' "$PASSWORD" | $FLY secrets import -a "$APP" --stage
  echo "Admin password (shown once, keep it): $PASSWORD"
fi
# One machine: two would each send every notification.
$FLY deploy -a "$APP" --ha=false --yes
echo "Admin: https://$APP.fly.dev/"
