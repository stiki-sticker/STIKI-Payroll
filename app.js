// STIKI Payroll — STIKI User ID authentication and role-aware dashboard shell
// Firebase Authentication is performed server-side by Google Apps Script.
// The browser communicates only with the Cloudflare API gateway.
const API_URL = "https://stiki-payroll-random.stiki-admin.workers.dev/";
const $ = (id) => document.getElementById(id);
const form = $("login-form");
const userIdInput = $("user-id");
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

let loginProgressOverlay = null;
function setLoginProgress(text) {
  if (!loginProgressOverlay) {
    loginProgressOverlay = document.createElement("div");
    loginProgressOverlay.className = "login-progress-overlay";
    loginProgressOverlay.setAttribute("role", "status");
    loginProgressOverlay.setAttribute("aria-live", "polite");
    loginProgressOverlay.setAttribute("aria-atomic", "true");
    loginProgressOverlay.innerHTML =
      '<div class="login-progress-card">' +
        '<div class="login-progress-mark"><img src="./assets/stiki-logo.svg" alt=""></div>' +
        '<div class="login-progress-spinner" aria-hidden="true"></div>' +
        '<h2>STIKI Payroll</h2>' +
        '<p class="login-progress-message"></p>' +
        '<span class="login-progress-note">Please keep this window open</span>' +
      '</div>';
    document.body.appendChild(loginProgressOverlay);
    requestAnimationFrame(() => loginProgressOverlay?.classList.add("is-visible"));
  }
  const label = loginProgressOverlay.querySelector(".login-progress-message");
  if (label) label.textContent = text;
}
function clearLoginProgress() {
  if (!loginProgressOverlay) return;
  const overlay = loginProgressOverlay;
  loginProgressOverlay = null;
  overlay.classList.remove("is-visible");
  window.setTimeout(() => overlay.remove(), 180);
}
async function callPayrollApi(payload, actionPayload = {}) {
  if (typeof payload === "string") payload = { ...actionPayload, action: payload };
  const response = await fetch(API_URL, {
    method: "POST", redirect: "follow",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(payload), cache: "no-store"
  });
  const result = await response.json();
  if (!response.ok) {
    throw new Error(result?.error || "Payroll service returned HTTP " + response.status);
  }
  if (!result?.ok) {
    const error = new Error(result?.error || "Payroll authorization failed.");
    error.apiError = true;
    throw error;
  }
  return result;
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
function displayName(user) {
  return user?.name || user?.fullName || user?.Full_Name || user?.employeeName ||
    user?.userId || user?.employeeId || "STIKI user";
}
function initials(name) {
  return String(name).trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase() || "").join("") || "S";
}

const menuItems = [
  { id: "overview", label: "Overview", icon: "▦", group: "WORKSPACE", roles: ["DEVELOPER", "ADMIN", "EMPLOYEE"] },
  { id: "employees", label: "Employees", icon: "♙", group: "PEOPLE", roles: ["DEVELOPER", "ADMIN"] },
  { id: "attendance", label: "Attendance", icon: "◷", group: "PEOPLE", roles: ["DEVELOPER", "ADMIN", "EMPLOYEE"] },
  { id: "shifts", label: "Shifts & scheduling", icon: "▤", group: "PEOPLE", roles: ["DEVELOPER", "ADMIN", "EMPLOYEE"] },
  { id: "biometric-mapping", label: "Biometric Device Mapping", icon: "▣", group: "PEOPLE", roles: ["DEVELOPER", "ADMIN"] },
  { id: "deli-import", label: "Deli Attendance Import", icon: "⇧", group: "PEOPLE", roles: ["DEVELOPER", "ADMIN"] },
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
  "biometric-mapping": ["Biometric Device Mapping", "Link Deli biometric IDs to STIKI employee records."],
  "deli-import": ["Deli Attendance Import", "Preview and reconcile Deli biometric attendance reports before import."],
  payroll: ["Payroll", "Manage payroll periods and pay processing."],
  payslips: ["My payslips", "View your personal pay statements."],
  reports: ["Reports & analytics", "Explore workforce and payroll summaries."],
  accounts: ["User accounts", "Manage access and account status."],
  audit: ["Audit logs", "Review recorded system activity."],
  settings: ["System settings", "Configure STIKI Payroll workspace settings."],
  profile: ["My profile", "View your personal account information."]
};

let activeUser = null;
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
        const permissionToggle = role === "DEVELOPER" && account.role === "ADMIN"
          ? '<button class="secondary-button" type="button" data-account-action="permission" data-enabled="' + (account.canEditEmployees ? "false" : "true") + '" data-user-id="' + userId + '">' + (account.canEditEmployees ? "Revoke employee editing" : "Allow employee editing") + '</button>'
          : "";
        const actions = (own ? "" :
          '<div class="account-actions"><button class="secondary-button" type="button" data-account-action="reset" data-user-id="' + userId + '">Send password reset</button>' +
          '<button class="secondary-button" type="button" data-account-action="status" data-status="' + (active ? "INACTIVE" : "ACTIVE") + '" data-user-id="' + userId + '">' + (active ? "Deactivate" : "Activate") + '</button>' + permissionToggle + '</div>');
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


