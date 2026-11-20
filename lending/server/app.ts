import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { DatabaseSync } from "node:sqlite";
import { randomBytes, createHash, scryptSync, timingSafeEqual } from "node:crypto";
import { constructWebhookEvent } from "@banklink/sdk";
import { z } from "zod";
import {
  applyAction,
  attachStatement,
  CATEGORIES,
  describeAction,
  openRequest,
  OUTCOMES,
  SAMPLE_ACCOUNTS,
  sampleStatement,
  seed,
  type AccessRequest,
  type Applicant,
  type State,
  type Transaction,
} from "../shared/model.js";
import { fromWebhook } from "./banklink.js";

export type StatementSource = {
  createRequest: (a: Applicant) => Promise<AccessRequest>;
  importStatement: (a: Applicant) => Promise<{ account: string; transactions: Transaction[] }>;
};
export type Config = {
  dbPath: string;
  password: string;
  origin: string;
  secure: boolean;
  /** BankLink test-key wiring. Without it the app runs on fictional sample statements. */
  banklink?: StatementSource;
  /** Org webhook signing secret. Enables POST /webhooks/banklink. */
  webhookSecret?: string;
};
const id = z.string().min(1).max(100);
const actionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("categorise"), applicantId: id, ids: z.array(z.string().min(1).max(500)).min(1).max(500), category: z.enum(Object.keys(CATEGORIES) as [keyof typeof CATEGORIES, ...(keyof typeof CATEGORIES)[]]) }),
  z.object({ type: z.literal("decide"), applicantId: id, outcome: z.enum(Object.keys(OUTCOMES) as ["approve", "refer", "decline"]), note: z.string().max(1000) }),
  z.object({ type: z.literal("reopen"), applicantId: id }),
]);
const hash = (s: string) => createHash("sha256").update(s).digest("hex");

/** Fictional statements for sample mode, so the full journey works without an API key. */
const sampleSource: StatementSource = {
  async createRequest(a) {
    return { id: `sample-${randomBytes(6).toString("hex")}`, url: "", status: "pending", createdAt: new Date().toISOString() };
  },
  async importStatement(a) {
    const transactions = sampleStatement(a.id);
    if (!transactions.length) throw new Error("No sample statement exists for this applicant.");
    return { account: SAMPLE_ACCOUNTS[a.id] ?? "Sample account", transactions };
  },
};

