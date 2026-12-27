# FinanceOS iPhone app (Capacitor)

A native shell (`ios/`, `capacitor.config.json`) around the live site, https://financeos.spotterlink.app. Website changes
reach the app at once. It needs a new build only when `ios/`, `capacitor.config.json`, the `@capacitor/*` packages or the
icon change:

```
scripts/ios-install.sh     # on the Mac mini, iPhone plugged in and unlocked
```

Bundle id `app.spotterlink.financeos` (permanent). One Xcode build at a time on the Mac mini, always at low priority.

## Why it opens the live site
The sign-in cookie and the server's same-origin check (`functions/api/_middleware.js`) stay exactly as on the web. Files
bundled in the app would run from `capacitor://localhost` and need both loosened. The app has its own cookies, so it asks
to sign in once, separately from Safari and the home-screen app. `WKAppBoundDomains` + `limitsNavigationsToAppBoundDomains`
let the service worker run, so it opens offline after the first time; before that, `native/www/index.html` shows a retry page.

## What's different in the app
`inApp()` in `src/lib/iosApp.js` is the only check. Nothing from Capacitor ships in the website: the app injects its bridge.

- **Haptics:** the real ones, through `haptic()` in `src/lib/native.js`.
- **Reminders:** there is no Web Push in an app's web view, so `src/lib/appReminders.js` gives iOS the next 35 days of local
  notifications, worked out by the same `remindersToPush` the server uses. Redone when the data changes or the app opens. The
  switch is per phone, not synced. If the home-screen app has reminders on too, both will show.
- **Keyboard:** `FinanceOSWebView` in `SceneDelegate.swift` hides the grey form bar. Don't add `@capacitor/keyboard` for it:
  that plugin stops the web view hearing about the keyboard, so `visualViewport` never shrinks and sheets sit under the keys.
- **Clock and battery colour** follow the app's light or dark mode. No scroll bars, no "Add to Home Screen" steps.
- `SceneDelegate.swift` makes the root view controller in code, so a class set only in `Main.storyboard` is ignored.

## Links and sign-ins
- Trailhead sign-in stays in the app (`allowNavigation`). Every other site (pay links, SimpleFIN, Claude) opens in Safari.
- Google inbox sign-in isn't allowed in an app's web view, so Gmail offers an app password there.
- Plaid banks that sign in on the bank's own page would finish in Safari: connect those on the website. They show up in the
  app by themselves, like every connection.
- Apple Pay taps don't depend on the app: the Shortcut talks to the server with its own key.

## Icon
`npm run icons` also writes the app icon (1024, no transparency) and the launch image.
