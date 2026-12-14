import type { Progress } from "../quick-progress-actions";

export const ASSIGNMENT_FIELDS = ["AX", "D365", "ASN"] as const;
export type AssignmentField = typeof ASSIGNMENT_FIELDS[number];
export type BatchUsers = Partial<Record<AssignmentField, string>>;
export type BatchInvoice = {
    id: string;
    invoice_number: string;
    supplier: string;
    system_type: string;
    roll_quantity: number | null;
    status: string;
    version?: number;
    progress?: Progress;
    users?: BatchUsers;
};
export type Batch = { id: string; created_at: string; created_by: string; count: number; invoices: BatchInvoice[] };
export type BatchPage = { cards: Batch[]; total: number };
export type BatchDetail = { invoices: BatchInvoice[]; names: string[] };

export function eligible(invoice: BatchInvoice, field: AssignmentField) {
    return field === "ASN" || invoice.system_type === field || invoice.system_type === "AX/D365";
}

export function assignmentChanges(invoices: BatchInvoice[], users: BatchUsers) {
    return invoices.flatMap(invoice => {
        const fields = ASSIGNMENT_FIELDS.filter(field => users[field] && eligible(invoice, field) &&
            users[field] !== invoice.users?.[field]);
        return fields.length ? [{ invoice, fields }] : [];
    });
}

export function uniqueNames(names: string[]) {
    const seen = new Set<string>();
    return names.map(name => name.trim()).filter(name => {
        const key = name.toLowerCase();
        if (!name || seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}