async function renderEmployeesPage() {
  const session = readSession();
  const container = $("page-content");
  container.innerHTML =
    '<section class="content-card employee-create-card" id="employee-create-section" hidden><div class="section-heading employee-create-heading"><div><h2>Employee onboarding</h2><p>Create an employee record and linked STIKI sign-in account.</p></div><button class="primary-button employee-add-toggle" id="toggle-employee-create" type="button" aria-expanded="false">＋ Add employee</button></div>' +
    '<div id="employee-create-panel" hidden><form id="employee-create-form" class="account-create-form">' +
    '<div class="detail-grid"><div><label for="employee-first-name">First name *</label><input id="employee-first-name" name="firstName" maxlength="100" required></div>' +
    '<div><label for="employee-middle-name">Middle name</label><input id="employee-middle-name" name="middleName" maxlength="100"></div>' +
    '<div><label for="employee-last-name">Last name *</label><input id="employee-last-name" name="lastName" maxlength="100" required></div>' +
    '<div><label for="employee-email">Email address *</label><input id="employee-email" name="email" type="email" maxlength="254" autocomplete="email" required></div>' +
    '<div><label for="employee-mobile">Mobile number</label><input id="employee-mobile" name="mobile" type="tel" maxlength="40"></div>' +
    '<div><label for="employee-department">Department *</label><select id="employee-department" name="departmentId" required><option value="">Loading departments…</option></select></div>' +
    '<div><label for="employee-position">Position *</label><select id="employee-position" name="positionId" required disabled><option value="">Select a department first</option></select></div>' +
    '<div><label for="employee-employment-type">Employment type *</label><select id="employee-employment-type" name="employmentType" required><option value="">Loading options…</option></select></div>' +
    '<div><label for="employee-hire-date">Hire date *</label><input id="employee-hire-date" name="hireDate" type="date" required></div>' +
    '<div><label for="employee-basic-salary">Basic salary (optional)</label><input id="employee-basic-salary" name="basicSalary" type="number" min="0" step="0.01" inputmode="decimal"></div></div>' +
    '<p class="form-help">Employee ID and STIKI User ID are generated automatically. The employee receives email verification and password-setup instructions. Their password is never stored in the payroll database.</p>' +
    '<div class="employee-form-actions"><button class="primary-button" id="create-employee-button" type="submit">Create employee and account</button><button class="secondary-button" id="cancel-employee-create" type="button">Cancel</button></div></form></div>' +
    '<p id="employee-create-message" class="auth-message" role="status" hidden></p></section>' +
    '<section class="content-card"><div class="section-heading"><div><h2>Employee directory</h2><p>Employee information from the STIKI database.</p></div>' +
    '<button class="secondary-button" id="refresh-employees" type="button">Refresh</button></div>' +
    '<p id="employees-message" class="auth-message" role="status" hidden></p><div id="employees-list">Loading employees…</div></section>';

  const form = $("employee-create-form");
  const departmentSelect = $("employee-department");
  const positionSelect = $("employee-position");
  const typeSelect = $("employee-employment-type");
  const createMessage = $("employee-create-message");
  const list = $("employees-list");
  const directoryMessage = $("employees-message");
  let positions = [];

  const createPanel = $("employee-create-panel");
  const toggleCreateButton = $("toggle-employee-create");
  function setCreatePanel(open) {
    createPanel.hidden = !open;
    toggleCreateButton.setAttribute("aria-expanded", String(open));
    toggleCreateButton.textContent = open ? "Close form" : "＋ Add employee";
    if (open) createPanel.scrollIntoView({behavior:"smooth",block:"start"});
  }
  toggleCreateButton.addEventListener("click", () => setCreatePanel(createPanel.hidden));
  $("cancel-employee-create").addEventListener("click", () => {
    form.reset();
    updatePositions();
    createMessage.hidden = true;
    setCreatePanel(false);
  });

  function updatePositions() {
    const departmentId = departmentSelect.value;
    const available = positions.filter(item => item.departmentId === departmentId);
    positionSelect.innerHTML = '<option value="">Select a position</option>' +
      available.map(item => '<option value="' + escapeHtml(item.positionId) + '">' +
        escapeHtml(item.positionTitle) + '</option>').join("");
    positionSelect.disabled = available.length === 0;
    if (!available.length && departmentId) {
      positionSelect.innerHTML = '<option value="">No active positions for this department</option>';
    }
  }

  async function loadFormOptions() {
    try {
      const result = await callPayrollApi({
        action: "getEmployeeFormOptions",
        sessionToken: session.token
      });
      const departments = Array.isArray(result.departments) ? result.departments : [];
      positions = Array.isArray(result.positions) ? result.positions : [];
      const employmentTypes = Array.isArray(result.employmentTypes) ? result.employmentTypes : [];
      window.__stikiEmployeeDepartments = departments;
      departmentSelect.innerHTML = '<option value="">Select a department</option>' +
        departments.map(item => '<option value="' + escapeHtml(item.departmentId) + '">' +
          escapeHtml(item.departmentName) + '</option>').join("");
      typeSelect.innerHTML = '<option value="">Select employment type</option>' +
        employmentTypes.map(value => '<option value="' + escapeHtml(value) + '">' +
          escapeHtml(value.replace(/_/g, " ")) + '</option>').join("");
      if (!departments.length) {
        departmentSelect.innerHTML = '<option value="">No active departments available</option>';
      }
      updatePositions();
    } catch (error) {
      departmentSelect.innerHTML = '<option value="">Could not load departments</option>';
      typeSelect.innerHTML = '<option value="">Could not load options</option>';
      createMessage.textContent = error.message || "Could not load employee form options.";
      createMessage.className = "auth-message error";
      createMessage.hidden = false;
    }
  }

  let employeeFilter = "ALL";
  let employeeSearch = "";
  let employeeRecords = null;
  async function loadEmployees() {
    list.textContent = "Loading employees…";
    directoryMessage.hidden = true;
    try {
      if (!employeeRecords) {
        const result = await callPayrollApi({ action: "listEmployees", sessionToken: session.token });
        employeeRecords = Array.isArray(result.employees) ? result.employees : [];
        window.__stikiCanEditEmployees = result.canEditEmployees === true;
      }
      const canManageEmployees = window.__stikiCanEditEmployees === true;
      const createSection = $("employee-create-section");
      if (createSection) createSection.hidden = !canManageEmployees;
      const employees = employeeRecords;
      const canManage = window.__stikiCanEditEmployees === true;
      const query = employeeSearch.trim().toLocaleLowerCase();
      const visible = employees.filter(employee => {
        const matchesStatus = employeeFilter === "ALL" || String(employee.status || "").toUpperCase() === employeeFilter;
        const searchable = [employee.employeeId, employee.fullName, employee.firstName, employee.middleName,
          employee.lastName, employee.departmentName, employee.positionTitle, employee.employmentType]
          .filter(Boolean).join(" ").toLocaleLowerCase();
        return matchesStatus && (!query || searchable.includes(query));
      });
      const counts = {ALL:employees.length,ACTIVE:0,INACTIVE:0,ARCHIVED:0,PERMANENTLY_DELETED:0};
      employees.forEach(employee => { const status=String(employee.status||"").toUpperCase(); if (Object.prototype.hasOwnProperty.call(counts,status)) counts[status]++; });
      const filterBar = '<div class="employee-filter-bar" role="group" aria-label="Filter employees">' +
        ['ALL','ACTIVE','INACTIVE','ARCHIVED','PERMANENTLY_DELETED'].map(status => '<button type="button" class="employee-filter-tab' +
          (employeeFilter===status?' active':'') + '" aria-pressed="'+(employeeFilter===status?'true':'false')+'" data-employee-filter="'+status+'">' +
          '<span>'+(status==='ALL'?'All records':status==='PERMANENTLY_DELETED'?'Permanently deleted':status.charAt(0)+status.slice(1).toLowerCase())+'</span><span class="employee-filter-count">'+counts[status]+'</span></button>').join('') + '</div>';
      const searchBox = '<div class="employee-directory-tools"><label for="employee-directory-search">Search employees</label>' +
        '<input id="employee-directory-search" type="search" value="' + escapeHtml(employeeSearch) +
        '" placeholder="Search ID, name, department or position" autocomplete="off"></div>';
      if (!visible.length) {
        list.innerHTML = filterBar + searchBox + '<p>' +
          (query ? 'No employees match your search.' : 'No '+(employeeFilter==='ALL'?'':employeeFilter.toLowerCase()+' ')+'employee records found.') +
          '</p>';
        return;
      }
      list.innerHTML = filterBar + searchBox +
        '<div style="overflow-x:auto"><table class="data-table" style="width:100%;border-collapse:collapse">' +
        '<thead><tr><th style="text-align:left;padding:12px">Employee</th><th style="text-align:left;padding:12px">Department</th>' +
        '<th style="text-align:left;padding:12px">Position</th><th style="text-align:left;padding:12px">Employment type</th>' +
        '<th style="text-align:left;padding:12px">Hire date</th><th style="text-align:left;padding:12px">Status</th>' +
        '<th style="text-align:left;padding:12px">Actions</th></tr></thead><tbody>' +
        visible.map(employee => {
          const id=escapeHtml(employee.employeeId||'');
          const status=String(employee.status||'').toUpperCase();
          let actions='<button class="secondary-button" type="button" data-employee-view="'+id+'">View Profile</button>' +
            '<span class="employee-hidden-actions" hidden><button type="button" data-employee-history="'+id+'">History</button></span>';
          if (canManage) {
            actions += '<span class="employee-hidden-actions" hidden>' +
              (status!=='PERMANENTLY_DELETED' ? '<button type="button" data-employee-edit="'+id+'">Edit</button>' : '') +
              (status==='ACTIVE' ? '<button type="button" data-employee-lifecycle="DEACTIVATE" data-employee-id="'+id+'">Deactivate</button>' : '') +
              (status==='INACTIVE' ? '<button type="button" data-employee-lifecycle="REACTIVATE" data-employee-id="'+id+'">Reactivate</button><button type="button" data-employee-lifecycle="ARCHIVE" data-employee-id="'+id+'">Archive</button>' : '') +
              (status==='ARCHIVED' ? '<button type="button" data-employee-lifecycle="RESTORE" data-employee-id="'+id+'">Restore</button>' : '') +
              '</span>';
          }
          return '<tr><td style="padding:12px"><strong>'+escapeHtml(employee.fullName||'Unnamed employee')+'</strong><br><small>'+id+'</small></td>' +
            '<td style="padding:12px">'+escapeHtml(employee.departmentName||'—')+'</td><td style="padding:12px">'+escapeHtml(employee.positionTitle||'—')+'</td>' +
            '<td style="padding:12px">'+escapeHtml(employee.employmentType||'—')+'</td><td style="padding:12px">'+escapeHtml(employee.hireDate||'—')+'</td>' +
            '<td style="padding:12px">'+escapeHtml(status||'—')+'</td><td style="padding:12px;white-space:nowrap">'+actions+'</td></tr>';
        }).join('')+'</tbody></table></div>';
    } catch (error) {
      list.innerHTML = '';
      directoryMessage.textContent = error.message || "Could not load employees.";
      directoryMessage.className = "auth-message error";
      directoryMessage.hidden = false;
    }
  }

  list.addEventListener("input", event => {
    if (event.target && event.target.id === "employee-directory-search") {
      const position = event.target.selectionStart;
      employeeSearch = event.target.value;
      loadEmployees().then(() => {
        const input = $("employee-directory-search");
        if (input) {
          input.focus();
          try { input.setSelectionRange(position, position); } catch (_) {}
        }
      });
    }
  });

  list.addEventListener("click", async event => {
    const filterButton = event.target.closest("[data-employee-filter]");
    if (filterButton) { employeeFilter = filterButton.dataset.employeeFilter; await loadEmployees(); return; }

    const lifecycleButton = event.target.closest("[data-employee-lifecycle]");
    if (lifecycleButton) {
      const action = lifecycleButton.dataset.employeeLifecycle;
      const employeeId = lifecycleButton.dataset.employeeId;
      const prompts = {
        DEACTIVATE:"Deactivate this employee? Their employee record and payroll history will be retained.",
        REACTIVATE:"Reactivate this employee?",
        ARCHIVE:"Archive this inactive employee? The record and payroll history will be retained.",
        RESTORE:"Restore this archived employee to the inactive directory?"
      };
      if (!confirm(prompts[action] || "Continue with this employee status change?")) return;
      lifecycleButton.disabled = true;
      try {
        await callPayrollApi({action:"updateEmployee",sessionToken:session.token,employeeId:employeeId,employee:{lifecycleAction:action}});
        employeeRecords = null;
        await loadEmployees();
      } catch(error) {
        alert(error.message || "Employee status could not be changed.");
        lifecycleButton.disabled = false;
      }
      return;
    }

    const historyButton = event.target.closest("[data-employee-history]");
    if (historyButton) {
      const employeeId = historyButton.dataset.employeeHistory;
      historyButton.disabled = true;
      try {
        const result = await callPayrollApi({
          action: "listEmployees",
          sessionToken: session.token,
          employeeHistoryId: employeeId
        });
        const events = Array.isArray(result.history) ? result.history : [];
        const existing = $("employee-history-modal");
        if (existing) existing.remove();
        const historyModal = document.createElement("div");
        historyModal.id = "employee-history-modal";
        historyModal.className = "employee-modal-backdrop employee-history-backdrop";
        historyModal.innerHTML = '<section class="employee-modal employee-history-modal" role="dialog" aria-modal="true" aria-labelledby="employee-history-title" tabindex="-1">' +
          '<header class="employee-modal-header"><div><p class="eyebrow">EMPLOYEE HISTORY</p><h2 id="employee-history-title">' +
          escapeHtml(employeeId) + '</h2><p>' + events.length + ' recorded event(s)</p></div>' +
          '<button class="employee-modal-close" type="button" aria-label="Close employee history">×</button></header>' +
          '<div class="employee-modal-body">' +
          (events.length ? '<div class="employee-history-list">' + events.map(item =>
            '<article class="employee-history-item"><div class="employee-history-meta"><strong>' +
            escapeHtml(String(item.action || "ACTIVITY").replace(/_/g, " ")) + '</strong><time>' +
            escapeHtml(item.timestamp || "—") + '</time></div><p>' + escapeHtml(item.summary || "No additional details recorded.") +
            '</p><small>Performed by ' + escapeHtml(item.actorRole || "—") + ' · ' + escapeHtml(item.actorUserId || "—") +
            '</small></article>').join("") + '</div>' : '<p class="muted-copy">No employee audit events have been recorded yet.</p>') +
          '<p class="form-help">Only actions recorded in the audit log are shown. Older changes that were not logged cannot be reconstructed.</p></div></section>';
        document.body.appendChild(historyModal);
        const closeHistory = () => {
          if (!historyModal.isConnected) return;
          historyModal.classList.remove("is-open");
          historyModal.classList.add("is-closing");
          window.setTimeout(() => historyModal.remove(), 180);
        };
        historyModal.addEventListener("click", e => {
          if (e.target === historyModal || e.target.closest(".employee-modal-close")) closeHistory();
        });
        requestAnimationFrame(() => {
          historyModal.classList.add("is-open");
          historyModal.querySelector(".employee-modal-close").focus();
        });
      } catch (error) {
        alert(error.message || "Could not load employee history.");
      } finally {
        historyButton.disabled = false;
      }
      return;
    }

    const viewButton = event.target.closest("[data-employee-view]");
    if (viewButton) {
      const employeeId = viewButton.dataset.employeeView;
      viewButton.disabled = true;
      try {
        const result = await callPayrollApi({action:"listEmployees",sessionToken:session.token});
        const employee = (Array.isArray(result.employees) ? result.employees : [])
          .find(item => String(item.employeeId) === String(employeeId));
        if (!employee) throw new Error("Employee record could not be found.");
        const fields = [
          ["Employee ID", employee.employeeId],
          ["First name", employee.firstName],
          ["Middle name", employee.middleName],
          ["Last name", employee.lastName],
          ["Department", employee.departmentName],
          ["Department ID", employee.departmentId],
          ["Position", employee.positionTitle],
          ["Position ID", employee.positionId],
          ["Employment type", employee.employmentType],
          ["Hire date", employee.hireDate],
          ["Email address", employee.email],
          ["Mobile number", employee.mobile],
          ["Basic salary", employee.basicSalary],
          ["Employment status", employee.status]
        ];
        const previousOverflow = document.body.style.overflow;
        const previousFocus = viewButton;
        const canManageProfile = window.__stikiCanEditEmployees === true;
        const isDeveloper = roleOf(activeUser) === "DEVELOPER";
        let employeeStatus = String(employee.status || "").toUpperCase();
        const modal = document.createElement("div");
        modal.className = "employee-modal-backdrop employee-profile-backdrop";
        modal.id = "employee-profile-modal";
        const renderProfileActions = status => '<section class="employee-profile-action-section"><div class="employee-profile-section-heading"><div><h3>Profile actions</h3><p>Manage this employee record</p></div></div><div class="employee-profile-actions">' +
          (canManageProfile && status !== "PERMANENTLY_DELETED" ? '<button class="employee-action-card employee-action-primary" type="button" data-profile-action="edit"><span class="employee-action-icon">✎</span><span><strong>Edit profile</strong><small>Update employee information</small></span></button>' : '') +
          '<button class="employee-action-card" type="button" data-profile-action="history"><span class="employee-action-icon">◷</span><span><strong>View history</strong><small>Review recorded activity</small></span></button>' +
          (canManageProfile && status === "ACTIVE" ? '<button class="employee-action-card" type="button" data-profile-action="DEACTIVATE"><span class="employee-action-icon">⊖</span><span><strong>Deactivate</strong><small>Disable employee access</small></span></button>' : '') +
          (canManageProfile && status === "INACTIVE" ? '<button class="employee-action-card" type="button" data-profile-action="REACTIVATE"><span class="employee-action-icon">✓</span><span><strong>Reactivate</strong><small>Restore employee access</small></span></button><button class="employee-action-card employee-action-archive" type="button" data-profile-action="ARCHIVE"><span class="employee-action-icon">▣</span><span><strong>Archive employee</strong><small>Move this record to archived</small></span></button>' : '') +
          (canManageProfile && status === "ARCHIVED" ? '<button class="employee-action-card" type="button" data-profile-action="RESTORE"><span class="employee-action-icon">↶</span><span><strong>Restore employee</strong><small>Return to inactive records</small></span></button>' : '') +
          (isDeveloper && (status === "INACTIVE" || status === "ARCHIVED") ? '<button class="employee-action-card employee-action-archive" type="button" data-profile-action="PERMANENT_DELETE"><span class="employee-action-icon">⌫</span><span><strong>Permanently delete</strong><small>Delete Firebase account and clear personal data</small></span></button>' : '') +
          '</div></section>';
        const profileActions = renderProfileActions(employeeStatus);
        const profileInitials = initials(employee.fullName || employee.employeeId || "E");
        modal.innerHTML = '<section class="employee-modal employee-profile-modal" role="dialog" aria-modal="true" aria-labelledby="employee-modal-title" tabindex="-1">' +
          '<header class="employee-modal-header employee-profile-header"><div class="employee-profile-identity"><div class="employee-profile-avatar">' + escapeHtml(profileInitials) + '</div><div><p class="eyebrow">EMPLOYEE PROFILE</p><h2 id="employee-modal-title">' +
          escapeHtml(employee.fullName || "Employee") + '</h2><p>' + escapeHtml(employee.employeeId || "") + '</p></div></div>' +
          '<div class="employee-profile-header-right"><span class="employee-profile-status">' + escapeHtml(employeeStatus || "UNKNOWN") + '</span><button class="employee-modal-close" type="button" aria-label="Close employee profile">×</button></div></header>' +
          '<div class="employee-modal-body"><section class="employee-profile-section"><div class="employee-profile-section-heading"><div><h3>Employee information</h3><p>Employment and contact details</p></div></div><div class="employee-profile-grid">' + fields.map(([label,value]) =>
            '<div class="employee-profile-field" data-profile-field="' + escapeHtml(label) + '"><small>' + escapeHtml(label) + '</small><strong>' +
            escapeHtml(value || "—") + '</strong></div>'
          ).join("") + '</div></section>' + profileActions + '</div>' +
          '<footer class="employee-modal-footer"><button class="secondary-button employee-modal-done" type="button">Close profile</button></footer></section>';
        document.body.appendChild(modal);
        document.body.style.overflow = "hidden";
        const closeModal = () => {
          if (!modal.isConnected) return;
          modal.classList.remove("is-open");
          modal.classList.add("is-closing");
          document.removeEventListener("keydown", handleModalKeydown);
          window.setTimeout(() => {
            modal.remove();
            document.body.style.overflow = previousOverflow;
            if (previousFocus && previousFocus.isConnected) previousFocus.focus();
          }, 210);
        };
        const handleModalKeydown = keyEvent => {
          if (keyEvent.key === "Escape") {
            keyEvent.preventDefault();
            closeModal();
          }
          if (keyEvent.key === "Tab") {
            const controls = modal.querySelectorAll("button:not([disabled])");
            if (!controls.length) return;
            const first = controls[0], last = controls[controls.length - 1];
            if (keyEvent.shiftKey && document.activeElement === first) {
              keyEvent.preventDefault(); last.focus();
            } else if (!keyEvent.shiftKey && document.activeElement === last) {
              keyEvent.preventDefault(); first.focus();
            }
          }
        };
        modal.addEventListener("click", async modalEvent => {
          if (modalEvent.target === modal || modalEvent.target.closest(".employee-modal-close,.employee-modal-done")) {
            closeModal();
            return;
          }
          const actionButton = modalEvent.target.closest("[data-profile-action]");
          if (!actionButton) return;
          const action = actionButton.dataset.profileAction;
          if (action === "PERMANENT_DELETE") {
            if (!isDeveloper || !["INACTIVE", "ARCHIVED"].includes(employeeStatus)) {
              alert("Only the System Developer can permanently delete an inactive or archived employee.");
              return;
            }
            const warning = "This is irreversible. It will delete the employee's Firebase sign-in identity, clear their personal employee details and credentials, and retain their Employee ID plus historical payroll, attendance and audit references. Continue?";
            if (!confirm(warning)) return;
            const expectedConfirmation = "DELETE " + employeeId;
            const typedConfirmation = window.prompt(
              "Final confirmation: type exactly " + expectedConfirmation + " to permanently delete this employee."
            );
            if (typedConfirmation !== expectedConfirmation) {
              if (typedConfirmation !== null) alert("The confirmation did not match. Nothing was deleted.");
              return;
            }
            actionButton.disabled = true;
            actionButton.querySelector("strong").textContent = "Deleting…";
            try {
              await callPayrollApi({
                action: "permanentlyDeleteEmployee",
                sessionToken: session.token,
                employeeId: employeeId,
                confirmation: typedConfirmation
              });
              employeeRecords = null;
              await loadEmployees();
              closeModal();
              alert("Permanent deletion completed. The Firebase identity is deleted and the employee's personal details have been cleared. Historical payroll and attendance references remain.");
            } catch (deletionError) {
              alert(deletionError.message || "Permanent deletion could not be completed. If Firebase deletion already succeeded, retry the same action to finish the STIKI cleanup.");
              actionButton.disabled = false;
              const title = actionButton.querySelector("strong");
              if (title) title.textContent = "Permanently delete";
            }
            return;
          }
          if (action === "history") {
            const historyTrigger = list.querySelector('[data-employee-history="' + CSS.escape(employeeId) + '"]');
            if (historyTrigger) historyTrigger.click();
            return;
          }
          if (action === "edit") {
            actionButton.disabled = true;
            try {
              const editResult = await callPayrollApi({action:"getEmployeeForEdit",sessionToken:session.token,employeeId});
              const editable = editResult.employee;
              if (!editable) throw new Error("Employee editing is not authorized.");
              const profileBody = modal.querySelector(".employee-modal-body");
              const actionsSection = modal.querySelector(".employee-profile-action-section");
              if (actionsSection) actionsSection.hidden = true;
              const makeInput = (label,name,value,type="text",required=false) =>
                '<div class="employee-inline-edit-field"><label for="profile-edit-'+name+'">'+label+(required?' *':'')+'</label><input id="profile-edit-'+name+'" name="'+name+'" type="'+type+'" value="'+escapeHtml(value ?? '')+'" '+(required?'required':'')+'></div>';
              profileBody.innerHTML =
                '<form id="employee-inline-edit-form" class="employee-inline-edit-form"><div class="employee-profile-section-heading"><div><h3>Edit employee information</h3><p>Update details directly in this profile</p></div></div>' +
                '<div class="employee-edit-grid">' +
                makeInput("First name","firstName",editable.firstName,"text",true) +
                makeInput("Middle name","middleName",editable.middleName) +
                makeInput("Last name","lastName",editable.lastName,"text",true) +
                makeInput("Email","email",editable.email,"email",true) +
                makeInput("Mobile","mobile",editable.mobile) +
                '<div class="employee-inline-edit-field"><label for="profile-edit-departmentId">Department *</label><select id="profile-edit-departmentId" name="departmentId" required></select></div>' +
                '<div class="employee-inline-edit-field"><label for="profile-edit-positionId">Position *</label><select id="profile-edit-positionId" name="positionId" required></select></div>' +
                '<div class="employee-inline-edit-field"><label for="profile-edit-employmentType">Employment type *</label><select id="profile-edit-employmentType" name="employmentType" required></select></div>' +
                makeInput("Hire date","hireDate",editable.hireDate,"date",true) +
                makeInput("Basic salary","basicSalary",editable.basicSalary,"number") +
                '</div><p id="employee-inline-edit-message" class="auth-message" role="status" hidden></p></form>';
              const inlineForm = profileBody.querySelector("#employee-inline-edit-form");
              const departmentField = inlineForm.elements.departmentId;
              const positionField = inlineForm.elements.positionId;
              const typeField = inlineForm.elements.employmentType;
              departmentField.innerHTML = '<option value="">Select department</option>' +
                (window.__stikiEmployeeDepartments||[]).map(x=>'<option value="'+escapeHtml(x.departmentId)+'">'+escapeHtml(x.departmentName)+'</option>').join("");
              departmentField.value = editable.departmentId || "";
              const fillPositions = () => {
                const dept = departmentField.value;
                positionField.innerHTML = '<option value="">Select position</option>' +
                  positions.filter(x=>x.departmentId===dept).map(x=>'<option value="'+escapeHtml(x.positionId)+'">'+escapeHtml(x.positionTitle)+'</option>').join("");
              };
              fillPositions();
              positionField.value = editable.positionId || "";
              typeField.innerHTML = ["FULL_TIME","PART_TIME","CONTRACTUAL","CASUAL"].map(x=>'<option value="'+x+'">'+x.replace(/_/g," ")+'</option>').join("");
              typeField.value = editable.employmentType || "";
              departmentField.addEventListener("change",()=>{fillPositions();});
              modal.querySelector(".employee-modal-footer").innerHTML =
                '<button class="secondary-button employee-inline-edit-cancel" type="button">Cancel</button>' +
                '<button class="primary-button employee-inline-edit-save" type="submit" form="employee-inline-edit-form">Save changes</button>';
              modal.querySelector(".employee-inline-edit-cancel").addEventListener("click",()=>{
                closeModal();
                if (viewButton.isConnected) viewButton.click();
              });
              inlineForm.addEventListener("submit",async submitEvent=>{
                submitEvent.preventDefault();
                const saveButton = modal.querySelector(".employee-inline-edit-save");
                saveButton.disabled = true;
                saveButton.textContent = "Saving…";
                const payload = Object.fromEntries(new FormData(inlineForm).entries());
                try {
                  await callPayrollApi({action:"updateEmployee",sessionToken:session.token,employeeId:editable.employeeId,employee:payload});
                  employeeRecords = null;
                  await loadEmployees();
                  closeModal();
                  if (viewButton.isConnected) viewButton.click();
                } catch (saveError) {
                  const note = inlineForm.querySelector("#employee-inline-edit-message");
                  note.textContent = saveError.message || "Could not save employee changes.";
                  note.className = "auth-message error";
                  note.hidden = false;
                  saveButton.disabled = false;
                  saveButton.textContent = "Save changes";
                }
              });
              profileBody.scrollTop = 0;
              inlineForm.elements.firstName.focus();
            } catch (editError) {
              alert(editError.message || "Could not load employee details for editing.");
              actionButton.disabled = false;
            }
            return;
          }
          const lifecyclePrompts = {
            DEACTIVATE: "Deactivate this employee? Their employee record and payroll history will be retained.",
            REACTIVATE: "Reactivate this employee?",
            ARCHIVE: "Archive this inactive employee? The record and payroll history will be retained.",
            RESTORE: "Restore this archived employee to the inactive directory?"
          };
          if (!lifecyclePrompts[action]) return;
          if (!confirm(lifecyclePrompts[action])) return;
          actionButton.disabled = true;
          try {
            await callPayrollApi({
              action: "updateEmployee",
              sessionToken: session.token,
              employeeId: employeeId,
              employee: { lifecycleAction: action }
            });
            employeeRecords = null;
            await loadEmployees();
            const updatedEmployee = (employeeRecords || []).find(item => String(item.employeeId) === String(employeeId));
            employeeStatus = updatedEmployee ? String(updatedEmployee.status || "").toUpperCase() :
              (action === "DEACTIVATE" ? "INACTIVE" :
               action === "REACTIVATE" || action === "RESTORE" ? "ACTIVE" :
               action === "ARCHIVE" ? "ARCHIVED" : employeeStatus);
            const statusBadge = modal.querySelector(".employee-profile-status");
            if (statusBadge) statusBadge.textContent = employeeStatus;
            const statusField = modal.querySelector('[data-profile-field="Employment status"] strong');
            if (statusField) statusField.textContent = employeeStatus || "—";
            const oldActions = modal.querySelector(".employee-profile-action-section");
            if (oldActions) oldActions.outerHTML = renderProfileActions(employeeStatus);
          } catch (lifecycleError) {
            alert(lifecycleError.message || "Employee status could not be changed.");
            actionButton.disabled = false;
          }
        });
        document.addEventListener("keydown", handleModalKeydown);
        requestAnimationFrame(() => {
          modal.classList.add("is-open");
          modal.querySelector(".employee-modal-close").focus();
        });
      } catch (error) {
        alert(error.message || "Could not open employee profile.");
      } finally {
        viewButton.disabled = false;
      }
      return;
    }

    const editButton = event.target.closest("[data-employee-edit]");
    if (!editButton) return;
    const employeeId = editButton.dataset.employeeEdit;
    editButton.disabled = true;
    try {
      const result = await callPayrollApi({action:"getEmployeeForEdit",sessionToken:session.token,employeeId:employeeId});
      const employee = result.employee;
      if (!employee) throw new Error("Employee editing is not authorized.");

      const modal = document.createElement("div");
      modal.className = "employee-modal-backdrop";
      modal.id = "employee-edit-modal";
      modal.innerHTML = '<section class="employee-modal employee-edit-modal" role="dialog" aria-modal="true" aria-labelledby="employee-edit-title" tabindex="-1">' +
        '<header class="employee-modal-header"><div><p class="eyebrow">EMPLOYEE MANAGEMENT</p><h2 id="employee-edit-title">Edit employee · ' +
        escapeHtml(employee.employeeId) + '</h2><p>Update employee information and employment details</p></div>' +
        '<button class="employee-modal-close" type="button" aria-label="Close employee editor">×</button></header>' +
        '<div class="employee-modal-body"><form id="employee-edit-form"><div class="employee-edit-grid">' +
        '<div><label>First name *</label><input name="firstName" required maxlength="100"></div>' +
        '<div><label>Middle name</label><input name="middleName" maxlength="100"></div>' +
        '<div><label>Last name *</label><input name="lastName" required maxlength="100"></div>' +
        '<div><label>Email *</label><input name="email" type="email" required maxlength="254"></div>' +
        '<div><label>Mobile</label><input name="mobile" maxlength="40"></div>' +
        '<div><label>Department *</label><select name="departmentId" required></select></div>' +
        '<div><label>Position *</label><select name="positionId" required></select></div>' +
        '<div><label>Employment type *</label><select name="employmentType" required></select></div>' +
        '<div><label>Hire date *</label><input name="hireDate" type="date" required></div>' +
        '<div><label>Basic salary</label><input name="basicSalary" type="number" min="0" step="0.01"></div>' +
        '<div><label>Status *</label><select name="status"><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option></select></div>' +
        '</div><p id="employee-edit-message" class="auth-message" role="status" hidden></p></form></div>' +
        '<footer class="employee-modal-footer employee-edit-footer"><button class="secondary-button employee-edit-cancel" type="button">Cancel</button>' +
        '<button class="primary-button employee-edit-save" type="submit" form="employee-edit-form">Save changes</button></footer></section>';
      document.body.appendChild(modal);
      const previousOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      const editForm = modal.querySelector("#employee-edit-form");
      const set = (name,value) => { editForm.elements[name].value = value || ""; };
      set("firstName",employee.firstName); set("middleName",employee.middleName); set("lastName",employee.lastName);
      set("email",employee.email||""); set("mobile",employee.mobile||""); set("hireDate",employee.hireDate);
      set("basicSalary",employee.basicSalary); set("status",employee.status);
      editForm.elements.departmentId.innerHTML = '<option value="">Select department</option>' +
        (window.__stikiEmployeeDepartments||[]).map(x=>'<option value="'+escapeHtml(x.departmentId)+'">'+escapeHtml(x.departmentName)+'</option>').join("");
      editForm.elements.departmentId.value=employee.departmentId;
      const updatePositionOptions = () => {
        const dept=editForm.elements.departmentId.value;
        editForm.elements.positionId.innerHTML=positions.filter(x=>x.departmentId===dept)
          .map(x=>'<option value="'+escapeHtml(x.positionId)+'">'+escapeHtml(x.positionTitle)+'</option>').join("");
      };
      updatePositionOptions();
      editForm.elements.positionId.value=employee.positionId;
      editForm.elements.employmentType.innerHTML=["FULL_TIME","PART_TIME","CONTRACTUAL","CASUAL"]
        .map(x=>'<option value="'+x+'">'+x.replace(/_/g," ")+'</option>').join("");
      editForm.elements.employmentType.value=employee.employmentType;
      editForm.elements.departmentId.addEventListener("change",updatePositionOptions);

      let closing = false;
      const closeEditModal = () => {
        if (closing) return;
        closing = true;
        modal.classList.remove("is-open");
        modal.classList.add("is-closing");
        document.removeEventListener("keydown",onEditModalKey);
        window.setTimeout(() => {
          modal.remove();
          document.body.style.overflow = previousOverflow;
          if (editButton.isConnected) editButton.focus();
        },210);
      };
      const onEditModalKey = keyEvent => {
        if(keyEvent.key==="Escape"){keyEvent.preventDefault();closeEditModal();}
        if(keyEvent.key==="Tab"){
          const controls=modal.querySelectorAll("button:not([disabled]),input:not([disabled]),select:not([disabled])");
          if(!controls.length)return;
          const first=controls[0],last=controls[controls.length-1];
          if(keyEvent.shiftKey&&document.activeElement===first){keyEvent.preventDefault();last.focus();}
          else if(!keyEvent.shiftKey&&document.activeElement===last){keyEvent.preventDefault();first.focus();}
        }
      };
      modal.addEventListener("click",modalEvent=>{
        if(modalEvent.target===modal||modalEvent.target.closest(".employee-modal-close,.employee-edit-cancel"))closeEditModal();
      });
      document.addEventListener("keydown",onEditModalKey);
      requestAnimationFrame(()=>{modal.classList.add("is-open");editForm.elements.firstName.focus();});

      editForm.addEventListener("submit",async submitEvent=>{
        submitEvent.preventDefault();
        const save=modal.querySelector(".employee-edit-save");
        save.disabled=true;
        save.textContent="Saving…";
        const payload=Object.fromEntries(new FormData(editForm).entries());
        try{
          await callPayrollApi({action:"updateEmployee",sessionToken:session.token,employeeId:employee.employeeId,employee:payload});
          closeEditModal();
          employeeRecords=null;
          await loadEmployees();
        }catch(err){
          const note=modal.querySelector("#employee-edit-message");
          note.textContent=err.message||"Could not save employee changes.";
          note.className="auth-message error";
          note.hidden=false;
          save.disabled=false;
          save.textContent="Save changes";
        }
      });
    } catch (error) {
      alert(error.message || "Could not open employee editor.");
    } finally {
      editButton.disabled = false;
    }
    return;
  });

  departmentSelect.addEventListener("change", updatePositions);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("create-employee-button");
    button.disabled = true;
    button.textContent = "Creating employee and account…";
    createMessage.hidden = true;

    const payload = {
      firstName: $("employee-first-name").value.trim(),
      middleName: $("employee-middle-name").value.trim(),
      lastName: $("employee-last-name").value.trim(),
      email: $("employee-email").value.trim(),
      mobile: $("employee-mobile").value.trim(),
      departmentId: departmentSelect.value,
      positionId: positionSelect.value,
      employmentType: typeSelect.value,
      hireDate: $("employee-hire-date").value,
      basicSalary: $("employee-basic-salary").value
    };

    try {
      const result = await callPayrollApi({
        action: "createEmployee",
        sessionToken: session.token,
        employee: payload
      });
      createMessage.textContent = "Employee created successfully. Employee ID: " +
        result.employeeId + " · STIKI User ID: " + result.userId +
        ". Verification and password-setup emails were sent to " + result.email + ".";
      createMessage.className = "auth-message success";
      createMessage.hidden = false;
      form.reset();
      updatePositions();
      setCreatePanel(false);
      employeeRecords = null;
      await loadEmployees();
    } catch (error) {
      createMessage.textContent = error.message || "Employee onboarding could not be completed.";
      createMessage.className = "auth-message error";
      createMessage.hidden = false;
    } finally {
      button.disabled = false;
      button.textContent = "Create employee and account";
    }
  });

  $("refresh-employees").addEventListener("click", () => { employeeRecords = null; loadEmployees(); });
  await Promise.all([loadFormOptions(), loadEmployees()]);
}


