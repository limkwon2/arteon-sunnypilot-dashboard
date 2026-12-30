#!/usr/bin/env bash
# Deploy local ha_dev/ files to HA Dev (/config/www/arteon_card/)
# Usage: bash scripts/deploy_dev.sh [file1 file2 ...]
# If no files given, deploys all preview source files (NOT arteon-dashboard-card.js unless passed --card)
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cp /mnt/c/Users/james/.ssh/id_ed25519 /tmp/.k && chmod 600 /tmp/.k
SSH="ssh -i /tmp/.k -o StrictHostKeyChecking=no -T hassio@192.168.0.140"

if [ "$1" = "--card" ]; then
  cat "$ROOT/ha_dev/arteon-dashboard-card.js" | $SSH 'sudo tee /config/www/arteon_card/arteon-dashboard-card.js >/dev/null'
  echo "[OK] Deployed arteon-dashboard-card.js to HA Dev"
  shift
fi

if [ "$#" -gt 0 ]; then
  tar -czf - -C "$ROOT/ha_dev/preview" "$@" | $SSH 'sudo tar -xzf - -C /config/www/arteon_card/preview'
  echo "[OK] Deployed to HA Dev preview: $*"
else
  tar -czf - -C "$ROOT/ha_dev/preview" . | $SSH 'sudo tar -xzf - -C /config/www/arteon_card/preview'
  echo "[OK] Deployed ALL ha_dev/preview/ files to HA Dev"
fi
