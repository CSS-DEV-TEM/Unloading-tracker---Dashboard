"use client";

import Link from "next/link";
import { ClipboardPaste, CheckCircle2, ArrowRight, FilePenLine } from "lucide-react";
import { useEffect, useRef, useState, useTransition } from "react";
import { applyUpdates, previewUpdates } from "./actions";
import { changedFields, FIELDS, MAX_TEXT, type Changes, type Field, type Review } from "./parser";

const example = "Invoice\tRoll Qty\tAX User\tD365 User\tASN User\nINV-112\t488\tNimal\t\t\nINV-128\t216\t\tKasun\t\nINV-139\t650\t\t\t";
const input = "rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";
const button = "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50";
const labels: Record<Field,string> = {ROLL:"Roll Qty",AX:"AX user",D365:"D365 user",ASN:"ASN user"};

// Read table text only. Never render pasted HTML or evaluate pasted content.
function clipboardTable(html:string):string | null {
    if(!html || html.length>400_000) return null;
    const doc=new DOMParser().parseFromString(html,"text/html");
    const tables=Array.from(doc.querySelectorAll("table"));
    const table=tables.find(t=>Array.from(t.rows).some(r=>Array.from(r.cells).some(c=>/^(?:invoice\s*(no\.?|number)?|row labels)$/i.test(c.textContent?.trim()??""))));
    if(!table) return null;
    return Array.from(table.rows).map(row=>Array.from(row.cells).map(cell=>{
        if(cell.colSpan!==1 || cell.rowSpan!==1) throw new Error("Copy a table without merged cells.");
        return (cell.textContent??"").replace(/\s+/g," ").trim();
    }).join("\t")).join("\n");
}

