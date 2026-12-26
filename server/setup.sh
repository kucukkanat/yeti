#!/usr/bin/env bash
# Runs on the VM, as root, from the folder with the new version. deploy.sh does this.
set -euo pipefail
cd "$(dirname "$0")"
APP=/usr/local/bin/yeti-push
DATA=/var/lib/yeti-push
ENV=/etc/yeti-push.env

id yeti-push >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin yeti-push
install -d -m 700 -o yeti-push -g yeti-push "$DATA"
[ -f "$ENV" ] || (umask 077 && echo "ADMIN_PASSWORD=$(openssl rand -base64 24 | tr -d '/+=')" >"$ENV")

cat >/etc/systemd/system/yeti-push.service <<UNIT
[Unit]
Description=Yeti push server
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
User=yeti-push
EnvironmentFile=$ENV
Environment=PORT=8000 PROXIED=1 DATA_DIR=$DATA
ExecStart=$APP
Restart=always
RestartSec=5
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
ReadWritePaths=$DATA

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --quiet yeti-push
[ ! -f "$APP" ] || cp "$APP" "$APP.old"
install -m 755 yeti-push "$APP.new"
mv "$APP.new" "$APP"
systemctl restart yeti-push

for _ in $(seq 20); do
  curl -fsS http://localhost:8000/health >/dev/null 2>&1 && echo 'Running' && exit 0
  sleep 1
done
journalctl -u yeti-push -n 30 --no-pager
exit 1
