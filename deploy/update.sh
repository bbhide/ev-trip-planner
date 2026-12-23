#!/usr/bin/env bash
# Run on the server, as a user with sudo, to install or update the app:
#   /srv/ev-trip-planner/app/deploy/update.sh [branch]
# Running it again is safe. It touches only this app's files and nginx site.
set -euo pipefail

BRANCH="${1:-main}"
REPO="https://github.com/bbhide/ev-trip-planner.git"
ROOT=/srv/ev-trip-planner
APP="$ROOT/app"

id evtrip >/dev/null 2>&1 || sudo useradd --system --home-dir /var/lib/ev-trip-planner --shell /usr/sbin/nologin evtrip
sudo install -d -o "$(id -un)" -g "$(id -gn)" "$ROOT"

if [ -d "$APP/.git" ]; then
  git -C "$APP" fetch --quiet origin "$BRANCH"
  git -C "$APP" checkout --quiet -B "$BRANCH" FETCH_HEAD
else
  git clone --quiet --branch "$BRANCH" "$REPO" "$APP"
fi

cd "$APP"
[ -d .next ] && sudo chown -R "$(id -un):$(id -gn)" .next
npm ci --no-audit --no-fund
# Gentle on whatever else runs on this machine.
NEXT_TELEMETRY_DISABLED=1 nice -n 10 npx next build

# The app's user may write only the build cache; the rest stays read only.
sudo chown -R evtrip:evtrip "$APP/.next"
SRC="$APP/deploy"
[ -f "$SRC/nginx.conf" ] || SRC="$(dirname "$(readlink -f "$0")")"
if ! sudo test -f /etc/ssl/private/ev-trip-planner.key; then
  sudo openssl req -x509 -newkey rsa:2048 -nodes -days 3650 \
    -subj "/CN=ev-trip-planner.bhide.online" \
    -addext "subjectAltName=DNS:ev-trip-planner.bhide.online" \
    -keyout /etc/ssl/private/ev-trip-planner.key \
    -out /etc/ssl/certs/ev-trip-planner.crt 2>/dev/null
  sudo chmod 600 /etc/ssl/private/ev-trip-planner.key
fi
sudo install -m 644 "$SRC/ev-trip-planner.service" /etc/systemd/system/ev-trip-planner.service
sudo install -m 644 "$SRC/nginx.conf" /etc/nginx/sites-available/ev-trip-planner
sudo ln -sfn /etc/nginx/sites-available/ev-trip-planner /etc/nginx/sites-enabled/ev-trip-planner
sudo systemctl daemon-reload
sudo systemctl enable --quiet ev-trip-planner
sudo systemctl restart ev-trip-planner
sudo nginx -t
sudo systemctl reload nginx
