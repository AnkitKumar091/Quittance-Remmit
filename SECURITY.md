# Security Policy

## Supported versions

Quittance is pre-1.0 and runs on the Stellar **testnet** only. Security fixes land on `main`.

## Reporting a vulnerability

**Do not open a public issue.** Use GitHub's private reporting: **Security → Report a vulnerability** on this repository. Include:

- what is affected (API endpoint, web page, contract entrypoint)
- steps to reproduce or a proof of concept
- the impact you believe it has

We aim to acknowledge reports within 3 working days and to agree on a disclosure date with you. Please give us reasonable time to fix the problem before you disclose it publicly.

## Security model

| Area             | Measures                                                                                                                                                                                                                                                                      |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keys             | The server never holds keys that control funds. `AUTH_SIGNING_SECRET` only signs SEP-10 sign-in challenges and must be an unfunded key. Every payment and anchoring transaction is signed in the user's wallet.                                                               |
| Sign-in          | SEP-10 challenge (server and client signatures verified), single-use nonce stored server-side, 5-minute expiry. Sessions are HS256 JWTs in an `httpOnly`, `SameSite=Lax` cookie (`Secure` in production).                                                                     |
| CSRF             | State-changing authenticated requests require the `x-quittance-csrf` header (forces a CORS preflight); the web app calls the API through a same-origin proxy.                                                                                                                 |
| Input            | Every body and query is validated with zod; amounts are integer stroops; Stellar addresses are checksum-validated. Totals are always recomputed server-side.                                                                                                                  |
| Authorisation    | Every query is scoped to the session user; cross-user access returns 404.                                                                                                                                                                                                     |
| Public endpoints | The pay page is reachable only by its unguessable 45-bit reference. Responses exclude client emails and internal ids. The submit endpoint only relays a single payment to the invoice's payee with its memo, or a `pay` call to the configured contract. Rate limited per IP. |
| Headers          | `helmet` on the API; `nosniff`, `X-Frame-Options: DENY` and a strict referrer policy on the web app.                                                                                                                                                                          |
| Contract         | `require_auth` on issuer/payer, `checked_*` arithmetic, overpayment rejected on-chain, entries keyed by `(issuer, hash)` against squatting, bounded per-invoice storage, TTL extended on every write plus a permissionless `extend_ttl`. No admin and no upgrade path.        |

## Known limitations

- The contract has **not been audited**. Do not use it on mainnet.
- Background jobs assume a single API instance (see `docs/LAUNCH.md`).
- Soroban RPC keeps events for a limited window (about 7 days). If the API is down longer than that, contract payments from the gap must be reconciled manually.
