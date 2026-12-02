# Wave issue backlog

22 scoped tasks for the Stellar Wave Program: **8 Trivial, 9 Medium, 5 High**. Each describes work that is **not done yet** and can be finished in 1–3 days by someone new to the repo. `scripts/create-issues.sh` creates them on GitHub from this file. Keep the `## [ID] Title` and `**Labels:**` lines intact.

Common rules for every issue: comment to apply and wait to be assigned; follow [CONTRIBUTING.md](../CONTRIBUTING.md); `pnpm lint && pnpm typecheck && pnpm test` must pass.

---

## [T1] Duplicate an invoice as a new draft

**Labels:** wave, wave:trivial, good first issue, area:api, area:web
**Complexity:** Trivial (100 pts)

### Context

Freelancers often bill the same client for similar work. Today they must retype every line item.

### Acceptance criteria

- [ ] `POST /v1/invoices/:id/duplicate` creates a new `DRAFT` with the same client, asset, line items, discount, tax and notes, and a due date 14 days from today
- [ ] Works for any status, including void; never copies number, reference, hash, payments or FX snapshot
- [ ] Returns `404` for other users' invoices
- [ ] "Duplicate" button on the invoice detail page that navigates to the new draft

### Files

`apps/api/src/invoices/invoices.service.ts`, `invoices.controller.ts`, `apps/web/src/app/(app)/invoices/[id]/page.tsx`, `docs/api.md`

### Suggested approach

Reuse `draftData()` by mapping stored line items back to an `InvoiceDraft`.

### Tests

e2e in `apps/api/test/invoices.e2e.test.ts`: duplicate an issued invoice and assert the copy is a draft with equal totals and new id; cross-user `404`.

---

## [T2] Unassign a manually assigned payment

**Labels:** wave, wave:trivial, good first issue, area:api, area:web
**Complexity:** Trivial (100 pts)

### Context

If a freelancer assigns a payment from the Unmatched inbox to the wrong invoice, there is no way back.

### Acceptance criteria

- [ ] `POST /v1/payments/:id/unassign` moves a `MANUAL` payment back to `UNMATCHED` (keeping its original `matchReason` is not required; use `UNKNOWN_REFERENCE` if needed) and recomputes the invoice
- [ ] `409` for `MATCHED` (automatic) payments; `404` for other users
- [ ] A `PAYMENT_UNASSIGNED` invoice event is recorded
- [ ] "Undo" action next to manually assigned payments on the invoice detail page

### Files

`apps/api/src/payments/reconciliation.service.ts`, `payments.controller.ts`, invoice detail page

### Tests

e2e in `reconciliation.e2e.test.ts`: assign → unassign → invoice back to `OPEN`; automatic match → `409`.

---

## [T3] Restore archived clients

**Labels:** wave, wave:trivial, good first issue, area:api, area:web
**Complexity:** Trivial (100 pts)

### Context

`DELETE /v1/clients/:id` archives a client, but nothing un-archives it and the UI can't show archived clients.

### Acceptance criteria

- [ ] `POST /v1/clients/:id/restore` clears `archivedAt` (`404` for other users)
- [ ] Clients page gets a "Show archived" toggle and a "Restore" action
- [ ] Archived clients stay out of the invoice form's client picker

### Files

`apps/api/src/clients/clients.controller.ts`, `apps/web/src/app/(app)/clients/page.tsx`

### Tests

e2e: archive → restore → appears in default list; other user `404`.

---

## [T4] Search invoices by number or client

**Labels:** wave, wave:trivial, good first issue, area:api, area:web
**Complexity:** Trivial (100 pts)

### Context

The invoice list only filters by status.

### Acceptance criteria

- [ ] `GET /v1/invoices?q=` matches invoice number, reference or bill-to/client name (case-insensitive, max 100 chars, validated with zod)
- [ ] Debounced search box on the invoices page that combines with the status filter

### Files

`packages/shared/src/schemas.ts` (`invoiceListQuerySchema`), `invoices.service.ts`, `apps/web/src/app/(app)/invoices/page.tsx`

