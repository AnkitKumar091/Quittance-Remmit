# Launch guide: putting Quittance live

This guide takes Quittance from your machine to a public URL that anyone can use, step by step.

> **Important: what "production" means here.** Quittance runs on the **Stellar testnet** by design: `STELLAR_NETWORK` only accepts `testnet`, and the settlement contract is **not audited**. A public testnet deployment is what the Stellar Wave Program needs and what this guide covers. Moving to mainnet involves code changes and an audit; see [Going to mainnet](#going-to-mainnet-later) at the end.

Total time: about 1–2 hours the first time. Monthly cost: $0–7 on free tiers.

---

## 0. What you will set up

| Piece             | Recommended host (free tier)                                   | Why                                                                             |
| ----------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Code + CI         | GitHub                                                         | CI, issues, the Wave program                                                    |
| PostgreSQL        | [Neon](https://neon.tech) (or Render/Supabase Postgres)        | managed Postgres with backups                                                   |
| API (`apps/api`)  | [Render](https://render.com) web service (or Railway / Fly.io) | **must be a long-running process**: it runs the payment ingesters and reminders |
| Web (`apps/web`)  | [Vercel](https://vercel.com)                                   | native Next.js hosting                                                          |
| Email             | [Resend](https://resend.com) / Postmark / Amazon SES (SMTP)    | reminder emails                                                                 |
| Contract          | Stellar testnet                                                | deployed once with GitHub Actions or the Stellar CLI                            |
| Domain (optional) | any registrar                                                  | e.g. `app.example.com` (web) and `api.example.com` (API)                        |

Don't host the API on serverless functions: the background jobs need a process that keeps running.

---

## 1. Push the repository to GitHub

```bash
git config --global user.name "Your Name"
git config --global user.email "you@example.com"
cd quittance
git add -A && git commit -m "chore(repo): initial import"   # skip if already committed
gh repo create quittance --public --source . --push           # or create it on github.com and git push
```

Then on GitHub:

1. **Actions** tab → confirm the **CI** workflow runs and is green.
2. **Settings → Code security** → enable _Private vulnerability reporting_ (SECURITY.md points to it) and Dependabot alerts.
3. **Settings → Branches** → protect `main`: require PRs and the CI checks.

## 2. Deploy the settlement contract (testnet)

You need the contract id for `SETTLEMENT_CONTRACT_ID`. Skip this step to launch with memo payments only (everything else works) and add it later.

**Option A: GitHub Actions (no local Rust needed).**

1. Optional: create a funded testnet account at https://lab.stellar.org/account/fund and save its secret as the repository secret `STELLAR_DEPLOYER_SECRET` (**Settings → Secrets and variables → Actions**). Without it, a throwaway account is funded automatically.
2. **Actions → Deploy contract (testnet) → Run workflow**.
3. When it finishes, the job summary shows `Deployed invoice_settlement: C…`. Copy that id.

**Option B: locally with the Stellar CLI** (needs Rust + `wasm32v1-none` + Stellar CLI):

```bash
./scripts/deploy-contract.sh
```

Check it on https://stellar.expert/explorer/testnet/contract/<CONTRACT_ID>.

## 3. Create the database

1. Neon → **New project** → region close to your API host → copy the **pooled** connection string. It looks like `postgresql://user:pass@ep-xxx-pooler.region.aws.neon.tech/neondb?sslmode=require`.
2. Keep it for `DATABASE_URL`. Migrations run automatically on every API deploy (step 5).

## 4. Generate production secrets

Run this locally (do **not** reuse your development values):

```bash
node -e "console.log('JWT_SECRET=' + require('crypto').randomBytes(32).toString('base64url'))"
pnpm --filter @quittance/api exec node -e "console.log('AUTH_SIGNING_SECRET=' + require('@stellar/stellar-sdk').Keypair.random().secret())"
```

`AUTH_SIGNING_SECRET` only signs sign-in challenges. Never fund that account. Store both in your host's secret settings only.

## 5. Deploy the API (Render)

1. Render → **New → Web Service** → connect the GitHub repo.
2. Settings:

| Field             | Value                                                                                                                                                                                   |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Root directory    | _(empty: repository root)_                                                                                                                                                              |
| Runtime           | Node                                                                                                                                                                                    |
| Build command     | `npm install -g pnpm@10.34.9 && pnpm install --frozen-lockfile && pnpm --filter @quittance/shared build && pnpm --filter @quittance/api generate && pnpm --filter @quittance/api build` |
| Start command     | `pnpm --filter @quittance/api db:deploy && node apps/api/dist/main.js`                                                                                                                  |
| Health check path | `/health`                                                                                                                                                                               |
| Instances         | **1** (background jobs run in-process)                                                                                                                                                  |

3. Environment variables (Render → _Environment_):

| Variable                 | Value                                                         |
| ------------------------ | ------------------------------------------------------------- |
| `NODE_VERSION`           | `24`                                                          |
| `NODE_ENV`               | `production` (enables `Secure` cookies)                       |
| `DATABASE_URL`           | Neon connection string                                        |
| `JWT_SECRET`             | from step 4                                                   |
| `AUTH_SIGNING_SECRET`    | from step 4                                                   |
| `WEB_ORIGIN`             | `https://app.example.com` (or `https://<project>.vercel.app`) |
| `PUBLIC_WEB_URL`         | same as `WEB_ORIGIN`                                          |
| `HOME_DOMAIN`            | the web host **without** scheme, e.g. `app.example.com`       |
| `TRUST_PROXY`            | `2` (Vercel rewrite + Render proxy)                           |
| `SETTLEMENT_CONTRACT_ID` | from step 2 (or empty)                                        |
| `SMTP_URL`               | from step 7 (or empty to only log reminders)                  |
| `MAIL_FROM`              | `Quittance <billing@example.com>`                             |
| `STELLAR_NETWORK`        | `testnet`                                                     |
| `COINGECKO_API_KEY`      | optional (free demo key gives higher limits)                  |

`PORT` is provided by Render automatically. Leave `INGEST_ENABLED`, `REMINDERS_ENABLED` and `FX_ENABLED` at their defaults (`true`).

4. Deploy. The logs should end with `API listening on http://localhost:<port>`, and `https://<api-host>/health` should return `{"status":"ok","db":"up"}`.

## 6. Deploy the web app (Vercel)

1. Vercel → **Add New → Project** → import the repo.
2. Settings:

| Field            | Value                                                                                     |
| ---------------- | ----------------------------------------------------------------------------------------- |
| Framework preset | Next.js                                                                                   |
| Root directory   | `apps/web`                                                                                |
| Install command  | `cd ../.. && pnpm install --frozen-lockfile`                                              |
| Build command    | `cd ../.. && pnpm --filter @quittance/shared build && pnpm --filter @quittance/web build` |

3. Environment variables:

| Variable                      | Value                                                            |
| ----------------------------- | ---------------------------------------------------------------- |
| `API_URL`                     | `https://<your-api>.onrender.com` (or `https://api.example.com`) |
| `NEXT_PUBLIC_SOROBAN_RPC_URL` | `https://soroban-testnet.stellar.org`                            |

4. Deploy, then open the URL: the landing page footer should say **All systems operational**.

The browser only ever talks to the web origin: `/api/*` is proxied to the API, so the session cookie is first-party and the API doesn't need to share a domain with the web app.

## 7. Email for reminders

1. Create an SMTP credential with your provider and verify your sending domain (SPF/DKIM records at your DNS host).
2. Set `SMTP_URL` on the API, e.g. `smtp://resend:<API_KEY>@smtp.resend.com:587` (URL-encode special characters in the password).
3. Redeploy the API. Reminders are checked every minute; each one is sent at most once.

## 8. Custom domains (optional)

1. Vercel → _Domains_ → add `app.example.com`, then create the CNAME it shows.
2. Render → _Custom domains_ → add `api.example.com`, then create the CNAME.
3. Update `WEB_ORIGIN`, `PUBLIC_WEB_URL` and `HOME_DOMAIN` on the API and `API_URL` on Vercel, then redeploy both. Sign-in fails if `HOME_DOMAIN` doesn't match the domain users see.

## 9. Smoke test (10 minutes)

Use two browsers (or profiles), each with Freighter set to **Testnet** and a funded account (https://lab.stellar.org/account/fund).

1. **Freelancer:** sign in → Settings: set a business name → Clients: add a client with your own email.
2. Create an invoice for **5 XLM** due in 3 days → **Issue** → **Copy pay link**.
3. **Payer:** open the link → check the amount, the QR code and "Fingerprint matches" → **Pay with Freighter**, amount `2` → confirm. Status becomes _partially paid_ within seconds.
4. From the payer wallet, send **3 XLM** manually to the destination **with the memo** → within ~10 s the invoice is _paid_.
5. Send **1 XLM with no memo** → it appears under **Payments → Needs review** → assign or dismiss it.
6. If the contract is deployed: issue another invoice → **Anchor on-chain** (freelancer signs) → payer pay page shows "Verified on Stellar" and a _Smart contract_ option → pay.
7. **Download PDF** on both sides. Check the API logs for `reminder` lines (or your inbox, if SMTP is set).

Or run the scripted check against the deployed API:

```bash
API_URL=https://<your-api> pnpm --filter @quittance/api testnet:e2e
```

## 10. Operate it

| Task                  | How                                                                                                                            |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Uptime                | point an uptime monitor (e.g. UptimeRobot, free) at `https://<api>/health` and the web URL                                     |
| Logs                  | Render and Vercel dashboards; search for `ingest`, `reminder`, `failed`                                                        |
| Backups               | Neon keeps point-in-time history; download a dump before risky migrations (`pg_dump`)                                          |
| Deploys               | merging to `main` redeploys both apps; migrations run on API start                                                             |
| Secrets rotation      | changing `JWT_SECRET` logs everyone out; `AUTH_SIGNING_SECRET` can change at any time                                          |
| API downtime > 7 days | Soroban RPC keeps events for about a week: reconcile contract payments made during the gap from the Payments page              |
| Scaling               | keep **one** API instance; to scale out, split the jobs into a worker process first (see Wave issue H4 for ingestion at scale) |

## 11. Stellar Wave submission checklist

- [ ] Repository is **public**, MIT `LICENSE` present
- [ ] README renders well (problem, features, architecture, getting started)
- [ ] CI is **green** on `main` (including the contracts job)
- [ ] Live demo URL works and is linked in the README / repo description
- [ ] Wave issues created: `gh auth login` then `./scripts/create-issues.sh` (preview with `DRY_RUN=1`)
- [ ] Issue templates, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md` in place
- [ ] **Drips Wave GitHub App** installed on the repository (from https://www.drips.network/wave)
- [ ] Repository applied to the **Stellar Wave Program** on Drips; remember that rejected repos cannot re-apply, so submit once everything above is done

---

## Going to mainnet (later)

Don't do this until each item is done:

1. **Audit the contract** and add fuzz/property tests; consider an upgrade or migration strategy.
2. Make the network configurable: replace `STELLAR_NETWORK: z.literal('testnet')` with an enum; use `Networks.PUBLIC`, mainnet Horizon/RPC URLs, and mainnet USDC (`GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN`) via config; remove the "testnet" labels in the UI.
3. Use a paid RPC/Horizon provider with SLAs, and move ingestion to a dedicated worker with alerting.
4. Legal and product work: terms, privacy policy, invoice compliance for your users' jurisdictions, data retention.
5. Load and security testing (rate limits, CSP on the web app, dependency audit).
