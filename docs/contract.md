# Contract reference: `invoice_settlement`

Source: `contracts/invoice_settlement/src/lib.rs`. Permissionless, no admin, not upgradeable, never custodial.

## Storage

One persistent entry per invoice: key `DataKey::Invoice(issuer: Address, id: BytesN<32>)`, value:

```rust
struct Invoice { payee: Address, token: Address, amount: i128, paid: i128, status: InvoiceStatus }
enum InvoiceStatus { Open = 0, Paid = 1, Voided = 2 }
```

`id` is the SHA-256 of the canonical invoice (see `docs/architecture.md`). TTL is extended to 120 days (`TTL_EXTEND_TO`) whenever it drops below 30 days (`TTL_THRESHOLD`) on any write, and through the permissionless `extend_ttl`.

## Entrypoints

| Function                                           | Auth     | Behaviour                                                                                                                         | Errors                                                |
| -------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `create_invoice(issuer, id, payee, token, amount)` | `issuer` | registers an `Open` invoice; emits `invoice_created`                                                                              | `InvalidAmount` (≤ 0), `AlreadyExists`                |
| `pay(payer, issuer, id, amount) -> i128`           | `payer`  | transfers `amount` of `token` payer → payee, adds to `paid`, sets `Paid` when fully paid; returns remaining; emits `invoice_paid` | `InvalidAmount`, `NotFound`, `NotOpen`, `Overpayment` |
| `void_invoice(issuer, id)`                         | `issuer` | `Open` + `paid == 0` → `Voided`; emits `invoice_voided`                                                                           | `NotFound`, `NotOpen`, `HasPayments`                  |
| `get_invoice(issuer, id) -> Invoice`               | –        | read                                                                                                                              | `NotFound`                                            |
| `extend_ttl(issuer, id)`                           | –        | bumps the entry TTL                                                                                                               | `NotFound`                                            |

Error codes: `NotFound=1, AlreadyExists=2, InvalidAmount=3, NotOpen=4, Overpayment=5, HasPayments=6`.

## Events

| Topics                            | Data                          |
| --------------------------------- | ----------------------------- |
| `["invoice_created", issuer, id]` | `{payee, token, amount}`      |
| `["invoice_paid", issuer, id]`    | `{payer, amount, paid_total}` |
| `["invoice_voided", issuer, id]`  | `{}`                          |

The API ingests `invoice_paid` with the topic filter `[symbol("invoice_paid"), *, *]`.

## Build, test, deploy

```bash
pnpm contracts:test
pnpm contracts:build    # target/wasm32v1-none/release/invoice_settlement.wasm

# Deploy to testnet (needs the Stellar CLI):
./scripts/deploy-contract.sh            # creates/funds a "quittance-deployer" identity and deploys
# copy the printed contract id into SETTLEMENT_CONTRACT_ID in apps/api/.env
```

Token addresses are Stellar Asset Contracts. Get them with `stellar contract id asset --asset native --network testnet` or `--asset USDC:<issuer>`; the API derives them the same way.

## Security notes

- Auth: `issuer.require_auth()` on create/void, `payer.require_auth()` on pay. The token transfer is a sub-invocation the payer authorises in the same signature.
- State is written before the external token call; any failure reverts the whole invocation.
- `checked_add` / `checked_sub` for all balance arithmetic; overpayment is rejected, so the contract never needs refunds.
- The token is whatever the issuer registered: payers (and the pay page) must check it. The API only reconciles invoices it created and shows the token's SAC id on the pay page.
- **Not audited.** Testnet only.
