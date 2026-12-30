#!/usr/bin/env bash
# Show differences between local Prod and Dev preview files
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
for f in index.html app.js vehicle.js hud.js speedcam.js replay-speedcam.js assist-stats.js consumables.js weather.js motion.js style.css v2.css v3.css v4.css; do
  if diff -q "$ROOT/ha_prod/preview/$f" "$ROOT/ha_dev/preview/$f" >/dev/null 2>&1; then
    echo "SAME  $f"
  else
    lines=$(diff -u "$ROOT/ha_prod/preview/$f" "$ROOT/ha_dev/preview/$f" | wc -l)
    echo "DIFF  $f ($lines diff lines)"
  fi
done
