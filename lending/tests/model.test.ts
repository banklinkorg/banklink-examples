import { test } from "node:test";
import assert from "node:assert/strict";
import { analyse, applyAction, attachStatement, expenseNorm, groupKey, instalment, sampleStatement, seed, status, suggestCategory, type Applicant, type Transaction } from "../shared/model";
import { lastThreeMonths, normalise } from "../server/banklink";

const policy = { annualRateBps: 2400, monthlyFee: 6900 };
const tx = (id: string, date: string, description: string, rand: number, direction: "credit" | "debit", balance: number | null = null): Transaction => ({
  id, date, description, amount: rand * 100, direction, balance, category: suggestCategory(description, direction), source: "sample",
});
const applicant = (transactions: Transaction[], extra: Partial<Applicant> = {}): Applicant => ({
  id: "t", reference: "APP-T", name: "Test Person", employer: "", product: "Personal loan", amount: 1200000, termMonths: 12,
  declaredGrossIncome: 2000000, declaredExpenses: 500000, appliedAt: "2026-11-01", account: "FNB ··0001", request: null, transactions, decision: null, ...extra,
});

test("expense norms follow the 2015 NCA bands", () => {
  assert.equal(expenseNorm(50000), 50000);
  assert.equal(expenseNorm(80000), 80000);
  assert.equal(expenseNorm(2500000), 285538);
  assert.equal(expenseNorm(5000000), 490538);
  assert.equal(expenseNorm(10000000), 490538 + Math.round(0.0675 * 5000000));
});

test("instalments amortise in cents and include the fee", () => {
  assert.equal(instalment(1200000, 12, { annualRateBps: 0, monthlyFee: 6900 }), 106900);
  assert.equal(instalment(2500000, 24, policy), 132178 + 6900);
});

test("category suggestions and grouping", () => {
  assert.equal(suggestCategory("SALARY ACME SEP", "credit"), "salary");
  assert.equal(suggestCategory("QUICKCASH LOAN ADVANCE", "credit"), "loan_in");
  assert.equal(suggestCategory("NORTHGATE HOME LOAN 7731 SEP", "debit"), "debt");
  assert.equal(suggestCategory("SPINWIN BETS", "debit"), "gambling");
  assert.equal(suggestCategory("UNPAID DEBIT ORDER FEE", "debit"), "fees");
  assert.equal(suggestCategory("CARD PURCHASE CHECKERS", "debit"), "living");
  assert.equal(groupKey("KESTREL VEHICLE FINANCE 0091 OCT"), groupKey("KESTREL VEHICLE FINANCE 0091 SEP"));
});

test("affordability: income, the higher of three expense bases, debt and headroom", () => {
  const rows = ["2026-08", "2026-09", "2026-10"].flatMap((m, i) => [
    tx(`s${i}`, `${m}-25`, "SALARY ACME", 20000, "credit"),
    tx(`t${i}`, `${m}-26`, "TRANSFER FROM SAVINGS", 9000, "credit"),
    tx(`r${i}`, `${m}-01`, "RENT", 6000, "debit"),
    tx(`d${i}`, `${m}-02`, "VEHICLE FINANCE 1", 3000, "debit"),
  ]);
  const r = analyse(applicant(rows), policy);
  assert.equal(r.income, 2000000);
  assert.equal(r.incomeBasis, "average");
  assert.equal(r.livingDetected, 600000);
  assert.equal(r.livingBasis, "statement");
  assert.equal(r.debt, 300000);
  assert.equal(r.discretionary, 2000000 - 600000 - 300000);
  assert.equal(r.headroom, r.discretionary - instalment(1200000, 12, policy));
  assert.equal(r.suggestion, "approve");
  const declared = analyse(applicant(rows, { declaredExpenses: 900000 }), policy);
  assert.equal(declared.livingBasis, "declared");
  assert.equal(declared.livingUsed, 900000);
});

test("variable income uses the lowest month and refers", () => {
  const rows = [["2026-08", 10000], ["2026-09", 16000], ["2026-10", 13000]].map(([m, v], i) => tx(`p${i}`, `${m}-10`, "DRIVER PAYOUT", v as number, "credit"));
  const r = analyse(applicant(rows), policy);
  assert.equal(r.incomeBasis, "lowest");
  assert.equal(r.incomeUsed, 1000000);
  assert.ok(r.flags.some((f) => f.id === "variance"));
  assert.equal(r.suggestion, "refer");
});

