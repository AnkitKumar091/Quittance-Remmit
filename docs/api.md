# API reference

Base URL: `http://localhost:4000` (browser: `/api` on the web origin). All routes except `/health` are under `/v1`. Bodies are JSON. Amounts are **decimal strings** with up to 7 decimals (`"12.5"`). Errors use Nest's shape `{ statusCode, message, error }`; validation errors add `issues: [{ path, message }]`.

**Auth.** Authenticated routes need the `quittance_session` cookie. Non-GET authenticated requests also need the header `x-quittance-csrf: 1`. Rate limits: 300 requests/min per IP overall, 20/min for `/auth/*`, 60/min for public reads, 20/min for `payment-tx`, 10/min for `submit`.

## Health

| Method | Path      | Response                                                        |
| ------ | --------- | --------------------------------------------------------------- |
| GET    | `/health` | `200 {status:"ok",db:"up"}` or `503 {status:"error",db:"down"}` |

## Auth

| Method | Path                 | Body                     | Response                                                                          |
| ------ | -------------------- | ------------------------ | --------------------------------------------------------------------------------- |
| POST   | `/v1/auth/challenge` | `{account}`              | `{transaction, networkPassphrase}`: SEP-10 challenge XDR, valid 5 min, single use |
| POST   | `/v1/auth/token`     | `{transaction}` (signed) | sets cookie; `{userId}`. `401` if invalid, expired or reused                      |
| POST   | `/v1/auth/logout`    | –                        | `204`, clears cookie                                                              |

## Profile

| Method | Path     | Body                                                                                                                                          |
| ------ | -------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/v1/me` | – → `{id, account, payoutAccount, displayName, businessName, fiatCurrency}`                                                                   |
| PATCH  | `/v1/me` | any of `displayName, businessName, payoutAccount, fiatCurrency` (`USD, EUR, GBP, NGN, KES, GHS, ZAR, PHP, INR, BRL, ARS, MXN, CAD, AUD, JPY`) |

## Clients

| Method    | Path                               | Notes                                                             |
| --------- | ---------------------------------- | ----------------------------------------------------------------- |
| GET       | `/v1/clients?includeArchived=true` |                                                                   |
| POST      | `/v1/clients`                      | `{name, email?, company?, address?}`; blank strings become `null` |
| GET/PATCH | `/v1/clients/:id`                  |                                                                   |
| DELETE    | `/v1/clients/:id`                  | archives (`204`)                                                  |

## Invoices

Draft body:

```json
{
  "clientId": "ck…",
  "assetCode": "USDC",
  "dueDate": "2026-12-01",
  "items": [{ "description": "Logo", "quantity": "1.5", "unitPrice": "40" }],
  "discount": "0.5",
  "taxBps": 750,
  "notes": "Thanks!"
}
```

The server computes all totals; client-sent totals are ignored.

| Method | Path                              | Notes                                                                                                 |
| ------ | --------------------------------- | ----------------------------------------------------------------------------------------------------- |
| GET    | `/v1/invoices?status=OPEN`        | newest first, max 500                                                                                 |
| POST   | `/v1/invoices`                    | create draft (`201`)                                                                                  |
| GET    | `/v1/invoices/:id`                | `Invoice` (below)                                                                                     |
| PATCH  | `/v1/invoices/:id`                | drafts only (`409` otherwise)                                                                         |
| DELETE | `/v1/invoices/:id`                | drafts only                                                                                           |
| POST   | `/v1/invoices/:id/issue`          | `409` if not a draft, `400` if the due date is past                                                   |
| POST   | `/v1/invoices/:id/void`           | only without payments and not anchored                                                                |
| GET    | `/v1/invoices/:id/pdf`            | `application/pdf`                                                                                     |
| GET    | `/v1/invoices/:id/payments`       | payments applied to the invoice                                                                       |
| GET    | `/v1/invoices/:id/events`         | audit trail (`ISSUED`, `PAYMENT_RECEIVED`, `PAYMENT_ASSIGNED`, `REMINDER_SENT`, `ANCHORED`, `VOIDED`) |
| POST   | `/v1/invoices/:id/anchor/prepare` | → `{transaction, networkPassphrase}`: simulated `create_invoice` for the freelancer to sign           |
| POST   | `/v1/invoices/:id/anchor/confirm` | `{transaction}` (signed); submits, then verifies contract state before marking anchored               |

`Invoice` fields: `id, number, reference, status, asset{code,issuer}, payeeAccount, clientId, fromName, billTo{name,company,address}, billToEmail, items[{position,description,quantity,quantityMilli,unitPrice,amount}], subtotal, discount, taxBps, taxAmount, total, amountPaid, remaining, issueDate, dueDate, notes, overdue, contentHash, anchored, anchorTxHash, fiat{currency,rate,at,total,remaining}, paidAt, voidedAt, createdAt, updatedAt`.

## Payments

| Method | Path                            | Notes                                                                  |
| ------ | ------------------------------- | ---------------------------------------------------------------------- |
| GET    | `/v1/payments?status=UNMATCHED` | `MATCHED`, `MANUAL`, `UNMATCHED`, `DISMISSED`                          |
| POST   | `/v1/payments/:id/assign`       | `{invoiceId}`; unmatched only, same asset, issued and non-void invoice |
| POST   | `/v1/payments/:id/dismiss`      | unmatched only                                                         |

`Payment`: `id, source (CLASSIC|CONTRACT), txHash, from, to, asset, amount, memo, ledger, closedAt, matchStatus, matchReason, invoice{id,number,reference}, suggestedInvoice{…}`.

## Dashboard

`GET /v1/dashboard` → `{counts: {STATUS: n}, outstanding: [{asset, amount, invoices}], overdue, unmatchedPayments}`.

## Public (no auth)

| Method | Path                                        | Notes                                                                                                                                                                                    |
| ------ | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/v1/public/invoices/:reference`            | issued invoices only; no ids or client email. Adds `issuer, payUri (SEP-7), networkPassphrase, contract{contractId,tokenContractId}, payments[]`                                         |
| GET    | `/v1/public/invoices/:reference/pdf`        |                                                                                                                                                                                          |
| POST   | `/v1/public/invoices/:reference/payment-tx` | `{payer, rail: "classic"\|"contract", amount?}` → unsigned XDR. Checks funding, trustlines, balance due, and on-chain state for the contract rail                                        |
| POST   | `/v1/public/invoices/:reference/submit`     | `{rail, transaction}`. Relays only a single payment to the payee with the reference memo, or a `pay` call to the configured contract for this invoice. Reconciles immediately → `{hash}` |
