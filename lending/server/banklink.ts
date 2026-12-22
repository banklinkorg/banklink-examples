import { Banklink, type WebhookEvent } from "@banklink/sdk";
import { z } from "zod";
import { suggestCategory, type AccessRequest, type Applicant, type Transaction } from "../shared/model.js";

const row = z.object({
  id: z.string().min(1),
  external_id: z.string().min(1).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}/),
  description: z.string().max(2000),
  amount: z.number().finite(),
  currency: z.literal("ZAR"),
  direction: z.enum(["debit", "credit"]),
  balance: z.number().finite().nullable().optional(),
});
const cents = (rand: number) => Math.round(rand * 100);

/** The bank's day. BankLink can send a UTC timestamp, and South Africa is two hours ahead all year. */
export const bankDay = (date: string) =>
  date.length === 10 ? date : new Date(Date.parse(date) + 2 * 60 * 60 * 1000).toISOString().slice(0, 10);

/** Converts a BankLink transaction to integer cents with a suggested category the reviewer can change. */
export function normalise(prefix: string, input: unknown): Transaction {
  const t = row.parse(input);
  const amount = Math.abs(cents(t.amount));
  const date = bankDay(t.date);
  z.string().date().parse(date);
  if (!Number.isSafeInteger(amount) || amount === 0) throw new Error("Unsupported transaction amount.");
  return {
    id: `banklink:${prefix}:${t.external_id ?? t.id}`,
    date,
    description: t.description,
    amount,
    direction: t.direction,
    balance: t.balance === null || t.balance === undefined ? null : cents(t.balance),
    category: suggestCategory(t.description, t.direction),
    source: "banklink",
  };
}

/** Keeps the three most recent calendar months, the period an affordability review uses. */
export function lastThreeMonths(rows: Transaction[]) {
  const latest = rows.reduce((m, t) => (t.date > m ? t.date : m), "");
  if (!latest) return rows;
  const [y, m] = latest.slice(0, 7).split("-").map(Number);
  const from = new Date(Date.UTC(y, m - 3, 1)).toISOString().slice(0, 10);
  return rows.filter((t) => t.date >= from);
}

export const accountLabel = (bank: string, accountNumber?: string | null, fallback = "") =>
  `${bank} ··${(accountNumber ?? fallback).slice(-4) || "····"}`;

export function fromWebhook(event: WebhookEvent) {
  const prefix = event.access_request_id ?? event.reference ?? "webhook";
  return {
    account: accountLabel("Bank account", event.account_number, prefix),
    transactions: lastThreeMonths(event.transactions.map((t) => normalise(prefix, t))),
  };
}

const ninetyDaysAgo = () => new Date(Date.now() - 92 * 86400000).toISOString().slice(0, 10);

/**
 * Sandbox wiring for the v1 test-key API.
 * - createRequest makes a real sandbox access request: open its URL to walk the customer journey.
 * - importStatement links a synthetic account and imports its transactions. Sandbox hosted
 *   requests simulate their webhook deliveries, so this stands in for the webhook locally.
 */
export function sandbox(key: string, publicUrl?: string) {
  if (!key.startsWith("sk_test_")) throw new Error("Only BankLink test keys are accepted.");
  const client = new Banklink({ apiKey: key, timeout: 20000 });
  return {
    async createRequest(a: Applicant): Promise<AccessRequest> {
      const request = await client.requests.createAccess({
        reference: a.reference,
        name: a.name,
        returnOptions: { dateFrom: ninetyDaysAgo() },
        destinations: [{ type: "webhook", url: `${publicUrl ?? "https://lendscope.example"}/webhooks/banklink` }],
      });
      return { id: request.id, url: request.url, status: "pending", createdAt: request.created_at };
    },
    async importStatement(a: Applicant) {
      const nickname = `Lendscope ${a.reference}`;
      let account = (await client.accounts.list()).data.find((x) => x.nickname === nickname);
      if (!account) {
        const linked = await client.link.create({ bankId: "fnb", nickname, credentials: { username: "lendscope-demo", password: "sandbox-demo" } });
        if (linked.type !== "success") throw new Error("Sandbox account setup did not complete.");
        account = (await client.accounts.list()).data.find((x) => x.nickname === nickname);
        if (!account) throw new Error("Sandbox account not found after linking.");
      }
      await client.accounts.sync(account.id);
      const rows: Transaction[] = [];
      for await (const t of client.transactions.listAutoPaginate(account.id, { limit: 100 })) {
        if (rows.length >= 5000) throw new Error("Import limit reached.");
        rows.push(normalise(account.id, t));
      }
      return { account: accountLabel(account.bank.toUpperCase() === "FNB" ? "FNB" : account.bank, account.account_number, account.id), transactions: lastThreeMonths(rows) };
    },
  };
}