### Tests

Schema unit test (length limit); e2e for number, client-name and reference matches.

---

## [T5] Not-found and error pages for the web app

**Labels:** wave, wave:trivial, good first issue, area:web
**Complexity:** Trivial (100 pts)

### Context

An unknown pay link renders Next.js' default 404, and a failed API call during server rendering shows the default error screen.

### Acceptance criteria

- [ ] `app/pay/[reference]/not-found.tsx` explains that the link is invalid or the invoice was not issued, without leaking whether a reference exists
- [ ] `app/error.tsx` and `app/(app)/error.tsx` with a retry button (`reset()`)
- [ ] Both are accessible (heading, focusable action) and work in dark mode

### Files

`apps/web/src/app/**`

### Tests

Vitest + Testing Library render tests, or a Playwright check if M9 has landed.

---

## [T6] Show the reminder schedule on an invoice

**Labels:** wave, wave:trivial, good first issue, area:api, area:web
**Complexity:** Trivial (100 pts)

### Context

Reminders are scheduled on issue, but freelancers can't see when they go out or whether one failed.

### Acceptance criteria

- [ ] `GET /v1/invoices/:id/reminders` returns `[{kind, scheduledFor, sentAt, attempts, error}]` (owner only)
- [ ] Invoice detail page lists them with states: scheduled / sent / skipped / failed

### Files

`invoices.controller.ts`, invoice detail page, `docs/api.md`

### Tests

e2e: invoice with client email → three reminders; other user `404`.

---

## [T7] Validate production URL settings at startup

**Labels:** wave, wave:trivial, good first issue, area:api
**Complexity:** Trivial (100 pts)

### Context

A misconfigured production deploy (for example `HOME_DOMAIN` not matching the web host, or `PUBLIC_WEB_URL` on http) breaks sign-in or produces bad pay links, and only shows up at runtime.

### Acceptance criteria

- [ ] When `NODE_ENV=production`: `PUBLIC_WEB_URL` is required and must be https; `HOME_DOMAIN` must equal its host; `WEB_ORIGIN` must be https
- [ ] Clear error messages listing every problem (the existing `loadEnv` style)

### Files

`apps/api/src/config/env.ts` (zod `superRefine`), `env.test.ts`, `docs/LAUNCH.md`

### Tests

Unit tests for each rule, plus a valid production config.

---

## [T8] Deep health check for Horizon and Soroban RPC

**Labels:** wave, wave:trivial, good first issue, area:api
**Complexity:** Trivial (100 pts)

### Context

`/health` checks only Postgres. Operators can't tell if ingestion is stalled because Horizon or RPC is unreachable.

### Acceptance criteria

- [ ] `GET /health?deep=true` also reports `horizon` and `rpc` (`up`/`down`, latency ms) and the age of the oldest ingest cursor update
- [ ] Each check has a 3 s timeout; `503` only when the DB is down (dependencies degrade to `"status":"degraded"`)
- [ ] Plain `/health` stays fast and unchanged

### Files

`apps/api/src/health/*`

### Tests

Unit tests with stubbed Horizon/RPC (up, down, timeout).

---

## [M1] CSV export of invoices and payments

**Labels:** wave, wave:medium, area:api, area:web
**Complexity:** Medium (150 pts)

### Context

Freelancers need to hand data to their accountant.

### Acceptance criteria

- [ ] `GET /v1/exports/invoices.csv?from=&to=` and `/v1/exports/payments.csv` (owner only, date range validated, max 1 year)
- [ ] RFC 4180 quoting; formula-injection protection (prefix cells starting with `= + - @` with `'`)
- [ ] Columns documented in `docs/api.md`; amounts as decimal strings with asset code
- [ ] Export buttons on the invoices and payments pages

### Files

New `apps/api/src/exports/`, web pages, docs

### Tests

Unit tests for the CSV encoder (quotes, newlines, injection); e2e for both endpoints.

---