export function createApp(config: Config) {
  if (config.password.length < 16) throw new Error("The app password must have at least 16 characters.");
  const source = config.banklink ?? sampleSource;
  const app = express();
  app.disable("x-powered-by");
  const db = new DatabaseSync(config.dbPath);
  db.exec(
    "PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS book(id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, expires INTEGER NOT NULL)",
  );
  db.prepare("INSERT OR IGNORE INTO book(id,data) VALUES(1,?)").run(JSON.stringify(seed()));
  const salt = randomBytes(32);
  const passwordHash = scryptSync(config.password, salt, 64);
  const read = () => JSON.parse((db.prepare("SELECT data FROM book WHERE id=1").get() as { data: string }).data) as State;
  const save = (s: State, action: string) => {
    s.audit = [...s.audit, { date: new Date().toISOString(), action }].slice(-1000);
    db.prepare("UPDATE book SET data=? WHERE id=1").run(JSON.stringify(s));
  };
  app.use(
    helmet({
      strictTransportSecurity: config.secure ? undefined : false,
      contentSecurityPolicy: {
        directives: {
          "script-src": ["'self'"],
          "style-src": ["'self'", "'unsafe-inline'"],
          "upgrade-insecure-requests": config.secure ? [] : null,
        },
      },
    }),
  );
  app.get("/healthz", (_req, res) => res.json({ status: "ok" }));

  // Signed BankLink deliveries. Registered before the JSON parser: the signature covers the raw body.
  if (config.webhookSecret) {
    const secret = config.webhookSecret;
    app.post("/webhooks/banklink", rateLimit({ windowMs: 60000, limit: 60 }), express.raw({ type: "application/json", limit: "5mb" }), (req, res) => {
      let event;
      try {
        event = constructWebhookEvent(req.body as Buffer, req.get("banklink-signature"), secret);
      } catch {
        res.status(400).json({ error: "Invalid signature." });
        return;
      }
      if (event.event !== "access_request.completed") {
        res.json({ ignored: true });
        return;
      }
      const s = read();
      // Bind deliveries to the exact pending request; a reference alone is not enough.
      const a = event.access_request_id ? s.applicants.find((x) => x.request?.status === "pending" && x.request.id === event.access_request_id && (!event.reference || x.reference === event.reference)) : undefined;
      if (!a) {
        res.json({ ignored: true });
        return;
      }
      try {
        const statement = fromWebhook(event);
        const { state, added } = attachStatement(s, a.id, statement.account, statement.transactions);
        save(state, `${a.reference}: received ${added} transactions by webhook`);
        res.json({ received: added });
      } catch {
        res.status(422).json({ error: "Webhook transactions could not be read." });
      }
    });
  }

  app.use(express.json({ limit: "64kb" }));
  app.use("/api", (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  // Explicit same-origin checks protect state changes, including login, from CSRF.
  app.use("/api", (req, res, next) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.get("origin") !== config.origin) {
      res.status(403).json({ error: "Open this application from its configured origin." });
      return;
    }
    next();
  });
  const sessionId = (req: express.Request) => {
    const raw = req
      .get("cookie")
      ?.split(";")
      .map((c) => c.trim())
      .find((c) => c.startsWith("lendscope_session="))
      ?.slice("lendscope_session=".length);
    return raw && /^[a-f0-9]{64}$/.test(raw) ? hash(raw) : "";
  };
  const cookie = { httpOnly: true, secure: config.secure, sameSite: "strict" as const, path: "/" };
  app.post(
    "/api/login",
    rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: "draft-8", legacyHeaders: false, message: { error: "Too many attempts. Try again in 15 minutes." } }),
    (req, res) => {
      const input = z.object({ password: z.string().max(256) }).safeParse(req.body);
      if (!input.success || !timingSafeEqual(scryptSync(input.data.password, salt, 64), passwordHash)) {
        res.status(401).json({ error: "That password was not recognised." });
        return;
      }
      const token = randomBytes(32).toString("hex");
      db.prepare("DELETE FROM sessions WHERE expires < ? OR hash=?").run(Date.now(), sessionId(req));
      db.prepare("INSERT INTO sessions(hash,expires) VALUES(?,?)").run(hash(token), Date.now() + 8 * 60 * 60 * 1000);
      res.cookie("lendscope_session", token, { ...cookie, maxAge: 8 * 60 * 60 * 1000 });
      res.json({ ok: true });
    },
  );
  app.use("/api", (req, res, next) => {
    const session = db.prepare("SELECT expires FROM sessions WHERE hash=?").get(sessionId(req)) as { expires: number } | undefined;
    if (!session || session.expires < Date.now()) {
      res.status(401).json({ error: "Sign in to continue." });
      return;
    }
    next();
  });
  app.post("/api/logout", (req, res) => {
    db.prepare("DELETE FROM sessions WHERE hash=?").run(sessionId(req));
    res.clearCookie("lendscope_session", cookie);
    res.json({ ok: true });
  });
  app.get("/api/state", (_req, res) => res.json({ ...read(), mode: config.banklink ? "sandbox" : "sample" }));
  app.post("/api/actions", (req, res) => {
    const parsed = actionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "That change is not valid." });
      return;
    }
    try {
      const before = read();
      save(applyAction(before, parsed.data), describeAction(before, parsed.data));
      res.json({ ok: true });
    } catch (e) {
      res.status(409).json({ error: e instanceof Error ? e.message : "Unable to save." });
    }
  });
  const banklinkLimit = rateLimit({ windowMs: 60000, limit: 6, message: { error: "Wait a minute before trying again." } });
  const busy = new Set<string>();
  const withApplicant = (handler: (a: Applicant, res: express.Response) => Promise<void>) => async (req: express.Request, res: express.Response) => {
    const a = read().applicants.find((x) => x.id === req.params.id);
    if (!a) {
      res.status(404).json({ error: "Application not found." });
      return;
    }
    if (busy.has(a.id)) {
      res.status(409).json({ error: "BankLink is already working on this application." });
      return;
    }
    busy.add(a.id);
    try {
      await handler(a, res);
    } finally {
      busy.delete(a.id);
    }
  };
  app.post("/api/applicants/:id/request", banklinkLimit, withApplicant(async (a, res) => {
    if (a.transactions.length || a.request?.status === "pending") {
      res.status(409).json({ error: "This application already has a request or statement." });
      return;
    }
    try {
      const request = await source.createRequest(a);
      save(openRequest(read(), a.id, request), `${a.reference}: access request sent`);
      res.json({ ok: true });
    } catch {
      res.status(502).json({ error: "The access request could not be created. Check the server test key and try again." });
    }
  }));
  app.post("/api/applicants/:id/import", banklinkLimit, withApplicant(async (a, res) => {
    if (a.request?.status !== "pending") {
      res.status(409).json({ error: "Send an access request first." });
      return;
    }
    try {
      const statement = await source.importStatement(a);
      const { state, added } = attachStatement(read(), a.id, statement.account, statement.transactions);
      save(state, `${a.reference}: imported ${added} transactions`);
      res.json({ imported: added });
    } catch {
      res.status(502).json({ error: "The statement import failed. Check the server test key and its link, accounts:read and accounts:sync scopes." });
    }
  }));
  app.use("/api", (_req, res) => res.status(404).json({ error: "API route not found." }));
  const errors: ErrorRequestHandler = (err, _req, res, _next) => {
    res.status(err?.type === "entity.parse.failed" || err?.type === "entity.too.large" ? 400 : 500).json({ error: "Request could not be processed." });
  };
  app.use(errors);
  return { app, db, read };
}
