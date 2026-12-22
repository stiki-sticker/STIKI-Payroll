// STIKI Payroll — Firebase authentication and role-aware dashboard shell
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
window.stikiAuth = { auth, onAuthStateChanged, signInWithEmailAndPassword, signOut, sendPasswordResetEmail, sendEmailVerification, reload };

const API_URL = "https://script.google.com/macros/s/AKfycbyL5ocUIUwu3XK2qrzTLIaPMjZozDVheTtaq8bzMVPBROPHtX7Nn0Sh45kSXeuWe1U/exec";
const $ = (id) => document.getElementById(id);
const form = $("login-form");
const emailInput = $("email");
const passwordInput = $("password");
const signInButton = $("sign-in-button");
const forgotButton = $("forgot-password");
const message = $("auth-message");
const loginView = $("login-view");
const dashboardView = $("dashboard-view");

function showMessage(text, type = "") {
  if (!message) return;
  message.textContent = text;
  message.className = "auth-message" + (type ? " " + type : "");
  message.hidden = false;
}
function friendlyAuthError(error) {
  const messages = {
    "auth/invalid-email": "Please enter a valid email address.",
    "auth/invalid-credential": "The email or password is incorrect.",
    "auth/user-disabled": "This account is disabled. Please contact STIKI HR.",
    "auth/too-many-requests": "Too many attempts. Please wait and try again later.",
    "auth/network-request-failed": "Network error. Check your internet connection.",
    "auth/email-already-in-use": "This email address is already registered.",
    "auth/weak-password": "The password does not meet the required length."
  };
  return messages[error?.code] || "We couldn't complete that request. Please try again or contact STIKI HR.";
}
async function callPayrollApi(payload) {
  const response = await fetch(API_URL, {
    method: "POST", redirect: "follow",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(payload), cache: "no-store"
  });
  if (!response.ok) throw new Error("Payroll service returned HTTP " + response.status);
  const result = await response.json();
  if (!result?.ok) {
    const error = new Error(result?.error || "Payroll authorization failed.");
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
    // The backend independently checks the one-time bootstrap allowlist.
    // Do not rely on a hard-coded Firebase UID in the browser.
    if (
      error.apiError &&
      error.message === "STIKI account authorization is unavailable."
    ) {
      return callPayrollApi({ action: "developerBootstrap", idToken });
    }
    throw error;
  }
}
async function validatePayrollSession(token) {
  return callPayrollApi({
    action: "validateSession",
    sessionToken: token
  });
}
function readSession() {
  try {
    return {
      token: sessionStorage.getItem("stiki.session.token"),
      expiresAt: sessionStorage.getItem("stiki.session.expiresAt"),
      user: JSON.parse(sessionStorage.getItem("stiki.session.user") || "null")
    };
  } catch {
    return { token: null, expiresAt: null, user: null };
  }
}
function saveSession(session) {
  sessionStorage.setItem("stiki.session.token", session.token);
  sessionStorage.setItem("stiki.session.expiresAt", session.expiresAt || "");
  sessionStorage.setItem("stiki.session.user", JSON.stringify(session.user || {}));
}
function clearSession() {
  ["stiki.session.token", "stiki.session.expiresAt", "stiki.session.user"].forEach(key => sessionStorage.removeItem(key));
}
function roleOf(user) {
  return String(user?.role || user?.Role || "").trim().toUpperCase();
}
function displayName(user, firebaseUser) {
  return user?.name || user?.fullName || user?.Full_Name || user?.employeeName ||
    user?.email || user?.Email || firebaseUser?.displayName || firebaseUser?.email || "STIKI user";
}
function initials(name) {
  return String(name).trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase() || "").join("") || "S";
}

