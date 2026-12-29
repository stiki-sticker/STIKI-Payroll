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
async function callPayrollApi(payload) {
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
    '<div><label for="employee-employment-category">Employment category</label><select id="employee-employment-category" name="employmentCategory"><option value="">Not specified</option></select></div>' +
    '<div><label for="employee-hire-date">Hire date *</label><input id="employee-hire-date" name="hireDate" type="date" required></div>' +
    '<div><label for="employee-basic-salary">Basic salary (optional)</label><input id="employee-basic-salary" name="basicSalary" type="number" min="0" step="0.01" inputmode="decimal"></div></div>' +
    '<p class="form-help">Employee ID and STIKI User ID are generated automatically. The employee receives email verification and password-setup instructions. Their password is never stored in the payroll database.</p>' +
    '<div class="employee-form-actions"><button class="primary-button" id="create-employee-button" type="submit">Create employee and account</button><button class="secondary-button" id="cancel-employee-create" type="button">Cancel</button></div></form></div>' +
    '<p id="employee-create-message" class="auth-message" role="status" hidden></p></section>' +
    '<section class="content-card" id="employee-roster-section" hidden><div class="section-heading"><div><h2>Employee-only roster import</h2><p>Preview and validate records before writing. This does not create STIKI accounts, send invitations, or create biometric mappings.</p></div></div>' +
    '<label for="employee-roster-json">Roster data (JSON)</label><textarea id="employee-roster-json" rows="16" spellcheck="false" style="width:100%;font-family:ui-monospace,monospace;font-size:13px"></textarea>' +
    '<div class="employee-form-actions"><button class="secondary-button" id="preview-employee-roster" type="button">Preview and validate</button><button class="primary-button" id="commit-employee-roster" type="button" disabled>Commit validated roster</button></div>' +
    '<p id="employee-roster-message" class="auth-message" role="status" hidden></p><div id="employee-roster-preview"></div></section>' +
    '<section class="content-card"><div class="section-heading"><div><h2>Employee directory</h2><p>Employee information from the STIKI database.</p></div>' +
    '<button class="secondary-button" id="refresh-employees" type="button">Refresh</button></div>' +
    '<p id="employees-message" class="auth-message" role="status" hidden></p><div id="employees-list">Loading employees…</div></section>';

  const form = $("employee-create-form");
  const departmentSelect = $("employee-department");
  const positionSelect = $("employee-position");
  const typeSelect = $("employee-employment-type");
  const categorySelect = $("employee-employment-category");
  const createMessage = $("employee-create-message");
  const list = $("employees-list");
  const directoryMessage = $("employees-message");
  const rosterSection = $("employee-roster-section");
  const rosterInput = $("employee-roster-json");
  const rosterMessage = $("employee-roster-message");
  const rosterPreview = $("employee-roster-preview");
  const rosterPreviewButton = $("preview-employee-roster");
  const rosterCommitButton = $("commit-employee-roster");
  let rosterPreviewRows = null;
  let rosterPreviewSource = "";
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
      const employmentCategories = Array.isArray(result.employmentCategories) ? result.employmentCategories : [];
      window.__stikiEmployeeDepartments = departments;
      window.__stikiEmploymentCategories = employmentCategories;
      departmentSelect.innerHTML = '<option value="">Select a department</option>' +
        departments.map(item => '<option value="' + escapeHtml(item.departmentId) + '">' +
          escapeHtml(item.departmentName) + '</option>').join("");
      typeSelect.innerHTML = '<option value="">Select employment type</option>' +
        employmentTypes.map(value => '<option value="' + escapeHtml(value) + '">' +
          escapeHtml(value.replace(/_/g, " ")) + '</option>').join("");
      categorySelect.innerHTML = '<option value="">Not specified</option>' +
        employmentCategories.map(value => '<option value="' + escapeHtml(value) + '">' +
          escapeHtml(value.replace(/_/g, " ")) + '</option>').join("");
      if (!departments.length) {
        departmentSelect.innerHTML = '<option value="">No active departments available</option>';
      }
      updatePositions();
    } catch (error) {
      departmentSelect.innerHTML = '<option value="">Could not load departments</option>';
      typeSelect.innerHTML = '<option value="">Could not load options</option>';
      categorySelect.innerHTML = '<option value="">Could not load options</option>';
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
      if (rosterSection) rosterSection.hidden = !canManageEmployees;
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
        '<th style="text-align:left;padding:12px">Category</th><th style="text-align:left;padding:12px">Hire date</th>' +
        '<th style="text-align:left;padding:12px">Last working day</th><th style="text-align:left;padding:12px">Status</th>' +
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
            '<td style="padding:12px">'+escapeHtml(employee.employmentType||'—')+'</td><td style="padding:12px">'+escapeHtml(employee.employmentCategory||'—')+'</td>' +
            '<td style="padding:12px">'+escapeHtml(employee.hireDate||'—')+'</td><td style="padding:12px">'+escapeHtml(employee.lastWorkingDay||'—')+'</td>' +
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
        '<div><label>Employment category</label><select name="employmentCategory"><option value="">Not specified</option></select></div>' +
        '<div><label>Hire date *</label><input name="hireDate" type="date" required></div>' +
        '<div><label>Last working day</label><input name="lastWorkingDay" type="date"></div>' +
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
      set("lastWorkingDay",employee.lastWorkingDay); set("employmentCategory",employee.employmentCategory);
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
      editForm.elements.employmentCategory.innerHTML='<option value="">Not specified</option>' +
        (window.__stikiEmploymentCategories||[]).map(x=>'<option value="'+escapeHtml(x)+'">'+escapeHtml(x.replace(/_/g," "))+'</option>').join("");
      editForm.elements.employmentCategory.value=employee.employmentCategory||"";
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

  const initialDeliRoster = [
    {employeeId:"EMP-004",firstName:"Erica",middleName:"",lastName:"Dela Rosa",departmentId:"DEPT-005",positionId:"POS-021",employmentType:"",employmentCategory:"",hireDate:"",lastWorkingDay:"",basicSalary:"",status:"ACTIVE"},
    {employeeId:"EMP-005",firstName:"Jhusley",middleName:"Pauleen",lastName:"Song",departmentId:"DEPT-005",positionId:"POS-021",employmentType:"",employmentCategory:"",hireDate:"",lastWorkingDay:"",basicSalary:"",status:"ACTIVE"},
    {employeeId:"EMP-006",firstName:"Cherry",middleName:"U.",lastName:"Padilla",departmentId:"DEPT-009",positionId:"POS-020",employmentType:"",employmentCategory:"",hireDate:"",lastWorkingDay:"",basicSalary:"",status:"ACTIVE"},
    {employeeId:"EMP-007",firstName:"Renato",middleName:"S.D.",lastName:"Bautista Jr.",departmentId:"DEPT-005",positionId:"POS-021",employmentType:"",employmentCategory:"",hireDate:"",lastWorkingDay:"",basicSalary:"",status:"ACTIVE"},
    {employeeId:"EMP-008",firstName:"Romiel",middleName:"S.D.",lastName:"Dongel",departmentId:"DEPT-005",positionId:"POS-021",employmentType:"",employmentCategory:"",hireDate:"",lastWorkingDay:"2026-12-23",basicSalary:"",status:"INACTIVE"},
    {employeeId:"EMP-009",firstName:"Mary Joy",middleName:"",lastName:"Jagong",departmentId:"DEPT-005",positionId:"POS-021",employmentType:"",employmentCategory:"",hireDate:"",lastWorkingDay:"",basicSalary:"",status:"ACTIVE"},
    {employeeId:"EMP-010",firstName:"Khristine Faith",middleName:"V.",lastName:"Juan",departmentId:"DEPT-005",positionId:"POS-021",employmentType:"",employmentCategory:"",hireDate:"",lastWorkingDay:"",basicSalary:"",status:"ACTIVE"},
    {employeeId:"EMP-011",firstName:"Wenalyn",middleName:"De Los",lastName:"Santos",departmentId:"DEPT-005",positionId:"POS-021",employmentType:"",employmentCategory:"",hireDate:"",lastWorkingDay:"",basicSalary:"",status:"ACTIVE"},
    {employeeId:"EMP-012",firstName:"Raiza",middleName:"",lastName:"Brigino",departmentId:"DEPT-005",positionId:"POS-021",employmentType:"",employmentCategory:"",hireDate:"",lastWorkingDay:"",basicSalary:"",status:"ACTIVE"},
    {employeeId:"EMP-013",firstName:"Rhian Mae",middleName:"D.",lastName:"Meneses",departmentId:"DEPT-005",positionId:"POS-021",employmentType:"",employmentCategory:"",hireDate:"",lastWorkingDay:"",basicSalary:"",status:"ACTIVE"}
  ];
  rosterInput.value = JSON.stringify(initialDeliRoster, null, 2);
  rosterInput.addEventListener("input", () => {
    rosterPreviewRows = null;
    rosterPreviewSource = "";
    rosterCommitButton.disabled = true;
    rosterPreview.innerHTML = "";
    rosterMessage.hidden = true;
  });
  rosterPreviewButton.addEventListener("click", async () => {
    rosterPreviewButton.disabled = true;
    rosterPreviewButton.textContent = "Validating…";
    rosterCommitButton.disabled = true;
    rosterMessage.hidden = true;
    try {
      const parsed = JSON.parse(rosterInput.value);
      const result = await callPayrollApi({
        action:"previewEmployeeRoster",
        sessionToken:session.token,
        employees:parsed
      });
      rosterPreviewRows = parsed;
      rosterPreviewSource = rosterInput.value;
      rosterCommitButton.disabled = result.valid !== true;
      rosterMessage.textContent = result.message + " " + result.validCount + " valid, " + result.invalidCount + " invalid.";
      rosterMessage.className = "auth-message " + (result.valid ? "success" : "error");
      rosterMessage.hidden = false;
      rosterPreview.innerHTML = '<div class="employee-roster-preview-list">' +
        result.rows.map(row => '<article class="employee-history-item"><strong>' +
          escapeHtml(row.employee.employeeId + " · " + [row.employee.firstName,row.employee.middleName,row.employee.lastName].filter(Boolean).join(" ")) +
          '</strong><p>' + escapeHtml(row.employee.departmentId + " / " + row.employee.positionId) +
          ' · ' + escapeHtml(row.employee.status) + '</p>' +
          '<p>Employment details: <strong>' + escapeHtml(row.employee.employmentDetailsStatus || "PENDING_VERIFICATION") + '</strong></p>' +
          (row.errors.length ? '<ul>' + row.errors.map(error => '<li>' + escapeHtml(error) + '</li>').join("") + '</ul>' :
            '<p class="auth-message success">Ready to import</p>') + '</article>').join("") +
        '</div>';
    } catch (error) {
      rosterPreviewRows = null;
      rosterPreviewSource = "";
      rosterMessage.textContent = error.message || "Roster JSON could not be validated.";
      rosterMessage.className = "auth-message error";
      rosterMessage.hidden = false;
      rosterPreview.innerHTML = "";
    } finally {
      rosterPreviewButton.disabled = false;
      rosterPreviewButton.textContent = "Preview and validate";
    }
  });
  rosterCommitButton.addEventListener("click", async () => {
    if (!rosterPreviewRows || rosterPreviewSource !== rosterInput.value) {
      rosterMessage.textContent = "Run preview again after making any changes.";
      rosterMessage.className = "auth-message error";
      rosterMessage.hidden = false;
      rosterCommitButton.disabled = true;
      return;
    }
    if (!confirm("Commit " + rosterPreviewRows.length + " employee records? This creates employee rows only. No accounts, invitations, or biometric mappings will be created.")) return;
    rosterCommitButton.disabled = true;
    rosterCommitButton.textContent = "Committing…";
    try {
      const result = await callPayrollApi({
        action:"commitEmployeeRoster",
        sessionToken:session.token,
        confirm:true,
        employees:rosterPreviewRows
      });
      rosterMessage.textContent = result.message + " Imported: " + result.importedCount + ". Audit logged: " + (result.auditLogged ? "Yes" : "No") + (result.auditWarning ? " · " + result.auditWarning : "");
      rosterMessage.className = "auth-message " + (result.auditLogged ? "success" : "error");
      rosterMessage.hidden = false;
      rosterPreviewRows = null;
      rosterPreviewSource = "";
      employeeRecords = null;
      await loadEmployees();
    } catch (error) {
      rosterMessage.textContent = error.message || "Roster import failed.";
      rosterMessage.className = "auth-message error";
      rosterMessage.hidden = false;
      rosterCommitButton.disabled = false;
    } finally {
      rosterCommitButton.textContent = "Commit validated roster";
    }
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
      employmentCategory: categorySelect.value,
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
