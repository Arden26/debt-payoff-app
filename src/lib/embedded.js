/**
 * Is the app being shown inside another page? Only Trailhead (Arden's app hub) may do that, and
 * only on financeos.spotterlink.app: public/_headers has the rule. See docs/TRAILHEAD.md.
 *
 * A page that shows us in a frame could lay something over a button and borrow the tap. So the
 * admin panel, account security and everything that connects an outside service never render in
 * a frame: OpenOutside (components/Shared/OpenOutside.jsx) stands in and opens them in their own tab.
 */
export function embedded() {
  try { return window.self !== window.top; } catch { return true; }
}

/** The same page of the app, for opening in its own tab. */
export const outsideUrl = (page) => `${window.location.origin}/#/${page}`;
