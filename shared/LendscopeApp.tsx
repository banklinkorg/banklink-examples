import { useMemo, useState, type FormEvent } from "react";
import {
  TriangleAlert,
  Check,
  CircleAlert,
  CircleCheck,
  Clock3,
  Copy,
  FileSearch,
  Landmark,
  LogOut,
  RotateCcw,
  Search,
  Send,
} from "lucide-react";
import {
  analyse,
  CATEGORIES,
  money,
  OUTCOMES,
  status,
  type Action,
  type Analysis,
  type Applicant,
  type Category,
  type Group,
  type Outcome,
  type State,
  type Status,
} from "./model";
import "./lendscope.css";

export type LendscopeProps = {
  state: State;
  dispatch: (action: Action) => Promise<void>;
  /** Sends (or, in sample mode, simulates) a one-off access request. */
  requestStatement: (applicantId: string) => Promise<void>;
  /** Fills a pending request: the website preview plays the customer, the standalone app imports from the sandbox. */
  completeRequest?: (applicantId: string) => Promise<void>;
  completeLabel?: (firstName: string) => string;
  reset?: () => void;
  signOut?: () => void;
};
const STATUS: Record<Status, string> = {
  awaiting: "Needs statements",
  requested: "Request sent",
  review: "Ready to review",
  approve: "Approved",
  refer: "Referred",
  decline: "Declined",
};
const TABS = ["Affordability", "Income", "Commitments", "Statement", "Decision"] as const;
type Tab = (typeof TABS)[number];
const date = (iso: string, withYear = true) =>
  new Date(iso.slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-ZA", { day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC" });
const monthName = (month: string) => new Date(month + "-01T12:00:00Z").toLocaleDateString("en-ZA", { month: "long", timeZone: "UTC" });
const BASIS = { statement: "From statements", declared: "As declared", norm: "Expense norm" } as const;