const menuItems = [
  { id: "overview", label: "Overview", icon: "▦", group: "WORKSPACE", roles: ["DEVELOPER", "ADMIN", "EMPLOYEE"] },
  { id: "employees", label: "Employees", icon: "♙", group: "PEOPLE", roles: ["DEVELOPER", "ADMIN"] },
  { id: "attendance", label: "Attendance", icon: "◷", group: "PEOPLE", roles: ["DEVELOPER", "ADMIN", "EMPLOYEE"] },
  { id: "shifts", label: "Shifts & scheduling", icon: "▤", group: "PEOPLE", roles: ["DEVELOPER", "ADMIN", "EMPLOYEE"] },
  { id: "payroll", label: "Payroll", icon: "₱", group: "PAY & REPORTS", roles: ["DEVELOPER", "ADMIN"] },
  { id: "payslips", label: "My payslips", icon: "▧", group: "PAY & REPORTS", roles: ["EMPLOYEE"] },
  { id: "reports", label: "Reports & analytics", icon: "▥", group: "PAY & REPORTS", roles: ["DEVELOPER", "ADMIN"] },
  { id: "accounts", label: "User accounts", icon: "♧", group: "ADMINISTRATION", roles: ["DEVELOPER", "ADMIN"] },
  { id: "audit", label: "Audit logs", icon: "☷", group: "ADMINISTRATION", roles: ["DEVELOPER", "ADMIN"] },
  { id: "settings", label: "System settings", icon: "⚙", group: "ADMINISTRATION", roles: ["DEVELOPER", "ADMIN"] },
  { id: "profile", label: "My profile", icon: "◎", group: "PERSONAL", roles: ["DEVELOPER", "ADMIN", "EMPLOYEE"] }
];

const pageCopy = {
  overview: ["Overview", "Your STIKI workspace at a glance."],
  employees: ["Employees", "Manage employee records and team information."],
  attendance: ["Attendance", "Review attendance records and working hours."],
  shifts: ["Shifts & scheduling", "View schedules and organize shift coverage."],
  payroll: ["Payroll", "Manage payroll periods and pay processing."],
  payslips: ["My payslips", "View your personal pay statements."],
  reports: ["Reports & analytics", "Explore workforce and payroll summaries."],
  accounts: ["User accounts", "Manage access and account status."],
  audit: ["Audit logs", "Review recorded system activity."],
  settings: ["System settings", "Configure STIKI Payroll workspace settings."],
  profile: ["My profile", "View your personal account information."]
};

let activeUser = null;
let activeFirebaseUser = null;
let activePage = "overview";

