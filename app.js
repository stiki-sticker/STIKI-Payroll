// STIKI Payroll - Firebase Authentication foundation.
// Firebase web config is public application configuration, not a server secret.
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  sendPasswordResetEmail
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";

const firebaseConfig = {
  apiKey: "AIzaSyB9hhxwRPF7XTdIlcWxts32lBs13d8lYXs",
  authDomain: "stiki-payroll.firebaseapp.com",
  projectId: "stiki-payroll",
  storageBucket: "stiki-payroll.firebasestorage.app",
  messagingSenderId: "328093724383",
  appId: "1:328093724383:web:772bf447e82cd97bac036a",
  measurementId: "G-S02967647P"
};

const firebaseApp = initializeApp(firebaseConfig);
const auth = getAuth(firebaseApp);

// Expose only the client auth operations needed by the upcoming login UI.
// Do not use client-side role checks to authorize payroll data.
window.stikiAuth = {
  auth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  sendPasswordResetEmail
};

// Keep the existing Apps Script health check.
const API_URL = "https://script.google.com/macros/s/AKfycbyL5ocUIUwu3XK2qrzTLIaPMjZozDVheTtaq8bzMVPBROPHtX7Nn0Sh45kSXeuWe1U/exec";

async function checkBackend() {
  const status = document.getElementById("system-status");
  const detail = document.getElementById("system-detail");
  const dot = document.getElementById("status-dot");
  if (!status || !detail || !dot) return;

  try {
    const response = await fetch(API_URL, {
      method: "GET",
      redirect: "follow",
      cache: "no-store"
    });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const result = await response.json();
    if (result.ok !== true || result.status !== "online") {
      throw new Error("Unexpected health response");
    }
    status.textContent = "Backend online";
    detail.textContent = result.databaseConfigured
      ? "Google Sheets database configured"
      : "Database configuration needed";
    dot.classList.add("online");
  } catch (error) {
    status.textContent = "Backend check unavailable";
    detail.textContent = "Browser connection or CORS needs verification";
    dot.classList.add("offline");
    console.warn("STIKI Payroll backend health check:", error);
  }
}

if ("serviceWorker" in navigator && location.protocol === "https:") {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./service-worker.js").catch(console.warn);
  });
}

onAuthStateChanged(auth, (user) => {
  // Login UI and backend token verification will be added in the next steps.
  console.info("STIKI Firebase auth state:", user ? "signed in" : "signed out");
});

checkBackend();
