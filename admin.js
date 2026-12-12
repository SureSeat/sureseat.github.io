/* SureSeat — admin console. Access is enforced by Firestore rules (admins/ allow-list + hard-coded owner);
   this page only decides what to show. Spark plan: no Cloud Functions, reads are on demand (Refresh). */
import { auth, db, OWNER_EMAIL, friendlyError, signInGoogle, sendLoginLink, completeEmailLink, doSignOut } from "./fb.js";
import { getRedirectResult, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
  collection, deleteDoc, doc, getDoc, getDocs, limit, orderBy, query,
  serverTimestamp, setDoc, writeBatch
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

const LOAD_LIMIT = 500;
// Sign the admin out after this much inactivity. The warning is always one minute before
// (14 minutes when this is 15). Tests may shorten window.__ADMIN_IDLE_MS; in that case
// the warning still fires halfway through so the window is observable.
const IDLE_MS = 15 * 60 * 1000;
function idleLimitMs() {
  const override = Number(window.__ADMIN_IDLE_MS);
  return override > 0 ? override : IDLE_MS;
}
function idleWarnMs() {
  const limit = idleLimitMs();
  if (limit > 2 * 60 * 1000) return limit - 60 * 1000;
  return Math.floor(limit / 2);
}
window.__ADMIN_IDLE_DEFAULT_MS = IDLE_MS;
const $ = function (id) { return document.getElementById(id); };
function esc(s) {
  return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function setText(el, t) { if (el) el.textContent = t || ""; }

let myEmail = "";
let rows = [];            // [{id, ...booking, fin, edit?}]
let byId = {};
let staff = [];
let busy = false;
const armed = {};

/* ---------- formatting ---------- */
function pad(n) { return String(n).padStart(2, "0"); }
function ymd(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
function created(r) { return r.createdAt && r.createdAt.toDate ? r.createdAt.toDate() : null; }
function fmtCreated(r) {
  const d = created(r);
  return d ? d.toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "—";
}
function fmtDay(iso) {
  const p = String(iso || "").split("-").map(Number);
  if (p.length !== 3 || !p[0]) return iso || "";
  return new Date(p[0], p[1] - 1, p[2]).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}
function numStr(v) { return typeof v === "number" ? String(v) : ""; }
function money(n) { return "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 }); }

/* ---------- edit model ---------- */
function baseEdit(r) {
  return {
    done: r.bookingDone === true,
    totalFare: numStr(r.totalFare),
    totalDistance: numStr(r.totalDistance),
    busOperator: r.busOperator || "",
    busStart: r.busStart || "",
    busEnd: r.busEnd || "",
    commissionPct: numStr(r.fin && r.fin.commissionPct),
    remarks: r.fin && typeof r.fin.remarks === "string" ? r.fin.remarks : ""
  };
}
function parseNum(s) {
  const t = String(s == null ? "" : s).trim();
  if (t === "") return null;
  const n = Number(t);
  return isFinite(n) ? n : NaN;
}
/** Net fare = total fare − total fare × commission% / 100 (blank commission counts as 0). */
function calcNet(e) {
  const tf = parseNum(e.totalFare);
  if (tf === null || isNaN(tf)) return null;
  let c = parseNum(e.commissionPct);
  if (c === null || isNaN(c)) c = 0;
  return Math.round((tf - tf * c / 100) * 100) / 100;
}
function netText(e) { const n = calcNet(e); return n === null ? "" : n.toFixed(2); }

const OVERDUE_MS = 60 * 60 * 1000;
/** Not booked, and requested more than an hour ago. */
function isOverdue(r, e) {
  if ((e && e.done) || (!e && r.bookingDone === true)) return false;
  const d = created(r);
  return Boolean(d && (Date.now() - d.getTime() > OVERDUE_MS));
}

/* ---------- loading ---------- */
async function loadBookings() {
  setText($("a-error"), "");
  setText($("summary"), "Loading…");
  try {
    const res = await Promise.all([
      getDocs(query(collection(db, "bookings"), orderBy("createdAt", "desc"), limit(LOAD_LIMIT))),
      getDocs(query(collection(db, "bookingFinance"), limit(LOAD_LIMIT)))
    ]);
    const fin = {};
    res[1].docs.forEach(function (d) { fin[d.id] = d.data(); });
    const keep = {};
    rows.forEach(function (r) { if (r.edit) keep[r.id] = r.edit; });
    rows = res[0].docs.map(function (d) {
      const r = Object.assign({ id: d.id }, d.data());
      r.fin = fin[d.id] || null;
      if (keep[d.id]) r.edit = keep[d.id];
      return r;
    });
    byId = {};
    rows.forEach(function (r) { byId[r.id] = r; });
    render();
  } catch (err) {
    rows = []; byId = {};
    render();
    setText($("a-error"), "Couldn’t load bookings: " + friendlyError(err));
  }
}

/* ---------- filtering ---------- */
function filtered() {
  const q = $("f-search").value.trim().toLowerCase();
  const qDigits = q.replace(/\D/g, "");
  const status = $("f-status").value;
  const dateField = $("f-datefield").value;
  const from = $("f-from").value, to = $("f-to").value;
  return rows.filter(function (r) {
    const done = r.bookingDone === true;
    if (status === "done" && !done) return false;
    if (status === "pending" && done) return false;
    if (status === "overdue" && !isOverdue(r, r.edit || baseEdit(r))) return false;
    if (from || to) {
      let day = "";
      if (dateField === "travel") day = r.date || "";
      else { const d = created(r); day = d ? ymd(d) : ""; }
      if (!day) return false;
      if (from && day < from) return false;
      if (to && day > to) return false;
    }
    if (q) {
      const remarks = ((r.edit && r.edit.remarks) || (r.fin && r.fin.remarks) || "");
      const hay = [(r.passengers || []).join(" "), r.from, r.boarding, r.to, r.drop, r.phone, r.busType, r.operator, r.id, r.busOperator, remarks].join(" ").toLowerCase();
      const phoneDigits = String(r.phone || "").replace(/\D/g, "");
      if (hay.indexOf(q) === -1 && !(qDigits.length >= 3 && phoneDigits.indexOf(qDigits) !== -1)) return false;
    }
    return true;
  });
}

/* ---------- rendering ---------- */
function rowHtml(r) {
  const e = r.edit || baseEdit(r);
  const dirty = Boolean(r.edit);
  const phoneDigits = String(r.phone || "").replace(/\D/g, "");
  const names = (r.passengers || []).map(function (p) { return "<span>" + esc(p) + "</span>"; }).join("");
  const sourceTag = r.source === "web-customer" ? '<span class="tag tag-cust">Signed-in</span>' : '<span class="tag tag-guest">Guest</span>';
  const prefs = (r.prefs || []).join(", ");
  const overdue = isOverdue(r, e);
  const remarkVal = e.remarks || "";
  return '<tr data-id="' + esc(r.id) + '" class="' + (dirty ? "is-dirty " : "") + (e.done ? "is-done " : "") + (overdue ? "is-overdue" : "") + '">' +
    '<td data-label="Requested"><div class="cell-stack"><b>' + esc(fmtCreated(r)) + '</b>' + sourceTag +
      '<span class="badge-overdue">Overdue</span>' +
      '<span class="muted">' + esc(r.id) + '</span></div></td>' +
    '<td data-label="Customer"><div class="cell-stack">' + names +
      '<a href="tel:+' + esc(phoneDigits) + '">' + esc(r.phone) + '</a>' +
      '<a class="muted" href="https://wa.me/' + esc(phoneDigits) + '" target="_blank" rel="noopener">WhatsApp</a></div></td>' +
    '<td data-label="Route"><div class="cell-stack"><b>' + esc(r.from) + ' → ' + esc(r.to) + '</b>' +
      '<span class="muted">' + esc(r.boarding) + ' → ' + esc(r.drop) + '</span></div></td>' +
    '<td data-label="Trip"><div class="cell-stack"><b>' + esc(fmtDay(r.date)) + '</b><span>' + esc(r.time) + ' · ' + esc(r.busType) + '</span>' +
      '<span class="muted">' + esc(r.pax) + ' seat' + (r.pax > 1 ? "s" : "") + (prefs ? " · " + esc(prefs) : "") + (r.operator && r.operator !== "Any" ? " · wants " + esc(r.operator) : "") + '</span></div></td>' +
    '<td data-label="Fare estimate">' + (r.fareEstimate ? esc(r.fareEstimate) : '<span class="muted">—</span>') + '</td>' +
    '<td class="td-edit" data-label="Booking done"><select data-f="done" aria-label="Booking done"><option value="no"' + (e.done ? "" : " selected") + '>No</option><option value="yes"' + (e.done ? " selected" : "") + '>Yes</option></select></td>' +
    '<td class="td-edit" data-label="Total fare (₹)"><input data-f="totalFare" type="number" min="0" max="1000000" step="0.01" inputmode="decimal" aria-label="Total fare" value="' + esc(e.totalFare) + '"></td>' +
    '<td class="td-edit" data-label="Total distance (km)"><input data-f="totalDistance" type="number" min="0" max="10000" step="0.1" inputmode="decimal" aria-label="Total distance in km" value="' + esc(e.totalDistance) + '"></td>' +
    '<td class="td-edit" data-label="Bus operator"><input data-f="busOperator" type="text" maxlength="80" aria-label="Bus operator name" value="' + esc(e.busOperator) + '"></td>' +
    '<td class="td-edit" data-label="Bus start time"><input data-f="busStart" type="datetime-local" aria-label="Bus start time" value="' + esc(e.busStart) + '"></td>' +
    '<td class="td-edit" data-label="Bus end time"><input data-f="busEnd" type="datetime-local" aria-label="Bus end time" value="' + esc(e.busEnd) + '"></td>' +
    '<td class="td-edit" data-label="Commission %"><input data-f="commissionPct" type="number" min="0" max="100" step="0.01" inputmode="decimal" aria-label="Commission percent" value="' + esc(e.commissionPct) + '"></td>' +
    '<td class="td-edit" data-label="Net fare (₹)"><input class="net" data-net type="text" readonly tabindex="-1" aria-label="Net fare (calculated)" value="' + esc(netText(e)) + '"></td>' +
    '<td class="td-edit td-remarks" data-label="Remarks"><textarea data-f="remarks" maxlength="500" rows="3" aria-label="Remarks (staff only, not visible to the customer)" placeholder="' +
      (overdue ? "Add a remark explaining why this is still not booked…" : "Staff notes (not visible to the customer)") + '">' + esc(remarkVal) + '</textarea>' +
      '<span class="remarks-meta">' + (overdue ? '<span class="badge-overdue">Overdue</span>' : '') +
      '<span class="remarks-count">' + remarkVal.length + '/500</span>' +
      '<span class="remarks-prompt"' + (overdue && !String(remarkVal).trim() ? "" : " hidden") + '>Over an hour old and not booked — please add a remark.</span></span></td>' +
    '<td data-label=""><div class="row-actions"><button type="button" class="row-save" data-act="save"' + (dirty ? "" : " disabled") + '>Save</button>' +
      '<button type="button" class="row-del" data-act="del">Delete</button><span class="row-msg" role="status"></span></div></td>' +
  '</tr>';
}

function render() {
  const list = filtered();
  const body = $("bk-body");
  body.innerHTML = list.length ? list.map(rowHtml).join("") : '<tr><td class="bk-empty" colspan="15">' + (rows.length ? "No bookings match these filters." : "No booking requests yet.") + '</td></tr>';
  let done = 0, overdue = 0, fare = 0, net = 0;
  list.forEach(function (r) {
    if (r.bookingDone === true) done++;
    if (isOverdue(r, r.edit || baseEdit(r))) overdue++;
    if (typeof r.totalFare === "number") fare += r.totalFare;
    if (r.fin && typeof r.fin.netFare === "number") net += r.fin.netFare;
  });
  $("summary").innerHTML = "Showing <strong>" + list.length + "</strong> of " + rows.length + " loaded (newest first, max " + LOAD_LIMIT + ") · Booked: <strong>" + done +
    "</strong> · Overdue: <strong class='sum-overdue'>" + overdue + "</strong> · Total fare: <strong>" + money(fare) + "</strong> · Net fare: <strong>" + money(net) + "</strong>";
}

/* ---------- row editing ---------- */
function onRowInput(e) {
  const el = e.target.closest("[data-f]");
  if (!el) return;
  const tr = el.closest("tr");
  const r = byId[tr.getAttribute("data-id")];
  if (!r) return;
  r.edit = r.edit || baseEdit(r);
  const f = el.getAttribute("data-f");
  r.edit[f] = f === "done" ? el.value === "yes" : el.value;
  tr.classList.add("is-dirty");
  tr.classList.toggle("is-done", r.edit.done);
  const overdue = isOverdue(r, r.edit);
  tr.classList.toggle("is-overdue", overdue);
  const count = tr.querySelector(".remarks-count");
  if (count) count.textContent = String(r.edit.remarks || "").length + "/500";
  const prompt = tr.querySelector(".remarks-prompt");
  if (prompt) prompt.hidden = !(overdue && !String(r.edit.remarks || "").trim());
  tr.querySelector("[data-act=save]").disabled = false;
  tr.querySelector("[data-net]").value = netText(r.edit);
  setRowMsg(tr, "", "");
}
function setRowMsg(tr, msg, cls) {
  const m = tr.querySelector(".row-msg");
  if (!m) return;
  m.textContent = msg;
  m.className = "row-msg" + (cls ? " " + cls : "");
}

function validateEdit(e) {
  const tf = parseNum(e.totalFare), td = parseNum(e.totalDistance), c = parseNum(e.commissionPct);
  if (isNaN(tf) || (tf !== null && (tf < 0 || tf > 1000000))) return "Total fare must be a number from 0 to 10,00,000.";
  if (isNaN(td) || (td !== null && (td < 0 || td > 10000))) return "Distance must be a number from 0 to 10,000 km.";
  if (isNaN(c) || (c !== null && (c < 0 || c > 100))) return "Commission must be between 0 and 100.";
  if (String(e.busOperator).length > 80) return "Bus operator name is too long.";
  if (String(e.remarks || "").length > 500) return "Remarks must be 500 characters or fewer.";
  return "";
}

async function saveRow(tr) {
  const r = byId[tr.getAttribute("data-id")];
  if (!r || !r.edit) return;
  const e = r.edit;
  const problem = validateEdit(e);
  if (problem) { setRowMsg(tr, problem, "err"); return; }
  const remarks = String(e.remarks || "").slice(0, 500);
  if (isOverdue(r, e) && !e.done && !remarks.trim()) {
    setRowMsg(tr, "This request is overdue. Add a remark explaining the issue, then save.", "err");
    const box = tr.querySelector("[data-f=remarks]");
    if (box) box.focus();
    return;
  }
  const totalFare = parseNum(e.totalFare);
  const totalDistance = parseNum(e.totalDistance);
  const commissionPct = parseNum(e.commissionPct);
  const netFare = calcNet(e);
  const by = (auth.currentUser && auth.currentUser.email || "").toLowerCase();
  const btn = tr.querySelector("[data-act=save]");
  btn.disabled = true;
  setRowMsg(tr, "Saving…", "");
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, "bookings", r.id), {
      bookingDone: e.done, totalFare: totalFare, totalDistance: totalDistance,
      busOperator: String(e.busOperator).trim(), busStart: e.busStart || "", busEnd: e.busEnd || "",
      adminUpdatedAt: serverTimestamp(), adminUpdatedBy: by
    });
    batch.set(doc(db, "bookingFinance", r.id), {
      totalFare: totalFare, commissionPct: commissionPct, netFare: netFare,
      remarks: remarks,
      updatedAt: serverTimestamp(), updatedBy: by
    });
    await batch.commit();
    r.bookingDone = e.done; r.totalFare = totalFare; r.totalDistance = totalDistance;
    r.busOperator = String(e.busOperator).trim(); r.busStart = e.busStart || ""; r.busEnd = e.busEnd || "";
    r.fin = { totalFare: totalFare, commissionPct: commissionPct, netFare: netFare, remarks: remarks };
    delete r.edit;
    tr.classList.remove("is-dirty");
    tr.classList.toggle("is-done", r.bookingDone === true);
    tr.classList.toggle("is-overdue", isOverdue(r));
    setRowMsg(tr, "Saved ✓", "ok");
    btn.disabled = true;
    renderSummaryOnly();
  } catch (err) {
    btn.disabled = false;
    setRowMsg(tr, friendlyError(err), "err");
  }
}
function renderSummaryOnly() {
  const keepScroll = window.scrollY;
  const msgs = {};
  document.querySelectorAll("#bk-body tr[data-id]").forEach(function (tr) { msgs[tr.getAttribute("data-id")] = tr.querySelector(".row-msg").outerHTML; });
  render();
  document.querySelectorAll("#bk-body tr[data-id]").forEach(function (tr) {
    const id = tr.getAttribute("data-id");
    if (msgs[id]) tr.querySelector(".row-msg").outerHTML = msgs[id];
  });
  window.scrollTo(0, keepScroll);
}

async function deleteRow(tr, btn) {
  const id = tr.getAttribute("data-id");
  if (!armed[id]) {
    btn.textContent = "Tap again";
    armed[id] = window.setTimeout(function () { delete armed[id]; if (btn.isConnected) btn.textContent = "Delete"; }, 3500);
    return;
  }
  window.clearTimeout(armed[id]); delete armed[id];
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, "bookings", id));
    batch.delete(doc(db, "bookingFinance", id));
    await batch.commit();
    rows = rows.filter(function (r) { return r.id !== id; });
    delete byId[id];
    render();
  } catch (err) { setRowMsg(tr, friendlyError(err), "err"); }
}

