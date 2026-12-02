/* SureSeat — WhatsApp booking request flow (static, no backend, no live inventory) */
(function () {
  "use strict";

  const WHATSAPP_NUMBER = "916282255758"; // +91 62822 55758
  const MAX_PAX = 10;
  const OTHER = "__other";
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
    shimoga: "Shivamogga", tirunelveli: "Tirunelveli", nellai: "Tirunelveli", udhagamandalam: "Ooty",
    kasargod: "Kasaragod", payannur: "Payyanur", vatakara: "Vadakara", tirupathi: "Tirupati"
  };

  const $ = function (id) { return document.getElementById(id); };
  const form = $("booking-form");
  const fromCity = $("from-city"), toCity = $("to-city");
  const fromStop = $("from-stop"), toStop = $("to-stop");
  const fromOther = $("from-stop-other"), toOther = $("to-stop-other");
  const dateInput = $("travel-date");
  const timePref = $("time-pref"), timeSpecific = $("time-specific");
  const busType = $("bus-type"), operatorInput = $("operator");
  const paxSelect = $("pax"), passengersEl = $("passengers"), phoneInput = $("phone");
  const chipsEl = $("pref-chips");
  const layoutWrap = $("layout-wrap"), layoutPicks = $("layout-picks");
  const formError = $("form-error");
  const confirmNote = $("confirm-note"), msgPreview = $("msg-preview");
  const waFallback = $("wa-fallback"), copyBtn = $("copy-msg"), copyStatus = $("copy-status");
  const menuToggle = document.querySelector(".menu-toggle");
  const nav = $("site-nav");

  let STOPS = {};
  let layoutType = "sleeper";
  const chosenPrefs = new Set();
  const tappedCells = []; // [{id, label}] in tap order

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

  function resolveCity(raw) {
    const v = clean(raw).toLowerCase();
    if (!v) return "";
    const keys = Object.keys(STOPS);
    let hit = keys.find(function (k) { return k.toLowerCase() === v; });
    if (hit) return hit;
    if (ALIASES[v] && STOPS[ALIASES[v]]) return ALIASES[v];
    const partial = keys.filter(function (k) { return k.toLowerCase().indexOf(v) === 0; });
    return partial.length === 1 ? partial[0] : "";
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
    document.querySelectorAll(".is-invalid").forEach(function (el) { el.classList.remove("is-invalid"); el.setAttribute("aria-invalid", "false"); });
    formError.textContent = "";
    formError.classList.remove("is-visible");
  }

  /* ---------- stops ---------- */
  function fillStops(selectEl, otherEl, city, placeholder) {
    selectEl.innerHTML = "";
    otherEl.hidden = true;
    otherEl.value = "";
    if (!city || !STOPS[city]) {
      selectEl.disabled = true;
      selectEl.appendChild(new Option("Choose city first", ""));
      return;
    }
    selectEl.disabled = false;
    selectEl.appendChild(new Option(placeholder, ""));
    STOPS[city].forEach(function (stop) { selectEl.appendChild(new Option(stop, stop)); });
    selectEl.appendChild(new Option("Other (type it)", OTHER));
  }

  function onCityChange(input, selectEl, otherEl, errId, placeholder) {
    const city = resolveCity(input.value);
    if (city) input.value = city;
    // Only rebuild the stop list when the city really changed, so a repeated
    // "change" event (e.g. on blur) never wipes a stop the customer already chose.
    if (input.dataset.city !== city || !selectEl.options.length) {
      input.dataset.city = city;
      fillStops(selectEl, otherEl, city, placeholder);
    }
    markInvalid(input, false);
    setError(errId, "");
    return city;
  }
  function onStopChange(selectEl, otherEl) {
    const other = selectEl.value === OTHER;
    otherEl.hidden = !other;
    if (other) otherEl.focus();
  }

  fromCity.addEventListener("change", function () { onCityChange(fromCity, fromStop, fromOther, "err-from", "Choose boarding point"); });
  toCity.addEventListener("change", function () { onCityChange(toCity, toStop, toOther, "err-to", "Choose drop point"); });
  fromStop.addEventListener("change", function () { onStopChange(fromStop, fromOther); setError("err-boarding", ""); });
  toStop.addEventListener("change", function () { onStopChange(toStop, toOther); setError("err-drop", ""); });

  $("swap-cities").addEventListener("click", function () {
    const a = resolveCity(fromCity.value), b = resolveCity(toCity.value);
    fromCity.value = b || ""; toCity.value = a || "";
    onCityChange(fromCity, fromStop, fromOther, "err-from", "Choose boarding point");
    onCityChange(toCity, toStop, toOther, "err-to", "Choose drop point");
  });

  /* ---------- time ---------- */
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
    trimTapped();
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

  /* ---------- sample layout (preference only) ---------- */
  function positionOf(row, rows) {
    const third = rows / 3;
    return row < third ? "front" : row < third * 2 ? "middle" : "back";
  }
  
  function buildDeck(deck, rows) {
    // Sleeper 2+1: left = window + aisle berth, right = single berth (window side)
    const wrap = document.createElement("div");
    wrap.className = "deck";
    const title = document.createElement("div");
    title.className = "deck-title";
    title.textContent = deck + " deck";
    wrap.appendChild(title);
    const grid = document.createElement("div");
    grid.className = "deck-grid sleeper";
    const frontBar = document.createElement("div");
    frontBar.className = "deck-front";
    frontBar.textContent = "Front";
    wrap.appendChild(frontBar);
    for (let r = 0; r < rows; r++) {
      [["Window", "L-window"], ["Aisle", "L-aisle"], ["gap", ""], ["Single side", "R-single"]].forEach(function (c) {
        if (c[0] === "gap") { const g = document.createElement("span"); g.className = "aisle-gap"; grid.appendChild(g); return; }
        grid.appendChild(cell(deck, c[0], c[1], r, rows, "berth"));
      });
    }
    wrap.appendChild(grid);
    return wrap;
  }
  function cell(deck, side, key, r, rows, kind) {
    const pos = positionOf(r, rows);
    const SIDE = { "L-window": "left window", "L-aisle": "left aisle", "R-single": "right single berth", "R-aisle": "right aisle", "R-window": "right window" };
    const label = (deck ? deck + " " : "") + SIDE[key] + " (" + pos + ")";
    const id = (deck || "seat") + "|" + key + "|" + r;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "cell " + kind + (side === "Window" || key.indexOf("window") > -1 ? " is-window" : "");
    b.dataset.id = id;
    b.dataset.label = label.charAt(0).toUpperCase() + label.slice(1);
    b.setAttribute("aria-pressed", "false");
    b.setAttribute("aria-label", b.dataset.label);
    b.title = b.dataset.label;
    return b;
  }
  function buildSeater() {
    const rows = 9;
    const wrap = document.createElement("div");
    wrap.className = "deck seater-deck";
    const front = document.createElement("div");
    front.className = "deck-front";
    front.textContent = "Front";
    wrap.appendChild(front);
    const grid = document.createElement("div");
    grid.className = "deck-grid seater";
    for (let r = 0; r < rows; r++) {
      [["Window", "L-window"], ["Aisle", "L-aisle"], ["gap", ""], ["Aisle", "R-aisle"], ["Window", "R-window"]].forEach(function (c) {
        if (c[0] === "gap") { const g = document.createElement("span"); g.className = "aisle-gap"; grid.appendChild(g); return; }
        grid.appendChild(cell("", c[0], c[1], r, rows, "seat"));
      });
    }
    wrap.appendChild(grid);
    return wrap;
  }
  function renderLayout() {
    layoutWrap.innerHTML = "";
    tappedCells.length = 0;
    if (layoutType === "sleeper") {
      layoutWrap.appendChild(buildDeck("Lower", 6));
      layoutWrap.appendChild(buildDeck("Upper", 6));
    } else {
      layoutWrap.appendChild(buildSeater());
    }
    updatePicksText();
  }
  function trimTapped() {
    const max = Number(paxSelect.value) || 1;
    while (tappedCells.length > max) {
      const old = tappedCells.shift();
      const el = layoutWrap.querySelector('[data-id="' + old.id + '"]');
      if (el) { el.classList.remove("is-selected"); el.setAttribute("aria-pressed", "false"); }
    }
    updatePicksText();
  }
  function updatePicksText() {
    layoutPicks.textContent = tappedCells.length
      ? "Your tapped preference: " + tappedCells.map(function (c) { return c.label; }).join(" · ")
      : "Nothing tapped — that’s fine, quick options above are enough.";
  }
  layoutWrap.addEventListener("click", function (e) {
    const b = e.target.closest(".cell");
    if (!b) return;
    const id = b.dataset.id;
    const idx = tappedCells.findIndex(function (c) { return c.id === id; });
    if (idx > -1) {
      tappedCells.splice(idx, 1);
      b.classList.remove("is-selected");
      b.setAttribute("aria-pressed", "false");
    } else {
      tappedCells.push({ id: id, label: b.dataset.label });
      b.classList.add("is-selected");
      b.setAttribute("aria-pressed", "true");
      trimTapped();
    }
    updatePicksText();
  });
  document.querySelectorAll(".layout-btn").forEach(function (btn) {
    btn.addEventListener("click", function () {
      layoutType = btn.dataset.layout;
      document.querySelectorAll(".layout-btn").forEach(function (x) {
        const on = x === btn;
        x.classList.toggle("is-active", on);
        x.setAttribute("aria-selected", on ? "true" : "false");
      });
      renderLayout();
    });
  });

  /* ---------- validation + message ---------- */
  function normalisePhone(raw) {
    let d = String(raw || "").replace(/[^\d]/g, "");
    if (d.length === 12 && d.indexOf("91") === 0) d = d.slice(2);
    else if (d.length === 11 && d.charAt(0) === "0") d = d.slice(1);
    if (!/^[6-9]\d{9}$/.test(d)) return null;
    return "+91 " + d.slice(0, 5) + " " + d.slice(5);
  }

  function stopValue(selectEl, otherEl) {
    return selectEl.value === OTHER ? clean(otherEl.value) : selectEl.value;
  }

  function validate() {
    clearErrors();
    const errors = [];
    function bad(input, errId, msg) {
      setError(errId, msg);
      if (input) markInvalid(input, true);
      errors.push({ input: input, msg: msg });
    }

    const from = resolveCity(fromCity.value);
    const to = resolveCity(toCity.value);
    if (!clean(fromCity.value)) bad(fromCity, "err-from", "Choose where you are travelling from.");
    else if (!from) bad(fromCity, "err-from", "Pick a city from the list.");
    if (!clean(toCity.value)) bad(toCity, "err-to", "Choose where you are travelling to.");
    else if (!to) bad(toCity, "err-to", "Pick a city from the list.");
    if (from && to && from === to) {
      bad(toCity, "err-to", "From and To can’t be the same city.");
    }

    let boarding = "", drop = "";
    if (from) {
      boarding = stopValue(fromStop, fromOther);
      if (!fromStop.value) bad(fromStop, "err-boarding", "Choose a boarding point.");
      else if (!boarding) bad(fromOther, "err-boarding", "Type your boarding point.");
    }
    if (to) {
      drop = stopValue(toStop, toOther);
      if (!toStop.value) bad(toStop, "err-drop", "Choose a drop point.");
      else if (!drop) bad(toOther, "err-drop", "Type your drop point.");
    }

    if (!dateInput.value) bad(dateInput, "err-date", "Choose your travel date.");
    else if (dateInput.value < isoDate(new Date())) bad(dateInput, "err-date", "Travel date can’t be in the past.");

    const pax = Number(paxSelect.value);
    if (!(pax >= 1 && pax <= MAX_PAX)) bad(paxSelect, "err-pax", "Choose how many passengers.");

    const passengers = [];
    Array.from(passengersEl.querySelectorAll(".pax-row")).forEach(function (row, i) {
      const nameEl = row.querySelector(".p-name");
      const name = clean(nameEl.value);
      if (name.length < 2) { bad(nameEl, "err-name-" + i, "Enter passenger " + (i + 1) + "’s name."); return; }
      const age = clean(row.querySelector(".p-age").value);
      if (age && !(Number(age) >= 1 && Number(age) <= 99)) { bad(row.querySelector(".p-age"), "err-name-" + i, "Age should be between 1 and 99 (or leave blank)."); return; }
      passengers.push({ name: name, age: age, gender: row.querySelector(".p-gender").value });
    });

    const phone = normalisePhone(phoneInput.value);
    if (!clean(phoneInput.value)) bad(phoneInput, "err-phone", "Enter your phone number.");
    else if (!phone) bad(phoneInput, "err-phone", "Enter a valid 10-digit Indian mobile number.");

    if (timePref.value === "__specific" && !timeSpecific.value) {
      bad(timeSpecific, "", "Choose a departure time, or pick “Any time”.");
    }

    if (errors.length) {
      formError.textContent = errors.length === 1 ? errors[0].msg : "Please fix the " + errors.length + " highlighted fields.";
      formError.classList.add("is-visible");
      const firstInput = errors.map(function (e) { return e.input; }).find(Boolean);
      if (firstInput) firstInput.focus();
      return null;
    }
    return { from: from, to: to, boarding: boarding, drop: drop, date: dateInput.value, pax: pax, passengers: passengers, phone: phone };
  }

  function buildMessage(d) {
    const time = timePref.value === "__specific" ? "Around " + format12h(timeSpecific.value) : timePref.value;
    const prefs = PREFS.filter(function (p) { return chosenPrefs.has(p); });
    const tapped = tappedCells.map(function (c) { return c.label; });
    const prefParts = [];
    if (prefs.length) prefParts.push(prefs.join(", "));
    if (tapped.length) prefParts.push("Layout tap: " + tapped.join(" / "));
    const pref = prefParts.length ? prefParts.join(" | ") : "No preference";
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
      "Bus/operator: " + operator,
      "Seats: " + d.pax + " | Preference: " + pref,
      "Passenger(s): " + paxLines.join("; "),
      "Phone: " + d.phone
    ].join("\n");
  }

  function waUrl(text) {
    return "https://wa.me/" + WHATSAPP_NUMBER + "?text=" + encodeURIComponent(text);
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    const data = validate();
    if (!data) { confirmNote.hidden = true; return; }
    const message = buildMessage(data);
    const url = waUrl(message);
    msgPreview.textContent = message;
    waFallback.href = url;
    confirmNote.hidden = false;
    copyStatus.textContent = "";
    window.__lastWaUrl = url; // handy for debugging/testing
    window.open(url, "_blank", "noopener");
    confirmNote.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });

  copyBtn.addEventListener("click", function () {
    const text = msgPreview.textContent;
    function done(ok) { copyStatus.textContent = ok ? "Copied." : "Couldn’t copy — select the text above."; }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });
    } else { done(false); }
  });

  /* Pre-fill from popular routes */
  document.querySelectorAll(".route-card").forEach(function (card) {
    card.addEventListener("click", function () {
      fromCity.value = card.dataset.from;
      toCity.value = card.dataset.to;
      onCityChange(fromCity, fromStop, fromOther, "err-from", "Choose boarding point");
      onCityChange(toCity, toStop, toOther, "err-to", "Choose drop point");
    });
  });

  /* ---------- header menu ---------- */
  function closeMenu() {
    nav.classList.remove("is-open");
    menuToggle.setAttribute("aria-expanded", "false");
    menuToggle.setAttribute("aria-label", "Open menu");
  }
  menuToggle.addEventListener("click", function () {
    const open = nav.classList.toggle("is-open");
    menuToggle.setAttribute("aria-expanded", open ? "true" : "false");
    menuToggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
  });
  nav.querySelectorAll("a").forEach(function (a) { a.addEventListener("click", closeMenu); });

  /* ---------- init ---------- */
  function init(stops) {
    STOPS = stops;
    const list = $("city-list");
    Object.keys(STOPS).forEach(function (c) { const o = document.createElement("option"); o.value = c; list.appendChild(o); });
  }

  setMinDate();
  buildPaxOptions();
  renderPassengers();
  buildChips();
  renderLayout();

  fetch("data/stops.json", { cache: "no-cache" })
    .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then(init)
    .catch(function () {
      formError.textContent = "Couldn’t load the list of stops. Please refresh, or message us on WhatsApp +91 62822 55758.";
      formError.classList.add("is-visible");
    });
})();
