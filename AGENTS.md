# AGENTS.md — firebim-webapp

Frontend for `firebim-api-server`.

Stack: Next.js 16 (Pages Router), strict TypeScript, oidc-client-ts (browser OIDC client, DPoP), TanStack Query v5, Axios, React Hook Form + Zod, Tailwind CSS v4 + Headless UI. Package manager: pnpm 10 (never npm or yarn).

## Commands

- `pnpm install`, `pnpm dev`: local development
- `pnpm format`, `pnpm lint`, `pnpm tsc`, `pnpm test`, `pnpm build`: run before committing
- `pnpm check:boundaries`, `pnpm check:design`, `pnpm check:types-strict`, `pnpm check:dead-code`: the architecture
  checks (see Architecture checks below)
- `make generate-api`: regenerate the API client in `src/api/generated/` from `openapi.json` (see API client below)
- `make up-build`: run in Docker. Start the backend first with `docker compose up -d` in `firebim-api-server`.
  The webapp joins the `firebim-api-server_default` network; override with `FIREBIM_API_NETWORK`.

## Conventions

- No `any` or implicit types.
- Pages go in `src/pages/`, shared components in `src/components/`.
- Make backend calls with the generated functions and hooks in `src/api/generated/` (see API client below). They go
  through the shared Axios instance in `src/utils/api-client.ts`. The browser calls the API directly at `NEXT_PUBLIC_API_HOST`;
  the client adds the DPoP-bound access token and a proof per request and refreshes once on a 401. Never call
  the API with plain `fetch`.
- The app, the API and the authorization server (Keycloak) are separate origins. The API's CORS settings decide
  which request headers the browser may send and which response headers it may read; a header the app starts
  to read (such as `Retry-After`) must be exposed there.
- All token handling is in `src/lib/auth/` (oidc-client-ts). Tokens stay in memory; never put them in
  `localStorage`, `sessionStorage`, cookies or server code. Nothing server-side holds tokens.
- Tokens are renewed only while the user uses the tab (input or the tab becoming visible within the last 15
  minutes, `RENEW_WHILE_ACTIVE_MS` in `src/lib/auth/session.ts`). On a tab nobody uses, a request that needs a new
  token waits until the user's next input, so polling does not keep the session alive. An operation the user
  started and waits for, whose later requests can come more than 15 minutes after the click (the IFC upload), runs
  inside `whileUserWaits()` from `src/lib/auth`; never wrap polling in it. Every refresh goes through
  `AuthSession.refresh()`, one at a time; don't add another renewal timer (the library's `automaticSilentRenew`
  stays off), because two refreshes with one rotating refresh token make Keycloak revoke the session.
- Auth state comes from `src/contexts/AuthContext.tsx` (`useAuth`). When the session of a signed-in page ends,
  `AuthProvider` shows `SessionEndedDialog` over the page, which stays mounted, and the user signs in again in a
  new tab (a plain link to a request the page prepared; `src/lib/auth/sign-in-tab.ts`) while the API requests wait.
  Pages must not redirect to `/login` on a failed request themselves.
  A 401 `REAUTH_REQUIRED` (a company sign-in older than the API accepts) is handled once in
  `src/utils/api-client.ts` too: no token renewal, `AuthSession.companySignInRequired` signs in again with
  `max_age` (full page while the app starts, the dialog on a page in use); never add `max_age` to the step-up.
  A 409 `ACCOUNT_NOT_LINKED` is handled once in `src/utils/api-client.ts`: `AuthProvider` replaces the app with
  `AccountNotLinked` and no further API request is sent; don't handle that code on a page.
- The Content Security Policy is built per request in `src/lib/csp.ts` and set by `src/proxy.ts`, with a nonce
  for Next's scripts. A new external origin (script, API, frame) must be added there.
- `.env.local` is for local pnpm development. `.docker/.env` only holds build-time placeholders.

## API client (`openapi.json`)

