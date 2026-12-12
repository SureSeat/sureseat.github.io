/* SureSeat — promo codes (Firestore collection promoCodes/{CODE}, CODE = uppercase).
   Customers may read (get) only active codes; rules hide disabled codes and block listing.
   app.js uses window.SureSeatPromo. If this module fails to load, bookings still work without a code. */
import { db } from "./fb.js";
import { doc, getDocFromServer } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

export function normaliseCode(raw) {
  return String(raw || "").trim().toUpperCase().replace(/\s+/g, "");
}

export function todayIST() {
  // en-CA gives YYYY-MM-DD
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

export function isExpired(expiry) {
  return typeof expiry === "string" && /^\d{4}-\d{2}-\d{2}$/.test(expiry) && expiry < todayIST();
}

export function discountText(p) {
  if (!p) return "";
  if (p.type === "percent") return String(Number(p.value)) + "% off";
  return "\u20b9" + Number(p.value).toLocaleString("en-IN") + " off";
}

function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise(function (_, reject) {
    setTimeout(function () { reject(new Error("timeout")); }, ms);
  })]);
}

/** Returns { status: "ok", code, type, value, expiry } | { status: "invalid" | "expired" | "error", code } */
async function check(raw) {
  const code = normaliseCode(raw);
  if (!/^[A-Z0-9][A-Z0-9_-]{1,23}$/.test(code)) return { status: "invalid", code: code };
  let snap;
  try {
    const ref = doc(db, "promoCodes", code);
    try { snap = await withTimeout(getDocFromServer(ref), 6000); }
    catch (err) {
        // No offline-cache fallback: a cached copy could still show a code that was disabled since.
      if (err && err.code === "permission-denied") throw err;
      return { status: "error", code: code };
    }
  } catch (err) {
    // Rules deny reading disabled codes, so permission-denied means "not usable".
    if (err && err.code === "permission-denied") return { status: "invalid", code: code };
    return { status: "error", code: code };
  }
  if (!snap.exists()) return { status: "invalid", code: code };
  const d = snap.data() || {};
  if (d.active !== true) return { status: "invalid", code: code };
  const type = d.type === "percent" ? "percent" : "flat";
  const value = Number(d.value);
  if (!(value > 0) || (type === "percent" && value > 100)) return { status: "invalid", code: code };
  if (isExpired(d.expiry)) return { status: "expired", code: code };
  return { status: "ok", code: code, type: type, value: value, expiry: d.expiry || "" };
}

window.SureSeatPromo = { check: check, normalise: normaliseCode, discountText: discountText };
document.dispatchEvent(new CustomEvent("sureseat-promo-ready"));