async function renderShiftsPage() {
  const session=readSession(), role=roleOf(activeUser), manager=role==="ADMIN"||role==="DEVELOPER";
  const root=$("page-content");
  if(!manager){
    root.innerHTML='<section class="content-card"><div class="section-heading"><div><h2>My work schedule</h2><p>Your assigned work, rest and off days.</p></div><button class="secondary-button" id="my-schedule-refresh" type="button">Refresh</button></div><div id="my-schedule-list">Loading your schedule…</div></section>';
    async function mine(){const box=$("my-schedule-list");box.textContent="Loading your schedule…";try{const start=weekStart(new Date()),end=addDays(start,6),r=await callPayrollApi({action:"listWorkSchedules",sessionToken:session.token,fromDate:formatDate(start),toDate:formatDate(end)}),rows=r.schedules||[];box.innerHTML=rows.length?'<div class="schedule-list">'+rows.map(x=>'<article class="schedule-list-row"><strong>'+escapeHtml(formatDateLabel(x.workDate))+'</strong><span>'+escapeHtml(x.dayType)+(x.shift?' · '+escapeHtml(x.shift.shiftName)+' ('+escapeHtml(x.shift.startTime)+'–'+escapeHtml(x.shift.endTime)+')':'')+'</span></article>').join('')+'</div>':'<p class="muted-copy">No schedule has been published for this week yet.</p>';}catch(e){box.innerHTML='<p class="auth-message error">'+escapeHtml(e.message)+'</p>';}}
    $("my-schedule-refresh").addEventListener("click",mine);await mine();return;
  }
  root.innerHTML='<section class="content-card"><div class="section-heading"><div><h2>Weekly schedule planner</h2><p>Set each employee’s daily shift, Rest day or Day off. Schedules are stored by date, preserving previous weeks.</p></div><span class="role-pill">ADMIN CONTROL</span></div><div class="schedule-controls"><button class="secondary-button" id="schedule-prev" type="button">←</button><strong id="schedule-week-label"></strong><button class="secondary-button" id="schedule-next" type="button">→</button><button class="secondary-button" id="schedule-today" type="button">This week</button><button class="secondary-button" id="schedule-refresh" type="button">Refresh</button></div><p class="form-help">Choose a shift for working days, or select Rest day / Day off. Save your changes when ready.</p><p id="schedule-message" class="auth-message" role="status" hidden></p></section><section class="content-card"><div class="section-heading"><div><h2>Team roster</h2><p id="schedule-roster-summary">Loading employees…</p></div><button class="primary-button" id="schedule-save" type="button" disabled>Save schedule changes</button></div><div id="schedule-grid-wrap">Loading schedule planner…</div></section><section class="content-card"><div class="section-heading"><div><h2>Shift templates</h2><p>Create reusable start/end times and grace periods.</p></div></div><form id="shift-template-form" class="shift-template-form"><input id="shift-template-id" type="hidden"><div><label for="shift-template-name">Shift name</label><input id="shift-template-name" maxlength="100" placeholder="Opening shift" required></div><div><label for="shift-template-start">Start time</label><input id="shift-template-start" type="time" required></div><div><label for="shift-template-end">End time</label><input id="shift-template-end" type="time" required></div><div><label for="shift-template-break">Break (minutes)</label><input id="shift-template-break" type="number" min="0" max="240" value="60" required></div><div><label for="shift-template-grace">Grace period (minutes)</label><input id="shift-template-grace" type="number" min="0" max="120" value="5" required></div><button class="primary-button" type="submit">Save shift template</button><button class="secondary-button" id="shift-template-clear" type="button">Clear</button></form><div id="shift-template-list">Loading shifts…</div></section>';
  let week=weekStart(new Date()),employees=[],shifts=[],saved=new Map(),pending=new Map();
  const notice=$("schedule-message"),key=(id,date)=>id+"|"+date;
  function inform(t,type){notice.textContent=t;notice.className="auth-message "+(type||"");notice.hidden=!t;}
  function valueFor(id,date){return pending.get(key(id,date))||saved.get(key(id,date))||{dayType:"",shiftId:""};}
  function draw(){
    const dates=Array.from({length:7},(_,i)=>addDays(week,i));
    $("schedule-week-label").textContent=formatDateLabel(formatDate(week))+" – "+formatDateLabel(formatDate(dates[6]));
    $("schedule-roster-summary").textContent=employees.length+" active employees · "+pending.size+" unsaved changes";
    $("schedule-save").disabled=!pending.size;
    if(!employees.length){$("schedule-grid-wrap").innerHTML='<p class="muted-copy">No active employees were found.</p>';return;}
    let html='<div class="schedule-table-scroll"><table class="data-table schedule-table"><thead><tr><th>Employee</th>';
    dates.forEach(d=>{html+='<th>'+d.toLocaleDateString("en-PH",{weekday:"short"})+'<small>'+d.toLocaleDateString("en-PH",{month:"short",day:"numeric"})+'</small></th>';});
    html+='</tr></thead><tbody>';
    employees.forEach(emp=>{html+='<tr><td class="schedule-employee"><strong>'+escapeHtml(emp.fullName||emp.employeeId)+'</strong><small>'+escapeHtml(emp.employeeId)+'</small></td>';
      dates.forEach(d=>{const date=formatDate(d),v=valueFor(emp.employeeId,date),selected=v.dayType==="WORK"?"SHIFT:"+v.shiftId:v.dayType;html+='<td><select class="schedule-cell-select" data-employee="'+escapeHtml(emp.employeeId)+'" data-date="'+date+'" aria-label="'+escapeHtml(emp.fullName||emp.employeeId)+' '+date+'"><option value="">Not set</option><option value="REST" '+(selected==="REST"?"selected":"")+'>Rest day</option><option value="OFF" '+(selected==="OFF"?"selected":"")+'>Day off</option>';
        shifts.filter(s=>s.status==="ACTIVE").forEach(s=>{html+='<option value="SHIFT:'+escapeHtml(s.shiftId)+'" '+(selected==="SHIFT:"+s.shiftId?"selected":"")+'>'+escapeHtml(s.shiftName)+' ('+escapeHtml(s.startTime)+'–'+escapeHtml(s.endTime)+')</option>';});html+='</select></td>';});
      html+='</tr>';});
    $("schedule-grid-wrap").innerHTML=html+'</tbody></table></div>';
  }
  function drawShifts(){const target=$("shift-template-list");target.innerHTML=shifts.length?'<div class="shift-template-list">'+shifts.map(s=>'<article class="shift-template-row"><div><strong>'+escapeHtml(s.shiftName)+'</strong><small>'+escapeHtml(s.startTime)+'–'+escapeHtml(s.endTime)+' · '+s.breakMinutes+' min break · '+s.graceMinutes+' min grace · '+escapeHtml(s.status)+'</small></div><button class="secondary-button" type="button" data-edit-shift="'+escapeHtml(s.shiftId)+'">Edit</button></article>').join('')+'</div>':'<p class="muted-copy">No shift templates yet. Create one above.</p>';}
  async function load(){ $("schedule-grid-wrap").textContent="Loading schedule planner…";try{const fromDate=formatDate(week),toDate=formatDate(addDays(week,6));const results=await Promise.all([callPayrollApi({action:"listEmployees",sessionToken:session.token}),callPayrollApi({action:"listShifts",sessionToken:session.token}),callPayrollApi({action:"listWorkSchedules",sessionToken:session.token,fromDate,toDate})]);employees=(results[0].employees||[]).filter(e=>String(e.status).toUpperCase()==="ACTIVE");shifts=results[1].shifts||[];saved=new Map((results[2].schedules||[]).map(x=>[key(x.employeeId,x.workDate),{dayType:x.dayType,shiftId:x.shiftId||""}]));pending.clear();draw();drawShifts();inform("","");}catch(e){$("schedule-grid-wrap").innerHTML='<p class="auth-message error">'+escapeHtml(e.message||"Could not load planner data.")+'</p>';}}
  $("schedule-grid-wrap").addEventListener("change",e=>{const el=e.target.closest(".schedule-cell-select");if(!el)return;const id=el.dataset.employee,date=el.dataset.date,v=el.value;pending.set(key(id,date),{employeeId:id,workDate:date,dayType:v==="REST"||v==="OFF"?v:v?"WORK":"",shiftId:v.startsWith("SHIFT:")?v.slice(6):""});draw();});
  $("schedule-prev").addEventListener("click",()=>{week=addDays(week,-7);load();});
  $("schedule-next").addEventListener("click",()=>{week=addDays(week,7);load();});
  $("schedule-today").addEventListener("click",()=>{week=weekStart(new Date());load();});
  $("schedule-refresh").addEventListener("click",load);
  $("schedule-save").addEventListener("click",async()=>{const entries=Array.from(pending.values()).filter(x=>x.dayType);if(!entries.length){inform("Select a shift, Rest day or Day off before saving.","error");return;}const b=$("schedule-save");b.disabled=true;b.textContent="Saving…";try{let savedCount=0;for(let i=0;i<entries.length;i+=100){const r=await callPayrollApi({action:"bulkSaveWorkSchedule",sessionToken:session.token,entries:entries.slice(i,i+100)});savedCount+=Number(r.saved||0);}inform(savedCount+" schedule entries saved successfully.","success");await load();}catch(e){inform(e.message||"Could not save schedule.","error");}finally{b.textContent="Save schedule changes";b.disabled=!pending.size;}});
  function clearForm(){$("shift-template-id").value="";$("shift-template-name").value="";$("shift-template-start").value="";$("shift-template-end").value="";$("shift-template-break").value="60";$("shift-template-grace").value="5";}
  $("shift-template-clear").addEventListener("click",clearForm);
  $("shift-template-list").addEventListener("click",e=>{const b=e.target.closest("[data-edit-shift]");if(!b)return;const s=shifts.find(x=>x.shiftId===b.dataset.editShift);if(!s)return;$("shift-template-id").value=s.shiftId;$("shift-template-name").value=s.shiftName;$("shift-template-start").value=s.startTime;$("shift-template-end").value=s.endTime;$("shift-template-break").value=s.breakMinutes;$("shift-template-grace").value=s.graceMinutes;});
  $("shift-template-form").addEventListener("submit",async e=>{e.preventDefault();const b=e.currentTarget.querySelector('button[type="submit"]');b.disabled=true;b.textContent="Saving…";try{const r=await callPayrollApi({action:"saveShift",sessionToken:session.token,shift:{shiftId:$("shift-template-id").value,shiftName:$("shift-template-name").value.trim(),startTime:$("shift-template-start").value,endTime:$("shift-template-end").value,breakMinutes:Number($("shift-template-break").value),graceMinutes:Number($("shift-template-grace").value),status:"ACTIVE"}});inform(r.message||"Shift saved.","success");clearForm();await load();}catch(err){inform(err.message||"Could not save shift.","error");}finally{b.disabled=false;b.textContent="Save shift template";}});
  await load();
}
function weekStart(date){const d=new Date(date.getFullYear(),date.getMonth(),date.getDate());d.setDate(d.getDate()-((d.getDay()+6)%7));return d;}
function addDays(date,count){const d=new Date(date);d.setDate(d.getDate()+count);return d;}
function formatDate(date){return date.getFullYear()+"-"+String(date.getMonth()+1).padStart(2,"0")+"-"+String(date.getDate()).padStart(2,"0");}
function formatDateLabel(value){return new Date(value+"T12:00:00").toLocaleDateString("en-PH",{month:"short",day:"numeric",year:"numeric"});}

async function renderBiometricMappingPage() {
  const session = readSession();
  const container = $("page-content");
  container.innerHTML =
    '<section class="content-card"><div class="section-heading"><div><h2>Register biometric ID</h2><p>Connect a device User ID to an existing STIKI employee. Historical assignments are retained.</p></div></div>' +
    '<form id="biometric-mapping-form" class="account-create-form">' +
    '<div class="detail-grid">' +
    '<div><label for="biometric-device-id">Device ID / name *</label><input id="biometric-device-id" maxlength="100" required placeholder="e.g. DELI-MAIN"></div>' +
    '<div><label for="biometric-user-id">Biometric User ID *</label><input id="biometric-user-id" maxlength="100" required placeholder="ID shown in Deli report"></div>' +
    '<div><label for="biometric-employee-id">STIKI employee *</label><select id="biometric-employee-id" required><option value="">Loading employees…</option></select></div>' +
    '<div><label for="biometric-effective-from">Effective from *</label><input id="biometric-effective-from" type="date" required></div>' +
    '<div><label for="biometric-effective-to">Effective to</label><input id="biometric-effective-to" type="date"><small class="form-help">Leave blank for an ongoing assignment.</small></div>' +
    '</div><p class="form-help">If the same device ID is reassigned, STIKI closes the previous active assignment the day before this start date.</p>' +
    '<div class="employee-form-actions"><button class="primary-button" id="save-biometric-mapping" type="submit">Save mapping</button></div>' +
    '<p id="biometric-mapping-message" class="auth-message" role="status" hidden></p></form></section>' +
    '<section class="content-card"><div class="section-heading"><div><h2>Biometric mappings</h2><p>Current and historical employee assignments.</p></div><button class="secondary-button" id="refresh-biometric-mappings" type="button">Refresh</button></div>' +
    '<div id="biometric-mappings-list">Loading mappings…</div></section>';

  const employeeSelect = $("biometric-employee-id");
  const message = $("biometric-mapping-message");
  async function loadEmployees() {
    const result = await callPayrollApi({
      action: "listBiometricMappingEmployees",
      sessionToken: session.token
    });
    const employees = Array.isArray(result.employees) ? result.employees : [];
    employeeSelect.innerHTML = '<option value="">Select an employee</option>' +
      employees.map(employee =>
        '<option value="' + escapeHtml(employee.employeeId) + '">' +
        escapeHtml(employee.employeeId + " · " + employee.fullName + " (" + employee.status + ")") +
        '</option>'
      ).join("");
  }

  async function loadMappings() {
    const list = $("biometric-mappings-list");
    list.textContent = "Loading mappings…";
    try {
      const result = await callPayrollApi({
        action: "listBiometricMappings",
        sessionToken: session.token
      });
      const mappings = Array.isArray(result.mappings) ? result.mappings : [];
      if (!mappings.length) {
        list.innerHTML = '<p class="form-help">No biometric mappings have been registered.</p>';
        return;
      }
      list.innerHTML = '<div class="account-list">' + mappings.map(mapping => {
        const active = mapping.status === "ACTIVE";
        const label = mapping.employeeName
          ? mapping.employeeId + " · " + mapping.employeeName
          : mapping.employeeId;
        return '<article class="account-row"><div class="account-main"><strong>' +
          escapeHtml(mapping.deviceId + " · Biometric ID " + mapping.biometricUserId) +
          '</strong><span>' + escapeHtml(label) + ' · ' + escapeHtml(mapping.status) +
          '</span><small>Effective: ' + escapeHtml(mapping.effectiveFrom || "—") +
          ' to ' + escapeHtml(mapping.effectiveTo || "Ongoing") +
          (mapping.employeeStatus ? ' · Employee: ' + escapeHtml(mapping.employeeStatus) : '') +
          '</small></div>' +
          (active ? '<div class="account-actions"><button class="secondary-button" type="button" data-biometric-deactivate="' +
            escapeHtml(mapping.mappingId) + '">Deactivate</button></div>' : '') +
          '</article>';
      }).join("") + '</div>';
    } catch (error) {
      list.innerHTML = '<p class="auth-message error">' + escapeHtml(error.message || "Could not load biometric mappings.") + '</p>';
    }
  }

  $("biometric-mapping-form").addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("save-biometric-mapping");
    button.disabled = true;
    button.textContent = "Saving…";
    message.hidden = true;
    try {
      await callPayrollApi({
        action: "saveBiometricMapping",
        sessionToken: session.token,
        deviceId: $("biometric-device-id").value.trim(),
        biometricUserId: $("biometric-user-id").value.trim(),
        employeeId: employeeSelect.value,
        effectiveFrom: $("biometric-effective-from").value,
        effectiveTo: $("biometric-effective-to").value
      });
      message.textContent = "Biometric mapping saved. The change was recorded in Audit logs.";
      message.className = "auth-message success";
      message.hidden = false;
      $("biometric-mapping-form").reset();
      await loadMappings();
    } catch (error) {
      message.textContent = error.message || "Could not save biometric mapping.";
      message.className = "auth-message error";
      message.hidden = false;
    } finally {
      button.disabled = false;
      button.textContent = "Save mapping";
    }
  });

  $("refresh-biometric-mappings").addEventListener("click", loadMappings);
  $("biometric-mappings-list").addEventListener("click", async event => {
    const button = event.target.closest("[data-biometric-deactivate]");
    if (!button) return;
    const mappingId = button.dataset.biometricDeactivate;
    if (!mappingId) return;
    if (!confirm("Deactivate this biometric mapping? This will preserve its history and stop it from being used for future matching.")) return;
    button.disabled = true;
    try {
      await callPayrollApi({
        action: "deactivateBiometricMapping",
        sessionToken: session.token,
        mappingId: mappingId
      });
      await loadMappings();
    } catch (error) {
      alert(error.message || "Could not deactivate the biometric mapping.");
      button.disabled = false;
    }
  });
  await loadEmployees();
  await loadMappings();
}

