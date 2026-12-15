import { PayrollStore } from "../../shared/store.js";
import { requireAuth } from "../../shared/auth.js";
import { sortRows, bindSortableHeaders } from "../../shared/tableSort.js";
import { normalizeDate, normalizeTime24, normalizeTimestamp, formatEmployeeName, } from "../../shared/dateUtils.js";
import { initTheme } from "../../shared/theme.js";
import { runBiometricsSync } from "./biometricsSync.js";
const SLOT_COUNT = 6;
/**
 * Standard workday slot expectations: 8:00 AM time in, lunch out 12:00 PM and in 1:00 PM,
 * afternoon break out 3:00 PM and in 3:20 PM, time out 5:00 PM.
 */
const SLOT_EXPECTED_TIMES = ["8:00 AM", "12:00 PM", "1:00 PM", "3:00 PM", "3:20 PM", "5:00 PM"];
const ANTI_SPAM_MINUTES = 10;
const PERIOD_STORAGE_KEY = "ejdi_period";
const ROLE_STORAGE_KEY = "ejdi_preview_role";
/**
 * Escapes HTML special characters before rendering values into table markup.
 */
function escapeHtml(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}
/**
 * Reads the active preview role from sessionStorage, defaulting to FINANCE.
 */
function getActiveRole() {
    try {
        const raw = (sessionStorage.getItem(ROLE_STORAGE_KEY) || "FINANCE").toUpperCase();
        return raw === "HR" ? "HR" : "FINANCE";
    }
    catch {
        return "FINANCE";
    }
}
/**
 * Returns the active user identifier for Updates sheet audit stamps.
 */
function getUpdatedBy() {
    try {
        return sessionStorage.getItem("ejdi_user") || getActiveRole();
    }
    catch {
        return "System";
    }
}
/**
 * Computes the semi-monthly cutoff key (YYYY-MM-01 or YYYY-MM-16) for a YYYY-MM-DD date.
 */
function getCutoffKey(dateStr) {
    if (!dateStr || dateStr.length < 10)
        return "";
    const day = Number(dateStr.slice(8, 10));
    if (!Number.isFinite(day))
        return "";
    return day <= 15 ? `${dateStr.slice(0, 7)}-01` : `${dateStr.slice(0, 7)}-16`;
}
/**
 * Formats a cutoff key into its display label.
 */
function getCutoffLabel(key) {
    const [y, m, d] = key.split("-");
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const mi = Number(m) - 1;
    if (d === "01")
        return `${months[mi]} 1 – 15, ${y}`;
    const lastDay = new Date(Number(y), mi + 1, 0).getDate();
    return `${months[mi]} 16 – ${lastDay}, ${y}`;
}
/**
 * Builds the composite Time_Entries primary key (EmployeeID + MMDDYYYY).
 */
function buildCompositePunchId(employeeId, dateStr) {
    const clean = normalizeDate(dateStr);
    if (clean.length < 10)
        return `${employeeId}-RAW`;
    const [y, m, d] = clean.split("-");
    return `${employeeId}${m}${d}${y}`;
}
/**
 * Converts an HH:mm:ss time string into total minutes since midnight.
 */
function timeToMinutes(time) {
    const parts = time.split(":");
    return Number(parts[0]) * 60 + Number(parts[1]);
}
/**
 * Converts a 24-hour or 12-hour time string into civilian 12-hour clock format (h:mm AM/PM).
 */
function formatTime12h(value) {
    const text = String(value ?? "");
    const periodMatch = text.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)/i);
    if (periodMatch) {
        return `${Number(periodMatch[1])}:${periodMatch[2]} ${periodMatch[4].toUpperCase()}`;
    }
    const match = text.match(/(\d{1,2}):(\d{2})/);
    if (!match)
        return text;
    let hours = Number(match[1]);
    const suffix = hours >= 12 ? "PM" : "AM";
    hours = hours % 12 || 12;
    return `${hours}:${match[2]} ${suffix}`;
}
/**
 * Formats a full date-time stamp for display with a normalized date and 12-hour civilian time.
 */
function formatDateTime12h(value) {
    const normalized = normalizeTimestamp(String(value ?? ""));
    if (!normalized)
        return String(value ?? "");
    const parts = normalized.split(" ");
    return parts[1] ? `${parts[0]} ${formatTime12h(parts[1])}` : parts[0];
}
/**
 * Removes consecutive punches that occur within the anti-spam window of the
 * previously kept punch, returning chronologically ordered valid punches.
 */
