/* SureSeat — WhatsApp booking request flow (static, no backend, no live inventory) */
(function () {
  "use strict";

  const WHATSAPP_NUMBER = "916282255758"; // +91 62822 55758
  const MAX_PAX = 10;
  const PREFS = ["Window", "Lower berth", "Upper berth", "Front", "Middle", "Back", "Seats together"];

  const ALIASES = {
    bangalore: "Bengaluru", bengalore: "Bengaluru",
    calicut: "Kozhikode (Calicut)", kozhikode: "Kozhikode (Calicut)",
    kochi: "Kochi (Ernakulam)", cochin: "Kochi (Ernakulam)", ernakulam: "Kochi (Ernakulam)",
    trivandrum: "Thiruvananthapuram", tvm: "Thiruvananthapuram",
    mangalore: "Mangaluru", mysore: "Mysuru", trichy: "Tiruchirappalli", tiruchi: "Tiruchirappalli",
    taliparamba: "Thaliparamba", taliparambu: "Thaliparamba", thalipparamba: "Thaliparamba",
    pondicherry: "Puducherry", cannanore: "Kannur", tellicherry: "Thalassery",
    trissur: "Thrissur", palghat: "Palakkad", alleppey: "Alappuzha", quilon: "Kollam",
    bathery: "Sulthan Bathery", "sultan bathery": "Sulthan Bathery", hubli: "Hubballi",
    shimoga: "Shivamogga", nellai: "Tirunelveli", udhagamandalam: "Ooty",
    kasargod: "Kasaragod", payannur: "Payyanur", vatakara: "Vadakara", tirupathi: "Tirupati"
  };

  const $ = function (id) { return document.getElementById(id); };
  const form = $("booking-form");
  function trackEvent(name, params) {
    if (window.SureSeatAnalytics && typeof window.SureSeatAnalytics.track === "function") {
      window.SureSeatAnalytics.track(name, params);
    }
  }
  let lastRouteTracked = "";
  function maybeTrackRoute() {
    if (!fromCity || !toCity) return;
    const from = resolveCity(fromCity.value) || fromCity.dataset.city;
    const to = resolveCity(toCity.value) || toCity.dataset.city;
    if (!from || !to || from === to) return;
    const key = String(from) + "__" + String(to);
    if (key === lastRouteTracked) return;
    lastRouteTracked = key;
    trackEvent("route_selected", { from: from, to: to });
  }
  const fromCity = $("from-city"), toCity = $("to-city");
  const fromStop = $("from-stop"), toStop = $("to-stop");
  const dateInput = $("travel-date");
  const timePref = $("time-pref"), timeSpecific = $("time-specific");
  const busType = $("bus-type"), operatorInput = $("operator");
  const paxSelect = $("pax"), passengersEl = $("passengers"), phoneInput = $("phone");
  const chipsEl = $("pref-chips");
  const formError = $("form-error");
  const msgPreview = $("msg-preview");
  const waFallback = $("wa-fallback");
  const DONE_KEY = "sureseatBookingDone";
  const menuToggle = document.querySelector(".menu-toggle");
  const nav = $("site-nav");

  let STOPS = {};
  const ALIAS_BY_CITY = {};
  Object.keys(ALIASES).forEach(function (alias) {
    const city = ALIASES[alias];
    if (!ALIAS_BY_CITY[city]) ALIAS_BY_CITY[city] = [];
    ALIAS_BY_CITY[city].push(alias);
  });
  const chosenPrefs = new Set();
  const fareBox = $("fare-estimate"), fareLine = $("fare-line");
  let FARES = null;
  let lastFareText = "";
  let wizardStep = 1;
  let wizardMax = 1;

  /* ---------- helpers ---------- */
  function pad(n) { return String(n).padStart(2, "0"); }
  function isoDate(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function formatDate(iso) {
    const p = iso.split("-").map(Number);
    const d = new Date(p[0], p[1] - 1, p[2]);
    return d.getDate() + " " + MONTHS[d.getMonth()] + " " + d.getFullYear() + " (" + DAYS[d.getDay()] + ")";
  }
  function format12h(hhmm) {
    const p = hhmm.split(":").map(Number);
    const h = p[0] % 12 === 0 ? 12 : p[0] % 12;
    return h + ":" + pad(p[1]) + " " + (p[0] < 12 ? "AM" : "PM");
  }
  function clean(s) { return String(s || "").replace(/\s+/g, " ").trim(); }
  function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

  function matchScore(query, text) {
    const q = query.toLowerCase();
    const t = String(text).toLowerCase();
    if (!q) return 0;
    if (t.indexOf(q) === 0) return 0;
    if (new RegExp("(^|[^a-z0-9])" + escapeRe(q)).test(t)) return 1;
    if (t.indexOf(q) !== -1) return 2;
    return -1;
  }

  function bestScore(query, label, aliases) {
    let best = matchScore(query, label);
    (aliases || []).forEach(function (a) {
      const s = matchScore(query, a);
      if (s !== -1 && (best === -1 || s < best)) best = s;
    });
    return best;
  }

  function searchCities(query) {
    const q = clean(query);
    if (q.length < 2) return [];
    const out = [];
    Object.keys(STOPS).forEach(function (city) {
      const score = bestScore(q, city, ALIAS_BY_CITY[city] || []);
      if (score !== -1) out.push({ label: city, value: city, score: score });
    });
    out.sort(function (a, b) {
      return a.score - b.score || a.label.localeCompare(b.label);
    });
    return out;
  }

  function searchStops(city, query) {
    const list = STOPS[city] || [];
    const q = clean(query);
    if (q.length < 2) {
      return list.map(function (s) { return { label: s, value: s, score: 0 }; });
    }
    const out = [];
    list.forEach(function (s) {
      const score = matchScore(q, s);
      if (score !== -1) out.push({ label: s, value: s, score: score });
    });
    out.sort(function (a, b) {
      return a.score - b.score || a.label.localeCompare(b.label);
    });
    return out;
  }

  function resolveCity(raw) {
    const v = clean(raw).toLowerCase();
    if (!v) return "";
    const keys = Object.keys(STOPS);
    let hit = keys.find(function (k) { return k.toLowerCase() === v; });
    if (hit) return hit;
    if (ALIASES[v] && STOPS[ALIASES[v]]) return ALIASES[v];
    const matches = searchCities(raw);
    if (matches.length === 1) return matches[0].value;
    const exactish = matches.filter(function (m) { return m.score === 0 && m.value.toLowerCase() === v; });
    return "";
  }

  function resolveStop(city, raw) {
    const v = clean(raw);
    if (!v || !city || !STOPS[city]) return v;
    const hit = STOPS[city].find(function (s) { return s.toLowerCase() === v.toLowerCase(); });
    return hit || v;
  }

  function setError(id, msg) {
    const el = $(id);
    if (!el) return;
    el.textContent = msg || "";
    el.classList.toggle("is-visible", Boolean(msg));
  }
  function markInvalid(input, bad) {
    if (!input) return;
    input.setAttribute("aria-invalid", bad ? "true" : "false");
    input.classList.toggle("is-invalid", Boolean(bad));
  }
  function clearErrors() {
    ["err-from", "err-boarding", "err-to", "err-drop", "err-date", "err-pax", "err-phone"].forEach(function (id) { setError(id, ""); });
    document.querySelectorAll(".is-invalid").forEach(function (el) {
      el.classList.remove("is-invalid");
      el.setAttribute("aria-invalid", "false");
    });
    formError.textContent = "";
    formError.classList.remove("is-visible");
  }

  /* ---------- accessible combobox ---------- */
  function attachCombo(input, opts) {
    const list = $(input.getAttribute("aria-controls"));
    let items = [];
    let active = -1;
    let isOpen = false;

    function close() {
      list.hidden = true;
      list.innerHTML = "";
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
      isOpen = false;
      active = -1;
    }

    function setActive(i) {
      active = i;
      Array.prototype.forEach.call(list.querySelectorAll('[role="option"]'), function (li, idx) {
        const on = idx === active;
        li.classList.toggle("is-active", on);
        li.setAttribute("aria-selected", on ? "true" : "false");
        if (on) {
          input.setAttribute("aria-activedescendant", li.id);
          if (li.scrollIntoView) li.scrollIntoView({ block: "nearest" });
        }
      });
      if (active < 0) input.removeAttribute("aria-activedescendant");
    }

    function render() {
      list.innerHTML = "";
      if (!items.length) {
        if (opts.emptyMessage && clean(input.value).length >= (opts.minChars || 2) && !input.disabled) {
          const li = document.createElement("li");
          li.className = "combo-empty";
          li.textContent = opts.emptyMessage;
          list.appendChild(li);
          list.hidden = false;
          input.setAttribute("aria-expanded", "true");
          isOpen = true;
        } else {
          close();
        }
        return;
      }
      items.forEach(function (item, i) {
        const li = document.createElement("li");
        li.id = list.id + "-" + i;
        li.className = "combo-option";
        li.setAttribute("role", "option");
        li.setAttribute("aria-selected", "false");
        li.textContent = item.label;
        li.addEventListener("mousedown", function (e) {
          e.preventDefault();
          pick(i);
        });
        list.appendChild(li);
      });
      list.hidden = false;
      input.setAttribute("aria-expanded", "true");
      isOpen = true;
      if (active >= items.length) active = items.length - 1;
      if (active >= 0) setActive(active);
    }

    function refresh() {
      if (input.disabled) { close(); return; }
      items = opts.getItems(input.value) || [];
      render();
    }

    function pick(i) {
      if (i < 0 || i >= items.length) return;
      const item = items[i];
      input.value = item.value;
      close();
      markInvalid(input, false);
      if (opts.onSelect) opts.onSelect(item);
    }

    input.addEventListener("input", function () {
      if (opts.onInput) opts.onInput();
      items = opts.getItems(input.value) || [];
      active = items.length ? 0 : -1;
      render();
    });

    input.addEventListener("focus", function () {
      items = opts.getItems(input.value) || [];
      active = items.length && clean(input.value).length >= (opts.minChars || 0) ? 0 : -1;
      // On focus with a pre-filled value, still show the list (stops) but don't force highlight
      if (opts.openOnFocus) {
        active = -1;
        render();
      } else {
        render();
      }
    });

    input.addEventListener("blur", function () {
      window.setTimeout(function () {
        close();
        if (opts.onBlur) opts.onBlur();
      }, 120);
    });

    input.addEventListener("keydown", function (e) {
      if (input.disabled) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (!isOpen) refresh();
        if (!items.length) return;
        setActive(active < items.length - 1 ? active + 1 : 0);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (!isOpen) refresh();
        if (!items.length) return;
        setActive(active <= 0 ? items.length - 1 : active - 1);
      } else if (e.key === "Enter") {
        if (isOpen && active >= 0 && items[active]) {
          e.preventDefault();
          pick(active);
        }
      } else if (e.key === "Escape") {
        if (isOpen) {
          e.preventDefault();
          close();
        }
      } else if (e.key === "Tab") {
        if (isOpen && active >= 0 && items[active]) pick(active);
      }
    });

    return { close: close, refresh: refresh };
  }

  /* ---------- city / stop wiring ---------- */
  function setStopEnabled(stopInput, city, kind) {
    const on = Boolean(city && STOPS[city]);
    stopInput.disabled = !on;
    stopInput.placeholder = on
      ? (kind === "boarding" ? "Type or pick a boarding point" : "Type or pick a drop point")
      : "Choose city first";
    if (!on) stopInput.value = "";
  }

  function applyCity(input, stopInput, kind, errId) {
    const city = resolveCity(input.value);
    if (city) input.value = city;
    const prev = input.dataset.city || "";
    if (prev !== (city || "")) {
      stopInput.value = "";
    }
    input.dataset.city = city || "";
    setStopEnabled(stopInput, city, kind);
    markInvalid(input, false);
    setError(errId, "");
    updateFare();
    return city;
  }

  attachCombo(fromCity, {
    minChars: 2,
    emptyMessage: "No matching city. Try another spelling.",
    getItems: searchCities,
    onInput: function () { setError("err-from", ""); markInvalid(fromCity, false); },
    onSelect: function () { applyCity(fromCity, fromStop, "boarding", "err-from"); fromStop.focus(); },
    onBlur: function () { applyCity(fromCity, fromStop, "boarding", "err-from"); }
  });
  attachCombo(toCity, {
    minChars: 2,
    emptyMessage: "No matching city. Try another spelling.",
    getItems: searchCities,
    onInput: function () { setError("err-to", ""); markInvalid(toCity, false); },
    onSelect: function () { applyCity(toCity, toStop, "drop", "err-to"); toStop.focus(); },
    onBlur: function () { applyCity(toCity, toStop, "drop", "err-to"); }
  });
  attachCombo(fromStop, {
    minChars: 2,
    openOnFocus: true,
    emptyMessage: "No match — you can still use this as a custom boarding point.",
    getItems: function (q) { return searchStops(fromCity.dataset.city || resolveCity(fromCity.value), q); },
    onInput: function () { setError("err-boarding", ""); markInvalid(fromStop, false); },
    onSelect: function (item) { fromStop.value = item.value; },
    onBlur: function () {
      const city = fromCity.dataset.city || resolveCity(fromCity.value);
      if (fromStop.value) fromStop.value = resolveStop(city, fromStop.value);
    }
  });
  attachCombo(toStop, {
    minChars: 2,
    openOnFocus: true,
    emptyMessage: "No match — you can still use this as a custom drop point.",
    getItems: function (q) { return searchStops(toCity.dataset.city || resolveCity(toCity.value), q); },
    onInput: function () { setError("err-drop", ""); markInvalid(toStop, false); },
    onSelect: function (item) { toStop.value = item.value; },
    onBlur: function () {
      const city = toCity.dataset.city || resolveCity(toCity.value);
      if (toStop.value) toStop.value = resolveStop(city, toStop.value);
    }
  });

  $("swap-cities").addEventListener("click", function () {
    const from = resolveCity(fromCity.value) || fromCity.value;
    const to = resolveCity(toCity.value) || toCity.value;
    const fromPt = fromStop.value;
    const toPt = toStop.value;
    fromCity.value = to;
    toCity.value = from;
    applyCity(fromCity, fromStop, "boarding", "err-from");
    applyCity(toCity, toStop, "drop", "err-to");
    // Restore swapped points after applyCity would have cleared them
    if (fromCity.dataset.city) fromStop.value = toPt;
    if (toCity.dataset.city) toStop.value = fromPt;
  });

  /* ---------- time ---------- */
  busType.addEventListener("change", updateFare);

  timePref.addEventListener("change", function () {
    const specific = timePref.value === "__specific";
    timeSpecific.hidden = !specific;
    if (specific) timeSpecific.focus(); else timeSpecific.value = "";
  });

  /* ---------- date ---------- */
  function setMinDate() { dateInput.min = isoDate(new Date()); }

  /* ---------- passengers ---------- */
  function buildPaxOptions() {
    for (let i = 1; i <= MAX_PAX; i++) paxSelect.appendChild(new Option(String(i), String(i)));
    paxSelect.value = "1";
  }
  function renderPassengers() {
    const n = Number(paxSelect.value) || 1;
    const existing = Array.from(passengersEl.querySelectorAll(".pax-row")).map(function (row) {
      return { name: row.querySelector(".p-name").value, age: row.querySelector(".p-age").value, gender: row.querySelector(".p-gender").value };
    });
    passengersEl.innerHTML = "";
    for (let i = 0; i < n; i++) {
      const prev = existing[i] || { name: "", age: "", gender: "" };
      const row = document.createElement("div");
      row.className = "pax-row";
      row.innerHTML =
        '<div class="field"><label for="p-name-' + i + '">Passenger ' + (i + 1) + ' name</label>' +
        '<input class="p-name" id="p-name-' + i + '" type="text" maxlength="60" autocomplete="name" placeholder="Full name as on ID" required>' +
        '<span class="field-error" id="err-name-' + i + '" role="alert"></span></div>' +
        '<div class="field"><label for="p-age-' + i + '">Age <span class="opt">(optional)</span></label>' +
        '<input class="p-age" id="p-age-' + i + '" type="number" inputmode="numeric" min="1" max="99" placeholder="Age"></div>' +
        '<div class="field"><label for="p-gender-' + i + '">Gender <span class="opt">(optional)</span></label>' +
        '<select class="p-gender" id="p-gender-' + i + '"><option value="">—</option><option value="M">Male</option><option value="F">Female</option><option value="O">Other</option></select></div>';
      passengersEl.appendChild(row);
      row.querySelector(".p-name").value = prev.name;
      row.querySelector(".p-age").value = prev.age;
      row.querySelector(".p-gender").value = prev.gender;
    }
    if (window.SureSeatForm && typeof window.SureSeatForm.onPassengersRendered === "function") {
      window.SureSeatForm.onPassengersRendered();
    }
  }
  paxSelect.addEventListener("change", function () { setError("err-pax", ""); renderPassengers(); });

  /* ---------- seat preference chips ---------- */
  function buildChips() {
    PREFS.forEach(function (label) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip";
      b.textContent = label;
      b.setAttribute("aria-pressed", "false");
      b.addEventListener("click", function () {
        const on = !chosenPrefs.has(label);
        if (on) chosenPrefs.add(label); else chosenPrefs.delete(label);
        b.classList.toggle("is-on", on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
      });
      chipsEl.appendChild(b);
    });
  }

  /* ---------- estimated fare (static data only) ---------- */
  function pairKey(a, b) {
    return a < b ? a + "|" + b : b + "|" + a;
  }
  function haversineKm(a, b) {
    const R = 6371;
    const rad = function (d) { return d * Math.PI / 180; };
    const dLat = rad(b[0] - a[0]);
    const dLon = rad(b[1] - a[1]);
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
  }
  function roadKm(from, to) {
    if (!FARES) return null;
    const key = pairKey(from, to);
    if (FARES.distances_km && FARES.distances_km[key]) return FARES.distances_km[key];
    const ca = FARES.coords && FARES.coords[from];
    const cb = FARES.coords && FARES.coords[to];
    if (!ca || !cb) return null;
    return Math.round(haversineKm(ca, cb) * (FARES.road_factor || 1.35));
  }
  function round50(n) {
    return Math.round(n / 50) * 50;
  }
  function formatINR(n) {
    return "₹" + Number(n).toLocaleString("en-IN");
  }
  function formulaRange(from, to, type) {
    const km = roadKm(from, to);
    if (!km || !FARES.rates_per_km || !FARES.rates_per_km[type]) return null;
    const band = FARES.rates_per_km[type];
    const floor = (FARES.min_fare && FARES.min_fare[type]) || 0;
    let lo = Math.max(floor, round50(km * band[0]));
    let hi = Math.max(floor, round50(km * band[1]));
    if (hi < lo) hi = lo;
    return [lo, hi];
  }
  function typeRange(from, to, type) {
    const rec = FARES && FARES.researched && FARES.researched[pairKey(from, to)];
    if (rec && rec[type] && rec[type].length === 2) return rec[type].slice();
    return formulaRange(from, to, type);
  }
  function estimateFare(from, to, type) {
    if (!FARES || !from || !to || from === to) return null;
    const types = FARES.types || [];
    if (type === "Any") {
      const mins = [], maxs = [];
      types.forEach(function (t) {
        const r = typeRange(from, to, t);
        if (r) { mins.push(r[0]); maxs.push(r[1]); }
      });
      if (!mins.length) return null;
      return { min: Math.min.apply(null, mins), max: Math.max.apply(null, maxs), type: "Any" };
    }
    const r = typeRange(from, to, type);
    if (!r) return null;
    return { min: r[0], max: r[1], type: type };
  }
  function farePhrase(est) {
    if (!est) return "";
    const range = est.min === est.max
      ? formatINR(est.min)
      : formatINR(est.min) + "–" + formatINR(est.max);
    return "Estimated fare: " + range + " per seat (" + est.type + ")";
  }
  function fareVisible() { return wizardStep === 1 || wizardStep === 2 || wizardStep === 4; }

  function updateFare() {
    lastFareText = "";
    const from = resolveCity(fromCity.value) || fromCity.dataset.city;
    const to = resolveCity(toCity.value) || toCity.dataset.city;
    const type = (busType && busType.value) || "Any";
    const est = estimateFare(from, to, type);
    if (!est) {
      if (fareBox) fareBox.hidden = true;
      if (fareLine) fareLine.textContent = "";
    } else {
      lastFareText = farePhrase(est);
      if (fareLine) fareLine.textContent = lastFareText + ".";
      if (fareBox) fareBox.hidden = !fareVisible();
    }
    renderFarePromo(est);
    updateInsight();
  }

  /* ---------- route insights (indicative timings & fares) ---------- */
  let INSIGHTS = {};
  const insightBox = $("route-insight");
  const insightLead = $("insight-lead");
  const insightFares = $("insight-fares");

  function insightKey(from, to) {
    function slug(s) {
      return String(s || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "");
    }
    if (!from || !to) return "";
    return slug(from) + "__" + slug(to);
  }
  function fmtInr(n) {
    const v = Math.round(Number(n));
    if (!isFinite(v)) return "";
    return "₹" + v.toLocaleString("en-IN");
  }
  function aboutInr(n) {
    const v = Number(n);
    if (!isFinite(v)) return fmtInr(n);
    return fmtInr(Math.round(v / 50) * 50);
  }
  function clockLabel(hhmm) {
    if (!hhmm) return "";
    return format12h(hhmm);
  }
  function clockShort(hhmm) {
    const p = String(hhmm || "").split(":").map(Number);
    if (p.length < 2 || !isFinite(p[0])) return "";
    const h = p[0] % 12 === 0 ? 12 : p[0] % 12;
    if (!p[1]) return String(h);
    return h + ":" + pad(p[1]);
  }
  function period(hhmm) {
    const h = Number(String(hhmm || "").split(":")[0]);
    return h < 12 ? "AM" : "PM";
  }
  function windowPhrase(win, loose) {
    if (!win || !win.start || !win.end) return "";
    if (loose && period(win.start) === period(win.end)) {
      return clockShort(win.start) + " to " + clockShort(win.end) + " " + period(win.end);
    }
    return clockLabel(win.start) + " to " + clockLabel(win.end);
  }
  function insightTypeMatches(rangeType, busType) {
    const t = String(rangeType || "").toLowerCase();
    const b = String(busType || "").toLowerCase();
    if (!b || b === "any") return false;
    if (b === "ac sleeper") return /ac sleeper|ac seater-sleeper/.test(t) && t.indexOf("non-ac") === -1 && t.indexOf("semi") === -1;
    if (b === "non-ac sleeper") return t.indexOf("non-ac") !== -1 && /sleeper|seater/.test(t) && t.indexOf("semi") === -1;
    if (b === "ac seater") return /ac seater/.test(t) && t.indexOf("non-ac") === -1;
    if (b === "volvo/multi-axle") return /volvo|scania|multiaxle|multi-axle/.test(t) || (/semi/.test(t) && t.indexOf("non-ac") === -1);
    if (b === "ksrtc") return t.indexOf("ksrtc") !== -1;
    return t.indexOf(b) !== -1;
  }
  function insightLeadText(d) {
    const bits = [];
    if (d.nightDepart && d.nightArrive) {
      bits.push("Usually night buses " + windowPhrase(d.nightDepart, false) + ", reaching " + windowPhrase(d.nightArrive, false) + ".");
    }
    if (d.dayDepart && d.dayDepart.start) {
      bits.push("A few day buses around " + windowPhrase(d.dayDepart, true) + ".");
    }
    const fare = d.overallFare || {};
    if (fare.min != null && fare.max != null) {
      let line = "Fares about " + aboutInr(fare.min) + " to " + aboutInr(fare.max);
      if (fare.typicalMin != null && fare.typicalMax != null) {
        line += ", most " + fmtInr(fare.typicalMin) + " to " + fmtInr(fare.typicalMax);
      }
      bits.push(line + ".");
    }
    return bits.join(" ");
  }
  function currentInsight() {
    const from = resolveCity(fromCity.value) || fromCity.dataset.city;
    const to = resolveCity(toCity.value) || toCity.dataset.city;
    if (!from || !to || from === to) return null;
    const id = insightKey(from, to);
    return (id && INSIGHTS[id]) || null;
  }
  function updateInsight() {
    maybeTrackRoute();
    const box = insightBox;
    if (!box) return;
    const d = currentInsight();
    const show = Boolean(d) && (wizardStep === 1 || wizardStep === 2);
    if (!show) {
      box.hidden = true;
      return;
    }
    if (insightLead) insightLead.textContent = insightLeadText(d);
    const type = (busType && busType.value) || "Any";
    const ranges = d.fareRanges || [];
    if (insightFares) {
      insightFares.innerHTML = ranges.map(function (r) {
        const active = insightTypeMatches(r.type, type);
        let amt = fmtInr(r.min) + "–" + fmtInr(r.max);
        if (r.typicalMin != null && r.typicalMax != null) {
          amt += " (typically " + fmtInr(r.typicalMin) + "–" + fmtInr(r.typicalMax) + ")";
        }
        return '<li' + (active ? ' class="is-active"' : "") + ">"
          + '<span class="insight-type"></span><span class="insight-amt"></span></li>';
      }).join("");
      ranges.forEach(function (r, i) {
        const li = insightFares.children[i];
        if (!li) return;
        li.querySelector(".insight-type").textContent = r.type;
        let amt = fmtInr(r.min) + "–" + fmtInr(r.max);
        if (r.typicalMin != null && r.typicalMax != null) {
          amt += " (typically " + fmtInr(r.typicalMin) + "–" + fmtInr(r.typicalMax) + ")";
        }
        li.querySelector(".insight-amt").textContent = amt;
      });
      insightFares.hidden = ranges.length === 0;
    }
    box.hidden = false;
    window.__sureseatInsightId = insightKey(
      resolveCity(fromCity.value) || fromCity.dataset.city,
      resolveCity(toCity.value) || toCity.dataset.city
    );
    if (window.SureSeatInsights && typeof window.SureSeatInsights.onShown === "function") {
      window.SureSeatInsights.onShown(window.__sureseatInsightId, d);
    }
  }


  /* ---------- validation + message ---------- */
  function normalisePhone(raw) {
    let d = String(raw || "").replace(/[^\d]/g, "");
    if (d.length === 12 && d.indexOf("91") === 0) d = d.slice(2);
    else if (d.length === 11 && d.charAt(0) === "0") d = d.slice(1);
    if (!/^[6-9]\d{9}$/.test(d)) return null;
    return "+91 " + d.slice(0, 5) + " " + d.slice(5);
  }

  function validate(step) {
    clearErrors();
    const errors = [];
    function bad(input, errId, msg, at) {
      setError(errId, msg);
      if (input) markInvalid(input, true);
      errors.push({ input: input, msg: msg, step: at });
    }
    const check1 = !step || step === 1;
    const check2 = !step || step === 2;
    const check3 = !step || step === 3;

    const from = resolveCity(fromCity.value);
    const to = resolveCity(toCity.value);
    if (check1) {
      if (!clean(fromCity.value)) bad(fromCity, "err-from", "Choose where you are travelling from.", 1);
      else if (!from) bad(fromCity, "err-from", "Pick a city from the list.", 1);
      if (!clean(toCity.value)) bad(toCity, "err-to", "Choose where you are travelling to.", 1);
      else if (!to) bad(toCity, "err-to", "Pick a city from the list.", 1);
      if (from && to && from === to) {
        bad(toCity, "err-to", "From and To can’t be the same city.", 1);
      }
    }

    if (from) fromCity.value = from;
    if (to) toCity.value = to;
    fromCity.dataset.city = from || "";
    toCity.dataset.city = to || "";
    setStopEnabled(fromStop, from, "boarding");
    setStopEnabled(toStop, to, "drop");

    const boarding = from ? resolveStop(from, fromStop.value) : "";
    const drop = to ? resolveStop(to, toStop.value) : "";
    if (check1) {
      if (from) {
        if (!boarding) bad(fromStop, "err-boarding", "Choose or type a boarding point.", 1);
        else fromStop.value = boarding;
      }
      if (to) {
        if (!drop) bad(toStop, "err-drop", "Choose or type a drop point.", 1);
        else toStop.value = drop;
      }
      if (!dateInput.value) bad(dateInput, "err-date", "Choose your travel date.", 1);
      else if (dateInput.value < isoDate(new Date())) bad(dateInput, "err-date", "Travel date can’t be in the past.", 1);
    }

    const pax = Number(paxSelect.value);
    if (check2) {
      if (!(pax >= 1 && pax <= MAX_PAX)) bad(paxSelect, "err-pax", "Choose how many passengers.", 2);
      if (timePref.value === "__specific" && !timeSpecific.value) {
        bad(timeSpecific, "", "Choose a departure time, or pick “Any time”.", 2);
      }
    }

    const passengers = [];
    Array.from(passengersEl.querySelectorAll(".pax-row")).forEach(function (row, i) {
      const nameEl = row.querySelector(".p-name");
      const name = clean(nameEl.value);
      if (check3 && name.length < 2) { bad(nameEl, "err-name-" + i, "Enter passenger " + (i + 1) + "’s name.", 3); return; }
      const age = clean(row.querySelector(".p-age").value);
      if (check3 && age && !(Number(age) >= 1 && Number(age) <= 99)) { bad(row.querySelector(".p-age"), "err-name-" + i, "Age should be between 1 and 99 (or leave blank).", 3); return; }
      if (name.length >= 2) passengers.push({ name: name, age: age, gender: row.querySelector(".p-gender").value });
    });

    const phone = normalisePhone(phoneInput.value);
    if (check3) {
      if (!clean(phoneInput.value)) bad(phoneInput, "err-phone", "Enter your phone number.", 3);
      else if (!phone) bad(phoneInput, "err-phone", "Enter a valid 10-digit Indian mobile number.", 3);
    }

    if (errors.length) {
      formError.textContent = errors.length === 1 ? errors[0].msg : "Please fix the " + errors.length + " highlighted fields.";
      formError.classList.add("is-visible");
      if (!step && errors[0].step && errors[0].step !== wizardStep) setWizardStep(errors[0].step, { silent: true });
      const firstInput = errors.map(function (e) { return e.input; }).find(Boolean);
      if (firstInput && firstInput.focus && !firstInput.disabled) firstInput.focus();
      return null;
    }
    if (step && step !== 4) return { ok: true };
    return { from: from, to: to, boarding: boarding, drop: drop, date: dateInput.value, pax: pax, passengers: passengers, phone: phone };
  }

  /* ---------- promo codes (promo.js reads Firestore promoCodes/{CODE}) ---------- */
  const promoInput = $("promo-code"), promoApply = $("promo-apply"), promoRemove = $("promo-remove");
  const promoStatus = $("promo-status"), farePromo = $("fare-promo");
  let appliedPromo = null; // { code, type, value }
  let promoBusy = null;

  function promoOffText(p) {
    if (!p) return "";
    if (p.type === "percent") return String(Number(p.value)) + "% off";
    return formatINR(p.value) + " off";
  }
  function promoLine(p) {
    return p ? "Promo: " + p.code + " (" + promoOffText(p) + ")" : "";
  }
  function promoNorm(v) {
    return String(v || "").trim().toUpperCase().replace(/\s+/g, "");
  }
  function setPromoStatus(text, kind) {
    if (!promoStatus) return;
    promoStatus.textContent = text || "";
    promoStatus.classList.toggle("is-ok", kind === "ok");
    promoStatus.classList.toggle("is-bad", kind === "bad");
  }
  function renderFarePromo(est) {
    if (!farePromo) return;
    if (!appliedPromo || !(est || lastFareText)) { farePromo.hidden = true; farePromo.textContent = ""; return; }
    farePromo.textContent = "Promo " + appliedPromo.code + " applied: " + promoOffText(appliedPromo) + " the final fare.";
    farePromo.hidden = false;
  }
  function setPromoApplied(p) {
    appliedPromo = p;
    if (promoInput && p) promoInput.value = p.code;
    if (promoApply) promoApply.hidden = Boolean(p);
    if (promoRemove) promoRemove.hidden = !p;
    if (promoInput) promoInput.readOnly = Boolean(p);
    renderFarePromo();
    if (wizardStep === 4) renderReview();
  }
  function clearPromo(keepText) {
    setPromoApplied(null);
    if (promoInput && !keepText) promoInput.value = "";
    setPromoStatus("", "");
  }
  function applyPromo() {
    if (!promoInput) return Promise.resolve(null);
    const raw = promoNorm(promoInput.value);
    if (!raw) { clearPromo(true); return Promise.resolve(null); }
    if (appliedPromo && appliedPromo.code === raw) return Promise.resolve(appliedPromo);
    const api = window.SureSeatPromo;
    if (!api || typeof api.check !== "function") {
      setPromoStatus("Promo codes can’t be checked right now. You can continue without a code.", "bad");
      return Promise.resolve(null);
    }
    if (promoApply) { promoApply.disabled = true; promoApply.textContent = "Checking…"; }
    setPromoStatus("Checking code…", "");
    promoBusy = Promise.resolve().then(function () { return api.check(raw); }).catch(function () { return { status: "error" }; }).then(function (res) {
      if (promoApply) { promoApply.disabled = false; promoApply.textContent = "Apply"; }
      promoBusy = null;
      if (promoNorm(promoInput.value) !== raw) return null; // customer changed the code meanwhile
      if (res && res.status === "ok") {
        setPromoApplied({ code: res.code, type: res.type, value: res.value });
        setPromoStatus(res.code + " applied: " + promoOffText(res), "ok");
        return appliedPromo;
      }
      setPromoApplied(null);
      if (res && res.status === "expired") setPromoStatus("Sorry, " + raw + " has expired. You can still book without a code.", "bad");
      else if (res && res.status === "error") setPromoStatus("Couldn’t check this code right now. You can continue without a code.", "bad");
      else setPromoStatus("Sorry, " + raw + " isn’t a valid promo code. You can continue without a code.", "bad");
      return null;
    });
    return promoBusy;
  }
  if (promoApply) promoApply.addEventListener("click", function () { applyPromo(); });
  if (promoRemove) promoRemove.addEventListener("click", function () { clearPromo(false); if (promoInput) promoInput.focus(); });
  if (promoInput) {
    promoInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); applyPromo(); }
    });
    promoInput.addEventListener("input", function () {
      if (appliedPromo && promoNorm(promoInput.value) !== appliedPromo.code) setPromoApplied(null);
      if (!appliedPromo) setPromoStatus("", "");
    });
  }

  function buildMessage(d) {
    const time = timePref.value === "__specific" ? "Around " + format12h(timeSpecific.value) : timePref.value;
    const prefs = PREFS.filter(function (p) { return chosenPrefs.has(p); });
    const pref = prefs.length ? prefs.join(", ") : "No preference";
    const operator = clean(operatorInput.value) || "Any";
    const paxLines = d.passengers.map(function (p, i) {
      const extra = [p.age, p.gender].filter(Boolean).join(", ");
      return (i + 1) + ". " + p.name + (extra ? " (" + extra + ")" : "");
    });
    return [
      "New booking request - SureSeat",
      "From: " + d.from,
      "Boarding: " + d.boarding,
      "To: " + d.to,
      "Drop: " + d.drop,
      "Date: " + formatDate(d.date),
      "Time: " + time,
      "Bus type: " + busType.value,
      lastFareText ? lastFareText : null,
      appliedPromo ? promoLine(appliedPromo) : null,
      "Bus/operator: " + operator,
      "Seats: " + d.pax + " | Preference: " + pref,
      "Passenger(s): " + paxLines.join("; "),
      "Phone: " + d.phone
    ].filter(Boolean).join("\n");
  }

  function waUrl(text) {
    return "https://wa.me/" + WHATSAPP_NUMBER + "?text=" + encodeURIComponent(text);
  }

  /* ---------- booking log (Firestore via bookings.js; never blocks WhatsApp) ---------- */
  const SAVE_TIMEOUT_MS = 4000;
  const bookBtn = $("book-btn");
  const bookBtnHtml = bookBtn.innerHTML;
  let submitting = false;

  function collectBooking(d, message) {
    const prefs = PREFS.filter(function (p) { return chosenPrefs.has(p); });
    return {
      from: d.from.slice(0, 80),
      boarding: d.boarding.slice(0, 80),
      to: d.to.slice(0, 80),
      drop: d.drop.slice(0, 80),
      date: d.date,
      time: (timePref.value === "__specific" ? "Around " + format12h(timeSpecific.value) : timePref.value).slice(0, 40),
      busType: String(busType.value || "Any").slice(0, 40),
      operator: (clean(operatorInput.value) || "Any").slice(0, 60),
      pax: d.pax,
      prefs: prefs,
      passengers: d.passengers.map(function (p) {
        const extra = [p.age, p.gender].filter(Boolean).join(", ");
        return (p.name + (extra ? " (" + extra + ")" : "")).slice(0, 100);
      }),
      phone: d.phone,
      fareEstimate: lastFareText.replace(/^Estimated fare:\s*/, "").slice(0, 160),
      message: message.slice(0, 2000)
    };
  }

  function saveBooking(record) {
    const api = window.SureSeatBookings;
    if (!api || typeof api.save !== "function") return Promise.resolve(null);
    return Promise.race([
      api.save(record),
      new Promise(function (resolve) { window.setTimeout(function () { resolve(null); }, SAVE_TIMEOUT_MS); })
    ]).catch(function () { return null; });
  }

  function bookingRefFromId(id) {
    if (!id) return "";
    return String(id).replace(/[^a-zA-Z0-9]/g, "").slice(-6).toUpperCase();
  }
  function appendRef(message, ref) {
    if (!ref || !message) return message || "";
    if (/(^|\n)Ref:\s*\S+/.test(message)) return message;
    return message + "\nRef: " + ref;
  }
  function isSignedIn() {
    return typeof window.__sureseatIsSignedIn === "function" ? window.__sureseatIsSignedIn() : false;
  }
  function doneBlock(title, lines) {
    return '<section class="review-block"><div class="review-head"><h3>' + reviewEsc(title) + "</h3></div>" +
      lines.filter(Boolean).map(function (line) { return "<p>" + reviewEsc(line) + "</p>"; }).join("") +
      "</section>";
  }
  function persistDone(state) {
    try { sessionStorage.setItem(DONE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
  }
  function readDone() {
    try {
      const raw = sessionStorage.getItem(DONE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  function clearDoneStorage() {
    try { sessionStorage.removeItem(DONE_KEY); } catch (e) { /* ignore */ }
  }
  function syncDoneActions() {
    const home = $("done-home");
    const another = $("done-another");
    const signed = isSignedIn();
    if (home) home.hidden = !signed;
    if (another) another.textContent = signed ? "Make a new booking" : "Make another booking";
  }
  function renderDone(state) {
    if (!state) return;
    const refEl = $("done-ref");
    const code = $("done-ref-code");
    if (state.ref) {
      if (code) code.textContent = state.ref;
      if (refEl) refEl.hidden = false;
    } else if (refEl) {
      refEl.hidden = true;
    }
    const root = $("done-summary");
    if (root) {
      const prefs = (state.prefs && state.prefs.length) ? state.prefs.join(", ") : "No preference";
      const paxLines = (state.passengers || []).length ? state.passengers : [];
      const fare = state.fare && String(state.fare).indexOf("Estimated") === 0 ? state.fare : (state.fare ? "Estimated fare: " + state.fare : "");
      root.innerHTML =
        doneBlock("Route and date", [
          (state.from || "—") + " → " + (state.to || "—"),
          "Boarding: " + (state.boarding || "—"),
          "Drop: " + (state.drop || "—"),
          "Date: " + (state.dateLabel || state.date || "—")
        ]) +
        doneBlock("Seat and bus preferences", [
          "Departure: " + (state.time || "Any"),
          "Bus type: " + (state.busType || "Any"),
          "Operator: " + (state.operator || "Any"),
          "Seats: " + (state.pax || 1) + " · Preference: " + prefs,
          fare,
          state.promo || ""
        ]) +
        doneBlock("Passengers", paxLines.concat(["Phone: " + (state.phone || "—")]));
    }
    if (waFallback) waFallback.href = state.waUrl || "#";
    if (msgPreview) msgPreview.textContent = state.message || "";
    window.__lastWaUrl = state.waUrl || "";
    window.__sureseatBookingRef = state.ref || "";
    syncDoneActions();
  }
  function showBookingDone(state) {
    const panel = $("panel-book");
    const done = $("booking-done");
    if (panel) panel.classList.add("is-done");
    if (form) form.hidden = true;
    if (done) {
      done.hidden = false;
      renderDone(state);
      persistDone(state);
      if (done.scrollIntoView) done.scrollIntoView({ block: "nearest" });
    }
    document.body.classList.add("wa-float-away");
  }
  function resetBookingForm() {
    if (form && typeof form.reset === "function") form.reset();
    if (fromCity) { fromCity.value = ""; fromCity.dataset.city = ""; markInvalid(fromCity, false); }
    if (toCity) { toCity.value = ""; toCity.dataset.city = ""; markInvalid(toCity, false); }
    if (fromStop) { fromStop.value = ""; markInvalid(fromStop, false); }
    if (toStop) { toStop.value = ""; markInvalid(toStop, false); }
    setStopEnabled(fromStop, "", "boarding");
    setStopEnabled(toStop, "", "drop");
    if (timeSpecific) { timeSpecific.hidden = true; timeSpecific.value = ""; }
    chosenPrefs.clear();
    if (chipsEl) {
      chipsEl.querySelectorAll(".chip").forEach(function (b) {
        b.classList.remove("is-on");
        b.setAttribute("aria-pressed", "false");
      });
    }
    if (paxSelect) paxSelect.value = "1";
    renderPassengers();
    setMinDate();
    clearErrors();
    lastFareText = "";
    clearPromo(false);
    updateFare();
    wizardMax = 1;
    setWizardStep(1, { silent: true });
  }
  function hideBookingDone(reset) {
    const panel = $("panel-book");
    const done = $("booking-done");
    if (panel) panel.classList.remove("is-done");
    if (done) done.hidden = true;
    if (form) form.hidden = false;
    clearDoneStorage();
    window.__sureseatBookingRef = "";
    if (reset !== false) resetBookingForm();
  }
  function stateFromBooking(data, record, ref, url, message) {
    return {
      ref: ref || "",
      waUrl: url,
      message: message,
      from: data.from,
      boarding: data.boarding,
      to: data.to,
      drop: data.drop,
      date: data.date,
      dateLabel: formatDate(data.date),
      time: record.time,
      busType: record.busType,
      operator: record.operator,
      pax: data.pax,
      prefs: record.prefs || [],
      passengers: record.passengers || [],
      phone: data.phone,
      fare: lastFareText || record.fareEstimate || "",
      promo: appliedPromo ? promoLine(appliedPromo) : ""
    };
  }
  function finishSubmit(popup, url, state, data) {
    submitting = false;
    if (bookBtn) {
      bookBtn.disabled = false;
      bookBtn.innerHTML = bookBtnHtml;
    }
    showBookingDone(state);
    trackEvent("booking_submitted", { from: (state && state.from) || "", to: (state && state.to) || "" });
    try {
      if (popup && !popup.closed) popup.location.href = url;
      else window.open(url, "_blank", "noopener");
    } catch (err) { /* Open again link remains */ }
    if (window.SureSeatForm && typeof window.SureSeatForm.onRequestSent === "function") {
      window.SureSeatForm.onRequestSent(data);
    }
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (submitting) return;
    const data = validate();
    if (!data) return;
    // Open a tab in this click so mobile popup blockers do not swallow WhatsApp.
    let popup = null;
    try {
      popup = window.open("", "_blank");
      if (popup) {
        popup.opener = null;
        popup.document.write("<p style=\"font:16px system-ui,sans-serif;padding:24px\">Opening WhatsApp…</p>");
      }
    } catch (err) { popup = null; }
    // If a code was typed but not applied (or is being checked), check it before building the message.
    if (promoBusy || (promoInput && promoNorm(promoInput.value) && !appliedPromo)) {
      submitting = true;
      Promise.resolve(promoBusy || applyPromo()).catch(function () { return null; }).then(function () {
        submitting = false;
        submitBooking(data, popup);
      });
      return;
    }
    submitBooking(data, popup);
  });

  function submitBooking(data, popup) {
    const baseMessage = buildMessage(data);

    submitting = true;
    if (bookBtn) {
      bookBtn.disabled = true;
      bookBtn.textContent = "Saving your request…";
    }
    const record = collectBooking(data, baseMessage);
    saveBooking(record).then(function (id) {
      const ref = bookingRefFromId(id);
      const message = appendRef(baseMessage, ref);
      const url = waUrl(message);
      window.__lastWaUrl = url;
      finishSubmit(popup, url, stateFromBooking(data, record, ref, url, message), data);
    });
  }

  if ($("done-another")) {
    $("done-another").addEventListener("click", function () { hideBookingDone(true); });
  }
  if ($("done-home")) {
    $("done-home").addEventListener("click", function () {
      if (typeof window.__sureseatShowHome === "function") window.__sureseatShowHome();
    });
  }
  window.addEventListener("pageshow", function () {
    const state = readDone();
    if (state) showBookingDone(state);
  });

  /* Popular routes section is currently removed; keep this no-op-safe if it returns. */
  document.querySelectorAll(".route-card").forEach(function (card) {
    card.addEventListener("click", function () {
      if (!fromCity || !toCity) return;
      fromCity.value = card.dataset.from || "";
      toCity.value = card.dataset.to || "";
      applyCity(fromCity, fromStop, "boarding", "err-from");
      applyCity(toCity, toStop, "drop", "err-to");
    });
  });

  /* ---------- header menu ---------- */
  function closeMenu() {
    if (nav) nav.classList.remove("is-open");
    if (menuToggle) {
      menuToggle.setAttribute("aria-expanded", "false");
      menuToggle.setAttribute("aria-label", "Open menu");
    }
  }
  if (menuToggle && nav) {
    menuToggle.addEventListener("click", function () {
      const open = nav.classList.toggle("is-open");
      menuToggle.setAttribute("aria-expanded", open ? "true" : "false");
      menuToggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
    });
    nav.querySelectorAll("a").forEach(function (a) { a.addEventListener("click", closeMenu); });
  }


  function reviewEsc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function reviewBlock(step, title, lines) {
    return '<section class="review-block"><div class="review-head"><h3>' + reviewEsc(title) + '</h3>' +
      '<button type="button" class="review-edit" data-goto="' + step + '">Edit</button></div>' +
      lines.filter(Boolean).map(function (line) { return "<p>" + reviewEsc(line) + "</p>"; }).join("") +
      "</section>";
  }
  function renderReview() {
    const root = $("booking-review");
    if (!root) return;
    const from = resolveCity(fromCity.value) || clean(fromCity.value) || "—";
    const to = resolveCity(toCity.value) || clean(toCity.value) || "—";
    const boarding = clean(fromStop.value) || "—";
    const drop = clean(toStop.value) || "—";
    const date = dateInput.value ? formatDate(dateInput.value) : "—";
    const time = timePref.value === "__specific"
      ? (timeSpecific.value ? "Around " + format12h(timeSpecific.value) : "Specific time")
      : (timePref.value || "Any time");
    const operator = clean(operatorInput.value) || "Any";
    const prefs = PREFS.filter(function (p) { return chosenPrefs.has(p); });
    const pax = Number(paxSelect.value) || 1;
    const paxLines = Array.from(passengersEl.querySelectorAll(".pax-row")).map(function (row, i) {
      const name = clean(row.querySelector(".p-name").value) || ("Passenger " + (i + 1));
      const extra = [clean(row.querySelector(".p-age").value), row.querySelector(".p-gender").value].filter(Boolean).join(", ");
      return name + (extra ? " (" + extra + ")" : "");
    });
    const phone = clean(phoneInput.value) || "—";
    root.innerHTML =
      reviewBlock(1, "Route and date", [from + " → " + to, "Boarding: " + boarding, "Drop: " + drop, "Date: " + date]) +
      reviewBlock(2, "Seat and bus preferences", [
        "Departure: " + time,
        "Bus type: " + (busType.value || "Any"),
        "Operator: " + operator,
        "Seats: " + pax + " · Preference: " + (prefs.length ? prefs.join(", ") : "No preference"),
        lastFareText || "",
        appliedPromo ? promoLine(appliedPromo) : ""
      ]) +
      reviewBlock(3, "Passengers", paxLines.concat(["Phone: " + phone]));
  }

  function setWizardStep(n, opts) {
    n = Math.max(1, Math.min(4, Number(n) || 1));
    wizardStep = n;
    if (n > wizardMax) wizardMax = n;
    window.__sureseatWizardStep = n;
    for (let i = 1; i <= 4; i++) {
      const el = $("wizard-step-" + i);
      if (el) el.hidden = i !== n;
    }
    document.querySelectorAll("#wizard-progress li").forEach(function (li, idx) {
      const s = idx + 1;
      li.classList.toggle("is-current", s === n);
      li.classList.toggle("is-done", s < n);
      const btn = li.querySelector(".wizard-num");
      if (btn) {
        if (s === n) btn.setAttribute("aria-current", "step");
        else btn.removeAttribute("aria-current");
      }
    });
    const back = $("wizard-back");
    const next = $("wizard-next");
    if (back) back.hidden = n === 1;
    if (next) next.hidden = n === 4;
    updateFare();
    if (n === 4) renderReview();
    if (!opts || !opts.silent) {
      const stepEl = $("wizard-step-" + n);
      if (stepEl && stepEl.scrollIntoView) stepEl.scrollIntoView({ block: "nearest" });
    }
  }
  function onWizardNext() {
    if (!validate(wizardStep)) return;
    setWizardStep(wizardStep + 1);
  }
  function onWizardBack() { setWizardStep(wizardStep - 1); }
  function onWizardGoto(n) {
    n = Number(n);
    if (!(n >= 1 && n <= 4)) return;
    if (n > wizardMax) return;
    setWizardStep(n);
  }
  window.__sureseatGoStep = onWizardGoto;

  if ($("wizard-next")) $("wizard-next").addEventListener("click", onWizardNext);
  if ($("wizard-back")) $("wizard-back").addEventListener("click", onWizardBack);
  if ($("wizard-progress")) {
    $("wizard-progress").addEventListener("click", function (e) {
      const btn = e.target.closest("[data-goto]");
      if (!btn) return;
      e.preventDefault();
      onWizardGoto(btn.getAttribute("data-goto"));
    });
  }
  const reviewRoot = $("booking-review");
  if (reviewRoot) {
    reviewRoot.addEventListener("click", function (e) {
      const btn = e.target.closest("[data-goto]");
      if (!btn) return;
      e.preventDefault();
      onWizardGoto(btn.getAttribute("data-goto"));
    });
  }



  document.addEventListener("click", function (e) {
    const a = e.target && e.target.closest && e.target.closest("a[href]");
    if (!a) return;
    const href = a.getAttribute("href") || "";
    if (href.indexOf("wa.me/") === -1 && href.indexOf("whatsapp.com/") === -1) return;
    let source = "link";
    if (a.id === "wa-float") source = "float";
    else if (a.id === "contact-whatsapp") source = "contact";
    else if (a.id === "wa-fallback") source = "open_again";
    trackEvent("whatsapp_click", { source: source });
  });

  function hookWaFloat() {
    const bubble = $("wa-float");
    if (!bubble || typeof IntersectionObserver !== "function") return;
    const targets = ["booking-form", "booking-done", "contact-whatsapp"].map($).filter(Boolean);
    if (!targets.length) return;
    const seen = new Set();
    function sync() {
      const hide = seen.size > 0;
      document.body.classList.toggle("wa-float-away", hide);
      bubble.setAttribute("aria-hidden", hide ? "true" : "false");
      if (hide) bubble.setAttribute("tabindex", "-1");
      else bubble.removeAttribute("tabindex");
    }
    const io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) seen.add(entry.target);
        else seen.delete(entry.target);
      });
      sync();
    }, { root: null, threshold: 0, rootMargin: "12px" });
    targets.forEach(function (el) { io.observe(el); });
  }

  /* ---------- init ---------- */
  setMinDate();
  buildPaxOptions();
  renderPassengers();
  buildChips();
  setWizardStep(1, { silent: true });
  hookWaFloat();
  (function () { const s = readDone(); if (s) showBookingDone(s); })();

  fetch("data/stops.json", { cache: "no-cache" })
    .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then(function (stops) { STOPS = stops; })
    .catch(function () {
      formError.textContent = "Couldn’t load the list of stops. Please refresh, or message us on WhatsApp.";
      formError.classList.add("is-visible");
    });

  fetch("data/fares.json", { cache: "no-cache" })
    .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then(function (data) { FARES = data; updateFare(); })
    .catch(function () { FARES = null; updateFare(); });

  fetch("data/routeInsights.json", { cache: "no-cache" })
    .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then(function (data) {
      const list = (data && data.routes) || [];
      list.forEach(function (row) {
        if (row && row.id) INSIGHTS[row.id] = row;
      });
      updateInsight();
    })
    .catch(function () { updateInsight(); });

  /* Hooks for auth.js — booking still works if that module is absent. */
  window.SureSeatForm = {
    closeNav: closeMenu,
    applyRoute: function (route) {
      if (!route) return;
      fromCity.value = route.from || "";
      applyCity(fromCity, fromStop, "boarding", "err-from");
      if (route.boarding) fromStop.value = route.boarding;
      toCity.value = route.to || "";
      applyCity(toCity, toStop, "drop", "err-to");
      if (route.drop) toStop.value = route.drop;
      if (route.busType) {
        const options = Array.from(busType.options).map(function (o) { return o.value || o.textContent; });
        if (options.indexOf(route.busType) !== -1) busType.value = route.busType;
      }
      updateFare();
    },
    getRoute: function () {
      return {
        from: fromCity.dataset.city || resolveCity(fromCity.value) || clean(fromCity.value),
        boarding: clean(fromStop.value),
        to: toCity.dataset.city || resolveCity(toCity.value) || clean(toCity.value),
        drop: clean(toStop.value),
        busType: busType.value
      };
    },
    getPassengers: function () {
      return Array.from(passengersEl.querySelectorAll(".pax-row")).map(function (row) {
        return {
          name: clean(row.querySelector(".p-name").value),
          age: clean(row.querySelector(".p-age").value),
          gender: row.querySelector(".p-gender").value
        };
      });
    },
    applyPassenger: function (pax) {
      if (!pax || !pax.name) return;
      const rows = Array.from(passengersEl.querySelectorAll(".pax-row"));
      let target = rows.find(function (row) { return !clean(row.querySelector(".p-name").value); });
      if (!target) {
        const next = Math.min(MAX_PAX, rows.length + 1);
        if (next > rows.length) {
          paxSelect.value = String(next);
          renderPassengers();
          target = passengersEl.querySelectorAll(".pax-row")[next - 1];
        } else {
          target = rows[rows.length - 1];
        }
      }
      if (!target) return;
      target.querySelector(".p-name").value = pax.name;
      if (pax.age) target.querySelector(".p-age").value = pax.age;
      if (pax.gender) target.querySelector(".p-gender").value = pax.gender;
    },
    attachCombo: attachCombo,
    searchCities: searchCities,
    searchStops: searchStops,
    resolveCity: resolveCity,
    resolveStop: resolveStop,
    hasStops: function (city) { return Boolean(city && STOPS[city]); },
    busTypes: function () { return Array.from(busType.options).map(function (o) { return o.value || o.textContent; }); },
    focusFirst: function () { fromCity.focus({ preventScroll: true }); },
    getPhone: function () { return phoneInput.value; },
    setPhone: function (phone) {
      if (phone && !clean(phoneInput.value)) phoneInput.value = phone;
    },
    onPassengersRendered: null,
    onRequestSent: null,
    insightKey: insightKey,
    applyInsight: function (id, data) {
      if (id && data) { INSIGHTS[id] = data; updateInsight(); }
    },
    currentInsightId: function () { return window.__sureseatInsightId || ""; },
    syncDoneActions: syncDoneActions,
    startNewBooking: function () { hideBookingDone(true); }
  };
  document.dispatchEvent(new CustomEvent("sureseat-form-ready"));
})();
