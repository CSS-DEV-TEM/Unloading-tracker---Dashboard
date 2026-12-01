"use client";

import Link from "next/link";
import { ArrowLeft, ClipboardPaste } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { FormEvent, InputHTMLAttributes } from "react";
import { saveImportedInvoice } from "../new/actions";
import {
    emailClipboardText,
    MAX_PASTE_LENGTH,
    parseEmailTable,
} from "./email-table";
import type {
    ExtractedInvoice,
} from "./email-table";

type SourcePart = {
    id: string;
    batchId: string;
    name: string;
    data: ExtractedInvoice;
};

type Draft = {
    id: string;
    parts: SourcePart[];
    invoice: string;
    supplier: string;
    quantity: string;
    system: string;
    date: string;
    shipment: string;
    remark: string;
    notes: string[];
    status: "draft" | "saving" | "saved" | "error" | "unknown";
    message: string;
};

type EditableField =
    | "invoice"
    | "supplier"
    | "quantity"
    | "system"
    | "date"
    | "shipment"
    | "remark";

const MAX_ROLLS = 2147483647;

const inputClass =
    "h-10 w-full rounded-lg border border-input bg-background px-3 " +
    "text-sm text-foreground outline-none focus:border-blue-600 " +
    "focus:ring-2 focus:ring-ring/25 disabled:opacity-60";

// Compact controls apply only to the invoice review table.
const tableInputClass =
    "h-9 w-full min-w-0 rounded-md border border-input bg-background px-1.5 " +
    "text-[11px] leading-4 text-foreground outline-none focus:border-blue-600 " +
    "focus:ring-2 focus:ring-ring/25 disabled:opacity-60";

const buttonClass =
    "inline-flex min-h-10 items-center justify-center rounded-lg " +
    "bg-blue-700 px-4 py-2 text-sm font-semibold text-white " +
    "hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50";

const secondaryClass =
    "rounded-lg border border-border px-3 py-2 text-sm " +
    "hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50";

function invoiceKey(value: string) {
    return value.trim().toLowerCase();
}

