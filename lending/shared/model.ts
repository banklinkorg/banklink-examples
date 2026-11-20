/**
 * Lendscope affordability model. Pure functions only: the browser preview and
 * the standalone server share it. Amounts are integer cents.
 */
export type Category =
  | "salary"
  | "other_income"
  | "loan_in"
  | "transfer_in"
  | "living"
  | "debt"
  | "gambling"
  | "fees"
  | "transfer_out";
export type Direction = "credit" | "debit";
export const CATEGORIES: Record<
  Category,
  { label: string; direction: Direction }
> = {
  salary: { label: "Salary", direction: "credit" },
  other_income: { label: "Other income", direction: "credit" },
  loan_in: { label: "Credit received", direction: "credit" },
  transfer_in: { label: "Own transfer in", direction: "credit" },
  living: { label: "Living expense", direction: "debit" },
  debt: { label: "Debt repayment", direction: "debit" },
  gambling: { label: "Gambling", direction: "debit" },
  fees: { label: "Bank fees", direction: "debit" },
  transfer_out: { label: "Own transfer out", direction: "debit" },
};
export type Transaction = {
  id: string;
  date: string;
  description: string;
  amount: number;
  direction: Direction;
  balance: number | null;
  category: Category;
  source: "sample" | "banklink";
};
export type Outcome = "approve" | "refer" | "decline";
export const OUTCOMES: Record<Outcome, string> = {
  approve: "Approve",
  refer: "Refer",
  decline: "Decline",
};
export type AccessRequest = {
  id: string;
  url: string;
  status: "pending" | "completed";
  createdAt: string;
};
export type Applicant = {
  id: string;
  reference: string;
  name: string;
  employer: string;
  product: string;
  amount: number;
  termMonths: number;
  declaredGrossIncome: number;
  declaredExpenses: number;
  appliedAt: string;
  account: string | null;
  request: AccessRequest | null;
  transactions: Transaction[];
  decision: { outcome: Outcome; note: string; date: string } | null;
};
export type Policy = {
  /** Sample annual interest rate in basis points. */
  annualRateBps: number;
  /** Sample monthly service fee in cents. */
  monthlyFee: number;
};
export type State = {
  applicants: Applicant[];
  policy: Policy;
  mode: "sample" | "sandbox";
  audit: { date: string; action: string }[];
};
export type Action =
  | { type: "categorise"; applicantId: string; ids: string[]; category: Category }
  | { type: "decide"; applicantId: string; outcome: Outcome; note: string }
  | { type: "reopen"; applicantId: string };

export const money = (cents: number, decimals = false) =>
  new Intl.NumberFormat("en-ZA", {
    style: "currency",
    currency: "ZAR",
    minimumFractionDigits: decimals ? 2 : 0,
    maximumFractionDigits: decimals ? 2 : 0,
  }).format(cents / 100);

/** Heuristic first pass. The reviewer can change every suggestion. */
export function suggestCategory(description: string, direction: Direction): Category {
  const d = description.toUpperCase();
  if (direction === "credit") {
    if (/\b(SALARY|SAL|PAYROLL|WAGES?)\b/.test(d)) return "salary";
    if (/\b(LOAN|ADVANCE|CASH ?LOAN|PAYDAY)\b/.test(d)) return "loan_in";
    if (/\b(TRANSFER|TRF|FROM SAVINGS|OWN ACC)\b/.test(d)) return "transfer_in";
    return "other_income";
  }
  if (/\b(BET|BETS|CASINO|LOTTO|SPORTSBOOK|SLOTS)\b/.test(d)) return "gambling";
  if (/\b(UNPAID|RETURNED|DISHONOU?RED)\b/.test(d)) return "fees";
  if (/\b(HOME LOAN|BOND|VEHICLE FIN\w*|STORE CARD|CREDIT CARD|LOAN REPAY\w*|INSTALMENT|CONTRACT|FINANCE)\b/.test(d)) return "debt";
  if (/\b(TRANSFER|TRF|TO SAVINGS|OWN ACC)\b/.test(d)) return "transfer_out";
  if (/\b(FEE|FEES|CHARGE|SERVICE FEE)\b/.test(d)) return "fees";
  return "living";
}

