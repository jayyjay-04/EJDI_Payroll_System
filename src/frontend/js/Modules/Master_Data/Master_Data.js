import { PayrollStore } from "../../shared/store.js";
import { formatEmployeeName, normalizeComponentType, normalizeDate, } from "../../shared/dateUtils.js";
/**
 * Escapes HTML special characters before interpolating spreadsheet values into table markup.
 */
function escapeHtml(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}
/**
 * Formats a numeric value as Philippine Peso currency.
 */
function formatPeso(amount) {
    const num = Number(amount ?? 0);
    if (Number.isNaN(num))
        return "₱0.00";
    return `₱${num.toLocaleString("en-PH", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    })}`;
}
/**
 * Returns the currently signed-in user email or identifier from sessionStorage.
 */
function getCurrentActor() {
    try {
        return sessionStorage.getItem("ejdi_user") || "Admin";
    }
    catch {
        return "Admin";
    }
}
/**
 * Initializes the Stage 1 Master Data & Policy Setup module and binds live Google Sheets tables.
 */
async function initMasterData() {
    const notice = document.getElementById("masterNotice");
    const empSearch = document.getElementById("empSearch");
    const empStatusFilter = document.getElementById("empStatusFilter");
    const tabEmployeesBtn = document.getElementById("tabEmployeesBtn");
    let employees = [];
    let components = [];
    let compensation = [];
    let schedules = [];
    let scheduleHistory = [];
    let customBreaks = [];
    let settings = [];
    let holidays = [];
    let accessRows = [];
    /**
     * Updates the status notice banner at the bottom of the Master Data workspace.
     */
    const setNotice = (message) => {
        if (notice)
            notice.textContent = message;
    };
    /**
     * Renders the filtered Employees table into the DOM.
     */
    const renderEmployees = () => {
        const tbody = document.getElementById("employeesTableBody");
        if (!tbody)
            return;
        const query = (empSearch?.value || "").trim().toLowerCase();
        const status = empStatusFilter?.value || "ALL";
        const filtered = employees.filter((emp) => {
            const empStatus = String(emp.Status ?? "").trim();
            const matchesStatus = status === "ALL" || empStatus === status;
            const uiName = formatEmployeeName(emp.Name).toLowerCase();
            const rawName = String(emp.Name ?? "").toLowerCase();
            const matchesQuery = !query ||
                String(emp["Employee ID"]).includes(query) ||
                uiName.includes(query) ||
                rawName.includes(query);
            return matchesStatus && matchesQuery;
        });
        if (tabEmployeesBtn) {
            tabEmployeesBtn.textContent = `Employees (${employees.length})`;
        }
        tbody.innerHTML = filtered
            .map((emp) => {
            const isActive = String(emp.Status ?? "").trim() === "Active";
            return `
          <tr>
            <td class="mono">${escapeHtml(emp["Employee ID"])}</td>
            <td><strong>${escapeHtml(formatEmployeeName(emp.Name))}</strong></td>
            <td class="mono">${escapeHtml(emp.Name)}</td>
            <td>${escapeHtml(emp.Role)}</td>
            <td><span class="pill pill-outline">${escapeHtml(emp.Base_Schedule)}</span></td>
            <td><span class="pill ${isActive ? "pill-dark" : "pill-muted"}">${escapeHtml(emp.Status)}</span></td>
          </tr>`;
        })
            .join("");
    };
    /**
     * Renders Pay_Components and Compensation tables with normalized ADD/DEDUCT casing.
     */
    const renderCompensation = () => {
        const compBody = document.getElementById("componentsTableBody");
        const assignBody = document.getElementById("compensationTableBody");
        if (compBody) {
            compBody.innerHTML = components
                .map((c) => {
                const type = normalizeComponentType(c.Type);
                return `
            <tr>
              <td><strong>${escapeHtml(c.Component_Name)}</strong></td>
              <td><span class="pill ${type === "ADD" ? "pill-dark" : "pill-outline"}">${type}</span></td>
              <td>${escapeHtml(c.Default_Frequency)}</td>
              <td>${escapeHtml(c.Description || "—")}</td>
            </tr>`;
            })
                .join("");
        }
        if (assignBody) {
            assignBody.innerHTML = compensation
                .map((item) => {
                const type = normalizeComponentType(item.Type);
                return `
            <tr>
              <td class="mono">${escapeHtml(item["Employee ID"])}</td>
              <td><span class="pill ${type === "ADD" ? "pill-dark" : "pill-outline"}">${type}</span></td>
              <td>${escapeHtml(item.Description)}</td>
              <td class="num">${formatPeso(item.Amount)}</td>
              <td>${escapeHtml(item.Frequency)}</td>
              <td class="mono">${escapeHtml(normalizeDate(item.Effective_Date))}</td>
            </tr>`;
            })
                .join("");
        }
    };
    /**
     * Renders Schedules, Schedule_History, and Custom_Breaks tables.
     */
    const renderSchedules = () => {
        const schedBody = document.getElementById("schedulesTableBody");
        const overBody = document.getElementById("overridesTableBody");
        if (schedBody) {
            schedBody.innerHTML = schedules
                .map((s) => {
                const grace = s["Grace Period"] ?? 0;
                return `
            <tr>
              <td><strong>${escapeHtml(s["Schedule ID"])}</strong></td>
              <td>${escapeHtml(s.Monday || "Rest Day")}</td>
              <td>${escapeHtml(s.Saturday || "Rest Day")}</td>
              <td>${escapeHtml(s.Sunday || "Rest Day")}</td>
              <td class="num">${escapeHtml(grace)}</td>
            </tr>`;
            })
                .join("");
        }
        if (overBody) {
            const historyHtml = scheduleHistory.map((h) => `
          <tr>
            <td><span class="schema-tag">Schedule_History</span></td>
            <td class="mono">${escapeHtml(h["Employee ID"])}</td>
            <td>Schedule ID: <strong>${escapeHtml(h["Schedule ID"])}</strong></td>
            <td class="mono">${escapeHtml(normalizeDate(h.Effective_From))}</td>
            <td class="mono">${escapeHtml(normalizeDate(h.Effective_To))}</td>
          </tr>`);
            const breakHtml = customBreaks.map((b) => `
          <tr>
            <td><span class="schema-tag">Custom_Breaks</span></td>
            <td class="mono">${escapeHtml(b["Employee ID"])}</td>
            <td>Break 1: <strong>${escapeHtml(b["Break 1 Mins"])}m</strong> · Break 2: <strong>${escapeHtml(b["Break 2 Mins"])}m</strong></td>
            <td class="mono">${escapeHtml(normalizeDate(b.Effective_From))}</td>
            <td class="mono">${escapeHtml(normalizeDate(b.Effective_To))}</td>
          </tr>`);
            overBody.innerHTML = [...historyHtml, ...breakHtml].join("");
        }
    };
    /**
     * Renders Settings, Holidays, and Access Control tables with Edit and Remove controls.
     */
    const renderSettingsAndAccess = () => {
        const settingsBody = document.getElementById("settingsTableBody");
        const accessBody = document.getElementById("accessTableBody");
        if (settingsBody) {
            const settingsHtml = settings.map((s) => {
                const unit = s.Parameter === "OT_Multiplier" ? "×" : "%";
                return `
          <tr>
            <td><span class="schema-tag">Settings</span></td>
            <td class="mono">${escapeHtml(s.Parameter)}</td>
            <td class="num"><strong>${escapeHtml(s.Value)}</strong></td>
            <td>${unit}</td>
          </tr>`;
            });
            const holidayHtml = holidays.map((h) => {
                const isRegular = String(h.Type ?? "").trim() === "Regular";
                return `
          <tr>
            <td><span class="schema-tag">Holidays</span></td>
            <td class="mono">${escapeHtml(normalizeDate(h.Date))}</td>
            <td>${escapeHtml(h["Holiday Name"])}</td>
            <td><span class="pill ${isRegular ? "pill-dark" : "pill-outline"}">${escapeHtml(h.Type)} (${isRegular ? "+100%" : "+30%"})</span></td>
          </tr>`;
            });
            settingsBody.innerHTML = [...settingsHtml, ...holidayHtml].join("");
        }
        if (accessBody) {
            accessBody.innerHTML = accessRows
                .map((row) => {
                const role = String(row.Access ?? "").trim();
                const pillClass = role === "Admin" ? "pill-dark" : role === "Manager" ? "pill-outline" : "pill-muted";
                return `
            <tr>
              <td>${escapeHtml(row.Email)}</td>
              <td><span class="pill ${pillClass}">${escapeHtml(role)}</span></td>
              <td class="mono">${escapeHtml(row.TimeStamp)}</td>
              <td>
                <button type="button" class="btn-outline" data-access-edit="${escapeHtml(row.Email)}">Edit</button>
                <button type="button" class="btn-outline" data-access-remove="${escapeHtml(row.Email)}">Remove</button>
              </td>
            </tr>`;
            })
                .join("");
            bindAccessRowActions();
        }
    };
    /**
     * Binds Edit and Remove actions on Access rows while preventing self-removal or removing the last Admin.
     */
    const bindAccessRowActions = () => {
        const currentUser = getCurrentActor().trim().toLowerCase();
        document.querySelectorAll("[data-access-edit]").forEach((btn) => {
            btn.addEventListener("click", async () => {
                const email = btn.dataset.accessEdit || "";
                const target = accessRows.find((r) => String(r.Email ?? "").trim().toLowerCase() === email.toLowerCase());
                if (!target)
                    return;
                const nextRole = window.prompt(`Update role for ${target.Email} (Admin, Manager, or Dev):`, target.Access);
                if (!nextRole)
                    return;
                const cleanRole = nextRole.trim();
                if (!["Admin", "Manager", "Dev"].includes(cleanRole)) {
                    setNotice("Invalid role. Allowed values: Admin, Manager, Dev.");
                    return;
                }
                const nextPassword = window.prompt(`Update password for ${target.Email} (leave blank to keep current):`, target.Password || "");
                const updatedRow = {
                    ...target,
                    Access: cleanRole,
                    Password: nextPassword !== null ? nextPassword : target.Password || "",
                    TimeStamp: new Date().toISOString(),
                };
                try {
                    setNotice(`Updating access for ${target.Email}...`);
                    await PayrollStore.mutateTable({
                        action: "updateRow",
                        table: "Access",
                        keyColumn: "Email",
                        keyValue: target.Email,
                        row: updatedRow,
                        updatedBy: getCurrentActor(),
                    });
                    accessRows = await PayrollStore.getTable("Access", {
                        forceRefresh: true,
                        onRevalidated: (freshRows) => {
                            accessRows = freshRows;
                            renderSettingsAndAccess();
                        },
                    });
                    renderSettingsAndAccess();
                    setNotice(`Updated access for ${target.Email}.`);
                }
                catch (err) {
                    setNotice(err instanceof Error ? err.message : "Failed to update Access record.");
                }
            });
        });
        document.querySelectorAll("[data-access-remove]").forEach((btn) => {
            btn.addEventListener("click", async () => {
                const email = btn.dataset.accessRemove || "";
                const normalizedTarget = email.trim().toLowerCase();
                if (normalizedTarget === currentUser) {
                    window.alert("You cannot remove your own currently signed-in account.");
                    return;
                }
                const target = accessRows.find((r) => String(r.Email ?? "").trim().toLowerCase() === normalizedTarget);
                if (!target)
                    return;
                const adminCount = accessRows.filter((r) => String(r.Access ?? "").trim() === "Admin").length;
                if (String(target.Access ?? "").trim() === "Admin" && adminCount <= 1) {
                    window.alert("Cannot remove the last remaining Admin account.");
                    return;
                }
                if (!window.confirm(`Revoke system access for ${target.Email}?`)) {
                    return;
                }
                const remaining = accessRows.filter((r) => String(r.Email ?? "").trim().toLowerCase() !== normalizedTarget);
                try {
                    setNotice(`Revoking access for ${target.Email}...`);
                    await PayrollStore.mutateTable({
                        action: "replaceTable",
                        table: "Access",
                        rows: remaining,
                        updatedBy: getCurrentActor(),
                    });
                    accessRows = remaining;
                    renderSettingsAndAccess();
                    setNotice(`Access revoked for ${target.Email}.`);
                }
                catch (err) {
                    setNotice(err instanceof Error ? err.message : "Failed to revoke access.");
                }
            });
        });
    };
    /**
     * Loads all Stage 1 Master Data sheets via PayrollStore and renders each panel.
     */
    const loadAllStage1Tables = async (forceRefresh = false) => {
        setNotice("Syncing Stage 1 Master Data from Google Sheets...");
        try {
            const [empData, compDefData, compData, schedData, schedHistData, breakData, settingsData, holidayData, accessData,] = await Promise.all([
                PayrollStore.getTable("Employees", {
                    forceRefresh,
                    onRevalidated: (freshRows) => {
                        employees = freshRows;
                        renderEmployees();
                    },
                }),
                PayrollStore.getTable("Pay_Components", {
                    forceRefresh,
                    onRevalidated: (freshRows) => {
                        components = freshRows;
                        renderCompensation();
                    },
                }),
                PayrollStore.getTable("Compensation", {
                    forceRefresh,
                    onRevalidated: (freshRows) => {
                        compensation = freshRows;
                        renderCompensation();
                    },
                }),
                PayrollStore.getTable("Schedules", {
                    forceRefresh,
                    onRevalidated: (freshRows) => {
                        schedules = freshRows;
                        renderSchedules();
                    },
                }),
                PayrollStore.getTable("Schedule_History", {
                    forceRefresh,
                    onRevalidated: (freshRows) => {
                        scheduleHistory = freshRows;
                        renderSchedules();
                    },
                }),
                PayrollStore.getTable("Custom_Breaks", {
                    forceRefresh,
                    onRevalidated: (freshRows) => {
                        customBreaks = freshRows;
                        renderSchedules();
                    },
                }),
                PayrollStore.getTable("Settings", {
                    forceRefresh,
                    onRevalidated: (freshRows) => {
                        settings = freshRows;
                        renderSettingsAndAccess();
                    },
                }),
                PayrollStore.getTable("Holidays", {
                    forceRefresh,
                    onRevalidated: (freshRows) => {
                        holidays = freshRows;
                        renderSettingsAndAccess();
                    },
                }),
                PayrollStore.getTable("Access", {
                    forceRefresh,
                    onRevalidated: (freshRows) => {
                        accessRows = freshRows;
                        renderSettingsAndAccess();
                    },
                }),
            ]);
            employees = empData;
            components = compDefData;
            compensation = compData;
            schedules = schedData;
            scheduleHistory = schedHistData;
            customBreaks = breakData;
            settings = settingsData;
            holidays = holidayData;
            accessRows = accessData;
            renderEmployees();
            renderCompensation();
            renderSchedules();
            renderSettingsAndAccess();
            setNotice(`Loaded ${employees.length} employees, ${compensation.length} compensation items, and ${accessRows.length} access records.`);
        }
        catch (err) {
            setNotice(err instanceof Error ? err.message : "Failed to load Master Data from Google Sheets.");
        }
    };
    /**
     * Wires tab switching between Stage 1 Master Data panels.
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
                panels.forEach((panel) => {
                    panel.hidden = panel.dataset.tabPanel !== target;
                });
            });
        });
    };
    document.getElementById("btnGrantAccess")?.addEventListener("click", async () => {
        const email = window.prompt("Enter authorized Google Email:");
        if (!email || !email.trim())
            return;
        const role = window.prompt("Enter Access Role (Admin, Manager, or Dev):", "Manager");
        if (!role)
            return;
        const cleanRole = role.trim();
        if (!["Admin", "Manager", "Dev"].includes(cleanRole)) {
            setNotice("Invalid role. Allowed values: Admin, Manager, Dev.");
            return;
        }
        const password = window.prompt("Enter initial password (for Manager/Dev login):", "");
        const newRecord = {
            TimeStamp: new Date().toISOString(),
            Access: cleanRole,
            Email: email.trim(),
            "Employee ID": "",
            Password: password ?? "",
        };
        try {
            setNotice(`Granting ${cleanRole} access to ${email.trim()}...`);
            await PayrollStore.mutateTable({
                action: "appendRow",
                table: "Access",
                row: newRecord,
                updatedBy: getCurrentActor(),
            });
            accessRows = await PayrollStore.getTable("Access", {
                forceRefresh: true,
                onRevalidated: (freshRows) => {
                    accessRows = freshRows;
                    renderSettingsAndAccess();
                },
            });
            renderSettingsAndAccess();
            setNotice(`Access granted to ${email.trim()} (${cleanRole}).`);
        }
        catch (err) {
            setNotice(err instanceof Error ? err.message : "Failed to grant access.");
        }
    });
    document.getElementById("btnSyncMaster")?.addEventListener("click", () => {
        void loadAllStage1Tables(true);
    });
    document.querySelectorAll("[data-demo-action]").forEach((btn) => {
        btn.addEventListener("click", () => {
            setNotice(`Action "${btn.dataset.demoAction}" ready for sheet mutation wiring.`);
        });
    });
    empSearch?.addEventListener("input", renderEmployees);
    empStatusFilter?.addEventListener("change", renderEmployees);
    setupTabs();
    await loadAllStage1Tables(false);
}
void initMasterData();
