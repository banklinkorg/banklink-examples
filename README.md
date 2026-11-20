# BankLink examples

Runnable starter apps that put South African bank feeds inside a real product. Each one is a React frontend, an Express backend with SQLite, and a Docker setup. All of them run on fictional sample data without an API key, and can switch to the BankLink test-key sandbox.

| Example | Folder | What it shows | Try it |
| --- | --- | --- | --- |
| **Ledgerline** — accounting | [`accounting/`](accounting) | Bank transactions into a ledger, matched to invoices and bills | [banklink.co.za/examples/accounting](https://banklink.co.za/examples/accounting) |
| **Spendmap** — personal finance | [`personal-finance/`](personal-finance) | Spending by account, merchant and day as a graph and calendar | [banklink.co.za/examples/personal-finance](https://banklink.co.za/examples/personal-finance) |
| **Lendscope** — lending | [`lending/`](lending) | One-off statement requests, affordability, risk checks and loan decisions | [banklink.co.za/examples/lending](https://banklink.co.za/examples/lending) |

## Run one

```sh
git clone https://github.com/banklinkorg/banklink-examples.git
cd banklink-examples/lending   # or accounting, personal-finance
node scripts/setup.mjs
docker compose up --build
```

Each folder is self-contained, with its own README, tests, Dockerfile and port, so you can run them side by side or copy one folder into your own project. The sandbox setup, security notes and limits are in each example's README.

Code is MIT licensed. Sample people, companies and transactions are fictional. Merchant marks in `personal-finance/` keep their own rights; see its `ASSET-NOTICE.md`.