/** Groups repeated payments: "VEHICLE FINANCE 0091 OCT" and "… SEP" share a key. */
export const groupKey = (description: string) =>
  description
    .toUpperCase()
    .replace(/\b(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\b/g, "")
    .replace(/[0-9#*/.\-:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Minimum monthly expense norms from the 2015 NCA affordability regulations
 * (Regulation 23A), in rand of gross monthly income. Confirm the current table
 * and your own credit policy before relying on it.
 */
export const EXPENSE_NORMS = [
  { from: 0, to: 800, fixed: 0, rate: 1 },
  { from: 800.01, to: 6250, fixed: 800, rate: 0.0675 },
  { from: 6250.01, to: 25000, fixed: 1167.88, rate: 0.09 },
  { from: 25000.01, to: 50000, fixed: 2855.38, rate: 0.082 },
  { from: 50000.01, to: Infinity, fixed: 4905.38, rate: 0.0675 },
];
export function expenseNorm(grossCents: number) {
  const gross = grossCents / 100;
  const band = [...EXPENSE_NORMS].reverse().find((b) => gross >= b.from) ?? EXPENSE_NORMS[0];
  const rand = band.fixed + band.rate * Math.max(0, gross - (band.from === 0 ? 0 : band.from - 0.01));
  return Math.round(rand * 100);
}

export function instalment(principal: number, termMonths: number, policy: Policy) {
  const r = policy.annualRateBps / 10000 / 12;
  const base = r === 0 ? principal / termMonths : (principal * r) / (1 - (1 + r) ** -termMonths);
  return Math.round(base) + policy.monthlyFee;
}

export type Flag = { id: string; level: "ok" | "watch" | "risk"; title: string; detail: string };
export type Group = { key: string; label: string; category: Category; monthly: number; count: number; ids: string[] };
export type Analysis = {
  months: string[];
  monthly: { month: string; inflow: number; outflow: number; income: number; lowest: number | null }[];
  income: number;
  incomeRange: [number, number];
  incomeUsed: number;
  incomeBasis: "average" | "lowest";
  livingDetected: number;
  norm: number;
  livingUsed: number;
  livingBasis: "statement" | "declared" | "norm";
  debt: number;
  gambling: number;
  discretionary: number;
  instalment: number;
  headroom: number;
  credits: Group[];
  debits: Group[];
  flags: Flag[];
  suggestion: Outcome | "awaiting";
};

const ordinal = (n: number) => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th");
const sum = (rows: Transaction[]) => rows.reduce((n, t) => n + t.amount, 0);
const INCOME: Category[] = ["salary", "other_income"];

function groups(rows: Transaction[], months: number) {
  const map = new Map<string, Group>();
  for (const t of rows) {
    const key = `${t.category}:${groupKey(t.description)}`;
    const g = map.get(key) ?? { key, label: groupKey(t.description) || t.description, category: t.category, monthly: 0, count: 0, ids: [] };
    g.monthly += t.amount;
    g.count += 1;
    g.ids.push(t.id);
    map.set(key, g);
  }
  return [...map.values()]
    .map((g) => ({ ...g, monthly: Math.round(g.monthly / months) }))
    .sort((a, b) => b.monthly - a.monthly);
}

export function analyse(a: Applicant, policy: Policy): Analysis {
  const tx = [...a.transactions].sort((x, y) => x.date.localeCompare(y.date));
  const months = [...new Set(tx.map((t) => t.date.slice(0, 7)))].sort();
  const n = Math.max(months.length, 1);
  const of = (...c: Category[]) => tx.filter((t) => c.includes(t.category));
  const monthly = months.map((month) => {
    const rows = tx.filter((t) => t.date.startsWith(month));
    const balances = rows.map((t) => t.balance).filter((b): b is number => b !== null);
    return {
      month,
      inflow: sum(rows.filter((t) => t.direction === "credit" && t.category !== "transfer_in")),
      outflow: sum(rows.filter((t) => t.direction === "debit" && t.category !== "transfer_out")),
      income: sum(rows.filter((t) => INCOME.includes(t.category))),
      lowest: balances.length ? Math.min(...balances) : null,
    };
  });
  const income = Math.round(sum(of(...INCOME)) / n);
  const incomes = monthly.map((m) => m.income);
  const incomeRange: [number, number] = incomes.length ? [Math.min(...incomes), Math.max(...incomes)] : [0, 0];
  const spread = income ? (incomeRange[1] - incomeRange[0]) / income : 0;
  const incomeBasis: Analysis["incomeBasis"] = spread >= 0.25 ? "lowest" : "average";
  const incomeUsed = incomeBasis === "lowest" ? incomeRange[0] : income;
  const livingDetected = Math.round(sum(of("living", "fees")) / n);
  const gambling = Math.round(sum(of("gambling")) / n);
  const debt = Math.round(sum(of("debt")) / n);
  const norm = expenseNorm(a.declaredGrossIncome);
  const candidates = [
    ["statement", livingDetected + gambling],
    ["declared", a.declaredExpenses],
    ["norm", norm],
  ] as const;
  const [livingBasis, livingUsed] = candidates.reduce((best, c) => (c[1] > best[1] ? c : best));
  const discretionary = incomeUsed - livingUsed - debt;
  const due = instalment(a.amount, a.termMonths, policy);
  const headroom = discretionary - due;
  const credits = groups(tx.filter((t) => t.direction === "credit"), n);
  const debits = groups(tx.filter((t) => t.direction === "debit"), n);
  const flags: Flag[] = [];
  if (!tx.length) {
    return { months, monthly, income, incomeRange, incomeUsed, incomeBasis, livingDetected, norm, livingUsed, livingBasis, debt, gambling, discretionary, instalment: due, headroom, credits, debits, flags, suggestion: "awaiting" };
  }
  const salaryMonths = new Set(of("salary").map((t) => t.date.slice(0, 7))).size;
  if (salaryMonths === months.length) {
    const days = of("salary").map((t) => Number(t.date.slice(8, 10)));
    flags.push({ id: "income", level: "ok", title: "Regular salary", detail: `Paid in all ${months.length} months, between the ${ordinal(Math.min(...days))} and ${ordinal(Math.max(...days))}.` });
  } else if (!salaryMonths) {
    flags.push({ id: "income", level: "watch", title: "No salary detected", detail: "Income comes from other credits. Confirm the source before relying on it." });
  } else {
    flags.push({ id: "income", level: "watch", title: "Salary missing in some months", detail: `Salary arrived in ${salaryMonths} of ${months.length} months.` });
  }
  if (spread >= 0.25) {
    flags.push({ id: "variance", level: "watch", title: "Income varies", detail: `Monthly income ranged from ${money(incomeRange[0])} to ${money(incomeRange[1])}. Affordability uses the lowest month.` });
  }
  if (a.declaredGrossIncome && income > a.declaredGrossIncome) {
    flags.push({ id: "declared", level: "watch", title: "Net deposits exceed declared gross", detail: "Check for unexplained credits before relying on this income." });
  }
  const unpaid = tx.filter((t) => t.category === "fees" && /\b(UNPAID|RETURNED|DISHONOU?RED)\b/i.test(t.description)).length;
  flags.push(unpaid >= 2
    ? { id: "unpaid", level: "risk", title: `${unpaid} unpaid debit orders`, detail: "Existing commitments were returned unpaid in this period." }
    : unpaid === 1
      ? { id: "unpaid", level: "watch", title: "1 unpaid debit order", detail: "One existing commitment was returned unpaid." }
      : { id: "unpaid", level: "ok", title: "No unpaid debit orders", detail: "Every debit order in the period was paid." });
  if (gambling) {
    const share = income ? gambling / income : 1;
    flags.push({ id: "gambling", level: share >= 0.05 ? "risk" : "watch", title: "Gambling spend", detail: `${money(gambling)} a month, ${Math.round(share * 100)}% of income.` });
  }
  const borrowed = of("loan_in");
  if (borrowed.length) {
    flags.push({ id: "credit", level: "watch", title: "New credit received", detail: `${borrowed.length} credit ${borrowed.length === 1 ? "payout" : "payouts"} totalling ${money(sum(borrowed))}. Confirm the account is declared.` });
  }
  const overdrawn = new Set(tx.filter((t) => t.balance !== null && t.balance < 0).map((t) => t.date)).size;
  if (overdrawn) {
    flags.push({ id: "overdrawn", level: overdrawn > 5 ? "risk" : "watch", title: `Overdrawn on ${overdrawn} ${overdrawn === 1 ? "day" : "days"}`, detail: "The account balance went below zero." });
  }
  if (a.declaredExpenses && livingDetected > a.declaredExpenses * 1.25) {
    flags.push({ id: "spend", level: "watch", title: "Spending above declared", detail: `Statements show ${money(livingDetected)} a month against ${money(a.declaredExpenses)} declared.` });
  }
  flags.push(headroom < 0
    ? { id: "headroom", level: "risk", title: "Instalment not affordable", detail: `The instalment exceeds discretionary income by ${money(-headroom)}.` }
    : headroom < incomeUsed * 0.1
      ? { id: "headroom", level: "watch", title: "Thin headroom", detail: `${money(headroom)} left after the new instalment.` }
      : { id: "headroom", level: "ok", title: "Instalment affordable", detail: `${money(headroom)} left after the new instalment.` });
  const risks = flags.filter((f) => f.level === "risk").length;
  const watches = flags.filter((f) => f.level === "watch").length;
  const suggestion: Outcome = headroom < 0 ? "decline" : risks || watches >= 2 ? "refer" : "approve";
  return { months, monthly, income, incomeRange, incomeUsed, incomeBasis, livingDetected, norm, livingUsed, livingBasis, debt, gambling, discretionary, instalment: due, headroom, credits, debits, flags, suggestion };
}

export type Status = "awaiting" | "requested" | "review" | Outcome;
export function status(a: Applicant): Status {
  if (a.decision) return a.decision.outcome;
  if (a.transactions.length) return "review";
  return a.request?.status === "pending" ? "requested" : "awaiting";
}

export function applyAction(s: State, action: Action): State {
  const a = s.applicants.find((x) => x.id === action.applicantId);
  if (!a) throw new Error("Application not found.");
  if (action.type === "categorise") {
    if (!Object.prototype.hasOwnProperty.call(CATEGORIES, action.category)) throw new Error("Choose a valid category.");
    const ids = new Set(action.ids);
    const rows = a.transactions.filter((t) => ids.has(t.id));
    if (!rows.length || rows.length !== ids.size) throw new Error("Transaction not found.");
    if (rows.some((t) => CATEGORIES[action.category].direction !== t.direction))
      throw new Error("That category does not match the transaction direction.");
    if (a.decision) throw new Error("Reopen the application before changing its statement.");
    return replace(s, { ...a, transactions: a.transactions.map((t) => (ids.has(t.id) ? { ...t, category: action.category } : t)) });
  }
  if (action.type === "reopen") {
    if (!a.decision) throw new Error("This application has no decision to reopen.");
    return replace(s, { ...a, decision: null });
  }
  if (!a.transactions.length) throw new Error("Get bank statements before recording a decision.");
  if (!Object.prototype.hasOwnProperty.call(OUTCOMES, action.outcome)) throw new Error("Choose approve, refer or decline.");
  const note = action.note.trim().slice(0, 1000);
  if (action.outcome !== "approve" && !note) throw new Error("Add a reason for a refer or decline.");
  return replace(s, { ...a, decision: { outcome: action.outcome, note, date: new Date().toISOString() } });
}
const replace = (s: State, a: Applicant): State => ({ ...s, applicants: s.applicants.map((x) => (x.id === a.id ? a : x)) });

/** Adds statement rows, skipping IDs already present so reviewer changes survive repeat imports. */
export function attachStatement(s: State, applicantId: string, account: string, rows: Transaction[]): { state: State; added: number } {
  const a = s.applicants.find((x) => x.id === applicantId);
  if (!a) throw new Error("Application not found.");
  const ids = new Set(a.transactions.map((t) => t.id));
  const fresh = rows.filter((t) => !ids.has(t.id) && ids.add(t.id));
  const request = a.request ? { ...a.request, status: "completed" as const } : null;
  return { state: replace(s, { ...a, account, request, transactions: [...a.transactions, ...fresh] }), added: fresh.length };
}
export function openRequest(s: State, applicantId: string, request: AccessRequest): State {
  const a = s.applicants.find((x) => x.id === applicantId);
  if (!a) throw new Error("Application not found.");
  return replace(s, { ...a, request });
}

// ---------- Fictional sample data ----------
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type Line = [day: number, description: string, rand: number, direction?: Direction];
type Profile = {
  opening: number;
  fixed: Line[];
  spend: { names: string[]; perMonth: number; min: number; max: number };
  extra?: (month: number, random: () => number) => Line[];
};
const MONTHS = ["2026-08", "2026-09", "2026-10"];
const MONTH_NAMES = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const GROCERY = ["CARD PURCHASE CHECKERS", "CARD PURCHASE PICK N PAY", "CARD PURCHASE WOOLWORTHS FOOD", "CARD PURCHASE SPAR", "CARD PURCHASE ENGEN", "CARD PURCHASE CLICKS", "PREPAID ELECTRICITY", "UBER TRIP", "CARD PURCHASE DIS-CHEM"];
const PROFILES: Record<string, Profile> = {
  thandiwe: {
    opening: 2200000,
    fixed: [
      [25, "SALARY KAROO COFFEE ROASTERS", 31400, "credit"],
      [1, "RENT 14 ACACIA ST", 8200],
      [2, "MARLOW STORE CARD INSTALMENT", 650],
      [3, "CELLULAR CONTRACT 0821", 499],
      [5, "LIFE COVER PREMIUM", 380],
      [26, "TRANSFER TO SAVINGS", 2000],
      [28, "MONTHLY SERVICE FEE", 69],
    ],
    spend: { names: GROCERY, perMonth: 22, min: 90, max: 640 },
  },
  pieter: {
    opening: 3600000,
    fixed: [
      [24, "SALARY HELDERBERG ENGINEERING", 45800, "credit"],
      [1, "NORTHGATE HOME LOAN 7731", 14200],
      [1, "KESTREL VEHICLE FINANCE 0091", 7900],
      [3, "CREDIT CARD REPAYMENT", 2300],
      [4, "SCHOOL FEES ROSEWOOD PRIMARY", 3600],
      [5, "MEDICAL AID CONTRIBUTION", 4100],
      [6, "SHORT-TERM INSURANCE", 1450],
      [28, "MONTHLY SERVICE FEE", 99],
    ],
    spend: { names: GROCERY, perMonth: 20, min: 100, max: 600 },
  },
  ayesha: {
    opening: 900000,
    fixed: [
      [2, "ROOM RENTAL OBSERVATORY", 4300],
      [6, "CELLULAR CONTRACT 0739", 399],
      [28, "MONTHLY SERVICE FEE", 69],
    ],
    spend: { names: [...GROCERY, "CARD PURCHASE ENGEN", "CARD PURCHASE SHELL"], perMonth: 18, min: 80, max: 520 },
    extra: (m, random) =>
      [4, 11, 18, 25].map((day) => [day, "DRIVER PAYOUT RIDEWAY", Math.round(2600 + random() * (m === 1 ? 900 : 2600)), "credit"] as Line),
  },
  sipho: {
    opening: 52000,
    fixed: [
      [25, "SALARY MZANSI RETAIL GROUP", 19800, "credit"],
      [1, "RENT 3 PROTEA COURT", 6500],
      [2, "VEHICLE FINANCE 4410", 4950],
      [3, "MARLOW STORE CARD INSTALMENT", 900],
      [3, "CELLULAR CONTRACT 0614", 699],
      [28, "MONTHLY SERVICE FEE", 69],
    ],
    spend: { names: GROCERY, perMonth: 16, min: 70, max: 450 },
    extra: (m) => [
      [8, "SPINWIN BETS", 650],
      [15, "SPINWIN BETS", 900],
      [22, "SPINWIN BETS", 750 + m * 120],
      [29, "LUCKYLINE SPORTSBOOK", 400],
      ...(m > 0 ? ([[4, "UNPAID DEBIT ORDER FEE", 150]] as Line[]) : []),
      ...(m === 1 ? ([[12, "QUICKCASH LOAN ADVANCE", 3000, "credit"]] as Line[]) : []),
    ],
  },
  lerato: {
    opening: 4200000,
    fixed: [
      [25, "SALARY UMHLANGA ACTUARIAL", 48200, "credit"],
      [1, "RENTAL INCOME 9 FIG LANE", 6500, "credit"],
      [1, "NORTHGATE HOME LOAN 1180", 11800],
      [2, "VEHICLE FINANCE 5527", 5200],
      [5, "MEDICAL AID CONTRIBUTION", 3300],
      [6, "RETIREMENT ANNUITY", 2500],
      [26, "TRANSFER TO SAVINGS", 5000],
      [28, "MONTHLY SERVICE FEE", 99],
    ],
    spend: { names: GROCERY, perMonth: 24, min: 110, max: 820 },
  },
};

export function sampleStatement(profileId: string): Transaction[] {
  const p = PROFILES[profileId];
  if (!p) return [];
  const random = rng(profileId.split("").reduce((n, c) => n * 31 + c.charCodeAt(0), 7));
  const lines: { date: string; description: string; amount: number; direction: Direction }[] = [];
  MONTHS.forEach((month, m) => {
    const all: Line[] = [...p.fixed, ...(p.extra?.(m, random) ?? [])];
    for (let i = 0; i < p.spend.perMonth; i++) {
      all.push([1 + Math.floor(random() * 30), p.spend.names[Math.floor(random() * p.spend.names.length)], Math.round(p.spend.min + random() * (p.spend.max - p.spend.min))]);
    }
    for (const [day, description, rand, direction = "debit"] of all) {
      const salaryShift = /SALARY/.test(description) ? m - 1 : 0;
      const d = Math.min(30, Math.max(1, day + salaryShift));
      const recurring = /SALARY|RENT|LOAN|FINANCE|INSTALMENT/.test(description) ? " " + MONTH_NAMES[Number(month.slice(5)) - 1] : "";
      lines.push({ date: `${month}-${String(d).padStart(2, "0")}`, description: description + recurring, amount: rand * 100, direction });
    }
  });
  lines.sort((a, b) => a.date.localeCompare(b.date) || (a.direction === b.direction ? 0 : a.direction === "credit" ? -1 : 1));
  let balance = p.opening;
  return lines.map((l, i) => {
    balance += l.direction === "credit" ? l.amount : -l.amount;
    return { id: `sample:${profileId}:${i}`, ...l, balance, category: suggestCategory(l.description, l.direction), source: "sample" as const };
  });
}

const applicant = (id: string, a: Omit<Applicant, "id" | "request" | "decision" | "transactions" | "account">, withStatement: boolean, account: string): Applicant => ({
  id,
  ...a,
  account: withStatement ? account : null,
  request: withStatement ? { id: `sample-request-${id}`, url: "", status: "completed", createdAt: a.appliedAt } : null,
  transactions: withStatement ? sampleStatement(id) : [],
  decision: null,
});
export const SAMPLE_ACCOUNTS: Record<string, string> = { thandiwe: "FNB ··4410", pieter: "Standard Bank ··0937", ayesha: "Capitec ··2281", sipho: "Nedbank ··5064", lerato: "FNB ··7712" };

export function seed(): State {
  return {
    mode: "sample",
    policy: { annualRateBps: 2400, monthlyFee: 6900 },
    audit: [],
    applicants: [
      applicant("thandiwe", { reference: "APP-1042", name: "Thandiwe Mokoena", employer: "Karoo Coffee Roasters", product: "Personal loan", amount: 2500000, termMonths: 24, declaredGrossIncome: 4100000, declaredExpenses: 1600000, appliedAt: "2026-11-17" }, true, SAMPLE_ACCOUNTS.thandiwe),
      applicant("pieter", { reference: "APP-1043", name: "Pieter van Wyk", employer: "Helderberg Engineering", product: "Debt consolidation", amount: 6000000, termMonths: 48, declaredGrossIncome: 6100000, declaredExpenses: 1200000, appliedAt: "2026-11-17" }, true, SAMPLE_ACCOUNTS.pieter),
      applicant("ayesha", { reference: "APP-1044", name: "Ayesha Khan", employer: "Self-employed driver", product: "Short-term loan", amount: 800000, termMonths: 6, declaredGrossIncome: 1900000, declaredExpenses: 900000, appliedAt: "2026-11-18" }, true, SAMPLE_ACCOUNTS.ayesha),
      applicant("sipho", { reference: "APP-1045", name: "Sipho Ndlovu", employer: "Mzansi Retail Group", product: "Personal loan", amount: 1500000, termMonths: 12, declaredGrossIncome: 2500000, declaredExpenses: 1100000, appliedAt: "2026-11-19" }, true, SAMPLE_ACCOUNTS.sipho),
      applicant("lerato", { reference: "APP-1046", name: "Lerato Dlamini", employer: "Umhlanga Actuarial", product: "Home improvement loan", amount: 4000000, termMonths: 36, declaredGrossIncome: 7200000, declaredExpenses: 2400000, appliedAt: "2026-11-20" }, false, SAMPLE_ACCOUNTS.lerato),
    ],
  };
}

export function describeAction(s: State, action: Action) {
  const a = s.applicants.find((x) => x.id === action.applicantId);
  const ref = a?.reference ?? action.applicantId;
  if (action.type === "categorise") return `${ref}: marked ${action.ids.length} ${action.ids.length === 1 ? "transaction" : "transactions"} as ${CATEGORIES[action.category].label.toLowerCase()}`;
  if (action.type === "reopen") return `${ref}: reopened for review`;
  return `${ref}: ${OUTCOMES[action.outcome].toLowerCase()}${action.note.trim() ? ` (${action.note.trim().slice(0, 120)})` : ""}`;
}