`openapi.json` is a copy of the spec generated in `firebim-api-server`. [orval](https://orval.dev) generates the API
client from it into `src/api/generated/` (`orval.config.ts`). Never edit `openapi.json` or the generated files by hand.

- One file per API tag (`src/api/generated/ifc-models.ts`, `rules.ts`, …) with its calls and hooks, and the schema
  types of all tags in `src/api/generated/api.schemas.ts`. Import calls from the tag's file
  (`@/api/generated/ifc-models`) and types from `@/api/generated/api.schemas`.
- Each operation is named after its method and path, with path parameters as `By<Param>`:
  `GET /ifc-models/{id}/download` is `getIfcModelsByIdDownload()`, and its TanStack Query hook is
  `useGetIfcModelsByIdDownload()`. GET operations get query hooks, the others mutation hooks.
- Every generated call goes through `src/api/http.ts`, which uses the shared Axios instance (token, DPoP proof,
  refresh on a 401). Per-call Axios options go in the last argument, e.g. `{ skipAuthRedirect: true }`.
- The generated query keys start with the request path (`['/admin/users', params]`). To refresh everything under a
  path after a change, use `queryClient.invalidateQueries(queriesUnder('/admin/'))` from `src/api/query.ts`.
- Code written against error messages uses `withHttpErrorMessage`/`httpStatus` from `src/api/errors.ts`, which turn a
  generated call's HTTP error into an `Error` with the response body (or a message of its own).
- Feature code that turns API data into UI or domain types stays in the feature. Don't write request or response
  types for API calls by hand; fix the spec in `firebim-api-server` instead.

To pick up API changes:

1. Run `make sync-api REF=main`, with the `firebim-api-server` branch, tag or commit the webapp will run against. It
   copies that commit's `openapi.json` in canonical form, records the commit in `openapi-source.json` and
   regenerates the client. `LOCAL=../firebim-api-server` reads a local clone instead of GitHub, for a commit that
   is not pushed yet.
2. Commit `openapi.json`, `openapi-source.json` and the generated files together, then fix any type errors
   (`pnpm tsc`).

CI fails if `openapi.json` is not in canonical form, if it differs from the spec of the commit in
`openapi-source.json` (that commit must be pushed to GitHub), or if the generated files don't match it. It also
fails when `openapi-source.json` itself is wrong: the commit must be a full SHA on the recorded ref. A recorded
branch that was deleted after its pull request merged fails too: sync again from the branch it merged into.

## Architecture checks

The Architecture workflow (`.github/workflows/architecture.yml`) runs four checks as separate jobs. They were added
while existing code still breaks them, and each becomes a required check once its violations are fixed. Don't add
new violations; fix existing ones in their own PRs.

- Import boundaries (`.dependency-cruiser.cjs`): pages use features, features use shared code
  (`components`, `contexts`, `hooks`, `api`, `lib`, `utils`, `config`), and nothing imports upwards. A feature
  doesn't import another feature, there are no import cycles, and only `src/api/` and `src/utils/api-client.ts`
  import `axios`.
- Design rules (`oxlint.design.json`): limits on file and function size, complexity, nesting and parameters; no
  `any`; no plain `fetch` outside the HTTP layer, auth and server routes; no browser storage in the auth and HTTP
  code.
- Strict types (`tsconfig.strict.json`): `tsconfig.json` plus `noUncheckedIndexedAccess`, unused locals and
  parameters, implicit returns and overrides.
- Dead code (`knip.json`): unused files, exports and dependencies.

Fix the code rather than raising a limit or adding an exception. If a rule is wrong, change it in its own PR and say why.

## Branches and pull requests

- Never commit to `main` directly. Branch from `main` and open a PR back to `main`.
- A repository ruleset only allows these branch names (lowercase kebab-case); pushes to any other name are rejected:
  - `feature/<description>`: all regular work, including fixes, chores and docs
  - `hotfix/<description>`: urgent fixes for a problem in production
- Reserved for automation; don't create them by hand: `release/*` (Create Release Branch workflow), `dependabot/*`, `copilot/*`.
- `feature/*` branches can't be force-pushed. Add commits instead of rebasing or amending pushed work.
- To fix a release, merge the fix to `main` first, then run the Backport Fix to Release workflow. Don't commit to `release/*` directly.
- PR titles use Conventional Commits (`feat: …`, `fix: …`, `chore: …`, `docs: …`). PRs are squash-merged, so the title becomes the commit on `main`.
- Merging needs passing required checks, a branch that is up to date with `main`, and code-owner approval for files in [.github/CODEOWNERS](.github/CODEOWNERS).
- Every merge to `main` is deployed to staging. Operations cuts production releases; don't create `v*` tags.

## Operations-owned files

These files are listed in [.github/CODEOWNERS](.github/CODEOWNERS) and need review from their owner:
`.github/workflows/`, `.github/dependabot.yml`, `Dockerfile`, `.dockerignore`, `.docker/`, `next.config.ts`, `src/instrumentation.ts`, `src/pages/api/health.ts`, `src/pages/api/livez.ts`, `src/lib/auth/`, `src/contexts/AuthContext.tsx`, `src/pages/auth/`, `src/pages/login.tsx`, `src/components/SessionEndedDialog.tsx`, `src/components/AccountNotLinked.tsx`, `src/utils/api-client.ts`, `src/lib/csp.ts`, `src/proxy.ts`, `src/pages/_document.tsx`, `src/pages/api/csp-report.ts`, `src/config/env.ts`, `Makefile`, `docker-compose.yml`, `tsconfig.json`, `.oxlintrc.json`, `.oxfmtrc.json`, `vitest.config.ts`, `.dependency-cruiser.cjs`, `oxlint.design.json`, `tsconfig.strict.json`, `knip.json`, `orval.config.ts`, `src/api/http.ts`, `scripts/format_openapi.py`, `scripts/sync_openapi.py`.

- Change them only when the task requires it, and say so in the PR description.
- `next.config.ts` must keep `output: 'standalone'`; the image depends on it.
- Keep `/api/livez` dependency-free: Kubernetes restarts the pod when it fails.
- A new `NEXT_PUBLIC_*` variable needs a `_NAME_` placeholder in `.docker/.env` so it can be injected at container start. Call it out in the PR.
- A new server-side environment variable affects production: add it to `.env.example` and call it out in the PR.
- Never commit secrets or hardcode URLs.
