
function doGet(): GoogleAppsScript.HTML.HtmlOutput {
  return HtmlService
    .createHtmlOutputFromFile("index")
    .setTitle("EJDI Payroll System")
    .addMetaTag("viewport", "width=device-width, initial-scale=1");
}
