/* SureSeat — live route insights from Firestore, falling back to data/routeInsights.json in app.js. */
import { db } from "./fb.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

function insightKey(from, to) {
  function slug(s) {
    return String(s || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "");
  }
  if (!from || !to) return "";
  return slug(from) + "__" + slug(to);
}

const pending = new Set();

async function refresh(from, to) {
  const id = insightKey(from, to);
  if (!id || pending.has(id)) return;
  pending.add(id);
  try {
    const snap = await getDoc(doc(db, "routeInsights", id));
    if (snap.exists() && window.SureSeatForm && typeof window.SureSeatForm.applyInsight === "function") {
      const data = snap.data();
      data.id = id;
      window.SureSeatForm.applyInsight(id, data);
    }
  } catch (err) {
    /* Keep the static fallback already loaded by app.js. */
  } finally {
    pending.delete(id);
  }
}

window.SureSeatInsights = window.SureSeatInsights || {};
window.SureSeatInsights.key = insightKey;
window.SureSeatInsights.refresh = refresh;
window.SureSeatInsights.onShown = function (id) {
  if (!id) return;
  const parts = String(id).split("__");
  if (parts.length !== 2) return;
  /* refresh() slugs its arguments, so passing the id parts is enough when they are already slugs. */
  refresh(parts[0], parts[1]);
};