function onRowClick(e) {
  const b = e.target.closest("button[data-act]");
  if (!b) return;
  const tr = b.closest("tr");
  if (b.getAttribute("data-act") === "save") saveRow(tr);
  else if (b.getAttribute("data-act") === "del") deleteRow(tr, b);
}

/* ---------- CSV ---------- */
function csvCell(v) {
  let s = String(v == null ? "" : v);
  // Customers type some of these fields: stop spreadsheet formulas (=, +, -, @) from running.
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}
function exportCsv() {
  const list = filtered();
  const head = ["Booking ID", "Requested at", "Source", "Customer UID", "Passengers", "Phone", "From", "Boarding", "To", "Drop", "Travel date", "Time preference",
    "Bus type", "Preferred operator", "Seats", "Seat preference", "Fare estimate", "Booking done", "Total fare (INR)", "Total distance (km)", "Bus operator",
    "Bus start time", "Bus end time", "Commission %", "Net fare (INR)", "Remarks"];
  const lines = [head.map(csvCell).join(",")];
  list.forEach(function (r) {
    const d = created(r);
    const e = r.edit || baseEdit(r);
    lines.push([
      r.id, d ? ymd(d) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()) : "", r.source, r.uid || "", (r.passengers || []).join("; "), r.phone,
      r.from, r.boarding, r.to, r.drop, r.date, r.time, r.busType, r.operator, r.pax, (r.prefs || []).join("; "), r.fareEstimate,
      e.done ? "Yes" : "No", e.totalFare, e.totalDistance, e.busOperator, e.busStart, e.busEnd, e.commissionPct, netText(e), e.remarks
    ].map(csvCell).join(","));
  });
  const blob = new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "sureseat-bookings-" + ymd(new Date()) + ".csv";
  document.body.appendChild(a);
  a.click();
  window.setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