function applyAntiSpamFilter(punches) {
    const filtered = [];
    let lastMinutes = null;
    for (const punch of punches) {
        const normalized = normalizeTime24(punch);
        if (!normalized.includes(":"))
            continue;
        const minutes = timeToMinutes(normalized);
        if (!Number.isFinite(minutes))
            continue;
        if (lastMinutes !== null && minutes - lastMinutes < ANTI_SPAM_MINUTES) {
            continue;
        }
        filtered.push(normalized);
        lastMinutes = minutes;
    }
    return filtered;
}
/**
 * Groups raw punches by employee and date, applies the anti-spam filter, and
 * maps valid punches into the 6 daily DTR slots.
 */
function pivotTimeEntries(entries, employees) {
    const nameById = new Map();
    for (const emp of employees) {
        nameById.set(Number(emp["Employee ID"]), formatEmployeeName(emp.Name));
    }
    const grouped = new Map();
    for (const entry of entries) {
        const empId = Number(entry["Employee ID"]);
        const date = normalizeDate(entry["Time Entry"]);
        if (!Number.isFinite(empId) || !date)
            continue;
        const key = `${empId}|${date}`;
        const bucket = grouped.get(key) ?? [];
        bucket.push(entry);
        grouped.set(key, bucket);
    }
    const rows = [];
    for (const [key, group] of grouped) {
        const [employeeIdStr, date] = key.split("|");
        const employeeId = Number(employeeIdStr);
        const name = nameById.get(employeeId) ?? String(group[0]?.name || employeeId);
        const times = group
            .map((entry) => normalizeTimestamp(entry["Time Entry"]))
            .filter(Boolean)
            .sort();
        const filtered = applyAntiSpamFilter(times);
        const slots = [null, null, null, null, null, null];
        for (let i = 0; i < Math.min(filtered.length, SLOT_COUNT); i++) {
            slots[i] = filtered[i];
        }
        const isIncomplete = filtered.length === 0 || filtered.length % 2 !== 0;
        const state = isIncomplete ? "Incomplete" : "Complete";
        rows.push({
            employeeId,
            name,
            date,
            t1: slots[0] ?? "",
            t2: slots[1] ?? "",
            t3: slots[2] ?? "",
            t4: slots[3] ?? "",
            t5: slots[4] ?? "",
            t6: slots[5] ?? "",
            slots,
            state,
        });
    }
    rows.sort((a, b) => a.date.localeCompare(b.date) || a.employeeId - b.employeeId);
    return rows;
}
/**
 * Parses uploaded CSV text into normalized RawTimeEntryRow records.
 */
