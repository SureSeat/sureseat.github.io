/* SureSeat festive theme — Christmas / New Year 2026–27.
   Auto-on through 2 Jan 2027, 23:59 IST. Remove with festive.css after the season.
   Force with ?festive=1 or ?festive=0. */
(function () {
  var START = Date.parse("2026-11-15T00:00:00+05:30");
  var END = Date.parse("2027-01-02T23:59:59+05:30");
  var BANNER = "Christmas and New Year seats sell out fast. Book your trip home early, and we'll confirm on WhatsApp.";
  var DISMISS_KEY = "sureseatFestiveBanner";

  function queryFlag() {
    try {
      var raw = String(location.search || "");
      if (/(?:^|[?&])festive=0(?:&|$)/.test(raw)) return false;
      if (/(?:^|[?&])festive=1(?:&|$)/.test(raw)) return true;
    } catch (e) {}
    return null;
  }

  function reducedMotion() {
    return window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  var forced = queryFlag();
  var now = Date.now();
  var inSeason = now >= START && now <= END;
  var on = forced === null ? inSeason : forced;

  window.__sureseatFestive = on;
  window.__sureseatFestiveUntil = "2027-01-02T23:59:59+05:30";
  window.__sureseatFestiveBanner = BANNER;

  if (!on) return;

  document.documentElement.classList.add("festive");
  if (reducedMotion()) document.documentElement.classList.add("festive-static");

  function dismissed() {
    try { return sessionStorage.getItem(DISMISS_KEY) === "0"; } catch (e) { return false; }
  }

  function placeBanner() {
    if (dismissed()) return;
    if (document.getElementById("festive-banner")) return;
    var header = document.querySelector("header.site-header");
    if (!header || !header.parentNode) return;
    var bar = document.createElement("div");
    bar.className = "festive-banner";
    bar.id = "festive-banner";
    bar.setAttribute("role", "region");
    bar.setAttribute("aria-label", "Seasonal notice");
    var p = document.createElement("p");
    p.textContent = BANNER;
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "festive-banner-dismiss";
    btn.setAttribute("aria-label", "Dismiss");
    btn.textContent = "\u00d7";
    btn.addEventListener("click", function () {
      try { sessionStorage.setItem(DISMISS_KEY, "0"); } catch (e) {}
      bar.remove();
      if (window.SureSeatAnalytics && typeof window.SureSeatAnalytics.track === "function") {
        window.SureSeatAnalytics.track("festive_banner_close");
      }
    });
    bar.appendChild(p);
    bar.appendChild(btn);
    header.parentNode.insertBefore(bar, header.nextSibling);
  }

  function placeSnow() {
    if (reducedMotion()) return;
    if (document.getElementById("festive-snow")) return;
    var snow = document.createElement("div");
    snow.id = "festive-snow";
    snow.setAttribute("aria-hidden", "true");
    for (var i = 0; i < 6; i++) snow.appendChild(document.createElement("i"));
    document.body.appendChild(snow);
  }

  function ready(fn) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", fn);
    else fn();
  }

  ready(function () {
    placeBanner();
    placeSnow();
  });
})();