/* ---------- staff admins ---------- */
async function loadStaff() {
  setText($("staff-error"), "");
  try {
    const snap = await getDocs(collection(db, "admins"));
    staff = snap.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); })
      .filter(function (s) { return s.id !== OWNER_EMAIL; })
      .sort(function (a, b) { return a.id.localeCompare(b.id); });
  } catch (err) { staff = []; setText($("staff-error"), "Couldn’t load staff: " + friendlyError(err)); }
  renderStaff();
}
function renderStaff() {
  const owner = '<li class="pf-item"><div><strong>' + esc(OWNER_EMAIL) + '</strong><span>Owner · always an admin</span></div><span class="badge badge-ok">Owner</span></li>';
  const rest = staff.map(function (s) {
    const when = s.createdAt && s.createdAt.toDate ? s.createdAt.toDate().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "";
    return '<li class="pf-item"><div><strong>' + esc(s.id) + '</strong><span>Added by ' + esc(s.addedBy || "?") + (when ? " · " + esc(when) : "") + '</span></div>' +
      '<div class="pf-actions"><button type="button" class="pf-link pf-danger" data-rm-staff="' + esc(s.id) + '" aria-label="Remove ' + esc(s.id) + '">Remove</button></div></li>';
  }).join("");
  $("staff-list").innerHTML = owner + rest;
}
async function addStaff(e) {
  e.preventDefault();
  const email = $("staff-email").value.trim().toLowerCase();
  setText($("staff-error"), "");
  if (!/^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/.test(email) || email.length > 120) { setText($("staff-error"), "Enter a valid email address."); return; }
  if (email === OWNER_EMAIL || staff.some(function (s) { return s.id === email; })) { setText($("staff-error"), "That email is already an admin."); return; }
  try {
    await setDoc(doc(db, "admins", email), { email: email, addedBy: myEmail, createdAt: serverTimestamp() });
    $("staff-email").value = "";
    await loadStaff();
  } catch (err) { setText($("staff-error"), "Couldn’t add admin: " + friendlyError(err)); }
}
async function onStaffClick(e) {
  const b = e.target.closest("[data-rm-staff]");
  if (!b) return;
  const id = b.getAttribute("data-rm-staff");
  if (!armed["s" + id]) {
    b.textContent = "Tap again to remove";
    armed["s" + id] = window.setTimeout(function () { delete armed["s" + id]; if (b.isConnected) b.textContent = "Remove"; }, 3500);
    return;
  }
  window.clearTimeout(armed["s" + id]); delete armed["s" + id];
  try { await deleteDoc(doc(db, "admins", id)); await loadStaff(); }
  catch (err) { setText($("staff-error"), "Couldn’t remove: " + friendlyError(err)); }
}