## [M2] Recurring invoices

**Labels:** wave, wave:medium, area:api, area:web
**Complexity:** Medium (150 pts)

### Context

Retainer clients are billed the same amount every month.

### Acceptance criteria

- [ ] A draft can be turned into a recurring template (monthly or weekly, start date, optional end date, auto-issue on/off)
- [ ] A scheduled job (same pattern as `RemindersService`, claim-then-act) creates the next invoice exactly once per period
- [ ] Templates can be paused and deleted; the UI lists upcoming runs

### Files

Prisma schema + migration, new `apps/api/src/recurring/`, `ingest.scheduler.ts`, web pages

### Tests

Unit tests for next-run date calculation (month ends, leap years); e2e that running the job twice creates one invoice.

---

## [M3] Configurable asset list with EURC support

**Labels:** wave, wave:medium, area:api, area:shared, area:web
**Complexity:** Medium (150 pts)

### Context

Assets are hard-coded to XLM and USDC (`packages/shared/src/stellar.ts`, `ASSET_CODES`).

### Acceptance criteria

- [ ] `ASSETS` env (for example `XLM,USDC:G...,EURC:G...`) validated at startup; testnet EURC documented
- [ ] `GET /v1/config/assets` for the web form; schemas accept only configured codes
- [ ] FX display works for EURC (CoinGecko id `euro-coin`)
- [ ] Existing XLM/USDC behaviour unchanged by default

### Files

`packages/shared` (schemas, stellar), `apps/api/src/config/env.ts`, `stellar.service.ts`, `fx.service.ts`, invoice form

### Tests

Env parsing unit tests; e2e creating and reconciling a EURC invoice with `FakeHorizon`.

---

## [M4] Unicode fonts in PDFs

**Labels:** wave, wave:medium, area:api
**Complexity:** Medium (150 pts)

### Context

PDFs use the built-in Helvetica (Latin-1 only), so `pdfSafe()` replaces characters such as `₦`, `ł` or CJK names with `?`.

### Acceptance criteria

- [ ] Embed an OFL-licensed font (for example Noto Sans regular + bold) from `apps/api/assets/fonts`, with license file
- [ ] Remove the lossy replacement; names in Polish, Yoruba (with diacritics) and Japanese render correctly
- [ ] PDF size stays under 300 KB for a one-page invoice (font subsetting)

### Files

`apps/api/src/pdf/pdf.service.ts`, `nest-cli.json` (copy assets on build)

### Tests

Unit test asserting the font is embedded and text extraction (for example with `pdfjs-dist`) returns the original Unicode.

---

## [M5] Cursor pagination for list endpoints

**Labels:** wave, wave:medium, area:api, area:web
**Complexity:** Medium (150 pts)

### Context

`/v1/invoices`, `/v1/payments` and `/v1/clients` return at most 500 rows with no way to see more.

### Acceptance criteria

- [ ] `?limit=` (1–100, default 50) and `?cursor=` on the three endpoints; response `{items, nextCursor}` (breaking change: update the web client)
- [ ] Stable ordering with a tiebreaker (`createdAt`, `id`)
- [ ] "Load more" in the web lists

### Files

Controllers, `packages/shared/src/schemas.ts`, `apps/web/src/lib/use-api.ts`, list pages, `docs/api.md`

### Tests

e2e paging through 120 invoices with no duplicates or gaps, including equal timestamps.

---

## [M6] Signed outbound webhooks

**Labels:** wave, wave:medium, area:api, area:web
**Complexity:** Medium (150 pts)

### Context

Freelancers using other tools want to be notified when an invoice is paid.

### Acceptance criteria

- [ ] Users register one HTTPS endpoint in Settings; a secret is generated and shown once
- [ ] Events `invoice.issued`, `invoice.paid`, `invoice.partially_paid`, `payment.unmatched` delivered as JSON with an `X-Quittance-Signature` HMAC-SHA256 header and timestamp
- [ ] Retries with exponential backoff (max 6), delivery log visible in Settings
- [ ] SSRF protection: reject private, loopback and link-local addresses

