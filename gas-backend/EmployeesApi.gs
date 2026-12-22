/**
 * STIKI Payroll - Employee Directory API
 *
 * Read-only employee directory.
 * Access: DEVELOPER and ADMIN only.
 *
 * Sensitive fields deliberately excluded:
 * - Email
 * - Mobile
 * - Basic_Salary
 */

function handleEmployeeApiAction_(action, body) {
  if (action !== "listEmployees") {
    throw new Error("Employee action not available.");
  }

  const authenticatedUser = requireAuthenticatedUser_(
    body.sessionToken
  );

  requireAdminOrDeveloper_(authenticatedUser);

  return {
    ok: true,
    employees: listEmployees_()
  };
}


/**
 * Reads approved employee directory fields.
 */
function listEmployees_() {
  const employeeSheet = getSheet_(
    APP_CONFIG.SHEETS.EMPLOYEES
  );

  const departmentSheet = getSheet_(
    APP_CONFIG.SHEETS.DEPARTMENTS
  );

  const positionSheet = getSheet_(
    APP_CONFIG.SHEETS.POSITIONS
  );

  const employeeMap = getHeaderMap_(employeeSheet);
  const departmentMap = getHeaderMap_(departmentSheet);
  const positionMap = getHeaderMap_(positionSheet);

  requireColumns_(employeeMap, [
    "Employee_ID",
    "First_Name",
    "Middle_Name",
    "Last_Name",
    "Department_ID",
    "Position_ID",
    "Employment_Type",
    "Hire_Date",
    "Status"
  ]);

  requireColumns_(departmentMap, [
    "Department_ID",
    "Department_Name"
  ]);

  requireColumns_(positionMap, [
    "Position_ID",
    "Position_Title"
  ]);

  const departments = buildEmployeeLookup_(
    departmentSheet,
    departmentMap,
    "Department_ID",
    "Department_Name"
  );

  const positions = buildEmployeeLookup_(
    positionSheet,
    positionMap,
    "Position_ID",
    "Position_Title"
  );

  const values = employeeSheet.getDataRange().getValues();
  const employees = [];
  const seenIds = {};

  for (let i = 1; i < values.length; i++) {
    const row = values[i];

    const employeeId = normalizeEmployeeId_(
      row[employeeMap.Employee_ID]
    );

    // Ignore completely empty employee rows.
    if (!employeeId) {
      continue;
    }

    if (seenIds[employeeId]) {
      throw new Error(
        "Duplicate Employee_ID detected: " + employeeId
      );
    }

    seenIds[employeeId] = true;

    const firstName = employeeDirectoryText_(
      row[employeeMap.First_Name]
    );

    const middleName = employeeDirectoryText_(
      row[employeeMap.Middle_Name]
    );

    const lastName = employeeDirectoryText_(
      row[employeeMap.Last_Name]
    );

    const departmentId = employeeDirectoryText_(
      row[employeeMap.Department_ID]
    );

    const positionId = employeeDirectoryText_(
      row[employeeMap.Position_ID]
    );

    const fullName = [
      firstName,
      middleName,
      lastName
    ].filter(Boolean).join(" ");

    employees.push({
      employeeId: employeeId,
      firstName: firstName,
      middleName: middleName,
      lastName: lastName,
      fullName: fullName,

      departmentId: departmentId,
      departmentName: departments[departmentId] || "",

      positionId: positionId,
      positionTitle: positions[positionId] || "",

      employmentType: employeeDirectoryText_(
        row[employeeMap.Employment_Type]
      ),

      hireDate: employeeDirectoryDate_(
        row[employeeMap.Hire_Date]
      ),

      status: normalizeStatus_(
        row[employeeMap.Status]
      )
    });
  }

  employees.sort(function(a, b) {
    const lastNameCompare = a.lastName.localeCompare(
      b.lastName,
      undefined,
      { sensitivity: "base" }
    );

    if (lastNameCompare !== 0) {
      return lastNameCompare;
    }

    return a.firstName.localeCompare(
      b.firstName,
      undefined,
      { sensitivity: "base" }
    );
  });

  return employees;
}


/**
 * Creates an ID-to-name lookup.
 * Duplicate IDs are treated as data-integrity errors.
 */
function buildEmployeeLookup_(
  sheet,
  headerMap,
  idColumn,
  nameColumn
) {
  const values = sheet.getDataRange().getValues();
  const lookup = {};

  for (let i = 1; i < values.length; i++) {
    const id = String(
      values[i][headerMap[idColumn]] || ""
    ).trim();

    const name = String(
      values[i][headerMap[nameColumn]] || ""
    ).trim();

    if (!id) {
      continue;
    }

    if (Object.prototype.hasOwnProperty.call(lookup, id)) {
      throw new Error(
        "Duplicate " + idColumn + " detected: " + id
      );
    }

    lookup[id] = name;
  }

  return lookup;
}


/**
 * Converts sheet values into safe display strings.
 */
function employeeDirectoryText_(value) {
  if (value === null || value === undefined) {
    return "";
  }

  return String(value).trim();
}


/**
 * Formats dates consistently using the application timezone.
 */
function employeeDirectoryDate_(value) {
  if (!value) {
    return "";
  }

  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(
      value,
      APP_CONFIG.TIME_ZONE,
      "yyyy-MM-dd"
    );
  }

  return String(value).trim();
}