/* DELI ATTENDANCE IMPORT — BROWSER PARSE / READ-ONLY PREVIEW */
async function renderDeliAttendanceImportPage() {
  const page = $("page-content"), token = readSession().token;
  page.innerHTML = [
    '<style>',
    '.deli-files{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin:16px 0}',
    '.deli-file{border:1px dashed #cbd5e1;border-radius:10px;padding:13px;background:#fbfcfe}',
    '.deli-file label{display:block;font-size:12px;font-weight:700;margin-bottom:8px}',
    '.deli-file input{width:100%;font-size:12px}.deli-muted{font-size:12px;color:#64748b;line-height:1.55}',
    '.deli-warning{padding:12px;border-radius:9px;background:#fff7e8;color:#854d0e;font-size:12px;line-height:1.5;margin:12px 0}',
    '.deli-progress{border:1px solid #e2e8f0;border-radius:12px;padding:15px;margin:15px 0;background:#fff}',
    '.deli-progress-head{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:10px}',
    '.deli-progress-track{height:10px;background:#e9eef5;border-radius:20px;overflow:hidden}',
    '.deli-progress-fill{height:100%;width:0;background:#26966c;border-radius:20px;transition:width .2s ease}',
    '.deli-progress-meta{display:flex;justify-content:space-between;gap:12px;margin-top:8px;font-size:11px;color:#64748b}',
    '.deli-progress-steps{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;margin-top:14px}',
    '.deli-progress-step{font-size:11px;color:#94a3b8;padding-top:8px;border-top:3px solid #e2e8f0}',
    '.deli-progress-step.active{color:#1d4ed8;border-color:#3b82f6;font-weight:700}',
    '.deli-progress-step.done{color:#15803d;border-color:#16a34a}',
    '.deli-progress-step.failed{color:#b91c1c;border-color:#dc2626}',
    '@media(max-width:760px){.deli-progress-steps{grid-template-columns:1fr 1fr}.deli-progress-meta{flex-wrap:wrap}}',
    '.deli-controls{display:flex;gap:10px;align-items:end;flex-wrap:wrap}.deli-controls label{display:grid;gap:5px;font-size:12px;font-weight:700}',
    '.deli-controls input{padding:9px;border:1px solid #cbd5e1;border-radius:8px}',
    '.deli-metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:15px 0}',
    '.deli-metric{padding:12px;border:1px solid #e7ebf2;border-radius:9px;background:#f8fafc}',
    '.deli-metric strong{display:block;font-size:22px;color:#172554}.deli-metric span{font-size:11px;color:#64748b}',
    '.deli-table-wrap{overflow:auto;max-height:520px}.deli-table{width:100%;min-width:850px;border-collapse:collapse;font-size:12px}',
    '.deli-table th,.deli-table td{padding:9px;border-bottom:1px solid #e7ebf2;text-align:left;vertical-align:top}',
    '.deli-table th{position:sticky;top:0;background:#f8fafc}.deli-tag{font-size:10px;font-weight:700;color:#a34a12}',
    '.deli-raw{max-width:260px;white-space:normal}.deli-raw summary{cursor:pointer;color:#1d4ed8;font-weight:700}.deli-raw pre{white-space:pre-wrap;overflow-wrap:anywhere;font:11px/1.45 ui-monospace,monospace;background:#f8fafc;padding:8px;border-radius:6px}',
    '@media(max-width:760px){.deli-files{grid-template-columns:1fr}.deli-metrics{grid-template-columns:repeat(2,1fr)}}',
    '</style>',
    '<section class="content-card"><h2>Deli biometric attendance — import preview</h2>',
    '<p class="deli-muted">Select the three Deli reports for the same reporting period. SheetJS parses the workbooks in your browser. STIKI stores file fingerprints and source-row evidence with proposed events; a different authorized admin/developer account must review and approve before any attendance event is written.</p>',
    '<div class="deli-warning"><strong>Two-stage protection:</strong> parsing and submitting a preview never writes attendance events. A different authorized admin/developer account must review and approve the immutable batch before the approving account can commit it.</div>',
    '<div class="deli-files">',
    '<div class="deli-file"><label for="deli-record">1. Employee Attendance Record</label><input id="deli-record" type="file" accept=".xls,.xlsx"></div>',
    '<div class="deli-file"><label for="deli-abnormal">2. Abnormal Report</label><input id="deli-abnormal" type="file" accept=".xls,.xlsx"></div>',
    '<div class="deli-file"><label for="deli-stat">3. Attendance Report</label><input id="deli-stat" type="file" accept=".xls,.xlsx"></div>',
    '</div><div class="deli-controls"><label>Biometric device ID<input id="deli-device" value="DELI-01" maxlength="100"></label>',
    '<button class="primary-button" id="deli-run" type="button">Parse and validate preview</button>',
    '<button class="primary-button" id="deli-submit-review" type="button" disabled>Submit preview for review</button>',
    '<button class="secondary-button" id="deli-clear" type="button">Clear</button></div>',
    '<div class="deli-progress" id="deli-progress" hidden aria-live="polite"><div class="deli-progress-head"><strong id="deli-progress-title">Ready</strong><strong id="deli-progress-percent">0%</strong></div>',
    '<div class="deli-progress-track" role="progressbar" aria-label="Attendance preview progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" id="deli-progress-bar"><div class="deli-progress-fill" id="deli-progress-fill"></div></div>',
    '<div class="deli-progress-meta"><span id="deli-progress-detail">Waiting to start</span><span id="deli-progress-elapsed">Elapsed 0:00</span></div>',
    '<div class="deli-progress-steps" id="deli-progress-steps"><div class="deli-progress-step">1. Files</div><div class="deli-progress-step">2. SheetJS</div><div class="deli-progress-step">3. Parse reports</div><div class="deli-progress-step">4. Match IDs</div><div class="deli-progress-step">5. Build preview</div></div></div>',
    '<p id="deli-message" class="auth-message" role="status" hidden></p></section>',
    '<section class="content-card" id="deli-id-summary" hidden><h2>Biometric ID diagnostic</h2><p id="deli-id-summary-note" class="deli-muted"></p>',
    '<div class="deli-table-wrap"><table class="deli-table"><thead><tr><th>Biometric ID</th><th>Report name(s)</th><th>Dates</th><th>Days</th><th>Punch pairs</th><th>Mapping candidates</th></tr></thead><tbody id="deli-id-summary-body"></tbody></table></div>',
    '<p class="deli-muted">Read-only diagnostic. Candidate mappings are shown regardless of device or effective date; they are not treated as valid mappings.</p></section>',
    '<section class="content-card" id="deli-results" hidden><h2>Validation summary</h2><p id="deli-period" class="deli-muted"></p>',
    '<div class="deli-metrics"><div class="deli-metric"><strong id="deli-days">0</strong><span>Employee-days</span></div>',
    '<div class="deli-metric"><strong id="deli-pairs">0</strong><span>Punch pairs</span></div>',
    '<div class="deli-metric"><strong id="deli-matched">0</strong><span>Mapped days</span></div>',
    '<div class="deli-metric"><strong id="deli-issues">0</strong><span>Review items</span></div></div>',
    '<p id="deli-source-summary" class="deli-muted"></p><div class="deli-table-wrap"><table class="deli-table">',
    '<thead><tr><th>Biometric ID</th><th>Date</th><th>STIKI employee</th><th>Punch pairs</th><th>Raw punch cells</th><th>Abnormal note</th><th>Validation</th><th>Admin decision</th></tr></thead>',
    '<tbody id="deli-body"></tbody></table></div><p class="deli-muted">Deli statistic totals are reconciliation references only; they are not STIKI payroll calculations.</p></section>',
    '<section class="content-card" id="deli-review-queue"><div class="section-heading"><div><h2>Attendance import review queue</h2><p class="deli-muted">Review the stored preview and source evidence. Only the approving account can commit the batch.</p></div><button class="secondary-button" id="deli-refresh-queue" type="button">Refresh queue</button></div><div id="deli-review-message" class="deli-muted"></div><div class="deli-table-wrap"><table class="deli-table"><thead><tr><th>Batch</th><th>Period</th><th>Device</th><th>Events</th><th>Status</th><th>Submitted by</th><th>Approved by</th><th>Actions</th></tr></thead><tbody id="deli-review-body"></tbody></table></div><div id="deli-review-detail"></div></section>'
  ].join("");
  const $id = id => document.getElementById(id);
  const message = (text,type) => { $id("deli-message").textContent=text; $id("deli-message").className="auth-message"+(type?" "+type:""); $id("deli-message").hidden=false; };
  const MAX_EXCEPTION_EVIDENCE_CHARS = 18000;
  function canonicalValue(value) {
    if(value instanceof Date)return isNaN(value.getTime())?null:value.toISOString();
    if(value===null||value===undefined)return value===undefined?null:value;
    if(typeof value==="number")return Number.isFinite(value)?value:String(value);
    if(Array.isArray(value))return value.map(canonicalValue);
    if(typeof value==="object"){
      const result={};
      Object.keys(value).sort().forEach(key=>{if(value[key]!==undefined)result[key]=canonicalValue(value[key]);});
      return result;
    }
    return value;
  }
  function canonicalJson(value){return JSON.stringify(canonicalValue(value));}
  async function sha256Hex(value) {
    if(!window.crypto||!window.crypto.subtle||typeof TextEncoder==="undefined")
      throw new Error("Secure SHA-256 fingerprinting is unavailable in this browser. Open STIKI Payroll over HTTPS and retry.");
    const digest=await window.crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
    return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
  }
  function compactEvidenceCell(cell) {
    if(!cell)return null;
    return {sheet:cell.sheet||"",cell:cell.cell||"",row:cell.row||"",column:cell.column||"",raw:cell.raw??""};
  }
  function buildCompactExceptionEvidence(row,previewKey,deviceId) {
    const timeCard=row.timeCard;
    const abnormal=(row.ab||[]).map(item=>({
      id:item.id,date:item.date,beforeNoonIn:item.beforeNoonIn,beforeNoonOut:item.beforeNoonOut,
      afterNoonIn:item.afterNoonIn,afterNoonOut:item.afterNoonOut,lateRaw:item.lateRaw,
      earlyRaw:item.earlyRaw,totalMinutesRaw:item.totalMinutesRaw,remarkRaw:item.remarkRaw,
      source:{sheet:item.source&&item.source.sheet||"",row:item.source&&item.source.row||"",
        cells:(item.source&&item.source.cells||[]).map(compactEvidenceCell)}
    }));
    const timeCardEvidence=timeCard?{
      employeeId:timeCard.card&&timeCard.card.id||row.id,
      sheet:timeCard.card&&timeCard.card.source&&timeCard.card.source.sheet||"",
      identityRow:timeCard.card&&timeCard.card.source&&timeCard.card.source.identityRow||"",
      day:{date:timeCard.day.date,dateLabel:timeCard.day.dateLabel,slots:timeCard.day.slots,
        slotSources:Object.fromEntries(Object.entries(timeCard.day.slotSources||{}).map(([key,value])=>[key,compactEvidenceCell(value)])),
        source:timeCard.day.source||{}},
      monthlySummary:timeCard.card&&timeCard.card.summary?{
        values:{absence:timeCard.card.summary.absence,leave:timeCard.card.summary.leave,
          trip:timeCard.card.summary.trip,workDays:timeCard.card.summary.workDays,
          overtimeNormal:timeCard.card.summary.overtimeNormal,overtimeSpecial:timeCard.card.summary.overtimeSpecial,
          lateTimes:timeCard.card.summary.lateTimes,lateMinutes:timeCard.card.summary.lateMinutes,
          earlyTimes:timeCard.card.summary.earlyTimes,earlyMinutes:timeCard.card.summary.earlyMinutes},
        source:{sheet:timeCard.card.summary.source&&timeCard.card.summary.source.sheet||"",
          row:timeCard.card.summary.source&&timeCard.card.summary.source.row||"",
          cells:(timeCard.card.summary.source&&timeCard.card.summary.source.cells||[]).map(compactEvidenceCell)}
      }:null
    }:null;
    const stat=row.stat?{
      values:{worktimeNormal:row.stat.worktimeNormal,worktimeActual:row.stat.worktimeActual,
        lateTimes:row.stat.lateTimes,lateMinutes:row.stat.lateMinutes,earlyTimes:row.stat.earlyTimes,
        earlyMinutes:row.stat.earlyMinutes,otNormal:row.stat.otNormal,otHoliday:row.stat.otHoliday,
        workdayNormal:row.stat.workdayNormal,workdayActual:row.stat.workdayActual,
        absence:row.stat.absence,leave:row.stat.leave,trip:row.stat.trip},
      source:{sheet:row.stat.source&&row.stat.source.sheet||"",row:row.stat.source&&row.stat.source.row||"",
        cells:(row.stat.source&&row.stat.source.cells||[]).slice(0,16).map(compactEvidenceCell)}
    }:null;
    const comparison=row.biometricTimeCardComparison||{matched:[],unmatchedLeft:[],unmatchedRight:[]};
    const stikiBio=row.stikiBiometricComparison||{matched:[],unmatchedLeft:[],unmatchedRight:[]};
    const stikiCard=row.stikiTimeCardComparison||{matched:[],unmatchedLeft:[],unmatchedRight:[]};
    return {
      schema:"STIKI_DELI_EXCEPTION_EVIDENCE_V1",previewKey,deviceId,biometricUserId:row.id,
      employeeId:row.mapped&&row.mapped.employeeId||"",workDate:row.date,
      mapping:row.mapped?{employeeId:row.mapped.employeeId,biometricUserId:row.mapped.biometricUserId,
        deviceId:row.mapped.deviceId,status:row.mapped.status,effectiveFrom:row.mapped.effectiveFrom,
        effectiveTo:row.mapped.effectiveTo}:null,
      biometric:{sourceRowMissing:!!row.sourceRowMissing,pairs:row.pairs||[],
        punches:(row.punches||[]).map(item=>({value:item.value,sequence:item.sequence,source:item.source})),
        rawCells:(row.rawCells||[]).map(cell=>({sheetRow:cell.sheetRow,sheetCell:cell.sheetCell,raw:cell.raw,
          times:cell.times,unmatchedTimes:cell.unmatchedTimes,malformedTokens:cell.malformedTokens||[]}))},
      abnormal,timeCard:timeCardEvidence,stat,
      shiftSetting:row.shiftCell?{date:row.shiftCell.cell.date,raw:row.shiftCell.cell.raw,
        source:compactEvidenceCell(row.shiftCell.cell.source)}:null,
      scheduleContext:row.scheduleContextComparison||null,
      holidayReference:(row.holidayContext||[]).map(item=>({holidayId:item.holidayId,holidayDate:item.holidayDate,holidayName:item.holidayName,holidayType:item.holidayType,region:item.region,status:item.status})),
      stiki:(row.stiki||[]).map(event=>({employeeId:event.employeeId,eventType:event.eventType,
        eventAt:event.eventAt,workDate:event.workDate,source:event.source,eventId:event.eventId||""})),
      reconciliation:{
        biometricTimeCard:{matched:comparison.matched.length,
          biometricOnly:comparison.unmatchedLeft.map(item=>({token:item.token,source:item.source})),
          timeCardOnly:comparison.unmatchedRight.map(item=>({token:item.token,slot:item.slot,source:item.source}))},
        stikiBiometric:{matched:stikiBio.matched.length,stikiOnly:stikiBio.unmatchedLeft.map(item=>({token:item.token,eventType:item.eventType,source:item.source}))},
        stikiTimeCard:{matched:stikiCard.matched.length,stikiOnly:stikiCard.unmatchedLeft.map(item=>({token:item.token,eventType:item.eventType,source:item.source}))},
        abnormalTimeCard:(row.abnormalTimeCardComparisons||[]).map(item=>({
          field:item.field,abnormalToken:item.abnormalToken,cardToken:item.cardToken,match:item.match,
          abnormalSource:compactEvidenceCell(item.abnormalSource),timeCardSource:compactEvidenceCell(item.timeCardSource)})),
        stikiSequenceIssues:row.stikiSequenceIssues||[]
      },
      issues:row.issues||[]
    };
  }
  let progressStartedAt=0, progressTimer=null, currentProgressStep=0;
  const progressSteps=["Files","SheetJS","Parse reports","Match IDs","Build preview"];
  function updateProgress(percent,title,detail,activeStep,state="active") {
    currentProgressStep=activeStep;
    const panel=$id("deli-progress");panel.hidden=false;
    $id("deli-progress-title").textContent=title;$id("deli-progress-percent").textContent=percent+"%";
    $id("deli-progress-fill").style.width=percent+"%";
    const bar=$id("deli-progress-bar");bar.setAttribute("aria-valuenow",String(percent));
    $id("deli-progress-detail").textContent=detail;
    const elapsed=Math.max(0,Math.floor((Date.now()-progressStartedAt)/1000));
    $id("deli-progress-elapsed").textContent="Elapsed "+Math.floor(elapsed/60)+":"+String(elapsed%60).padStart(2,"0");
    [...$id("deli-progress-steps").children].forEach((node,index)=>{
      node.className="deli-progress-step"+(index<activeStep?" done":index===activeStep?" "+state:"");
      if(index<activeStep)node.textContent="✓ "+(index+1)+". "+progressSteps[index];
      else node.textContent=(index+1)+". "+progressSteps[index];
    });
  }
  function finishProgress(ok,detail) {
    if(progressTimer){clearInterval(progressTimer);progressTimer=null;}
    updateProgress(ok?100:Number($id("deli-progress-bar").getAttribute("aria-valuenow")||0),ok?"Preview ready":"Preview stopped",detail,ok?5:currentProgressStep,ok?"done":"failed");
    if(ok)[...$id("deli-progress-steps").children].forEach((node,index)=>{node.className="deli-progress-step done";node.textContent="✓ "+(index+1)+". "+progressSteps[index];});
  }
  $id("deli-clear").addEventListener("click",()=>{["deli-record","deli-abnormal","deli-stat"].forEach(id=>$id(id).value="");$id("deli-results").hidden=true;$id("deli-id-summary").hidden=true;$id("deli-id-summary-body").innerHTML="";$id("deli-message").hidden=true;$id("deli-progress").hidden=true;if(progressTimer){clearInterval(progressTimer);progressTimer=null;}});
  let latestBatchDraft=null;
  async function deliFileSha256(file) {
    if(!window.crypto||!window.crypto.subtle)throw Error("Secure file fingerprinting is unavailable in this browser.");
    const digest=await window.crypto.subtle.digest("SHA-256",await file.arrayBuffer());
    return [...new Uint8Array(digest)].map(value=>value.toString(16).padStart(2,"0")).join("");
  }
  async function refreshDeliReviewQueue() {
    const body=$id("deli-review-body"),note=$id("deli-review-message");
    if(!body)return;
    body.innerHTML="<tr><td colspan=\"8\">Loading review queue…</td></tr>";
    try{
      const result=await callPayrollApi("listDeliAttendanceImportBatches",{sessionToken:token,limit:100});
      const batches=Array.isArray(result.batches)?result.batches:[];
      note.textContent=batches.length+" import batch(es) found.";
      body.innerHTML=batches.map(batch=>{
        const actions=[
          '<button class="secondary-button" type="button" data-deli-view="'+esc(batch.batchId)+'">View evidence</button>',
          batch.status==="PENDING_REVIEW"?'<button class="secondary-button" type="button" data-deli-approve="'+esc(batch.batchId)+'">Approve</button>':"",
          batch.status==="PENDING_REVIEW"?'<button class="secondary-button" type="button" data-deli-reject="'+esc(batch.batchId)+'">Reject</button>':"",
          batch.status==="APPROVED"?'<button class="primary-button" type="button" data-deli-commit="'+esc(batch.batchId)+'">Commit</button>':""
        ].filter(Boolean).join(" ");
        return "<tr><td>"+esc(batch.batchId.slice(0,8))+"</td><td>"+esc(batch.periodStart+" to "+batch.periodEnd)+"</td><td>"+esc(batch.deviceId)+"</td><td>"+Number(batch.eventCount||0)+"</td><td>"+esc(batch.status)+"</td><td>"+esc(batch.submittedBy)+"</td><td>"+esc(batch.approvedBy||"—")+"</td><td>"+actions+"</td></tr>";
      }).join("")||'<tr><td colspan="8">No Deli import batches have been submitted.</td></tr>';
    }catch(error){note.textContent=error.message||"Could not load review queue.";body.innerHTML="";}
  }
  async function showDeliBatchEvidence(batchId) {
    const target=$id("deli-review-detail");
    target.textContent="Loading batch evidence…";
    try{
      const result=await callPayrollApi("getDeliAttendanceImportBatch",{sessionToken:token,batchId});
      const batch=result.batch,events=Array.isArray(batch.events)?batch.events:[];
      const files=Array.isArray(batch.sourceFiles)?batch.sourceFiles:[];
      target.innerHTML='<h3>Batch evidence — '+esc(batch.batchId)+'</h3>'+
        '<p class="deli-muted">Status: '+esc(batch.status)+' · Fingerprint: '+esc(batch.previewFingerprint)+'</p>'+
        '<p class="deli-muted">Submitted by '+esc(batch.submittedBy)+' at '+esc(batch.submittedAt)+' · Approved by '+esc(batch.approvedBy||"Not yet approved")+'</p>'+
        '<h4>Source files</h4><ul>'+files.map(file=>'<li>'+esc(file.name)+' · '+esc(file.size)+' bytes · SHA-256 '+esc(file.sha256)+'</li>').join("")+'</ul>'+
        '<div class="deli-table-wrap"><table class="deli-table"><thead><tr><th>Employee</th><th>Work date</th><th>Event</th><th>Timestamp</th><th>Source row</th><th>Evidence</th><th>Result</th></tr></thead><tbody>'+
        events.map(item=>'<tr><td>'+esc(item.employeeId)+' / '+esc(item.biometricUserId)+'</td><td>'+esc(item.workDate)+'</td><td>'+esc(item.eventType)+'</td><td>'+esc(item.eventAt)+'</td><td>'+esc(item.sourceFileName)+' · '+esc(item.sourceSheet)+' · '+esc(item.sourceRow)+'</td><td><details class="deli-raw"><summary>View raw evidence</summary><pre>'+esc(JSON.stringify(item.sourceEvidence,null,2))+'</pre></details></td><td>'+esc(item.status)+' '+esc(item.resultNote||"")+'</td></tr>').join("")+
        '</tbody></table></div>';
    }catch(error){target.textContent=error.message||"Could not load batch evidence.";}
  }
  async function submitDeliPreviewForReview() {
    if(!latestBatchDraft)throw Error("Run the Deli preview again before submitting it for review.");
    const {files,period,device,rows,recordSheetName}=latestBatchDraft;
    const blockers=rows.filter(row=>{
      if(!row.rawCells||!row.rawCells.length)return false;
      const decision=latestBatchDraft.resolutions.get(latestBatchDraft.previewKeyFor(row));
      return !row.mapped||!row.pairs.length||row.incomplete||row.unreadable||row.sourceRowMissing||
        (row.issues.length&&(!decision||decision.classification!=="ACCEPTED_WITH_EVIDENCE"));
    });
    if(blockers.length){
      throw Error(blockers.length+" punch row(s) still need a valid mapping, complete punches, or an ACCEPTED_WITH_EVIDENCE decision. Resolve them before submitting.");
    }
    const events=[];
    const fileHash=await deliFileSha256(files[0]);
    for(const row of rows){
      if(!row.mapped||!row.pairs.length)continue;
      const punches=[];
      (row.rawCells||[]).forEach(cell=>(cell.times||[]).forEach(time=>punches.push({time:String(time),cell:cell})));
      if(punches.length<2||punches.length%2)throw Error("Incomplete punch sequence for biometric ID "+row.id+" on "+row.date+".");
      const schedule=row.schedule;
      const toMinutes=value=>{const parts=String(value||"").split(":").map(Number);return parts.length>=2?parts[0]*60+parts[1]:NaN;};
      const shiftStart=schedule&&schedule.shift?toMinutes(schedule.shift.startTime):NaN;
      const shiftEnd=schedule&&schedule.shift?toMinutes(schedule.shift.endTime):NaN;
      const overnight=Number.isFinite(shiftStart)&&Number.isFinite(shiftEnd)&&shiftEnd<shiftStart;
      let crossedMidnight=false,previousMinutes=null;
      punches.forEach((punch,index)=>{
        const parts=punch.time.split(":");
        const hour=Number(parts[0]),minute=Number(parts[1]),second=Number(parts[2]||0);
        if(!Number.isInteger(hour)||hour<0||hour>23||!Number.isInteger(minute)||minute<0||minute>59||!Number.isInteger(second)||second<0||second>59){
          throw Error("Invalid parsed punch time for "+row.id+" on "+row.date+".");
        }
        const currentMinutes=hour*60+minute;
        if(overnight&&previousMinutes!==null&&currentMinutes<previousMinutes)crossedMidnight=true;
        previousMinutes=currentMinutes;
        let eventDate=row.date;
        if(crossedMidnight){
          const next=new Date(row.date+"T00:00:00Z");next.setUTCDate(next.getUTCDate()+1);eventDate=next.toISOString().slice(0,10);
        }
        const eventType=index===0?"TIME_IN":index===punches.length-1?"TIME_OUT":index%2===1?"BREAK_START":"BREAK_END";
        const decision=latestBatchDraft.resolutions.get(latestBatchDraft.previewKeyFor(row));
        events.push({
          employeeId:row.mapped.employeeId,
          biometricUserId:row.id,
          workDate:row.date,
          eventType:eventType,
          eventAt:eventDate+"T"+String(hour).padStart(2,"0")+":"+String(minute).padStart(2,"0")+":"+String(second).padStart(2,"0")+"+08:00",
          sourceFileName:files[0].name,
          sourceFileSha256:fileHash,
          sourceSheet:recordSheetName,
          sourceRow:punch.cell.sheetRow,
          sourceEvidence:{
            rawCell:punch.cell.raw,
            rawLines:punch.cell.lines,
            parsedTimes:punch.cell.times,
            punchIndex:index+1,
            employeeName:row.name||"",
            abnormalRows:row.ab||[],
            previewIssues:row.issues||[],
            exceptionDecision:decision?{classification:decision.classification,reason:decision.reason||""}:null
          }
        });
      });
    }
    if(!events.length)throw Error("No valid mapped punch events are available to submit.");
    if(events.length>500)throw Error("This preview contains "+events.length+" events. Split the source reporting period into smaller batches of 500 events or fewer.");
    const sourceFiles=[];
    for(const file of files)sourceFiles.push({name:file.name,size:file.size,sha256:await deliFileSha256(file)});
    const result=await callPayrollApi("createDeliAttendanceImportBatch",{
      sessionToken:token,deviceId:device,periodStart:period.start,periodEnd:period.end,
      sourceFiles:sourceFiles,events:events,blockingIssues:[]
    });
    latestBatchDraft=null;
    $id("deli-submit-review").disabled=true;
    message("Preview submitted for independent review. Batch "+result.batchId+". No attendance events have been written.","success");
    await refreshDeliReviewQueue();
  }
  $id("deli-clear").addEventListener("click",()=>{["deli-record","deli-abnormal","deli-stat"].forEach(id=>$id(id).value="");latestBatchDraft=null;$id("deli-submit-review").disabled=true;$id("deli-results").hidden=true;$id("deli-id-summary").hidden=true;$id("deli-id-summary-body").innerHTML="";$id("deli-message").hidden=true;$id("deli-progress").hidden=true;if(progressTimer){clearInterval(progressTimer);progressTimer=null;}});
  ["deli-record","deli-abnormal","deli-stat","deli-device"].forEach(id=>$id(id).addEventListener("change",()=>{latestBatchDraft=null;$id("deli-submit-review").disabled=true;message("Source files or device changed. Run the preview again before submitting.","error");}));
  let XLSXLib = null;
  const text = v => v===null||v===undefined?"":String(v).replace(/\r/g,"\n").trim();
  function periodOf(wb) {
    // Reporting period is in header rows; avoid converting entire worksheets.
    for(const sn of wb.SheetNames){
      const a=XLSXLib.utils.sheet_to_json(wb.Sheets[sn],{header:1,raw:true,defval:"",range:"A1:AZ8"});
      for(const row of a) for(const v of row){
        const m=text(v).match(/(\d{4}-\d{2}-\d{2})\s*[~\-]\s*(\d{4}-\d{2}-\d{2})/);
        if(m)return {start:m[1],end:m[2]};
      }
    }
    return null;
  }
  function datesOf(p) {
    const a=new Date(p.start+"T00:00:00Z"),b=new Date(p.end+"T00:00:00Z"),out=[];
    if(!Number.isFinite(a.getTime())||!Number.isFinite(b.getTime())||b<a)throw Error("Invalid reporting period.");
    for(let d=new Date(a);d<=b&&out.length<63;d.setUTCDate(d.getUTCDate()+1))out.push(d.toISOString().slice(0,10));
    if(!out.length||out.length>62)throw Error("Reporting period is outside the supported range.");
    return out;
  }
  function punch(value) {
    const raw=text(value),lines=raw.split(/\n+/).map(s=>s.trim()).filter(Boolean),times=[],malformedTokens=[];
    const timePattern=/(?:^|\s)((?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:\.\d+)?)(?=$|\s)/g;
    const validToken=/^(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:\.\d+)?$/;
    lines.forEach(line=>{
      let match;
      while((match=timePattern.exec(line))!==null){
        const parts=match[1].split(":");
        times.push(parts[0].padStart(2,"0")+":"+parts[1]+(parts[2]?":"+parts[2]:""));
      }
      timePattern.lastIndex=0;
      line.split(/\s+/).filter(token=>token.includes(":")&&!validToken.test(token)).forEach(token=>malformedTokens.push({line,token}));
    });
    const pairs=[];for(let j=0;j+1<times.length;j+=2)pairs.push({in:times[j],out:times[j+1]});
    return {raw,lines,times,pairs,unmatchedTimes:times.length%2?times.slice(-1):[],incomplete:times.length%2===1,malformedTokens,unreadable:lines.length>0&&(times.length===0||malformedTokens.length>0)};
  }
  function parseRecord(wb,p) {
    const sn=wb.SheetNames.find(n=>/employee attendance record/i.test(n));if(!sn)throw Error("Employee Attendance Record sheet not found.");
    const rows=XLSXLib.utils.sheet_to_json(wb.Sheets[sn],{header:1,raw:true,defval:""}),dates=datesOf(p),out=[];
    for(let i=0;i<rows.length;){
      const r=rows[i]||[],ix=r.findIndex(v=>/^user id\s*:?$/i.test(text(v)));if(ix<0){i++;continue;}
      const id=text(r[ix+1]),ni=r.findIndex(v=>/^name\s*:?$/i.test(text(v))),name=ni<0?"":text(r[ni+1]),hdr=rows[i+1]||[];
      const cols=[];let cursor=0;
      for(let c=0;c<hdr.length;c++){const n=Number(hdr[c]);if(Number.isInteger(n)&&n>=1&&n<=31){while(cursor<dates.length&&Number(dates[cursor].slice(8,10))!==n)cursor++;if(cursor<dates.length){cols.push({c,date:dates[cursor]});cursor++;}}}
      if(cols.length!==dates.length)throw Error("Could not align date columns for biometric ID "+id+".");
      let end=i+2;while(end<rows.length&&!(rows[end]||[]).some(v=>/^user id\s*:?$/i.test(text(v))))end++;
      cols.forEach(col=>{const pairs=[],rawCells=[],punches=[],unmatchedTimes=[];let incomplete=false,unreadable=false;for(let rr=i+2;rr<end;rr++){const cellValue=(rows[rr]||[])[col.c];if(text(cellValue)==="")continue;const x=punch(cellValue),cell=XLSXLib.utils.encode_cell({r:rr,c:col.c});rawCells.push({sheetRow:rr+1,sheetCell:cell,raw:x.raw,lines:x.lines,times:x.times,unmatchedTimes:x.unmatchedTimes,malformedTokens:x.malformedTokens});x.times.forEach((value,index)=>punches.push({value,sequence:index+1,source:{sheet:sn,row:rr+1,column:col.c+1,cell,raw:cellValue}}));pairs.push(...x.pairs);incomplete=incomplete||x.incomplete;unreadable=unreadable||x.unreadable;unmatchedTimes.push(...x.unmatchedTimes.map(value=>({sheetRow:rr+1,sheetCell:cell,value})));}
        if(rawCells.length)out.push({id,name,date:col.date,pairs,punches,incomplete,unreadable,rawCells,unmatchedTimes,sourceRowMissing:false});});
      i=end;
    }
    if(!out.length)throw Error("No punch records found in Employee Attendance Record.");
    return out;
  }
  function cellSource(sheet,row,col,value) {
    return {sheet,cell:XLSXLib.utils.encode_cell({r:row,c:col}),row:row+1,column:col+1,raw:value};
  }
  function dateValue(value,period,dayHint) {
    if(value instanceof Date&&!isNaN(value.getTime()))return value.toISOString().slice(0,10);
    const s=text(value),iso=s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if(iso)return iso[1]+"-"+String(iso[2]).padStart(2,"0")+"-"+String(iso[3]).padStart(2,"0");
    const n=Number(dayHint||s.match(/\b(\d{1,2})\b/)?.[1]||s);
    if(Number.isInteger(n)&&n>=1&&n<=31){
      const dates=datesOf(period),match=dates.find(d=>Number(d.slice(8,10))===n);
      return match||"";
    }
    return "";
  }
  function parseAbnormal(wb,period) {
    const sn=wb.SheetNames.find(n=>/abnormal report/i.test(n));if(!sn)throw Error("Abnormal Report sheet not found.");
    const rows=XLSXLib.utils.sheet_to_json(wb.Sheets[sn],{header:1,raw:true,defval:""}),out=[];
    for(let i=4;i<rows.length;i++){const r=rows[i]||[],id=text(r[0]);if(!id||!r[3])continue;
      const date=dateValue(r[3],period);if(!date)continue;
      out.push({id,name:text(r[1]),department:text(r[2]),date,
        beforeNoonIn:r[4],beforeNoonOut:r[5],afterNoonIn:r[6],afterNoonOut:r[7],
        lateRaw:r[8],earlyRaw:r[9],totalMinutesRaw:r[10],remarkRaw:r[11],
        late:text(r[8]),early:text(r[9]),remark:text(r[11]),
        rawRow:r.slice(0,12),source:{sheet:sn,row:i+1,cells:r.slice(0,12).map((v,c)=>cellSource(sn,i,c,v))}});
    }
    return out;
  }
  function parseStats(wb) {
    const sn=wb.SheetNames.find(n=>/attendance statistic table/i.test(n));if(!sn)throw Error("Attendance Statistic Table missing from Attendance Report.");
    const rows=XLSXLib.utils.sheet_to_json(wb.Sheets[sn],{header:1,raw:true,defval:""}),out=[];
    for(let i=4;i<rows.length;i++){
      const r=rows[i]||[];
      if(!text(r[0]))continue;
      const workdayText=text(r[11]);
      const workdayMatch=workdayText.match(/^\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*$/);
      const workdayNormal=workdayMatch?Number(workdayMatch[1]):null;
      const workdayActual=workdayMatch?Number(workdayMatch[2]):null;
      out.push({
        id:text(r[0]),name:text(r[1]),department:text(r[2]),rawRow:r.slice(),
        worktimeNormal:r[3],worktimeActual:r[4],lateTimes:r[5],lateMinutes:r[6],
        earlyTimes:r[7],earlyMinutes:r[8],otNormal:r[9],otHoliday:r[10],
        workdayRaw:r[11],workdayNormal,workdayActual,
        trip:r[12],absence:r[13],leave:r[14],workRate:r[15],
        additionalPay:{normal:r[16],overtime:r[17],allowance:r[18]},
        leavePay:{lateEarly:r[19],noPaidLeave:r[20],deduction:r[21]},
        payroll:r[22],remark:r[23],
        source:{sheet:sn,row:i+1,cells:r.map((v,c)=>cellSource(sn,i,c,v))}});
    }
    return out;
  }
  function parseTimeCards(wb,period) {
    const wanted=wb.SheetNames.filter(n=>/^(?:\d+\s*,|\d+$)/.test(n.trim()));
    if(!wanted.length)throw Error("Individual employee time-card worksheets were not found in Attendance Report.");
    const slots=[["beforeNoonIn",1],["beforeNoonOut",3],["afterNoonIn",6],["afterNoonOut",8],["overtimeIn",10],["overtimeOut",12]];
    const out=[],dates=datesOf(period);
    wanted.forEach(sn=>{
      const rows=XLSXLib.utils.sheet_to_json(wb.Sheets[sn],{header:1,raw:true,defval:""});
      [0,15,30].forEach(start=>{
        const header=rows[3]||[],identityRow=rows[4]||[];
        const name=text(header[start+9]),id=text(identityRow[start+9]),department=text(header[start+1]);
        if(!id)return;
        const daily=[];
        for(let rr=12;rr<42;rr++){
          const row=rows[rr]||[],label=text(row[start]);if(!label)continue;
          const day=Number(label.match(/^\s*(\d{1,2})/)?.[1]);const date=dates.find(d=>Number(d.slice(8,10))===day);
          if(!date)continue;
          const values={},sources={};
          slots.forEach(([key,offset])=>{values[key]=row[start+offset]??"";sources[key]=cellSource(sn,rr,start+offset,values[key]);});
          daily.push({date,dateLabel:label,slots:values,slotSources:sources,rawRow:row.slice(start,start+15),
            source:{sheet:sn,row:rr+1,blockStartColumn:start+1,dateCell:cellSource(sn,rr,start,row[start])}});
        }
        const summaryRow=rows[7]||[];
        out.push({id,name,department,days:daily,summary:{
          absence:summaryRow[start],leave:summaryRow[start+1],trip:summaryRow[start+2],
          workDays:summaryRow[start+4],overtimeNormal:summaryRow[start+5],
          overtimeSpecial:summaryRow[start+7],lateTimes:summaryRow[start+8],
          lateMinutes:summaryRow[start+9],earlyTimes:summaryRow[start+11],
          earlyMinutes:summaryRow[start+13],raw:summaryRow.slice(start,start+15),
          source:{sheet:sn,row:8,blockStartColumn:start+1,cells:summaryRow.slice(start,start+15).map((v,c)=>cellSource(sn,7,start+c,v))}},
          source:{sheet:sn,identityRow:5,blockStartColumn:start+1}});
      });
    });
    if(!out.length)throw Error("No employee time-card blocks could be parsed.");
    return out;
  }
  function parseShiftSettings(wb,period) {
    const sn=wb.SheetNames.find(n=>/shift setting table/i.test(n));if(!sn)throw Error("Shift Setting Table missing from Attendance Report.");
    const rows=XLSXLib.utils.sheet_to_json(wb.Sheets[sn],{header:1,raw:true,defval:""}),out=[];
    const dates=datesOf(period);let headerIndex=-1,dateColumns=[];
    for(let rr=0;rr<Math.min(rows.length,12);rr++){
      const found=[];(rows[rr]||[]).forEach((v,c)=>{const d=dateValue(v,period);if(d)found.push({column:c,date:d});});
      if(found.length>dateColumns.length){headerIndex=rr;dateColumns=found;}
    }
    if(headerIndex<0||!dateColumns.length)throw Error("Could not locate date columns in Shift Setting Table.");
    for(let rr=headerIndex+1;rr<rows.length;rr++){
      const row=rows[rr]||[],id=text(row[0]);if(!id)continue;
      const cells=dateColumns.map(item=>({date:item.date,raw:row[item.column]??"",source:cellSource(sn,rr,item.column,row[item.column]??"")}));
      out.push({id,name:text(row[1]),department:text(row[2]),cells,source:{sheet:sn,row:rr+1}});
    }
    return out;
  }
  function timeOfDayToken(value) {
    if(value===null||value===undefined||text(value)==="")return "";
    if(typeof value==="string"){
      const match=text(value).match(/(?:^|\s)([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.(\d+))?)?(?=$|\s)/);
      if(!match)return "";
      const fraction=(match[4]||"").replace(/0+$/,"");
      return match[1].padStart(2,"0")+":"+match[2]+":"+(match[3]||"00")+(fraction?"."+fraction:"");
    }
    let milliseconds=NaN;
    if(value instanceof Date&&!isNaN(value.getTime()))milliseconds=((value.getUTCHours()*60+value.getUTCMinutes())*60+value.getUTCSeconds())*1000+value.getUTCMilliseconds();
    else if(typeof value==="number"&&Number.isFinite(value))milliseconds=Math.round((((value%1)+1)%1)*86400000);
    if(!Number.isFinite(milliseconds))return "";
    milliseconds=((milliseconds%86400000)+86400000)%86400000;
    const hour=Math.floor(milliseconds/3600000),minute=Math.floor(milliseconds%3600000/60000),second=Math.floor(milliseconds%60000/1000),ms=milliseconds%1000;
    const fraction=String(ms).padStart(3,"0").replace(/0+$/,"");
    return String(hour).padStart(2,"0")+":"+String(minute).padStart(2,"0")+":"+String(second).padStart(2,"0")+(fraction?"."+fraction:"");
  }
  function eventTimeToken(value) {
    const match=text(value).match(/T([01]?\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.(\d+))?/);
    if(!match)return "";
    const fraction=(match[4]||"").replace(/0+$/,"");
    return match[1].padStart(2,"0")+":"+match[2]+":"+match[3]+(fraction?"."+fraction:"");
  }
  function compareTimestampOccurrences(left,right) {
    const remaining=new Map();right.forEach(item=>{if(!remaining.has(item.token))remaining.set(item.token,[]);remaining.get(item.token).push(item);});
    const matched=[],unmatchedLeft=[];left.forEach(item=>{const bucket=remaining.get(item.token);if(bucket&&bucket.length)matched.push({left:item,right:bucket.shift()});else unmatchedLeft.push(item);});
    const unmatchedRight=[];remaining.forEach(bucket=>unmatchedRight.push(...bucket));return {matched,unmatchedLeft,unmatchedRight};
  }
  function esc(v){return escapeHtml(v===null||v===undefined?"":v);}
  const yieldToBrowser=()=>new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)));
  async function loadSheetJs(){
    if(window.XLSX&&typeof window.XLSX.read==="function"){
      XLSXLib=window.XLSX;
      return XLSXLib;
    }
    if(XLSXLib&&typeof XLSXLib.read==="function")return XLSXLib;

    const selector='script[data-stiki-sheetjs="0.20.3"]';
    let script=document.querySelector(selector);

    // A previous attempt may have left behind a loaded/failed tag without
    // initializing the global. Reusing its already-fired events would hang.
    if(script&&(!script.dataset.stikiState||script.dataset.stikiState==="loaded"||script.dataset.stikiState==="failed")){
      script.remove();
      script=null;
    }

    await new Promise((resolve,reject)=>{
      let settled=false;
      let timeoutId=null;
      const finish=(error)=>{
        if(settled)return;
        settled=true;
        if(timeoutId!==null)clearTimeout(timeoutId);
        if(error){
          if(script&&script.dataset.stikiState!=="loaded")script.remove();
          reject(error);
        }else if(window.XLSX&&typeof window.XLSX.read==="function"){
          if(script)script.dataset.stikiState="loaded";
          resolve();
        }else{
          if(script)script.remove();
          reject(Error("SheetJS script loaded, but window.XLSX.read is unavailable. The CDN build did not initialize in this Apps Script frame."));
        }
      };

      if(!script){
        script=document.createElement("script");
        script.src="https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js";
        script.async=true;
        script.dataset.stikiSheetjs="0.20.3";
        script.dataset.stikiState="loading";
      }

      script.addEventListener("load",()=>finish(null),{once:true});
      script.addEventListener("error",()=>{
        script.dataset.stikiState="failed";
        finish(Error("SheetJS browser build failed to load from the CDN. Check the Apps Script frame's network/console errors."));
      },{once:true});

      timeoutId=setTimeout(()=>{
        script.dataset.stikiState="failed";
        finish(Error("SheetJS browser build did not initialize within 30 seconds. The app frame may be blocking the CDN script."));
      },30000);

      // Append only newly-created tags. An existing tag is already in flight.
      if(!script.isConnected)document.head.appendChild(script);

      // Covers a script that completed between the initial check and listeners.
      if(window.XLSX&&typeof window.XLSX.read==="function")finish(null);
    });

    XLSXLib=window.XLSX;
    return XLSXLib;
  }
  $id("deli-submit-review").addEventListener("click",async()=>{
    const button=$id("deli-submit-review");button.disabled=true;button.textContent="Submitting…";
    try{await submitDeliPreviewForReview();}
    catch(error){message(error.message||"Could not submit Deli preview.","error");button.disabled=false;}
    finally{button.textContent="Submit preview for review";}
  });
  $id("deli-refresh-queue").addEventListener("click",refreshDeliReviewQueue);
  $id("deli-review-body").addEventListener("click",async event=>{
    const button=event.target.closest("[data-deli-view],[data-deli-approve],[data-deli-reject],[data-deli-commit]");
    if(!button)return;
    const batchId=button.getAttribute("data-deli-view")||button.getAttribute("data-deli-approve")||
      button.getAttribute("data-deli-reject")||button.getAttribute("data-deli-commit");
    button.disabled=true;
    try{
      if(button.hasAttribute("data-deli-view")){
        await showDeliBatchEvidence(batchId);
      }else if(button.hasAttribute("data-deli-approve")){
        if(!window.confirm("Approve this exact Deli preview? A different account from the uploader is required. Attendance events will not be written yet."))return;
        await callPayrollApi("approveDeliAttendanceImportBatch",{sessionToken:token,batchId:batchId});
        await showDeliBatchEvidence(batchId);
        await refreshDeliReviewQueue();
      }else if(button.hasAttribute("data-deli-reject")){
        const reason=window.prompt("Enter the reason for rejecting this import batch:");
        if(!reason||!reason.trim())return;
        await callPayrollApi("rejectDeliAttendanceImportBatch",{sessionToken:token,batchId:batchId,reason:reason.trim()});
        await showDeliBatchEvidence(batchId);
        await refreshDeliReviewQueue();
      }else if(button.hasAttribute("data-deli-commit")){
        if(!window.confirm("Commit the approved Deli attendance events into Attendance_Events? The approving account must be signed in."))return;
        const result=await callPayrollApi("commitDeliAttendanceImportBatch",{sessionToken:token,batchId:batchId});
        await showDeliBatchEvidence(batchId);
        await refreshDeliReviewQueue();
        message("Batch committed: "+result.committedEvents+" event(s), "+result.duplicateCount+" duplicate(s) skipped.","success");
      }
    }catch(error){
      $id("deli-review-message").textContent=error.message||"The requested review action failed.";
    }finally{button.disabled=false;}
  });
  refreshDeliReviewQueue();
  $id("deli-run").addEventListener("click",async()=>{
    const btn=$id("deli-run");btn.disabled=true;btn.textContent="Parsing…";latestBatchDraft=null;$id("deli-submit-review").disabled=true;$id("deli-results").hidden=true;$id("deli-id-summary").hidden=true;$id("deli-id-summary-body").innerHTML="";
    progressStartedAt=Date.now();if(progressTimer)clearInterval(progressTimer);progressTimer=setInterval(()=>{const elapsed=Math.max(0,Math.floor((Date.now()-progressStartedAt)/1000));$id("deli-progress-elapsed").textContent="Elapsed "+Math.floor(elapsed/60)+":"+String(elapsed%60).padStart(2,"0");},1000);
    updateProgress(3,"Checking selected files","Validating the three report files and device ID",0);
    await yieldToBrowser();
    try{
      const fs=["deli-record","deli-abnormal","deli-stat"].map(id=>$id(id).files[0]);
      if(fs.some(f=>!f))throw Error("Choose all three Deli reports.");
      fs.forEach(f=>{if(f.size>15*1024*1024)throw Error(f.name+" exceeds 15 MB.");if(!/\.(xls|xlsx)$/i.test(f.name))throw Error(f.name+" is not an XLS/XLSX workbook.");});
      const device=text($id("deli-device").value);if(!device)throw Error("Enter the mapped biometric device ID.");
      updateProgress(10,"Loading SheetJS","Loading spreadsheet parser (30-second safety timeout)",1);
      message("Loading SheetJS from the pinned CDN…","");
      await yieldToBrowser();
      await loadSheetJs();
      const books=[];
      for(let i=0;i<fs.length;i++){
        updateProgress(22+Math.round(i*10/3),"Reading workbooks","Reading report "+(i+1)+" of 3: "+fs[i].name,2);
        await yieldToBrowser();
        const buffer=await fs[i].arrayBuffer();
        books.push(XLSXLib.read(buffer,{type:"array",cellDates:true}));
        await yieldToBrowser();
      }
      updateProgress(35,"Checking report periods","Scanning workbook header rows only",2);
      await yieldToBrowser();
      const p=books.map(periodOf),period=p.find(Boolean);if(!period)throw Error("Reporting period not found in report headers.");
      if(p.some(x=>!x||x.start!==period.start||x.end!==period.end))throw Error("The three reports must cover the same reporting period.");
      updateProgress(48,"Parsing attendance data","Extracting punch pairs and exception rows",2);
      await yieldToBrowser();
      const records=parseRecord(books[0],period);
      await yieldToBrowser();
      const abnormal=parseAbnormal(books[1],period);
      await yieldToBrowser();
      const stats=parseStats(books[2]);
      const timeCards=parseTimeCards(books[2],period);
      const shiftSettings=parseShiftSettings(books[2],period);
      updateProgress(66,"Checking biometric mappings","Loading effective-dated STIKI mappings",3);
      message("Checking effective-dated STIKI biometric mappings…","");
      await yieldToBrowser();
      const result=await callPayrollApi("listBiometricMappings",{sessionToken:token}),mappings=Array.isArray(result.mappings)?result.mappings:[];
      const businessSettings=await callPayrollApi("getBusinessOperatingSchedule",{sessionToken:token});
      const operatingScheduleHistory=(Array.isArray(businessSettings.history)?businessSettings.history:[]).filter(item=>item&&/^\d{4}-\d{2}-\d{2}$/.test(String(item.effectiveFrom||""))&&item.days).slice().sort((a,b)=>a.effectiveFrom.localeCompare(b.effectiveFrom));
      const operatingScheduleForDate=date=>{let selected=null;for(const item of operatingScheduleHistory){if(item.effectiveFrom<=date)selected=item;else break;}return selected;} 
      const scheduleResult=await callPayrollApi("listWorkSchedules",{sessionToken:token,fromDate:period.start,toDate:period.end});
      const workSchedules=Array.isArray(scheduleResult.schedules)?scheduleResult.schedules:[];
      const holidayResult=await callPayrollApi("listHolidays",{sessionToken:token});
      const holidayRecords=Array.isArray(holidayResult.holidays)?holidayResult.holidays:[];
      const activePhilippineHolidays=holidayRecords.filter(item=>String(item.status||"").toUpperCase()==="ACTIVE"&&String(item.region||"PH").trim().toUpperCase()==="PH"&&/^\\d{4}-\\d{2}-\\d{2}$/.test(String(item.holidayDate||"")));
      const eventEmployeeIds=[...new Set(mappings
        .filter(m=>String(m.deviceId||"").trim().toUpperCase()===device.toUpperCase())
        .map(m=>String(m.employeeId||"").trim().toUpperCase()).filter(Boolean))];
      const stikiEvents=[];
      for(const employeeId of eventEmployeeIds){
        const eventResult=await callPayrollApi("listAttendanceEvents",{sessionToken:token,employeeId,fromDate:period.start,toDate:period.end});
        const employeeEvents=Array.isArray(eventResult.events)?eventResult.events:[];
        if(eventResult.truncated||Number(eventResult.total||0)>employeeEvents.length)
          throw Error("STIKI Daily Time events for employee "+employeeId+" exceed the 500-event API limit. Preview stopped to avoid reconciling incomplete event evidence.");
        stikiEvents.push(...employeeEvents);
      }
      const exceptionResult=await callPayrollApi("listAttendanceImportExceptions",{sessionToken:token});
      const exceptionRows=Array.isArray(exceptionResult.resolutions)?exceptionResult.resolutions:[];
      if(Number(exceptionResult.total||0)>exceptionRows.length)
        throw Error("Saved administrator decisions exceed the 1,000-record API limit. Preview stopped to avoid showing incomplete decision history.");
      const existingResolutions=new Map();
      exceptionRows.forEach(item=>{if(!existingResolutions.has(item.previewKey))existingResolutions.set(item.previewKey,item);});
      const mappingIndex=new Map();
      mappings.forEach(m=>{
        const key=String(m.deviceId||"").trim().toUpperCase()+"|"+String(m.biometricUserId||"").trim().toUpperCase();
        if(!mappingIndex.has(key))mappingIndex.set(key,[]);
        mappingIndex.get(key).push(m);
      });
      updateProgress(78,"Reviewing attendance exceptions","Checking duplicates, missing punches and abnormal flags",3);
      await yieldToBrowser();
      const abMap=new Map();abnormal.forEach(a=>{const k=a.id+"|"+a.date;if(!abMap.has(k))abMap.set(k,[]);abMap.get(k).push(a);});
      const existingKeys=new Set(records.map(r=>r.id+"|"+r.date));
      const ensureEvidenceRow=(id,date,name="")=>{
        const normalizedId=String(id||"").trim(),normalizedDate=String(date||"").slice(0,10);
        if(!normalizedId||!/^\d{4}-\d{2}-\d{2}$/.test(normalizedDate))return null;
        const key=normalizedId+"|"+normalizedDate;
        let row=records.find(item=>item.id===normalizedId&&item.date===normalizedDate);
        if(!row){
          row={id:normalizedId,name:String(name||""),date:normalizedDate,pairs:[],punches:[],incomplete:false,unreadable:false,rawCells:[],unmatchedTimes:[],sourceRowMissing:true};
          records.push(row);existingKeys.add(key);
        }else if(!row.name&&name)row.name=String(name);
        return row;
      };
      abnormal.forEach(a=>ensureEvidenceRow(a.id,a.date,a.name));
      // Include every dated time-card row, even when all six slots are blank.
      // A blank time card is still evidence that the employee/date was represented
      // in the source workbook and must not disappear behind a missing biometric row.
      timeCards.forEach(card=>card.days.forEach(day=>ensureEvidenceRow(card.id,day.date,card.name)));
      // Preserve shift-setting blanks as source context; blank does not mean REST/OFF.
      shiftSettings.forEach(person=>person.cells.forEach(cell=>ensureEvidenceRow(person.id,cell.date,person.name)));
      const stikiEventIndex=new Map();
      stikiEvents.forEach(event=>{
        const key=String(event.employeeId||"").trim().toUpperCase()+"|"+String(event.workDate||"");
        if(!stikiEventIndex.has(key))stikiEventIndex.set(key,[]);
        stikiEventIndex.get(key).push(event);
      });
      const scheduleIndex=new Map();
      workSchedules.forEach(entry=>{const key=String(entry.employeeId||"").toUpperCase()+"|"+entry.workDate;if(!scheduleIndex.has(key))scheduleIndex.set(key,[]);scheduleIndex.get(key).push(entry);});
      const holidayIndex=new Map();
      activePhilippineHolidays.forEach(item=>{const key=String(item.holidayDate);if(!holidayIndex.has(key))holidayIndex.set(key,[]);holidayIndex.get(key).push(item);});
      const mappingByEmployee=new Map();
      mappings.filter(m=>String(m.deviceId||"").trim().toUpperCase()===device.toUpperCase()).forEach(m=>{
        const key=String(m.employeeId||"").toUpperCase();if(!mappingByEmployee.has(key))mappingByEmployee.set(key,[]);mappingByEmployee.get(key).push(m);
      });
      // Add STIKI-only employee-days to the union. Resolve the employee back to
      // exactly one effective Deli biometric ID where possible; otherwise retain
      // a visible synthetic source key instead of silently dropping the events.
      stikiEvents.forEach(event=>{
        const employeeId=String(event.employeeId||"").trim().toUpperCase();
        const workDate=String(event.workDate||"").slice(0,10);
        if(!employeeId||!workDate)return;
        const candidates=(mappingByEmployee.get(employeeId)||[]).filter(m=>
          String(m.status||"").toUpperCase()==="ACTIVE"&&
          String(m.effectiveFrom||"").slice(0,10)<=workDate&&
          (!m.effectiveTo||String(m.effectiveTo).slice(0,10)>=workDate)
        );
        if(candidates.length===1)ensureEvidenceRow(candidates[0].biometricUserId,workDate,candidates[0].employeeName||"");
        else ensureEvidenceRow("STIKI:"+employeeId,workDate,"STIKI employee "+employeeId);
      });
      const existingEmployeeDayKeys=new Set();
      records.forEach(r=>{
        const candidates=(mappingIndex.get(device.toUpperCase()+"|"+String(r.id||"").toUpperCase())||[]).filter(m=>String(m.status||"").toUpperCase()==="ACTIVE"&&String(m.effectiveFrom||"").slice(0,10)<=r.date&&(!m.effectiveTo||String(m.effectiveTo).slice(0,10)>=r.date));
        if(candidates.length===1)existingEmployeeDayKeys.add(String(candidates[0].employeeId||"").toUpperCase()+"|"+r.date);
      });
      // Create preview-only rows for scheduled workdays missing entirely from the Deli export.
      workSchedules.filter(entry=>String(entry.status||"").toUpperCase()==="ACTIVE"&&String(entry.dayType||"").toUpperCase()==="WORK").forEach(entry=>{
        const key=String(entry.employeeId||"").toUpperCase()+"|"+entry.workDate;
        if(existingEmployeeDayKeys.has(key))return;
        const candidates=(mappingByEmployee.get(String(entry.employeeId||"").toUpperCase())||[]).filter(m=>String(m.status||"").toUpperCase()==="ACTIVE"&&String(m.effectiveFrom||"").slice(0,10)<=entry.workDate&&(!m.effectiveTo||String(m.effectiveTo).slice(0,10)>=entry.workDate));
        if(candidates.length===1){records.push({id:candidates[0].biometricUserId,name:candidates[0].employeeName||"",date:entry.workDate,pairs:[],punches:[],incomplete:false,unreadable:false,rawCells:[],unmatchedTimes:[],sourceRowMissing:true});existingKeys.add(candidates[0].biometricUserId+"|"+entry.workDate);existingEmployeeDayKeys.add(key);}
      });
      const timeCardIndex=new Map();
      timeCards.forEach(card=>{
        const activeDayCount=card.days.filter(day=>Object.values(day.slots).some(value=>value!==null&&value!==undefined&&text(value)!=="")).length;
        card.days.forEach(day=>timeCardIndex.set(card.id+"|"+day.date,{card,day,activeDayCount}));
      });
      const shiftIndex=new Map();
      shiftSettings.forEach(person=>person.cells.forEach(cell=>shiftIndex.set(person.id+"|"+cell.date,{person,cell})));
      const statsIndex=new Map(stats.map(item=>[item.id,item]));
      const rows=records.map(r=>{
        const operatingSchedule=operatingScheduleForDate(r.date);
        const hasBiometricPunches=(r.punches||[]).length>0;
        const candidates=mappingIndex.get(device.toUpperCase()+"|"+r.id.toUpperCase())||[];
        const m=candidates.filter(x=>String(x.status).toUpperCase()==="ACTIVE"&&String(x.effectiveFrom||"").slice(0,10)<=r.date&&(!x.effectiveTo||String(x.effectiveTo).slice(0,10)>=r.date));
        const mapped=m.length===1?m[0]:null,ab=abMap.get(r.id+"|"+r.date)||[],issues=[];
        const timeCard=timeCardIndex.get(r.id+"|"+r.date)||null,shiftCell=shiftIndex.get(r.id+"|"+r.date)||null,stat=mapped?statsIndex.get(String(mapped.biometricUserId||r.id))||null:null;
        const stikiEmployeeId=mapped?String(mapped.employeeId||"").toUpperCase():(String(r.id).startsWith("STIKI:")?String(r.id).slice(6).toUpperCase():"");
        const stiki=(stikiEmployeeId?(stikiEventIndex.get(stikiEmployeeId+"|"+r.date)||[]):[]).slice().sort((a,b)=>{
          const left=Date.parse(a.eventAt),right=Date.parse(b.eventAt);
          if(Number.isFinite(left)&&Number.isFinite(right))return left-right;
          if(Number.isFinite(left))return -1;if(Number.isFinite(right))return 1;
          return String(a.eventAt||"").localeCompare(String(b.eventAt||""));
        });
        const stikiOccurrences=stiki.map((event,index)=>({token:eventTimeToken(event.eventAt),eventType:String(event.eventType||"").toUpperCase(),event,index:index+1,source:event.source||""})).filter(item=>item.token);
        const stikiSequenceIssues=[];
        if(stikiOccurrences.length!==stiki.length)stikiSequenceIssues.push((stiki.length-stikiOccurrences.length)+" STIKI event(s) have unreadable timestamps");
        let priorEventType="";
        const allowedNext={ "":["TIME_IN"],"TIME_IN":["BREAK_START","TIME_OUT"],"BREAK_START":["BREAK_END"],"BREAK_END":["BREAK_START","TIME_OUT"],"TIME_OUT":[] };
        stiki.forEach((event,index)=>{
          const eventType=String(event.eventType||"").toUpperCase();
          const allowed=allowedNext[priorEventType]||[];
          if(!allowed.includes(eventType)){
            stikiSequenceIssues.push("Event "+(index+1)+" "+eventType+" follows "+(priorEventType||"no prior event"));
            // Keep the last valid state. An invalid transition must not create
            // cascading warnings against an event that was never accepted.
            return;
          }
          priorEventType=eventType;
        });
        const biometricOccurrences=(r.punches||[]).map(item=>({token:timeOfDayToken(item.value),value:item.value,source:item.source})).filter(item=>item.token);
        const timeCardOccurrences=timeCard?Object.entries(timeCard.day.slots).map(([slot,value])=>({slot,token:timeOfDayToken(value),value,source:timeCard.day.slotSources[slot]})).filter(item=>item.token):[];
        const biometricTimeCardComparison=compareTimestampOccurrences(biometricOccurrences,timeCardOccurrences);
        const stikiBiometricComparison=compareTimestampOccurrences(stikiOccurrences,biometricOccurrences);
        const stikiTimeCardComparison=compareTimestampOccurrences(stikiOccurrences,timeCardOccurrences);
        const abnormalTimeCardComparisons=[];
        if(timeCard)ab.forEach(abnormalRow=>[["beforeNoonIn",4],["beforeNoonOut",5],["afterNoonIn",6],["afterNoonOut",7]].forEach(([key,cellIndex])=>{
          const abnormalValue=abnormalRow[key],abnormalToken=timeOfDayToken(abnormalValue),cardValue=timeCard.day.slots[key],cardToken=timeOfDayToken(cardValue);          if(abnormalToken||cardToken)abnormalTimeCardComparisons.push({field:key,abnormalToken,cardToken,match:!!abnormalToken&&abnormalToken===cardToken,abnormalValue,cardValue,abnormalSource:abnormalRow.source&&abnormalRow.source.cells[cellIndex],timeCardSource:timeCard.day.slotSources[key]});
        }));        if(m.length!==1)issues.push(m.length?"Ambiguous mapping":"No effective mapping");        if(timeCard&&biometricTimeCardComparison.unmatchedLeft.length)issues.push("Biometric timestamps not found in time-card slots ("+biometricTimeCardComparison.unmatchedLeft.length+")");
        if(timeCard&&biometricTimeCardComparison.unmatchedRight.length)issues.push("Time-card timestamp occurrences not found in biometric punches ("+biometricTimeCardComparison.unmatchedRight.length+")");
        if(abnormalTimeCardComparisons.some(item=>!item.match))issues.push("Abnormal Report time fields differ from corresponding time-card slots ("+abnormalTimeCardComparisons.filter(item=>!item.match).length+")");
        if(stikiSequenceIssues.length)issues.push("STIKI Daily Time event sequence needs review ("+stikiSequenceIssues.length+")");
        if(stiki.length&&stikiBiometricComparison.unmatchedLeft.length)issues.push("STIKI event timestamps not found in biometric punches ("+stikiBiometricComparison.unmatchedLeft.length+")");
        if(stiki.length&&timeCard&&stikiTimeCardComparison.unmatchedLeft.length)issues.push("STIKI event timestamps not found in time-card slots ("+stikiTimeCardComparison.unmatchedLeft.length+")");
        if(r.incomplete)issues.push("Incomplete punch pair");if(r.unreadable)issues.push("Unreadable or malformed punch cell");
        if(!r.pairs.length)issues.push("No complete punch pair");if(ab.some(x=>/absence/i.test(x.remark)||/absence/i.test(x.early)))issues.push("Deli absence flag");
        const employeeId=mapped?String(mapped.employeeId||"").toUpperCase():"";
        const scheduleCandidates=employeeId?(scheduleIndex.get(employeeId+"|"+r.date)||[]):[];
        const schedule=scheduleCandidates.length===1?scheduleCandidates[0]:null;
        const holidayContext=holidayIndex.get(r.date)||[];
        const shiftRaw=shiftCell?shiftCell.cell.raw:"";
        const hasShiftIndicator=shiftRaw!==null&&shiftRaw!==undefined&&text(shiftRaw)!=="";
        const scheduleContextComparison={
          shiftSettingPresent:!!shiftCell,
          shiftSettingRaw:shiftRaw,
          shiftSettingCell:shiftCell&&shiftCell.cell&&shiftCell.cell.source?shiftCell.cell.source.cell:"",
          hasShiftIndicator,
          schedulePresent:!!schedule,
          duplicateScheduleCount:scheduleCandidates.length>1?scheduleCandidates.length:0,
          duplicateScheduleRecords:scheduleCandidates.length>1?scheduleCandidates.map(item=>({scheduleId:item.scheduleId||"",status:item.status||"",dayType:item.dayType||"",shiftId:item.shiftId||"",notes:item.notes||""})):[],
          scheduleStatus:schedule?String(schedule.status||"").toUpperCase():"",
          scheduleDayType:schedule?String(schedule.dayType||"").toUpperCase():"",
          shiftId:schedule&&schedule.shift?schedule.shift.shiftId||"":"",
          classification:scheduleCandidates.length>1?"DUPLICATE_DATED_STIKI_SCHEDULES":!shiftCell?"NO_SHIFT_SETTING_CELL":!schedule?"NO_DATED_STIKI_SCHEDULE":String(schedule.status||"").toUpperCase()!=="ACTIVE"?"STIKI_SCHEDULE_INACTIVE":hasShiftIndicator?(["REST","OFF"].includes(String(schedule.dayType||"").toUpperCase())?"INDICATOR_WITH_REST_OFF":"INDICATOR_WITH_ACTIVE_SCHEDULE"):(String(schedule.dayType||"").toUpperCase()==="WORK"?"BLANK_WITH_WORK_SCHEDULE":"BLANK_WITH_NONWORK_SCHEDULE")
        };
        if(r.sourceRowMissing)issues.push("No biometric attendance record for this employee-day");
        if(scheduleCandidates.length>1)issues.push("Multiple dated STIKI schedule records exist for this employee-day; schedule context is ambiguous");
        if(holidayContext.length>1)issues.push("Multiple active Philippine holiday records exist for this date; holiday context is ambiguous");
        if(scheduleContextComparison.classification==="INDICATOR_WITH_REST_OFF")issues.push("Deli shift-setting indicator exists on a STIKI REST/OFF date");
        if(scheduleContextComparison.classification==="BLANK_WITH_WORK_SCHEDULE")issues.push("Deli shift-setting cell is blank on a STIKI WORK date (blank meaning remains unknown)");
        if(hasShiftIndicator&&(!schedule||String(schedule.status||"").toUpperCase()!=="ACTIVE"))issues.push("Deli shift-setting indicator has no active dated STIKI schedule context");
        if(!timeCard)issues.push("No matching employee time-card day");
        if(timeCard&&r.pairs.length&&Object.values(timeCard.day.slots).every(v=>v===null||v===undefined||text(v)===""))issues.push("Biometric punches present but time-card slots are blank");
        if(timeCard&&stat){
          const statisticActual=Number(String(stat.workdayActual??"").split("/").pop().trim());
          const monthlyChecks=[
            ["workdays",timeCard.card.summary.workDays,statisticActual,0.001],
            ["absence",timeCard.card.summary.absence,stat.absence,0.001],
            ["leave",timeCard.card.summary.leave,stat.leave,0.001],
            ["trip",timeCard.card.summary.trip,stat.trip,0.001],
            ["late frequency",timeCard.card.summary.lateTimes,stat.lateTimes,0.001],
            ["late minutes",timeCard.card.summary.lateMinutes,stat.lateMinutes,0.001],
            ["early frequency",timeCard.card.summary.earlyTimes,stat.earlyTimes,0.001],
            ["early minutes",timeCard.card.summary.earlyMinutes,stat.earlyMinutes,0.001],
            ["normal overtime",timeCard.card.summary.overtimeNormal,stat.otNormal,0.051],
            ["special overtime",timeCard.card.summary.overtimeSpecial,stat.otHoliday,0.051]
          ];
          monthlyChecks.forEach(([label,left,right,tolerance])=>{
            const a=Number(left),b=Number(right);
            if(Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)>tolerance)
              issues.push("Time-card vs statistic monthly "+label+" differs ("+a+" vs "+b+")");
          });          if(Number.isFinite(statisticActual)&&timeCard.activeDayCount!==statisticActual)
            issues.push("Daily time-card activity count differs from monthly statistic workdays ("+timeCard.activeDayCount+" vs "+statisticActual+")");
        }
        if(schedule&&String(schedule.status||"").toUpperCase()==="ACTIVE"){
          const dayType=String(schedule.dayType||"").toUpperCase();
          if(dayType==="WORK"&&!hasBiometricPunches)issues.push("No punches on scheduled workday");
          if((dayType==="REST"||dayType==="OFF")&&hasBiometricPunches)issues.push("Punches on scheduled rest/off day");
          if(dayType==="WORK"&&hasBiometricPunches&&schedule.shift){
            const toMinutes=value=>{const parts=String(value||"").split(":").map(Number);return parts.length>=2?parts[0]*60+parts[1]:NaN;};
            const startAt=toMinutes(schedule.shift.startTime),endAt=toMinutes(schedule.shift.endTime);
            const punchTimes=r.pairs.flatMap(pair=>[pair.in,pair.out]).map(toMinutes);
            if(Number.isFinite(startAt)&&Number.isFinite(endAt)&&punchTimes.some(value=>Number.isFinite(value)&&(startAt<=endAt?(value<startAt||value>endAt):(value<startAt&&value>endAt))))issues.push("Punch outside assigned shift hours");
          }
        }else if(mapped){issues.push("Employee schedule not configured");}
        if(operatingSchedule){
          const dayKey=["sunday","monday","tuesday","wednesday","thursday","friday","saturday"][new Date(r.date+"T00:00:00Z").getUTCDay()];
          const businessDay=operatingSchedule.days[dayKey];
          if(businessDay){
            if(!businessDay.open&&hasBiometricPunches)issues.push("Punches on business-closed day");
            else if(!businessDay.open&&!hasBiometricPunches)issues.push("Business closed");
            else if(businessDay.open&&hasBiometricPunches){
              const toMinutes=value=>{const parts=String(value||"").split(":").map(Number);return parts.length>=2?parts[0]*60+parts[1]:NaN;};
              const openAt=toMinutes(businessDay.openTime),closeAt=toMinutes(businessDay.closeTime);
              const punchTimes=r.pairs.flatMap(pair=>[pair.in,pair.out]).map(toMinutes);
              if(punchTimes.some(value=>Number.isFinite(value)&&(value<openAt||value>closeAt)))issues.push("Outside business hours");
            }
          }
        }
        return {...r,mapped,ab,timeCard,shiftCell,stat,stiki,schedule,stikiOccurrences,stikiSequenceIssues,stikiBiometricComparison,stikiTimeCardComparison,biometricTimeCardComparison,abnormalTimeCardComparisons,scheduleContextComparison,holidayContext,issues};
      });
      updateProgress(90,"Preparing validation preview","Calculating summary counts and rendering employee-day results",4);
      const dayCount=new Set(rows.map(r=>r.id+"|"+r.date)).size,pairCount=rows.reduce((n,r)=>n+r.pairs.length,0);
      const mappedCount=new Set(rows.filter(r=>r.mapped).map(r=>r.id+"|"+r.date)).size,issueCount=rows.reduce((n,r)=>n+r.issues.length,0);
      $id("deli-period").textContent=period.start+" to "+period.end;
      $id("deli-days").textContent=dayCount;$id("deli-pairs").textContent=pairCount;$id("deli-matched").textContent=mappedCount;$id("deli-issues").textContent=issueCount;
      $id("deli-source-summary").textContent=records.length+" employee-day preview rows; "+abnormal.length+" abnormal rows; "+stats.length+" statistic rows; "+timeCards.length+" employee time cards; "+shiftSettings.length+" shift-setting employee rows; "+stikiEvents.length+" STIKI Daily Time events; "+mappings.length+" mappings checked; "+workSchedules.length+" employee schedule rows checked. "+(operatingScheduleHistory.length?"Business operating schedule history loaded ("+operatingScheduleHistory.length+" effective-dated records); each date uses its applicable schedule and business-hour flags are review-only.":"Business operating schedule not configured; no business-hours checks applied.")+" Employee shift checks require an active dated schedule. Monthly totals are reconciliation-only.";
      const body=$id("deli-body");body.innerHTML="";
      const previewKeyFor=async r=>{
        const source=canonicalJson({
          schema:"STIKI_DELI_PREVIEW_V2",deviceId:device,biometricUserId:r.id,workDate:r.date,
          mapped:r.mapped||null,pairs:r.pairs||[],punches:r.punches||[],rawCells:r.rawCells||[],
          abnormal:r.ab||[],timeCard:r.timeCard||null,shiftCell:r.shiftCell||null,stat:r.stat||null,
          stiki:r.stiki||[],stikiOccurrences:r.stikiOccurrences||[],
          scheduleContext:r.scheduleContextComparison||null,
      holidayReference:(r.holidayContext||[]).map(item=>({holidayId:item.holidayId,holidayDate:item.holidayDate,holidayName:item.holidayName,holidayType:item.holidayType,region:item.region,status:item.status})),
          configuration:{mappings,workSchedules,operatingScheduleHistory,businessSettingsHistory:operatingScheduleHistory,holidayRecords:activePhilippineHolidays},
          comparisons:{biometricTimeCard:r.biometricTimeCardComparison||null,
            abnormalTimeCard:r.abnormalTimeCardComparisons||[],stikiSequenceIssues:r.stikiSequenceIssues||[],
            stikiBiometric:r.stikiBiometricComparison||null,stikiTimeCard:r.stikiTimeCardComparison||null},
          issues:r.issues||[],sourceRowMissing:!!r.sourceRowMissing
        });
        const key="sha256:"+device+"|"+r.id+"|"+r.date+"|"+await sha256Hex(source);
        if(key.length>240)throw new Error("The generated SHA-256 preview reference exceeds the backend's 240-character limit for biometric ID "+r.id+". Shorten the device or biometric ID reference and retry.");
        return key;
      };
      const legacyPreviewKeyFor=r=>{
        const source=JSON.stringify({pairs:r.pairs||[],rawCells:r.rawCells||[],ab:r.ab||[],timeCard:r.timeCard||null,shiftCell:r.shiftCell||null,stat:r.stat||null,stiki:r.stiki||[],configuration:{mappings,workSchedules,operatingSchedule:businessSettings.current&&businessSettings.current.days?businessSettings.current:null,businessSettings:businessSettings.current||null},issues:r.issues||[],sourceRowMissing:!!r.sourceRowMissing});
        let hash=2166136261;for(let i=0;i<source.length;i++)hash=Math.imul(hash^source.charCodeAt(i),16777619);
        return device+"|"+r.id+"|"+r.date+"|"+(hash>>>0).toString(16);
      };
      const visibleRows=rows.slice(0,1500),chunkSize=150,previewKeyByRow=new Map();
      for(const row of visibleRows){
        const currentKey=await previewKeyFor(row),legacyKey=legacyPreviewKeyFor(row);
        previewKeyByRow.set(row,currentKey);
        if(existingResolutions.has(legacyKey)&&!existingResolutions.has(currentKey))
          existingResolutions.set(currentKey,existingResolutions.get(legacyKey));
      }
      for(let start=0;start<visibleRows.length;start+=chunkSize){
        const chunk=visibleRows.slice(start,start+chunkSize);
        body.insertAdjacentHTML("beforeend",chunk.map(r=>{
          const who=r.mapped?r.mapped.employeeId+" — "+(r.mapped.employeeName||"Mapped employee"):"UNMATCHED";
          const pairs=r.pairs.map(x=>x.in+" → "+x.out).join("; ")||"No complete pair";
          const abnormalNotes=r.ab.map(x=>[x.remark,x.late&&("Late "+x.late),x.early&&("Early "+x.early)].filter(Boolean).join(" · ")).join(" | ");
          const cardNotes=r.timeCard?Object.entries(r.timeCard.day.slots).map(([k,v])=>k+" ["+(r.timeCard.day.slotSources[k]?.cell||"cell unavailable")+"]: "+(v instanceof Date?v.toISOString():text(v))).join("; ")+" | active time-card days: "+r.timeCard.activeDayCount:"No time-card row";
          const crossNotes=[];
          if(r.timeCard){
            const comparison=r.biometricTimeCardComparison||{matched:[],unmatchedLeft:[],unmatchedRight:[]};
            crossNotes.push("Biometric ↔ time card exact occurrences: "+comparison.matched.length+" shared, "+comparison.unmatchedLeft.length+" biometric-only, "+comparison.unmatchedRight.length+" time-card-only; no tolerance applied");
            if(comparison.unmatchedLeft.length)crossNotes.push("Biometric-only: "+comparison.unmatchedLeft.map(item=>item.token+" @ "+(item.source?.cell||"source cell unavailable")).join(", "));
            if(comparison.unmatchedRight.length)crossNotes.push("Time-card-only: "+comparison.unmatchedRight.map(item=>item.token+" @ "+item.slot+" "+(item.source?.cell||"source cell unavailable")).join(", "));
            if(r.abnormalTimeCardComparisons&&r.abnormalTimeCardComparisons.length){
              const mismatches=r.abnormalTimeCardComparisons.filter(item=>!item.match);
              crossNotes.push("Abnormal ↔ time card: "+(r.abnormalTimeCardComparisons.length-mismatches.length)+"/"+r.abnormalTimeCardComparisons.length+" exact field matches");
              if(mismatches.length)crossNotes.push("Abnormal mismatches: "+mismatches.map(item=>item.field+" "+(item.abnormalToken||"blank")+" @ "+(item.abnormalSource?.cell||"?")+" vs "+(item.cardToken||"blank")+" @ "+(item.timeCardSource?.cell||"?")).join(", "));
            }
          }
          if(r.stiki&&r.stiki.length){
            const stikiBio=r.stikiBiometricComparison||{matched:[],unmatchedLeft:[]},stikiCard=r.stikiTimeCardComparison||{matched:[],unmatchedLeft:[]};
            crossNotes.push("STIKI events ↔ biometric: "+stikiBio.matched.length+" exact shared, "+stikiBio.unmatchedLeft.length+" STIKI-only");
            if(r.timeCard)crossNotes.push("STIKI events ↔ time card: "+stikiCard.matched.length+" exact shared, "+stikiCard.unmatchedLeft.length+" STIKI-only");
            if(r.stikiSequenceIssues&&r.stikiSequenceIssues.length)crossNotes.push("STIKI sequence: "+r.stikiSequenceIssues.join("; "));
          }
          const shiftNote=r.shiftCell?"Shift-setting raw code "+text(r.shiftCell.cell.raw)+" @ "+(r.shiftCell.cell.source&&r.shiftCell.cell.source.cell||"cell unavailable")+"; STIKI schedule "+(r.scheduleContextComparison&&r.scheduleContextComparison.schedulePresent?(r.scheduleContextComparison.scheduleStatus+" "+r.scheduleContextComparison.scheduleDayType+" "+(r.scheduleContextComparison.shiftId||"")):"not found")+"; context "+(r.scheduleContextComparison?r.scheduleContextComparison.classification:"not compared"):"No shift-setting cell";
          const statNote=r.stat?"Monthly stats — workdays "+text(r.stat.workdayActual)+", absence "+text(r.stat.absence)+", late "+text(r.stat.lateTimes)+"/"+text(r.stat.lateMinutes)+", early "+text(r.stat.earlyTimes)+"/"+text(r.stat.earlyMinutes):"No matching monthly statistic";
          const stikiNote=r.stiki&&r.stiki.length?"STIKI Daily Time (chronological): "+r.stiki.map(e=>e.eventType+" "+e.eventAt+" ["+(e.source||"source unavailable")+"]").join("; "):"No STIKI Daily Time events";
          const holidayNote=r.holidayContext&&r.holidayContext.length?"Holiday reference (not an attendance decision): "+r.holidayContext.map(h=>h.holidayName+" ["+h.holidayType+", "+h.region+"]").join("; "):"No active Philippine holiday reference";
          const notes=[abnormalNotes,cardNotes,crossNotes.join(" | "),shiftNote,statNote,stikiNote,holidayNote].filter(Boolean).join(" | ")||"—";
          const rawDetails=r.rawCells&&r.rawCells.length?r.rawCells.map(cell=>"Cell "+(cell.sheetCell||"unknown")+" (row "+cell.sheetRow+") | raw: "+cell.raw+" | parsed: "+(cell.times.join(", ")||"none")+" | unmatched: "+(cell.unmatchedTimes.join(", ")||"none")).join("\n"):"No non-empty punch cells in the Deli record.";
          const rawHtml='<details class="deli-raw"><summary>'+(r.rawCells?r.rawCells.length:0)+' source cell(s)</summary><pre>'+esc(rawDetails)+'</pre></details>';
          const previewKey=previewKeyByRow.get(r),savedDecision=existingResolutions.get(previewKey);
          const decisionHtml=savedDecision?'<span class="deli-tag">'+esc(savedDecision.classification)+' · recorded</span>':(r.mapped&&r.issues.length?'<details class="deli-raw"><summary>Record decision</summary><label>Classification <select ><option value="">Choose…</option><option value="CONFIRMED_REST_DAY">Confirmed rest day</option><option value="CONFIRMED_HOLIDAY">Confirmed holiday</option><option value="MISSING_PUNCH">Missing punch</option><option value="EXPORT_ISSUE">Export issue</option><option value="ACCEPTED_WITH_EVIDENCE">Accepted with evidence</option><option value="OTHER">Other</option></select></label><textarea data-reason="'+previewKey+'" rows="2" placeholder="Reason / supporting context"></textarea><button class="secondary-button" type="button" data-resolve-key="'+esc(previewKey)+'">Save decision</button></details>':'—');
          return "<tr><td>"+esc(r.id)+"</td><td>"+esc(r.date)+"</td><td>"+esc(who)+"</td><td>"+esc(pairs)+"</td><td>"+rawHtml+"</td><td>"+esc(notes)+"</td><td>"+(r.issues.length?'<span class="deli-tag">'+esc(r.issues.join("; "))+"</span>":"Ready for review")+"</td><td>"+decisionHtml+"</td></tr>";
        }).join(""));
        await yieldToBrowser();
      }
      body.onclick=async event=>{
        const button=event.target.closest("[data-resolve-key]");if(!button)return;
        const key=button.getAttribute("data-resolve-key"),row=visibleRows.find(item=>previewKeyByRow.get(item)===key);if(!row||!row.mapped)return;
        const details=button.closest("details"),classification=details.querySelector("select").value,reason=details.querySelector("textarea").value.trim();
        if(!classification||!reason){message("Choose a classification and enter the reason before saving.","error");return;}
        button.disabled=true;button.textContent="Saving…";
        try{
          const sourceEvidence=buildCompactExceptionEvidence(row,key,device);
          const evidenceJson=JSON.stringify(sourceEvidence);
          if(evidenceJson.length>MAX_EXCEPTION_EVIDENCE_CHARS)
            throw new Error("Evidence snapshot is "+evidenceJson.length+" characters; the safe client limit is "+MAX_EXCEPTION_EVIDENCE_CHARS+". No decision was submitted. Reduce oversized source detail or split the evidence workflow before retrying.");
          const saved=await callPayrollApi("resolveAttendanceImportException",{sessionToken:token,previewKey:key,deviceId:device,biometricUserId:row.id,employeeId:row.mapped.employeeId,workDate:row.date,exceptionCode:row.issues.join("; "),classification,reason,sourceEvidence});
          existingResolutions.set(key,{previewKey:key,classification:classification,resolutionId:saved.resolutionId});
          details.innerHTML='<span class="deli-tag">'+esc(classification)+' · recorded</span><p class="deli-muted">Original source evidence was not changed.</p>';
          message("Administrator decision recorded for "+row.mapped.employeeId+" on "+row.date+".","success");
        }catch(error){button.disabled=false;button.textContent="Save decision";message(error.message||"Could not save exception decision.","error");}
      };
      if(rows.length>1500)$id("deli-source-summary").textContent+=" Table limited to first 1,500 rows.";

      // Build an independent, read-only biometric ID summary from all parsed rows.
      // Mapping candidates deliberately ignore device/date/status here so admins can
      // see why an ID failed the stricter effective mapping check above.
      const idGroups=new Map();
      rows.forEach(r=>{
        const key=String(r.id||"").trim();
        if(!key)return;
        if(!idGroups.has(key))idGroups.set(key,{id:key,names:new Set(),dates:[],days:0,pairs:0,mappedDays:0,candidates:[]});
        const g=idGroups.get(key);
        if(r.name)g.names.add(r.name);
        g.dates.push(r.date);
        g.days++;
        g.pairs+=r.pairs.length;
        if(r.mapped)g.mappedDays++;
      });
      const mappingsByBioId=new Map();
      mappings.forEach(m=>{
        const key=String(m.biometricUserId||"").trim().toUpperCase();
        if(!mappingsByBioId.has(key))mappingsByBioId.set(key,[]);
        mappingsByBioId.get(key).push(m);
      });
      const idSummary=[...idGroups.values()].sort((a,b)=>a.id.localeCompare(b.id,undefined,{numeric:true}));
      const summaryBody=$id("deli-id-summary-body");
      summaryBody.innerHTML=idSummary.map(g=>{
        const dates=g.dates.filter(Boolean).sort();
        const candidates=mappingsByBioId.get(g.id.toUpperCase())||[];
        const candidateText=candidates.length?candidates.map(m=>
          [m.employeeId,m.employeeName,m.deviceId,m.status,m.effectiveFrom+" to "+(m.effectiveTo||"open")].filter(Boolean).join(" · ")
        ).join(" | "):"No biometric ID match in mappings";
        return "<tr><td>"+esc(g.id)+"</td><td>"+esc([...g.names].join(" / ")||"Name not present in record")+"</td><td>"+
          esc((dates[0]||"—")+" to "+(dates[dates.length-1]||"—"))+"</td><td>"+g.days+"</td><td>"+g.pairs+"</td><td>"+esc(candidateText)+"</td></tr>";
      }).join("");
      $id("deli-id-summary-note").textContent=idSummary.length+" unique biometric IDs found across "+rows.length+
        " employee-day rows. The mapping candidate column checks biometric IDs across all configured devices and dates; it does not override device or effective-date validation.";
      $id("deli-id-summary").hidden=false;
      if(rows.length>1500)throw Error("This preview contains "+rows.length+" employee-day rows, but only 1,500 can be reviewed in one screen. Split the reporting period before submitting.");
      const recordSheetName=books[0].SheetNames.find(name=>/employee attendance record/i.test(name));
      latestBatchDraft={files:fs,period:period,device:device,rows:rows,resolutions:existingResolutions,previewKeyFor:row=>previewKeyByRow.get(row),recordSheetName:recordSheetName};
      $id("deli-submit-review").disabled=false;
      $id("deli-results").hidden=false;finishProgress(true,"Preview ready for independent review. No attendance or payroll data was written.");message("Preview completed. Review flagged rows and record any required decisions, then submit for independent approval.","success");
      console.info("STIKI Deli preview", {period,records:records.length,abnormal:abnormal.length,statistics:stats.length,timeCards:timeCards.length,shiftSettingEmployees:shiftSettings.length,mappings:mappings.length,issueCount});
    }catch(e){console.error(e);finishProgress(false,e.message||"Preview failed. Correct the issue and retry.");message(e.message||"Deli preview failed.","error");}
    finally{btn.disabled=false;btn.textContent="Parse and validate preview";}
  });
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
  const name = displayName(activeUser);
  const role = roleOf(activeUser);
  const employeeId = activeUser?.employeeId || activeUser?.Employee_ID || activeUser?.employee_id || "Not provided";
  const userId = activeUser?.userId || "Not provided";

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
      <section class="content-card"><h3>Personal information</h3><div class="detail-grid"><div><small>STIKI User ID</small><strong>${escapeHtml(userId)}</strong></div><div><small>Employee ID</small><strong>${escapeHtml(employeeId)}</strong></div><div><small>Position title</small><strong>${escapeHtml(activeUser?.positionTitle || "Not assigned")}</strong></div><div><small>Access role</small><strong>${escapeHtml(role)}</strong></div><div><small>Session</small><strong>Active in this browser tab</strong></div></div></section>`;
  } else if (page === "employees") {
    renderEmployeesPage().catch(error => {
      $("page-content").innerHTML = '<section class="content-card"><p class="auth-message error">' + escapeHtml(error.message || "Unable to open Employees.") + '</p></section>';
    });
  } else if (page === "shifts") {
    renderShiftsPage().catch(error => { $("page-content").innerHTML = '<section class="content-card"><p class="auth-message error">' + escapeHtml(error.message || "Unable to open scheduling.") + '</p></section>'; });
  } else if (page === "biometric-mapping") {
    renderBiometricMappingPage().catch(error => { $("page-content").innerHTML = '<section class="content-card"><p class="auth-message error">' + escapeHtml(error.message || "Unable to open Biometric Device Mapping.") + '</p></section>'; });
  } else if (page === "deli-import") {
    renderDeliAttendanceImportPage().catch(error => { $("page-content").innerHTML = '<section class="content-card"><p class="auth-message error">' + escapeHtml(error.message || "Unable to open Deli Attendance Import.") + '</p></section>'; });
  } else if (page === "accounts") {
    renderAccountsPage().catch(error => {
      $("page-content").innerHTML = '<section class="content-card"><p class="auth-message error">' + escapeHtml(error.message || "Unable to open User Accounts.") + '</p></section>';
    });
  } else {
    $("page-content").innerHTML = `
      <section class="module-placeholder"><div class="module-placeholder-icon">${allowed.icon}</div><p class="eyebrow">STIKI WORKSPACE MODULE</p><h2>${escapeHtml(heading)}</h2><p>${escapeHtml(description)} The dashboard navigation and role visibility are ready; this module's data workflows will be connected in the next implementation phase.</p><span class="status-chip"><i></i> Module foundation</span></section>`;
  }
}
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}
function showDashboard(user) {
  const role = roleOf(user);
  if (!["DEVELOPER", "ADMIN", "EMPLOYEE"].includes(role)) {
    clearSession();
    showMessage("Your STIKI account role is not recognized. Please contact the administrator.", "error");
    return;
  }
  activeUser = user;
  loginView.hidden = true;
  dashboardView.hidden = false;
  const name = displayName(user);
  $("sidebar-name").textContent = name;
  $("sidebar-role").textContent = role;
  $("profile-initials").textContent = initials(name);
  $("topbar-user-name").textContent = name;
  $("topbar-user-role").textContent = user?.positionTitle || role;
  renderNavigation(role);
  renderPage("overview");
}
function showLogin() {
  dashboardView.hidden = true;
  loginView.hidden = false;
  activeUser = null;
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
  } else if (button.dataset.accountAction === "permission") {
    const enabled = button.dataset.enabled === "true";
    if (!confirm((enabled ? "Allow" : "Revoke") + " this administrator's ability to edit employee records?")) return;
    payload = { action: "setEmployeeEditPermission", targetUserId: targetUserId, enabled: enabled };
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
    showLogin();
    $("app-shell").classList.remove("sidebar-open");
    showMessage("You have signed out of STIKI Payroll.", "success");
  }
});

