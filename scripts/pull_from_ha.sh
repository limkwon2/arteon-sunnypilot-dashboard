#!/usr/bin/env bash
# Refresh local mirror from live Home Assistant (Prod + Dev + Backend)
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cp /mnt/c/Users/james/.ssh/id_ed25519 /tmp/.k && chmod 600 /tmp/.k
SSH="ssh -i /tmp/.k -o StrictHostKeyChecking=no -T hassio@192.168.0.140"

$SSH 'cat /config/www/sunnypilot_arteon/sunnypilot-arteon-card.js' > "$ROOT/ha_prod/sunnypilot-arteon-card.js"
$SSH 'cat /config/www/arteon_card/arteon-dashboard-card.js' > "$ROOT/ha_dev/arteon-dashboard-card.js"

$SSH 'cd /config/www/sunnypilot_arteon/preview && tar -czf - \
  index.html app.js vehicle.js hud.js speedcam.js replay-speedcam.js replay-cache.js \
  sim_v2_engine.js sim_p2_engine.js assist-stats.js consumables.js brand.js motion.js weather.js \
  sunnypilot-hud-overlay.js style.css v2.css v3.css v4.css' \
  | tar -xzf - -C "$ROOT/ha_prod/preview"

$SSH 'cd /config/www/arteon_card/preview && tar -czf - \
  index.html app.js vehicle.js hud.js speedcam.js sim.js replay-speedcam.js replay-cache.js \
  sim_v2_engine.js sim_p2_engine.js boeing_clacker.js assist-stats.js consumables.js brand.js motion.js weather.js \
  sunnypilot-hud-overlay.js style.css v2.css v3.css v4.css' \
  | tar -xzf - -C "$ROOT/ha_dev/preview"

echo "[OK] Synced live HA Dev & Prod into $ROOT"
