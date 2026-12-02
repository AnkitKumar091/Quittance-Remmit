# Phase 0 — Research & Plan

> Status: **approved 2026-11-17**. Implementation tracked phase by phase.
> Working name: **Quittance** (a _quittance_ is a written release from a debt, i.e. a receipt). See §9 for why not "stella-pay".

---

## 1. Prior art (searched 2026-11-17)

| Project                                                                 | What it is                                                                                     | Overlap with this brief                           | What it does **not** do                                                                                                                                                                                                                                       |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [link2pay](https://link2pay.github.io/docs-link2pay/guide/introduction) | Stellar invoicing: line items, tax, discount, `/pay/{id}` links, XLM/USDC/EURC, client records | **High** — invoice + link + memo match            | No Soroban. Matching = exact text memo **and** `amount >= total`; underpayment rejected; missing/wrong memo ⇒ manual. Horizon polled from `cursor('now')` (payments while the worker is down are skipped). No reminders, no fiat display. PDF only mentioned. |
| [Invoisio](https://github.com/Kaylahray/Invoisio) (MIT)                 | AI-assisted invoicing, Next.js + NestJS + Prisma + Soroban                                     | **High** — same stack, memo reconciliation, SEP-7 | Contract is an **admin-written payment attestation** (`record_payment` by backend), not payer settlement. PDF/multi-asset on roadmap. No partial payments, reminders, line items described.                                                                   |
| [QuickEx](https://github.com/malik203/QiuckEx)                          | Username payment links, amount + memo + QR                                                     | Medium — payment links                            | No invoices, line items, or reconciliation.                                                                                                                                                                                                                   |
| StarInvoice, SwiftPay, Trellis                                          | Freelance **escrow**                                                                           | Low                                               | Custodial escrow/milestones; we never hold funds.                                                                                                                                                                                                             |
| LiquiFact, ILN, StellarSettle, InvoFi, TradeFlow                        | Invoice **factoring / tokenization**                                                           | Low                                               | Financing, not collection & reconciliation.                                                                                                                                                                                                                   |

**Honest read:** "create invoice → share link → match memo" is already done twice on Stellar. A repo that only does that again risks rejection as a duplicate. The gap that nobody fills is **what happens when the payment doesn't match perfectly** and **whether the payer can trust the invoice**. That is what Quittance centres on.

## 2. Problem statement

Freelancers paid in USDC/XLM lose hours to bookkeeping because real clients:

- pay in **instalments**, or overpay, or send XLM for a USDC invoice;
- **mistype the memo**, omit it, or pay from an exchange that strips it;
- pay while the invoicing backend is down (and existing tools skip those payments).

Every one of those becomes a manual hunt through a block explorer. Payers, meanwhile, have no way to check that the invoice they're paying is the one that was issued.

## 3. Differentiators (the reason this repo should exist)

1. **Reconciliation engine, not a memo lookup.** Every incoming payment lands in a per-account **payment ledger** and is classified: `MATCHED`, `PARTIAL`, `OVERPAID`, `WRONG_ASSET`, `NO_REFERENCE`, `UNKNOWN_REFERENCE`, `INVOICE_VOID`. Anything not cleanly matched goes to an **Unmatched inbox** where the freelancer assigns it with one click. Invoice balance is the sum of its ledger, so instalments just work.
2. **Typo-detecting payment references.** References are Crockford base32 with a **mod-37 check symbol** (e.g. `7K3M9XPAB` + check). Single-character typos and adjacent transpositions are detected; `O/0`, `I/L/1` confusion is normalised. A near-miss memo gets a _suggested_ invoice in the inbox instead of silently failing.
3. **Gap-free ingestion.** Horizon paging tokens are persisted per account; on restart the ingester resumes exactly where it stopped. Ingestion is idempotent (`txHash:opIndex` unique key).
4. **Optional on-chain settlement rail (Soroban).** A freelancer can _anchor_ an invoice: its canonical content hash is registered on-chain under their address. Payers can then pay through the contract, which transfers the token **directly payer → freelancer** (non-custodial, no escrow) and records partial payments atomically. These payments are reconciled from contract events — no memo needed, no ambiguity.
5. **Verifiable invoices.** The pay page recomputes the invoice's canonical hash in the browser and checks it against the on-chain record, showing "Verified on Stellar" or a tamper warning.
6. **Freelancer ops:** PDF export, scheduled email reminders (before due / on due / overdue), fiat-equivalent display with the rate snapshot frozen at issue time.

## 4. Target users

- **Freelancers & contractors** paid in USDC (strong fit in NG, KE, PH, AR, where Stellar USDC rails and anchors exist) who already use Freighter/LOBSTR/xBull.
- **Small agencies** issuing many invoices with instalment plans.
- **Payers** (their clients): need a no-signup pay page that works from a wallet or an exchange withdrawal.

## 5. Scope

### MVP (will be fully implemented, tested, and documented)

| #   | Feature                            | Notes                                                                                                                                                                                                                                                                              |
| --- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M1  | Wallet sign-in                     | SEP-10-style challenge transaction signed in Freighter → short-lived JWT in httpOnly cookie. Nonce stored server-side, single use.                                                                                                                                                 |
| M2  | Profile                            | Display/business name, receiving account (defaults to sign-in account), default asset, fiat display currency.                                                                                                                                                                      |
| M3  | Clients                            | CRUD + archive.                                                                                                                                                                                                                                                                    |
| M4  | Invoices                           | Draft with line items, discount, tax (basis points). All money is `bigint` in 7-decimal stroops via `packages/shared`; no floats anywhere. **Issue** locks content, assigns number + checked reference, computes content hash, snapshots FX rate. **Void** (only if nothing paid). |
| M5  | Public pay page `/pay/{reference}` | Invoice view, remaining balance, SEP-7 URI + QR, one-click Freighter payment (classic payment + text memo), "Pay via contract" when anchored, fiat equivalent, live status.                                                                                                        |
| M6  | Reconciliation                     | Horizon ingester (persisted cursor), classifier, payment ledger, status machine `OPEN → PARTIALLY_PAID → PAID / OVERPAID`, Unmatched inbox (assign / dismiss), near-miss suggestions.                                                                                              |
| M7  | Soroban settlement                 | `invoice_settlement` contract; anchor flow (tx built by API, signed in Freighter, verified by API reading contract state — client is never trusted); Soroban RPC event ingester.                                                                                                   |
| M8  | PDF export                         | Server-rendered (pdfkit, MIT) with line items, payment QR, paid/outstanding.                                                                                                                                                                                                       |
| M9  | Reminders                          | Per-invoice schedule; SMTP via nodemailer (MIT); Mailpit in Docker Compose for local dev; idempotent send log.                                                                                                                                                                     |
| M10 | Multi-currency display             | Rates provider (CoinGecko simple-price for XLM/USDC→USD, Frankfurter/ECB for USD→fiat), 5-min DB cache, snapshot stored on invoice. **Display only** — payment is always in the invoice asset.                                                                                     |

Assets in MVP: **XLM** and **testnet USDC** (allowlist in config). Network: **testnet only**.

### Later (roadmap → Wave issues; deliberately _not_ stubbed in code)

Recurring invoices · EURC & custom asset allowlist · "pay with any asset" via path payments · partial write-off (`close_invoice`) in contract · contract-based refunds · outbound webhooks · CSV/accounting export · client statements PDF · late fees · credit notes · invoice templates & branding · i18n/number formatting · team/org accounts · Stellar RPC ledger-wide ingestion (scaling past per-account Horizon cursors) · mainnet deployment guide · Telegram notifications · SEP-24 off-ramp link.

## 6. Architecture

```mermaid
flowchart LR
  subgraph Browser
    FW[Freelancer UI<br/>Next.js]
    PP[Public pay page<br/>/pay/:reference]
    W[(Freighter / SEP-7 wallet)]
  end

  subgraph API["apps/api (NestJS)"]
    REST[REST controllers<br/>auth · clients · invoices · public · payments]
    REC[Reconciliation service<br/>classifier + ledger]
    HI[Horizon ingester<br/>persisted cursor]
    SI[Soroban event ingester]
    RM[Reminder scheduler]
    FX[FX rates refresher]
    PDF[PDF renderer]
  end

  DB[(PostgreSQL<br/>Prisma)]
  SMTP[(SMTP / Mailpit)]
  RATES[(CoinGecko · Frankfurter)]

  subgraph Stellar testnet
    H[Horizon]
    RPC[Soroban RPC]
    C[[invoice_settlement<br/>contract]]
    SAC[[Token SACs<br/>XLM · USDC]]
  end

  FW -- JWT cookie --> REST
  PP -- public, read-only --> REST
  FW -. sign tx .-> W
  PP -. sign tx .-> W
  W -- classic payment + memo --> H
  W -- pay / create_invoice --> RPC --> C --> SAC
  REST --> DB
  REST --> PDF
  HI -- payments for account --> H
  SI -- getEvents --> RPC
  HI --> REC
  SI --> REC
  REC --> DB
  RM --> DB
  RM --> SMTP
  FX --> RATES
  FX --> DB
```

Key properties:

- **Non-custodial.** The API holds **no Stellar secret keys**. Every transaction is signed in the user's wallet.
- **Server is the source of truth for totals.** Clients send line items; the API recomputes everything. Contract state is re-read by the API before an invoice is marked anchored.
- Background jobs run inside the API process via `@nestjs/schedule` (justification: one deployable for contributors; jobs are idempotent so they can move to a worker process later).

## 7. Data model (Prisma, abbreviated)

```prisma
enum InvoiceStatus { DRAFT OPEN PARTIALLY_PAID PAID OVERPAID VOID }
enum PaymentSource { CLASSIC CONTRACT }
enum MatchStatus   { MATCHED MANUAL UNMATCHED DISMISSED }
enum MatchReason   { REFERENCE CONTRACT_EVENT NO_REFERENCE UNKNOWN_REFERENCE WRONG_ASSET INVOICE_VOID INVOICE_DRAFT }
enum ReminderKind  { BEFORE_DUE ON_DUE OVERDUE }

model User {
  id             String   @id @default(cuid())
  account        String   @unique          // G... sign-in account
  payoutAccount  String                    // receiving account
  displayName    String?
  businessName   String?
  fiatCurrency   String   @default("USD")  // ISO 4217
  invoiceSeq     Int      @default(0)
  clients        Client[]
  invoices       Invoice[]
  createdAt      DateTime @default(now())
}

model AuthNonce { id String @id; account String; expiresAt DateTime; usedAt DateTime? }

model Client {
  id String @id @default(cuid()); ownerId String; owner User @relation(...)
  name String; email String?; company String?; address String?; archivedAt DateTime?
  invoices Invoice[]
}

model Invoice {
  id            String        @id @default(cuid())
  ownerId       String
  clientId      String?
  number        String                    // "INV-0007", unique per owner
  reference     String?       @unique     // checked base32, set on issue; used as memo
  status        InvoiceStatus @default(DRAFT)
  assetCode     String                    // "XLM" | "USDC"
  assetIssuer   String?
  payeeAccount  String
  subtotal      BigInt                    // stroops
  discount      BigInt        @default(0)
  taxBps        Int           @default(0) // 0..10000
  taxAmount     BigInt        @default(0)
  total         BigInt
  amountPaid    BigInt        @default(0) // derived from ledger, cached
  issueDate     DateTime?
  dueDate       DateTime
  notes         String?
  contentHash   Bytes?                    // sha256(JCS(invoice)) set on issue
  anchoredAt    DateTime?
  anchorTxHash  String?
  fxSnapshot    Json?                     // { quote:"USD", rate:"0.1234", source, at }
  lineItems     LineItem[]
  payments      Payment[]
  reminders     Reminder[]
  events        InvoiceEvent[]
  @@unique([ownerId, number])
  @@index([ownerId, status])
}

model LineItem {
  id String @id @default(cuid()); invoiceId String; position Int
  description String; quantityMilli Int /* 1.5 => 1500 */; unitPrice BigInt; amount BigInt
}

model Payment {
  id               String        @id @default(cuid())
  uniqueKey        String        @unique   // "txHash:opIndex" or contract event id
  source           PaymentSource
  txHash           String
  fromAccount      String
  toAccount        String
  assetCode        String
  assetIssuer      String?
  amount           BigInt
  memo             String?
  ledger           Int
  closedAt         DateTime
  invoiceId        String?
  matchStatus      MatchStatus
  matchReason      MatchReason
  suggestedInvoiceId String?
  createdAt        DateTime @default(now())
  @@index([toAccount, matchStatus])
}

model IngestCursor { id String @id /* "horizon:G..." | "soroban:C..." */; cursor String; updatedAt DateTime @updatedAt }
model Reminder     { id String @id; invoiceId String; kind ReminderKind; scheduledFor DateTime; sentAt DateTime?; error String?; @@unique([invoiceId, kind]) }
model InvoiceEvent { id String @id; invoiceId String; type String; actor String; data Json; createdAt DateTime @default(now()) }
model FxRate       { base String; quote String; rate Decimal; source String; fetchedAt DateTime; @@id([base, quote]) }
```

## 8. Contract interface — `contracts/invoice_settlement`

Permissionless, admin-free, immutable (no upgrade key to steal). One persistent entry per invoice; no unbounded collections.

```rust
#[contracttype]
pub enum InvoiceStatus { Open, Paid, Voided }

#[contracttype]
pub struct Invoice {
    pub token: Address,      // SAC of XLM or USDC
    pub amount: i128,        // total due, token base units
    pub paid: i128,
    pub status: InvoiceStatus,
}

#[contracttype]
enum DataKey { Invoice(Address /*issuer*/, BytesN<32> /*content hash*/) }

#[contracterror]
pub enum Error { NotFound = 1, AlreadyExists = 2, InvalidAmount = 3, NotOpen = 4, Overpayment = 5, HasPayments = 6 }

// issuer.require_auth(); amount > 0; key must not exist. Emits `created`.
fn create_invoice(env, issuer: Address, id: BytesN<32>, token: Address, amount: i128) -> Result<(), Error>;

// payer.require_auth(); status Open; 0 < amount <= amount - paid (checked math).
// token.transfer(payer -> issuer, amount); paid += amount; Paid when fully paid.
// Returns remaining balance. Emits `paid { payer, amount, paid_total }`.
fn pay(env, payer: Address, issuer: Address, id: BytesN<32>, amount: i128) -> Result<i128, Error>;

// issuer.require_auth(); status Open; paid == 0. Emits `voided`.
fn void_invoice(env, issuer: Address, id: BytesN<32>) -> Result<(), Error>;

fn get_invoice(env, issuer: Address, id: BytesN<32>) -> Result<Invoice, Error>;

// Permissionless TTL bump so an unpaid invoice is never archived out from under a payer.
fn extend_ttl(env, issuer: Address, id: BytesN<32>) -> Result<(), Error>;
```

Security notes: keying by `(issuer, hash)` prevents id squatting; overpayment is rejected on-chain (no stuck funds to refund); TTL extended on every write; all arithmetic `checked_*`; events carry everything the ingester needs. Tests will cover every entrypoint's success and each error path, plus auth (`env.mock_auths` with wrong signer must fail).

Content hash = `sha256(JCS(canonicalInvoice))` where `canonicalInvoice` = `{v, issuer, payee, number, reference, asset, items[], subtotal, discount, taxBps, taxAmount, total, issueDate, dueDate}` (amounts as decimal strings). Implemented once in `packages/shared`, used by API (to anchor) and browser (to verify).

## 9. Naming

"stella-pay" collides with existing Stellar projects named _StellarPay_ / _Stellar Pay_, and organizers may read it as a rebrand. Proposed: **Quittance** (no Stellar/crypto project by that name found; one unrelated CLI accounting repo exists). Alternatives: _Tallymark_, _Settlebook_ (not yet collision-checked).

## 10. Repo tree

```
quittance/
├── apps/
│   ├── web/                         # Next.js (App Router) + TS + Tailwind
│   │   ├── src/app/
│   │   │   ├── (auth)/sign-in/
│   │   │   ├── (app)/dashboard/  invoices/  invoices/new/  invoices/[id]/
│   │   │   │        clients/  payments/unmatched/  settings/
│   │   │   └── pay/[reference]/     # public pay page
│   │   ├── src/components/  src/lib/ (api client, freighter, sep7, verify)
│   │   └── e2e/                     # Playwright smoke
│   └── api/                         # NestJS + Prisma
│       ├── prisma/ schema.prisma  migrations/  seed.ts   (+ .env.example per app)
│       ├── src/ auth/ users/ clients/ invoices/ public/ payments/
│       │        ingest/ (horizon, soroban) reminders/ pdf/ fx/ stellar/ health/ common/
│       └── test/                    # e2e (supertest) with recorded Horizon fixtures
├── contracts/
│   ├── Cargo.toml                   # workspace
│   └── invoice_settlement/ src/lib.rs  src/test.rs  Cargo.toml
├── packages/
│   └── shared/                      # money, reference codec, totals, canonical hash, zod schemas
├── scripts/  deploy-contract.sh  fund-testnet.ts  e2e-testnet.ts  create-issues.sh
├── docs/     PLAN.md architecture.md api.md contract.md reconciliation.md wave-issues.md
├── .github/  workflows/ci.yml  workflows/testnet-e2e.yml  ISSUE_TEMPLATE/  PULL_REQUEST_TEMPLATE.md
├── docker-compose.yml               # postgres:16, mailpit
├── tsconfig.base.json  eslint.config.mjs  pnpm-workspace.yaml  turbo.json  commitlint.config.mjs
└── README.md CONTRIBUTING.md CODE_OF_CONDUCT.md SECURITY.md LICENSE
```

## 11. Testing strategy

| Layer                                                                                               | Tool                                                               | Gate                                                         |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------ |
| `packages/shared` (money, reference checksum, totals, hash)                                         | Vitest, property tests via fast-check                              | PR CI                                                        |
| Contract (every entrypoint + every error + auth failure)                                            | `cargo test` with soroban-sdk testutils                            | PR CI                                                        |
| API unit (classifier, status machine, reminder scheduling)                                          | Vitest                                                             | PR CI                                                        |
| API e2e (sign-in → create → issue → ingest recorded payments → PAID / PARTIAL / unmatched → assign) | supertest + Postgres service container + recorded Horizon fixtures | PR CI                                                        |
| Web smoke (pay page renders, totals, SEP-7 link)                                                    | Playwright against built web + API                                 | PR CI                                                        |
| Real testnet flow (friendbot accounts, real classic + contract payments, reconcile)                 | `scripts/e2e-testnet.ts`                                           | Manual + nightly workflow (network-dependent, not PR-gating) |

## 12. Contributor-task headroom (preview; full backlog in Phase 4)

~8 Trivial (e.g. due-date ≥ issue-date validation + test, invoice list status filter, duplicate-invoice endpoint, copy-SEP-7 button state, empty/error states on inbox), ~9 Medium (CSV export, recurring invoices, EURC + asset allowlist UI, reminder template customisation, client statement PDF, outbound webhooks, i18n money formatting, late-fee line, audit-log view), ~5 High (`close_invoice` write-off in contract + API, path-payment "pay with any asset", Stellar RPC ledger-wide ingestion, contract refunds, team accounts).

## 13. Implementation notes (deviations from this plan)

- **No Turborepo.** Topological `pnpm -r` scripts cover four packages, and the turbo binary is blocked on some locked-down Windows machines.
- **Contract `create_invoice` takes an explicit `payee`**, so the payout account can differ from the signing account.
- **FX rates come from CoinGecko only.** It covers NGN, KES and GHS, which ECB/Frankfurter doesn't.
- **No `@nestjs/schedule`.** A small interval scheduler (`ingest.scheduler.ts`) runs the three idempotent jobs.
- **Explicit `@Inject()` everywhere in the API**, so tests run without a decorator-metadata transform (SWC).
- **Anchored invoices can't be voided yet.** This is Wave issue H1.