if (form) {
  // Require an intentional user gesture before processing a login submission.
  // Password-manager autofill alone must never authenticate the user.
  let explicitLoginIntent = false;
  const markExplicitLoginIntent = event => {
    if (event.isTrusted) explicitLoginIntent = true;
  };
  signInButton.addEventListener("click", markExplicitLoginIntent, true);
  form.addEventListener("keydown", event => {
    if (event.isTrusted && event.key === "Enter" && !event.isComposing) {
      explicitLoginIntent = true;
    }
  }, true);

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!explicitLoginIntent) {
      signInButton.disabled = false;
      signInButton.textContent = "Sign in";
      form.removeAttribute("aria-busy");
      showMessage("Your credentials were filled in, but you are not signed in. Select Sign in to continue.", "info");
      return;
    }
    explicitLoginIntent = false;

    const userId = userIdInput.value.trim();
    const password = passwordInput.value;

    if (!/^\d{1,12}$/.test(userId)) {
      return showMessage("Enter the numbers after STIKI-. For example, 0001.", "error");
    }

    if (password.length < 1 || password.length > 128) {
      return showMessage("Enter a valid password (maximum 128 characters).", "error");
    }

    signInButton.disabled = true;
    signInButton.textContent = "Signing in…";
    form.setAttribute("aria-busy", "true");
    message.hidden = true;
    setLoginProgress("Connecting securely to STIKI Payroll…");

    try {
      // Allow the overlay to paint before the network request begins.
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      setLoginProgress("Verifying your STIKI credentials…");
      const payrollSession = await callPayrollApi({
        action: "userIdLogin",
        userId: userId,
        password: password
      });

      if (!payrollSession.token || !payrollSession.user) {
        throw new Error("The backend returned an incomplete login session.");
      }

      setLoginProgress("Credentials verified. Preparing your workspace…");
      await new Promise(resolve => window.setTimeout(resolve, 420));
      saveSession(payrollSession);
      passwordInput.value = "";
      clearLoginProgress();
      showDashboard(payrollSession.user);
    } catch (error) {
      clearLoginProgress();
      showMessage(
        error.message || "STIKI sign-in could not be completed. Please try again or contact the administrator.",
        "error"
      );
      console.warn("STIKI User ID sign-in:", error.message);
    } finally {
      form.removeAttribute("aria-busy");
      signInButton.disabled = false;
      signInButton.textContent = "Sign in";
    }
  });
}

