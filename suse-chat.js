/* SureSeat v11 — SuSe, the SureSeat travel cat (guided chat, hands off to WhatsApp) */
(function () {
  "use strict";
  if (document.getElementById("suse-launch")) return;

  var WA = "https://wa.me/916282255758";
  var AVATAR = "suse-avatar.jpg";
  var CITIES = ["Bengaluru", "Kannur", "Chennai", "Coimbatore", "Trivandrum"];
  var CITY_ALIASES = {
    bangalore: "Bengaluru", bengaluru: "Bengaluru", blr: "Bengaluru",
    kannur: "Kannur", cannanore: "Kannur",
    chennai: "Chennai", madras: "Chennai",
    coimbatore: "Coimbatore", kovai: "Coimbatore",
    trivandrum: "Trivandrum", thiruvananthapuram: "Trivandrum", tvm: "Trivandrum"
  };
  var SEATS = ["AC Sleeper", "AC Seater", "Non-AC", "Any"];

  function waLink(text) { return WA + "?text=" + encodeURIComponent(text); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function track(name, params) {
    try { if (window.SureSeatAnalytics && window.SureSeatAnalytics.track) window.SureSeatAnalytics.track(name, params || {}); } catch (e) {}
  }
  function isoDate(d) {
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function prettyDate(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
    if (!m) return iso || "";
    var d = new Date(+m[1], +m[2] - 1, +m[3]);
    return d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  }

  /* ---------- DOM ---------- */
  var launch = el("button", "suse-launch");
  launch.type = "button";
  launch.id = "suse-launch";
  launch.setAttribute("aria-haspopup", "dialog");
  launch.setAttribute("aria-expanded", "false");
  launch.setAttribute("aria-controls", "suse-panel");
  launch.setAttribute("aria-label", "Chat with SuSe, the SureSeat travel cat");
  var la = el("span", "suse-launch-avatar");
  var laImg = el("img"); laImg.src = AVATAR; laImg.alt = ""; laImg.width = 48; laImg.height = 48;
  la.appendChild(laImg); la.appendChild(el("span", "suse-dot"));
  launch.appendChild(la);
  launch.appendChild(el("span", "suse-launch-label", "Chat with SuSe"));

  var panel = el("section", "suse-panel");
  panel.id = "suse-panel";
  panel.hidden = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "SuSe chat");

  var head = el("header", "suse-head");
  var ha = el("span", "suse-head-avatar");
  var haImg = el("img"); haImg.src = AVATAR; haImg.alt = ""; haImg.width = 42; haImg.height = 42;
  ha.appendChild(haImg); ha.appendChild(el("span", "suse-dot"));
  var ht = el("div", "suse-head-text");
  ht.appendChild(el("p", "suse-head-title", "SuSe"));
  ht.appendChild(el("p", "suse-head-sub", "SureSeat Travel Cat · Online"));
  var resetBtn = el("button", "suse-icon-btn suse-reset", "↺");
  resetBtn.type = "button"; resetBtn.title = "Start over"; resetBtn.setAttribute("aria-label", "Start chat over");
  var closeBtn = el("button", "suse-icon-btn suse-close", "×");
  closeBtn.type = "button"; closeBtn.title = "Close"; closeBtn.setAttribute("aria-label", "Close SuSe chat");
  head.appendChild(ha); head.appendChild(ht); head.appendChild(resetBtn); head.appendChild(closeBtn);

  var body = el("div", "suse-body");
  body.setAttribute("aria-live", "polite");

  var foot = el("form", "suse-foot");
  foot.setAttribute("autocomplete", "off");
  var input = el("input");
  input.type = "text"; input.placeholder = "Type a message…"; input.setAttribute("aria-label", "Message SuSe");
  input.maxLength = 200;
  var send = el("button", "suse-send");
  send.type = "submit"; send.setAttribute("aria-label", "Send");
  send.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4z"/></svg>';
  foot.appendChild(input); foot.appendChild(send);

  panel.appendChild(head); panel.appendChild(body); panel.appendChild(foot);
  document.body.appendChild(launch);
  document.body.appendChild(panel);

  /* ---------- conversation helpers ---------- */
  var trip = {};
  var lastAnchor = null;

  function scrollBottom() { body.scrollTop = body.scrollHeight; }
  function clearTransient() {
    Array.prototype.forEach.call(body.querySelectorAll("[data-transient]"), function (n) { n.remove(); });
  }
  function bot(text, html) {
    var row = el("div", "suse-msg suse-msg-bot");
    var img = el("img", "suse-msg-avatar"); img.src = AVATAR; img.alt = ""; img.width = 26; img.height = 26;
    var b = el("div", "suse-bubble");
    if (html) b.innerHTML = html; else b.textContent = text;
    row.appendChild(img); row.appendChild(b);
    body.appendChild(row);
    lastAnchor = row;
    scrollBottom();
    return row;
  }
  function user(text) {
    clearTransient();
    var row = el("div", "suse-msg suse-msg-user");
    row.appendChild(el("div", "suse-bubble", text));
    body.appendChild(row);
    scrollBottom();
  }
  function options(items, opts) {
    opts = opts || {};
    var box = el("div", "suse-options" + (opts.menu ? " suse-options-menu" : ""));
    box.setAttribute("data-transient", "1");
    items.forEach(function (it) {
      var b = el("button", "suse-chip" + (it.muted ? " suse-chip-muted" : ""), it.label);
      b.type = "button";
      b.addEventListener("click", function () { it.onClick(); });
      box.appendChild(b);
    });
    body.appendChild(box);
    if (opts.scrollTo && lastAnchor) lastAnchor.scrollIntoView({ block: "start" });
    else scrollBottom();
    return box;
  }
  function inlineField(kind, placeholder, onSubmit) {
    var row = el("div", "suse-inline");
    row.setAttribute("data-transient", "1");
    var inp = el("input");
    inp.type = kind; inp.placeholder = placeholder; inp.setAttribute("aria-label", placeholder);
    if (kind === "date") inp.min = isoDate(new Date());
    var btn = el("button", null, kind === "date" ? "Set" : "Next");
    btn.type = "button";
    function go() {
      var v = (inp.value || "").trim();
      if (!v) { inp.focus(); return; }
      onSubmit(v);
    }
    btn.addEventListener("click", go);
    inp.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); go(); } });
    row.appendChild(inp); row.appendChild(btn);
    body.appendChild(row);
    scrollBottom();
  }
  function stepLabel(n) {
    var s = el("p", "suse-step", "Step " + n + " of 4");
    s.setAttribute("data-transient", "1");
    body.appendChild(s);
  }
  function waButton(label, text, source) {
    var a = el("a", "suse-btn suse-btn-wa", label);
    a.href = waLink(text); a.target = "_blank"; a.rel = "noopener";
    a.addEventListener("click", function () { track("whatsapp_click", { source: source || "suse" }); });
    return a;
  }
  function ghostButton(label, fn) {
    var b = el("button", "suse-btn suse-btn-ghost", label);
    b.type = "button"; b.addEventListener("click", fn);
    return b;
  }

  /* ---------- menu ---------- */
  var MENU = [
    { label: "Book a bus / Check fares", key: "book" },
    { label: "Flat discounts & offers", key: "discount" },
    { label: "Cabs & Tours (Soon)", key: "cabs" },
    { label: "Boarding & cancellations", key: "boarding" },
    { label: "Chat on WhatsApp", key: "whatsapp" }
  ];
  function menu(promptText, greeting) {
    clearTransient();
    bot(promptText || "What would you like to do next?");
    options(MENU.map(function (m) {
      return { label: m.label, onClick: function () { user(m.label); run(m.key); } };
    }), { menu: true, scrollTo: !!greeting });
  }
  function moreOptions() {
    options([
      { label: "Book a bus", onClick: function () { user("Book a bus"); run("book"); } },
      { label: "Main menu", muted: true, onClick: function () { user("Main menu"); menu(); } }
    ]);
  }

  function run(key) {
    if (key === "book") return bookStart();
    if (key === "discount") return discounts();
    if (key === "cabs") return cabs();
    if (key === "boarding") return boarding();
    if (key === "whatsapp") return whatsapp();
  }

  function start() {
    body.innerHTML = "";
    trip = {};
    bot("Hi! I'm SuSe, your SureSeat travel cat. How can I help you today?");
    options(MENU.map(function (m) {
      return { label: m.label, onClick: function () { user(m.label); run(m.key); } };
    }), { menu: true, scrollTo: true });
  }

  /* ---------- booking flow ---------- */
  function bookStart() {
    trip = {};
    clearTransient();
    bot("Great! Let's find your bus. I'll ask 4 quick questions, then pass your trip to our team on WhatsApp for a live fare.");
    askFrom();
  }
  function askFrom() {
    clearTransient();
    stepLabel(1);
    bot("Which city are you travelling from?");
    options(CITIES.map(function (c) { return { label: c, onClick: function () { setFrom(c); } }; }));
    inlineField("text", "Other city", function (v) { setFrom(normCity(v)); });
  }
  function setFrom(c) {
    trip.from = c; user(c);
    bot("Got it, from " + c + ".");
    askTo();
  }
  function askTo() {
    clearTransient();
    stepLabel(2);
    bot("And where are you going?");
    options(CITIES.filter(function (c) { return c.toLowerCase() !== String(trip.from).toLowerCase(); })
      .map(function (c) { return { label: c, onClick: function () { setTo(c); } }; }));
    inlineField("text", "Other city", function (v) { setTo(normCity(v)); });
  }
  function setTo(c) {
    if (String(c).toLowerCase() === String(trip.from).toLowerCase()) {
      user(c);
      bot("That's the same as your starting city. Please pick a different destination.");
      askTo();
      return;
    }
    trip.to = c; user(c);
    bot(trip.from + " to " + c + ", nice choice!");
    askDate();
  }
  function askDate() {
    clearTransient();
    stepLabel(3);
    bot("When are you travelling?");
    var today = new Date();
    var tom = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
    var xmas = new Date(today.getFullYear(), 11, 23);
    if (xmas < new Date(today.getFullYear(), today.getMonth(), today.getDate())) xmas = new Date(today.getFullYear() + 1, 11, 23);
    var chips = [
      { label: "Today", onClick: function () { setDate(isoDate(today), "Today"); } },
      { label: "Tomorrow", onClick: function () { setDate(isoDate(tom), "Tomorrow"); } }
    ];
    if (isoDate(xmas) !== isoDate(today) && isoDate(xmas) !== isoDate(tom)) {
      chips.push({ label: "23 Dec", onClick: function () { setDate(isoDate(xmas), "23 Dec"); } });
    }
    options(chips);
    inlineField("date", "Pick a date", function (v) { setDate(v, prettyDate(v)); });
  }
  function setDate(iso, label) {
    trip.dateIso = iso;
    trip.date = prettyDate(iso);
    user(label === trip.date ? label : label + " (" + trip.date + ")");
    askSeat();
  }
  function askSeat() {
    clearTransient();
    stepLabel(4);
    bot("Any seat preference?");
    options(SEATS.map(function (s) { return { label: s, onClick: function () { setSeat(s); } }; }));
  }
  function setSeat(s) {
    trip.seat = s; user(s);
    showSummary();
  }
  function tripText() {
    return "Hi SureSeat, I'd like a fare quote.\nFrom: " + trip.from + "\nTo: " + trip.to +
      "\nDate: " + trip.date + "\nSeat type: " + trip.seat;
  }
  function showSummary() {
    clearTransient();
    bot("Here's your trip summary. Tap below and our team will reply on WhatsApp with live seats, fares and your flat discount.");
    var card = el("div", "suse-card");
    card.appendChild(el("p", "suse-card-title", "Your trip"));
    var dl = el("dl");
    [["From", trip.from], ["To", trip.to], ["Date", trip.date], ["Seat type", trip.seat]].forEach(function (r) {
      dl.appendChild(el("dt", null, r[0])); dl.appendChild(el("dd", null, r[1]));
    });
    card.appendChild(dl);
    card.appendChild(el("p", "suse-card-note", "Flat discount applied on every booking."));
    var acts = el("div", "suse-actions");
    acts.appendChild(waButton("Send to WhatsApp for Instant Quote", tripText(), "suse_quote"));
    acts.appendChild(ghostButton("Start again", function () { user("Start again"); bookStart(); }));
    card.appendChild(acts);
    body.appendChild(card);
    moreOptions();
    card.scrollIntoView({ block: "nearest" });
  }

  /* ---------- info topics ---------- */
  function discounts() {
    clearTransient();
    bot(null, "SureSeat gives you a <strong>guaranteed flat discount on every booking</strong>, whether you book on this website or directly on WhatsApp. No minimum spend tricks and no points to collect — the discount is applied when we confirm your seat and fare.");
    var blk = el("div", "suse-block suse-actions");
    blk.appendChild(ghostButton("Book a bus now", function () { user("Book a bus now"); bookStart(); }));
    body.appendChild(blk);
    moreOptions();
  }
  function cabs() {
    clearTransient();
    bot(null, "Cabs &amp; Tours are <strong>launching soon</strong> on SureSeat. We're finalizing our verified driver network for:<br>• <strong>Pickup &amp; Drop</strong> — airport, railway station and city transfers<br>• <strong>Tour Packages</strong> — weekend getaways and family itineraries<br>• <strong>Outstation &amp; Rentals</strong> — chauffeur-driven sedans, SUVs and tempo travellers");
    var blk = el("div", "suse-block suse-actions");
    blk.appendChild(waButton("Request Early Access on WhatsApp", "Hi SureSeat, I'm interested in a cab or tour package.", "suse_cabs"));
    blk.appendChild(ghostButton("See Cabs & Tours section", function () {
      close(false);
      var t = document.getElementById("cabs");
      if (t && document.body.classList.contains("page-cabs")) { t.scrollIntoView({ behavior: "smooth", block: "start" }); }
      else if (t) { if (history.replaceState) history.replaceState(null, "", "#cabs"); t.scrollIntoView({ behavior: "smooth", block: "start" }); }
      else { location.href = "cabs.html"; }
    }));
    body.appendChild(blk);
    moreOptions();
  }
  function boarding() {
    clearTransient();
    bot("Once your seat is confirmed, your ticket and boarding details (boarding point, time and operator contact) are sent straight to you on WhatsApp, so everything stays in one chat.");
    bot("For cancellations or rescheduling, just message us on WhatsApp. We follow the bus operator's cancellation policy and handle it quickly for you.");
    var blk = el("div", "suse-block suse-actions");
    blk.appendChild(waButton("Ask about my ticket on WhatsApp", "Hi SureSeat, I have a question about my ticket, boarding or cancellation.", "suse_boarding"));
    body.appendChild(blk);
    moreOptions();
  }
  function whatsapp() {
    clearTransient();
    bot("Sure! Tap below to chat with our team directly on WhatsApp.");
    var blk = el("div", "suse-block suse-actions");
    blk.appendChild(waButton("Chat on WhatsApp", "Hi SureSeat, I'd like to book a bus ticket.", "suse_direct"));
    body.appendChild(blk);
    moreOptions();
  }

  /* ---------- free text ---------- */
  function normCity(v) {
    var k = String(v).trim().toLowerCase();
    if (CITY_ALIASES[k]) return CITY_ALIASES[k];
    return String(v).trim().replace(/\s+/g, " ").replace(/\b\w/g, function (ch) { return ch.toUpperCase(); }).slice(0, 40);
  }
  function findCities(text) {
    var found = [];
    Object.keys(CITY_ALIASES).forEach(function (alias) {
      var re = new RegExp("\\b" + alias + "\\b");
      var m = re.exec(text);
      if (m) found.push({ pos: m.index, city: CITY_ALIASES[alias] });
    });
    found.sort(function (a, b) { return a.pos - b.pos; });
    var out = [];
    found.forEach(function (f) { if (out.indexOf(f.city) === -1) out.push(f.city); });
    return out;
  }
  function handleText(raw) {
    var text = String(raw || "").trim();
    if (!text) return;
    user(text);
    var t = text.toLowerCase();
    if (/\b(cab|cabs|taxi|taxis|tour|tours|package|packages|rent|rental|rentals|airport|pickup|pick up|drop)\b/.test(t)) return cabs();
    if (/\b(discount|discounts|offer|offers|promo|coupon|code|deal|deals)\b/.test(t)) return discounts();
    if (/\b(cancel|cancellation|cancellations|refund|refunds|boarding|ticket|tickets|reschedule|rescheduling)\b/.test(t)) return boarding();
    var cities = findCities(t);
    if (/\b(bus|buses|fare|fares|book|booking|price|prices|seat|seats|sleeper|travel)\b/.test(t) || cities.length) {
      trip = {};
      if (cities.length >= 2) {
        trip.from = cities[0]; trip.to = cities[1];
        bot("Got it, " + trip.from + " to " + trip.to + ".");
        return askDate();
      }
      if (cities.length === 1) { trip.from = cities[0]; bot("Got it, from " + cities[0] + "."); return askTo(); }
      return bookStart();
    }
    if (/\b(whatsapp|human|person|agent|call|talk)\b/.test(t)) return whatsapp();
    if (/\b(hi|hello|hey|menu|help|start)\b/.test(t)) return menu("Hi there! Pick an option below.");
    bot("Sorry, I didn't quite catch that. I can help with bus bookings and fares, flat discounts, cabs & tours, or boarding and cancellations.");
    options(MENU.map(function (m) {
      return { label: m.label, onClick: function () { user(m.label); run(m.key); } };
    }), { menu: true });
  }

  /* ---------- open / close ---------- */
  var started = false;
  function open() {
    panel.hidden = false;
    document.body.classList.add("suse-open");
    launch.setAttribute("aria-expanded", "true");
    if (!started) { start(); started = true; }
    track("suse_open", {});
    setTimeout(function () { input.focus({ preventScroll: true }); }, 50);
  }
  function close(focusLaunch) {
    panel.hidden = true;
    document.body.classList.remove("suse-open");
    launch.setAttribute("aria-expanded", "false");
    if (focusLaunch !== false) launch.focus({ preventScroll: true });
  }
  launch.addEventListener("click", open);
  closeBtn.addEventListener("click", function () { close(true); });
  resetBtn.addEventListener("click", function () { start(); });
  foot.addEventListener("submit", function (e) {
    e.preventDefault();
    var v = input.value; input.value = "";
    handleText(v);
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !panel.hidden) close(true);
  });
  // Close the mobile menu if it links to #cabs while open? not needed.
  window.SureSeatSuSe = { open: open, close: close, reset: start };
})();
