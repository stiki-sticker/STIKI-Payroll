// STIKI Payroll - Firebase Authentication
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut,
  sendPasswordResetEmail, sendEmailVerification, reload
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

window.stikiAuth = {
  auth, onAuthStateChanged, signInWithEmailAndPassword, signOut,
  sendPasswordResetEmail, sendEmailVerification, reload
};

const API_URL = "https://script.google.com/macros/s/AKfycbyL5ocUIUwu3XK2qrzTLIaPMjZozDVheTtaq8bzMVPBROPHtX7Nn0Sh45kSXeuWe1U/exec";
const form = document.getElementById("login-form");
const emailInput = document.getElementById("email");
const passwordInput = document.getElementById("password");
const signInButton = document.getElementById("sign-in-button");
const forgotButton = document.getElementById("forgot-password");
const message = document.getElementById("auth-message");

function showMessage(text, type = "") {
  if (!message) return;
  message.textContent = text;
  message.className = "auth-message" + (type ? " " + type : "");
  message.hidden = false;
}
function friendlyAuthError(error) {
  const code = error && error.code;
  const messages = {
    "auth/invalid-email": "Please enter a valid email address.",
    "auth/invalid-credential": "The email or password is incorrect.",
    "auth/user-disabled": "This account is disabled. Please contact STIKI HR.",
    "auth/too-many-requests": "Too many attempts. Please wait and try again later.",
    "auth/network-request-failed": "Network error. Check your internet connection.",
    "auth/email-already-in-use": "This email address is already registered.",
    "auth/weak-password": "The password does not meet the required length."
  };
  return messages[code] || "We couldn't complete that request. Please try again or contact STIKI HR.";
}

async function callPayrollApi(payload) {
  const response = await fetch(API_URL, {
    method: "POST",
    redirect: "follow",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(payload),
    cache: "no-store"
  });
  if (!response.ok) throw new Error("Payroll service returned HTTP " + response.status);
  const result = await response.json();
  if (!result || result.ok !== true) {
    const error = new Error(result && result.error ? result.error : "Payroll authorization failed.");
    error.apiError = true;
    throw error;
  }
  return result;
}

async function authenticateWithPayroll(firebaseUser) {
  const idToken = await firebaseUser.getIdToken();
  try {
    return await callPayrollApi({ action: "firebaseLogin", idToken });
  } catch (error) {
    // The backend remains the authority: its one-time bootstrap independently
    // verifies the Firebase UID, email, verification state, and bootstrap flag.
    if (
      error.apiError &&
      error.message === "STIKI account authorization is unavailable." &&
      firebaseUser.uid === "cCm1y7MWQZS4mD7I5McOlmdpfNG2"
    ) {
      return await callPayrollApi({ action: "developerBootstrap", idToken });
    }
    throw error;
  }
}

if (form) {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const email = emailInput.value.trim();
    const password = passwordInput.value;
    if (!email || !password) return showMessage("Enter your email address and password.", "error");
    if (password.length < 6 || password.length > 12) {
      return showMessage("Your password must be 6 to 12 characters.", "error");
    }
    signInButton.disabled = true;
    signInButton.textContent = "Signing in…";
    message.hidden = true;
    try {
      const credential = await signInWithEmailAndPassword(auth, email, password);
      await reload(credential.user);
      if (!credential.user.emailVerified) {
        await sendEmailVerification(credential.user);
        await signOut(auth);
        showMessage("Your email is not verified yet. We've sent a verification link. Check your inbox and spam folder, then return here to sign in.", "success");
        return;
      }

      const payrollSession = await authenticateWithPayroll(credential.user);
      sessionStorage.setItem("stiki.session.token", payrollSession.token);
      sessionStorage.setItem("stiki.session.expiresAt", payrollSession.expiresAt);
      sessionStorage.setItem("stiki.session.user", JSON.stringify(payrollSession.user || {}));

      const displayName = payrollSession.user && payrollSession.user.role
        ? payrollSession.user.role
        : "authorized user";
      showMessage("STIKI access granted. Signed in as " + displayName + ". Your session is active for this browser tab. The dashboard is not yet connected.", "success");
    } catch (error) {
      if (error.code) {
        showMessage(friendlyAuthError(error), "error");
        console.warn("STIKI sign-in:", error.code || error.message);
      } else {
        showMessage(error.message || "Payroll authorization could not be completed. Please try again or contact the administrator.", "error");
        console.warn("STIKI Payroll authorization:", error);
      }
      await signOut(auth).catch(() => {});
    } finally {
      signInButton.disabled = false;
      signInButton.textContent = "Sign in";
    }
  });
}

if (forgotButton) {
  forgotButton.addEventListener("click", async () => {
    const email = emailInput.value.trim();
    if (!email) return showMessage("Enter your email address first, then select Forgot password.", "error");
    forgotButton.disabled = true;
    try {
      await sendPasswordResetEmail(auth, email);
      showMessage("If an account exists for that address, a password-reset email has been sent. Check your inbox and spam folder.", "success");
    } catch (error) {
      showMessage(friendlyAuthError(error), "error");
      console.warn("STIKI password reset:", error.code || error.message);
    } finally {
      forgotButton.disabled = false;
    }
  });
}

async function checkBackend() {
  const status = document.getElementById("system-status");
  const detail = document.getElementById("system-detail");
  const dot = document.getElementById("status-dot");
  if (!status || !detail || !dot) return;
  try {
    const response = await fetch(API_URL, { method: "GET", redirect: "follow", cache: "no-store" });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const result = await response.json();
    if (result.ok !== true || result.status !== "online") throw new Error("Unexpected health response");
    status.textContent = "Backend online";
    detail.textContent = result.databaseConfigured ? "Google Sheets database configured" : "Database configuration needed";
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
  console.info("STIKI Firebase auth state:", user ? "signed in" : "signed out");
});
checkBackend();
