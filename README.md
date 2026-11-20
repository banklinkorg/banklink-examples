# Lendscope — BankLink lending example

A loan-application review app built on bank statements. Send an applicant a one-off BankLink access request, get three months of transactions back, and see verified income, existing debt, living expenses and whether the new instalment fits. Includes a React frontend, Express backend, SQLite persistence and Docker setup.

The public website preview uses the same interface with browser-local fictional applicants. The standalone app adds sign-in, saved decisions, BankLink sandbox access requests and a signed webhook receiver.

## Run with Docker

```sh
git clone https://github.com/banklinkorg/banklink-lending-example.git
cd banklink-lending-example
node scripts/setup.mjs
docker compose up --build
```

Open **http://localhost:3120**. Read the generated password from your local `secrets/app-password` file to sign in. Setup leaves an existing password unchanged. Node 22.13+ is needed for the local setup script; the image uses Node 24. Alternatively generate the password without host Node:

```sh
docker run --rm -v "$PWD:/app" -w /app node:24-alpine node scripts/setup.mjs
```

The app binds only to loopback. SQLite is stored in the named `lending_data` volume. Stop the example with `docker compose down` to keep the data. Deleting volumes deletes saved decisions.

## Explore the application

- **Queue:** five fictional applicants with a status each: needs statements, request sent, ready to review, approved, referred or declined.
- **Statement request:** an applicant without statements gets a one-off access request. In sample mode **Import sample statement** plays the customer's side.
- **Affordability:** income (three-month average, or the lowest month when income varies by 25% or more), living expenses, existing debt repayments and discretionary income. The new instalment uses sample pricing (24% a year plus a R69 monthly fee) and shows what is left over.
- **Living expenses used:** the highest of the statement figure, the applicant's declared expenses and the minimum expense norm on declared gross income.
- **Checks:** salary regularity, income variation, unpaid debit orders, gambling spend, new credit received, overdrawn days, spending above declared and headroom.
- **Income and commitments:** repeated payments are grouped. Change a group's category and every figure updates. The statement tab lets you recategorise single transactions.
- **Decision:** approve, refer or decline. Refer and decline need a reason. Decisions lock the statement until reopened, and every change is logged.

Amounts are integer cents. Own transfers and credit payouts never count as income.

### About the rules

Expense norms follow the table in the 2015 National Credit Act affordability regulations (Regulation 23A). Confirm the current table and your own credit policy before relying on it. The suggested outcome is a set of sample policy rules in `shared/model.ts`, not a credit decision engine, and a person records every decision. Category suggestions are a small description matcher; review them. This starter is not a credit bureau integration, does not check payslips or identity, and is not compliance advice.

## Optional: BankLink sandbox

The app runs without any API key. Sample statements are fictional and generated locally.

Get an `sk_test_` key with the `link`, `accounts:read` and `accounts:sync` scopes. Save it with a local editor in `secrets/banklink-api-key`. Never put it in a frontend variable or commit it.

```sh
docker compose -f compose.yaml -f compose.sandbox.yaml up --build
```

**Send access request** now creates a real sandbox access request through the official Node SDK. Copy its link and open it to walk the customer journey with test credentials (any value except `fail` succeeds). Sandbox hosted requests simulate their webhook delivery rather than sending it, so **Import sandbox statement** links a synthetic FNB account, syncs it and imports the last three months in its place. Re-importing keeps your category changes.

The app accepts only test keys. Live keys, real bank credentials and production lending are outside this starter.

### Receiving the webhook

With a live integration, completed access requests arrive at `POST /webhooks/banklink`, signed with your organisation's webhook secret. The receiver checks the `Banklink-Signature` header against the raw body with the SDK's `constructWebhookEvent`, matches the event to a pending application by `reference` and request ID, and attaches the transactions. Unsigned or tampered deliveries get a 400. To enable it, save the secret to a file and set:

| Variable | Purpose |
| --- | --- |
| `BANKLINK_WEBHOOK_SECRET_FILE` | Path to the org webhook signing secret |
| `APP_PUBLIC_URL` | Public HTTPS URL BankLink can reach, used for the request's webhook destination |

Live hosted requests need a verified BankLink organisation and an HTTPS webhook on your verified domain. The tests cover the receiver with signed synthetic events.

## Local development

```sh
npm ci
npm run setup
npm run build
npm start
```

For hot reload, run `APP_ORIGIN=http://localhost:5173 npm run server` in one terminal and `npm run dev` in another. The Vite proxy forwards `/api` to port 3120. Open http://localhost:5173.

```sh
npm test
npm run build
npm audit --omit=dev
```

Tests cover the expense-norm bands, instalment maths, category suggestions, affordability bases, variable income, each risk signal, action validation, idempotent statement imports, sign-in, CSRF checks, the request journey, webhook signatures and persistence.

## Configuration and security

| Variable | Purpose / default |
| --- | --- |
| `APP_PASSWORD_FILE` | `./secrets/app-password`; random password, minimum 16 characters |
| `BANKLINK_API_KEY_FILE` | Optional server-only test-key file |
| `APP_ORIGIN` | Exact browser origin, default `http://localhost:3120` |
| `DATA_DIR` | Writable SQLite directory, default `./data` |
| `HOST` / `PORT` | Loopback / `3120` outside Docker |

The application uses scrypt password comparison, random server-side sessions stored hashed, eight-hour HttpOnly/SameSite=Strict cookies, explicit Origin checks for mutations, request validation, security headers and rate limits. HTTPS origins enable Secure cookies. Public production-mode deployments require an HTTPS origin. The non-root container has a read-only root filesystem, dropped capabilities and a writable data volume. Local secrets are excluded from Git and the Docker build context.

This starter is for a **single reviewer**. Before handling real applicants, add proper identity and roles, per-tenant data isolation, encryption at rest, retention and deletion rules under POPIA, backups and your own credit policy.

## Reuse on the BankLink website

```sh
node scripts/sync-website.mjs /absolute/path/to/aurvex
```

This copies `shared/` UI and model files into the website's lending demo directory. The website wrapper supplies browser-only state and has no API key or server access. Both repositories build independently.

Code is MIT licensed. Applicants, employers, lenders and statements are fictional.