function normalize(value: string) {
    return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function isProtected(row: Draft) {
    return row.status === "saved" || row.status === "unknown";
}

function buildDraft(
    parts: SourcePart[],
    id: string = crypto.randomUUID(),
    invoice: string = parts[0]?.data.invoice_number ?? "",
): Draft {
    const notes = parts.flatMap((part) =>
        part.data.review_notes.map(
            (note) => `${part.name}: ${note}`,
        ),
    );

    function consistent(
        values: (string | null)[],
        label: string,
    ) {
        const cleaned = values.map((value) => (value ?? "").trim());

        if (
            cleaned.length > 0 &&
            cleaned.every(Boolean) &&
            new Set(cleaned.map(normalize)).size === 1
        ) {
            return cleaned[0];
        }

        notes.push(`${label} is missing or differs. Review this field.`);
        return "";
    }

    const supplier = consistent(
        parts.map((part) => part.data.supplier),
        "Supplier",
    );

    const date = consistent(
        parts.map((part) => part.data.document_share_date),
        "Document date",
    );

    const shipment = consistent(
        parts.map((part) => part.data.shipment_type),
        "Local / Import",
    );

    const focParts = parts.filter((part) => part.data.is_foc);

    const nonFocParts = parts.filter(
        (part) => !part.data.is_foc,
    );

    const sourceSystems = nonFocParts.map(
        (part) => part.data.system_type,
    );

    let system = "";

    if (sourceSystems.length === 0) {
        notes.push(
            "This invoice contains only FOC rows. Select the system manually.",
        );
    } else if (
        sourceSystems.every(
            (value) =>
                value === "AX" ||
                value === "D365" ||
                value === "AX/D365",
        )
    ) {
        const systems = new Set(
            sourceSystems.flatMap(
                (value) => (value ?? "").split("/"),
            ),
        );

        system = systems.has("AX") && systems.has("D365")
            ? "AX/D365"
            : systems.has("AX")
                ? "AX"
                : "D365";
    } else {
        notes.push(
            "An unknown non-FOC PO prefix needs review. Select the system.",
        );
    }

    if (focParts.length > 0) {
        notes.push(
            `${focParts.length} FOC row(s) found. ` +
            (system
                ? `System ${system} was determined from the other PO rows.`
                : "System requires manual selection."),
        );
    }

    const quantity = "";

    return {
        id,
        parts,
        invoice,
        supplier,
        quantity,
        system,
        date,
        shipment,
        remark: "",
        notes: [...new Set(notes)],
        status: "draft",
        message: "",
    };
}

export default function ImportForm() {
    const [drafts, setDrafts] = useState<Draft[]>([]);
    const [emailText, setEmailText] = useState("");
    const [dateFormat, setDateFormat] = useState("mdy");
    const [busy, setBusy] = useState<"extract" | "save" | null>(null);
    const [message, setMessage] = useState("");

    const operation = useRef(false);
    const pasteRef = useRef<HTMLTextAreaElement>(null);

    const hasUnknown = drafts.some(
        (row) => row.status === "unknown",
    );
    const hasSaved = drafts.some(
        (row) => row.status === "saved",
    );
    const hasUnsaved = drafts.some(
        (row) => row.status !== "saved",
    );
    const hasPastedText = emailText.trim().length > 0;
    const hasWork = hasPastedText || hasUnsaved;

    const savedCount = drafts.filter(
        (row) => row.status === "saved",
    ).length;

    const remaining = drafts.filter(
        (row) => !isProtected(row),
    ).length;

    const counts = new Map<string, number>();

    for (const row of drafts) {
        const key = invoiceKey(row.invoice);
        if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    const hasDuplicates = [...counts.values()].some(
        (count) => count > 1,
    );

    useEffect(() => {
        if (!hasWork && !busy) return;

        function warn(event: BeforeUnloadEvent) {
            event.preventDefault();
            event.returnValue = "";
        }

        window.addEventListener("beforeunload", warn);

        return () => {
            window.removeEventListener("beforeunload", warn);
        };
    }, [hasWork, busy]);

    function changeText(text: string) {
        setEmailText(text);


        setMessage("");
    }

    function patchRow(id: string, patch: Partial<Draft>) {
        setDrafts((current) =>
            current.map((row) =>
                row.id === id ? { ...row, ...patch } : row,
            ),
        );
    }

    function edit(id: string, field: EditableField, value: string) {
        if (operation.current || hasUnknown) return;

        setDrafts((current) =>
            current.map((row) =>
                row.id === id && !isProtected(row)
                    ? {
                        ...row,
                        [field]: value,
                        status: "draft",
                        message: "",
                    }
                    : row,
            ),
        );
    }

    function extractEmail(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();

        if (operation.current || hasSaved || hasUnknown) return;

        operation.current = true;
        setBusy("extract");
        setMessage("");

        try {
            const extracted = parseEmailTable(
                emailText,
                dateFormat,
            );

            const batchId = crypto.randomUUID();
            const grouped = new Map<string, SourcePart[]>();

            extracted.forEach((data, index) => {
                const key = invoiceKey(data.invoice_number);
                const parts = grouped.get(key) ?? [];

                parts.push({
                    id: crypto.randomUUID(),
                    batchId,
                    name: `Email ${batchId.slice(0, 8)} · row ${index + 1}`,
                    data,
                });

                grouped.set(key, parts);
            });

            const additions = [...grouped.values()].map(
                (parts) => buildDraft(parts),
            );

            setDrafts((current) => [...current, ...additions]);
            setEmailText("");

            setMessage(
                `${extracted.length} source rows extracted into ` +
                `${additions.length} invoice drafts. ` +
                "Enter roll quantities if known and review dates before saving.",
            );
        } catch (cause) {

            setMessage(
                cause instanceof Error
                    ? cause.message
                    : "Unable to extract the email table.",
            );
        } finally {
            operation.current = false;
            setBusy(null);
        }
    }

    function combine(row: Draft) {
        if (operation.current || hasUnknown) return;

        const matches = drafts.filter(
            (item) =>
                invoiceKey(item.invoice) === invoiceKey(row.invoice),
        );

        if (matches.length < 2 || matches.some(isProtected)) return;

        const mergedRemark = [...new Set(
            matches.map((item) => item.remark.trim()).filter(Boolean),
        )].join("\n\n");

        if (mergedRemark.length > 5000) {
            setMessage("Combined remarks exceed 5000 characters. Shorten the remarks before combining drafts.");
            return;
        }

        if (
            !window.confirm(
                `Combine ${matches.length} drafts for "${row.invoice}"? ` +
                "Only combine rows belonging to the same invoice. " +
                "Roll quantity will be cleared for manual entry. Other edits will reset " +
                "except the invoice number. Remarks will be kept together.",
            )
        ) {
            return;
        }

        const merged = buildDraft(
            matches.flatMap((item) => item.parts),
            matches[0].id,
            row.invoice.trim(),
        );

        merged.remark = mergedRemark;

        const ids = new Set(matches.map((item) => item.id));

        setDrafts((current) =>
            current.flatMap((item) => {
                if (item.id === merged.id) return [merged];
                return ids.has(item.id) ? [] : [item];
            }),
        );

        setMessage("Drafts combined. Review quantities and required fields.");
    }

    function removeDraft(row: Draft) {
        if (operation.current || hasUnknown || isProtected(row)) return;

        if (!window.confirm(`Remove draft "${row.invoice}"?`)) return;

        setDrafts((current) =>
            current.filter((item) => item.id !== row.id),
        );
    }

    async function save(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();

        if (operation.current || hasUnknown) return;

        if (hasPastedText) {
            setMessage("Extract or clear the pasted text before saving.");
            return;
        }

        if (hasDuplicates) {
            setMessage(
                "Combine matching drafts or remove duplicate drafts first.",
            );
            return;
        }

        const pendingRows = drafts.filter((row) => !isProtected(row));

        if (pendingRows.length === 0) return;

        operation.current = true;
        setBusy("save");
        setMessage("");

        let saved = 0;
        let failed = 0;
        let uncertain = false;

        try {
            for (const row of pendingRows) {
                patchRow(row.id, { status: "saving", message: "" });

                const form = new FormData();
                form.set("invoice", row.invoice);
                form.set("importBatchIds", JSON.stringify([...new Set(row.parts.map(part => part.batchId))]));
                form.set("supplier", row.supplier);
                form.set("remark", row.remark);
                form.set("rollQuantity", row.quantity);
                form.set("meterQuantity", "");
                form.set("system", row.system);
                form.set("documentDate", row.date);
                form.set("shipment", row.shipment);
                form.set("vehicleNumber", "");
                form.set("receivedDate", "");

                try {
                    const result = await saveImportedInvoice(
                        { error: "" },
                        form,
                    );

                    if (!result || typeof result.error !== "string") {
                        throw new Error("Save confirmation was not received.");
                    }

                    if (result.error) {
                        failed++;

                        patchRow(row.id, {
                            status: "error",
                            message: result.error,
                        });
                    } else {
                        saved++;

                        patchRow(row.id, {
                            status: "saved",
                            message: "Saved successfully.",
                        });
                    }
                } catch {
                    uncertain = true;

                    patchRow(row.id, {
                        status: "unknown",
                        message:
                            "Save confirmation was not received. This invoice " +
                            "may already be saved. Check the dashboard before " +
                            "starting another batch.",
                    });

                    break;
                }
            }

            setMessage(
                uncertain
                    ? "Saving stopped because one result is unconfirmed. " +
                    "Check the dashboard before importing again."
                    : `${saved} saved in this attempt. ${failed} failed. ` +
                    (failed
                        ? "Correct the failed drafts and retry."
                        : "Import complete."),
            );
        } finally {
            operation.current = false;
            setBusy(null);
        }
    }

    function clearBatch() {
        if (operation.current) return;

        if (
            hasWork &&
            !window.confirm(
                "Clear this preview and pasted text? Unsaved drafts will be " +
                "discarded. Saved invoices remain in the dashboard. " +
                "Check any unconfirmed save before importing again.",
            )
        ) {
            return;
        }

        setDrafts([]);
        setEmailText("");
        setMessage("");
        requestAnimationFrame(() => pasteRef.current?.focus());
    }

    const pasteLocked = busy !== null || hasSaved || hasUnknown;

    return (
        <div className="space-y-4">
            <header className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300"><ClipboardPaste className="size-5" aria-hidden="true" /></span>
                    <div>
                        <h1 className="text-xl font-semibold tracking-tight">Import invoices from email</h1>
                        <p className="mt-1 text-xs text-muted-foreground">Paste the table, review the details, then save.</p>
                    </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <button type="button" onClick={clearBatch}
                        disabled={busy !== null || (drafts.length === 0 && !hasPastedText)}
                        className={buttonClass}>
                        New batch
                    </button>
                    <Link href="/dashboard/invoices/new" aria-disabled={busy !== null}
                        onClick={(event) => {
                            if (operation.current || (hasWork && !window.confirm("Return to new invoice? Unsaved drafts and pasted text will be discarded. Saved invoices remain in the dashboard."))) event.preventDefault();
                        }}
                        className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-input bg-card px-3 text-sm font-medium hover:bg-muted">
                        <ArrowLeft className="size-4" aria-hidden="true" /> Back to new invoice
                    </Link>
                </div>
            </header>
            <form
                onSubmit={extractEmail}
                className="grid min-w-0 gap-4 rounded-xl border border-border bg-card p-4 lg:grid-cols-[minmax(0,1fr)_320px]"
            >
                <div className="min-w-0 space-y-3">
                    <div>
                        <h2 className="text-sm font-semibold">Paste email table</h2>
                        <p className="mt-1 text-xs text-muted-foreground">
                            Copy the complete email table, including column headers.
                        </p>
                    </div>

                    <label
                        htmlFor="email-table"
                        className="sr-only"
                    >
                        Email table
                    </label>

                    <textarea
                        id="email-table"
                        ref={pasteRef}
                        value={emailText}
                        disabled={pasteLocked}
                        maxLength={MAX_PASTE_LENGTH}
                        rows={8}
                        spellCheck={false}
                        placeholder="Paste Date, PO, Invoice No and Supplier."
                        onChange={(event) => changeText(event.target.value)}
                        onPaste={(event) => {
                            if (pasteLocked) return;

                            event.preventDefault();

                            try {
                                const pasted = emailClipboardText(
                                    event.clipboardData.getData("text/html"),
                                    event.clipboardData.getData("text/plain"),
                                );

                                const target = event.currentTarget;

                                const next =
                                    target.value.slice(0, target.selectionStart) +
                                    pasted +
                                    target.value.slice(target.selectionEnd);

                                if (next.length > MAX_PASTE_LENGTH) {
                                    throw new Error(
                                        "Too much text. Paste a smaller table.",
                                    );
                                }

                                changeText(next);
                            } catch (cause) {
                                setMessage(
                                    cause instanceof Error
                                        ? cause.message
                                        : "Unable to read the clipboard.",
                                );
                            }
                        }}
                        className="h-52 min-h-40 w-full resize-y rounded-lg border border-input bg-background p-3 font-mono text-xs leading-6 outline-none focus:border-blue-600 focus:ring-2 focus:ring-ring/25 disabled:opacity-60 lg:h-64"
                    />

                    <p className="text-xs text-muted-foreground">Roll quantity is entered manually after extraction.</p>
                </div>
                <div className="min-w-0 space-y-3 border-t border-border pt-4 lg:border-l lg:border-t-0 lg:pl-4 lg:pt-0">
                    <div className="flex flex-wrap items-end gap-3">

                        <div>
                            <label
                                htmlFor="email-date-format"
                                className="mb-2 block text-sm font-medium"
                            >
                                Date format
                            </label>

                            <select
                                id="email-date-format"
                                value={dateFormat}
                                disabled={pasteLocked}
                                onChange={(event) =>
                                    setDateFormat(event.target.value)
                                }
                                className={inputClass}
                            >
                                <option value="mdy">Month / Day / Year</option>
                                <option value="dmy">Day / Month / Year</option>
                            </select>
                        </div>

                        <button
                            type="submit"
                            disabled={
                                pasteLocked ||
                                !hasPastedText
                            }
                            className={buttonClass}
                        >
                            {busy === "extract" ? "Extracting…" : "Extract invoices"}
                        </button>

                        <button
                            type="button"
                            disabled={pasteLocked || !hasPastedText}
                            onClick={() => changeText("")}
                            className={secondaryClass}
                        >
                            Clear text
                        </button>
                    </div>

                    <p className="text-xs text-muted-foreground">
                        Dates accept /, . and - separators. Unambiguous dates are
                        recognized automatically. For dates such as 05/06/2026,
                        the selected format is used.
                    </p>

                    <p className="text-xs text-muted-foreground">
                        PO: SL → D365 · KP → AX · Both for the same
                        invoice → AX/D365. Matching invoice rows are grouped.
                    </p>

                    {(hasSaved || hasUnknown) && (
                        <p className="text-sm text-muted-foreground">
                            {hasUnknown
                                ? "Check the unconfirmed save in the dashboard, then select New batch above."
                                : remaining === 0
                                    ? "All invoices saved. Select New batch above to paste your next email."
                                    : "Some invoices are saved. Correct and retry the remaining drafts, or select New batch to discard them."}
                        </p>
                    )}
                </div>
            </form>

            {message && (
                <p
                    role="status"
                    className="rounded-lg border border-border bg-card p-3 text-sm"
                >
                    {message}
                </p>
            )}

            {hasDuplicates && (
                <p
                    role="alert"
                    className="text-sm text-amber-700 dark:text-amber-300"
                >
                    Duplicate invoice numbers exist in this preview.
                    Combine matching drafts or remove repeated copies.
                </p>
            )}

            {drafts.length > 0 && (
                <form
                    onSubmit={save}
                    className="space-y-4"
                    aria-busy={busy === "save"}
                >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-sm font-semibold">Review invoices <span className="ml-2 rounded-full bg-blue-50 px-2 py-0.5 text-xs text-blue-700 dark:bg-blue-950/40 dark:text-blue-300">{drafts.length}</span></h2>
                        <p className="text-xs text-muted-foreground">Check invoice numbers, quantities and dates before saving.</p>
                    </div>
                    <div className="overflow-x-auto rounded-xl border border-border">
                        <table className="w-full min-w-[960px] table-fixed text-left text-[11px] leading-4">
                            <colgroup>
                                <col style={{ width: "19%" }} />
                                <col style={{ width: "14%" }} />
                                <col style={{ width: "7%" }} />
                                <col style={{ width: "10%" }} />
                                <col style={{ width: "13%" }} />
                                <col style={{ width: "9%" }} />
                                <col style={{ width: "17%" }} />
                                <col style={{ width: "11%" }} />
                            </colgroup>
                            <thead className="bg-muted">
                                <tr>
                                    {[
                                        "Invoice *",
                                        "Supplier *",
                                        "Roll quantity",
                                        "System *",
                                        "Document date *",
                                        "Local / Import *",
                                        "Remark (optional)",
                                        "Status / Actions",
                                    ].map((heading) => (
                                        <th
                                            key={heading}
                                            scope="col"
                                            className="break-words px-1.5 py-2.5 font-semibold"
                                        >
                                            {heading}
                                        </th>
                                    ))}
                                </tr>
                            </thead>

                            <tbody className="divide-y divide-border bg-card">
                                {drafts.map((row) => {
                                    const locked =
                                        busy !== null ||
                                        hasUnknown ||
                                        isProtected(row);

                                    const matching = drafts.filter(
                                        (item) =>
                                            invoiceKey(item.invoice) ===
                                            invoiceKey(row.invoice),
                                    );

                                    const duplicate =
                                        Boolean(invoiceKey(row.invoice)) &&
                                        matching.length > 1;

                                    function field(
                                        name: EditableField,
                                        label: string,
                                        options: InputHTMLAttributes<HTMLInputElement> = {},
                                    ) {
                                        return (
                                            <input
                                                {...options}
                                                aria-label={`${label}: ${row.invoice}`}
                                                title={row[name]}
                                                value={row[name]}
                                                disabled={locked}
                                                onChange={(event) =>
                                                    edit(
                                                        row.id,
                                                        name,
                                                        event.target.value,
                                                    )
                                                }
                                                className={tableInputClass}
                                            />
                                        );
                                    }

                                    return (
                                        <tr key={row.id} className="align-top">
                                            <td className="min-w-0 break-words px-1.5 py-2 [overflow-wrap:anywhere]">
                                                <input
                                                    type="text"
                                                    aria-label={`Invoice number: ${row.invoice}`}
                                                    title={row.invoice}
                                                    value={row.invoice}
                                                    required
                                                    maxLength={100}
                                                    disabled={locked}
                                                    onChange={(event) =>
                                                        edit(row.id, "invoice", event.target.value)
                                                    }
                                                    placeholder="Invoice number"
                                                    className={`${tableInputClass} font-semibold`}
                                                />

                                                {row.parts.some((part) => part.data.is_foc) && (
                                                    <span
                                                        className="mt-2 inline-flex items-center rounded-md
                                                            border border-amber-200 bg-amber-50 px-2 py-1
                                                            text-[10px] font-semibold text-amber-800
                                                            dark:border-amber-900 dark:bg-amber-950/40
                                                            dark:text-amber-300"
                                                        title="Contains FOC PO rows. Review the PO details."
                                                    >
                                                        FOC · Review
                                                    </span>
                                                )}

                                                <details className="mt-2 text-[11px]">
                                                    <summary className="cursor-pointer text-muted-foreground">
                                                        {row.parts.length} source rows
                                                    </summary>

                                                    <ul className="mt-2 space-y-2">
                                                        {row.parts.map((part) => (
                                                            <li key={part.id}>
                                                                {part.name}

                                                            </li>
                                                        ))}
                                                    </ul>
                                                </details>

                                                {row.notes.length > 0 && (
                                                    <details className="mt-2 text-[11px]">
                                                        <summary className="cursor-pointer text-amber-700 dark:text-amber-300">
                                                            Review notes ({row.notes.length})
                                                        </summary>

                                                        <ul className="mt-2 list-disc space-y-1 pl-4">
                                                            {row.notes.map((note) => (
                                                                <li key={note}>{note}</li>
                                                            ))}
                                                        </ul>
                                                    </details>
                                                )}
                                            </td>

                                            <td className="min-w-0 break-words px-1.5 py-2 [overflow-wrap:anywhere]">
                                                {field("supplier", "Supplier", {
                                                    required: true,
                                                    maxLength: 250,
                                                })}
                                            </td>

                                            <td className="min-w-0 break-words px-1.5 py-2 [overflow-wrap:anywhere]">
                                                {field("quantity", "Roll quantity", {
                                                    type: "number",
                                                    min: 0,
                                                    max: MAX_ROLLS,
                                                    step: 1,
                                                    placeholder: "Optional",
                                                })}
                                            </td>

                                            <td className="min-w-0 break-words px-1.5 py-2 [overflow-wrap:anywhere]">
                                                <select
                                                    aria-label={`System: ${row.invoice}`}
                                                    required
                                                    disabled={locked}
                                                    value={row.system}
                                                    onChange={(event) =>
                                                        edit(row.id, "system", event.target.value)
                                                    }
                                                    className={tableInputClass}
                                                >
                                                    <option value="">Select</option>
                                                    <option value="AX">AX</option>
                                                    <option value="D365">D365</option>
                                                    <option value="AX/D365">AX/D365</option>
                                                </select>
                                            </td>

                                            <td className="min-w-0 break-words px-1.5 py-2 [overflow-wrap:anywhere]">
                                                {field("date", "Document date", {
                                                    type: "date",
                                                    required: true,
                                                    min: "0001-01-01",
                                                    max: "9999-12-31",
                                                })}
                                            </td>

                                            <td className="min-w-0 break-words px-1.5 py-2 [overflow-wrap:anywhere]">
                                                <select
                                                    aria-label={`Shipment: ${row.invoice}`}
                                                    required
                                                    disabled={locked}
                                                    value={row.shipment}
                                                    onChange={(event) =>
                                                        edit(row.id, "shipment", event.target.value)
                                                    }
                                                    className={tableInputClass}
                                                >
                                                    <option value="">Select</option>
                                                    <option value="LOCAL">Local</option>
                                                    <option value="IMPORT">Import</option>
                                                </select>
                                            </td>

                                            <td className="min-w-0 break-words px-1.5 py-2 [overflow-wrap:anywhere]">
                                                <textarea
                                                    aria-label={`Remark: ${row.invoice}`}
                                                    value={row.remark}
                                                    rows={2}
                                                    maxLength={5000}
                                                    disabled={locked}
                                                    onChange={(event) => edit(row.id, "remark", event.target.value)}
                                                    placeholder="Optional note"
                                                    className={`${tableInputClass} h-auto min-h-9 resize-y py-2`}
                                                />
                                            </td>

                                            <td className="min-w-0 break-words px-1.5 py-2 [overflow-wrap:anywhere]">

                                                <p className="font-medium">
                                                    {row.status === "saved"
                                                        ? "Saved"
                                                        : row.status === "saving"
                                                            ? "Saving…"
                                                            : row.status === "unknown"
                                                                ? "Check dashboard"
                                                                : duplicate
                                                                    ? "Duplicate invoice"
                                                                    : row.status === "error"
                                                                        ? "Needs correction"
                                                                        : "Draft"}
                                                </p>

                                                {row.message && (
                                                    <p className="mt-2 text-[11px] text-muted-foreground">
                                                        {row.message}
                                                    </p>
                                                )}

                                                {duplicate && !isProtected(row) && (
                                                    <button
                                                        type="button"
                                                        disabled={
                                                            locked ||
                                                            matching.some(isProtected)
                                                        }
                                                        onClick={() => combine(row)}
                                                        className="mt-2 w-full rounded-md border border-border px-1.5 py-1.5 text-[11px] leading-4 hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
                                                    >
                                                        Combine drafts
                                                    </button>
                                                )}

                                                {!isProtected(row) && (
                                                    <button
                                                        type="button"
                                                        disabled={locked}
                                                        onClick={() => removeDraft(row)}
                                                        className="mt-2 block text-[11px] underline disabled:opacity-50"
                                                    >
                                                        Remove draft
                                                    </button>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <p
                            role="status"
                            className="text-sm text-muted-foreground"
                        >
                            {savedCount} saved · {remaining} remaining
                        </p>

                        <button
                            type="submit"
                            disabled={
                                busy !== null ||
                                hasUnknown ||
                                hasDuplicates ||
                                hasPastedText ||
                                remaining === 0
                            }
                            className={buttonClass}
                        >
                            {busy === "save"
                                ? "Saving…"
                                : `Save ${remaining} invoices`}
                        </button>
                    </div>
                </form>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
                <Link
                    href="/dashboard"
                    onClick={(event) => {
                        if (operation.current) {
                            event.preventDefault();
                            return;
                        }

                        if (
                            hasWork &&
                            !window.confirm(
                                "Leave this batch? Unsaved drafts will be discarded. " +
                                "Saved invoices remain in the dashboard.",
                            )
                        ) {
                            event.preventDefault();
                        }
                    }}
                    className="text-sm text-blue-700 hover:underline dark:text-blue-400"
                >
                    Back to dashboard
                </Link>

                {(drafts.length > 0 || hasPastedText) && (
                    <button
                        type="button"
                        disabled={busy !== null}
                        onClick={clearBatch}
                        className={secondaryClass}
                    >
                        New batch
                    </button>
                )}
            </div>
        </div>
    );
}
