"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { MAX_ROWS, matchUpdates, parseUpdates, validateChanges, type Changes, type Field, type Review, type Snapshot } from "./parser";

async function authorizedClient() {
    const client = await createClient();
    const {data: {user}} = await client.auth.getUser();
    if (!user) throw new Error("Your session expired. Sign in again.");
    const {data, error} = await client.from("profiles").select("role,is_active").eq("id",user.id).maybeSingle();
    if (error || !data?.is_active || !["ADMIN","USER"].includes(data.role)) throw new Error("Active dashboard access required.");
    return client;
}

function databaseMessage(code: string) {
    if (!code) return "The save outcome could not be confirmed. Preview again to check the current values before retrying.";
    if (["PGRST202", "42883"].includes(code)) return "The existing invoice updates database migration has not been installed yet. Ask your administrator to finish setup.";
    if (["40001", "40P01"].includes(code)) return "An invoice changed after preview. Nothing was saved. Preview again to review the latest values.";
    if (code === "42501") return "Your account no longer has active dashboard access.";
    if (code === "P0002") return "An invoice or processing stage is missing. Nothing was saved. Preview again.";
    return "The update could not be completed. Nothing was saved. Preview again and check the user names and quantities.";
}

export async function previewUpdates(text: string, target: "" | Exclude<Field, "ROLL">, rollOnly = false): Promise<{rows?: Review[]; error?: string}> {
    try {
        if (!["", "AX", "D365", "ASN"].includes(target)) throw new Error("Choose a valid assignment field.");
        const client = await authorizedClient();
        const drafts = parseUpdates(text,target,rollOnly);
        const numbers = [...new Set(drafts.filter(d=>!d.error).map(d=>d.invoice))];
        if (!numbers.length) return {rows:matchUpdates(drafts,[],[])};
        const {data,error} = await client.rpc("preview_existing_invoice_updates",{p_numbers:numbers});
        if (error) return {error:databaseMessage(error.code)};
        const result = data as {invoices:Snapshot[];names:string[]};
        return {rows:matchUpdates(drafts,result.invoices,result.names)};
    } catch (error) { return {error:error instanceof Error ? error.message : "Unable to preview updates."}; }
}

export async function applyUpdates(items: {id:string; version:number; changes:Changes}[]): Promise<{count?:number; error?:string}> {
    try {
        const client = await authorizedClient();
        if (!Array.isArray(items) || !items.length || items.length>MAX_ROWS) throw new Error("Select 1–100 updates.");
        const ids = new Set<string>();
        for (const item of items) {
            if (!item || typeof item.id!=="string" || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(item.id) ||
                !Number.isSafeInteger(item.version) || item.version<1 || item.version>2147483647 || ids.has(item.id.toLowerCase())) throw new Error("Invalid invoice reference. Preview again.");
            ids.add(item.id.toLowerCase());
            const issue=validateChanges(item.changes);
            if (issue) throw new Error(issue);
        }
        const {data,error}=await client.rpc("apply_existing_invoice_updates",{p_items:items});
        if(error) return {error:databaseMessage(error.code)};
        // A cache refresh failure must not turn a committed save into a retry.
        try {
            for(const path of ["/","/dashboard","/dashboard/activity","/dashboard/update-invoices"]) revalidatePath(path);
            revalidatePath("/dashboard/invoices/[id]","page");
            revalidatePath("/dashboard/invoices/[id]/details","page");
        } catch { /* The data is committed; normal navigation will read it. */ }
        return {count:Number(data)};
    } catch(error) { return {error:error instanceof Error ? error.message : "Unable to save. Preview again before retrying."}; }
}
