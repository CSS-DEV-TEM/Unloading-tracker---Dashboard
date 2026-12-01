import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import BatchCards from "./batch-cards";
import { listBatches } from "./batch-actions";

async function Content() {
    await connection();
    const client=await createClient();
    const {data:{user}}=await client.auth.getUser();
    if(!user) redirect("/login");
    const {data,error}=await client.from("profiles").select("role,is_active").eq("id",user.id).maybeSingle();
    if(error || !data?.is_active || !["ADMIN","USER"].includes(data.role)) redirect("/dashboard");
    const batches = await listBatches();
    return <main className="mx-auto max-w-[1600px] space-y-5 px-4 py-5 sm:px-6"><BatchCards initial={batches.data} initialError={batches.error} /></main>;
}

export default function ExistingInvoiceUpdatesPage() {
    return <Suspense fallback={<p className="p-10" role="status">Loading invoice updates…</p>}><Content /></Suspense>;
}
