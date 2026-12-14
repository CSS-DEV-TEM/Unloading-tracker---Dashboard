import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const source=readFileSync(new URL("./parser.ts",import.meta.url),"utf8");
const output=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const {parseUpdates,matchUpdates,changedFields,validateChanges}=await import(`data:text/javascript;base64,${Buffer.from(output).toString("base64")}`);
const invoice={id:"one",invoice_number:"INV-001",supplier:"Example",version:3,values:{ROLL:"120",AX:"Amal",ASN:null}};

test("Excel pivot paste preserves invoice spaces and excludes summary rows", () => {
    const rows = parseUpdates("Row Labels\tSum of TYPE_QC\r\n26DEC ACME 001\t20\r\n26DEC ACME 002\t0\r\n(blank)\t\r\nGrand Total\t20", "", true);
    assert.deepEqual(rows.map(row => [row.invoice, row.changes.ROLL, row.error]), [
        ["26DEC ACME 001", "20", ""],
        ["26DEC ACME 002", "0", ""],
    ]);
});

test("roll-only paste rejects unrelated columns and reports blank quantities", () => {
    assert.throws(() => parseUpdates("Invoice\tASN User\nINV-001\tNimal", "", true), /both columns/);
    assert.equal(parseUpdates("Invoice\tRoll Qty\nINV-001\t", "", true)[0].error, "No updates supplied.");
});

test("TSV retains invoice formatting and blank fields mean no change",()=>{
    const rows=parseUpdates("Invoice\tRoll Qty\tAX User\tASN User\nINV-001\t0\t\tNimal");
    assert.deepEqual(rows[0].changes,{ROLL:"0",ASN:"Nimal"});
    assert.equal(rows[0].invoice,"INV-001");
});
test("message lines require an explicit target only when a user is supplied",()=>{
    assert.match(parseUpdates("INV-001 Nimal rolls 488")[0].error,/Choose/);
    assert.deepEqual(parseUpdates("INV-001 Nimal Bandara rolls 488","ASN")[0].changes,{ROLL:"488",ASN:"Nimal Bandara"});
    assert.deepEqual(parseUpdates("INV-001 rolls 650")[0].changes,{ROLL:"650"});
});
test("quoted CSV thousands separators and markdown tables are supported",()=>{
    assert.equal(parseUpdates('Invoice,Roll Qty\nINV-001,"1,234"')[0].changes.ROLL,"1234");
    assert.equal(parseUpdates("| Invoice | Roll Qty |\n|---|---|\n| INV-001 | 20 |")[0].changes.ROLL,"20");
});
test("negative, fractional, overflow and malformed quantities are rejected",()=>{
    for(const value of ["-1","1.2","2147483648","NaN","1e3","1,2","10 rolls"])
        assert.ok(parseUpdates(`Invoice\tRoll Qty\nINV-001\t${value}`)[0].error,value);
    assert.equal(parseUpdates("Invoice\tRoll Qty\nINV-001\t2147483647")[0].error,"");
});
test("duplicate normalized invoice numbers block every copy",()=>{
    const rows=parseUpdates("Invoice\tRoll Qty\nINV-001\t30\ninv-001\t40");
    assert.ok(rows.every(r=>r.error.includes("Duplicate")));
});
test("unknown and repeated headings, missing columns and too many rows fail safely",()=>{
    assert.throws(()=>parseUpdates("Invoice\tQty\nINV-001\t4"),/unique columns/);
    assert.throws(()=>parseUpdates("Invoice\tRoll Qty\tRolls\nINV-001\t4\t5"),/unique columns/);
    assert.ok(parseUpdates("Invoice\tRoll Qty\nINV-001\t4\textra")[0].error);
    assert.throws(()=>parseUpdates("Invoice\tRoll Qty\n"+Array.from({length:101},(_,i)=>`I${i}\t1`).join("\n")),/100/);
});
test("matching canonicalizes case but never fuzzy matches invoice or user",()=>{
    const rows=matchUpdates(parseUpdates("Invoice\tRoll Qty\tAX User\ninv-001\t125\tnimal"),[invoice],["Nimal"]);
    assert.equal(rows[0].selected,true);
    assert.equal(rows[0].changes.AX,"Nimal");
    assert.deepEqual(changedFields(rows[0]),["ROLL","AX"]);
    assert.match(matchUpdates(parseUpdates("INV-001 Nim rolls 4","AX"),[invoice],["Nimal"])[0].error,/not found/);
    assert.match(matchUpdates(parseUpdates("INV-01 rolls 4"),[invoice],[])[0].error,/not found/);
});
test("ambiguous users and inapplicable processing stages are blocked",()=>{
    assert.match(matchUpdates(parseUpdates("INV-001 Nimal rolls 4","AX"),[invoice],["Nimal","nimal"])[0].error,/Ambiguous/);
    assert.match(matchUpdates(parseUpdates("INV-001 Nimal rolls 4","D365"),[invoice],["Nimal"])[0].error,/does not belong/);
});
test("unchanged rows are excluded, and ambiguous invoices never select",()=>{
    assert.equal(matchUpdates(parseUpdates("INV-001 rolls 120"),[invoice],[])[0].selected,false);
    assert.match(matchUpdates(parseUpdates("INV-001 rolls 4"),[invoice,invoice],[])[0].error,/Ambiguous/);
});
test("tampered changes and duplicate generic/explicit assignments are rejected",()=>{
    assert.ok(validateChanges({supplier:"Changed"}));
    assert.ok(validateChanges({ROLL:null}));
    assert.ok(validateChanges({AX:""}));
    assert.ok(parseUpdates("Invoice\tUser\tAX User\nINV-001\tNimal\tKasun","AX")[0].error);
});
