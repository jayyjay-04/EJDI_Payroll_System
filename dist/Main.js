"use strict";
function doGet(e) {
    var _a;
    var _b;
    const action = String((_b = (_a = e === null || e === void 0 ? void 0 : e.parameter) === null || _a === void 0 ? void 0 : _a.action) !== null && _b !== void 0 ? _b : "");
    if (action === "getTable" || action === "getAll") {
        return handleSheetReadRequest(e);
    }
    return HtmlService
        .createHtmlOutputFromFile("index")
        .setTitle("EJDI Payroll System")
        .addMetaTag("viewport", "width=device-width, initial-scale=1");
}
