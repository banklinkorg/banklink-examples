# Lendscope lending example

Shared UI and model code in `shared/` must work in both the browser-only website preview and the authenticated standalone app. Never import SDK credentials or server code into the browser.

Amounts are integer cents. Own transfers and credit payouts never count as income. Living expenses used are the highest of the statement figure, the declared amount and the expense norm. Suggested outcomes are sample policy rules and a person records every decision; keep that wording. Keep original descriptions and imported IDs, and preserve reviewer categories across repeat imports.

The backend accepts only BankLink test keys. Sandbox hosted requests simulate webhook delivery, so the sandbox import stands in for it locally; the signed webhook receiver must keep verifying the raw body. Never commit secrets, statements or personal data; all sample people and companies are fictional. Run `npm test`, `npm run build` and a Docker build for packaging changes. Sync shared changes with `node scripts/sync-website.mjs /path/to/aurvex`.
