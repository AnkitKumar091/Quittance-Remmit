# Contributing to Quittance

Thanks for helping! This guide gets you from clone to merged PR.

## Setup

Follow [Getting started](README.md#getting-started). Before opening a PR, make sure these pass locally:

```bash
pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm contracts:test   # if you touched contracts/
```

## Picking a Wave issue

1. Browse issues labelled **`wave`**. Each one has a complexity label (`wave:trivial`, `wave:medium`, `wave:high`), acceptance criteria, files to touch and test requirements.
2. Comment that you'd like to work on it, with a one- or two-sentence plan. **Wait to be assigned**: unassigned PRs may be closed.
3. One issue per PR. If you find a separate bug, open a new issue.
4. Ask questions in the issue thread; we answer there so the next person benefits.

We don't accept typo-only PRs, unrequested refactors, or code you can't explain. LLM-assisted work is fine **if you understand and have tested every line**.

## Branches and commits

- Branch from `main`: `feat/short-description`, `fix/...`, `docs/...`.
- Use [Conventional Commits](https://www.conventionalcommits.org/). Allowed scopes: `web`, `api`, `contracts`, `shared`, `ci`, `docs`, `deps`, `repo`.
  - `feat(api): add CSV export for invoices`
  - `fix(web): keep the amount field in sync after a partial payment`
- Commit messages are checked by commitlint (locally via husky, and in CI).

## Code style

- TypeScript strict mode; no `any` without a comment explaining why.
- **Money is `bigint` stroops** (7 decimals) everywhere. Never use floats for amounts. Use the helpers in `packages/shared/src/money.ts`.
- Validate every request with a zod schema (`packages/shared/src/schemas.ts`) through `ZodPipe`.
- **API dependency injection uses explicit `@Inject(Token)`** on every constructor parameter. The test runner doesn't emit decorator metadata, so implicit class-type injection would fail in tests.
- Business rules go in services or `packages/shared`, not controllers.
- Contract: every entrypoint checks auth with `require_auth`, uses checked arithmetic, extends TTL on writes, and has success _and_ failure tests.
- Prettier formats everything (`pnpm format`).

## Tests

- New business logic → unit tests (property tests with fast-check where it makes sense).
- New or changed endpoints → e2e tests in `apps/api/test` (see `helpers.ts` for `signIn`, `issueInvoice`, `FakeHorizon`).
- New contract entrypoint → tests for every error path and auth failure.
- Bug fixes → a test that fails before the fix.

## Pull request checklist

The PR template repeats this list:

- [ ] Linked issue (`Closes #123`) and I was assigned to it
- [ ] Tests added/updated; all checks pass locally
- [ ] Docs updated (README, `docs/api.md`, `docs/contract.md`) if behaviour changed
- [ ] Screenshots for UI changes
- [ ] No secrets, no `.env` files, no unrelated changes

## Database changes

Edit `apps/api/prisma/schema.prisma`, then run `pnpm db:migrate --name <change>` and commit the generated migration. Never edit a migration that's already on `main`.

## Code of Conduct

By participating you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
