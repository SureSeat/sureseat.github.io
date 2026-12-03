/* SureSeat — shared Firebase setup (Spark plan: Auth + Firestore; Analytics only if measurementId is set).
   Imported by auth.js (customers), bookings.js (booking log) and admin.js (staff). */
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import {
  GoogleAuthProvider,
  connectAuthEmulator,
  getAuth,
  isSignInWithEmailLink,
  sendSignInLinkToEmail,
  signInWithEmailLink,
  signInWithPopup,
  signInWithRedirect,
  signOut
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
  connectFirestoreEmulator,
  getFirestore
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

export const firebaseConfig = {
  apiKey: "AIzaSyCFbzlZ6mCT166Oarjh8deSimylfMTP2Fs",
  authDomain: "sureseat-app.firebaseapp.com",
  projectId: "sureseat-app",
  storageBucket: "sureseat-app.firebasestorage.app",
  messagingSenderId: "632149416834",
  appId: "1:632149416834:web:3b65de149256f61aeb8d9b",
  // Linked Google Analytics (GA4). The SDK loads only in production, not on emulators.
  measurementId: "G-HTQG6EWM8V"
};

// The first admin. Rules hard-code the same address; this is only used to decide what the UI shows.
export const OWNER_EMAIL = "vishnukarippal000@gmail.com";
export const EMAIL_KEY = "sureseatEmailForSignIn";

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

// Local testing only: on localhost with the flag set, talk to the Firebase emulators, never to production.
export const usingEmulator = (function () {
  try {
    const local = location.hostname === "localhost" || location.hostname === "127.0.0.1";
    if (local && window.localStorage.getItem("sureseatEmulator") === "1") {
      connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
      connectFirestoreEmulator(db, "127.0.0.1", 8080);
      return true;
    }
  } catch (e) { /* ignore */ }
  return false;
})();

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

export function friendlyError(err) {
  const code = err && err.code;
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") return "Sign-in cancelled.";
  if (code === "auth/popup-blocked") return "The sign-in popup was blocked. Please allow popups, or try again.";
  if (code === "auth/unauthorized-domain") return "This domain is not authorised for sign-in yet.";
  if (code === "auth/invalid-email") return "Enter a valid email address.";
  if (code === "auth/invalid-action-code" || code === "auth/expired-action-code") return "That login link is invalid or has expired. Please request a new one.";
  if (code === "auth/missing-email") return "Enter the same email address the login link was sent to.";
  if (code === "auth/network-request-failed") return "Network problem. Check your connection and try again.";
  if (code === "permission-denied") return "Not allowed. Please sign in again.";
  if (code === "unavailable") return "Couldn’t reach the server. Please try again.";
  return "Something went wrong. Please try again.";
}

export async function signInGoogle() {
  try {
    return await signInWithPopup(auth, googleProvider);
  } catch (err) {
    if (err && err.code === "auth/popup-blocked") {
      await signInWithRedirect(auth, googleProvider);
      return null;
    }
    throw err;
  }
}

/** Sends the passwordless sign-in link; the link returns to the page it was requested from. */
export async function sendLoginLink(email) {
  const url = window.location.origin + window.location.pathname;
  await sendSignInLinkToEmail(auth, email, { url: url, handleCodeInApp: true });
  window.localStorage.setItem(EMAIL_KEY, email);
}

/** Returns "none" (not a login link), "done" (signed in) or "need-email" (opened on another device). */
export async function completeEmailLink(typedEmail) {
  if (!isSignInWithEmailLink(auth, window.location.href)) return "none";
  const email = typedEmail || window.localStorage.getItem(EMAIL_KEY) || "";
  if (!email) return "need-email";
  await signInWithEmailLink(auth, email, window.location.href);
  window.localStorage.removeItem(EMAIL_KEY);
  try {
    const url = new URL(window.location.href);
    window.history.replaceState({}, document.title, url.pathname + (url.hash || ""));
  } catch (e) { /* ignore */ }
  return "done";
}

export function doSignOut() { return signOut(auth); }
