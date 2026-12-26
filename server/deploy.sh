#!/usr/bin/env bash
# Creates the VM on exe.dev if needed, builds the server and puts it there. Needs Rust here, on Linux x86-64.
#   ./deploy.sh [vm name]
set -euo pipefail
cd "$(dirname "$0")"
VM=${1:-yeti-push}

cargo build --release --locked
if ! ssh exe.dev ls --json | grep -q "\"vm_name\": *\"$VM\""; then
  ssh exe.dev new --name="$VM" --cpu=1 --memory=2GB --disk=10GB --no-email
  ssh exe.dev share set-public "$VM"
fi
tar czf - setup.sh -C target/release yeti-push | ssh "$VM.exe.xyz" 'rm -rf ~/push && mkdir ~/push && tar xzf - -C ~/push && sudo bash ~/push/setup.sh; rm -rf ~/push'
echo "Admin: https://$VM.exe.xyz/"
