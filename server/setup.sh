#!/usr/bin/env bash
# Runs on the VM, as root, from the folder with the new version. deploy.sh does this.
set -euo pipefail
cd "$(dirname "$0")"
NODE=/opt/node
APP=/opt/yeti-push
DATA=/var/lib/yeti-push
ENV=/etc/yeti-push.env

if ! "$NODE/bin/node" -v 2>/dev/null | grep -q '^v22\.'; then
  case $(uname -m) in aarch64) ARCH=arm64 ;; *) ARCH=x64 ;; esac
  TMP=$(mktemp -d)
  URL=https://nodejs.org/dist/latest-v22.x
  curl -fsS "$URL/SHASUMS256.txt" | grep "linux-$ARCH.tar.gz" >"$TMP/sum"
  FILE=$(awk '{print $2}' "$TMP/sum")
  curl -fsS "$URL/$FILE" -o "$TMP/$FILE"
  (cd "$TMP" && sha256sum -c --quiet sum)
  rm -rf "$NODE" && mkdir -p "$NODE" && tar xzf "$TMP/$FILE" -C "$NODE" --strip-components=1 --no-same-owner
  rm -rf "$TMP"
fi
id yeti-push >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin yeti-push
install -d -m 700 -o yeti-push -g yeti-push "$DATA"
[ -f "$ENV" ] || (umask 077 && echo "ADMIN_PASSWORD=$(openssl rand -base64 24 | tr -d '/+=')" >"$ENV")

# Made ready beside the running one, so a failed install changes nothing.
rm -rf "$APP.new" && mkdir -p "$APP.new"
cp -r ./*.ts package.json package-lock.json public "$APP.new"
chmod -R u=rwX,go=rX "$APP.new"
(cd "$APP.new" && PATH="$NODE/bin:$PATH" npm ci --omit=dev --no-audit --no-fund --ignore-scripts)

cat >/etc/systemd/system/yeti-push.service <<UNIT
[Unit]
Description=Yeti push server
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
User=yeti-push
WorkingDirectory=$APP
EnvironmentFile=$ENV
Environment=NODE_ENV=production PORT=8000 PROXIED=1 DATA_DIR=$DATA
ExecStart=$NODE/bin/node --disable-warning=ExperimentalWarning main.ts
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
systemctl stop yeti-push 2>/dev/null || true
rm -rf "$APP" && mv "$APP.new" "$APP"
[ "${START:-1}" = 1 ] || exit 0
systemctl start yeti-push

for _ in $(seq 20); do
  curl -fsS http://localhost:8000/health >/dev/null 2>&1 && echo 'Running' && exit 0
  sleep 1
done
journalctl -u yeti-push -n 30 --no-pager
exit 1
