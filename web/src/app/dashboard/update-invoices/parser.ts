export const FIELDS = ["ROLL", "AX", "D365", "ASN"] as const;
export type Field = typeof FIELDS[number];
export type Changes = Partial<Record<Field, string>>;
export type Draft = { line: number; invoice: string; changes: Changes; error: string };
export type Snapshot = { id: string; invoice_number: string; supplier: string; version: number; values: Partial<Record<Field, string | null>> };
export type Review = Draft & { current?: Snapshot; selected: boolean };
export const MAX_ROWS = 100;
export const MAX_TEXT = 100_000;
export const invoiceKey = (s: string) => s.trim().toLowerCase();

function cells(line: string, separator: string) {
    const result: string[] = [];
    let value = "", quoted = false;
    for (let i = 0; i < line.length; i++) {
        const char = line[i];
        if (char === '"') {
            if (quoted && line[i + 1] === '"') { value += '"'; i++; }
            else quoted = !quoted;
        } else if (char === separator && !quoted) { result.push(value.trim()); value = ""; }
        else value += char;
    }
    if (quoted) throw new Error("Unclosed quote. Use one invoice per line.");
    result.push(value.trim());
    if (separator === "|") {
        if (!result[0]) result.shift();
        if (!result[result.length - 1]) result.pop();
    }
    return result;
}

function header(s: string): string {
    const key = s.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (["invoice", "invoiceno", "invoicenumber"].includes(key)) return "invoice";
    if (["roll", "rolls", "rollqty", "rollquantity"].includes(key)) return "ROLL";
    if (["user", "assigneduser", "assignedto"].includes(key)) return "user";
    for (const field of ["AX", "D365", "ASN"]) {
        if ([field.toLowerCase(), `${field.toLowerCase()}user`].includes(key)) return field;
    }
    return "";
}

export function validateChanges(changes: Changes): string {
    if (!changes || typeof changes !== "object" || Array.isArray(changes)) return "Invalid changes.";
    const entries = Object.entries(changes);
    if (!entries.length) return "No updates supplied.";
    for (const [key, value] of entries) {
        if (!FIELDS.includes(key as Field) || typeof value !== "string" || !value.trim()) return "Invalid update field.";
        if (key === "ROLL") {
            if (!/^\d{1,10}$/.test(value) || Number(value) > 2147483647) return "Roll quantity must be a whole number from 0 to 2147483647.";
        } else if (value.length > 150) return "User name must be 150 characters or fewer.";
    }
    return "";
}

