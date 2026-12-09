/**
 * Normalizes mixed spreadsheet date values (YYYY-MM-DD HH:mm:ss, MM/DD/YYYY, ISO) into YYYY-MM-DD.
 */
export function normalizeDate(raw) {
    const text = String(raw ?? "").trim();
    if (!text)
        return "";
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
 * Normalizes 12-hour or 24-hour time strings into 24-hour HH:mm:ss format.
 */
export function normalizeTime24(raw) {
    const text = String(raw ?? "").trim();
    if (!text)
        return "";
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
 * Formats period-separated employee names (e.g. "Angelica.Talucod") into space-separated display names.
 */
export function formatEmployeeName(rawName) {
    return String(rawName ?? "").trim().replace(/\./g, " ");
}
