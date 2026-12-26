#!/usr/bin/env bash
# Creates the VM on exe.dev if needed and deploys the server to it.
#   ./deploy.sh [vm name]
set -euo pipefail
cd "$(dirname "$0")"
VM=${1:-yeti-push}

if ! ssh exe.dev ls --json | grep -q "\"vm_name\": *\"$VM\""; then
  ssh exe.dev new --name="$VM" --cpu=1 --memory=2GB --disk=10GB --no-email
  ssh exe.dev share set-public "$VM"
fi
tar czf - --exclude=node_modules --exclude=data . | ssh "$VM.exe.xyz" 'rm -rf ~/push && mkdir ~/push && tar xzf - -C ~/push && sudo bash ~/push/setup.sh'
echo "Admin: https://$VM.exe.xyz/"