/* ---------- route insights ---------- */
function insightKey(from, to) {
  function slug(s) {
    return String(s || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "");
  }
  return slug(from) + "__" + slug(to);
}
function clockVal(v) { return v && /^\d{2}:\d{2}/.test(v) ? v.slice(0, 5) : ""; }
function readWindow(startId, endId) {
  const start = clockVal($(startId) && $(startId).value);
  const end = clockVal($(endId) && $(endId).value);
  if (!start && !end) return null;
  if (!start || !end) return { start: start, end: end, incomplete: true };
  return { start: start, end: end };
}
function setWindow(startId, endId, win) {
  if ($(startId)) $(startId).value = win && win.start ? clockVal(win.start) : "";
  if ($(endId)) $(endId).value = win && win.end ? clockVal(win.end) : "";
}
function numOrNull(id) {
  const n = parseNum($(id) && $(id).value);
  if (n === null) return null;
  return n;
}
function requireNum(id, label, errs) {
  const n = numOrNull(id);
  if (n === null || isNaN(n)) { errs.push("Enter " + label + "."); return null; }
  return n;
}
function addRangeRow(data) {
  const row = document.createElement("div");
  row.className = "insight-range-row";
  row.innerHTML =
    '<div class="field"><label>Type</label><input class="ins-rt" type="text" maxlength="80" placeholder="AC Sleeper"></div>' +
    '<div class="field"><label>Min ₹</label><input class="ins-rmin" type="number" min="0" step="1"></div>' +
    '<div class="field"><label>Max ₹</label><input class="ins-rmax" type="number" min="0" step="1"></div>' +
    '<div class="field"><label>Typical min</label><input class="ins-rtmin" type="number" min="0" step="1"></div>' +
    '<div class="field"><label>Typical max</label><input class="ins-rtmax" type="number" min="0" step="1"></div>' +
    '<button type="button" class="btn btn-ghost ins-rdel">Remove</button>';
  if (data) {
    row.querySelector(".ins-rt").value = data.type || "";
    if (data.min != null) row.querySelector(".ins-rmin").value = data.min;
    if (data.max != null) row.querySelector(".ins-rmax").value = data.max;
    if (data.typicalMin != null) row.querySelector(".ins-rtmin").value = data.typicalMin;
    if (data.typicalMax != null) row.querySelector(".ins-rtmax").value = data.typicalMax;
  }
  row.querySelector(".ins-rdel").addEventListener("click", function () { row.remove(); });
  $("ins-ranges").appendChild(row);
}
function resetInsightForm() {
  $("insight-form").reset();
  $("ins-id").value = "";
  $("insight-form-title").textContent = "New insight";
  $("ins-ranges").innerHTML = "";
  addRangeRow();
  setText($("insight-error"), "");
}
function openInsightForm(data) {
  resetInsightForm();
  $("insight-form").hidden = false;
  if (!data) {
    $("insight-form-title").textContent = "New insight";
    return;
  }
  $("insight-form-title").textContent = "Edit insight";
  $("ins-id").value = data.id || insightKey(data.from, data.to);
  $("ins-from").value = data.from || "";
  $("ins-to").value = data.to || "";
  setWindow("ins-nd-start", "ins-nd-end", data.nightDepart);
  setWindow("ins-na-start", "ins-na-end", data.nightArrive);
  setWindow("ins-dd-start", "ins-dd-end", data.dayDepart);
  setWindow("ins-da-start", "ins-da-end", data.dayArrive);
  const dur = data.durationRange || {};
  $("ins-dur-min").value = dur.min != null ? dur.min : "";
  $("ins-dur-max").value = dur.max != null ? dur.max : "";
  $("ins-dur-tmin").value = dur.typicalMin != null ? dur.typicalMin : "";
  $("ins-dur-tmax").value = dur.typicalMax != null ? dur.typicalMax : "";
  const ov = data.overallFare || {};
  $("ins-fare-min").value = ov.min != null ? ov.min : "";
  $("ins-fare-max").value = ov.max != null ? ov.max : "";
  $("ins-fare-tmin").value = ov.typicalMin != null ? ov.typicalMin : "";
  $("ins-fare-tmax").value = ov.typicalMax != null ? ov.typicalMax : "";
  $("ins-buses").value = data.busesApprox != null ? data.busesApprox : "";
  $("ins-ops").value = data.operatorsApprox != null ? data.operatorsApprox : "";
  $("ins-sampled").value = data.sampledOn || "";
  $("ins-ranges").innerHTML = "";
  const ranges = data.fareRanges && data.fareRanges.length ? data.fareRanges : [{}];
  ranges.forEach(addRangeRow);
}
function collectInsight() {
  const errs = [];
  const from = ($("ins-from").value || "").trim();
  const to = ($("ins-to").value || "").trim();
  if (from.length < 2) errs.push("Enter a From city.");
  if (to.length < 2) errs.push("Enter a To city.");
  const nightDepart = readWindow("ins-nd-start", "ins-nd-end");
  const nightArrive = readWindow("ins-na-start", "ins-na-end");
  if (!nightDepart || nightDepart.incomplete) errs.push("Enter a complete night departure window.");
  if (!nightArrive || nightArrive.incomplete) errs.push("Enter a complete night arrival window.");
  const dayDepart = readWindow("ins-dd-start", "ins-dd-end");
  const dayArrive = readWindow("ins-da-start", "ins-da-end");
  if (dayDepart && dayDepart.incomplete) errs.push("Day departure needs both start and end, or leave both blank.");
  if (dayArrive && dayArrive.incomplete) errs.push("Day arrival needs both start and end, or leave both blank.");
  const durMin = requireNum("ins-dur-min", "duration min", errs);
  const durMax = requireNum("ins-dur-max", "duration max", errs);
  if (durMin != null && durMax != null && durMin > durMax) errs.push("Duration min must be less than or equal to max.");
  const durTmin = numOrNull("ins-dur-tmin");
  const durTmax = numOrNull("ins-dur-tmax");
  if ((durTmin != null) !== (durTmax != null)) errs.push("Enter both typical duration values, or neither.");
  if (durTmin != null && durTmax != null && durTmin > durTmax) errs.push("Typical duration min must be less than or equal to max.");
  const fareMin = requireNum("ins-fare-min", "overall fare min", errs);
  const fareMax = requireNum("ins-fare-max", "overall fare max", errs);
  const fareTmin = requireNum("ins-fare-tmin", "typical fare min", errs);
  const fareTmax = requireNum("ins-fare-tmax", "typical fare max", errs);
  if (fareMin != null && fareMax != null && fareMin > fareMax) errs.push("Overall fare min must be less than or equal to max.");
  if (fareTmin != null && fareTmax != null && fareTmin > fareTmax) errs.push("Typical fare min must be less than or equal to max.");
  if (fareMin != null && fareTmin != null && fareTmin < fareMin) errs.push("Typical fare min cannot be below the overall min.");
  if (fareMax != null && fareTmax != null && fareTmax > fareMax) errs.push("Typical fare max cannot be above the overall max.");
  const buses = requireNum("ins-buses", "buses approx", errs);
  const ops = requireNum("ins-ops", "operators approx", errs);
  const sampledOn = $("ins-sampled").value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sampledOn || "")) errs.push("Choose a sampled-on date.");
  const fareRanges = [];
  $("ins-ranges").querySelectorAll(".insight-range-row").forEach(function (row) {
    const type = row.querySelector(".ins-rt").value.trim();
    const min = parseNum(row.querySelector(".ins-rmin").value);
    const max = parseNum(row.querySelector(".ins-rmax").value);
    const tmin = parseNum(row.querySelector(".ins-rtmin").value);
    const tmax = parseNum(row.querySelector(".ins-rtmax").value);
    if (!type && min === null && max === null && tmin === null && tmax === null) return;
    if (!type || min === null || isNaN(min) || max === null || isNaN(max)) {
      errs.push("Each fare type needs a name, min and max.");
      return;
    }
    if (min > max) errs.push(type + ": min must be less than or equal to max.");
    const item = { type: type, min: min, max: max };
    if (tmin !== null || tmax !== null) {
      if (tmin === null || tmax === null || isNaN(tmin) || isNaN(tmax)) errs.push(type + ": enter both typical fares, or neither.");
      else if (tmin > tmax) errs.push(type + ": typical min must be less than or equal to max.");
      else { item.typicalMin = tmin; item.typicalMax = tmax; }
    }
    fareRanges.push(item);
  });
  if (!fareRanges.length) errs.push("Add at least one fare type.");
  if (errs.length) return { error: errs[0] };
  const id = ($("ins-id").value && $("ins-from").value && insightKey($("ins-id").value, "") === $("ins-id").value)
    ? $("ins-id").value
    : insightKey(from, to);
  // If from/to changed on edit, use the new key.
  const data = {
    from: from,
    to: to,
    nightDepart: { start: nightDepart.start, end: nightDepart.end },
    nightArrive: { start: nightArrive.start, end: nightArrive.end },
    durationRange: { min: durMin, max: durMax },
    fareRanges: fareRanges,
    overallFare: { min: fareMin, max: fareMax, typicalMin: fareTmin, typicalMax: fareTmax },
    operatorsApprox: Math.round(ops),
    busesApprox: Math.round(buses),
    sampledOn: sampledOn,
    updatedAt: serverTimestamp(),
    updatedBy: myEmail
  };
  if (durTmin != null && durTmax != null) {
    data.durationRange.typicalMin = durTmin;
    data.durationRange.typicalMax = durTmax;
  }
  if (dayDepart) data.dayDepart = { start: dayDepart.start, end: dayDepart.end };
  if (dayArrive) data.dayArrive = { start: dayArrive.start, end: dayArrive.end };
  return { id: insightKey(from, to), data: data, previousId: $("ins-id").value || "" };
}
let insightDocs = [];
async function loadInsights() {
  setText($("insight-error"), "");
  try {
    const snap = await getDocs(collection(db, "routeInsights"));
    insightDocs = snap.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
    insightDocs.sort(function (a, b) { return String(a.from + a.to).localeCompare(String(b.from + b.to)); });
    renderInsights();
  } catch (err) {
    setText($("insight-error"), "Couldn’t load insights: " + friendlyError(err));
  }
}
function renderInsights() {
  const list = $("insights-list");
  const empty = $("insights-empty");
  list.innerHTML = "";
  if (!insightDocs.length) {
    if (empty) empty.hidden = false;
    return;
  }
  if (empty) empty.hidden = true;
  insightDocs.forEach(function (d) {
    const li = document.createElement("li");
    const ov = d.overallFare || {};
    const fare = (ov.min != null && ov.max != null) ? ("₹" + ov.min + "–₹" + ov.max) : "";
    li.innerHTML =
      "<div><strong></strong><div class=\"insight-meta\"></div></div>" +
      "<div class=\"insight-actions\">" +
      "<button type=\"button\" class=\"btn btn-ghost\" data-edit-insight></button>" +
      "<button type=\"button\" class=\"btn btn-ghost\" data-del-insight></button></div>";
    li.querySelector("strong").textContent = (d.from || "—") + " → " + (d.to || "—");
    li.querySelector(".insight-meta").textContent = [fare, d.sampledOn ? ("sampled " + d.sampledOn) : ""].filter(Boolean).join(" · ");
    const ed = li.querySelector("[data-edit-insight]");
    ed.textContent = "Edit";
    ed.setAttribute("data-edit-insight", d.id);
    const del = li.querySelector("[data-del-insight]");
    del.textContent = "Delete";
    del.setAttribute("data-del-insight", d.id);
    list.appendChild(li);
  });
}
async function onInsightSave(e) {
  e.preventDefault();
  const collected = collectInsight();
  if (collected.error) { setText($("insight-error"), collected.error); return; }
  setText($("insight-error"), "");
  try {
    await setDoc(doc(db, "routeInsights", collected.id), collected.data);
    if (collected.previousId && collected.previousId !== collected.id) {
      try { await deleteDoc(doc(db, "routeInsights", collected.previousId)); } catch (err) { /* keep the new doc */ }
    }
    $("insight-form").hidden = true;
    await loadInsights();
  } catch (err) {
    setText($("insight-error"), "Couldn’t save: " + friendlyError(err));
  }
}
async function onInsightListClick(e) {
  const edit = e.target.closest("[data-edit-insight]");
  if (edit) {
    const id = edit.getAttribute("data-edit-insight");
    const d = insightDocs.filter(function (x) { return x.id === id; })[0];
    if (d) {
      openInsightForm(d);
      $("insight-form").scrollIntoView({ block: "nearest" });
    }
    return;
  }
  const del = e.target.closest("[data-del-insight]");
  if (!del) return;
  const id = del.getAttribute("data-del-insight");
  if (!armed["ri" + id]) {
    del.textContent = "Tap again to delete";
    armed["ri" + id] = window.setTimeout(function () { delete armed["ri" + id]; if (del.isConnected) del.textContent = "Delete"; }, 3500);
    return;
  }
  window.clearTimeout(armed["ri" + id]); delete armed["ri" + id];
  try { await deleteDoc(doc(db, "routeInsights", id)); await loadInsights(); }
  catch (err) { setText($("insight-error"), "Couldn’t delete: " + friendlyError(err)); }
}
function bindInsights() {
  if (!$("insight-form")) return;
  $("insight-new").addEventListener("click", function () { openInsightForm(null); });
  $("insight-cancel").addEventListener("click", function () { $("insight-form").hidden = true; setText($("insight-error"), ""); });
  $("insight-form").addEventListener("submit", onInsightSave);
  $("ins-add-range").addEventListener("click", function () { addRangeRow(); });
  $("insights-list").addEventListener("click", onInsightListClick);
}