export function parseUpdates(text: string, target: "" | Exclude<Field, "ROLL"> = "", rollOnly = false): Draft[] {
    if (typeof text !== "string" || text.length > MAX_TEXT) throw new Error("Paste up to 100,000 characters.");
    const lines = text.split(/\r?\n/).map((raw, i) => ({ raw: rollOnly ? raw : raw.trim(), line: i + 1 })).filter(l => l.raw.trim());
    if (!lines.length) throw new Error("Paste invoice updates first.");
    if (!rollOnly && lines.length > MAX_ROWS + 2) throw new Error("Paste up to 100 invoices at a time.");
    const first = lines[0].raw;
    const delimiter = first.includes("\t") ? "\t" : first.includes("|") ? "|" : first.includes(",") ? "," : "";
    const headings = delimiter ? cells(first, delimiter).map(value => {
        if (rollOnly) {
            const key = value.toLowerCase().replace(/[^a-z0-9]/g, "");
            if (key === "rowlabels") return "invoice";
            if (key === "sumoftypeqc") return "ROLL";
        }
        return header(value);
    }) : [];
    if (rollOnly && (headings.length !== 2 || !headings.includes("invoice") || !headings.includes("ROLL"))) {
        throw new Error("Copy both columns with headings: Row Labels and Sum of TYPE_QC, or Invoice and Roll Qty.");
    }
    const table = headings.includes("invoice");
    if (table && (headings.some(h => !h) || new Set(headings).size !== headings.length)) {
        throw new Error("Use unique columns: Invoice, Roll Qty, AX User, D365 User, ASN User or User.");
    }
    const rows = (table ? lines.slice(1) : lines).filter(l => !/^\|?[\s:|\-]+$/.test(l.raw)).flatMap(({raw, line}) => {
        const row: Draft = {line, invoice: "", changes: {}, error: ""};
        let generic = "";
        try {
            if (table) {
                const values = cells(raw, delimiter);
                if (rollOnly && /^(?:\(blank\)|grand total)$/i.test(values[headings.indexOf("invoice")] ?? "")) return [];
                if (values.length !== headings.length) throw new Error("Column count does not match the header.");
                headings.forEach((h, i) => {
                    if (h === "invoice") row.invoice = values[i];
                    else if (h === "user") generic = values[i];
                    else if (values[i]) row.changes[h as Field] = values[i];
                });
            } else {
                const match = raw.match(/^(\S+)\s+(.+)$/);
                if (!match) throw new Error("Use Invoice + name + rolls, or paste a table with headings.");
                row.invoice = match[1];
                // Deliberately bounded grammar, not fuzzy or AI-based matching.
                const roll = match[2].match(/^(.*?)\s*\brolls?\s*[:=]?\s*(\S+)\s*$/i);
                if (roll) { generic = roll[1].trim(); row.changes.ROLL = roll[2]; }
                else generic = match[2].trim();
            }
            if (generic) {
                if (!target) throw new Error("Choose AX, D365 or ASN for the User/name field.");
                if (row.changes[target]) throw new Error(`Both User and ${target} User supplied. Keep only one.`);
                row.changes[target] = generic;
            }
            if (row.changes.ROLL) {
                const value = row.changes.ROLL;
                if (/^\d{1,3}(,\d{3})+$/.test(value)) row.changes.ROLL = value.replaceAll(",", "");
                if (/^\d+$/.test(row.changes.ROLL)) row.changes.ROLL = String(Number(row.changes.ROLL));
            }
            if (!row.invoice || row.invoice.length > 100) throw new Error("Invoice number must contain 1–100 characters.");
            row.error = validateChanges(row.changes);
        } catch (error) { row.error = error instanceof Error ? error.message : "Invalid row."; }
        return row;
    });
    if (!rows.length || rows.length > MAX_ROWS) throw new Error("Paste between 1 and 100 invoice rows.");
    const counts = new Map<string, number>();
    for (const row of rows) counts.set(invoiceKey(row.invoice), (counts.get(invoiceKey(row.invoice)) ?? 0) + 1);
    for (const row of rows) if ((counts.get(invoiceKey(row.invoice)) ?? 0) > 1) row.error = "Duplicate invoice in this paste. Combine its changes into one row.";
    return rows;
}

export function changedFields(row: Review): Field[] {
    return FIELDS.filter(field => row.changes[field] !== undefined && row.changes[field] !== (row.current?.values[field] ?? ""));
}

export function matchUpdates(drafts: Draft[], invoices: Snapshot[], names: string[]): Review[] {
    return drafts.map(draft => {
        const matches = invoices.filter(i => invoiceKey(i.invoice_number) === invoiceKey(draft.invoice));
        const row: Review = {...draft, changes: {...draft.changes}, current: matches.length === 1 ? matches[0] : undefined, selected: false};
        if (row.error) return row;
        if (!row.current) { row.error = matches.length ? "Ambiguous invoice number." : "Invoice not found. No new invoice will be created."; return row; }
        for (const field of FIELDS) {
            const value = row.changes[field];
            if (value === undefined) continue;
            if (!(field in row.current.values)) { row.error = `${field} does not belong to this invoice.`; break; }
            if (field !== "ROLL") {
                const matchingNames = names.filter(n => n.trim().toLowerCase() === value.toLowerCase());
                if (matchingNames.length !== 1) { row.error = matchingNames.length ? `Ambiguous ${field} user. Use a unique active user name.` : `${field} user not found among active users.`; break; }
                row.changes[field] = matchingNames[0];
            }
        }
        row.selected = !row.error && changedFields(row).length > 0;
        return row;
    });
}
