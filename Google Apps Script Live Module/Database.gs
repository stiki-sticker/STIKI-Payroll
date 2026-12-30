
/**
 * STIKI Payroll - Database Management
 * Safely creates sheets and adds missing headers.
 * Existing columns and employee records are preserved.
 */

function setupDatabase() {
  // Use the exact database ID already checked by checkDatabaseSetup().
  const ss = getDatabase_();

  if (!ss) {
    throw new Error(
      "Bind this Apps Script project to the STIKI Payroll spreadsheet first."
    );
  }

  const results = [];

  Object.entries(SHEET_HEADERS).forEach(([name, headers]) => {
    let sheet = ss.getSheetByName(name);

    if (!sheet) {
      sheet = ss.insertSheet(name);
    }

    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, headers.length)
        .setValues([headers]);
    } else {
      const lastColumn = sheet.getLastColumn();

      const existingHeaders = sheet
        .getRange(1, 1, 1, lastColumn)
        .getDisplayValues()[0]
        .map(header => String(header).trim());

      const normalizedHeaders = existingHeaders.filter(Boolean);

      if (new Set(normalizedHeaders).size !== normalizedHeaders.length) {
        throw new Error(
          "Duplicate headers detected in " + name +
          ". Please review this sheet before migration."
        );
      }

      const missingHeaders = headers.filter(
        header => !existingHeaders.includes(header)
      );

      if (missingHeaders.length > 0) {
        sheet.getRange(
          1,
          lastColumn + 1,
          1,
          missingHeaders.length
        ).setValues([missingHeaders]);
      }
    }

    const finalColumn = sheet.getLastColumn();

    sheet.setFrozenRows(1);

    if (finalColumn > 0) {
      sheet.getRange(1, 1, 1, finalColumn)
        .setFontWeight("bold")
        .setBackground("#182b49")
        .setFontColor("#ffffff");

      sheet.autoResizeColumns(1, finalColumn);
    }

    results.push({
      sheet: name,
      status: "verified"
    });
  });

  PropertiesService.getScriptProperties()
    .setProperty("DATABASE_SPREADSHEET_ID", ss.getId());

  return {
    ok: true,
    spreadsheetName: ss.getName(),
    sheetsCreatedOrVerified: results
  };
}


/**
 * Returns the configured payroll spreadsheet.
 */
function getDatabase_() {
  const id = PropertiesService.getScriptProperties()
    .getProperty("DATABASE_SPREADSHEET_ID");

  if (!id) {
    throw new Error(
      "Database not configured. Run setupDatabase() first."
    );
  }

  return SpreadsheetApp.openById(id);
}


/**
 * Gets a sheet by its configured name.
 */
function getSheet_(sheetName) {
  const ss = getDatabase_();
  const sheet = ss.getSheetByName(sheetName);

  if (!sheet) {
    throw new Error("Required sheet not found: " + sheetName);
  }

  return sheet;
}


/**
 * Read-only database structure diagnostic.
 */
function checkDatabaseSetup() {
  const ss = getDatabase_();
  const results = [];

  Object.entries(SHEET_HEADERS).forEach(([name, headers]) => {
    const sheet = ss.getSheetByName(name);

    if (!sheet) {
      results.push({
        sheet: name,
        status: "MISSING",
        missingHeaders: headers
      });
      return;
    }

    const lastColumn = sheet.getLastColumn();

    const existingHeaders = lastColumn > 0
      ? sheet.getRange(1, 1, 1, lastColumn)
          .getDisplayValues()[0]
          .map(header => String(header).trim())
      : [];

    const missingHeaders = headers.filter(
      header => !existingHeaders.includes(header)
    );

    results.push({
      sheet: name,
      status: missingHeaders.length ? "INCOMPLETE" : "READY",
      dataRows: Math.max(0, sheet.getLastRow() - 1),
      missingHeaders: missingHeaders
    });
  });

  console.log(JSON.stringify(results, null, 2));

  return results;
}
