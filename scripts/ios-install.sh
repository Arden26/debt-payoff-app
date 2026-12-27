#!/bin/bash
# Builds the FinanceOS iPhone app on this Mac and installs it on the plugged-in iPhone (docs/IOS_APP.md).
# Needs Xcode with an Apple account signed in, and the iPhone plugged in, unlocked, with Developer Mode on.
# Only needed when ios/, the Capacitor packages or capacitor.config.json change: the app opens the live site.
set -euo pipefail
cd "$(dirname "$0")/.."
TEAM="${TEAM:-DXL8DVCZSS}"
if pgrep -x xcodebuild >/dev/null; then echo "Another Xcode build is running. Try again when it's done." >&2; exit 1; fi
FOUND="$(mktemp)"; trap 'rm -f "$FOUND"' EXIT
xcrun devicectl list devices --json-output "$FOUND" >/dev/null
# xcodebuild wants the phone's UDID, devicectl takes its own identifier.
read -r UDID DEVICE < <(node -e '
  const { result } = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  const d = result.devices.find((x) => x.hardwareProperties.deviceType === "iPhone" && x.hardwareProperties.reality !== "virtual" && x.connectionProperties.tunnelState !== "unavailable");
  if (d) console.log(d.hardwareProperties.udid, d.identifier);' "$FOUND") || { echo "No iPhone found. Plug it in and unlock it." >&2; exit 1; }
[ -d node_modules/@capacitor/ios ] || npm ci --no-audit --no-fund
npx cap sync ios
nice -n 20 xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Release -destination "id=$UDID" \
  -derivedDataPath ios/DerivedData -allowProvisioningUpdates DEVELOPMENT_TEAM="$TEAM" CODE_SIGN_IDENTITY="Apple Development" -quiet build
xcrun devicectl device install app --device "$DEVICE" ios/DerivedData/Build/Products/Release-iphoneos/App.app
