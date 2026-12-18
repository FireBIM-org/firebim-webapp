# FireBIM webapp
[![Build & Push Image](https://github.com/FireBIM-org/firebim-webapp/actions/workflows/build-image.yml/badge.svg)](https://github.com/FireBIM-org/firebim-webapp/actions/workflows/build-image.yml)
[![CI](https://github.com/FireBIM-org/firebim-webapp/actions/workflows/ci.yml/badge.svg)](https://github.com/FireBIM-org/firebim-webapp/actions/workflows/ci.yml)

Frontend for [firebim-api-server](https://github.com/FireBIM-org/firebim-api-server). Built with Next.js (Pages Router), oidc-client-ts, TanStack Query, and Tailwind CSS.

## Features

* Register user
* Login/logout
* Upload IFC file
* View list of IFC files
* View IFC file details (including download)
* Upload IDS file
* View list of IDS files
* View IDS file details (including download)
* Make analysis of IFC file using IDS file
* Build, save, and publish rule elements and rules in RuleBuilder
* Review, run, and inspect rules against graphs in RuleBook
* Admin dashboard (admins only): usage overview, users, storage and system status
* Developer pages: register third-party apps, request approval, manage service accounts

## Prerequisites

| Tool | Version |
|------|---------|
| Node.js | 22 |
| pnpm | 10 |
| Docker & Docker Compose | latest |
| firebim-api-server stack | running |

Install pnpm via corepack:
```bash
corepack enable && corepack prepare pnpm@10 --activate
```

## Getting Started

### 1. Start the backend stack

The webapp depends on a running instance of firebim-api-server. Start it first:

```bash
cd ../firebim-api-server
docker compose up -d
```

The webapp signs users in at Keycloak, an OpenID Connect authorization server, as the public client `NEXT_PUBLIC_OIDC_CLIENT_ID` (`firebim-web`), and the browser calls the API directly. The app, the API and Keycloak are three separate origins, so the API must allow the app's origin (CORS) and the client must have the app's exact redirect URI (`<app>/auth/callback`), post-logout redirect URI (`<app>/`) and web origin. The backend stack's Keycloak realm sets these up for `http://localhost:3000`.

### 2. Configure the webapp

For local `pnpm` development, copy the example env file and adjust if needed:

```bash
cp .env.example .env.local
```

For Docker development, `.docker/.env` is a build-time placeholder file for public Next.js variables. Runtime values are supplied by `docker-compose.yml`.

Four settings point the webapp at its environment; the same image serves every environment, because the container fills them in at start:

| Env var | Local (Docker) | Production |
|---------|----------------|------------|
| `NEXT_PUBLIC_APP_URL` | `http://localhost:3000` | `https://app.firebim.org` |
| `NEXT_PUBLIC_API_HOST` | `http://localhost:8000` | `https://api.firebim.org` |
| `NEXT_PUBLIC_OIDC_ISSUER` | `http://localhost:8180/realms/firebim` | `https://auth.firebim.org/realms/firebim` |
| `NEXT_PUBLIC_OIDC_CLIENT_ID` | `firebim-web` | `firebim-web` |

Staging uses `app.staging.firebim.org`, `api.staging.firebim.org` and `auth.staging.firebim.org`.

The container joins the backend's Docker network, `firebim-api-server_default` (the network Compose creates when the backend is started from a `firebim-api-server` checkout). If your backend runs under another Compose project name, set `FIREBIM_API_NETWORK` to its network before starting the webapp:

```bash
FIREBIM_API_NETWORK=<project>_default make up-build
```

### 3a. Run with Docker (recommended)

```bash
make up-build
```

The webapp will be available at [http://localhost:3000](http://localhost:3000).

```bash
make logs     # tail container logs
make down     # stop the container
```

### 3b. Run with pnpm (hot-reload dev server)

```bash
make install  # install dependencies (first time only)
make dev      # starts Next.js with Turbopack at http://localhost:3000
```

> **Note:** When running outside Docker you still need the backend stack running via Docker Compose.

### Health checks

`/api/livez` is the Kubernetes liveness/readiness path: it always returns 200 while the Next.js server is serving and does not call the API or the authorization server.

`/api/health` is the aggregate health endpoint for humans, blackbox probes and dashboards (local: [http://localhost:3000/api/health](http://localhost:3000/api/health)). Kubernetes probes must not use it. It checks the API's `/health` and the authorization server's OIDC discovery document concurrently, and returns 200 `ok` or 503 `degraded` with each check's result and latency:

```json
{
  "status": "ok",
  "checks": {
    "api": { "status": "ok", "latency_ms": 2140 },
    "auth_server": { "status": "ok", "latency_ms": 38 }
  }
}
```

A check's `status` is `ok`, `not configured` (no issuer URL; a misconfiguration, so the endpoint reports `degraded`), `error: HTTP <code>`, `error: timeout after <n> ms` or `error: unreachable`.

| Env var | Default | Meaning |
|---------|---------|---------|
| `HEALTH_API_TIMEOUT_MS` | `8000` | Max wait for the API's `/health`, which itself checks the database, S3, Celery and the authorization server and can take several seconds |
| `OIDC_INTERNAL_URL` | `NEXT_PUBLIC_OIDC_ISSUER` | Where the server fetches the issuer's discovery document for this check, e.g. the in-cluster URL |

The discovery check times out after 5 s. If the API check reports a timeout even though the backend is reachable, test the backend directly with:

```bash
curl http://localhost:8000/health
```

If the webapp container is attached to the backend Docker network, this should also work from inside the container:

```bash
docker exec <webapp-container> node -e "fetch('http://api:8000/health').then(async r => console.log(r.status, await r.text()))"
```

## Common tasks

| Command | Description |
|---------|-------------|
| `make install` | Install / update dependencies |
| `make dev` | Start dev server with hot-reload |
| `make build` | Production build |
| `make lint` | Run ESLint |
| `make generate-api` | Regenerate the API client in `src/api/generated/` from `openapi.json` |
| `make sync-api REF=main` | Copy `openapi.json` from `firebim-api-server` at a branch, tag or commit and regenerate the API client |
| `make format-openapi` | Write `openapi.json` in its canonical form |
| `make up-build` | Rebuild and start Docker container |
| `make down` | Stop Docker container |
| `make logs` | Tail Docker container logs |

## Architecture

```
Browser ──► Next.js (port 3000): pages only, no tokens
   │
   ├─ sign-in (Authorization Code + PKCE, DPoP) ──► authorization server (NEXT_PUBLIC_OIDC_ISSUER)
   └─ API calls (Authorization: DPoP …)         ──► firebim-api-server (NEXT_PUBLIC_API_HOST)
```

The official web app is a public OIDC client in the browser (`oidc-client-ts`). Nothing server-side
holds a token; the Next.js server only renders pages and serves `/api/health`, `/api/livez` and
`/api/csp-report`. It keeps a server runtime so that a backend-for-frontend can be added later.

### Authentication

All token handling is in `src/lib/auth/`, used by `src/contexts/AuthContext.tsx`; all API calls go
through `src/utils/api-client.ts`.

* **Sign-in:** a full-page redirect to the authorization server (Authorization Code with PKCE S256),
  back to the exact redirect URI `NEXT_PUBLIC_APP_URL/auth/callback`. Registration is the same
  request with `prompt=create`. Only `openid` is asked for by name: the client's default scopes
  (profile, email and the open API scopes) come with every token.
* **Tokens:** in memory only. The PKCE verifier and state are kept in `sessionStorage` while the
  browser is at the authorization server and removed by the callback.
* **Restore on page load:** a hidden iframe with `prompt=none` on the same redirect URI, which works
  while the user still has a session at the authorization server.
* **Refresh:** with the refresh token (rotated by the server), one refresh at a time: shortly before
  the access token expires, before a request with an expired token, and once more when the API
  answers 401. If the refresh token is refused, the hidden iframe tries the authorization server's
  session; if that says no too, the session has ended (see "Session ended" below). If the authorization
  server cannot be reached (offline, a timeout, a server error), the tokens are kept and the page
  stays as it is; the next request or renewal tries again. A second automatic sign-in
  within a minute is not started, so a token the API keeps refusing shows an error instead of a
  redirect loop. Each tab has its own tokens.
* **Idle tabs:** tokens are renewed in the background only while the user has used the tab within
  the last 15 minutes (pointer, keys, wheel, touch, clicks, form input, a dropped file, paste, the
  window getting focus or the tab becoming visible; not a pointer resting while the page changes
  under it, scrolling, or events that scripts dispatch). Every renewal keeps the session at the
  authorization server alive, so without this an open tab would keep it alive up to the session's
  maximum length and keep calling the API. When nobody uses the tab, the renewal and the requests
  that need a new token wait for the next input; the page shows no error and does not redirect
  meanwhile. The session then ends only after the realm's idle limit (`ssoSessionIdleTimeout`,
  counted from the last renewal); the user's return renews the token or, after that limit, finds
  the session ended (see below). A page that updates itself keeps updating for 15 minutes plus the
  rest of the token's life, and resumes on the next movement of the mouse. An operation the user
  started and waits for (the IFC upload: parsing in the browser, then the file, then its data)
  counts as use until it ends, so its last request does not wait for the mouse. In a second tab that the user has not touched, the expired refresh token
  is replaced through the hidden iframe as long as another tab has kept the session alive.
* **Session ended:** when the session of a page that was signed in ends (the refresh token and the
  hidden iframe are both refused), the page stays as it is, its API requests wait, and a dialog
  (`src/components/SessionEndedDialog.tsx`) asks the user to sign in again in a new tab. "Sign in
  again" is a plain link (`target="_blank"`) to an authorization request the page prepared ahead
  (`AuthSession.prepareSignInAgain`, with the previous user's address as `login_hint`, which the
  dialog shows), so no browser blocks it. Keycloak then skips its address page, and its "Restart
  login" keeps the hint, so a quiet second link, "Use another account", opens the same kind of
  request without a hint for someone else. The page prepares both again when they are older than
  ten minutes and keeps the last three rounds valid. Keycloak returns the new tab to `/auth/callback`; that page sees the request's
  mark in the `state` parameter (`url_state` `tab`) and hands the response URL back over a
  `BroadcastChannel` named after the request (`src/lib/auth/sign-in-tab.ts`). The original page
  completes the sign-in with oidc-client-ts's `signinRedirectCallback` (its own state, PKCE
  verifier and DPoP key), the dialog closes and the waiting requests go on, so unsaved work is
  kept. The original page acknowledges the response at once and then reports how the sign-in
  ended: on success the tab closes itself, or says that it can be closed; on a failure it says
  so and sends the user back to the other tab; without a report within 30 seconds it only says
  to go back to the other tab. If nobody acknowledges within 2 seconds (the original page is
  gone), the tab loads the app at `/dashboard`. If someone else signs in, the app loads afresh on the
  dashboard for them. A fresh visit without a session, an explicit sign-out and the admin step-up
  still use a full-page redirect. After signing in again an administrator has ordinary tokens and
  steps up with a redirect at the next admin request.
* **Company sign-in age:** the API refuses a token whose sign-in through a company's identity
  provider is older than its limit (401 `REAUTH_REQUIRED`, `max_age` in the body and in the
  `WWW-Authenticate` challenge). A token renewal keeps the sign-in's time, so the API client
  does not renew: `AuthSession.companySignInRequired` signs in again with `max_age` and the
  user's address as `login_hint`, which passes through the company's sign-in without a page
  while the user is still signed in there. While the app is starting (`GET /users/me` has not
  answered in this page load yet; routes that do not check the user prove nothing) that is a
  full-page sign-in back to the same address; on a page in
  use the request waits and the session-ended dialog offers it in a new tab, titled "Sign in
  again to continue" ("FireBIM asks for a new sign-in through your company every 24 hours"),
  its link carrying `max_age`. The Keycloak session still lives (it is only too old for the
  API), and a sign-in with `max_age` re-authenticates that session's own user, so this dialog
  has no "Use another account": a quiet "Sign out" link asks first ("Unsaved changes on this page
  will be lost") and then signs out, after which anyone can sign in. If the API still refuses within a minute of such a sign-in, the
  app is replaced by a page with "Try again" and "Sign out"
  (`src/components/CompanySignInUnconfirmed.tsx`) and sends no further requests. The admin
  step-up never carries `max_age`: an administrator signs in again first, then steps up.
* **Account not linked:** when the API answers 409 `ACCOUNT_NOT_LINKED` (the sign-in worked, but
  the FireBIM account with this username belongs to another sign-in, for example after the
  account at the authorization server was deleted and made again), the API client tells the auth
  module once, and the app is replaced by one page (`src/components/AccountNotLinked.tsx`) that
  says so, shows the address the user signed in with, asks them to contact their FireBIM
  administrator and offers "Sign out". No further API request is sent, and the refused ones never
  settle, so nothing shows an error or retries; a reload asks the API once more. Any other 409
  reaches the page as before.
* **DPoP:** tokens are bound to a WebCrypto key pair whose private key is non-extractable (kept in
  IndexedDB). Every API request carries `Authorization: DPoP <token>` and a fresh `DPoP` proof.
* **Admin step-up:** an admin page whose `GET /users/me` says `admin_session: false`, or an admin
  API answer 403 `ADMIN_SCOPE_REQUIRED`/`STEP_UP_REQUIRED`, starts a sign-in with the extra scope
  `firebim:admin`. Keycloak asks for the one-time code on every request for that scope, so the
  request has no `acr_values` (with them Keycloak would ask for the password again too), the silent
  restore never asks for it, and an admin steps up again after a reload; refreshes keep it. Only
  users the API reports as admins are ever sent there, and not again within a minute. Other 403s,
  such as `INSUFFICIENT_SCOPE`, are shown on the page.
* **Sign-out:** revokes the refresh token, then RP-initiated logout at the authorization server with
  `id_token_hint`, which returns to `NEXT_PUBLIC_APP_URL/`.

### Content Security Policy

Pages get an enforcing `Content-Security-Policy` from `src/proxy.ts`, built per request in `src/lib/csp.ts`:
scripts only with the response's nonce (`'strict-dynamic'`, no `'unsafe-inline'`, `'wasm-unsafe-eval'` for the
IFC viewer), connections only to the app, `NEXT_PUBLIC_API_HOST`, `NEXT_PUBLIC_OIDC_ISSUER` and Umami, frames
only from the issuer (silent restore), and `frame-ancestors 'none'` except on the sign-in callback, which the
app frames itself. Because of the nonce every page is rendered per request (`_app.tsx` has `getInitialProps`).

Browsers post violations to `/api/csp-report`, which logs each one as a `csp-violation` JSON line (URLs without
query strings, at most 60 lines a minute per process).

### Telemetry

The Next.js server is traced with OpenTelemetry (`src/instrumentation.ts`), configured by the standard `OTEL_*` env vars: `OTEL_EXPORTER_OTLP_ENDPOINT` (or `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`), `OTEL_EXPORTER_OTLP_PROTOCOL`, `OTEL_SERVICE_NAME` (default `firebim-webapp`), `OTEL_RESOURCE_ATTRIBUTES`, `OTEL_TRACES_SAMPLER`/`OTEL_TRACES_SAMPLER_ARG` and `OTEL_SDK_DISABLED`. Without an OTLP endpoint, telemetry is a complete no-op. Only the `http/protobuf` (default) and `http/json` protocols are supported; with `grpc` the webapp logs a warning and leaves telemetry off. In Kubernetes these come from the `firebim-otel` ConfigMap.

## Rule Features

The webapp also includes two authenticated rule-focused areas:

* `RuleBuilder` for assembling rule elements, connecting decision flows, and publishing rules
* `RuleBook` for loading graphs, checking rule compatibility, running diagnostics, and inspecting graph execution

Both features use the same sign-in and the shared API client as the rest of the application.

## Admin dashboard

`/admin` (overview), `/admin/users`, `/admin/users/[id]`, `/admin/storage`, `/admin/system` and
`/admin/approvals` call the API's `/admin/*` routes. `/admin/approvals` is the approval queue for
third-party apps: by status (pending first), the app's details and approval request, approve with a choice
of approval-required scopes (the choice and Approve appear once the scope list has loaded; Suspend never
waits for it) or reject with a note, both only for a pending request and sent with the request's
`review_version` (a request that changed meanwhile is refused and shown again, with a message; the
API's other refusals are explained in place), suspend and unsuspend apps, and suspend or unsuspend a
service account by its ID. Whether the signed-in user is an admin comes from `GET /users/me` (`is_admin`),
fetched after sign-in under the React Query key `['me']`; the "Admin" nav item and the pages are hidden
from everyone else. A failed lookup (a 401 included) just means "not an admin": it shows no error toast and
does not redirect to the login. That flag is cosmetic: the API decides who is an admin (the admin
role, the admin scope and a second factor on the token) and answers 403 otherwise. The code
lives in `src/features/admin/`.

## Developer pages

`/developer` lists the signed-in user's third-party apps (OAuth clients) and registers new ones: client
type, exact redirect URIs, web origins, post-logout redirect URIs, device flow, scopes from
`GET /developer/scopes` (first-party scopes are never offered; approval-required ones are marked), and an
owner (the user or an organization they administer; the user's other organizations are listed disabled,
marked "organization admins only", with a hint that a FireBIM administrator can make them an organization
admin). A confidential app's client secret is shown once.
`/developer/apps/[id]` shows the status, user count and cap, edits or deletes the app and sends the approval
request (a justification per approval-required scope, homepage, privacy policy, support and security
contacts, the API terms) whenever one is needed, also when an approved app adds such a scope (it stays
approved with what was approved until the new request is reviewed). Before saving a change to an approved
app's name, logo, homepage, privacy policy, redirect URIs, post-logout redirect URIs or web origins, it
asks for confirmation: the change makes the app unapproved and unverified until a new request is
approved. A confidential app is approved only with HTTPS redirect and post-logout URIs; the page warns
before the save and above the request when it has an http:// one. `/developer/service-accounts` creates client-credentials clients with a secret
(shown once, rotatable) or a public key (JWK/JWKS; keys with private parts are refused) and shows how to call
the API with them. The developer page starts with the registration steps in plain words and the issuer and API addresses of
the environment, for developers sent there by the examples. The code lives in `src/features/developer/`;
the API does the work through the authorization server's admin API.

## Account

The user's name in the navigation opens the account menu. `/account/apps` lists the third-party apps the
user has given access to (`GET /users/me/authorized-apps`): unverified apps are marked, and each scope is
described in the words the consent screen used. Withdrawing access
asks for confirmation and calls `DELETE /users/me/authorized-apps/{client_id}`. The API may not change
administrator accounts and answers them 403 `USE_ACCOUNT_CONSOLE`; the page then explains that they withdraw it
themselves in Keycloak's account console and links to it (`<issuer>/account/applications`). The menu also links to
Keycloak's account console (`<issuer>/account`) for the password and two-factor sign-in. Both links add
`?referrer=<client id>`, so the console shows a "Back to FireBIM" link to the client's home URL.

## Ontologies page (registry sync)

`/ontologies` lets a signed-in user pull ontology releases from the public FireBIM registry
(https://firebim.org/documentation/ontologies/index.json — no credentials needed) into the connected
API. It calls `POST /ontologies/sync/preview` to compare the registry with the local ontology store and
`POST /ontologies/sync` to publish the missing versions (all new, or a selection). Another registry that
serves the same index format can be entered as the source URL.
