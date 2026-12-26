/**
 * Screen bugs that have been dealt with (docs/SCREEN_BUGS.md). Add the report's `sig` here in the
 * same change as the fix, with the version that ships it; the bug log then shows it as fixed, and
 * opens it again if a newer copy of the app still reports it.
 *
 * A false alarm gets `ignore: true` (and, ideally, a better check in src/lib/screenCheck.js).
 *
 * @type {{ sig: string, version?: string, ignore?: boolean, note?: string }[]}
 */
export const FIXED_BUGS = [];
