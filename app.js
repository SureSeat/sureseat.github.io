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
  const fromCity = $("from-city"), toCity = $("to-city");
  const fromStop = $("from-stop"), toStop = $("to-stop");
  const dateInput = $("travel-date");
  const timePref = $("time-pref"), timeSpecific = $("time-specific");
  const busType = $("bus-type"), operatorInput = $("operator");
  const paxSelect = $("pax"), passengersEl = $("passengers"), phoneInput = $("phone");
  const chipsEl = $("pref-chips");
  const formError = $("form-error");
  const confirmNote = $("confirm-note"), msgPreview = $("msg-preview");
  const waFallback = $("wa-fallback"), copyBtn = $("copy-msg"), copyStatus = $("copy-status");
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

  /* ---------- validation + message ---------- */
  function normalisePhone(raw) {
    let d = String(raw || "").replace(/[^\d]/g, "");
    if (d.length === 12 && d.indexOf("91") === 0) d = d.slice(2);
    else if (d.length === 11 && d.charAt(0) === "0") d = d.slice(1);
    if (!/^[6-9]\d{9}$/.test(d)) return null;
    return "+91 " + d.slice(0, 5) + " " + d.slice(5);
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

    if (from) fromCity.value = from;
    if (to) toCity.value = to;
    fromCity.dataset.city = from || "";
    toCity.dataset.city = to || "";
    setStopEnabled(fromStop, from, "boarding");
    setStopEnabled(toStop, to, "drop");

    const boarding = from ? resolveStop(from, fromStop.value) : "";
    const drop = to ? resolveStop(to, toStop.value) : "";
    if (from) {
      if (!boarding) bad(fromStop, "err-boarding", "Choose or type a boarding point.");
      else fromStop.value = boarding;
    }
    if (to) {
      if (!drop) bad(toStop, "err-drop", "Choose or type a drop point.");
      else toStop.value = drop;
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
    window.__lastWaUrl = url;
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
      applyCity(fromCity, fromStop, "boarding", "err-from");
      applyCity(toCity, toStop, "drop", "err-to");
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
  setMinDate();
  buildPaxOptions();
  renderPassengers();
  buildChips();

  fetch("data/stops.json", { cache: "no-cache" })
    .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then(function (stops) { STOPS = stops; })
    .catch(function () {
      formError.textContent = "Couldn’t load the list of stops. Please refresh, or message us on WhatsApp +91 62822 55758.";
      formError.classList.add("is-visible");
    });
})();
