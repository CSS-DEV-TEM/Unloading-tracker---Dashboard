"use client";

import Link from "next/link";
import { useEffect, useEffectEvent, useRef, useState, useTransition } from "react";
import { ChevronDown, ChevronUp, ClipboardPaste, Layers3, Users, RefreshCw } from "lucide-react";
import { assignBatch, listBatches, readBatch } from "./batch-actions";
import { ASSIGNMENT_FIELDS, assignmentChanges, eligible, uniqueNames, type Batch, type BatchDetail, type BatchPage, type BatchUsers } from "./batch-model";
import QuickUserMenu from "../quick-user-menu";
import QuickProgressCell from "../quick-progress-cell";
import OverviewRefresh from "@/components/overview-refresh";

const button = "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50";
const secondary = "inline-flex min-h-9 items-center gap-2 rounded-md border border-border px-3 py-2 text-xs hover:bg-muted disabled:opacity-50";
const date = (value: string) => new Date(value).toLocaleString("en-GB", { timeZone: "Asia/Colombo", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

function BatchCard({ batch }: { batch: Batch }) {
    const [detail, setDetail] = useState<BatchDetail | null>(null);
    const [visible, setVisible] = useState(5);
    const [assigning, setAssigning] = useState(false);
    const [users, setUsers] = useState<BatchUsers>({});
    const [reviewed, setReviewed] = useState(false);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [pending, startTransition] = useTransition();
    const lock = useRef(false);
    const invoices = detail?.invoices ?? batch.invoices;
    const count = detail?.invoices.length ?? batch.count;
    const changes = assignmentChanges(invoices, users);
    const changeMap = new Map(changes.map(change => [change.invoice.id, change.fields]));
    const needsDetail = useEffectEvent(() => detail !== null);
    const updateDetail = useEffectEvent((next: BatchDetail) => {
        if (!detail) return;
        const changed = detail.invoices.length !== next.invoices.length ||
            detail.invoices.some((invoice, index) => {
                const latest = next.invoices[index];
                return invoice.id !== latest.id || invoice.version !== latest.version;
            });
        setDetail(next);
        if (changed) setReviewed(false);
    });

    useEffect(() => {
        if (!needsDetail()) return;
        let cancelled = false;
        let timer: number | undefined;

        async function syncDetail() {
            if (lock.current) {
                timer = window.setTimeout(syncDetail, 250);
                return;
            }
            try {
                const result = await readBatch(batch.id);
                if (!cancelled && !lock.current && result.data) {
                    updateDetail(result.data);
                }
            } catch {
                // Keep the last usable snapshot until the next live signal.
            }
        }

        void syncDetail();
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [batch]);

    function load(mode: "more" | "assign" | "review" | "refresh") {
        if (lock.current) return;
        lock.current = true; setError(""); setNotice(""); setReviewed(false);
        startTransition(async () => {
            try {
                const result = await readBatch(batch.id);
                if (result.error) setError(result.error);
                if (result.data) {
                    setDetail(result.data);
                    if (mode === "more") setVisible(n => Math.min(n + 50, result.data!.invoices.length));
                    if (mode === "assign") setAssigning(true);
                    if (mode === "review") {
                        const cleaned = Object.fromEntries(Object.entries(users).map(([field, name]) => [field, name.trim()]).filter(([, name]) => name)) as BatchUsers;
                        setUsers(cleaned);
                        if (!Object.keys(cleaned).length) setError("Enter at least one name to assign.");
                        else setReviewed(true);
                    }
                }
            } catch { setError("Unable to load this batch. Try again."); }
            finally { lock.current = false; }
        });
    }

    function save() {
        if (lock.current || !reviewed || !detail || !changes.length) return;
        lock.current = true; setError(""); setNotice("");
        startTransition(async () => {
            try {
                const result = await assignBatch(batch.id, users, detail.invoices.map(i => ({ id: i.id, version: i.version! })));
                setReviewed(false);
                if (result.error) setError(result.error);
                else {
                    setNotice(`${result.count} invoices updated. Assignments saved to Activity log.`);
                    setUsers({});
                    const latest = await readBatch(batch.id);
                    if (latest.data) setDetail(latest.data);
                    else setError("Assignments saved, but refresh failed. Reload this card for the latest values.");
                }
            } catch { setReviewed(false); setError("Connection interrupted. Review the latest batch before retrying; the assignment may already be saved."); }
            finally { lock.current = false; }
        });
    }

    return <article className="overflow-hidden rounded-xl border border-border bg-card shadow-card" aria-labelledby={`batch-${batch.id}`}>
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border p-4 sm:p-5">
            <div className="flex items-start gap-3"><span className="rounded-lg bg-primary/10 p-2 text-primary"><Layers3 className="size-5" aria-hidden="true" /></span><div>
                <h2 id={`batch-${batch.id}`} className="font-semibold">Email batch <span className="font-mono text-sm text-muted-foreground">#{batch.id.slice(0, 8)}</span></h2>
                <p className="mt-1 text-xs text-muted-foreground">{date(batch.created_at)} · {batch.created_by} · {count} invoices</p>
            </div></div>
            <div className="flex gap-2"><button type="button" className={secondary} disabled={pending} onClick={() => load("refresh")} aria-label="Refresh batch"><RefreshCw className="size-4" aria-hidden="true" /></button><button type="button" className={button} disabled={pending} onClick={() => assigning ? (setAssigning(false), setReviewed(false)) : load("assign")}><Users className="size-4" aria-hidden="true" />{assigning ? "Close assignment" : "Assign batch users"}</button></div>
        </header>
        {assigning && <fieldset disabled={pending} className="space-y-4 border-b border-border bg-muted/30 p-4 sm:p-5">
            <legend className="sr-only">Assign users to this email batch</legend>
            <p className="text-xs text-muted-foreground">Select a suggested name or type any name (up to 150 characters). AX and D365 apply only to matching invoices; ASN applies to the whole batch. Blank fields keep existing assignments.</p>
            <div className="grid gap-3 sm:grid-cols-3">{ASSIGNMENT_FIELDS.map(field => <div key={field}><label htmlFor={`${batch.id}-${field}`} className="mb-1 block text-xs font-medium">{field} user · {invoices.filter(i => eligible(i, field)).length} invoices</label>
                <input id={`${batch.id}-${field}`} list={`${batch.id}-names`} maxLength={150} autoComplete="off" placeholder="Choose or type a name" disabled={!invoices.some(i => eligible(i, field))} className="h-10 w-full rounded-md border border-input bg-background px-2 text-sm" value={users[field] ?? ""} onChange={e => { setUsers(previous => { const next = { ...previous }; if (e.target.value) next[field] = e.target.value; else delete next[field]; return next; }); setReviewed(false); setNotice(""); }} />
            </div>)}</div>
            <datalist id={`${batch.id}-names`}>{uniqueNames(detail?.names ?? []).map(name => <option key={name} value={name} />)}</datalist>
            {reviewed && <div role="status" className="rounded-lg border border-primary/20 bg-primary/5 p-3 text-xs"><strong>{changes.length} invoices will change.</strong> {ASSIGNMENT_FIELDS.filter(f => users[f]).map(f => `${f}: ${users[f]}`).join(" · ")}<p className="mt-1">Existing names are replaced only for the selected stages. Review old → new values below; See more reveals the remaining invoices.</p></div>}
            <div className="flex flex-wrap gap-2"><button type="button" className={secondary} disabled={!Object.keys(users).length || pending} onClick={() => load("review")}>{pending ? "Working…" : "Review batch assignment"}</button><button type="button" className={button} disabled={!reviewed || !changes.length || pending} onClick={save}>Apply to {changes.length} invoices</button></div>
        </fieldset>}
        {error && <p role="alert" className="m-4 rounded-lg bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
        {notice && <p role="status" className="m-4 rounded-lg bg-success/10 p-3 text-sm text-success">{notice}</p>}
        <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-[11px] leading-4"><caption className="sr-only">Invoices from this email import</caption><thead className="bg-muted/50 text-muted-foreground"><tr>{["Invoice", "Supplier", "System", "Roll Qty", "AX user", "D365 user", "ASN user", "Status", "Progress"].map(label => <th key={label} className="px-3 py-2 font-medium">{label}</th>)}</tr></thead>
            <tbody>{invoices.slice(0, visible).map(invoice => <tr key={invoice.id} className="border-t border-border align-top hover:bg-muted/30"><th scope="row" className="px-3 py-3 font-medium"><Link className="text-primary hover:underline" href={`/dashboard/invoices/${invoice.id}`}>{invoice.invoice_number}</Link></th><td className="max-w-48 break-words px-3 py-3">{invoice.supplier}</td><td className="px-3 py-3">{invoice.system_type}</td><td className="px-3 py-3"><div className="flex items-center gap-2"><span>{invoice.roll_quantity?.toLocaleString("en-GB") ?? "—"}</span>{!pending && !reviewed && <QuickUserMenu invoiceId={invoice.id} invoiceNumber={invoice.invoice_number} mode="quantity" />}</div></td>
                {ASSIGNMENT_FIELDS.map(field => <td key={field} className="max-w-40 break-words px-3 py-3">{!eligible(invoice, field) ? "Not applicable" : <>{invoice.users?.[field] || "Unassigned"}{reviewed && changeMap.get(invoice.id)?.includes(field) && <strong className="mt-1 block text-primary">→ {users[field]}</strong>}</>}</td>)}<td className="px-3 py-3">{invoice.status}</td>
                <td className="min-w-28 px-3 py-3">
                    {invoice.progress ? (
                        <QuickProgressCell
                            key={[invoice.id, invoice.progress.version, invoice.progress.asn_shared, ...invoice.progress.stages.map(stage => stage.is_done)].join("-")}
                            compact
                            invoiceId={invoice.id}
                            invoiceNumber={invoice.invoice_number}
                            initial={invoice.progress}
                            disabled={pending || reviewed}
                        />
                    ) : <span className="text-muted-foreground">Progress setup required</span>}
                </td></tr>)}</tbody></table></div>
        <footer className="flex items-center justify-between gap-3 border-t border-border px-4 py-3"><span className="text-xs text-muted-foreground">Showing {Math.min(visible, count)} of {count} invoices</span><div className="flex gap-2">{visible > 5 && <button type="button" className={secondary} onClick={() => setVisible(5)}><ChevronUp className="size-3" aria-hidden="true" />Show less</button>}{visible < count && <button type="button" className={secondary} disabled={pending} onClick={() => detail ? setVisible(n => Math.min(n + 50, count)) : load("more")}><ChevronDown className="size-3" aria-hidden="true" />See more ({count - visible})</button>}</div></footer>
    </article>;
}

export default function BatchCards({ initial, initialError }: { initial?: BatchPage; initialError?: string }) {
    const [page, setPage] = useState(initial ?? { cards: [], total: 0 });
    const [offset, setOffset] = useState(0);
    const request = useRef(0);
    const requestedOffset = useRef(0);
    const [error, setError] = useState(initialError ?? "");
    const [pending, startTransition] = useTransition();
    function load(next: number, background = false) {
        requestedOffset.current = next;
        const id = ++request.current;
        async function fetchPage() {
            try {
                const result = await listBatches(next);
                if (id !== request.current) return;
                if (result.error) setError(result.error);
                if (result.data) { setPage(result.data); setOffset(next); setError(""); }
            } catch {
                if (id === request.current && !background) setError("Unable to load batches. Try again.");
            }
        }
        if (background) {
            void fetchPage();
            return;
        }
        startTransition(async () => {
            await fetchPage();
        });
    }
    return <div className="space-y-4">
        <header className="flex flex-wrap items-start justify-between gap-3">
            <div>
                <h1 className="text-2xl font-semibold">Existing invoices update</h1>
                <p className="mt-1 text-sm text-muted-foreground">Previously saved email imports, grouped by each pasted invoice set. Review a batch and assign its users together.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <button type="button" disabled={pending} className={secondary} onClick={() => load(offset)}>Refresh batches</button>
                <Link href="/dashboard/invoices/import" className={`${button} hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2`}>
                    <ClipboardPaste className="size-4" aria-hidden="true" />
                    Import from email
                </Link>
                <Link href="/dashboard/update-invoices?mode=roll-quantity" className={button}>
                    Bulk update Roll Qty
                </Link>
            </div>
        </header>
        <p className="text-xs text-muted-foreground">{page.total} email batches · Newest first · Batch tracking starts with new imports; earlier invoices remain in the main invoice list.</p>
        {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">{error}</p>}
        {!error && !page.cards.length && <div className="rounded-xl border border-dashed border-border bg-card px-6 py-12 text-center"><Layers3 className="mx-auto mb-3 size-7 text-primary" aria-hidden="true" /><h2 className="font-semibold">Your email batches will appear here</h2><p className="mt-2 text-sm text-muted-foreground">Saved invoice sets appear here automatically, with one card for each email table import.</p></div>}
        <OverviewRefresh onRefresh={() => load(requestedOffset.current, true)} />
        {page.cards.map(batch => <BatchCard key={batch.id} batch={batch} />)}
        {page.total > 12 && <nav aria-label="Batch pages" className="flex items-center justify-between"><button type="button" className={secondary} disabled={pending || offset === 0} onClick={() => load(Math.max(0, offset - 12))}>Previous batches</button><span className="text-xs text-muted-foreground">{offset + 1}–{offset + page.cards.length} of {page.total}</span><button type="button" className={secondary} disabled={pending || offset + page.cards.length >= page.total} onClick={() => load(offset + 12)}>Next batches</button></nav>}
    </div>;
}