function renderNavigation(role) {
  const nav = $("sidebar-nav");
  const visible = menuItems.filter(item => item.roles.includes(role));
  const groups = [...new Set(visible.map(item => item.group))];
  nav.innerHTML = groups.map(group => {
    const links = visible.filter(item => item.group === group).map(item =>
      '<button class="nav-link' + (item.id === activePage ? ' active' : '') +
      '" type="button" data-page="' + item.id + '"><span class="nav-icon" aria-hidden="true">' +
      item.icon + '</span><span>' + item.label + '</span></button>'
    ).join("");
    return '<div class="nav-group"><p class="nav-label">' + group + '</p>' + links + '</div>';
  }).join("");
}
async function renderAccountsPage() {
  const session = readSession();
  const role = roleOf(activeUser);
  const roleOptions = role === "DEVELOPER"
    ? '<option value="EMPLOYEE">Employee</option><option value="ADMIN">Administrator</option>'
    : '<option value="EMPLOYEE">Employee</option>';
  $("page-content").innerHTML =
    '<section class="content-card"><h2>Create user account</h2><p>Link an existing employee to a Firebase sign-in identity.</p>' +
    '<form id="create-account-form"><label for="account-employee-id">Employee ID</label>' +
    '<input id="account-employee-id" name="employeeId" required placeholder="Existing Employee ID">' +
    '<label for="account-role">Access role</label><select id="account-role">' + roleOptions + '</select>' +
    '<button class="primary-button" type="submit">Create account and send setup emails</button>' +
    '<p class="form-help">The employee must exist, be active, and have a valid email address.</p></form>' +
    '<p id="account-action-message" class="auth-message" role="status" hidden></p></section>' +
    '<section class="content-card"><div class="section-heading"><div><h2>Existing accounts</h2><p>Account access is enforced by the backend.</p></div>' +
    '<button class="secondary-button" id="refresh-accounts" type="button">Refresh</button></div><div id="accounts-list">Loading accounts…</div></section>';
  async function loadAccounts() {
    const list = $("accounts-list");
    list.textContent = "Loading accounts…";
    try {
      const result = await callPayrollApi({ action: "listUserAccounts", sessionToken: session.token });
      const accounts = Array.isArray(result.accounts) ? result.accounts : [];
      if (!accounts.length) { list.textContent = "No accounts are available for your access level."; return; }
      list.innerHTML = '<div class="account-list">' + accounts.map(account => {
        const status = String(account.status || "").toUpperCase();
        const active = status === "ACTIVE";
        const userId = escapeHtml(account.userId || "");
        const own = account.userId === activeUser?.userId;
        const actions = own ? "" :
          '<div class="account-actions"><button class="secondary-button" type="button" data-account-action="reset" data-user-id="' + userId + '">Send password reset</button>' +
          '<button class="secondary-button" type="button" data-account-action="status" data-status="' + (active ? "INACTIVE" : "ACTIVE") + '" data-user-id="' + userId + '">' + (active ? "Deactivate" : "Activate") + '</button></div>';
        return '<article class="account-row"><div class="account-main"><strong>' + escapeHtml(account.employeeId || "No employee ID") +
          '</strong><span>' + escapeHtml(account.role || "UNKNOWN") + ' · ' + escapeHtml(status || "UNKNOWN") +
          '</span><small>Created: ' + escapeHtml(account.createdAt || "—") + ' · Last login: ' + escapeHtml(account.lastLoginAt || "—") +
          '</small></div>' + actions + '</article>';
      }).join("") + '</div>';
    } catch (error) {
      list.innerHTML = '<p class="auth-message error">' + escapeHtml(error.message || "Could not load accounts.") + '</p>';
    }
  }
  $("create-account-form").addEventListener("submit", async event => {
    event.preventDefault();
    const button = event.currentTarget.querySelector('button[type="submit"]');
    const note = $("account-action-message");
    button.disabled = true;
    button.textContent = "Creating account…";
    note.hidden = true;
    try {
      const result = await callPayrollApi({
        action: "createUserAccount", sessionToken: session.token,
        employeeId: $("account-employee-id").value.trim(), role: $("account-role").value
      });
      note.textContent = "Account created. Firebase verification and password-setup emails were sent to " + result.email + ".";
      note.className = "auth-message success";
      note.hidden = false;
      event.currentTarget.reset();
      await loadAccounts();
    } catch (error) {
      note.textContent = error.message || "Account creation failed.";
      note.className = "auth-message error";
      note.hidden = false;
    } finally {
      button.disabled = false;
      button.textContent = "Create account and send setup emails";
    }
  });
  $("refresh-accounts").addEventListener("click", loadAccounts);
  await loadAccounts();
}

