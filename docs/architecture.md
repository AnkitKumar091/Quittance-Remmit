# Architecture

## Components

| Component                      | Responsibility                                                                                                                                                                                                                     |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web`                     | Next.js. Authenticated app (dashboard, invoices, clients, payments inbox, settings) and the public `/pay/[reference]` page. Browser calls go to `/api/*`, which Next.js rewrites to the API, so the session cookie is first-party. |
| `apps/api`                     | NestJS REST API under `/v1`, Prisma/PostgreSQL, and in-process background jobs (Horizon ingester, Soroban event ingester, reminders). Holds no keys that control funds.                                                            |
| `packages/shared`              | Pure TypeScript used by both apps: money (bigint stroops), payment references, totals, canonical hashing, SEP-7 URIs, zod request schemas.                                                                                         |
| `contracts/invoice_settlement` | Soroban contract for anchoring invoice hashes and settling payments payer → payee.                                                                                                                                                 |

## Main flow

```mermaid
sequenceDiagram
  actor F as Freelancer
  actor C as Client (payer)
  participant W as Web
  participant A as API
  participant H as Horizon
  F->>W: create draft, issue
  W->>A: POST /v1/invoices, /issue
  A->>A: number, reference (Q…+check), snapshots, sha256 hash, FX snapshot, reminders
  F-->>C: share /pay/Q7K3M9XPAB4F
  C->>W: open pay page
  W->>A: GET /v1/public/invoices/:ref
  C->>W: Pay with Freighter
  W->>A: POST payment-tx (payer, amount)
  A-->>W: unsigned XDR (payment + text memo)
  W->>C: Freighter signs
  W->>A: POST submit (signed XDR)
  A->>A: validate destination, asset, memo
  A->>H: submit
  A->>H: ingest payee account from saved cursor
  A->>A: classify + apply → PAID
```

Payments made outside the pay page (another wallet, an exchange, SEP-7 QR) are picked up by the Horizon ingester within `INGEST_INTERVAL_MS`.

## Reconciliation

Every payment becomes exactly one `Payment` row (unique key `op:<horizon op id>` or `event:<rpc event id>`), so re-ingesting is harmless.

**Classic payments** (Horizon `payment`, `path_payment_strict_receive`, `path_payment_strict_send`, successful, incoming):

| Situation                                                                | Status / reason                 | Effect                                                                           |
| ------------------------------------------------------------------------ | ------------------------------- | -------------------------------------------------------------------------------- |
| Memo is a valid reference of an invoice paid to this account, same asset | `MATCHED / REFERENCE`           | counted                                                                          |
| …but invoice is void                                                     | `UNMATCHED / INVOICE_VOID`      | suggestion = that invoice                                                        |
| …but different asset                                                     | `UNMATCHED / WRONG_ASSET`       | suggestion = that invoice                                                        |
| Memo fails the checksum                                                  | `UNMATCHED / UNKNOWN_REFERENCE` | suggestion if exactly one open invoice is one substitution or transposition away |
| Memo looks like an invoice number (`INV-7`, `inv 0007`)                  | `UNMATCHED / UNKNOWN_REFERENCE` | suggestion by number                                                             |
| No memo                                                                  | `UNMATCHED / NO_REFERENCE`      | —                                                                                |

Nothing is auto-matched on a guess: suggestions need one click in the inbox. An invoice's `amountPaid` is always recomputed as the sum of its `MATCHED` + `MANUAL` payments, and its status follows: `OPEN → PARTIALLY_PAID → PAID / OVERPAID`.

**Contract payments** come from `invoice_paid` events and are matched by `(issuer, content hash)`. Events for issuers who aren't Quittance users are ignored, because the contract is permissionless. SAC transfers appear on Horizon as `invoke_host_function` and are deliberately skipped there, so contract payments are never double-counted.

**Cursors.** When an account is first tracked (sign-up, payout-account change, issuing), its cursor is set to the newest existing payment, so history from before sign-up is never imported. After that the cursor is saved after each page. A crash between recording and saving only causes harmless re-reads.

## Payment references

`Q` + 9 Crockford base32 symbols (45 random bits) + 2 check symbols, where the check value is `body mod 1021`. Because 1021 is prime and larger than any single-symbol difference times its weight, every single-symbol substitution and every adjacent transposition inside the body changes the check value. Input is normalised (case, `O→0`, `I/L→1`, separators). Text memos are limited to 28 bytes; references use 12.

## Content hash

`sha256(canonicalJson(invoice))`, where the canonical form (see `packages/shared/src/canonical.ts`) includes issuer, payee, sender name, number, reference, asset, bill-to snapshot, items, all amounts as decimal strings, dates and notes, with sorted keys and no whitespace. The API computes it at issue time; the pay page recomputes it in the browser and, for anchored invoices, compares against contract storage read directly from Soroban RPC.

## Background jobs

`IngestScheduler` runs three idempotent jobs with overlap protection:

| Job              | Interval                   | Notes                                                                                                                               |
| ---------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Horizon ingester | `INGEST_INTERVAL_MS` (5 s) | all users' payout accounts + payees of open invoices; ≤ 10 pages per account per run                                                |
| Soroban ingester | `INGEST_INTERVAL_MS`       | only when `SETTLEMENT_CONTRACT_ID` is set; resets to the latest ledger (with an error log) if the cursor falls out of RPC retention |
| Reminders        | 60 s                       | claims each reminder row before sending; up to 5 attempts; skips paid/void invoices                                                 |

They run inside the API process, which assumes **one API instance**. Running several instances is safe for correctness (unique keys, claims) but wasteful. See `docs/LAUNCH.md`.

## Data model

See `apps/api/prisma/schema.prisma`. Money columns are `BigInt` stroops; quantities are integer thousandths. Issued invoices snapshot `fromName`, `billTo*`, `payeeAccount` and `fxSnapshot`, so later edits never change them.

## Testing against testnet

```bash
# terminal 1: API with ingestion enabled
pnpm --filter @quittance/api dev
# terminal 2: funds two fresh accounts with Friendbot, signs in, issues a 5 XLM invoice,
# pays 2 + 3 XLM with the reference memo, and waits for PARTIALLY_PAID then PAID
pnpm --filter @quittance/api testnet:e2e
```