forgotButton.addEventListener("click", () => {
  showMessage(
    "Password recovery by STIKI User ID is not available yet. Please contact your STIKI administrator for assistance.",
    "error"
  );
});

async function checkBackend() {
  const status = $("system-status"), detail = $("system-detail"), dot = $("status-dot");
  if (!status || !detail || !dot) return;

  try {
    const result = await callPayrollApi({ action: "health" });

    if (result.ok !== true || result.status !== "online") {
      throw new Error("Unexpected health response.");
    }

    status.textContent = "Backend online";
    detail.textContent = result.databaseConfigured
      ? "Google Sheets database configured"
      : "Database configuration needed";
    dot.classList.add("online");
  } catch (error) {
    status.textContent = "Backend check unavailable";
    detail.textContent = "Cloudflare or Google Apps Script connection needs verification";
    dot.classList.add("offline");
    console.warn("STIKI Payroll backend health check:", error);
  }
}

async function restorePayrollSession() {
  // Require a fresh, explicit sign-in on every full page load.
  // Browser tab restoration can preserve sessionStorage; never silently
  // reopen a dashboard from a token restored by the browser.
  const session = readSession();
  clearSession();
  showLogin();

  if (session.token) {
    try {
      await callPayrollApi({
        action: "logout",
        sessionToken: session.token
      });
    } catch (error) {
      // The local token is already cleared. Backend expiry/revocation remains
      // authoritative if the browser is offline.
      console.warn("STIKI previous-session cleanup:", error.message);
    }
  }
}

if ("serviceWorker" in navigator && location.protocol === "https:") {
  window.addEventListener("load", () => navigator.serviceWorker.register("./service-worker.js").catch(console.warn));
}
checkBackend();
restorePayrollSession();
