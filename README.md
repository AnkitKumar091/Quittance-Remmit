# Quittance

**Invoices that reconcile themselves.** Quittance is open-source invoicing for freelancers on Stellar: create an invoice, share a pay link, get paid in USDC or XLM, and let Quittance match every payment to the right invoice, including instalments, overpayments, wrong-asset payments and mistyped memos.

> Stellar **testnet** only. MIT licensed. Built for the [Stellar Wave Program](https://www.drips.network/wave/stellar).

## Why

Freelancers paid in stablecoins lose hours to bookkeeping. Real clients pay in instalments, forget or mistype the memo, send XLM for a USDC invoice, or pay while your tooling is down. Existing Stellar invoicing tools match on an exact memo and amount and leave everything else to manual work. Payers, meanwhile, can't check that the invoice they're paying is the one that was issued.

Quittance focuses on exactly those gaps:

|                                   |                                                                                                                                                                                                                                                   |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Reconciliation engine**         | Every incoming payment is recorded once, classified (`matched`, `partial`, `overpaid`, `wrong asset`, `no memo`, `unknown reference`, `void invoice`), and either applied to an invoice or put in an **Unmatched inbox** with a one-click assign. |
| **Typo-detecting references**     | Payment references (`Q7K3-M9XP-AB4F`) carry a mod-1021 check value: any single-character typo or adjacent swap is detected, and the intended invoice is suggested instead of silently mismatched.                                                 |
| **Gap-free ingestion**            | Horizon cursors are persisted per account; payments that land while the server is down are picked up on restart, idempotently.                                                                                                                    |
| **On-chain settlement (Soroban)** | Optionally anchor an invoice's SHA-256 fingerprint in the `invoice_settlement` contract. Payers then pay through the contract, which moves tokens straight from payer to freelancer (never custodial) and records instalments atomically.         |
| **Verifiable invoices**           | The pay page recomputes the invoice fingerprint in the browser and reads the contract directly from Soroban RPC, showing "Verified on Stellar", or a warning if anything differs.                                                                 |

## Features

- Wallet sign-in (SEP-10 challenge signed in Freighter, httpOnly session cookie)
- Clients, draft invoices with line items, discount and tax; exact integer money math shared by API and UI
- Issue → invoice number, checked payment reference, sender/client snapshot, content hash, FX snapshot
- Public pay page: Freighter one-click payment (memo or contract), SEP-7 QR code, copyable payment details, live status
- Payment ingestion from Horizon (classic and path payments) and from contract events (Soroban RPC)
- Unmatched inbox with suggestions, manual assign and dismiss
- PDF export (freelancer and public), email reminders (3 days before, on, and 3 days after the due date)
- Fiat-equivalent display (USD, EUR, NGN, KES, …) with the rate frozen at issue time
- Rate limiting, CSRF protection, strict input validation, no keys that control funds on the server

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    W[Next.js web app]
    P[Public pay page]
    F[(Freighter / SEP-7 wallet)]
  end
  subgraph API["NestJS API"]
    R[REST + auth]
    C[Reconciliation]
    HI[Horizon ingester]
    SI[Soroban event ingester]
    RM[Reminders]
  end
  DB[(PostgreSQL)]
  subgraph Stellar testnet
    H[Horizon]
    RPC[Soroban RPC]
    K[[invoice_settlement]]
  end
  W -- /api proxy --> R
  P -- /api proxy --> R
  P -. verify .-> RPC
  F --> H
  F --> RPC --> K
  HI --> H
  SI --> RPC
  HI --> C
  SI --> C
  R --> DB
  C --> DB
```

Details: [docs/architecture.md](docs/architecture.md) · API: [docs/api.md](docs/api.md) · Contract: [docs/contract.md](docs/contract.md)

## Tech stack

| Area     | Choice                                                                                    |
| -------- | ----------------------------------------------------------------------------------------- |
| Monorepo | pnpm workspaces (topological `pnpm -r`)                                                   |
| Web      | Next.js 16 (App Router), React 19, Tailwind CSS 4, `@stellar/freighter-api`               |
| API      | NestJS 11, Prisma 7 (`@prisma/adapter-pg`), PostgreSQL, zod, jose, pdfkit, nodemailer     |
| Shared   | `@quittance/shared`: money, references, totals, canonical hashing, SEP-7, request schemas |
| Contract | Rust, `soroban-sdk` 29                                                                    |
| Tests    | Vitest + fast-check (property tests), supertest e2e against Postgres, `cargo test`        |

## Project structure

```
apps/web               Next.js app: dashboard, invoices, clients, payments inbox, settings, /pay/[reference]
apps/api               NestJS API, Prisma schema and migrations, ingesters, reminders, PDF
  src/auth             SEP-10 sign-in, session guard, CSRF
  src/invoices         drafts, issuing, voiding, anchoring
  src/payments         reconciliation engine and inbox endpoints
  src/ingest           Horizon and Soroban ingesters, scheduler
  src/public           unauthenticated pay-page endpoints
  test/                e2e suites (real Postgres, fake Horizon/RPC)
contracts/             Soroban workspace: invoice_settlement
packages/shared        domain logic used by both web and api
scripts/               setup-env, deploy-contract, testnet e2e, create-issues
docs/                  plan, architecture, API, contract, launch guide, Wave issues
```

## Getting started

### Prerequisites

| Tool                   | Version                     | Notes                                                                                             |
| ---------------------- | --------------------------- | ------------------------------------------------------------------------------------------------- |
| Node.js                | 22.12+ (24 LTS recommended) |                                                                                                   |
| pnpm                   | 10.34.9                     | `npm install -g pnpm@10.34.9`                                                                     |
| PostgreSQL             | 15+                         | `docker compose` (below), or `pnpm --filter @quittance/api exec prisma dev` if you have no Docker |
| Rust + `wasm32v1-none` | stable                      | only for contract work: `rustup target add wasm32v1-none`                                         |
| Stellar CLI            | latest                      | only to deploy the contract                                                                       |
| Freighter              | latest                      | browser wallet, switched to **Testnet**                                                           |

### Run it locally (about 5 minutes)

```bash
git clone https://github.com/<you>/quittance.git && cd quittance
pnpm install
pnpm setup:env      # creates apps/api/.env and apps/web/.env.local with fresh secrets
pnpm db:up          # Postgres on 127.0.0.1:5432 via Docker
pnpm db:migrate     # applies migrations and generates the Prisma client
pnpm dev            # API on :4000, web on :3000
```

Open http://localhost:3000, click **Sign in with Freighter**, and approve the challenge (no fee, nothing is submitted). Fund testnet accounts at https://lab.stellar.org/account/fund. To test a payment, open an issued invoice's pay link in a browser where Freighter uses a _different_ funded testnet account.

<details>
<summary>No Docker? Use Prisma's local Postgres</summary>

```bash
pnpm --filter @quittance/api exec prisma dev -d -n quittance
pnpm --filter @quittance/api exec prisma dev ls   # copy the TCP URLs
```

Put the TCP URL in `DATABASE_URL` and the shadow URL (next port) in `SHADOW_DATABASE_URL` in `apps/api/.env`, then continue with `pnpm db:migrate`.
</details>

The on-chain rail is optional. To enable it, deploy the contract ([docs/contract.md](docs/contract.md)) and set `SETTLEMENT_CONTRACT_ID`.

### Environment variables

`apps/api/.env.example` documents every variable. The important ones:

| Variable                 | Purpose                                                                         |
| ------------------------ | ------------------------------------------------------------------------------- |
| `DATABASE_URL`           | Postgres connection string                                                      |
| `JWT_SECRET`             | ≥ 32 chars; signs session cookies (generated by `pnpm setup:env`)               |
| `AUTH_SIGNING_SECRET`    | Stellar secret seed used **only** to sign SEP-10 challenges; must hold no funds |
| `HOME_DOMAIN`            | domain shown in the wallet at sign-in (`localhost:3000` locally)                |
| `PUBLIC_WEB_URL`         | base URL for pay links in emails and PDFs                                       |
| `SETTLEMENT_CONTRACT_ID` | deployed contract id; empty disables the contract rail                          |
| `SMTP_URL`               | reminders are logged instead of sent when empty                                 |
| `API_URL` (web)          | where the Next.js server proxies `/api/*`                                       |

## Testing

```bash
pnpm lint
pnpm typecheck
pnpm test             # unit + e2e (e2e suites need DATABASE_URL)
pnpm build
pnpm contracts:test   # Soroban contract tests
pnpm contracts:build  # contract WASM
```

The API e2e suites run against a real Postgres with an in-memory Horizon and RPC, covering sign-in, invoices, reconciliation scenarios and the public endpoints. `pnpm --filter @quittance/api testnet:e2e` runs the main flow against the real Stellar testnet (see [docs/architecture.md](docs/architecture.md#testing-against-testnet)).

## Deploying

See **[docs/LAUNCH.md](docs/LAUNCH.md)** for a step-by-step guide to running Quittance publicly (contract deployment, database, API, web, email, domains, smoke tests).

## Roadmap

Planned and open for contributors. Each item is a Wave issue in [docs/wave-issues.md](docs/wave-issues.md):

- On-chain void and partial write-off (`close_invoice`) for anchored invoices
- Pay with any asset (path payments), EURC and a configurable asset list
- Recurring invoices, client statements, CSV export, outbound webhooks
- Unicode fonts in PDFs, custom reminder schedules, pagination and search
- Ledger-wide ingestion via Stellar RPC for scale

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md). Wave contributors: pick an issue labelled `wave`, comment to apply, and wait to be assigned before opening a PR.

## Security

Please report vulnerabilities privately: see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
