/* SureSeat — Cab Partner registration.
   Saves each registration to Firestore collection "cabPartners" (status "pending"),
   then shows a confirmation with an optional WhatsApp hand-off to the SureSeat team. */
import { db } from "./fb.js";
import { addDoc, collection, serverTimestamp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

const WA_BASE = "https://wa.me/916282255758";
const TYPES = ["Hatchback", "Sedan", "MUV (Innova, Ertiga, etc.)", "LCV"];
const TYPE_KEYS = { "Hatchback": "Hatchback", "Sedan": "Sedan", "MUV (Innova, Ertiga, etc.)": "MUV", "LCV": "LCV" };
const MAX_VEHICLES = 10;

const form = document.getElementById("cp-form");
const list = document.getElementById("cp-vehicles");
const addBtn = document.getElementById("cp-add-vehicle");
const submitBtn = document.getElementById("cp-submit");
const formError = document.getElementById("cp-form-error");
const success = document.getElementById("cp-success");
let counter = 0;

function esc(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}

function vehicleTemplate(n, id) {
  const opts = TYPES.map(function (t) { return '<option value="' + esc(t) + '">' + esc(t) + "</option>"; }).join("");
  return '' +
    '<div class="cp-vehicle" data-vehicle="' + id + '">' +
      '<div class="cp-vehicle-head">' +
        '<h3 class="cp-vehicle-title"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 11l1.6-4.2A2 2 0 0 1 8.5 5.5h7a2 2 0 0 1 1.9 1.3L19 11"/><rect x="3" y="11" width="18" height="6" rx="2"/><path d="M5 17v2M19 17v2"/><circle cx="7" cy="14" r="1"/><circle cx="17" cy="14" r="1"/></svg>Vehicle <span class="cp-vnum">' + n + '</span></h3>' +
        '<button type="button" class="cp-remove" data-remove aria-label="Remove vehicle ' + n + '"' + (n === 1 ? " hidden" : "") + '>Remove</button>' +
      '</div>' +
      '<div class="cp-grid-2">' +
        '<div class="cp-field"><label for="vt-' + id + '">Vehicle Type <span class="cp-req">*</span></label>' +
          '<select id="vt-' + id + '" data-f="type" required><option value="">Select vehicle type</option>' + opts + '</select>' +
          '<p class="cp-error" data-err hidden></p></div>' +
        '<div class="cp-field"><label for="vn-' + id + '">Vehicle Number <span class="cp-req">*</span></label>' +
          '<input id="vn-' + id + '" data-f="vehicleNumber" type="text" maxlength="20" autocapitalize="characters" autocomplete="off" spellcheck="false" placeholder="e.g., KL-13-AB-1234" required>' +
          '<p class="cp-error" data-err hidden></p></div>' +
      '</div>' +
      '<div class="cp-rates">' +
        '<p class="cp-rates-title">Rates for this vehicle</p>' +
        '<div class="cp-grid-2">' +
          '<div class="cp-field"><label for="rk-' + id + '">Outstation Rate <span class="cp-req">*</span></label>' +
            '<div class="cp-input-affix"><span class="cp-prefix">₹</span><input id="rk-' + id + '" data-f="ratePerKm" type="text" inputmode="decimal" maxlength="6" placeholder="e.g., 16" required><span class="cp-suffix">/ km</span></div>' +
            '<p class="cp-error" data-err hidden></p></div>' +
          '<div class="cp-field"><label for="dp-' + id + '">Minimum / Base Day Package <span class="cp-opt">(optional)</span></label>' +
            '<input id="dp-' + id + '" data-f="dayPackage" type="text" maxlength="80" placeholder="e.g., ₹2,500 / 80 km">' +
            '<p class="cp-error" data-err hidden></p></div>' +
          '<div class="cp-field"><label for="db-' + id + '">Driver Bata / Night Halt <span class="cp-opt">(optional)</span></label>' +
            '<div class="cp-input-affix"><span class="cp-prefix">₹</span><input id="db-' + id + '" data-f="driverBata" type="text" inputmode="decimal" maxlength="6" placeholder="e.g., 400"><span class="cp-suffix">/ day</span></div>' +
            '<p class="cp-error" data-err hidden></p></div>' +
          '<div class="cp-field"><label for="rn-' + id + '">Rate Notes / Extras <span class="cp-opt">(optional)</span></label>' +
            '<input id="rn-' + id + '" data-f="rateNotes" type="text" maxlength="300" placeholder="e.g., Toll &amp; parking extra, AC charges">' +
            '<p class="cp-error" data-err hidden></p></div>' +
        '</div>' +
      '</div>' +
    '</div>';
}

function vehicles() { return Array.from(list.querySelectorAll(".cp-vehicle")); }

function renumber() {
  const vs = vehicles();
  vs.forEach(function (v, i) {
    v.querySelector(".cp-vnum").textContent = String(i + 1);
    const rm = v.querySelector("[data-remove]");
    rm.hidden = vs.length === 1;
    rm.setAttribute("aria-label", "Remove vehicle " + (i + 1));
  });
  addBtn.disabled = vs.length >= MAX_VEHICLES;
}

function addVehicle(focus) {
  if (vehicles().length >= MAX_VEHICLES) return;
  counter += 1;
  list.insertAdjacentHTML("beforeend", vehicleTemplate(vehicles().length + 1, counter));
  renumber();
  if (focus) {
    const v = vehicles().pop();
    v.scrollIntoView({ behavior: "smooth", block: "center" });
    const sel = v.querySelector("select");
    if (sel) setTimeout(function () { sel.focus({ preventScroll: true }); }, 250);
  }
}

addBtn.addEventListener("click", function () { addVehicle(true); });
list.addEventListener("click", function (e) {
  const btn = e.target.closest("[data-remove]");
  if (!btn) return;
  const card = btn.closest(".cp-vehicle");
  if (card && vehicles().length > 1) { card.remove(); renumber(); }
});
list.addEventListener("input", function (e) {
  const t = e.target;
  if (t && t.dataset && t.dataset.f === "vehicleNumber") {
    const pos = t.selectionStart;
    t.value = t.value.toUpperCase().replace(/[^A-Z0-9 \-]/g, "");
    try { t.setSelectionRange(pos, pos); } catch (err) { /* ignore */ }
  }
  clearFieldError(t);
});
list.addEventListener("change", function (e) { clearFieldError(e.target); });
form.addEventListener("input", function (e) { if (!list.contains(e.target)) clearFieldError(e.target); });

function fieldErrorEl(input) {
  const field = input.closest(".cp-field");
  return field ? field.querySelector("[data-err], .cp-error") : null;
}
function clearFieldError(input) {
  if (!input || !input.classList) return;
  input.classList.remove("is-invalid");
  input.removeAttribute("aria-invalid");
  const el = fieldErrorEl(input);
  if (el) { el.hidden = true; el.textContent = ""; }
}
function setError(input, msg) {
  input.classList.add("is-invalid");
  input.setAttribute("aria-invalid", "true");
  const el = fieldErrorEl(input);
  if (el) { el.hidden = false; el.textContent = msg; }
}

function normalizePhone(raw) {
  let d = String(raw || "").replace(/\D/g, "");
  if (d.length === 12 && d.indexOf("91") === 0) d = d.slice(2);
  if (d.length === 11 && d.indexOf("0") === 0) d = d.slice(1);
  return d;
}
function parseAmount(raw) {
  const s = String(raw || "").replace(/[₹,\s]/g, "");
  if (!s) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
  return Number(s);
}
function cleanText(s, max) { return String(s || "").replace(/\s+/g, " ").trim().slice(0, max); }

function validate() {
  let firstBad = null;
  function bad(input, msg) { setError(input, msg); if (!firstBad) firstBad = input; }

  const name = document.getElementById("cp-name");
  const contact = document.getElementById("cp-contact");
  const place = document.getElementById("cp-place");
  [name, contact, place].forEach(clearFieldError);

  const partnerName = cleanText(name.value, 80);
  if (partnerName.length < 2) bad(name, "Please enter your full name.");
  const phone = normalizePhone(contact.value);
  if (!/^[6-9]\d{9}$/.test(phone)) bad(contact, "Enter a valid 10-digit mobile number.");
  const placeVal = cleanText(place.value, 80);
  if (placeVal.length < 2) bad(place, "Please enter your base place or city.");

  const seen = {};
  const out = [];
  vehicles().forEach(function (v) {
    const f = function (k) { return v.querySelector('[data-f="' + k + '"]'); };
    ["type", "vehicleNumber", "ratePerKm", "driverBata"].forEach(function (k) { clearFieldError(f(k)); });
    const type = f("type").value;
    if (!TYPE_KEYS[type]) bad(f("type"), "Select the vehicle type.");
    const num = cleanText(f("vehicleNumber").value, 20).toUpperCase();
    const compact = num.replace(/[\s\-]/g, "");
    if (!compact) bad(f("vehicleNumber"), "Enter the vehicle number.");
    else if (!/^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}$/.test(compact) && !/^\d{2}BH\d{4}[A-Z]{1,2}$/.test(compact)) bad(f("vehicleNumber"), "Enter a valid number, e.g., KL-13-AB-1234.");
    else if (seen[compact]) bad(f("vehicleNumber"), "This vehicle number is already added above.");
    seen[compact] = true;
    const rate = parseAmount(f("ratePerKm").value);
    if (rate === null) bad(f("ratePerKm"), "Enter your outstation rate per km.");
    else if (isNaN(rate) || rate <= 0 || rate > 500) bad(f("ratePerKm"), "Enter a valid rate per km, e.g., 16.");
    const bata = parseAmount(f("driverBata").value);
    if (bata !== null && (isNaN(bata) || bata < 0 || bata > 20000)) bad(f("driverBata"), "Enter a valid amount, e.g., 400.");
    out.push({
      type: TYPE_KEYS[type] || type,
      typeLabel: type,
      vehicleNumber: num,
      ratePerKm: rate,
      dayPackage: cleanText(f("dayPackage").value, 80),
      driverBata: bata === null ? null : bata,
      rateNotes: cleanText(f("rateNotes").value, 300)
    });
  });

  if (firstBad) {
    firstBad.scrollIntoView({ behavior: "smooth", block: "center" });
    try { firstBad.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    return null;
  }
  const types = [];
  out.forEach(function (v) { if (types.indexOf(v.type) === -1) types.push(v.type); });
  return {
    partnerName: partnerName,
    contact: phone,
    place: placeVal,
    placeNormalized: placeVal.toLowerCase(),
    vehicleTypes: types,
    vehicles: out.map(function (v) {
      return { type: v.type, vehicleNumber: v.vehicleNumber, ratePerKm: v.ratePerKm, dayPackage: v.dayPackage, driverBata: v.driverBata, rateNotes: v.rateNotes };
    }),
    _labels: out
  };
}

function inr(n) { return "₹" + Number(n).toLocaleString("en-IN"); }

function buildWhatsAppText(d, saved) {
  const lines = [];
  lines.push(saved ? "Hi SureSeat, I have registered as a Cab Partner." : "Hi SureSeat, I would like to register as a Cab Partner.");
  lines.push("");
  lines.push("Name: " + d.partnerName);
  lines.push("Contact: +91 " + d.contact);
  lines.push("Place: " + d.place);
  lines.push("Vehicles: " + d._labels.length);
  d._labels.forEach(function (v, i) {
    lines.push("");
    lines.push("Vehicle " + (i + 1) + ": " + v.typeLabel + " · " + v.vehicleNumber);
    lines.push("• Outstation rate: " + inr(v.ratePerKm) + "/km");
    if (v.dayPackage) lines.push("• Day package: " + v.dayPackage);
    if (v.driverBata !== null) lines.push("• Driver bata / night halt: " + inr(v.driverBata) + "/day");
    if (v.rateNotes) lines.push("• Notes: " + v.rateNotes);
  });
  return WA_BASE + "?text=" + encodeURIComponent(lines.join("\n"));
}

function withTimeout(p, ms) {
  return Promise.race([p, new Promise(function (_, rej) { setTimeout(function () { rej(new Error("timeout")); }, ms); })]);
}

async function savePartner(d) {
  const docData = {
    partnerName: d.partnerName,
    contact: d.contact,
    place: d.place,
    placeNormalized: d.placeNormalized,
    vehicleTypes: d.vehicleTypes,
    vehicles: d.vehicles,
    status: "pending",
    createdAt: serverTimestamp()
  };
  const ref = await withTimeout(addDoc(collection(db, "cabPartners"), docData), 15000);
  return ref.id;
}

function showSummary(d) {
  const rows = [
    ["Name", d.partnerName],
    ["Contact", "+91 " + d.contact],
    ["Place", d.place],
    ["Vehicles", String(d._labels.length)]
  ];
  d._labels.forEach(function (v, i) {
    let s = v.typeLabel + " · " + v.vehicleNumber + " · " + inr(v.ratePerKm) + "/km";
    rows.push(["Vehicle " + (i + 1), s]);
  });
  document.getElementById("cp-summary").innerHTML = rows.map(function (r) {
    return "<div><dt>" + esc(r[0]) + "</dt><dd>" + esc(r[1]) + "</dd></div>";
  }).join("");
}

function showResult(d, saved) {
  showSummary(d);
  success.classList.toggle("is-unsaved", !saved);
  document.getElementById("cp-success-lead").textContent = saved
    ? "Thank you, " + d.partnerName.split(" ")[0] + "! Your registration is saved in the SureSeat Partner Network."
    : "Thank you, " + d.partnerName.split(" ")[0] + "! Please send your details to us on WhatsApp to complete your registration.";
  document.getElementById("cp-success-next").textContent = saved
    ? "Our team will verify your details and contact you on WhatsApp about upcoming trips. You can also send your confirmation to us on WhatsApp for a faster response."
    : "We couldn't save your registration online just now. Tap the WhatsApp button below so our team receives your vehicle and rate details right away.";
  document.getElementById("cp-wa-label").textContent = saved ? "Send Confirmation on WhatsApp" : "Send Details on WhatsApp";
  const wa = document.getElementById("cp-wa");
  wa.href = buildWhatsAppText(d, saved);
  form.hidden = true;
  document.querySelector(".cp-form-head").hidden = true;
  success.hidden = false;
  success.scrollIntoView({ behavior: "smooth", block: "start" });
  try { success.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
  if (window.SureSeatAnalytics && window.SureSeatAnalytics.track) {
    window.SureSeatAnalytics.track("cab_partner_registered", { saved: saved, vehicles: d._labels.length });
  }
}

let submitting = false;
form.addEventListener("submit", async function (e) {
  e.preventDefault();
  if (submitting) return;
  formError.hidden = true;
  const d = validate();
  if (!d) return;
  // Honeypot: silently drop bot submissions.
  const hp = document.getElementById("cp-website");
  if (hp && hp.value) { showResult(d, true); return; }

  submitting = true;
  submitBtn.disabled = true;
  submitBtn.textContent = "Saving your registration…";
  let saved = false;
  try {
    await savePartner(d);
    saved = true;
  } catch (err) {
    saved = false;
  }
  submitting = false;
  submitBtn.disabled = false;
  submitBtn.textContent = "Submit Registration";
  showResult(d, saved);
});

document.getElementById("cp-again").addEventListener("click", function () {
  form.reset();
  list.innerHTML = "";
  addVehicle(false);
  success.hidden = true;
  form.hidden = false;
  document.querySelector(".cp-form-head").hidden = false;
  document.getElementById("register").scrollIntoView({ behavior: "smooth", block: "start" });
});

addVehicle(false);
