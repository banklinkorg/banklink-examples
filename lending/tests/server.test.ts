import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, type Config } from "../server/app";

const password = "test-password-at-least-16";
const origin = "http://localhost:3120";
const secret = "whsec_test_secret";
async function start(config: Partial<Config> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "lendscope-test-"));
  const made = createApp({ dbPath: join(dir, "test.sqlite"), password, origin, secure: false, ...config });
  const server = made.app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  let cookie = "";
  const call = (path: string, body?: unknown, requestOrigin = origin) =>
    fetch(base + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { origin: requestOrigin, "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const login = async () => {
    const r = await call("/api/login", { password });
    cookie = r.headers.get("set-cookie")!.split(";")[0];
    return r;
  };
  const stop = async () => {
    await new Promise<void>((r) => server.close(() => r()));
    made.db.close();
    rmSync(dir, { recursive: true, force: true });
  };
  return { ...made, base, call, login, stop, dir };
}

test("sign-in, CSRF, decisions and the sample request journey", async () => {
  const t = await start();
  try {
    assert.equal((await t.call("/api/state")).status, 401);
    assert.equal((await t.call("/api/login", { password }, "https://evil.example")).status, 403);
    assert.equal((await t.call("/api/login", { password: "wrong" })).status, 401);
    const login = await t.login();
    assert.equal(login.status, 200);
    assert.match(login.headers.get("set-cookie")!, /HttpOnly/);
    assert.match(login.headers.get("set-cookie")!, /SameSite=Strict/);
    const decide = { type: "decide", applicantId: "thandiwe", outcome: "approve", note: "" };
    assert.equal((await t.call("/api/actions", decide, "https://evil.example")).status, 403);
    assert.equal((await t.call("/api/actions", { ...decide, outcome: "maybe" })).status, 400);
    assert.equal((await t.call("/api/actions", { ...decide, outcome: "decline" })).status, 409);
    assert.equal((await t.call("/api/actions", decide)).status, 200);
    assert.equal((await t.call("/api/applicants/lerato/import", {})).status, 409);
    assert.equal((await t.call("/api/applicants/lerato/request", {})).status, 200);
    assert.equal((await t.call("/api/applicants/lerato/request", {})).status, 409);
    const imported = await (await t.call("/api/applicants/lerato/import", {})).json();
    assert.ok(imported.imported > 50);
    const state = await (await t.call("/api/state")).json();
    assert.equal(state.mode, "sample");
    assert.equal(state.applicants.find((a: { id: string }) => a.id === "thandiwe").decision.outcome, "approve");
    assert.equal(state.applicants.find((a: { id: string }) => a.id === "lerato").request.status, "completed");
    assert.ok(state.audit.some((e: { action: string }) => e.action === "APP-1042: approve"));
    assert.equal((await t.call("/webhooks/banklink", {})).status, 404);
    assert.equal((await t.call("/api/logout", {})).status, 200);
    assert.equal((await t.call("/api/state")).status, 401);
  } finally {
    await t.stop();
  }
});

test("signed access-request webhooks attach statements to the pending application", async () => {
  const t = await start({
    webhookSecret: secret,
    banklink: {
      createRequest: async () => ({ id: "ar_1", url: "https://link.banklink.co.za/r/ar_1", status: "pending", createdAt: "2026-11-20T08:00:00Z" }),
      importStatement: async () => { throw new Error("not used"); },
    },
  });
  const deliver = (event: object, key = secret) => {
    const body = JSON.stringify(event);
    const ts = Math.floor(Date.now() / 1000);
    const sig = createHmac("sha256", key).update(`${ts}.${body}`).digest("hex");
    return fetch(t.base + "/webhooks/banklink", { method: "POST", headers: { "content-type": "application/json", "banklink-signature": `t=${ts},v1=${sig}` }, body });
  };
  const event = {
    event: "access_request.completed", request_type: "access_request", access_request_id: "ar_1", reference: "APP-1046", account_number: "62001234567",
    transactions: [
      { id: "tx1", date: "2026-10-25", description: "SALARY UMHLANGA ACTUARIAL OCT", amount: 48200, currency: "ZAR", direction: "credit", balance: 50000 },
      { id: "tx2", date: "2026-10-01", description: "NORTHGATE HOME LOAN 1180 OCT", amount: 11800, currency: "ZAR", direction: "debit", balance: 1800 },
    ],
  };
  try {
    await t.login();
    assert.equal((await deliver(event)).status, 200);
    assert.equal(t.read().applicants[4].transactions.length, 0, "no pending request yet, so the event is ignored");
    assert.equal((await t.call("/api/applicants/lerato/request", {})).status, 200);
    assert.equal((await deliver(event, "wrong-secret")).status, 400);
    assert.equal((await (await deliver({ ...event, reference: "APP-1042" })).json()).ignored, true);
    assert.equal((await (await deliver({ ...event, access_request_id: undefined })).json()).ignored, true);
    assert.equal((await (await deliver({ ...event, access_request_id: "ar_other" })).json()).ignored, true);
    const ok = await deliver(event);
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).received, 2);
    const lerato = t.read().applicants[4];
    assert.equal(lerato.account, "Bank account ··4567");
    assert.equal(lerato.request?.status, "completed");
    assert.deepEqual(lerato.transactions.map((x) => [x.category, x.amount]), [["salary", 4820000], ["debt", 1180000]]);
    assert.equal(t.read().applicants[0].transactions.some((x) => x.source === "banklink"), false);
    const state = await (await t.call("/api/state")).json();
    assert.equal(state.mode, "sandbox");
  } finally {
    await t.stop();
  }
});

test("state persists across restarts", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lendscope-persist-"));
  const config = { dbPath: join(dir, "db.sqlite"), password, origin, secure: false };
  const first = createApp(config);
  first.db.prepare("UPDATE book SET data=json_set(data,'$.policy.monthlyFee',5000) WHERE id=1").run();
  first.db.close();
  const second = createApp(config);
  try {
    assert.equal(second.read().policy.monthlyFee, 5000);
  } finally {
    second.db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
