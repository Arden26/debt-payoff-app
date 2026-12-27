// Trailhead helper, version 3. Copy this file into an app and load it with
//   <script src="/trailhead-embed.js"></script>
// in <head>, before the app's own scripts (no "defer" or "async").
//
// It does nothing unless the app is open inside Trailhead. There, it does five things.
//
// 1. Gives the app its own back history. A browser keeps one history for all framed apps together,
//    so without this, history.back() in one app can undo a page in another.
// 2. Adds the class "in-trailhead" to <html>, so the app can move its own bottom tabs out of the
//    way of Trailhead's, or hide things that make no sense there, such as an install button.
// 3. Stops pinch zoom, as in the rest of Trailhead.
// 4. Tells Trailhead the app's colour, so the menu around it matches: its <meta name="theme-color">, or
//    without one the page's background. Changing either later is noticed too.
// 5. Keeps the text box you are typing in above the keyboard.
(() => {
  if (window.parent === window) return;
  document.documentElement.classList.add("in-trailhead");

  /* ---------- the app's own history */
  const replace = history.replaceState.bind(history);
  const here = () => ({ state: history.state, url: location.href });
  const entries = [here()];
  let at = 0;
  const add = () => {
    entries.length = ++at;
    entries.push(here());
  };
  history.pushState = (state, _, url) => {
    replace(state, "", url);
    add();
  };
  history.replaceState = (state, _, url) => {
    replace(state, "", url);
    entries[at] = here();
  };
  history.go = (n = 0) => {
    if (!n) return location.reload();
    // Later, like the real one, so code after history.back() runs first.
    setTimeout(() => {
      if (!entries[at + n]) return;
      const oldURL = location.href;
      at += n;
      replace(entries[at].state, "", entries[at].url);
      dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
      if (new URL(oldURL).hash !== location.hash) dispatchEvent(new HashChangeEvent("hashchange", { oldURL, newURL: location.href }));
    });
  };
  history.back = () => history.go(-1);
  history.forward = () => history.go(1);
  // Plain "#section" links would add a step to the shared history, so go there without one.
  addEventListener("click", (e) => {
    const a = e.target instanceof Element && e.target.closest("a[href]");
    if (!a || a.target || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (!a.hash || a.href.split("#")[0] !== location.href.split("#")[0]) return;
    e.preventDefault();
    location.replace(a.href);
  });
  addEventListener("hashchange", (e) => {
    if (!e.isTrusted || entries[at].url === location.href) return;
    if (entries[at - 1]?.url === location.href) at--;
    else add();
  });

  /* ---------- the app's colour */
  const probe = document.createElement("i");
  let told = "";
  const tell = () => {
    const metas = [...document.querySelectorAll('meta[name="theme-color"]')];
    const meta = metas.find((m) => m.content && (!m.media || matchMedia(m.media).matches));
    let color = "";
    if (meta) {
      probe.style.color = "";
      probe.style.color = meta.content;
      document.documentElement.append(probe);
      color = getComputedStyle(probe).color;
      probe.remove();
    } else if (document.body) {
      color = [document.body, document.documentElement].map((e) => getComputedStyle(e).backgroundColor).find((c) => c.startsWith("rgb(")) || "";
    }
    if (color && color !== told) parent.postMessage({ type: "trailhead:color", color: (told = color) }, "https://trailhead.spotterlink.app");
  };
  let soon = 0;
  const later = () => {
    clearTimeout(soon);
    soon = setTimeout(tell, 50);
  };
  const start = () => {
    tell();
    new MutationObserver(later).observe(document.head, { childList: true, subtree: true, attributeFilter: ["content", "media"] });
    new MutationObserver(later).observe(document.documentElement, { attributeFilter: ["class", "style", "data-theme"] });
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", later);
  };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", start);
  else start();
  addEventListener("load", later);

  // The app gets shorter when the keyboard opens, which can leave the text box below the edge.
  addEventListener("resize", () => {
    const box = document.activeElement;
    if (!box?.matches("input, textarea, select, [contenteditable]")) return;
    const { top, bottom } = box.getBoundingClientRect();
    if (bottom > innerHeight || top < 0) box.scrollIntoView({ block: "center" });
  });

  // No pinch zoom inside Trailhead: iPhones ignore the page setting for it.
  for (const type of ["gesturestart", "gesturechange"]) document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
})();
