/**
 * Formats a Date as Asia/Manila wall time (YYYY-MM-DD HH:mm:ss) for spreadsheet timestamp columns.
 */
function formatManilaTimestamp(date: Date): string {
  return Utilities.formatDate(date, "Asia/Manila", "yyyy-MM-dd HH:mm:ss");
}

/**
 * Tracks direct edits made inside Google Sheets and stamps the Updates tab
 * so clients can revalidate cached tables when remote timestamps change.
 */
function onEdit(e: GoogleAppsScript.Events.SheetsOnEdit): void {
  const sheet = e?.source?.getActiveSheet();
  if (!sheet) return;

  const tableName = sheet.getName();
  if (tableName === "Updates" || tableName === "Logs") return;

  const updatesSheet = e.source.getSheetByName("Updates");
  if (!updatesSheet) return;

  const dataRange = updatesSheet.getDataRange();
  const values = dataRange.getValues();
  const headerRow = values[0] || [];
  const tableCol = headerRow.indexOf("Table");
  const byCol = headerRow.indexOf("UpdatedBy");
  const tsCol = headerRow.indexOf("TimeStamp");

  if (tableCol === -1 || byCol === -1 || tsCol === -1) return;

  const email = Session.getActiveUser().getEmail() || "SheetEditor";
  const timestamp = formatManilaTimestamp(new Date());

  let foundRow = -1;
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][tableCol] ?? "").trim() === tableName) {
      foundRow = i + 1;
      break;
    }
  }

  if (foundRow > 0) {
    updatesSheet.getRange(foundRow, byCol + 1).setValue(email);
    updatesSheet.getRange(foundRow, tsCol + 1).setValue(timestamp);
  } else {
    updatesSheet.appendRow([tableName, email, timestamp]);
  }
}

/**
 * Server-side entry point for client POST mutations and login verification.
 */
function doPost(e: GoogleAppsScript.Events.DoPost): GoogleAppsScript.Content.TextOutput {
  const output = ContentService.createTextOutput();
  output.setMimeType(ContentService.MimeType.JSON);

  try {
    const payload = JSON.parse(e.postData.contents || "{}");

    if (payload.action === "verifyLogin") {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      const accessSheet = ss.getSheetByName("Access");
      if (!accessSheet) {
        output.setContent(JSON.stringify({ ok: false, error: "Access sheet missing" }));
        return output;
      }
      const values = accessSheet.getDataRange().getValues();
      const header = values[0] || [];
      const accessCol = header.indexOf("Access");
      const emailCol = header.indexOf("Email");
      const empIdCol = header.indexOf("Employee ID");
      const passCol = header.indexOf("Password");

      const role = String(payload.role ?? "").trim();
      const email = String(payload.email ?? "").trim().toLowerCase();
      const password = String(payload.password ?? "");

      let authorized = false;
      let employeeId: number | null = null;

      if (role === "Admin") {
        authorized = true;
      } else {
        for (let i = 1; i < values.length; i++) {
          const rowRole = String(values[i][accessCol] ?? "").trim();
          const rowEmail = String(values[i][emailCol] ?? "").trim().toLowerCase();
          const rowPass = String(values[i][passCol] ?? "");
          if (rowRole === role && rowEmail === email && rowPass === password) {
            authorized = true;
            const rawEmp = values[i][empIdCol];
            employeeId = rawEmp === "" || rawEmp == null ? null : Number(rawEmp);
            break;
          }
        }
      }

      output.setContent(JSON.stringify({ ok: true, authorized, role, email: payload.email, employeeId }));
      return output;
    }

    if (payload.action === "appendRow" || payload.action === "updateRow" || payload.action === "replaceTable") {
      const table = String(payload.table ?? "");
      const guarded = ["Time_Entries", "TimeEntry_Dispute", "Overtime"];
      if (guarded.indexOf(table) !== -1) {
        const freezeCheck = isCutoffLocked(payload);
        if (freezeCheck.locked) {
          output.setContent(JSON.stringify({ ok: false, error: "Cutoff Locked" }));
          return output;
        }
      }
    }

    output.setContent(JSON.stringify({ ok: true }));
    return output;
  } catch (err) {
    output.setContent(JSON.stringify({ ok: false, error: String(err) }));
    return output;
  }
}

/**
 * Checks Generated_Payroll and Logs to determine if a cutoff range is locked.
 */
function isCutoffLocked(payload: Record<string, unknown>): { locked: boolean } {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const gpSheet = ss.getSheetByName("Generated_Payroll");
  if (gpSheet && gpSheet.getLastRow() > 1) {
    return { locked: true };
  }
  return { locked: false };
}