test("risk signals: unpaid debit orders, gambling, new credit, overdraft and unaffordable", () => {
  const r = analyse(applicant([
    tx("a", "2026-10-25", "SALARY ACME", 10000, "credit", 500),
    tx("b", "2026-10-04", "UNPAID DEBIT ORDER FEE", 150, "debit", -100),
    tx("c", "2026-10-05", "UNPAID DEBIT ORDER FEE", 150, "debit", -250),
    tx("d", "2026-10-06", "SPINWIN BETS", 2000, "debit", 100),
    tx("e", "2026-10-07", "QUICKCASH LOAN ADVANCE", 3000, "credit", 3100),
    tx("f", "2026-10-01", "HOME LOAN", 9000, "debit", 200),
  ]), policy);
  const ids = Object.fromEntries(r.flags.map((f) => [f.id, f.level]));
  assert.equal(ids.unpaid, "risk");
  assert.equal(ids.gambling, "risk");
  assert.equal(ids.credit, "watch");
  assert.equal(ids.overdrawn, "watch");
  assert.equal(ids.headroom, "risk");
  assert.equal(r.suggestion, "decline");
});

test("sample applicants cover approve, refer, decline and awaiting", () => {
  const s = seed();
  const got = Object.fromEntries(s.applicants.map((a) => [a.id, analyse(a, s.policy).suggestion]));
  assert.deepEqual(got, { thandiwe: "approve", pieter: "refer", ayesha: "refer", sipho: "decline", lerato: "awaiting" });
  assert.equal(analyse({ ...s.applicants[4], transactions: sampleStatement("lerato") }, s.policy).suggestion, "approve");
  const a = s.applicants[0];
  assert.ok(a.transactions.every((t) => Number.isSafeInteger(t.amount) && t.amount > 0));
});

test("actions validate direction, require reasons and lock decided applications", () => {
  let s = seed();
  const credit = s.applicants[0].transactions.find((t) => t.direction === "credit")!;
  assert.throws(() => applyAction(s, { type: "categorise", applicantId: "thandiwe", ids: [credit.id], category: "debt" }), /direction/);
  s = applyAction(s, { type: "categorise", applicantId: "thandiwe", ids: [credit.id], category: "other_income" });
  assert.equal(s.applicants[0].transactions.find((t) => t.id === credit.id)!.category, "other_income");
  assert.throws(() => applyAction(s, { type: "decide", applicantId: "thandiwe", outcome: "decline", note: " " }), /reason/);
  assert.throws(() => applyAction(s, { type: "decide", applicantId: "lerato", outcome: "approve", note: "" }), /statements/);
  s = applyAction(s, { type: "decide", applicantId: "thandiwe", outcome: "approve", note: "" });
  assert.equal(status(s.applicants[0]), "approve");
  assert.throws(() => applyAction(s, { type: "categorise", applicantId: "thandiwe", ids: [credit.id], category: "salary" }), /Reopen/);
  s = applyAction(s, { type: "reopen", applicantId: "thandiwe" });
  assert.equal(status(s.applicants[0]), "review");
});

test("statements attach once and keep reviewer changes", () => {
  let s = seed();
  const rows = sampleStatement("lerato");
  s = attachStatement(s, "lerato", "FNB ··7712", rows).state;
  s = applyAction(s, { type: "categorise", applicantId: "lerato", ids: [rows[0].id], category: rows[0].direction === "credit" ? "other_income" : "fees" });
  const again = attachStatement(s, "lerato", "FNB ··7712", rows);
  assert.equal(again.added, 0);
  assert.equal(again.state.applicants[4].transactions[0].category, rows[0].direction === "credit" ? "other_income" : "fees");
});

test("BankLink rows normalise to cents and keep three months", () => {
  const t = normalise("acc", { id: "x", external_id: "e1", date: "2026-10-25T00:00:00Z", description: "SALARY ACME", amount: 31400.5, currency: "ZAR", direction: "credit", balance: -12.34 });
  assert.deepEqual([t.id, t.amount, t.balance, t.category], ["banklink:acc:e1", 3140050, -1234, "salary"]);
  assert.throws(() => normalise("acc", { id: "x", date: "2026-10-25", description: "X", amount: 0, currency: "ZAR", direction: "debit" }));
  const kept = lastThreeMonths(["2026-07-31", "2026-08-01", "2026-10-30"].map((d, i) => ({ ...t, id: String(i), date: d })));
  assert.deepEqual(kept.map((k) => k.date), ["2026-08-01", "2026-10-30"]);
});
test("dates are the bank's own day, not the UTC day before", () => {
  const row = { id: "x", external_id: "x", description: "RENT", amount: 9000, currency: "ZAR", direction: "debit" };
  const day = (date: string) => normalise("a", { ...row, date }).date;
  assert.equal(day("2026-10-31T22:00:00.000Z"), "2026-11-01"); // FNB and Nedbank: midnight on 1 November
  assert.equal(day("2026-10-31T23:50:00.000Z"), "2026-11-01"); // Capitec: 01:50 on 1 November
  assert.equal(day("2026-11-01T00:00:00.000Z"), "2026-11-01"); // Standard Bank
  assert.equal(day("2026-11-01"), "2026-11-01"); // a plain day
});
