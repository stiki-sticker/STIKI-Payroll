/**
 * STIKI Payroll - Archive Preflight
 *
 * READ-ONLY diagnostic. This file does not create archive tabs,
 * copy records, delete rows, or install triggers.
 *
 * Run previewArchiveRun() before the first archive operation.
 */

function previewArchiveRun() {
  const categories = ["ATTENDANCE", "LEAVE", "AUDIT_LOGS"];
  const results = categories.map(previewArchiveCategory_);
  const safe = results.every(function (item) {
    return item.ok && item.duplicateSourceKeys.length === 0 &&
      item.emptyKeys === 0 && item.archiveKeyConflicts.length === 0;
  });

  const report = {
    ok: true,
    readOnly: true,
    safeToProceed: safe,
    checkedAt: new Date(),
    archiveConfigured: Boolean(
      PropertiesService.getScriptProperties().getProperty(ARCHIVE_CONFIG.PROPERTY_KEY)
    ),
    categories: results
  };

  Logger.log(JSON.stringify(report, null, 2));
  return report;
}

function previewArchiveCategory_(category) {
  try {
    const sourceName = archiveSourceSheetName_(category);
    const keyName = archiveKeyColumn_(category);
    const source = getSheet_(sourceName);
    const map = getHeaderMap_(source);

    if (map[keyName] === undefined) {
      throw new Error("Missing source key column: " + keyName);
    }

    const lastRow = source.getLastRow();
    const lastColumn = source.getLastColumn();
    const now = new Date();
    const cutoff = archiveCutoff_(category, now);

    if (lastRow < 2) {
      return {
        category: category,
        ok: true,
        sourceSheet: sourceName,
        totalRows: 0,
        eligibleRows: 0,
        emptyKeys: 0,
        duplicateSourceKeys: [],
        archiveKeyConflicts: [],
        cutoff: cutoff
      };
    }

    const rows = source.getRange(2, 1, lastRow - 1, lastColumn).getValues();
    const eligible = [];
    const sourceKeyCounts = {};
    let emptyKeys = 0;

    rows.forEach(function (row, index) {
      if (!archiveRowEligible_(category, row, map, cutoff)) return;
      const key = String(row[map[keyName]] || "").trim();
      if (!key) {
        emptyKeys++;
        return;
      }
      sourceKeyCounts[key] = (sourceKeyCounts[key] || 0) + 1;
      eligible.push({ key: key, rowNumber: index + 2 });
    });

    const duplicateSourceKeys = Object.keys(sourceKeyCounts).filter(function (key) {
      return sourceKeyCounts[key] > 1;
    });

    const archive = getArchiveDatabase_();
    const period = Utilities.formatDate(cutoff, APP_CONFIG.TIME_ZONE, "yyyy_MM");
    const destinationName = category + "_" + period;
    const destination = archive.getSheetByName(destinationName);
    const archiveKeyConflicts = [];

    if (destination && destination.getLastRow() > 1) {
      const destinationMap = getHeaderMap_(destination);
      if (destinationMap[keyName] === undefined) {
        throw new Error("Archive destination is missing key column: " + keyName);
      }

      const destinationKeys = destination
        .getRange(2, destinationMap[keyName] + 1, destination.getLastRow() - 1, 1)
        .getDisplayValues()
        .map(function (row) { return String(row[0] || "").trim(); });

      const destinationCounts = {};
      destinationKeys.forEach(function (key) {
        if (key) destinationCounts[key] = (destinationCounts[key] || 0) + 1;
      });

      eligible.forEach(function (item) {
        if ((destinationCounts[item.key] || 0) > 1) {
          archiveKeyConflicts.push(item.key + " (duplicate in archive)");
        }
      });
    }

    return {
      category: category,
      ok: true,
      sourceSheet: sourceName,
      totalRows: rows.length,
      eligibleRows: eligible.length,
      emptyKeys: emptyKeys,
      duplicateSourceKeys: duplicateSourceKeys.slice(0, 50),
      archiveKeyConflicts: archiveKeyConflicts.slice(0, 50),
      destinationSheet: destinationName,
      destinationExists: Boolean(destination),
      cutoff: cutoff
    };
  } catch (error) {
    return {
      category: category,
      ok: false,
      error: String(error.message || error),
      eligibleRows: null,
      emptyKeys: null,
      duplicateSourceKeys: [],
      archiveKeyConflicts: []
    };
  }
}