### Files

Prisma schema + migration, new `apps/api/src/webhooks/`, hooks in `reconciliation.service.ts` / `invoices.service.ts`, settings page

### Tests

Unit tests for signing and SSRF checks; e2e with a local HTTP receiver.

---

## [M7] Client statement PDF

**Labels:** wave, wave:medium, area:api, area:web
**Complexity:** Medium (150 pts)

### Context

Clients ask for a statement of all invoices and what is still owed.

### Acceptance criteria

- [ ] `GET /v1/clients/:id/statement.pdf?from=&to=` lists issued invoices with totals, paid and balance per asset, and an overall balance per asset
- [ ] Download button on the Clients page

### Files

`apps/api/src/pdf/`, `clients.controller.ts`, clients page

### Tests

Service-level test of the statement data (balances across assets and partial payments); e2e that the endpoint returns a PDF and `404` for others.

---

## [M8] Custom reminder schedule and message

**Labels:** wave, wave:medium, area:api, area:web
**Complexity:** Medium (150 pts)

### Context

Reminders are fixed at -3, 0 and +3 days with a built-in text (`apps/api/src/reminders/schedule.ts`).

### Acceptance criteria

- [ ] Per-user settings: offsets in days (−30…+60, up to 5) and an optional custom message (max 500 chars, plain text, escaped in HTML)
- [ ] Per-invoice "Don't send reminders" switch
- [ ] Changing settings affects only invoices issued afterwards

### Files

Prisma schema + migration, `schedule.ts`, `reminders.service.ts`, `invoices.service.ts`, settings page

### Tests

Unit tests for `planReminders` with custom offsets; e2e for the opt-out; HTML escaping test.

---

## [M9] Playwright end-to-end tests for the web app

**Labels:** wave, wave:medium, area:web, area:ci
**Complexity:** Medium (150 pts)

### Context

The web app has only unit tests; UI regressions aren't caught in CI.

### Acceptance criteria

- [ ] Playwright suite (`apps/web/e2e`) against the built web app and API, with Postgres in CI
- [ ] Freighter is stubbed with an injected `window.freighter` test shim driven by a test keypair (no extension needed)
- [ ] Covers: sign-in, create client, create and issue invoice, open the pay link, see the amount, QR and memo; the unmatched inbox renders a seeded payment
- [ ] New CI job; traces uploaded on failure

### Files

`apps/web/e2e/*`, `apps/web/playwright.config.ts`, `.github/workflows/ci.yml`

### Tests

The suite itself; it must pass three runs in a row in CI.

---

## [H1] Void anchored invoices on-chain

**Labels:** wave, wave:high, area:api, area:web, area:contracts
**Complexity:** High (200 pts)

### Context

`POST /v1/invoices/:id/void` returns `409` for anchored invoices because the contract entry would stay `Open` and still accept payments.

### Acceptance criteria

- [ ] `POST /v1/invoices/:id/void/prepare` returns a simulated `void_invoice` transaction; `.../void/confirm` validates, submits, re-reads contract state (`Voided`) and only then marks the invoice `VOID`
- [ ] Same validation rigour as `AnchorService` (source, contract id, function, args)
- [ ] UI: "Void" for anchored invoices goes through Freighter
- [ ] Ingest `invoice_voided` events so a void done outside the app is reflected

### Files

`apps/api/src/invoices/anchor.service.ts` (or a new `onchain.service.ts`), `soroban-ingester.service.ts`, invoice detail page, `docs/api.md`

### Tests

Unit tests of transaction validation with locally built XDR; e2e with stubbed RPC; event decoding test.

---

## [H2] Partial write-off with `close_invoice`

**Labels:** wave, wave:high, area:contracts, area:api, area:web
**Complexity:** High (200 pts)

### Context

A partially paid invoice can't be closed: the client negotiated a discount, or the remainder is uncollectable.

### Acceptance criteria

