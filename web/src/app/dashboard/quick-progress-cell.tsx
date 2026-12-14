"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { invoiceQuickProgress } from "@/app/dashboard/quick-progress-actions";
import type { Progress } from "@/app/dashboard/quick-progress-actions";

export default function QuickProgressCell({ invoiceId, invoiceNumber, initial, compact = false, disabled = false }: {
    invoiceId: string; invoiceNumber: string; initial: Progress; compact?: boolean; disabled?: boolean;
}) {
    const router = useRouter();
    const lock = useRef(false);
    const [busy, setBusy] = useState(false);
    const [data, setData] = useState<Progress | null>(initial);
    const [error, setError] = useState('');
    const [saved, setSaved] = useState(false);

    async function load() {
        if (lock.current) return;
        lock.current = true; setBusy(true); setError(''); setSaved(false);
        setData(null);
        try {
            const result = await invoiceQuickProgress(invoiceId);
            if (!result.data || result.error) setError(result.error || 'Unable to load progress.');
            else setData(result.data);
        } catch { setError('Connection interrupted. Reload ticks to get the current values.'); }
        finally { lock.current = false; setBusy(false); }
    }

    async function update(field: 'AX' | 'D365' | 'ASN', checked: boolean) {
        if (disabled || lock.current || !data || error) return;
        lock.current = true; setBusy(true); setSaved(false);
        const previous = data;
        setData(field === 'ASN' ? { ...data, asn_shared: checked } : {
            ...data, stages: data.stages.map(stage => stage.system_name === field ? { ...stage, is_done: checked } : stage),
        });
        try {
            const result = await invoiceQuickProgress(invoiceId, { field, checked, version: previous.version });
            if (result.error || !result.data) {
                setData(previous); setError(result.error || 'Reload ticks to confirm the saved state.');
            } else {
                setData(result.data); setSaved(true); router.refresh();
            }
        } catch {
            setData(previous);
            setError('Save confirmation was not received. Reload ticks before changing anything else.');
        } finally { lock.current = false; setBusy(false); }
    }

    return <div role="group" aria-label={`Progress for ${invoiceNumber}`} aria-busy={busy}
        className={`flex flex-col items-start gap-0.5 ${compact ? "min-w-0 [overflow-wrap:anywhere]" : "min-w-36"}`}>
        {data && <>
            {data.stages.map(stage => <label key={stage.system_name} className={`inline-flex cursor-pointer items-center ${compact ? "min-h-7 gap-1.5 text-[11px]" : "min-h-8 gap-2 text-sm"}`}>
                <input type="checkbox" checked={stage.is_done} disabled={disabled || busy || !!error}
                    onChange={event => void update(stage.system_name, event.target.checked)}
                    className="size-4 shrink-0 accent-blue-700 disabled:cursor-wait" />
                {stage.system_name} Done
            </label>)}
            <label className={`inline-flex cursor-pointer items-center ${compact ? "min-h-7 gap-1.5 text-[11px]" : "min-h-8 gap-2 text-sm"}`}>
                <input type="checkbox" checked={data.asn_shared} disabled={disabled || busy || !!error}
                    onChange={event => void update('ASN', event.target.checked)} className="size-4 shrink-0 accent-blue-700 disabled:cursor-wait" />
                ASN Share
            </label>
        </>}
        <span role="status" aria-live="polite" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            {busy ? <><Loader2 aria-hidden="true" className="size-3.5 animate-spin" />{data ? 'Saving…' : 'Loading…'}</> : saved ? 'Saved ✓' : ''}
        </span>
        {error && <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-red-700 dark:text-red-300">
            {error}<button type="button" disabled={disabled || busy} onClick={() => void load()} className="min-h-8 rounded border border-current px-2 font-medium">Reload ticks</button>
        </div>}
    </div>;
}
