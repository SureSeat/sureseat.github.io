/* SureSeat — saves every booking request to Firestore before the WhatsApp hand-off.
   Works for guests and signed-in customers. app.js treats any failure as non-fatal. */
import { auth, db } from "./fb.js";
import { addDoc, collection, serverTimestamp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise(function (_, reject) {
    setTimeout(function () { reject(new Error("timeout")); }, ms);
  })]);
}

async function save(record) {
  // Wait briefly for the stored session to load so a signed-in customer's booking carries their uid.
  try { await withTimeout(auth.authStateReady(), 1500); } catch (e) { /* treat as guest */ }
  const user = auth.currentUser;
  const docData = Object.assign({}, record, {
    uid: user ? user.uid : null,
    source: user ? "web-customer" : "web-guest",
    createdAt: serverTimestamp()
  });
  const ref = await addDoc(collection(db, "bookings"), docData);
  return ref.id;
}

window.SureSeatBookings = { save: save };
document.dispatchEvent(new CustomEvent("sureseat-bookings-ready"));