/* ---------- promo codes (promoCodes/{CODE}) ---------- */
let promoDocs = [];
function promoToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
function promoExpired(d) { return typeof d.expiry === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.expiry) && d.expiry < promoToday(); }
function promoDiscount(d) {
  return d.type === "percent" ? String(Number(d.value)) + "% off" : "\u20b9" + Number(d.value).toLocaleString("en-IN") + " off";
}
async function loadPromos() {
  setText($("promo-error"), "");
  try {
    const snap = await getDocs(collection(db, "promoCodes"));
    promoDocs = snap.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
    promoDocs.sort(function (a, b) { return a.id.localeCompare(b.id); });
  } catch (err) { promoDocs = []; setText($("promo-error"), "Couldn’t load promo codes: " + friendlyError(err)); }
  renderPromos();
}
function renderPromos() {
  const list = $("promo-list");
  if (!list) return;
  list.innerHTML = "";
  $("promo-empty").hidden = promoDocs.length > 0;
  promoDocs.forEach(function (d) {
    const li = document.createElement("li");
    if (d.active !== true) li.classList.add("is-off");
    const exp = promoExpired(d);
    const state = d.active !== true ? '<span class="promo-state off">Disabled</span>'
      : (exp ? '<span class="promo-state exp">Expired</span>' : '<span class="promo-state on">Active</span>');
    const expiry = d.expiry ? ("Expires " + fmtDay(d.expiry)) : "No expiry";
    li.innerHTML =
      '<div><span class="promo-code"></span>' + state + '<div class="promo-meta"></div></div>' +
      '<div class="promo-actions">' +
      '<button type="button" class="btn btn-ghost" data-toggle-promo></button>' +
      '<button type="button" class="btn btn-ghost" data-del-promo>Delete</button></div>';
    li.querySelector(".promo-code").textContent = d.id;
    li.querySelector(".promo-meta").textContent = promoDiscount(d) + " · " + expiry;
    const tg = li.querySelector("[data-toggle-promo]");
    tg.textContent = d.active === true ? "Disable" : "Enable";
    tg.setAttribute("data-toggle-promo", d.id);
    li.querySelector("[data-del-promo]").setAttribute("data-del-promo", d.id);
    list.appendChild(li);
  });
}
async function addPromo(e) {
  e.preventDefault();
  const code = $("promo-new-code").value.trim().toUpperCase().replace(/\s+/g, "");
  const type = $("promo-new-type").value === "percent" ? "percent" : "flat";
  const value = Number($("promo-new-value").value);
  const expiry = $("promo-new-expiry").value || "";
  setText($("promo-error"), ""); setText($("promo-status"), "");
  if (!/^[A-Z0-9][A-Z0-9_-]{1,23}$/.test(code)) { setText($("promo-error"), "Code must be 2–24 letters, numbers, - or _ (e.g. PROMO75)."); return; }
  if (!(value > 0) || (type === "flat" && value > 100000) || (type === "percent" && value > 100)) {
    setText($("promo-error"), type === "percent" ? "Enter a percentage between 1 and 100." : "Enter a discount amount in rupees."); return;
  }
  if (expiry && !/^\d{4}-\d{2}-\d{2}$/.test(expiry)) { setText($("promo-error"), "Enter a valid expiry date."); return; }
  if (promoDocs.some(function (d) { return d.id === code; })) { setText($("promo-error"), code + " already exists. Enable it or delete it from the list."); return; }
  try {
    await setDoc(doc(db, "promoCodes", code), {
      code: code, type: type, value: Math.round(value * 100) / 100, active: true, expiry: expiry,
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: myEmail
    });
    $("promo-form").reset();
    setText($("promo-status"), code + " added.");
    await loadPromos();
  } catch (err) { setText($("promo-error"), "Couldn’t add code: " + friendlyError(err)); }
}
async function onPromoListClick(e) {
  const tg = e.target.closest("[data-toggle-promo]");
  if (tg) {
    const id = tg.getAttribute("data-toggle-promo");
    const d = promoDocs.filter(function (x) { return x.id === id; })[0];
    if (!d) return;
    tg.disabled = true;
    try {
      await setDoc(doc(db, "promoCodes", id), {
        code: id,
        type: d.type === "percent" ? "percent" : "flat",
        value: Number(d.value),
        active: d.active !== true,
        expiry: typeof d.expiry === "string" ? d.expiry : "",
        createdAt: d.createdAt || serverTimestamp(),
        updatedAt: serverTimestamp(),
        updatedBy: myEmail
      });
    } catch (err) { setText($("promo-error"), "Couldn’t update: " + friendlyError(err)); }
    await loadPromos();
    return;
  }
  const del = e.target.closest("[data-del-promo]");
  if (!del) return;
  const id = del.getAttribute("data-del-promo");
  if (!armed["pc" + id]) {
    del.textContent = "Tap again to delete";
    armed["pc" + id] = window.setTimeout(function () { delete armed["pc" + id]; if (del.isConnected) del.textContent = "Delete"; }, 3500);
    return;
  }
  window.clearTimeout(armed["pc" + id]); delete armed["pc" + id];
  try { await deleteDoc(doc(db, "promoCodes", id)); await loadPromos(); }
  catch (err) { setText($("promo-error"), "Couldn’t delete: " + friendlyError(err)); }
}
function bindPromos() {
  if (!$("promo-form")) return;
  $("promo-form").addEventListener("submit", addPromo);
  $("promo-list").addEventListener("click", onPromoListClick);
}

