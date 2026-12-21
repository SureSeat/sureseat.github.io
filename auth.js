/* SureSeat — optional customer account (Firebase Auth + Firestore, Spark plan).
   Guest booking never depends on this file: app.js and bookings.js work without it. */
import { auth, db, friendlyError, signInGoogle, sendLoginLink, completeEmailLink, doSignOut } from "./fb.js";
import { getRedirectResult, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
  collection, deleteDoc, doc, getDoc, getDocs, limit, orderBy, query,
  serverTimestamp, setDoc, updateDoc, where
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

const MAX_SAVED = 10; // matches the p0..p9 / r0..r9 slot ids enforced by the security rules

const $ = function (id) { return document.getElementById(id); };
function esc(s) {
  return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function setText(el, text) { if (el) el.textContent = text || ""; }
function show(el, on) { if (el) el.hidden = !on; }
function formApi() { return window.SureSeatForm || null; }
function syncFormDone() {
  if (window.SureSeatForm && typeof window.SureSeatForm.syncDoneActions === "function") {
    window.SureSeatForm.syncDoneActions();
  }
}
window.__sureseatIsSignedIn = function () { return Boolean(currentUser); };
window.__sureseatShowHome = function () {
  if (currentUser) { showTab("home"); scrollToBook(); }
};


let currentUser = null;
let profile = { displayName: "", phone: "" };
let passengers = [];   // [{slot, name, age?, gender}]
let routes = [];       // [{slot, from, boarding, to, drop, busType}]
let bookings = null;   // null = not loaded, [] = none
let bookingsError = "";
let tab = "book";
let editing = null;    // {kind: "pax"|"route", slot: string|null}
let justSignedIn = false;
let busy = false;

/* ---------- small helpers ---------- */
function slotNo(item) { return parseInt(String(item.slot).slice(1), 10); }
function bySlot(a, b) { return slotNo(a) - slotNo(b); }
function freeSlot(prefix, items) {
  for (let i = 0; i < MAX_SAVED; i++) {
    const s = prefix + i;
    if (!items.some(function (x) { return x.slot === s; })) return s;
  }
  return null;
}
function normPhone(raw) {
  let d = String(raw || "").replace(/[^\d]/g, "");
  if (d.length === 12 && d.indexOf("91") === 0) d = d.slice(2);
  else if (d.length === 11 && d.charAt(0) === "0") d = d.slice(1);
  if (!/^[6-9]\d{9}$/.test(d)) return null;
  return "+91 " + d.slice(0, 5) + " " + d.slice(5);
}
function genderLabel(g) { return g === "M" ? "Male" : g === "F" ? "Female" : g === "O" ? "Other" : ""; }
function paxDetail(p) { return [p.age ? p.age + " yrs" : "", genderLabel(p.gender)].filter(Boolean).join(" · "); }
function routeTitle(r) { return r.from + " → " + r.to; }
function routeDetail(r) {
  const pts = [r.boarding, r.drop].filter(Boolean).join(" → ");
  return [pts, r.busType && r.busType !== "Any" ? r.busType : ""].filter(Boolean).join(" · ");
}
function routeKey(r) { return [r.from, r.boarding, r.to, r.drop, r.busType].join("|").toLowerCase(); }
function paxKey(p) { return [p.name, p.age || "", p.gender].join("|").toLowerCase(); }
function fmtDateTime(d) {
  if (!d) return "";
  return d.toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}
function fmtLocal(s) {
  if (!s) return "";
  const d = new Date(s);
  return isNaN(d) ? s : fmtDateTime(d);
}
function fmtDay(iso) {
  const p = String(iso || "").split("-").map(Number);
  if (p.length !== 3) return iso || "";
  return new Date(p[0], p[1] - 1, p[2]).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

/* ---------- Firestore I/O (all under users/{uid}) ---------- */
async function loadAccount(user) {
  const uref = doc(db, "users", user.uid);
  const snap = await getDoc(uref);
  if (!snap.exists()) {
    const name = String(user.displayName || "").slice(0, 80);
    await setDoc(uref, { phone: "", displayName: name, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    profile = { displayName: name, phone: "" };
  } else {
    const d = snap.data();
    profile = { displayName: String(d.displayName || ""), phone: String(d.phone || "") };
  }
  const res = await Promise.all([
    getDocs(collection(db, "users", user.uid, "passengers")),
    getDocs(collection(db, "users", user.uid, "routes"))
  ]);
  passengers = res[0].docs.map(function (d) {
    const x = d.data();
    const p = { slot: d.id, name: String(x.name || ""), gender: String(x.gender || "") };
    if (typeof x.age === "number") p.age = x.age;
    return p;
  }).sort(bySlot);
  routes = res[1].docs.map(function (d) {
    const x = d.data();
    return { slot: d.id, from: String(x.from || ""), boarding: String(x.boarding || ""), to: String(x.to || ""), drop: String(x.drop || ""), busType: String(x.busType || "") };
  }).sort(bySlot);
}

async function loadBookings() {
  if (!currentUser) return;
  bookingsError = "";
  try {
    const q = query(collection(db, "bookings"), where("uid", "==", currentUser.uid), orderBy("createdAt", "desc"), limit(20));
    const snap = await getDocs(q);
    bookings = snap.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
  } catch (err) {
    bookings = [];
    bookingsError = err && err.code === "failed-precondition"
      ? "Your booking history is being prepared. Please check again in a few minutes."
      : "Couldn’t load your bookings right now.";
  }
  if (tab === "profile") renderBookingsBody();
}

async function saveDetails(name, phone) {
  await updateDoc(doc(db, "users", currentUser.uid), { displayName: name, phone: phone, updatedAt: serverTimestamp() });
  profile = { displayName: name, phone: phone };
}

async function savePassenger(slot, p) {
  const data = { name: p.name, gender: p.gender, updatedAt: serverTimestamp() };
  if (p.age) data.age = p.age;
  await setDoc(doc(db, "users", currentUser.uid, "passengers", slot), data);
  const item = Object.assign({ slot: slot }, { name: p.name, gender: p.gender });
  if (p.age) item.age = p.age;
  passengers = passengers.filter(function (x) { return x.slot !== slot; }).concat([item]).sort(bySlot);
}

async function removePassenger(slot) {
  await deleteDoc(doc(db, "users", currentUser.uid, "passengers", slot));
  passengers = passengers.filter(function (x) { return x.slot !== slot; });
}

async function saveRoute(slot, r) {
  await setDoc(doc(db, "users", currentUser.uid, "routes", slot), {
    from: r.from, boarding: r.boarding, to: r.to, drop: r.drop, busType: r.busType, updatedAt: serverTimestamp()
  });
  routes = routes.filter(function (x) { return x.slot !== slot; }).concat([Object.assign({ slot: slot }, r)]).sort(bySlot);
}

async function removeRoute(slot) {
  await deleteDoc(doc(db, "users", currentUser.uid, "routes", slot));
  routes = routes.filter(function (x) { return x.slot !== slot; });
}

/* ---------- first-visit choice (session only) ---------- */
const GUEST_KEY = "sureseatGuest";
function guestChosen() {
  try { return sessionStorage.getItem(GUEST_KEY) === "1"; } catch (e) { return false; }
}
function trackEvent(name, params) {
  if (window.SureSeatAnalytics && typeof window.SureSeatAnalytics.track === "function") {
    window.SureSeatAnalytics.track(name, params);
  }
}
function setGuestChosen() {
  try { sessionStorage.setItem(GUEST_KEY, "1"); } catch (e) { /* private mode */ }
}
// v12: Home hub and Cabs pages have no booking form or first-visit choice screen,
// so they are never gated — the page shows straight away and Sign in opens the modal.
const HUB_PAGE = document.body.classList.contains("page-hub");
function setGate(mode) {
  document.body.classList.remove("auth-pending", "is-choosing", "is-ready");
  document.body.classList.add(mode === "choice" ? "is-choosing" : mode === "pending" ? "auth-pending" : "is-ready");
  if (HUB_PAGE && mode !== "ready") {
    document.body.classList.remove("auth-pending", "is-choosing");
    document.body.classList.add("is-ready");
  }
  const screen = $("choice-screen");
  if (screen) screen.hidden = mode !== "choice";
  syncAdminLink();
}
function syncAdminLink() {
  const el = $("nav-admin");
  if (!el) return;
  // Only on the first-visit choice screen — never after guest or sign-in.
  const on = document.body.classList.contains("is-choosing") && !currentUser;
  el.hidden = !on;
  syncHeaderAuth();
}
function syncHeaderAuth() {
  const signin = $("signin-open");
  const signout = $("signout-btn");
  const ready = document.body.classList.contains("is-ready");
  if (signin) signin.hidden = !(ready && !currentUser);
  if (signout) signout.hidden = !(ready && currentUser);
}
function showChoice(msg) {
  setGate("choice");
  setText($("choice-status"), msg || "");
}
function enterSite() {
  setGate("ready");
  if (typeof window.__sureseatIntroDone === "function") window.__sureseatIntroDone();
}

function statusEl() {
  const screen = $("choice-screen");
  if (screen && !screen.hidden && $("choice-status")) return $("choice-status");
  return $("auth-status");
}
function setFinishMode(on) {
  ["choice-email-form", "auth-email-form"].forEach(function (id) {
    const f = $(id);
    if (!f) return;
    f.dataset.mode = on ? "finish" : "";
    const b = f.querySelector("button[type=submit]");
    if (b) b.textContent = on ? "Finish sign-in" : "Send link";
  });
}

/* ---------- sign-in modal ---------- */
function openModal(msg) {
  const modal = $("auth-modal");
  if (!modal) return;
  modal.hidden = false;
  setText($("auth-status"), msg || "");
  document.body.classList.add("auth-modal-open");
  const target = msg ? $("auth-close") : $("auth-google");
  if (target) target.focus();
}
function closeModal() {
  const modal = $("auth-modal");
  if (!modal) return;
  modal.hidden = true;
  setText($("auth-status"), "");
  document.body.classList.remove("auth-modal-open");
}
function scrollToBook() {
  const el = $("book");
  if (el && el.scrollIntoView) el.scrollIntoView({ behavior: "smooth", block: "start" });
}
function continueAsGuest() {
  setGuestChosen();
  closeModal();
  enterSite();
  showTab("book");
  scrollToBook();
  const api = formApi();
  if (api && api.focusFirst) window.setTimeout(function () { api.focusFirst(); }, 350);
}
function modalError(err) { setText(statusEl(), friendlyError(err)); }

async function doGoogle() {
  if (busy) return;
  busy = true;
  setText(statusEl(), "Opening Google…");
  try {
    justSignedIn = true;
    await signInGoogle();
  } catch (err) {
    justSignedIn = false;
    modalError(err);
  } finally { busy = false; }
}

async function doEmailLink(email) {
  if (busy) return;
  busy = true;
  const form = $("auth-email-form");
  const finishing = form && form.dataset.mode === "finish";
  setText(statusEl(), finishing ? "Signing you in…" : "Sending login link…");
  try {
    if (finishing) {
      justSignedIn = true;
      await completeEmailLink(email);
      form.dataset.mode = "";
    } else {
      await sendLoginLink(email);
      setText(statusEl(), "Link sent to " + email + ". Open it on this phone to finish signing in.");
    }
  } catch (err) {
    justSignedIn = false;
    modalError(err);
  } finally { busy = false; }
}

/* ---------- header ---------- */
function renderAuthSlot() {
  const slot = $("auth-slot");
  if (!slot) return;
  if (currentUser) {
    const label = (profile.displayName || currentUser.displayName || currentUser.email || "Signed in");
    slot.innerHTML =
      '<a class="nav-profile" href="' + (HUB_PAGE ? "buses.html#profile" : "#profile") + '" id="nav-profile">Profile</a>' +
      '<span class="auth-user-name" title="' + esc(currentUser.email || "") + '">' + esc(label) + '</span>';
  } else {
    slot.innerHTML = "";
  }
  syncHeaderAuth();
}

/* ---------- tabs ---------- */
function showTab(name) {
  const bookWas = $("panel-book") && !$("panel-book").hidden;
  if (!currentUser) {
    tab = "book";
    show($("cust-tabs"), false);
    show($("panel-home"), false);
    show($("panel-book"), true);
    show($("panel-profile"), false);
    syncAdminLink();
    if (!bookWas) trackEvent("booking_form_open");
    return;
  }
  tab = (name === "book" || name === "profile" || name === "home") ? name : "home";
  show($("cust-tabs"), true);
  document.querySelectorAll("#cust-tabs .cust-tab").forEach(function (b) {
    const on = b.getAttribute("data-tab") === tab;
    b.classList.toggle("is-active", on);
    b.setAttribute("aria-selected", on ? "true" : "false");
    b.tabIndex = on ? 0 : -1;
  });
  show($("panel-home"), tab === "home");
  show($("panel-book"), tab === "book");
  show($("panel-profile"), tab === "profile");
  if (tab === "home") renderHome();
  if (tab === "profile") {
    renderProfile();
    if (bookings === null) loadBookings();
  }
  syncAdminLink();
  const bookNow = $("panel-book") && !$("panel-book").hidden;
  if (bookNow && !bookWas) trackEvent("booking_form_open");
}
function renderHome() {
  const title = $("home-title");
  if (!title) return;
  const raw = ((profile && profile.displayName) || (currentUser && currentUser.displayName) || "").trim();
  title.textContent = raw ? ("Welcome, " + raw) : "Welcome back";
}
function landingTab() {
  const h = location.hash;
  if (h === "#profile") return "profile";
  if (h === "#book") return "book";
  return "home";
}

/* ---------- Book tab: quick-picks ---------- */
function renderQuickPicks() {
  const signedIn = Boolean(currentUser);
  show($("auth-guest-note"), !signedIn);
  show($("account-actions"), signedIn);
  show($("saved-routes"), signedIn && routes.length > 0);
  show($("saved-passengers"), signedIn && passengers.length > 0);

  const rl = $("saved-routes-list");
  if (rl) {
    rl.innerHTML = routes.map(function (r) {
      const d = routeDetail(r);
      return '<div class="saved-chip" role="listitem"><button type="button" class="saved-chip-pick" data-route="' + esc(r.slot) + '">' +
        '<strong>' + esc(routeTitle(r)) + '</strong>' + (d ? '<span>' + esc(d) + '</span>' : '') + '</button></div>';
    }).join("");
  }
  const pl = $("saved-passengers-list");
  if (pl) {
    pl.innerHTML = passengers.map(function (p) {
      const d = paxDetail(p);
      return '<div class="saved-chip" role="listitem"><button type="button" class="saved-chip-pick" data-passenger="' + esc(p.slot) + '">' +
        '<strong>' + esc(p.name) + '</strong>' + (d ? '<span>' + esc(d) + '</span>' : '') + '</button></div>';
    }).join("");
  }
  const api = formApi();
  if (signedIn && profile.phone && api && api.setPhone) api.setPhone(profile.phone);
}

/* ---------- Profile tab ---------- */
function badge(b) {
  return b.bookingDone === true
    ? '<span class="badge badge-ok">Booked</span>'
    : '<span class="badge badge-wait">Pending</span>';
}

function bookingCard(b) {
  const created = b.createdAt && b.createdAt.toDate ? fmtDateTime(b.createdAt.toDate()) : "";
  const extra = [];
  if (b.bookingDone === true) {
    if (b.busOperator) extra.push(esc(b.busOperator));
    if (b.busStart) extra.push("departs " + esc(fmtLocal(b.busStart)));
    if (typeof b.totalFare === "number") extra.push("fare ₹" + Number(b.totalFare).toLocaleString("en-IN"));
  }
  return '<li class="pf-item pf-booking">' +
    '<div><strong>' + esc(b.from) + ' → ' + esc(b.to) + '</strong>' +
    '<span>' + esc(fmtDay(b.date)) + ' · ' + esc(b.time) + ' · ' + esc(b.busType) + ' · ' + esc(b.pax) + ' seat' + (b.pax > 1 ? "s" : "") + '</span>' +
    (extra.length ? '<span class="pf-booked-info">' + extra.join(" · ") + '</span>' : '') +
    (created ? '<span class="pf-when">Requested ' + esc(created) + '</span>' : '') + '</div>' + badge(b) + '</li>';
}

function paxForm(p) {
  const v = p || { name: "", gender: "" };
  return '<form class="pf-form" id="pf-pax-form" novalidate>' +
    '<div class="pf-form-grid">' +
      '<div class="field"><label for="pf-pax-name">Name</label><input id="pf-pax-name" type="text" maxlength="60" autocomplete="off" placeholder="Full name as on ID" value="' + esc(v.name) + '" required></div>' +
      '<div class="field"><label for="pf-pax-age">Age <span class="opt">(optional)</span></label><input id="pf-pax-age" type="number" inputmode="numeric" min="1" max="99" value="' + esc(v.age || "") + '"></div>' +
      '<div class="field"><label for="pf-pax-gender">Gender <span class="opt">(optional)</span></label><select id="pf-pax-gender">' +
        ['', 'M', 'F', 'O'].map(function (g) { return '<option value="' + g + '"' + (v.gender === g ? ' selected' : '') + '>' + (g ? genderLabel(g) : '—') + '</option>'; }).join("") +
      '</select></div>' +
    '</div>' +
    '<p class="field-error is-visible" id="pf-pax-error" role="alert"></p>' +
    '<div class="pf-form-actions"><button class="btn btn-navy" type="submit">Save passenger</button><button class="btn btn-ghost" type="button" id="pf-cancel">Cancel</button></div>' +
  '</form>';
}

function routeForm(r) {
  const v = r || { from: "", boarding: "", to: "", drop: "", busType: "Any" };
  const types = (formApi() && formApi().busTypes) ? formApi().busTypes() : ["Any"];
  function combo(id, label, value, ph) {
    return '<div class="field"><label for="' + id + '">' + label + '</label><div class="combo">' +
      '<input id="' + id + '" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="80" placeholder="' + ph + '" value="' + esc(value) + '" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="' + id + '-list">' +
      '<ul class="combo-list" id="' + id + '-list" role="listbox" hidden></ul></div></div>';
  }
  return '<form class="pf-form" id="pf-route-form" novalidate>' +
    '<div class="pf-form-grid pf-form-grid-2">' +
      combo("pf-r-from", "From", v.from, "Type to search city") +
      combo("pf-r-boarding", "Boarding point <span class=\"opt\">(optional)</span>", v.boarding, "Type or pick a point") +
      combo("pf-r-to", "To", v.to, "Type to search city") +
      combo("pf-r-drop", "Drop point <span class=\"opt\">(optional)</span>", v.drop, "Type or pick a point") +
      '<div class="field"><label for="pf-r-type">Bus type</label><select id="pf-r-type">' +
        types.map(function (t) { return '<option' + (v.busType === t ? ' selected' : '') + '>' + esc(t) + '</option>'; }).join("") +
      '</select></div>' +
    '</div>' +
    '<p class="field-error is-visible" id="pf-route-error" role="alert"></p>' +
    '<div class="pf-form-actions"><button class="btn btn-navy" type="submit">Save route</button><button class="btn btn-ghost" type="button" id="pf-cancel">Cancel</button></div>' +
  '</form>';
}

function bookingsBodyHtml() {
  if (bookings === null) return '<p class="saved-empty">Loading your bookings…</p>';
  if (bookingsError) return '<p class="saved-empty">' + esc(bookingsError) + '</p>';
  if (!bookings.length) return '<p class="saved-empty">No booking requests yet. They will show here after you send one.</p>';
  return '<ul class="pf-list">' + bookings.map(bookingCard).join("") + '</ul>';
}

// Updates only the bookings list, so anything the customer is typing elsewhere in Profile is kept.
function renderBookingsBody() {
  const el = $("pf-bookings-body");
  if (el) el.innerHTML = bookingsBodyHtml();
}

function renderProfile() {
  const root = $("panel-profile");
  if (!root || !currentUser) return;
  const paxEditing = editing && editing.kind === "pax";
  const routeEditing = editing && editing.kind === "route";
  const editPax = paxEditing && editing.slot ? passengers.find(function (p) { return p.slot === editing.slot; }) : null;
  const editRoute = routeEditing && editing.slot ? routes.find(function (r) { return r.slot === editing.slot; }) : null;

  const paxList = passengers.length
    ? '<ul class="pf-list">' + passengers.map(function (p) {
        return '<li class="pf-item"><div><strong>' + esc(p.name) + '</strong>' + (paxDetail(p) ? '<span>' + esc(paxDetail(p)) + '</span>' : '') + '</div>' +
          '<div class="pf-actions"><button type="button" class="pf-link" data-edit-pax="' + esc(p.slot) + '" aria-label="Edit ' + esc(p.name) + '">Edit</button>' +
          '<button type="button" class="pf-link pf-danger" data-del-pax="' + esc(p.slot) + '" aria-label="Delete ' + esc(p.name) + '">Delete</button></div></li>';
      }).join("") + '</ul>'
    : '<p class="saved-empty">No saved passengers yet.</p>';

  const routeList = routes.length
    ? '<ul class="pf-list">' + routes.map(function (r) {
        return '<li class="pf-item"><div><strong>' + esc(routeTitle(r)) + '</strong>' + (routeDetail(r) ? '<span>' + esc(routeDetail(r)) + '</span>' : '') + '</div>' +
          '<div class="pf-actions"><button type="button" class="pf-link" data-edit-route="' + esc(r.slot) + '" aria-label="Edit ' + esc(routeTitle(r)) + '">Edit</button>' +
          '<button type="button" class="pf-link pf-danger" data-del-route="' + esc(r.slot) + '" aria-label="Delete ' + esc(routeTitle(r)) + '">Delete</button></div></li>';
      }).join("") + '</ul>'
    : '<p class="saved-empty">No saved routes yet.</p>';

  root.innerHTML =
    '<div class="pf-head"><div><h2>Your profile</h2><p class="pf-email">' + esc(currentUser.email || "") + '</p></div></div>' +

    '<section class="pf-card" aria-labelledby="pf-h-details"><h3 id="pf-h-details">Your details</h3>' +
      '<form id="pf-details-form" novalidate><div class="pf-form-grid pf-form-grid-2">' +
        '<div class="field"><label for="pf-name">Name</label><input id="pf-name" type="text" maxlength="80" autocomplete="name" value="' + esc(profile.displayName) + '"></div>' +
        '<div class="field"><label for="pf-phone">Phone <span class="opt">(WhatsApp preferred)</span></label><input id="pf-phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="e.g. 98765 43210" value="' + esc(profile.phone) + '"></div>' +
      '</div><p class="field-error is-visible" id="pf-details-error" role="alert"></p>' +
      '<div class="pf-form-actions"><button class="btn btn-navy" type="submit">Save details</button><span class="save-status" id="pf-details-status" role="status"></span></div></form></section>' +

    '<section class="pf-card" aria-labelledby="pf-h-pax"><div class="pf-title"><h3 id="pf-h-pax">Saved passengers</h3>' +
      (paxEditing ? '' : '<button type="button" class="btn btn-ghost pf-add" id="pf-add-pax">+ Add passenger</button>') + '</div>' +
      (paxEditing ? paxForm(editPax) : paxList) + '</section>' +

    '<section class="pf-card" aria-labelledby="pf-h-routes"><div class="pf-title"><h3 id="pf-h-routes">Saved routes</h3>' +
      (routeEditing ? '' : '<button type="button" class="btn btn-ghost pf-add" id="pf-add-route">+ Add route</button>') + '</div>' +
      (routeEditing ? routeForm(editRoute) : routeList) + '</section>' +

    '<section class="pf-card" aria-labelledby="pf-h-bookings"><div class="pf-title"><h3 id="pf-h-bookings">My bookings</h3>' +
      '<button type="button" class="btn btn-ghost pf-add" id="pf-refresh">Refresh</button></div><div id="pf-bookings-body">' + bookingsBodyHtml() + '</div></section>' +

    '<div class="pf-signout-row"><button type="button" class="btn btn-ghost" id="pf-signout">Sign out</button></div>';

  if (routeEditing) wireRouteCombos();
  if (paxEditing && $("pf-pax-name")) $("pf-pax-name").focus();
  if (routeEditing && $("pf-r-from")) $("pf-r-from").focus();
}

function wireRouteCombos() {
  const api = formApi();
  if (!api || !api.attachCombo) return;
  const f = $("pf-r-from"), b = $("pf-r-boarding"), t = $("pf-r-to"), d = $("pf-r-drop");
  api.attachCombo(f, {
    minChars: 2, emptyMessage: "No matching city. Try another spelling.", getItems: api.searchCities,
    onSelect: function () { b.focus(); },
    onBlur: function () { const c = api.resolveCity(f.value); if (c) f.value = c; }
  });
  api.attachCombo(t, {
    minChars: 2, emptyMessage: "No matching city. Try another spelling.", getItems: api.searchCities,
    onSelect: function () { d.focus(); },
    onBlur: function () { const c = api.resolveCity(t.value); if (c) t.value = c; }
  });
  api.attachCombo(b, {
    minChars: 2, openOnFocus: true, getItems: function (q) { return api.searchStops(api.resolveCity(f.value), q); },
    onSelect: function (item) { b.value = item.value; },
    onBlur: function () { const c = api.resolveCity(f.value); if (b.value) b.value = api.resolveStop(c, b.value); }
  });
  api.attachCombo(d, {
    minChars: 2, openOnFocus: true, getItems: function (q) { return api.searchStops(api.resolveCity(t.value), q); },
    onSelect: function (item) { d.value = item.value; },
    onBlur: function () { const c = api.resolveCity(t.value); if (d.value) d.value = api.resolveStop(c, d.value); }
  });
}

/* ---------- Profile tab: actions ---------- */
function fail(err, errId) {
  const el = $(errId);
  if (el) el.textContent = friendlyError(err);
}

async function onDetailsSubmit(e) {
  e.preventDefault();
  const name = ($("pf-name").value || "").replace(/\s+/g, " ").trim().slice(0, 80);
  const raw = ($("pf-phone").value || "").trim();
  const phone = raw ? normPhone(raw) : "";
  setText($("pf-details-status"), "");
  if (phone === null) { setText($("pf-details-error"), "Enter a valid 10-digit mobile number, or leave it blank."); return; }
  setText($("pf-details-error"), "");
  try {
    await saveDetails(name, phone);
    renderAuthSlot();
    renderQuickPicks();
    $("pf-phone").value = phone;
    setText($("pf-details-status"), "Saved.");
  } catch (err) { fail(err, "pf-details-error"); }
}

async function onPaxSubmit(e) {
  e.preventDefault();
  const name = ($("pf-pax-name").value || "").replace(/\s+/g, " ").trim();
  const ageRaw = ($("pf-pax-age").value || "").trim();
  const age = ageRaw ? Number(ageRaw) : 0;
  const gender = $("pf-pax-gender").value;
  if (name.length < 2) { setText($("pf-pax-error"), "Enter the passenger’s name."); return; }
  if (ageRaw && !(Number.isInteger(age) && age >= 1 && age <= 99)) { setText($("pf-pax-error"), "Age should be between 1 and 99, or leave it blank."); return; }
  const slot = editing && editing.slot ? editing.slot : freeSlot("p", passengers);
  if (!slot) { setText($("pf-pax-error"), "You can save up to " + MAX_SAVED + " passengers. Delete one first."); return; }
  try {
    await savePassenger(slot, { name: name.slice(0, 60), age: age || 0, gender: gender });
    editing = null;
    renderProfile();
    renderQuickPicks();
  } catch (err) { fail(err, "pf-pax-error"); }
}

async function onRouteSubmit(e) {
  e.preventDefault();
  const api = formApi();
  const from = api.resolveCity($("pf-r-from").value);
  const to = api.resolveCity($("pf-r-to").value);
  if (!from) { setText($("pf-route-error"), "Pick the From city from the list."); return; }
  if (!to) { setText($("pf-route-error"), "Pick the To city from the list."); return; }
  if (from === to) { setText($("pf-route-error"), "From and To can’t be the same city."); return; }
  const route = {
    from: from, to: to,
    boarding: api.resolveStop(from, $("pf-r-boarding").value).slice(0, 80),
    drop: api.resolveStop(to, $("pf-r-drop").value).slice(0, 80),
    busType: $("pf-r-type").value.slice(0, 40)
  };
  const slot = editing && editing.slot ? editing.slot : freeSlot("r", routes);
  if (!slot) { setText($("pf-route-error"), "You can save up to " + MAX_SAVED + " routes. Delete one first."); return; }
  try {
    await saveRoute(slot, route);
    editing = null;
    renderProfile();
    renderQuickPicks();
  } catch (err) { fail(err, "pf-route-error"); }
}

const armed = {}; // two-tap delete: first tap arms, second confirms
function armDelete(btn, key, run) {
  if (armed[key]) { window.clearTimeout(armed[key]); delete armed[key]; run(); return; }
  btn.textContent = "Tap again to delete";
  armed[key] = window.setTimeout(function () { delete armed[key]; if (btn.isConnected) btn.textContent = "Delete"; }, 3500);
}

function onProfileClick(e) {
  const t = e.target.closest("button");
  if (!t) return;
  if (t.id === "pf-signout") { doSignOut(); return; }
  if (t.id === "pf-refresh") { bookings = null; renderBookingsBody(); loadBookings(); return; }
  if (t.id === "pf-cancel") { editing = null; renderProfile(); return; }
  if (t.id === "pf-add-pax") { editing = { kind: "pax", slot: null }; renderProfile(); return; }
  if (t.id === "pf-add-route") { editing = { kind: "route", slot: null }; renderProfile(); return; }
  if (t.dataset.editPax) { editing = { kind: "pax", slot: t.dataset.editPax }; renderProfile(); return; }
  if (t.dataset.editRoute) { editing = { kind: "route", slot: t.dataset.editRoute }; renderProfile(); return; }
  if (t.dataset.delPax) {
    const slot = t.dataset.delPax;
    armDelete(t, "p" + slot, function () { removePassenger(slot).then(function () { renderProfile(); renderQuickPicks(); }).catch(function () { renderProfile(); }); });
    return;
  }
  if (t.dataset.delRoute) {
    const slot = t.dataset.delRoute;
    armDelete(t, "r" + slot, function () { removeRoute(slot).then(function () { renderProfile(); renderQuickPicks(); }).catch(function () { renderProfile(); }); });
  }
}

function onProfileSubmit(e) {
  if (e.target.id === "pf-details-form") onDetailsSubmit(e);
  else if (e.target.id === "pf-pax-form") onPaxSubmit(e);
  else if (e.target.id === "pf-route-form") onRouteSubmit(e);
}

/* ---------- Book tab: quick-save + quick-pick ---------- */
async function quickSaveRoute() {
  const api = formApi();
  if (!api || !currentUser) return;
  const status = $("save-status");
  const r = api.getRoute();
  const route = { from: r.from, boarding: r.boarding, to: r.to, drop: r.drop, busType: r.busType || "Any" };
  if (!api.resolveCity(route.from) || !api.resolveCity(route.to)) { setText(status, "Choose a From and To city first."); return; }
  const key = routeKey(route);
  const dup = routes.find(function (x) { return routeKey(x) === key; });
  if (dup) { setText(status, "Route already saved."); return; }
  const slot = freeSlot("r", routes);
  if (!slot) { setText(status, "You have 10 saved routes. Delete one in Profile first."); return; }
  try { await saveRoute(slot, route); setText(status, "Route saved."); renderQuickPicks(); }
  catch (err) { setText(status, friendlyError(err)); }
}

async function quickSavePassengers() {
  const api = formApi();
  if (!api || !currentUser) return;
  const status = $("save-status");
  const incoming = (api.getPassengers() || []).filter(function (p) { return p.name && p.name.length >= 2; });
  if (!incoming.length) { setText(status, "Enter at least one passenger name first."); return; }
  let saved = 0, skipped = 0;
  try {
    for (let i = 0; i < incoming.length; i++) {
      const age = Number(incoming[i].age);
      const p = { name: incoming[i].name.slice(0, 60), gender: incoming[i].gender || "", age: Number.isInteger(age) && age >= 1 && age <= 99 ? age : 0 };
      const key = paxKey({ name: p.name, age: p.age || "", gender: p.gender });
      if (passengers.some(function (x) { return paxKey(x) === key; })) { skipped++; continue; }
      const slot = freeSlot("p", passengers);
      if (!slot) { setText(status, "You have 10 saved passengers. Delete one in Profile first."); renderQuickPicks(); return; }
      await savePassenger(slot, p);
      saved++;
    }
    setText(status, saved ? "Passengers saved." : "Already saved.");
    renderQuickPicks();
  } catch (err) { setText(status, friendlyError(err)); }
}

function onDocClick(e) {
  const open = e.target.closest("#signin-open, #signin-open-card");
  if (open) {
    e.preventDefault();
    const api = formApi();
    if (api && api.closeNav) api.closeNav();
    if (HUB_PAGE) {
      setGuestChosen();
      enterSite();
      openModal();
      return;
    }
    if (!currentUser && !guestChosen()) {
      showChoice();
      const btn = $("choice-google");
      if (btn) btn.focus();
    } else {
      openModal();
    }
    return;
  }
  if (e.target.closest("#signout-btn")) { const api = formApi(); if (api && api.closeNav) api.closeNav(); setGuestChosen(); doSignOut(); return; }
  const apiNav = formApi();
  if (e.target.closest("#hub-book")) { showTab("book"); scrollToBook(); return; }
  if (e.target.closest("#hub-profile") || e.target.closest("#nav-profile")) {
    if (HUB_PAGE) return; // follow the link to buses.html#profile
    e.preventDefault();
    if (apiNav && apiNav.closeNav) apiNav.closeNav();
    showTab("profile");
    scrollToBook();
    return;
  }
  if (e.target.closest("#tab-home, #nav-home, a[href='#home']")) {
    e.preventDefault();
    if (apiNav && apiNav.closeNav) apiNav.closeNav();
    showTab("home");
    scrollToBook();
    return;
  }
  if (currentUser && e.target.closest('a.logo[href="#top"], a[href="#top"]')) {
    e.preventDefault();
    if (apiNav && apiNav.closeNav) apiNav.closeNav();
    showTab("home");
    scrollToBook();
    return;
  }
  const tabBtn = e.target.closest("#cust-tabs .cust-tab");
  if (tabBtn) { showTab(tabBtn.getAttribute("data-tab")); return; }
  if (e.target.closest('a[href="#book"]')) {
    if (currentUser) { showTab("book"); return; }
    if (!guestChosen()) {
      e.preventDefault();
      showChoice();
      const el = $("choice-screen");
      if (el && el.scrollIntoView) el.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
  }

  const api = formApi();
  const rp = e.target.closest("[data-route]");
  if (rp && api) {
    const r = routes.find(function (x) { return x.slot === rp.getAttribute("data-route"); });
    if (r && api.applyRoute) api.applyRoute(r);
    return;
  }
  const pp = e.target.closest("[data-passenger]");
  if (pp && api) {
    const p = passengers.find(function (x) { return x.slot === pp.getAttribute("data-passenger"); });
    if (p && api.applyPassenger) api.applyPassenger(p);
  }
}

function onTabKeys(e) {
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  const t = e.target.closest("#cust-tabs .cust-tab");
  if (!t) return;
  e.preventDefault();
  const order = ["home", "book", "profile"];
  const i = order.indexOf(t.getAttribute("data-tab"));
  if (i < 0) return;
  const next = order[e.key === "ArrowRight" ? (i + 1) % order.length : (i + order.length - 1) % order.length];
  showTab(next);
  const nb = $("tab-" + next);
  if (nb) nb.focus();
}

function bindUi() {
  document.addEventListener("click", onDocClick);
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && $("auth-modal") && !$("auth-modal").hidden) closeModal();
    onTabKeys(e);
  });
  const modal = $("auth-modal");
  if (modal) modal.addEventListener("click", function (e) { if (e.target && e.target.getAttribute("data-close") === "true") closeModal(); });
  if ($("auth-close")) $("auth-close").addEventListener("click", closeModal);
  if ($("auth-guest")) $("auth-guest").addEventListener("click", continueAsGuest);
  if ($("choice-guest")) $("choice-guest").addEventListener("click", continueAsGuest);
  if ($("auth-google")) $("auth-google").addEventListener("click", doGoogle);
  if ($("choice-google")) $("choice-google").addEventListener("click", doGoogle);
  function hookEmailForm(formId, inputId) {
    const ef = $(formId);
    if (!ef) return;
    ef.addEventListener("submit", function (e) {
      e.preventDefault();
      const email = (($(inputId) && $(inputId).value) || "").trim();
      if (!email) { setText(statusEl(), "Enter a valid email address."); return; }
      doEmailLink(email);
    });
  }
  hookEmailForm("auth-email-form", "auth-email");
  hookEmailForm("choice-email-form", "choice-email");
  if ($("save-route-btn")) $("save-route-btn").addEventListener("click", quickSaveRoute);
  if ($("save-passengers-btn")) $("save-passengers-btn").addEventListener("click", quickSavePassengers);
  const pp = $("panel-profile");
  if (pp) { pp.addEventListener("click", onProfileClick); pp.addEventListener("submit", onProfileSubmit); }
  window.addEventListener("hashchange", function () { if (currentUser) showTab(landingTab()); });
  window.__sureseatAuthReady = true;
}

function hookForm() {
  function attach() {
    const api = formApi();
    if (!api) return;
    // Remember the phone number used on a booking (silent; never blocks the booking).
    api.onRequestSent = function (data) {
      if (!currentUser) return;
      bookings = null; // a new request was just saved: reload the history next time Profile opens
      if (!data || !data.phone || profile.phone === data.phone) return;
      saveDetails(profile.displayName, String(data.phone).slice(0, 20)).then(function () {
        renderQuickPicks();
      }).catch(function () { /* ignore */ });
    };
  }
  if (formApi()) attach(); else document.addEventListener("sureseat-form-ready", attach, { once: true });
}

/* ---------- auth state ---------- */
async function onUser(user) {
  const wasSignedIn = Boolean(currentUser);
  currentUser = user;
  editing = null;
  if (!user) {
    profile = { displayName: "", phone: "" };
    passengers = []; routes = []; bookings = null; bookingsError = "";
    renderAuthSlot();
    renderQuickPicks();
    showTab("book");
    // After a sign-out, stay on the booking form for the rest of this session (Sign in remains in the nav).
    if (wasSignedIn) {
      setGuestChosen();
      // Don't leave a signed-in confirmation hanging after sign-out.
      if (window.SureSeatForm && typeof window.SureSeatForm.startNewBooking === "function") {
        window.SureSeatForm.startNewBooking();
      }
    }
    if (guestChosen()) enterSite();
    else showChoice();
    syncFormDone();
    window.__sureseatGateReady = true;
    return;
  }
  try { await loadAccount(user); }
  catch (err) {
    profile = { displayName: String(user.displayName || ""), phone: "" };
    passengers = []; routes = [];
  }
  renderAuthSlot();
  renderQuickPicks();
  closeModal();
  enterSite();
  showTab(landingTab());
  if (justSignedIn) { justSignedIn = false; if (landingTab() !== "profile") scrollToBook(); }
  syncFormDone();
  window.__sureseatGateReady = true;
}

bindUi();
hookForm();
renderAuthSlot();
renderQuickPicks();

getRedirectResult(auth).catch(function (err) { showChoice(); modalError(err); });

completeEmailLink().then(function (state) {
  if (state === "need-email") {
    showChoice("Enter the email address this login link was sent to, then tap Finish sign-in.");
    setFinishMode(true);
  } else if (state === "done") {
    justSignedIn = true;
  }
}).catch(function (err) {
  showChoice();
  modalError(err);
}).then(function () {
  onAuthStateChanged(auth, function (user) { onUser(user); });
});
