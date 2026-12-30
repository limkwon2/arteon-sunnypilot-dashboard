#!/usr/bin/env bash
# Deploy local ha_prod/ files to HA Prod (/config/www/sunnypilot_arteon/)
# IMPORTANT: Always verify on HA Dev first and get user confirmation before deploying to Prod!
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cp /mnt/c/Users/james/.ssh/id_ed25519 /tmp/.k && chmod 600 /tmp/.k
SSH="ssh -i /tmp/.k -o StrictHostKeyChecking=no -T hassio@192.168.0.140"

if [ "$1" = "--card" ]; then
  cat "$ROOT/ha_prod/sunnypilot-arteon-card.js" | $SSH 'sudo tee /config/www/sunnypilot_arteon/sunnypilot-arteon-card.js >/dev/null'
  echo "[OK] Deployed sunnypilot-arteon-card.js to HA Prod"
  shift
fi

if [ "$#" -gt 0 ]; then
  tar -czf - -C "$ROOT/ha_prod/preview" "$@" | $SSH 'sudo tar -xzf - -C /config/www/sunnypilot_arteon/preview'
  echo "[OK] Deployed to HA Prod preview: $*"
else
  tar -czf - -C "$ROOT/ha_prod/preview" . | $SSH 'sudo tar -xzf - -C /config/www/sunnypilot_arteon/preview'
  echo "[OK] Deployed ALL ha_prod/preview/ files to HA Prod"
fi