/* ---------- tabs ---------- */
function showTab(name) {
  ["bookings", "insights", "promos", "staff"].forEach(function (t) {
    const p = $("panel-" + t);
    if (p) p.hidden = t !== name;
  });
  document.querySelectorAll("[data-atab]").forEach(function (b) {
    const on = b.getAttribute("data-atab") === name;
    b.classList.toggle("is-active", on);
    b.setAttribute("aria-selected", on ? "true" : "false");
    b.tabIndex = on ? 0 : -1;
  });
  if (name === "staff") loadStaff();
  if (name === "insights") loadInsights();
  if (name === "promos") loadPromos();
}

/* ---------- idle timeout (single constant IDLE_MS; warning at 14/15) ---------- */
let lastActivity = Date.now();
let idleTick = null;
let idleArmed = false;
let signedOutIdle = false;

function hideIdleWarn() {
  const el = $("idle-warn");
  if (el) el.hidden = true;
}
function pokeIdle(explicit) {
  // Tests can set window.__adminIgnoreActivity so Playwright motion does not reset the timer.
  if (window.__adminIgnoreActivity && !explicit) return;
  lastActivity = Date.now();
  hideIdleWarn();
}
function stopIdle() {
  idleArmed = false;
  if (idleTick) { window.clearInterval(idleTick); idleTick = null; }
  hideIdleWarn();
}
function startIdle() {
  stopIdle();
  idleArmed = true;
  lastActivity = Date.now();
  idleTick = window.setInterval(tickIdle, 200);
}
function tickIdle() {
  if (!idleArmed) return;
  const elapsed = Date.now() - lastActivity;
  const limit = idleLimitMs();
  const warnAt = idleWarnMs();
  if (elapsed >= limit) {
    signedOutIdle = true;
    stopIdle();
    doSignOut();
    return;
  }
  if (elapsed >= warnAt) {
    const el = $("idle-warn");
    const text = $("idle-warn-text");
    const left = Math.max(1, Math.ceil((limit - elapsed) / 1000));
    if (text) {
      text.textContent = left >= 60
        ? "You’ll be signed out in 1 minute due to inactivity. Move the mouse or press a key to stay signed in."
        : "You’ll be signed out in " + left + " second" + (left === 1 ? "" : "s") + " due to inactivity.";
    }
    if (el) el.hidden = false;
  }
}
window.__adminPokeIdle = function () { pokeIdle(true); };
window.__adminStartIdle = startIdle;
["pointerdown", "keydown", "touchstart", "click", "scroll", "mousemove"].forEach(function (ev) {
  document.addEventListener(ev, function () { if (idleArmed) pokeIdle(); }, { passive: true });
});

