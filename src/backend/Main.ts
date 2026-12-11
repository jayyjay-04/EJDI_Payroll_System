function doGet(e: GoogleAppsScript.Events.DoGet): GoogleAppsScript.HTML.HtmlOutput | GoogleAppsScript.Content.TextOutput {
  const action = String(e?.parameter?.action ?? "");
  if (action === "getTable" || action === "getAll") {
    return handleSheetReadRequest(e);
  }

  return HtmlService
    .createHtmlOutputFromFile("index")
    .setTitle("EJDI Payroll System")
    .addMetaTag("viewport", "width=device-width, initial-scale=1");
}