function renderPage(page) {
  const allowed = menuItems.find(item => item.id === page && item.roles.includes(roleOf(activeUser)));
  if (!allowed) page = "overview";
  activePage = page;
  const [heading, description] = pageCopy[page] || pageCopy.overview;
  $("page-title").textContent = heading;
  $("page-description").textContent = description;
  $("breadcrumb-current").textContent = heading;
  document.querySelectorAll(".nav-link").forEach(link => link.classList.toggle("active", link.dataset.page === page));
  const name = displayName(activeUser, activeFirebaseUser);
  const role = roleOf(activeUser);
  const employeeId = activeUser?.employeeId || activeUser?.Employee_ID || activeUser?.employee_id || "Not provided";
  const email = activeUser?.email || activeUser?.Email || activeFirebaseUser?.email || "Not provided";

  if (page === "overview") {
    $("page-content").innerHTML = `
      <section class="welcome-panel">
        <div><p class="eyebrow">YOUR WORKSPACE</p><h2>Welcome back, ${escapeHtml(name.split(" ")[0])}.</h2><p>Here’s your STIKI Payroll workspace. Choose a section from the menu to get started.</p></div>
        <div class="welcome-art" aria-hidden="true"><span>STIKI</span><b>WORK<br>TOGETHER</b></div>
      </section>
      <div class="section-heading"><div><h2>Quick access</h2><p>Open a workspace module</p></div></div>
      <section class="quick-grid">${menuItems.filter(item => item.roles.includes(role) && item.id !== "overview").slice(0, 6).map(item =>
        `<button class="quick-card" type="button" data-page="${item.id}"><span class="quick-icon">${item.icon}</span><strong>${item.label}</strong><small>Open section <span aria-hidden="true">↗</span></small></button>`
      ).join("")}</section>
      <section class="info-panel"><div class="info-symbol">i</div><div><strong>Workspace foundation</strong><p>Your sign-in and role authorization are connected. Individual modules will be activated as their backend workflows are implemented.</p></div></section>`;
  } else if (page === "profile") {
    $("page-content").innerHTML = `
      <section class="content-card profile-card"><div class="profile-avatar large">${escapeHtml(initials(name))}</div><div><p class="eyebrow">ACCOUNT DETAILS</p><h2>${escapeHtml(name)}</h2><span class="role-pill">${escapeHtml(role)}</span></div></section>
      <section class="content-card"><h3>Personal information</h3><div class="detail-grid"><div><small>Email address</small><strong>${escapeHtml(email)}</strong></div><div><small>Employee ID</small><strong>${escapeHtml(employeeId)}</strong></div><div><small>Access role</small><strong>${escapeHtml(role)}</strong></div><div><small>Session</small><strong>Active in this browser tab</strong></div></div></section>`;
  } else if (page === "accounts") {
    renderAccountsPage().catch(error => {
      $("page-content").innerHTML = '<section class="content-card"><p class="auth-message error">' + escapeHtml(error.message || "Unable to open User Accounts.") + '</p></section>';
    });
  } else { {
    $("page-content").innerHTML = `
      <section class="module-placeholder"><div class="module-placeholder-icon">${allowed.icon}</div><p class="eyebrow">STIKI WORKSPACE MODULE</p><h2>${escapeHtml(heading)}</h2><p>${escapeHtml(description)} The dashboard navigation and role visibility are ready; this module's data workflows will be connected in the next implementation phase.</p><span class="status-chip"><i></i> Module foundation</span></section>`;
  }
}
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}
function showDashboard(user, firebaseUser) {
  const role = roleOf(user);
  if (!["DEVELOPER", "ADMIN", "EMPLOYEE"].includes(role)) {
    clearSession();
    showMessage("Your STIKI account role is not recognized. Please contact the administrator.", "error");
    return;
  }
  activeUser = user;
  activeFirebaseUser = firebaseUser;
  loginView.hidden = true;
  dashboardView.hidden = false;
  const name = displayName(user, firebaseUser);
  $("sidebar-name").textContent = name;
  $("sidebar-role").textContent = role;
  $("profile-initials").textContent = initials(name);
  $("topbar-user-name").textContent = name;
  $("topbar-user-role").textContent = role;
  renderNavigation(role);
  renderPage("overview");
}
function showLogin() {
  dashboardView.hidden = true;
  loginView.hidden = false;
  activeUser = null;
  activeFirebaseUser = null;
}
$("sidebar-nav").addEventListener("click", event => {
  const button = event.target.closest("[data-page]");
  if (button) renderPage(button.dataset.page);
});
$("page-content").addEventListener("click", async event => {
  const pageButton = event.target.closest("[data-page]");
  if (pageButton) { renderPage(pageButton.dataset.page); return; }
  const button = event.target.closest("[data-account-action]");
  if (!button) return;
  const targetUserId = button.dataset.userId;
  if (!targetUserId) return;
  let payload;
  if (button.dataset.accountAction === "reset") {
    if (!confirm("Send a Firebase password-reset email and revoke this user's STIKI sessions?")) return;
    payload = { action: "resetUserPassword", targetUserId: targetUserId };
  } else if (button.dataset.accountAction === "status") {
    const status = button.dataset.status;
    if (!confirm((status === "ACTIVE" ? "Activate" : "Deactivate") + " this account?")) return;
    payload = { action: "setUserStatus", targetUserId: targetUserId, status: status };
  } else return;
  button.disabled = true;
  try {
    payload.sessionToken = readSession().token;
    await callPayrollApi(payload);
    await renderAccountsPage();
  } catch (error) {
    alert(error.message || "The account action could not be completed.");
    button.disabled = false;
  }
});
$("mobile-menu-button").addEventListener("click", () => $("app-shell").classList.toggle("sidebar-open"));
$("sidebar-scrim").addEventListener("click", () => $("app-shell").classList.remove("sidebar-open"));
$("sign-out-button").addEventListener("click", async () => {
  const session = readSession();

  try {
    if (session.token) {
      await callPayrollApi({
        action: "logout",
        sessionToken: session.token
      });
    }
  } catch (error) {
    // Always clear the local session, even if the network is unavailable.
    console.warn("STIKI backend logout:", error.message);
  } finally {
    clearSession();
    await signOut(auth).catch(error => console.warn("STIKI Firebase sign-out:", error));
    showLogin();
    $("app-shell").classList.remove("sidebar-open");
    showMessage("You have signed out of STIKI Payroll.", "success");
  }
});

