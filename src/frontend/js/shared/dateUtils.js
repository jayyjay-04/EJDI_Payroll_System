/**
 * Formats a Date from its UTC components as YYYY-MM-DD HH:mm:ss.
 */
function formatUtcComponents(date) {
    const y = date.getUTCFullYear();
    const m = String(date.getUTCMonth() + 1).padStart(2, "0");
    const d = String(date.getUTCDate()).padStart(2, "0");
    const hh = String(date.getUTCHours()).padStart(2, "0");
    const mm = String(date.getUTCMinutes()).padStart(2, "0");
    const ss = String(date.getUTCSeconds()).padStart(2, "0");
    return `${y}-${m}-${d} ${hh}:${mm}:${ss}`;
}
/**
 * Checks whether a timestamp string carries an explicit timezone designator (Z or UTC offset).
 */
function isTimezoneAwareIso(text) {
    return /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/i.test(text.trim());
}
/**
 * Converts a Google Sheets serial date number into a YYYY-MM-DD HH:mm:ss wall-time string.
 * Sheet serials encode wall-clock time against the 1899-12-30 epoch, so UTC components are used directly.
 */
function sheetSerialToTimestamp(value) {
    const epochMs = Date.UTC(1899, 11, 30);
    return formatUtcComponents(new Date(epochMs + value * 86400000));
}
/**
 * Converts epoch milliseconds into Asia/Manila (UTC+8) wall-time YYYY-MM-DD HH:mm:ss.
 */
function epochToManilaTimestamp(epochMs) {
    return formatUtcComponents(new Date(epochMs + 8 * 3600000));
}
/**
 * Normalizes any spreadsheet timestamp (ISO Zulu string, UTC offset string, plain
 * YYYY-MM-DD HH:mm:ss wall time, Excel/Sheets serial number, epoch, or Date object)
 * into an Asia/Manila (UTC+8) YYYY-MM-DD HH:mm:ss wall-time string.
 * Plain wall-time strings are assumed to already be Asia/Manila and are not shifted.
 */
export function normalizeTimestamp(raw) {
    if (raw instanceof Date) {
        return Number.isNaN(raw.getTime()) ? "" : epochToManilaTimestamp(raw.getTime());
    }
    if (typeof raw === "number" && Number.isFinite(raw)) {
        if (raw > 1e11)
            return epochToManilaTimestamp(raw);
        if (raw > 1e9)
            return epochToManilaTimestamp(raw * 1000);
        if (raw > 0)
            return sheetSerialToTimestamp(raw);
        return "";
    }
    const text = String(raw ?? "").trim();
    if (!text)
        return "";
    if (/^\d+(\.\d+)?$/.test(text)) {
        const numeric = Number(text);
        if (numeric > 1e11)
            return epochToManilaTimestamp(numeric);
        if (numeric > 1e9)
            return epochToManilaTimestamp(numeric * 1000);
        if (numeric > 0 && numeric < 200000)
            return sheetSerialToTimestamp(numeric);
    }
    if (isTimezoneAwareIso(text)) {
        const parsed = new Date(text);
        return Number.isNaN(parsed.getTime()) ? "" : epochToManilaTimestamp(parsed.getTime());
    }
    const datePart = normalizeDate(text);
    const timePart = normalizeTime24(text);
    if (datePart && timePart.includes(":"))
        return `${datePart} ${timePart}`;
    return datePart;
}
/**
 * Normalizes mixed spreadsheet date values (YYYY-MM-DD HH:mm:ss, MM/DD/YYYY, ISO) into YYYY-MM-DD,
 * converting timezone-aware timestamps into Asia/Manila calendar dates first.
 */
export function normalizeDate(raw) {
    if (raw instanceof Date || typeof raw === "number") {
        return normalizeTimestamp(raw).slice(0, 10);
    }
    const text = String(raw ?? "").trim();
    if (!text)
        return "";
    if (isTimezoneAwareIso(text)) {
        return normalizeTimestamp(text).slice(0, 10);
    }
    const isoMatch = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch) {
        return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    }
    const slashMatch = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (slashMatch) {
        const month = slashMatch[1].padStart(2, "0");
        const day = slashMatch[2].padStart(2, "0");
        return `${slashMatch[3]}-${month}-${day}`;
    }
    const parsed = new Date(text);
    if (!Number.isNaN(parsed.getTime())) {
        const y = parsed.getFullYear();
        const m = String(parsed.getMonth() + 1).padStart(2, "0");
        const d = String(parsed.getDate()).padStart(2, "0");
        return `${y}-${m}-${d}`;
    }
    return text;
}
/**
 * Normalizes 12-hour or 24-hour time strings into 24-hour HH:mm:ss format,
 * converting timezone-aware timestamps into Asia/Manila wall time first.
 */
export function normalizeTime24(raw) {
    if (raw instanceof Date || typeof raw === "number") {
        return normalizeTimestamp(raw).split(" ")[1] ?? "";
    }
    const text = String(raw ?? "").trim();
    if (!text)
        return "";
    if (isTimezoneAwareIso(text)) {
        return normalizeTimestamp(text).split(" ")[1] ?? "";
    }
    const amPmMatch = text.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)$/i);
    if (amPmMatch) {
        let hours = Number(amPmMatch[1]);
        const minutes = amPmMatch[2];
        const seconds = amPmMatch[3] || "00";
        const period = amPmMatch[4].toUpperCase();
        if (period === "PM" && hours < 12)
            hours += 12;
        if (period === "AM" && hours === 12)
            hours = 0;
        return `${String(hours).padStart(2, "0")}:${minutes}:${seconds}`;
    }
    const plainMatch = text.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (plainMatch) {
        const hours = plainMatch[1].padStart(2, "0");
        const minutes = plainMatch[2];
        const seconds = plainMatch[3] || "00";
        return `${hours}:${minutes}:${seconds}`;
    }
    return text;
}
/**
 * Normalizes component/compensation Type strings to uppercase ADD or DEDUCT.
 */
export function normalizeComponentType(raw) {
    const normalized = String(raw ?? "").trim().toUpperCase();
    return normalized === "DEDUCT" ? "DEDUCT" : "ADD";
}
/**
 * Formats period-separated or lowercase employee names (e.g. "Angelica.Talucod" or "rose ann ignacio")
 * into clean Title Case display names.
 */
export function formatEmployeeName(rawName) {
    return String(rawName ?? "")
        .trim()
        .replace(/\./g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .replace(/\b([a-zA-Z])([a-zA-Z]*)/g, (_, first, rest) => `${first.toUpperCase()}${rest.toLowerCase()}`);
}