/* ---------- gate ---------- */
function showGate(which) {
  $("gate").hidden = which !== "gate";
  $("denied").hidden = which !== "denied";
  $("console").hidden = which !== "console";
  $("admin-user").hidden = which === "gate";
}

async function checkAdmin(user) {
  const email = String(user.email || "").toLowerCase();
  if (!email || !user.emailVerified) return false;
  if (email === OWNER_EMAIL) return true;
  try { return (await getDoc(doc(db, "admins", email))).exists(); }
  catch (e) { return false; }
}

async function onUser(user) {
  if (!user) {
    stopIdle();
    myEmail = ""; rows = []; byId = {};
    showGate("gate");
    if (signedOutIdle) {
      setText($("a-status"), "You were signed out after 15 minutes of inactivity.");
      signedOutIdle = false;
    }
    return;
  }
  myEmail = String(user.email || "").toLowerCase();
  setText($("admin-email"), myEmail);
  if (!(await checkAdmin(user))) {
    stopIdle();
    $("denied-msg").textContent = "Signed in as " + (myEmail || "an account without an email") + ". This account is not on the SureSeat admin list. Ask the owner to add your email.";
    showGate("denied");
    return;
  }
  showGate("console");
  startIdle();
  showTab("bookings");
  loadBookings();
}

