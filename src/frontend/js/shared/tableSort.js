function toNumber(value) {
    if (value == null)
        return NaN;
    const cleaned = String(value).replace(/[₱,\s]/g, "");
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : NaN;
}
function toDate(value) {
    if (value == null)
        return NaN;
    const parsed = Date.parse(String(value));
    return Number.isFinite(parsed) ? parsed : NaN;
}
function compareValues(a, b, type) {
    if (type === "number") {
        const an = toNumber(a);
        const bn = toNumber(b);
        const aEmpty = Number.isNaN(an);
        const bEmpty = Number.isNaN(bn);
        if (aEmpty && bEmpty)
            return 0;
        if (aEmpty)
            return 1;
        if (bEmpty)
            return -1;
        return an - bn;
    }
    if (type === "date") {
        const ad = toDate(a);
        const bd = toDate(b);
        const aEmpty = Number.isNaN(ad);
        const bEmpty = Number.isNaN(bd);
        if (aEmpty && bEmpty)
            return 0;
        if (aEmpty)
            return 1;
        if (bEmpty)
            return -1;
        return ad - bd;
    }
    const as = String(a ?? "").trim().toLowerCase();
    const bs = String(b ?? "").trim().toLowerCase();
    if (as === "" && bs === "")
        return 0;
    if (as === "")
        return 1;
    if (bs === "")
        return -1;
    return as.localeCompare(bs, undefined, { numeric: true, sensitivity: "base" });
}
export function sortRows(rows, key, direction, type = "string") {
    const getValue = typeof key === "function" ? key : (row) => row[key];
    const sorted = [...rows].sort((a, b) => {
        const cmp = compareValues(getValue(a), getValue(b), type);
        return direction === "asc" ? cmp : -cmp;
    });
    return sorted;
}
export function bindSortableHeaders(tableEl, onSort) {
    const headers = tableEl.querySelectorAll("th[data-sort-key]");
    let activeKey = "";
    let activeDir = "asc";
    headers.forEach((th) => {
        th.setAttribute("tabindex", "0");
        th.setAttribute("role", "columnheader");
        th.setAttribute("aria-sort", "none");
        const updateIndicator = () => {
            headers.forEach((h) => {
                if (h !== th) {
                    h.setAttribute("aria-sort", "none");
                    const ind = h.querySelector(".sort-indicator");
                    if (ind)
                        ind.textContent = "⇅";
                }
            });
            th.setAttribute("aria-sort", activeDir === "asc" ? "ascending" : "descending");
            const ind = th.querySelector(".sort-indicator");
            if (ind)
                ind.textContent = activeDir === "asc" ? "▲" : "▼";
        };
        const handleSort = () => {
            const key = th.dataset.sortKey || "";
            if (activeKey === key) {
                activeDir = activeDir === "asc" ? "desc" : "asc";
            }
            else {
                activeKey = key;
                activeDir = "asc";
            }
            updateIndicator();
            onSort(activeKey, activeDir);
        };
        th.addEventListener("click", handleSort);
        th.addEventListener("keydown", (event) => {
            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                handleSort();
            }
        });
    });
}
