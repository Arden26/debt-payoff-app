#!/bin/bash
# Sets up the always-on FinanceOS release job on the Mac mini (see docs/MINI_RELEASES.md).
# Run it once, as yourself (not sudo):  bash scripts/mini/install.sh
# Safe to run again: it keeps your settings and restarts the job.
set -euo pipefail

HOME_DIR="${RELEASE_HOME:-$HOME/financeos-release}"
LABEL="app.financeos.release"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
REPO_URL="https://github.com/Arden26/debt-payoff-app.git"

need() { command -v "$1" >/dev/null 2>&1 || { echo "Missing $1. $2"; exit 1; }; }
need git "Install the Xcode command line tools: xcode-select --install"
need node "Install Node 22: brew install node@22 (or from nodejs.org)"
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 20 ]; then echo "Node $NODE_MAJOR is too old; install Node 22."; exit 1; fi

mkdir -p "$HOME_DIR" "$HOME/Library/LaunchAgents"
[ -d "$HOME_DIR/repo/.git" ] || git clone --quiet "$REPO_URL" "$HOME_DIR/repo"

ENV_FILE="$HOME_DIR/env"
if [ ! -f "$ENV_FILE" ]; then
  cat > "$ENV_FILE" <<'EOF'
# FinanceOS release job settings. Keep this file private (it is mode 600).
# A Cloudflare API token with: Account > Cloudflare Pages > Edit, Account > Workers Scripts > Edit,
# Account > Workers KV Storage > Edit, Account > D1 > Edit, Zone > Workers Routes > Edit.
CLOUDFLARE_API_TOKEN=
CLOUDFLARE_ACCOUNT_ID=d69a4f93a2961d957bb2654be0ffc319
# Optional: where to post a note after each release (your Workflow link ending in /log).
NOTIFY_URL=
POLL_SECONDS=180
EOF
  chmod 600 "$ENV_FILE"
  echo "Wrote $ENV_FILE (add a Cloudflare token there, or use this Mac's wrangler login)."
fi
chmod 600 "$ENV_FILE"
if ! grep -q '^CLOUDFLARE_API_TOKEN=.\+' "$ENV_FILE"; then
  # No token: fine if wrangler is already signed in on this Mac (`npx wrangler login`).
  if (cd "$HOME_DIR/repo" && npx --yes wrangler whoami 2>&1 | grep -q 'not authenticated'); then
    echo "Cloudflare isn't signed in. Put a token in $ENV_FILE or run: npx wrangler login. Then run this script again."
    exit 1
  fi
fi

NODE_BIN="$(command -v node)"
PATH_LINE="$(dirname "$NODE_BIN"):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
RUNNER="$HOME_DIR/run.sh"
# The runner loads the settings and always starts the latest release script from main.
cat > "$RUNNER" <<EOF
#!/bin/bash
set -a; . "$ENV_FILE"; set +a
[ -n "\$CLOUDFLARE_API_TOKEN" ] || unset CLOUDFLARE_API_TOKEN
[ -n "\$NOTIFY_URL" ] || unset NOTIFY_URL
export PATH="$PATH_LINE" RELEASE_HOME="$HOME_DIR"
cd "$HOME_DIR/repo" && git fetch --quiet origin main && git show FETCH_HEAD:scripts/mini/release.mjs > "$HOME_DIR/release.mjs.new" \\
  && git show FETCH_HEAD:scripts/mini/lib.mjs > "$HOME_DIR/lib.mjs" && mv "$HOME_DIR/release.mjs.new" "$HOME_DIR/release.mjs" || true
exec caffeinate -i "$NODE_BIN" "$HOME_DIR/release.mjs" "\$@"
EOF
chmod 700 "$RUNNER"

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$RUNNER</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>60</integer>
  <key>StandardOutPath</key><string>$HOME_DIR/launchd.log</string>
  <key>StandardErrorPath</key><string>$HOME_DIR/launchd.log</string>
</dict>
</plist>
EOF

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "The FinanceOS release job is running. Log: $HOME_DIR/release.log"
echo "Status: launchctl print gui/$(id -u)/$LABEL | head -20"