export default function UpdateForm({ rollOnly = false }: { rollOnly?: boolean }) {
    const sample = rollOnly ? "Row Labels\tSum of TYPE_QC\nINV-112\t20\nINV-128\t5" : example;
    const columns = rollOnly ? (["ROLL"] as const) : FIELDS;
    const [source,setSource]=useState("");
    const [target,setTarget]=useState<""|Exclude<Field,"ROLL">>("");
    const [rows,setRows]=useState<Review[]>([]);
    const [error,setError]=useState("");
    const [notice,setNotice]=useState("");
    const [needsPreview,setNeedsPreview]=useState(false);
    const [savedIds,setSavedIds]=useState<string[]>([]);
    const [pending,startTransition]=useTransition();
    const lock=useRef(false);
    const reviewRef=useRef<HTMLElement>(null);
    const actionable=rows.filter(r=>!r.error&&r.current&&changedFields(r).length>0&&!savedIds.includes(r.current.id));
    const selected=actionable.filter(r=>r.selected);
    const issues=rows.filter(r=>r.error).length;

    useEffect(()=>{
        if(!rows.length || notice) return;
        const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue="";};
        window.addEventListener("beforeunload",warn);
        return ()=>window.removeEventListener("beforeunload",warn);
    },[rows.length,notice]);

    function invalidate() {setRows([]);setError("");setNotice("");setNeedsPreview(false);setSavedIds([]);}
    function preview() {
        if(lock.current) return;
        lock.current=true;setError("");setNotice("");setRows([]);setSavedIds([]);
        startTransition(async()=>{
            try {
                const result=await previewUpdates(source,target,rollOnly);
                if(result.error) setError(result.error);
                if(result.rows) {setRows(result.rows);setNeedsPreview(false);requestAnimationFrame(()=>reviewRef.current?.focus());}
            } catch {setError("Could not load the preview. Check your connection and try again.");}
            finally {lock.current=false;}
        });
    }
    function apply() {
        if(lock.current || needsPreview || !selected.length) return;
        lock.current=true;setError("");setNotice("");
        const items=selected.map(row=>({id:row.current!.id,version:row.current!.version,changes:Object.fromEntries(changedFields(row).map(f=>[f,row.changes[f]])) as Changes}));
        startTransition(async()=>{
            try {
                const result=await applyUpdates(items);
                // Every save attempt consumes its preview. A re-preview reconciles any uncertain outcome.
                setNeedsPreview(true);
                if(result.error) setError(result.error);
                else {setSavedIds(items.map(i=>i.id));setNotice(`${result.count} invoice${result.count===1?"":"s"} updated. Changes are recorded in Activity log.`);}
            } catch {setNeedsPreview(true);setError("Connection interrupted. The save outcome is unknown. Preview again to check current values before making any further updates.");}
            finally {lock.current=false;}
        });
    }

    return <>
        <header className="flex flex-wrap items-start justify-between gap-3">
            <div><div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-primary"><FilePenLine size={16} aria-hidden="true"/>Update inbox</div>
                <h1 className="text-2xl font-semibold tracking-tight">{rollOnly ? "Bulk update Roll Qty" : "Existing invoices update"}</h1>
                <p className="mt-1 text-sm text-muted-foreground">Paste once. Review the differences. Update your existing records together.</p></div>
            <Link href={rollOnly ? "/dashboard/update-invoices" : "/dashboard"} className={`${input} hover:bg-muted`}>{rollOnly ? "Back to import batches" : "Back to invoices"}</Link>
        </header>
        <ol aria-label="Update steps" className="flex flex-wrap gap-6 text-sm text-muted-foreground"><li>1. Paste details</li><li>2. Review changes</li><li>3. Apply updates</li></ol>
        <section className="rounded-xl border border-border bg-card p-4 shadow-card sm:p-5" aria-labelledby="paste-title">
            <fieldset disabled={pending} className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3"><h2 id="paste-title" className="font-semibold">Paste invoice updates</h2>
                    <button type="button" className="text-sm font-medium text-primary underline disabled:opacity-50" onClick={()=>{invalidate();setSource(sample);}}>Load sample format</button></div>
                <p id="paste-help" className="text-xs leading-5 text-muted-foreground">{rollOnly ? "Copy both Excel columns, including Row Labels and Sum of TYPE_QC. Invoice and Roll Qty headings also work. Grand Total and (blank) rows are skipped. Up to 100 invoices per batch." : "Copy an Excel/email table with headings: Invoice, Roll Qty, AX User, D365 User, ASN User. Include only the columns you need. Blank cells keep existing values. Up to 100 invoices per batch."}</p>
                <label htmlFor="update-paste" className="sr-only">Invoice updates</label>
                <textarea id="update-paste" aria-describedby="paste-help" className={`${input} min-h-44 w-full font-mono text-xs leading-6`} spellCheck={false} maxLength={MAX_TEXT} value={source} placeholder={sample} onChange={e=>{invalidate();setSource(e.target.value);}} onPaste={e=>{
                    if (rollOnly && e.clipboardData.getData("text/plain")) return;
                    try {const table=clipboardTable(e.clipboardData.getData("text/html"));if(table){e.preventDefault();if(table.length>MAX_TEXT) throw new Error("Paste a smaller table (up to 100,000 characters).");invalidate();setSource(table);}}
                    catch(err){e.preventDefault();setError(err instanceof Error?err.message:"Unable to read table.");}
                }}/>
                <div className="flex flex-wrap items-end justify-between gap-4">
                    {!rollOnly && <div><label htmlFor="assignment-field" className="mb-1 block text-xs font-medium">When a row only says “User” or a name, assign it to</label>
                        <select id="assignment-field" className={`${input} min-w-60`} value={target} onChange={e=>{invalidate();setTarget(e.target.value as typeof target);}}><option value="">Choose assignment field</option><option value="AX">AX user</option><option value="D365">D365 user</option><option value="ASN">ASN user</option></select>
                        <p className="mt-1 text-xs text-muted-foreground">Also accepts: INV-112 Nimal rolls 488</p></div>}
                    <button type="button" className={button} onClick={preview} disabled={!source.trim()||pending}><ClipboardPaste size={16} aria-hidden="true"/>{pending?"Working…":needsPreview?"Preview latest values":"Preview changes"}</button>
                </div>
            </fieldset>
        </section>
        {error&&<div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">{error}</div>}
        {notice&&<div role="status" className="flex items-center gap-2 rounded-lg border border-success/30 bg-success/5 p-4 text-sm text-success"><CheckCircle2 size={18} aria-hidden="true"/>{notice}<Link className="ml-auto underline" href="/dashboard/activity">View activity</Link></div>}
        {rows.length>0&&<section ref={reviewRef} tabIndex={-1} aria-labelledby="review-title" className="overflow-hidden rounded-xl border border-border bg-card shadow-card outline-none">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4"><div><h2 id="review-title" className="font-semibold">Review changes</h2><p className="mt-1 text-xs text-muted-foreground">{selected.length} selected · {issues} need correction · {rows.filter(r=>!r.error&&!changedFields(r).length).length} unchanged</p></div><span className="text-xs text-muted-foreground">Current <ArrowRight className="inline size-3" aria-hidden="true"/> New</span></div>
            <div className="overflow-x-auto"><table className={rollOnly ? "w-full min-w-[420px] text-left text-[11px] leading-4" : "w-full min-w-[960px] text-left text-[11px] leading-4"}><caption className="sr-only">Existing invoice changes. Blank fields are kept unchanged.</caption>
                <thead className="bg-muted text-muted-foreground"><tr><th className="p-3"><input type="checkbox" aria-label="Select all valid changes" disabled={pending||needsPreview||!actionable.length} checked={actionable.length>0&&selected.length===actionable.length} onChange={e=>setRows(rs=>rs.map(r=>({...r,selected:e.target.checked&&!r.error&&!!r.current&&changedFields(r).length>0})))}/></th><th className="p-3">Invoice / Supplier</th>{columns.map(f=><th key={f} className="p-3">{labels[f]}</th>)}<th className="p-3">Review</th></tr></thead>
                <tbody>{rows.map(row=>{
                    const fields=changedFields(row);const saved=!!row.current&&savedIds.includes(row.current.id);
                    return <tr key={row.line} className="border-t border-border align-top hover:bg-muted/40"><td className="p-3"><input aria-label={`Select ${row.invoice||`row ${row.line}`}`} type="checkbox" checked={row.selected&&!saved} disabled={pending||needsPreview||!!row.error||!fields.length||saved} onChange={e=>setRows(rs=>rs.map(r=>r.line===row.line?{...r,selected:e.target.checked}:r))}/></td>
                        <th scope="row" className="p-3 font-medium">{row.current?<Link href={`/dashboard/invoices/${row.current.id}`} className="text-primary underline">{row.invoice}</Link>:row.invoice||"Invalid row"}<span className="mt-1 block text-[10px] font-normal text-muted-foreground">{row.current?.supplier??`Source line ${row.line}`}</span></th>
                        {columns.map(f=><td key={f} className="max-w-44 break-words p-3">{row.changes[f]===undefined?<span className="text-muted-foreground">Keep existing</span>:<><span className="text-muted-foreground">{row.current?(row.current.values[f]??(f==="ROLL"?"—":"Unassigned")):"Not matched"}</span>{fields.includes(f)?<><span className="mx-1">→</span><strong className="text-primary">{row.changes[f]}</strong></>:<span className="ml-1 text-muted-foreground">(unchanged)</span>}</>}</td>)}
                        <td className={`max-w-60 p-3 ${row.error?"text-destructive":saved?"text-success":"text-muted-foreground"}`}>{saved?"Saved":row.error||(!fields.length?"No changes":needsPreview?"Preview again before saving":"Ready")}</td></tr>;
                })}</tbody></table></div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border p-4"><p className="max-w-2xl text-xs text-muted-foreground">Correct blocked rows in the paste box, then preview again. Selected updates save together; a conflict stops the entire batch. Other invoice details stay unchanged.</p><button type="button" onClick={apply} className={button} disabled={pending||needsPreview||!selected.length}>{pending?"Working…":`Apply ${selected.length} updates`}</button></div>
        </section>}
    </>;
}