export function LendscopeApp({ state, dispatch, requestStatement, completeRequest, completeLabel, reset, signOut }: LendscopeProps) {
  const [selected, setSelected] = useState(state.applicants[0]?.id ?? "");
  const [tab, setTab] = useState<Tab>("Affordability");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const applicant = state.applicants.find((a) => a.id === selected) ?? state.applicants[0];
  const result = useMemo(() => (applicant ? analyse(applicant, state.policy) : null), [applicant, state.policy]);
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }
  const counts = state.applicants.reduce<Record<string, number>>((n, a) => ({ ...n, [status(a)]: (n[status(a)] ?? 0) + 1 }), {});
  return (
    <div className="ls">
      <aside className="ls-side">
        <div className="ls-brand"><span className="ls-mark" aria-hidden="true"><Landmark size={17} /></span>lendscope.</div>
        <p className="ls-side-label">Applications <span>{counts.review ?? 0} to review</span></p>
        <nav className="ls-queue" aria-label="Loan applications">
          {state.applicants.map((a) => {
            const st = status(a);
            return (
              <button key={a.id} type="button" aria-current={a.id === applicant?.id ? "true" : undefined} onClick={() => { setSelected(a.id); setTab("Affordability"); setError(""); }}>
                <span className="ls-queue-top"><strong>{a.name}</strong><span className="ls-amount">{money(a.amount)}</span></span>
                <span className="ls-queue-bottom"><span>{a.reference} · {a.termMonths} mo</span><span className={`ls-chip is-${st}`}>{STATUS[st]}</span></span>
              </button>
            );
          })}
        </nav>
        <div className="ls-side-foot">
          <p>{state.mode === "sandbox" ? "Sandbox statements" : "Fictional sample applicants"}</p>
          <div>
            {reset && <button type="button" onClick={reset}><RotateCcw size={14} aria-hidden="true" />Reset</button>}
            {signOut && <button type="button" onClick={signOut}><LogOut size={14} aria-hidden="true" />Sign out</button>}
          </div>
        </div>
      </aside>
      {applicant && result && (
        <main className="ls-main">
          <header className="ls-head">
            <div>
              <p className="ls-crumb">Applications <span>/</span> {applicant.reference}</p>
              <h1>{applicant.name}</h1>
              <p className="ls-sub">{applicant.product} · <strong>{money(applicant.amount)}</strong> over {applicant.termMonths} months · {applicant.employer} · applied {date(applicant.appliedAt)}</p>
            </div>
            {result.suggestion !== "awaiting" && (
              <div className={`ls-suggest is-${applicant.decision?.outcome ?? result.suggestion}`}>
                <span>{applicant.decision ? "Decision" : "Suggested"}</span>
                <strong>{OUTCOMES[applicant.decision?.outcome ?? result.suggestion]}</strong>
              </div>
            )}
          </header>
          {error && <p className="ls-error" role="alert">{error}</p>}
          {!applicant.transactions.length ? (
            <RequestPanel applicant={applicant} busy={busy} mode={state.mode} send={() => run(() => requestStatement(applicant.id))} complete={completeRequest && (() => run(() => completeRequest(applicant.id)))} completeLabel={completeLabel} />
          ) : (
            <>
              <p className="ls-source">
                <FileSearch size={15} aria-hidden="true" />
                <span><strong>{applicant.account}</strong> · {result.months.length ? `${date(result.months[0] + "-01", false)} – ${date(applicant.transactions.reduce((m, t) => (t.date > m ? t.date : m), ""))}` : ""} · {applicant.transactions.length} transactions · one-off access request, no bank login kept</span>
              </p>
              <div className="ls-tabs" role="tablist" aria-label="Application review">
                {TABS.map((t) => <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t}</button>)}
              </div>
              <div className="ls-panel" role="tabpanel" aria-label={tab}>
                {tab === "Affordability" && <Affordability a={applicant} r={result} state={state} />}
                {tab === "Income" && <Groups title="Money in" note="Salary and other income count towards affordability. Own transfers and new credit do not." groups={result.credits} directions="credit" locked={!!applicant.decision} busy={busy} change={(g, category) => run(() => dispatch({ type: "categorise", applicantId: applicant.id, ids: g.ids, category }))} />}
                {tab === "Commitments" && <Groups title="Money out" note="Debt repayments count as existing commitments. Living expenses, fees and gambling are compared with the declared amount and the expense norm." groups={result.debits} directions="debit" locked={!!applicant.decision} busy={busy} change={(g, category) => run(() => dispatch({ type: "categorise", applicantId: applicant.id, ids: g.ids, category }))} />}
                {tab === "Statement" && <Statement a={applicant} locked={!!applicant.decision} busy={busy} change={(id, category) => run(() => dispatch({ type: "categorise", applicantId: applicant.id, ids: [id], category }))} />}
                {tab === "Decision" && <Decision a={applicant} r={result} state={state} busy={busy} decide={(outcome, note) => run(() => dispatch({ type: "decide", applicantId: applicant.id, outcome, note }))} reopen={() => run(() => dispatch({ type: "reopen", applicantId: applicant.id }))} />}
              </div>
            </>
          )}
        </main>
      )}
    </div>
  );
}

function RequestPanel({ applicant: a, busy, mode, send, complete, completeLabel }: { applicant: Applicant; busy: boolean; mode: State["mode"]; send: () => void; complete?: () => void; completeLabel?: (firstName: string) => string }) {
  const first = a.name.split(" ")[0];
  const pending = a.request?.status === "pending";
  const [copied, setCopied] = useState(false);
  return (
    <section className="ls-request" aria-labelledby="ls-request-title">
      <div className="ls-request-copy">
        <h2 id="ls-request-title">{pending ? `Waiting for ${first}` : "Bank statements needed"}</h2>
        <p>{pending
          ? `${first} has a link to sign in to their bank on a BankLink page. When they approve, three months of transactions come back to your server once, by signed webhook.`
          : `Send ${first} a one-off access request. They sign in to their own bank on a BankLink page and approve sharing three months of transactions. No bank login is stored.`}</p>
        {!pending && <button type="button" className="ls-primary" disabled={busy} onClick={send}><Send size={15} aria-hidden="true" />{busy ? "Sending…" : "Send access request"}</button>}
        {pending && a.request?.url && (
          <div className="ls-link">
            <code>{a.request.url}</code>
            <button type="button" onClick={() => navigator.clipboard?.writeText(a.request!.url).then(() => setCopied(true), () => {})}>{copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}{copied ? "Copied" : "Copy link"}</button>
          </div>
        )}
        {pending && complete && <button type="button" className="ls-primary" disabled={busy} onClick={complete}>{busy ? "Fetching statements…" : (completeLabel?.(first) ?? `Complete as ${first}`)}</button>}
        {mode === "sample" && <p className="ls-fine">Sample mode uses a fictional statement instead of calling BankLink.</p>}
      </div>
      <ol className="ls-steps">
        <li className={a.request ? "is-done" : "is-now"}><span>{a.request ? <Check size={13} aria-hidden="true" /> : 1}</span>Access request sent to {first}</li>
        <li className={pending ? "is-now" : ""}><span>{pending ? <Clock3 size={13} aria-hidden="true" /> : 2}</span>{first} signs in to their bank and approves</li>
        <li><span>3</span>Transactions delivered to Lendscope and analysed</li>
      </ol>
    </section>
  );
}

