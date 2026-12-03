/* SureSeat visitor analytics.
   Wired to firebaseConfig.measurementId. The Firebase Analytics SDK is loaded
   lazily, and only when that id is a real G- value and we are not on emulators.
   index.html only — do not include on admin.html.
   Events never include names, phones, emails or message text. */
import { app, firebaseConfig, usingEmulator } from "./fb.js";

const MEASUREMENT_ID = String((firebaseConfig && firebaseConfig.measurementId) || "").trim();

const events = (window.__sureseatAnalyticsEvents = window.__sureseatAnalyticsEvents || []);
const pending = (window.__sureseatAnalyticsQueue = window.__sureseatAnalyticsQueue || []);

function allowedParams(params) {
  const out = {};
  if (!params || typeof params !== "object") return out;
  if (params.from) out.from = String(params.from).slice(0, 80);
  if (params.to) out.to = String(params.to).slice(0, 80);
  if (params.source) out.source = String(params.source).slice(0, 40);
  return out;
}

function record(name, params) {
  const clean = allowedParams(params);
  events.push({ name: String(name || ""), params: clean });
  return clean;
}

function canInit() {
  return /^G-[A-Z0-9]+$/i.test(MEASUREMENT_ID) && !usingEmulator;
}

let analyticsInst = null;
let logEventFn = null;
let loading = null;

async function ensure() {
  if (analyticsInst) return analyticsInst;
  if (!canInit()) return null;
  if (!loading) {
    loading = import("https://www.gstatic.com/firebasejs/13.4.0/firebase-analytics.js")
      .then(function (mod) {
        return mod.isSupported().then(function (ok) {
          if (!ok) return null;
          analyticsInst = mod.getAnalytics(app);
          logEventFn = mod.logEvent;
          return analyticsInst;
        });
      })
      .catch(function () {
        return null;
      });
  }
  return loading;
}

function track(name, params) {
  if (!name) return;
  const clean = record(name, params);
  if (!canInit()) return;
  ensure().then(function (inst) {
    if (inst && logEventFn) logEventFn(inst, name, clean);
  });
}

window.SureSeatAnalytics = {
  track: track,
  measurementId: MEASUREMENT_ID,
  enabled: canInit()
};
window.__sureseatAnalytics = window.SureSeatAnalytics;

pending.splice(0).forEach(function (item) {
  const name = item && (item.name || item[0]);
  const params = (item && (item.params || item[1])) || {};
  if (name) track(name, params);
});

// Auto page_view is emitted by the Firebase Analytics SDK once getAnalytics runs.
// Kick that off in the background when a measurementId is present — do not block first paint.
if (canInit()) {
  setTimeout(function () { ensure(); }, 0);
}