- [ ] Contract: `close_invoice(issuer, id)` (issuer auth), allowed when `Open` and `paid > 0`; new status `Closed`, which rejects further payments; event `invoice_closed`
- [ ] Contract tests for success, auth failure, not-open and no-payments cases
- [ ] API: new invoice status `WRITTEN_OFF` with the written-off amount recorded; works for non-anchored invoices off-chain and for anchored ones via prepare/confirm
- [ ] Reconciliation: payments arriving after write-off go to the inbox as `INVOICE_CLOSED`

### Files

`contracts/invoice_settlement/src/*`, Prisma schema + migration, invoices service/controller, reconciliation, web, `docs/contract.md`

### Tests

Contract tests; e2e for both rails; reconciliation scenario.

---

## [H3] Pay with any asset via path payments

**Labels:** wave, wave:high, area:api, area:web
**Complexity:** High (200 pts)

### Context

A client holding only XLM can't pay a USDC invoice without swapping first. Reconciliation already understands `path_payment_strict_receive` (the destination amount counts), but the pay page can only build plain payments.

### Acceptance criteria

- [ ] `POST payment-tx` accepts `sendAsset`; the API finds a path with Horizon `strict-receive-paths` and builds `pathPaymentStrictReceive` with the reference memo and a `sendMax` slippage of 1% (configurable)
- [ ] Pay page shows a quote (estimated source amount, path) that refreshes every 15 s and expires
- [ ] Submit validation accepts exactly one path payment to the payee with the right destination asset, amount and memo
- [ ] Clear errors when no path exists

### Files

`apps/api/src/public/public.service.ts`, `packages/shared/src/schemas.ts`, `pay-view.tsx`

### Tests

Unit tests for path selection and submit validation with locally built XDR; e2e reconciliation of a path-payment record via `FakeHorizon`.

---

## [H4] Ledger-wide ingestion with Stellar RPC

**Labels:** wave, wave:high, area:api
**Complexity:** High (200 pts)

### Context

The Horizon ingester polls once per tracked account (`horizon-ingester.service.ts`), which scales linearly with users and depends on Horizon.

### Acceptance criteria

- [ ] A new ingester reads ledgers sequentially with RPC `getTransactions`, decodes payment and path-payment operations whose destination is any tracked account, and feeds `ReconciliationService.recordClassic` with the same unique keys
- [ ] A single persisted ledger cursor; batches of ≤ 200 ledgers; no gaps or duplicates across restarts
- [ ] Feature flag `INGEST_SOURCE=horizon|rpc` (default horizon); documented retention caveat
- [ ] Benchmark note in the PR: requests per minute for 1,000 tracked accounts, before and after

### Files

New `apps/api/src/ingest/rpc-ingester.service.ts`, `ingest.scheduler.ts`, env, docs

### Tests

Unit tests decoding recorded `getTransactions` fixtures (payment, path payment, muxed destination, failed tx); e2e parity test: the same fixture through both ingesters yields identical ledgers.

---

## [H5] Contract refunds recorded against invoices

**Labels:** wave, wave:high, area:contracts, area:api, area:web
**Complexity:** High (200 pts)

### Context

Overpaid invoices (`OVERPAID`) have no way to return the excess, and refunds aren't tracked.

### Acceptance criteria

- [ ] Contract: `refund(issuer, id, to, amount)`, authorised by the **payee**; transfers payee → `to`; tracks `refunded` (≤ paid); event `invoice_refunded`; checked math and tests for every error path
- [ ] API: refund flow (prepare/confirm) for anchored invoices; refunds stored as negative ledger entries so `amountPaid` and status recompute correctly (for example `OVERPAID` → `PAID`)
- [ ] Classic rail: record a refund made as a regular payment from the payee with memo `R<reference>` (ingested from Horizon as outgoing)
- [ ] UI: "Refund excess" on overpaid invoices

### Files

`contracts/invoice_settlement/src/*`, reconciliation, ingesters, invoices module, web, docs

### Tests

Contract tests; reconciliation e2e for both rails.
