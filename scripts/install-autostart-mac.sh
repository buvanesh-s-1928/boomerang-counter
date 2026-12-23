#!/bin/bash
# Makes Boomerang start by itself when this Mac logs in. Remove with: launchctl unload ~/Library/LaunchAgents/in.boomerang.plist
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
P="$HOME/Library/LaunchAgents/in.boomerang.plist"
cat > "$P" <<X
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>in.boomerang</string>
<key>ProgramArguments</key><array><string>/bin/bash</string><string>$ROOT/scripts/start.sh</string></array>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
<key>StandardErrorPath</key><string>$ROOT/data/server.log</string>
</dict></plist>
X
mkdir -p "$ROOT/data"; launchctl unload "$P" 2>/dev/null || true; launchctl load "$P"
echo "Done. Boomerang now starts when you log in."
