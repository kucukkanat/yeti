#!/usr/bin/env bash
# Creates the VM on exe.dev if needed and deploys the server to it. Needs Node and npm here.
#   ./deploy.sh [vm name]
set -euo pipefail
cd "$(dirname "$0")"
VM=${1:-yeti-push}

if ! ssh exe.dev ls --json | grep -q "\"vm_name\": *\"$VM\""; then
  ssh exe.dev new --name="$VM" --cpu=1 --memory=2GB --disk=10GB --no-email
  ssh exe.dev share set-public "$VM"
fi
# One plain file: run from the .ts files, Node keeps a TypeScript compiler in memory, which is more than the server itself needs.
[ -d ../node_modules ] || npm ci --prefix ..
npm ci --omit=dev --no-audit --no-fund
npm run build
tar czf - dist setup.sh | ssh "$VM.exe.xyz" 'rm -rf ~/push && mkdir ~/push && tar xzf - -C ~/push && sudo bash ~/push/setup.sh'
echo "Admin: https://$VM.exe.xyz/"