function parseCsvTimeEntries(csvText, employees) {
    const nameById = new Map();
    for (const emp of employees) {
        nameById.set(Number(emp["Employee ID"]), formatEmployeeName(emp.Name));
    }
    const lines = csvText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0);
    if (lines.length === 0)
        return [];
    const parsed = [];
    const startIdx = /employee|id/i.test(lines[0]) ? 1 : 0;
    for (let i = startIdx; i < lines.length; i++) {
        const cols = lines[i].split(",").map((c) => c.replace(/^["']|["']$/g, "").trim());
        if (cols.length < 2)
            continue;
        const empId = Number(cols[0]);
        if (!Number.isFinite(empId))
            continue;
        let rawStamp = "";
        if (cols.length >= 3 && /\d{1,2}:\d{2}/.test(cols[2])) {
            const datePart = normalizeDate(cols[1]);
            const timePart = normalizeTime24(cols[2]);
            rawStamp = datePart && timePart ? `${datePart} ${timePart}` : `${cols[1]} ${cols[2]}`;
        }
        else {
            rawStamp = cols[1];
        }
        const cleanDate = normalizeDate(rawStamp);
        const cleanTime = normalizeTime24(rawStamp);
        if (!cleanDate || !cleanTime.includes(":"))
            continue;
        parsed.push({
            ID: buildCompositePunchId(empId, cleanDate),
            "Employee ID": empId,
            name: nameById.get(empId) ?? `Employee #${empId}`,
            "Time Entry": `${cleanDate} ${cleanTime}`,
        });
    }
    return parsed;
}
/**
 * Initializes the Stage 2 Attendance & DTR module backed by live Google Sheets Time_Entries.
 */
async function initAttendanceDtr() {
    const notice = document.getElementById("attendanceNotice");
    const roleBadge = document.getElementById("attendanceRoleBadge");
    const searchInput = document.getElementById("dtrSearch");
    const rawSearchInput = document.getElementById("rawSearch");
    const stateFilter = document.getElementById("dtrStateFilter");
    const dateSelect = document.getElementById("dtrDateSelect");
    const pivotedPageSizeSelect = document.getElementById("pivotedPageSize");
    const pivotedPageInfo = document.getElementById("pivotedPageInfo");
    const pivotedPageNum = document.getElementById("pivotedPageNum");
    const pivotedFirstBtn = document.getElementById("pivotedFirstBtn");
    const pivotedPrevBtn = document.getElementById("pivotedPrevBtn");
    const pivotedNextBtn = document.getElementById("pivotedNextBtn");
    const pivotedLastBtn = document.getElementById("pivotedLastBtn");
    const rawPageSizeSelect = document.getElementById("rawPageSize");
    const rawPageInfo = document.getElementById("rawPageInfo");
    const rawPageNum = document.getElementById("rawPageNum");
    const rawFirstBtn = document.getElementById("rawFirstBtn");
    const rawPrevBtn = document.getElementById("rawPrevBtn");
    const rawNextBtn = document.getElementById("rawNextBtn");
    const rawLastBtn = document.getElementById("rawLastBtn");
    const modalBackdrop = document.getElementById("attendanceModalBackdrop");
    const modalTitle = document.getElementById("attendanceModalTitle");
    const modalForm = document.getElementById("attendanceModalForm");
    const modalClose = document.getElementById("attendanceModalClose");
    let entries = [];
    let employees = [];
    let allPivotedRows = [];
    let activeCutoff = "";
    let lastSyncSource = "Google_Sheets";
    let pivotSortKey = "date";
    let pivotSortDir = "asc";
    let pivotedPage = 1;
    let pivotedPageSize = 25;
    let pivotedTotalPages = 1;
    let rawSortKey = "Time Entry";
    let rawSortDir = "asc";
    let rawPage = 1;
    let rawPageSize = 25;
    let rawTotalPages = 1;
    const setNotice = (message) => {
        if (notice)
            notice.textContent = message;
    };
    /**
     * Opens the reusable monochrome modal dialog with async submit support.
     */
    const openModal = (title, bodyHtml, onSubmit) => {
        if (!modalBackdrop || !modalTitle || !modalForm)
            return;
        if (getActiveRole() === "HR") {
            setNotice("HR role is read-only. Switch to FINANCE in the top bar to log or upload punches.");
            return;
        }
        modalTitle.textContent = title;
        modalForm.innerHTML = bodyHtml;
        modalBackdrop.hidden = false;
        modalForm.onsubmit = async (event) => {
            event.preventDefault();
            const submitBtn = modalForm.querySelector('button[type="submit"]');
            const originalText = submitBtn?.textContent || "Save";
            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.textContent = "Saving...";
            }
            try {
                const formData = new FormData(modalForm);
                await onSubmit(formData);
                modalBackdrop.hidden = true;
            }
            catch (err) {
                setNotice(`Write failed: ${err instanceof Error ? err.message : String(err)}`);
            }
            finally {
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.textContent = originalText;
                }
            }
        };
    };
    const closeModal = () => {
        if (modalBackdrop)
            modalBackdrop.hidden = true;
    };
    modalClose?.addEventListener("click", closeModal);
    modalBackdrop?.addEventListener("click", (event) => {
        if (event.target === modalBackdrop)
            closeModal();
    });
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && modalBackdrop && !modalBackdrop.hidden) {
            closeModal();
        }
    });
    /**
     * Enforces FINANCE vs HR role permissions on Stage 2 write buttons.
     */
    const applyRolePermissions = () => {
        const isHr = getActiveRole() === "HR";
        if (roleBadge) {
            roleBadge.textContent = isHr ? "HR · READ-ONLY" : "FINANCE";
        }
        document
            .querySelectorAll('[data-action="log-punch"], [data-action="upload-csv"], [data-action="sync-biometrics"]')
            .forEach((btn) => {
            btn.disabled = isHr;
            btn.title = isHr ? "Read-only in HR preview mode" : "";
        });
    };
    /**
     * Rebuilds pivoted DTR rows and updates the sync source badge from live sheet data.
     */
    const rebuildPivotState = () => {
        allPivotedRows = pivotTimeEntries(entries, employees);
        const sourceEl = document.getElementById("lastSyncSourceValue");
        if (sourceEl) {
            sourceEl.textContent = lastSyncSource;
        }
    };
    /**
     * Synchronizes the header period selector with available cutoffs, defaulting to All Cutoffs.
     */
    const syncCutoffSelector = () => {
        const cutoffSet = new Set();
        for (const entry of entries) {
            const key = getCutoffKey(normalizeDate(entry["Time Entry"]));
            if (key)
                cutoffSet.add(key);
        }
        const now = new Date();
        const curMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
        const cutoffs = Array.from(new Set([...cutoffSet, `${curMonth}-01`, `${curMonth}-16`])).sort().reverse();
        const periodSelect = document.getElementById("periodSelect");
        if (periodSelect && cutoffs.length > 0) {
            periodSelect.innerHTML = [
                `<option value="">All Cutoffs</option>`,
                ...cutoffs.map((c) => `<option value="${c}">${getCutoffLabel(c)}</option>`),
            ].join("");
            periodSelect.value = activeCutoff;
            if (periodSelect.dataset.stage2Bound !== "true") {
                periodSelect.dataset.stage2Bound = "true";
                periodSelect.addEventListener("change", () => {
                    activeCutoff = periodSelect.value;
                    pivotedPage = 1;
                    rawPage = 1;
                    try {
                        sessionStorage.setItem(PERIOD_STORAGE_KEY, activeCutoff);
                    }
                    catch {
                        populateDateFilter();
                        renderAll();
                        return;
                    }
                    populateDateFilter();
                    renderAll();
                });
            }
        }
    };
    /**
     * Populates the work-date dropdown filter for the active cutoff.
     */
    const populateDateFilter = () => {
        if (!dateSelect)
            return;
        const cutoffRows = allPivotedRows.filter((r) => !activeCutoff || getCutoffKey(r.date) === activeCutoff);
        const dates = Array.from(new Set(cutoffRows.map((r) => r.date))).sort();
        const prevValue = dateSelect.value;
        dateSelect.innerHTML = [
            `<option value="ALL">All Dates (${dates.length} days)</option>`,
            ...dates.map((d) => `<option value="${d}">${d}</option>`),
        ].join("");
        if (prevValue !== "ALL" && dates.includes(prevValue)) {
            dateSelect.value = prevValue;
        }
        else {
            dateSelect.value = "ALL";
        }
    };
    /**
     * Formats a single punch slot cell with semantic color coding (Shift vs Break vs Missing).
     */
    const renderSlotCell = (value, slotIndex) => {
        const expected = SLOT_EXPECTED_TIMES[slotIndex] ?? "";
        if (!value) {
            return `<td class="mono"><span class="slot-badge slot-missing">—</span><span class="slot-expected">${expected}</span></td>`;
        }
        const isBreak = slotIndex >= 1 && slotIndex <= 4;
        const cls = isBreak ? "slot-badge slot-break" : "slot-badge slot-work";
        return `<td class="mono"><span class="${cls}" title="Expected ${expected}">${escapeHtml(formatTime12h(value))}</span></td>`;
    };
    /**
     * Updates the pagination footer controls and range readout for a paginated table.
     */
    const updatePaginationFooter = (totalItems, page, pageSize, infoEl, numEl, firstBtn, prevBtn, nextBtn, lastBtn) => {
        const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
        const safePage = Math.min(Math.max(1, page), totalPages);
        const startIdx = totalItems === 0 ? 0 : (safePage - 1) * pageSize;
        const endIdx = Math.min(startIdx + pageSize, totalItems);
        if (infoEl) {
            infoEl.textContent =
                totalItems === 0
                    ? "Showing 0 of 0 records"
                    : `Showing ${startIdx + 1}–${endIdx} of ${totalItems.toLocaleString()} records`;
        }
        if (numEl) {
            numEl.textContent = `Page ${safePage} of ${totalPages}`;
        }
        if (firstBtn)
            firstBtn.disabled = safePage <= 1;
        if (prevBtn)
            prevBtn.disabled = safePage <= 1;
        if (nextBtn)
            nextBtn.disabled = safePage >= totalPages;
        if (lastBtn)
            lastBtn.disabled = safePage >= totalPages;
        return { safePage, totalPages, startIdx, endIdx };
    };
    /**
     * Renders the data-sorted, paginated Pivoted Daily DTR table, Raw Time_Entries table, and KPI cards.
     */
    const renderAll = () => {
        const cutoffPivoted = allPivotedRows.filter((r) => !activeCutoff || getCutoffKey(r.date) === activeCutoff);
        const cutoffRaw = entries.filter((e) => !activeCutoff || getCutoffKey(normalizeDate(e["Time Entry"])) === activeCutoff);
        const totalEl = document.getElementById("totalEntriesValue");
        const totalSubEl = document.getElementById("totalEntriesSub");
        const slotsEl = document.getElementById("slotsPerDayValue");
        const incompleteEl = document.getElementById("incompleteDaysValue");
        const tabPivotedBtn = document.getElementById("tabPivotedBtn");
        const tabRawBtn = document.getElementById("tabRawBtn");
        if (totalEl)
            totalEl.textContent = cutoffRaw.length.toLocaleString();
        if (totalSubEl) {
            totalSubEl.textContent = `${entries.length.toLocaleString()} total across all cutoffs`;
        }
        if (slotsEl)
            slotsEl.textContent = `${SLOT_COUNT} Slots`;
        const incompleteCount = cutoffPivoted.filter((r) => r.state === "Incomplete").length;
        if (incompleteEl)
            incompleteEl.textContent = String(incompleteCount);
        if (tabPivotedBtn) {
            tabPivotedBtn.textContent = `Pivoted Daily DTR (${cutoffPivoted.length})`;
        }
        if (tabRawBtn) {
            tabRawBtn.textContent = `Raw Time_Entries (${cutoffRaw.length.toLocaleString()})`;
        }
        const tbody = document.getElementById("pivotedDtrBody");
        const pivotedTable = document.getElementById("pivotedDtrTable");
        if (tbody) {
            const query = (searchInput?.value || "").trim().toLowerCase();
            const stateVal = stateFilter?.value || "ALL";
            const dateVal = dateSelect?.value || "ALL";
            const filtered = cutoffPivoted.filter((r) => {
                const matchesQuery = !query ||
                    String(r.employeeId).includes(query) ||
                    r.name.toLowerCase().includes(query);
                const matchesState = stateVal === "ALL" || r.state === stateVal;
                const matchesDate = dateVal === "ALL" || r.date === dateVal;
                return matchesQuery && matchesState && matchesDate;
            });
            const pivotSortType = pivotSortKey === "employeeId" ? "number" : pivotSortKey === "date" ? "date" : "string";
            const sorted = sortRows(filtered, pivotSortKey, pivotSortDir, pivotSortType);
            const pageMeta = updatePaginationFooter(sorted.length, pivotedPage, pivotedPageSize, pivotedPageInfo, pivotedPageNum, pivotedFirstBtn, pivotedPrevBtn, pivotedNextBtn, pivotedLastBtn);
            pivotedPage = pageMeta.safePage;
            pivotedTotalPages = pageMeta.totalPages;
            const pageSlice = sorted.slice(pageMeta.startIdx, pageMeta.endIdx);
            tbody.innerHTML =
                pageSlice.length === 0
                    ? `<tr><td colspan="10" class="empty-cell">No DTR records match the active filter.</td></tr>`
                    : pageSlice
                        .map((r) => `
                <tr>
                  <td class="mono">${escapeHtml(r.employeeId)}</td>
                  <td><strong>${escapeHtml(r.name)}</strong></td>
                  <td class="mono">${escapeHtml(r.date)}</td>
                  ${r.slots.map((s, idx) => renderSlotCell(s, idx)).join("")}
                  <td>
                    <span class="pill ${r.state === "Complete" ? "pill-dark" : "pill-outline"}">${r.state}</span>
                  </td>
                </tr>`)
                        .join("");
            if (pivotedTable && pivotedTable.dataset.sortBound !== "true") {
                pivotedTable.dataset.sortBound = "true";
                pivotedTable.querySelectorAll("th[data-sort-key]").forEach((th) => {
                    if (!th.querySelector(".sort-indicator")) {
                        const indicator = document.createElement("span");
                        indicator.className = "sort-indicator";
                        indicator.textContent = "⇅";
                        th.appendChild(indicator);
                    }
                });
                bindSortableHeaders(pivotedTable, (key, dir) => {
                    pivotSortKey = key;
                    pivotSortDir = dir;
                    pivotedPage = 1;
                    renderAll();
                });
            }
        }
        const rawBody = document.getElementById("rawEntriesBody");
        const rawTable = document.getElementById("rawEntriesTable");
        if (rawBody) {
            const rawQuery = (rawSearchInput?.value || "").trim().toLowerCase();
            const filteredRaw = cutoffRaw.filter((r) => !rawQuery ||
                String(r.ID).toLowerCase().includes(rawQuery) ||
                String(r["Employee ID"]).includes(rawQuery) ||
                String(r.name ?? "").toLowerCase().includes(rawQuery) ||
                String(r["Time Entry"] ?? "").toLowerCase().includes(rawQuery));
            const rawSortType = rawSortKey === "Employee ID" ? "number" : rawSortKey === "Time Entry" ? "date" : "string";
            const sortedRaw = sortRows(filteredRaw, rawSortKey, rawSortDir, rawSortType);
            const rawMeta = updatePaginationFooter(sortedRaw.length, rawPage, rawPageSize, rawPageInfo, rawPageNum, rawFirstBtn, rawPrevBtn, rawNextBtn, rawLastBtn);
            rawPage = rawMeta.safePage;
            rawTotalPages = rawMeta.totalPages;
            const rawSlice = sortedRaw.slice(rawMeta.startIdx, rawMeta.endIdx);
            rawBody.innerHTML =
                rawSlice.length === 0
                    ? `<tr><td colspan="4" class="empty-cell">No raw time entries found for this cutoff.</td></tr>`
                    : rawSlice
                        .map((r) => `
                <tr>
                  <td class="mono">${escapeHtml(r.ID)}</td>
                  <td class="mono">${escapeHtml(r["Employee ID"])}</td>
                  <td>${escapeHtml(r.name)}</td>
                  <td class="mono">${escapeHtml(formatDateTime12h(String(r["Time Entry"] ?? "")))}</td>
                </tr>`)
                        .join("");
            if (rawTable && rawTable.dataset.sortBound !== "true") {
                rawTable.dataset.sortBound = "true";
                rawTable.querySelectorAll("th[data-sort-key]").forEach((th) => {
                    if (!th.querySelector(".sort-indicator")) {
                        const indicator = document.createElement("span");
                        indicator.className = "sort-indicator";
                        indicator.textContent = "⇅";
                        th.appendChild(indicator);
                    }
                });
                bindSortableHeaders(rawTable, (key, dir) => {
                    rawSortKey = key;
                    rawSortDir = dir;
                    rawPage = 1;
                    renderAll();
                });
            }
        }
        applyRolePermissions();
    };
    /**
     * Wires pagination buttons and page-size selectors for both tables.
     */
    const bindPaginationControls = () => {
        pivotedPageSizeSelect?.addEventListener("change", () => {
            pivotedPageSize = Number(pivotedPageSizeSelect.value) || 25;
            pivotedPage = 1;
            renderAll();
        });
        pivotedFirstBtn?.addEventListener("click", () => {
            pivotedPage = 1;
            renderAll();
        });
        pivotedPrevBtn?.addEventListener("click", () => {
            if (pivotedPage > 1) {
                pivotedPage -= 1;
                renderAll();
            }
        });
        pivotedNextBtn?.addEventListener("click", () => {
            if (pivotedPage < pivotedTotalPages) {
                pivotedPage += 1;
                renderAll();
            }
        });
        pivotedLastBtn?.addEventListener("click", () => {
            pivotedPage = pivotedTotalPages;
            renderAll();
        });
        rawPageSizeSelect?.addEventListener("change", () => {
            rawPageSize = Number(rawPageSizeSelect.value) || 25;
            rawPage = 1;
            renderAll();
        });
        rawFirstBtn?.addEventListener("click", () => {
            rawPage = 1;
            renderAll();
        });
        rawPrevBtn?.addEventListener("click", () => {
            if (rawPage > 1) {
                rawPage -= 1;
                renderAll();
            }
        });
        rawNextBtn?.addEventListener("click", () => {
            if (rawPage < rawTotalPages) {
                rawPage += 1;
                renderAll();
            }
        });
        rawLastBtn?.addEventListener("click", () => {
            rawPage = rawTotalPages;
            renderAll();
        });
    };
    /**
     * Wires tab switching between Pivoted and Raw views.
     */
    const setupTabs = () => {
        const tabButtons = document.querySelectorAll(".tab-btn[data-tab]");
        const panels = document.querySelectorAll("[data-tab-panel]");
        tabButtons.forEach((btn) => {
            btn.addEventListener("click", () => {
                const target = btn.dataset.tab;
                tabButtons.forEach((b) => {
                    const isMatch = b.dataset.tab === target;
                    b.classList.toggle("active", isMatch);
                    b.setAttribute("aria-selected", String(isMatch));
                });
                panels.forEach((p) => {
                    p.hidden = p.dataset.tabPanel !== target;
                });
            });
        });
    };
    /**
     * Wires manual punch logging, CSV file upload, biometrics sync, and clean pivot to Google Sheets.
     */
    const bindActions = () => {
        document
            .querySelector('[data-action="log-punch"]')
            ?.addEventListener("click", () => {
            const empOptions = employees
                .slice()
                .sort((a, b) => Number(a["Employee ID"]) - Number(b["Employee ID"]))
                .map((e) => `<option value="${escapeHtml(e["Employee ID"])}">${escapeHtml(e["Employee ID"])} · ${escapeHtml(formatEmployeeName(e.Name))}</option>`)
                .join("");
            const defaultDate = activeCutoff || normalizeDate(new Date());
            openModal("Log Biometric Time Punch", `
            <label class="modal-field">
              <span>Employee</span>
              <select name="employeeId" required>${empOptions}</select>
            </label>
            <label class="modal-field">
              <span>Work Date</span>
              <input type="date" name="workDate" value="${defaultDate}" required />
            </label>
            <label class="modal-field">
              <span>Punch Time (24-Hour)</span>
              <input type="time" name="punchTime" step="1" value="08:00:00" required />
            </label>
            <div class="modal-actions">
              <button type="submit" class="btn-primary">Append Punch</button>
            </div>
          `, async (formData) => {
                const employeeId = Number(formData.get("employeeId"));
                const workDate = String(formData.get("workDate") || "").trim();
                const punchTime = normalizeTime24(String(formData.get("punchTime") || ""));
                if (!Number.isFinite(employeeId) || !workDate || !punchTime)
                    return;
                const matchedEmp = employees.find((e) => Number(e["Employee ID"]) === employeeId);
                const empName = matchedEmp
                    ? formatEmployeeName(matchedEmp.Name)
                    : `Employee #${employeeId}`;
                const newEntry = {
                    ID: buildCompositePunchId(employeeId, workDate),
                    "Employee ID": employeeId,
                    name: empName,
                    "Time Entry": `${workDate} ${punchTime}`,
                };
                setNotice(`Saving punch ${workDate} ${punchTime} for Employee #${employeeId}...`);
                await PayrollStore.mutateTable({
                    action: "appendRow",
                    table: "Time_Entries",
                    row: newEntry,
                    updatedBy: getUpdatedBy(),
                });
                lastSyncSource = "Manual_Punch_Log";
                await reload(true);
                setNotice(`Logged punch ${workDate} ${punchTime} for Employee #${employeeId} in Google Sheets.`);
            });
        });
        document
            .querySelector('[data-action="upload-csv"]')
            ?.addEventListener("click", () => {
            if (getActiveRole() === "HR") {
                setNotice("HR role is read-only. Switch to FINANCE to upload biometric logs.");
                return;
            }
            const input = document.createElement("input");
            input.type = "file";
            input.accept = ".csv,.txt";
            input.addEventListener("change", async (event) => {
                const file = event.target.files?.[0];
                if (!file)
                    return;
                const text = await file.text();
                const parsedRows = parseCsvTimeEntries(text, employees);
                if (parsedRows.length === 0) {
                    setNotice(`No valid rows found in "${file.name}". Expected columns: Employee ID, Time Entry (YYYY-MM-DD HH:mm:ss).`);
                    return;
                }
                const previewHtml = parsedRows
                    .slice(0, 8)
                    .map((r) => `<tr><td class="mono">${escapeHtml(r["Employee ID"])}</td><td>${escapeHtml(r.name)}</td><td class="mono">${escapeHtml(formatDateTime12h(r["Time Entry"]))}</td></tr>`)
                    .join("");
                openModal(`CSV Upload Preview · ${file.name}`, `
              <p class="modal-hint">Parsed <strong>${parsedRows.length}</strong> valid biometric punch records ready to append to Google Sheets.</p>
              <div class="preview-table-wrap">
                <table class="db-table">
                  <thead>
                    <tr>
                      <th>Emp ID</th>
                      <th>Employee</th>
                      <th>Time Entry</th>
                    </tr>
                  </thead>
                  <tbody>${previewHtml}</tbody>
                </table>
              </div>
              <div class="modal-actions">
                <button type="submit" class="btn-primary">Import ${parsedRows.length} Punches</button>
              </div>
            `, async () => {
                    const updatedBy = getUpdatedBy();
                    for (let i = 0; i < parsedRows.length; i++) {
                        setNotice(`Importing punch ${i + 1} of ${parsedRows.length} from "${file.name}"...`);
                        await PayrollStore.mutateTable({
                            action: "appendRow",
                            table: "Time_Entries",
                            row: parsedRows[i],
                            updatedBy,
                        });
                    }
                    lastSyncSource = `CSV:${file.name}`;
                    pivotedPage = 1;
                    rawPage = 1;
                    await reload(true);
                    setNotice(`Imported ${parsedRows.length} punches from "${file.name}" into Google Sheets.`);
                });
            });
            input.click();
        });
        document
            .querySelector('[data-action="clean-pivot"]')
            ?.addEventListener("click", () => {
            rebuildPivotState();
            populateDateFilter();
            pivotedPage = 1;
            renderAll();
            setNotice(`Re-ran 10-minute anti-spam filter & 6-slot pivot across ${entries.length.toLocaleString()} raw entries.`);
        });
        document
            .querySelector('[data-action="sync-biometrics"]')
            ?.addEventListener("click", async () => {
            if (getActiveRole() === "HR")
                return;
            setNotice("Syncing punches from biometrics device...");
            try {
                await runBiometricsSync();
                lastSyncSource = "Biometrics_Sync";
                await reload(true);
                setNotice("Biometrics sync complete.");
            }
            catch (err) {
                setNotice(err instanceof Error ? err.message : "Biometrics sync failed.");
            }
        });
    };
    /**
     * Loads live Time_Entries and Employees via PayrollStore.
     */
    const reload = async (forceRefresh = false) => {
        setNotice("Loading Time_Entries and Employees...");
        try {
            const [entryData, empData] = await Promise.all([
                PayrollStore.getTable("Time_Entries", {
                    forceRefresh,
                    onRevalidated: (freshRows) => {
                        entries = freshRows;
                        rebuildPivotState();
                        syncCutoffSelector();
                        populateDateFilter();
                        renderAll();
                    },
                }),
                PayrollStore.getTable("Employees", {
                    forceRefresh,
                    onRevalidated: (freshRows) => {
                        employees = freshRows;
                        rebuildPivotState();
                        syncCutoffSelector();
                        populateDateFilter();
                        renderAll();
                    },
                }),
            ]);
            entries = entryData;
            employees = empData;
            rebuildPivotState();
            syncCutoffSelector();
            populateDateFilter();
            renderAll();
            const cutoffRows = allPivotedRows.filter((r) => !activeCutoff || getCutoffKey(r.date) === activeCutoff);
            const incomplete = cutoffRows.filter((r) => r.state === "Incomplete").length;
            setNotice(`Loaded ${cutoffRows.length} daily DTR rows for ${activeCutoff ? getCutoffLabel(activeCutoff) : "All Cutoffs"} (${incomplete} incomplete).`);
        }
        catch (err) {
            setNotice(err instanceof Error ? err.message : "Failed to load Time_Entries or Employees.");
        }
    };
    searchInput?.addEventListener("input", () => {
        pivotedPage = 1;
        renderAll();
    });
    rawSearchInput?.addEventListener("input", () => {
        rawPage = 1;
        renderAll();
    });
    stateFilter?.addEventListener("change", () => {
        pivotedPage = 1;
        renderAll();
    });
    dateSelect?.addEventListener("change", () => {
        pivotedPage = 1;
        renderAll();
    });
    document.addEventListener("headerready", () => {
        syncCutoffSelector();
        populateDateFilter();
        renderAll();
    });
    document.addEventListener("periodchange", () => {
        syncCutoffSelector();
        populateDateFilter();
        renderAll();
    });
    document.addEventListener("rolechange", () => {
        applyRolePermissions();
        setNotice(getActiveRole() === "HR"
            ? "HR Read-Only Preview enabled — DTR uploads and punch logging are locked."
            : "FINANCE Full Control enabled — DTR uploads and punch logging are active.");
    });
    setupTabs();
    bindPaginationControls();
    bindActions();
    await reload(false);
}
requireAuth();
void initAttendanceDtr();
initTheme();