if (form) {
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const email = emailInput.value.trim();
    const password = passwordInput.value;
    if (!email || !password) return showMessage("Enter your email address and password.", "error");
    if (password.length < 6 || password.length > 12) return showMessage("Your password must be 6 to 12 characters.", "error");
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
      saveSession(payrollSession);
      showDashboard(payrollSession.user || {}, credential.user);
    } catch (error) {
      showMessage(error.code ? friendlyAuthError(error) : (error.message || "Payroll authorization could not be completed. Please try again or contact the administrator."), "error");
      console.warn("STIKI Payroll sign-in:", error.code || error.message);
      await signOut(auth).catch(() => {});
    } finally {
      signInButton.disabled = false;
      signInButton.textContent = "Sign in";
    }
  });
}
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

async function checkBackend() {
  const status = $("system-status"), detail = $("system-detail"), dot = $("status-dot");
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
onAuthStateChanged(auth, async firebaseUser => {
  console.info("STIKI Firebase auth state:", firebaseUser ? "signed in" : "signed out");

  if (!firebaseUser) {
    clearSession();
    showLogin();
    return;
  }

  const session = readSession();

  if (!session.token) {
    showLogin();
    return;
  }

  try {
    const result = await validatePayrollSession(session.token);
    const verifiedUser = result.user;

    if (!verifiedUser || !verifiedUser.userId || !verifiedUser.role) {
      throw new Error("Backend returned an incomplete session identity.");
    }

    saveSession({
      token: session.token,
      expiresAt: session.expiresAt,
      user: verifiedUser
    });

    showDashboard(verifiedUser, firebaseUser);
  } catch (error) {
    console.warn("STIKI session validation failed:", error.message);
    clearSession();
    await signOut(auth).catch(signOutError =>
      console.warn("STIKI Firebase sign-out after invalid session:", signOutError)
    );
    showLogin();
    showMessage("Your STIKI session is no longer valid. Please sign in again.", "error");
  }
});
if ("serviceWorker" in navigator && location.protocol === "https:") {
  window.addEventListener("load", () => navigator.serviceWorker.register("./service-worker.js").catch(console.warn));
}
checkBackend();