async function gateGoogle() {
  if (busy) return;
  busy = true;
  setText($("a-status"), "Opening Google…");
  try { await signInGoogle(); setText($("a-status"), ""); }
  catch (err) { setText($("a-status"), friendlyError(err)); }
  finally { busy = false; }
}
async function gateEmail(e) {
  e.preventDefault();
  if (busy) return;
  const form = $("a-email-form");
  const email = $("a-email").value.trim();
  if (!email) { setText($("a-status"), "Enter a valid email address."); return; }
  busy = true;
  try {
    if (form.dataset.mode === "finish") {
      setText($("a-status"), "Signing you in…");
      await completeEmailLink(email);
      form.dataset.mode = "";
    } else {
      setText($("a-status"), "Sending login link…");
      await sendLoginLink(email);
      setText($("a-status"), "Link sent to " + email + ". Open it on this device to finish signing in.");
    }
  } catch (err) { setText($("a-status"), friendlyError(err)); }
  finally { busy = false; }
}

function debounce(fn, ms) { let t; return function () { window.clearTimeout(t); t = window.setTimeout(fn, ms); }; }

function bind() {
  $("a-google").addEventListener("click", gateGoogle);
  $("a-email-form").addEventListener("submit", gateEmail);
  $("admin-signout").addEventListener("click", doSignOut);
  $("denied-signout").addEventListener("click", doSignOut);
  document.querySelectorAll("[data-atab]").forEach(function (b) { b.addEventListener("click", function () { showTab(b.getAttribute("data-atab")); }); });
  bindInsights();
  bindPromos();
  const body = $("bk-body");
  body.addEventListener("input", onRowInput);
  body.addEventListener("change", onRowInput);
  body.addEventListener("click", onRowClick);
  const rerender = debounce(render, 120);
  $("f-search").addEventListener("input", rerender);
  ["f-status", "f-datefield", "f-from", "f-to"].forEach(function (id) { $(id).addEventListener("change", render); });
  $("f-clear").addEventListener("click", function () {
    $("f-search").value = ""; $("f-status").value = ""; $("f-datefield").value = "created"; $("f-from").value = ""; $("f-to").value = ""; render();
  });
  $("f-refresh").addEventListener("click", loadBookings);
  $("f-csv").addEventListener("click", exportCsv);
  $("staff-form").addEventListener("submit", addStaff);
  $("staff-list").addEventListener("click", onStaffClick);
  if ($("idle-stay")) $("idle-stay").addEventListener("click", function () { pokeIdle(true); });
  window.__adminReady = true;
}

bind();
getRedirectResult(auth).catch(function (err) { setText($("a-status"), friendlyError(err)); });
completeEmailLink().then(function (state) {
  if (state === "need-email") {
    setText($("a-status"), "Enter the email address this login link was sent to, then tap Finish sign-in.");
    const f = $("a-email-form");
    f.dataset.mode = "finish";
    f.querySelector("button[type=submit]").textContent = "Finish sign-in";
  }
}).catch(function (err) { setText($("a-status"), friendlyError(err)); })
  .then(function () { onAuthStateChanged(auth, function (u) { onUser(u); }); });