function Affordability({ a, r, state }: { a: Applicant; r: Analysis; state: State }) {
  const parts = [
    { key: "living", label: "Living expenses", value: r.livingUsed },
    { key: "debt", label: "Existing debt", value: r.debt },
    { key: "instalment", label: "New instalment", value: r.instalment },
    { key: "headroom", label: "Left over", value: Math.max(0, r.headroom) },
  ];
  const total = Math.max(r.incomeUsed, parts.reduce((n, p) => n + p.value, 0), 1);
  const ratePct = (state.policy.annualRateBps / 100).toLocaleString("en-ZA");
  const maxBalance = Math.max(...r.monthly.map((m) => Math.max(m.inflow, m.outflow)), 1);
  return (
    <div className="ls-afford">
      <div className="ls-metrics">
        <Metric label={r.incomeBasis === "lowest" ? "Income · lowest month" : "Income · 3-month average"} value={r.incomeUsed} />
        <Metric label={`Living expenses · ${BASIS[r.livingBasis].toLowerCase()}`} value={r.livingUsed} />
        <Metric label="Existing debt repayments" value={r.debt} />
        <Metric label="Discretionary income" value={r.discretionary} tone={r.discretionary < 0 ? "bad" : undefined} />
      </div>
      <section className="ls-card ls-split" aria-labelledby="ls-split-title">
        <div className="ls-split-head">
          <div>
            <h2 id="ls-split-title"><span>New instalment</span><strong>{money(r.instalment)}</strong><span>/ month</span></h2>
            <p>{money(a.amount)} over {a.termMonths} months at {ratePct}% a year plus a {money(state.policy.monthlyFee)} service fee. Sample pricing.</p>
          </div>
          <div className={`ls-headroom ${r.headroom < 0 ? "is-bad" : ""}`}><span>{r.headroom < 0 ? "Short by" : "Left after instalment"}</span><strong>{money(Math.abs(r.headroom))}</strong></div>
        </div>
        <div className="ls-bar" role="img" aria-label={`Of ${money(r.incomeUsed)} income: ${parts.map((p) => `${p.label} ${money(p.value)}`).join(", ")}`}>
          {parts.map((p) => p.value > 0 && <span key={p.key} className={`ls-c-${p.key}`} style={{ width: `${(p.value / total) * 100}%` }} />)}
        </div>
        <ul className="ls-legend">
          {parts.map((p) => <li key={p.key}><span className={`ls-c-${p.key}`} aria-hidden="true" />{p.label}<strong>{money(p.value)}</strong></li>)}
        </ul>
        {r.headroom < 0 && <p className="ls-over">Commitments and the new instalment exceed income by {money(-r.headroom)}.</p>}
      </section>
      <div className="ls-two">
        <section className="ls-card" aria-labelledby="ls-checks-title">
          <h2 id="ls-checks-title">Checks</h2>
          <ul className="ls-flags">
            {r.flags.map((f) => (
              <li key={f.id} className={`is-${f.level}`}>
                {f.level === "ok" ? <CircleCheck size={17} aria-hidden="true" /> : f.level === "watch" ? <CircleAlert size={17} aria-hidden="true" /> : <TriangleAlert size={17} aria-hidden="true" />}
                <div><strong>{f.title}</strong><span>{f.detail}</span></div>
              </li>
            ))}
          </ul>
        </section>
        <div className="ls-stack">
          <section className="ls-card" aria-labelledby="ls-basis-title">
            <h2 id="ls-basis-title">Living expenses used</h2>
            <p className="ls-fine">The highest of the three. The norm follows the 2015 NCA affordability regulations on declared gross income of {money(a.declaredGrossIncome)}.</p>
            <table className="ls-table ls-basis">
              <tbody>
                {([["statement", r.livingDetected + r.gambling], ["declared", a.declaredExpenses], ["norm", r.norm]] as const).map(([key, value]) => (
                  <tr key={key} className={r.livingBasis === key ? "is-used" : ""}><th scope="row">{BASIS[key]}</th><td>{money(value)}</td><td>{r.livingBasis === key ? "Used" : ""}</td></tr>
                ))}
              </tbody>
            </table>
          </section>
          <section className="ls-card" aria-labelledby="ls-months-title">
            <h2 id="ls-months-title">Month by month</h2>
            <table className="ls-table ls-months">
              <thead><tr><th scope="col">Month</th><th scope="col">In</th><th scope="col">Out</th><th scope="col">Lowest balance</th></tr></thead>
              <tbody>
                {r.monthly.map((m) => (
                  <tr key={m.month}>
                    <th scope="row">{monthName(m.month)}</th>
                    <td><span className="ls-mini is-in" style={{ width: `${(m.inflow / maxBalance) * 48}px` }} aria-hidden="true" />{money(m.inflow)}</td>
                    <td><span className="ls-mini is-out" style={{ width: `${(m.outflow / maxBalance) * 48}px` }} aria-hidden="true" />{money(m.outflow)}</td>
                    <td className={m.lowest !== null && m.lowest < 0 ? "is-negative" : ""}>{m.lowest === null ? "—" : money(m.lowest)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      </div>
    </div>
  );
}
function Metric({ label, value, tone }: { label: string; value: number; tone?: "bad" }) {
  return <div className={`ls-metric ${tone === "bad" ? "is-bad" : ""}`}><span>{label}</span><strong>{money(value)}</strong></div>;
}

function CategorySelect({ value, direction, disabled, onChange, label }: { value: Category; direction: "credit" | "debit"; disabled: boolean; onChange: (c: Category) => void; label: string }) {
  return (
    <select aria-label={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as Category)}>
      {(Object.entries(CATEGORIES) as [Category, (typeof CATEGORIES)[Category]][]).filter(([, c]) => c.direction === direction).map(([id, c]) => <option key={id} value={id}>{c.label}</option>)}
    </select>
  );
}

function Groups({ title, note, groups, directions, locked, busy, change }: { title: string; note: string; groups: Group[]; directions: "credit" | "debit"; locked: boolean; busy: boolean; change: (g: Group, c: Category) => void }) {
  return (
    <section className="ls-card" aria-label={title}>
      <div className="ls-card-head"><h2>{title}</h2><p className="ls-fine">{note}{locked ? " Reopen the decision to change categories." : ""}</p></div>
      <table className="ls-table ls-groups">
        <thead><tr><th scope="col">Description</th><th scope="col">Category</th><th scope="col">Payments</th><th scope="col">Monthly average</th></tr></thead>
        <tbody>
          {groups.map((g) => (
            <tr key={g.key} className={`is-${g.category}`}>
              <th scope="row">{g.label}</th>
              <td><CategorySelect label={`Category for ${g.label}`} value={g.category} direction={directions} disabled={locked || busy} onChange={(c) => change(g, c)} /></td>
              <td>{g.count}</td>
              <td>{money(g.monthly)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Statement({ a, locked, busy, change }: { a: Applicant; locked: boolean; busy: boolean; change: (id: string, c: Category) => void }) {
  const [query, setQuery] = useState("");
  const rows = [...a.transactions].sort((x, y) => y.date.localeCompare(x.date)).filter((t) => `${t.description} ${CATEGORIES[t.category].label}`.toLowerCase().includes(query.toLowerCase()));
  return (
    <section className="ls-card" aria-label="Statement">
      <div className="ls-card-head">
        <h2>Statement</h2>
        <label className="ls-search"><Search size={15} aria-hidden="true" /><input type="search" placeholder="Search descriptions" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search the statement" /></label>
      </div>
      <div className="ls-scroll">
        <table className="ls-table ls-statement">
          <thead><tr><th scope="col">Date</th><th scope="col">Description</th><th scope="col">Category</th><th scope="col">Amount</th><th scope="col">Balance</th></tr></thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id}>
                <td>{date(t.date, false)}</td>
                <th scope="row">{t.description}</th>
                <td><CategorySelect label={`Category for ${t.description} on ${t.date}`} value={t.category} direction={t.direction} disabled={locked || busy} onChange={(c) => change(t.id, c)} /></td>
                <td className={t.direction === "credit" ? "is-credit" : ""}>{t.direction === "credit" ? "+" : "−"}{money(t.amount, true).replace("-", "")}</td>
                <td className={t.balance !== null && t.balance < 0 ? "is-negative" : ""}>{t.balance === null ? "—" : money(t.balance, true)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className="ls-fine ls-empty">No transactions match.</p>}
      </div>
    </section>
  );
}

function Decision({ a, r, state, busy, decide, reopen }: { a: Applicant; r: Analysis; state: State; busy: boolean; decide: (o: Outcome, note: string) => void; reopen: () => void }) {
  const [outcome, setOutcome] = useState<Outcome>(r.suggestion === "awaiting" ? "refer" : r.suggestion);
  const [note, setNote] = useState("");
  const log = state.audit.filter((e) => e.action.startsWith(a.reference + ":")).slice().reverse();
  function submit(e: FormEvent) {
    e.preventDefault();
    decide(outcome, note);
  }
  return (
    <div className="ls-two">
      <section className="ls-card" aria-labelledby="ls-decide-title">
        <h2 id="ls-decide-title">{a.decision ? "Decision recorded" : "Record a decision"}</h2>
        {a.decision ? (
          <div className="ls-decided">
            <p className={`ls-chip is-${a.decision.outcome}`}>{OUTCOMES[a.decision.outcome]}</p>
            <p>{a.decision.note || "No note added."}</p>
            <p className="ls-fine">Recorded {new Date(a.decision.date).toLocaleString("en-ZA", { dateStyle: "medium", timeStyle: "short" })}</p>
            <button type="button" disabled={busy} onClick={reopen}><RotateCcw size={14} aria-hidden="true" />Reopen for review</button>
          </div>
        ) : (
          <form onSubmit={submit} className="ls-form">
            <fieldset>
              <legend>Outcome</legend>
              {(Object.keys(OUTCOMES) as Outcome[]).map((o) => (
                <label key={o} className={outcome === o ? "is-checked" : ""}><input type="radio" name="outcome" value={o} checked={outcome === o} onChange={() => setOutcome(o)} />{OUTCOMES[o]}{r.suggestion === o && <span>Suggested</span>}</label>
              ))}
            </fieldset>
            <label>Reason {outcome === "approve" ? "(optional)" : ""}<textarea rows={4} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder={outcome === "approve" ? "Anything the next reviewer should know" : "Required for a refer or decline"} /></label>
            <button type="submit" className="ls-primary" disabled={busy}>{busy ? "Saving…" : `Record ${OUTCOMES[outcome].toLowerCase()}`}</button>
            <p className="ls-fine">Suggestions come from sample policy rules in this starter. A person makes the credit decision.</p>
          </form>
        )}
      </section>
      <section className="ls-card" aria-labelledby="ls-log-title">
        <h2 id="ls-log-title">Activity</h2>
        {log.length ? (
          <ol className="ls-log">{log.map((e, i) => <li key={i}><span>{new Date(e.date).toLocaleString("en-ZA", { dateStyle: "medium", timeStyle: "short" })}</span>{e.action.slice(a.reference.length + 2)}</li>)}</ol>
        ) : <p className="ls-fine">No changes yet. Category changes and decisions appear here.</p>}
      </section>
    </div>
  );
}
