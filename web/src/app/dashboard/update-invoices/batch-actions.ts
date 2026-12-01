"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { ASSIGNMENT_FIELDS, type BatchDetail, type BatchPage, type BatchUsers } from "./batch-model";

const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
async function client() {
    const db = await createClient();
    const { data: { user } } = await db.auth.getUser();
    if (!user) throw new Error("Sign in again to use invoice batches.");
    const { data, error } = await db.from("profiles").select("is_active,role").eq("id", user.id).maybeSingle();
    if (error || !data?.is_active || !["ADMIN", "USER"].includes(data.role)) throw new Error("Active dashboard access required.");
    return db;
}
function message(code: string, saving = false) {
    if (["PGRST202", "42883", "42P01"].includes(code)) return "Email batch setup is required. Apply migration 202611300002_email_import_batches.sql.";
    if (["40001", "40P01"].includes(code)) return "This batch changed after review. Nothing was saved. Review the latest batch again.";
    if (code === "42501") return "Active dashboard access required.";
    return saving ? "Could not confirm the assignment. Review the latest batch before retrying." : "Unable to load batches. Try again.";
}

export async function listBatches(offset = 0): Promise<{ data?: BatchPage; error?: string }> {
    try {
        if (!Number.isSafeInteger(offset) || offset < 0) throw new Error("Invalid batch page.");
        const db = await client();
        const { data, error } = await db.rpc("list_email_import_batches", { p_offset: offset });
        return error ? { error: message(error.code) } : { data: data as BatchPage };
    } catch (error) { return { error: error instanceof Error ? error.message : "Unable to load batches." }; }
}

export async function readBatch(id: string): Promise<{ data?: BatchDetail; error?: string }> {
    try {
        if (typeof id !== "string" || !uuid.test(id)) throw new Error("Invalid batch.");
        const db = await client();
        const { data, error } = await db.rpc("read_email_import_batch", { p_batch_id: id });
        return error ? { error: message(error.code) } : { data: data as BatchDetail };
    } catch (error) { return { error: error instanceof Error ? error.message : "Unable to load batch." }; }
}

export async function assignBatch(id: string, users: BatchUsers, expected: { id: string; version: number }[]): Promise<{ count?: number; error?: string }> {
    try {
        if (typeof id !== "string" || !uuid.test(id)) throw new Error("Invalid batch.");
        if (!users || typeof users !== "object" || Array.isArray(users) || !Object.keys(users).length ||
            Object.entries(users).some(([key, value]) => !ASSIGNMENT_FIELDS.includes(key as typeof ASSIGNMENT_FIELDS[number]) ||
                typeof value !== "string" || !value.trim() || value.length > 150)) throw new Error("Choose at least one user.");
        if (!Array.isArray(expected) || !expected.length || expected.length > 5000 ||
            expected.some(row => !row || typeof row.id !== "string" || !uuid.test(row.id) || !Number.isSafeInteger(row.version) || row.version < 1) ||
            new Set(expected.map(row => row.id.toLowerCase())).size !== expected.length) throw new Error("Reload the batch before assigning users.");
        const db = await client();
        const cleanedUsers = Object.fromEntries(Object.entries(users).map(([field, name]) => [field, name.trim()]));
        const { data, error } = await db.rpc("assign_email_import_batch", { p_batch_id: id, p_users: cleanedUsers, p_expected: expected });
        if (error) return { error: message(error.code, true) };
        try {
            for (const path of ["/", "/dashboard", "/dashboard/update-invoices", "/dashboard/activity"]) revalidatePath(path);
            revalidatePath("/dashboard/invoices/[id]", "page");
        } catch { /* Assignment has committed. Never report cache failure as save failure. */ }
        return { count: Number(data) };
    } catch (error) { return { error: error instanceof Error ? error.message : "Assignment outcome unknown. Review again before retrying." }; }
}
