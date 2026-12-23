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
    '<section class="content-card" id="employee-create-section" hidden><div class="section-heading"><div><h2>Add employee</h2><p>Create an employee record and linked STIKI sign-in account.</p></div></div>' +
    '<form id="employee-create-form" class="account-create-form">' +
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
    '<button class="primary-button" id="create-employee-button" type="submit">Create employee and account</button></form>' +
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
      const counts = {ALL:employees.length,ACTIVE:0,INACTIVE:0,ARCHIVED:0};
      employees.forEach(employee => { if (Object.prototype.hasOwnProperty.call(counts,employee.status)) counts[employee.status]++; });
      const filterBar = '<div class="section-heading" style="gap:8px;flex-wrap:wrap;margin:12px 0">' +
        ['ALL','ACTIVE','INACTIVE','ARCHIVED'].map(status => '<button type="button" class="' +
          (employeeFilter===status?'primary-button':'secondary-button') + '" data-employee-filter="'+status+'">' +
          (status==='ALL'?'All records':status.charAt(0)+status.slice(1).toLowerCase())+' ('+counts[status]+')</button>').join('') + '</div>';
      const searchBox = '<div style="margin:12px 0"><label for="employee-directory-search">Search employees</label>' +
        '<input id="employee-directory-search" type="search" value="' + escapeHtml(employeeSearch) +
        '" placeholder="Search ID, name, department or position" autocomplete="off" style="width:100%;max-width:520px"></div>';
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
          let actions='';
          actions += '<button class="secondary-button" type="button" data-employee-view="'+id+'">View Profile</button> ';
          actions += '<button class="secondary-button" type="button" data-employee-history="'+id+'">History</button> ';
          if (canManage) {
            actions += '<button class="secondary-button" type="button" data-employee-edit="'+id+'">Edit</button> ';
            if(status==='ACTIVE') actions += '<button class="secondary-button" type="button" data-employee-lifecycle="DEACTIVATE" data-employee-id="'+id+'">Deactivate</button>';
            if(status==='INACTIVE') actions += '<button class="secondary-button" type="button" data-employee-lifecycle="REACTIVATE" data-employee-id="'+id+'">Reactivate</button> '+
              '<button class="secondary-button" type="button" data-employee-lifecycle="ARCHIVE" data-employee-id="'+id+'">Archive</button>';
            if(status==='ARCHIVED') actions += '<button class="secondary-button" type="button" data-employee-lifecycle="RESTORE" data-employee-id="'+id+'">Restore</button>';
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
        const historyId = "employee-history-panel";
        let panel = $(historyId);
        if (!panel) {
          panel = document.createElement("section");
          panel.id = historyId;
          panel.className = "content-card";
          list.parentNode.insertBefore(panel, list);
        }
        const events = Array.isArray(result.history) ? result.history : [];
        panel.innerHTML = '<div class="section-heading" style="margin-top:0"><div><p class="eyebrow">EMPLOYEE HISTORY</p><h2>' +
          escapeHtml(employeeId) + '</h2><p>' + events.length + ' recorded event(s)</p></div>' +
          '<button class="secondary-button" id="close-employee-history" type="button">Close</button></div>' +
          (events.length ? '<div style="overflow-x:auto"><table class="data-table" style="width:100%;border-collapse:collapse">' +
            '<thead><tr><th style="text-align:left;padding:10px">Date and time</th><th style="text-align:left;padding:10px">Action</th>' +
            '<th style="text-align:left;padding:10px">Performed by</th><th style="text-align:left;padding:10px">Details</th></tr></thead><tbody>' +
            events.map(item => '<tr><td style="padding:10px;white-space:nowrap">' + escapeHtml(item.timestamp || "—") + '</td>' +
              '<td style="padding:10px">' + escapeHtml(String(item.action || "").replace(/_/g, " ")) + '</td>' +
              '<td style="padding:10px">' + escapeHtml(item.actorRole || "—") + '<br><small>' + escapeHtml(item.actorUserId || "—") + '</small></td>' +
              '<td style="padding:10px">' + escapeHtml(item.summary || "—") + '</td></tr>').join("") +
            '</tbody></table></div>' : '<p>No employee audit events have been recorded yet.</p>') +
          '<p class="form-help">Only actions recorded in the audit log are shown. Older changes that were not logged cannot be reconstructed.</p>';
        $("close-employee-history").addEventListener("click", () => panel.remove());
        panel.scrollIntoView({behavior:"smooth",block:"start"});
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
      try {
        const result = await callPayrollApi({action:"listEmployees",sessionToken:session.token});
        const employee = (Array.isArray(result.employees) ? result.employees : [])
          .find(item => String(item.employeeId) === String(employeeId));
        if (!employee) throw new Error("Employee record could not be found.");
        const profileId = "employee-profile-panel";
        let profile = $(profileId);
        if (!profile) {
          profile = document.createElement("section");
          profile.id = profileId;
          profile.className = "content-card";
          list.parentNode.insertBefore(profile, list);
        }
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
          ["Employment status", employee.status]
        ];
        profile.innerHTML = '<div class="section-heading" style="margin-top:0"><div><p class="eyebrow">EMPLOYEE PROFILE</p><h2>' +
          escapeHtml(employee.fullName || "Employee") + '</h2><p>Read-only employee information</p></div>' +
          '<button class="secondary-button" id="close-employee-profile" type="button">Close</button></div>' +
          '<div class="detail-grid">' + fields.map(([label,value]) =>
            '<div><small>' + escapeHtml(label) + '</small><strong>' + escapeHtml(value || "—") + '</strong></div>'
          ).join("") + '</div>';
        $("close-employee-profile").addEventListener("click", () => profile.remove());
        profile.scrollIntoView({behavior:"smooth",block:"start"});
      } catch (error) {
        alert(error.message || "Could not open employee profile.");
      }
      return;
    }

    const editButton = event.target.closest("[data-employee-edit]");
    if (!editButton) return;
    const employeeId = editButton.dataset.employeeEdit;
    try {
      const result = await callPayrollApi({action:"getEmployeeForEdit",sessionToken:session.token,employeeId:employeeId});
      const employee = result.employee;
      if (!employee) throw new Error("Employee editing is not authorized.");
      const editorId = "employee-edit-panel";
      let panel = $(editorId);
      if (!panel) {
        panel = document.createElement("section");
        panel.id = editorId;
        panel.className = "content-card";
        list.parentNode.insertBefore(panel, list);
      }
      panel.innerHTML = '<h3>Edit employee · ' + escapeHtml(employee.employeeId) + '</h3>' +
        '<form id="employee-edit-form"><div class="detail-grid">' +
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
        '</div><p id="employee-edit-message" class="auth-message" role="status" hidden></p>' +
        '<button class="primary-button" type="submit">Save changes</button> <button class="secondary-button" id="cancel-employee-edit" type="button">Cancel</button></form>';
      const editForm = $("employee-edit-form");
      const set = (name,value) => { editForm.elements[name].value = value || ""; };
      set("firstName",employee.firstName); set("middleName",employee.middleName); set("lastName",employee.lastName);
      set("email",employee.email||""); set("mobile",employee.mobile||""); set("hireDate",employee.hireDate);
      set("basicSalary",employee.basicSalary); set("status",employee.status);
      editForm.elements.departmentId.innerHTML = '<option value="">Select department</option>' + (window.__stikiEmployeeDepartments||[]).map(x=>'<option value="'+escapeHtml(x.departmentId)+'">'+escapeHtml(x.departmentName)+'</option>').join("");
      editForm.elements.departmentId.value=employee.departmentId;
      editForm.elements.positionId.innerHTML=positions.filter(x=>x.departmentId===employee.departmentId).map(x=>'<option value="'+escapeHtml(x.positionId)+'">'+escapeHtml(x.positionTitle)+'</option>').join("");
      editForm.elements.positionId.value=employee.positionId;
      editForm.elements.employmentType.innerHTML=["FULL_TIME","PART_TIME","CONTRACTUAL","CASUAL"].map(x=>'<option value="'+x+'">'+x.replace(/_/g," ")+'</option>').join("");
      editForm.elements.employmentType.value=employee.employmentType;
      editForm.elements.departmentId.addEventListener("change",()=>{
        const dept=editForm.elements.departmentId.value;
        editForm.elements.positionId.innerHTML=positions.filter(x=>x.departmentId===dept).map(x=>'<option value="'+escapeHtml(x.positionId)+'">'+escapeHtml(x.positionTitle)+'</option>').join("");
      });
      $("cancel-employee-edit").addEventListener("click",()=>panel.remove());
      editForm.addEventListener("submit",async submitEvent=>{
        submitEvent.preventDefault();
        const save=editForm.querySelector('button[type="submit"]'); save.disabled=true;
        const payload=Object.fromEntries(new FormData(editForm).entries());
        try {
          await callPayrollApi({action:"updateEmployee",sessionToken:session.token,employeeId:employee.employeeId,employee:payload});
          panel.remove(); employeeRecords = null; await loadEmployees();
        } catch(err) {
          const note=$("employee-edit-message"); note.textContent=err.message||"Could not save employee changes."; note.className="auth-message error"; note.hidden=false; save.disabled=false;
        }
      });
      panel.scrollIntoView({behavior:"smooth",block:"start"});
    } catch (error) { alert(error.message || "Could not open employee editor."); }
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
  form.addEventListener("submit", async event => {
    event.preventDefault();

    const userId = userIdInput.value.trim();
    const password = passwordInput.value;

    if (!/^\d{1,12}$/.test(userId)) {
      return showMessage("Enter the numbers after STIKI-. For example, 0001.", "error");
    }

    if (password.length < 6 || password.length > 12) {
      return showMessage("Your password must be 6 to 12 characters.", "error");
    }

    signInButton.disabled = true;
    signInButton.textContent = "Signing in…";
    message.hidden = true;

    try {
      const payrollSession = await callPayrollApi({
        action: "userIdLogin",
        userId: userId,
        password: password
      });

      if (!payrollSession.token || !payrollSession.user) {
        throw new Error("The backend returned an incomplete login session.");
      }

      saveSession(payrollSession);
      passwordInput.value = "";
      showDashboard(payrollSession.user);
    } catch (error) {
      showMessage(
        error.message || "STIKI sign-in could not be completed. Please try again or contact the administrator.",
        "error"
      );
      console.warn("STIKI User ID sign-in:", error.message);
    } finally {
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

    showDashboard(verifiedUser);
  } catch (error) {
    console.warn("STIKI session validation failed:", error.message);
    clearSession();
    showLogin();
    showMessage("Your STIKI session is no longer valid. Please sign in again.", "error");
  }
}

if ("serviceWorker" in navigator && location.protocol === "https:") {
  window.addEventListener("load", () => navigator.serviceWorker.register("./service-worker.js").catch(console.warn));
}
checkBackend();
restorePayrollSession();
