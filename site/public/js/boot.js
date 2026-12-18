// Apply the saved appearance before first paint to avoid a flash.
// Kept as an external file so the page can run under a strict script-src CSP.
(function () {
  try {
    var p = JSON.parse(localStorage.getItem("wd_prefs") || "{}");
    var root = document.documentElement;
    var theme = p.theme || "aether-dark";
    if (["aether-dark", "aether-light", "midnight", "graphite", "high-contrast", "custom"].indexOf(theme) >= 0) root.setAttribute("data-theme", theme);
    if (p.density) root.setAttribute("data-density", p.density);
    if (p.font) root.setAttribute("data-font", p.font);
    if (p.animation === false) root.setAttribute("data-anim", "off");
    if (p.layout) root.setAttribute("data-layout", p.layout);
    if (p.accent && /^#[0-9a-fA-F]{6}$/.test(p.accent)) {
      root.style.setProperty("--accent", p.accent);
      root.style.setProperty("--ring", p.accent + "73");
    }
    if (p.sidebar === "collapsed") document.documentElement.setAttribute("data-sidebar", "collapsed");
  } catch (e) {}
})();
