# Findora AI — Vercel Deployment Audit

**Audit date:** 2026-12-08
**Status:** Findings and proposal only. No Vercel configuration or application code has been changed.

## Executive Finding

**Do not deploy the Vercel-generated two-service proposal as-is.** The Vite frontend is suitable for a Vercel static deployment. The Express app can be hosted by Vercel's Express/Node or Container runtime, but Findora's current backend depends on durable SQLite and local image files. Vercel explicitly documents that local files written by a container runtime are instance-local and do not persist after scale-down. A Vercel deployment of the existing API would therefore risk losing or splitting user, report, session, verification, recovery, and upload data.

The smallest safe deployment that preserves the current architecture is:

1. Deploy the Vite frontend as a static Vercel project from the monorepo root.
2. Keep the existing Express API on a host/container with a persistent SQLite volume and persistent upload storage.
3. Give the frontend and API HTTPS hostnames under the same registrable domain, for example `app.example.edu` and `api.example.edu`, and configure exact CORS origins.
4. Do not declare a Vercel API service or service binding for this arrangement.

If both frontend and API must run on Vercel, first migrate the backend to durable external database and object storage, and adapt/test the current SQLite-specific application code. This report does not perform that migration.

## Repository Findings

### Monorepo and packages

- The root [`package.json`](./package.json) defines npm workspaces `shared` and `apps/*`; the root [`package-lock.json`](./package-lock.json) is a workspace lockfile.
- Workspaces present are [`apps/web/package.json`](./apps/web/package.json), [`apps/api/package.json`](./apps/api/package.json), and [`shared/package.json`](./shared/package.json).
- The frontend depends on `@findora/shared` and aliases it to `shared/src` in both [`apps/web/tsconfig.json`](./apps/web/tsconfig.json) and [`apps/web/vite.config.ts`](./apps/web/vite.config.ts). Root installation/build context is therefore the least surprising Vercel setup.
- `npm run build:web` invokes the web workspace build. A direct `npm --workspace=apps/web run build` was executed successfully from the repository root.

### Frontend

- React/Vite entry is [`apps/web/src/main.tsx`](./apps/web/src/main.tsx); the HTML shell is [`apps/web/index.html`](./apps/web/index.html).
- Vite emits a static bundle under `apps/web/dist`; production web build was already verified in the prior Phase 8 audit.
- React Router uses client-side routes, so Vercel needs the standard SPA fallback rewrite to `/index.html`.
- [`apps/web/src/lib/apiClient.ts`](./apps/web/src/lib/apiClient.ts) already supports build-time `VITE_API_BASE_URL`. When unset, requests use relative `/api` paths. It sends `credentials: 'include'` and preserves the local Vite `/api` proxy to `http://localhost:3001` from [`apps/web/vite.config.ts`](./apps/web/vite.config.ts).
- Frontend browser requests call the API; no backend-to-frontend service call was found.

### Express API and data

- [`apps/api/src/server.ts`](./apps/api/src/server.ts) initializes configuration, opens the database, runs migrations and optional demo seeding, creates the orchestrator/app, and calls `app.listen(config.port)`.
- [`apps/api/src/app.ts`](./apps/api/src/app.ts) mounts routes under `/api` (`/api/auth`, `/api/reports`, `/api/verifications`, `/api/notifications`, `/api/handovers`, `/api/moderation`, matching/investigation routes) and exposes `/api/health`.
- Express is technically supported by Vercel. Current Vercel Express docs explicitly allow an Express app export or a port listener. That does not make the application's local data stores durable on Vercel.
- [`apps/api/src/db/database.ts`](./apps/api/src/db/database.ts) uses built-in `node:sqlite`, creates parent directories, enables WAL for non-memory databases, and sets a busy timeout. It runs migrations at API startup.
- The only checked-in migrations are [`001_phase3_core.sql`](./apps/api/src/db/migrations/001_phase3_core.sql) through `004_phase6_workflows.sql`; they are SQLite SQL. The code uses SQLite-specific operations including `PRAGMA`, `VACUUM INTO`, `unixepoch`, `rowid`, and `?` bind parameters. There is no active PostgreSQL adapter or matching migration set in the repository.
- [`apps/api/src/security/uploads.ts`](./apps/api/src/security/uploads.ts) writes sanitized image bytes to a local filesystem path. [`apps/api/src/routes/reportRoutes.ts`](./apps/api/src/routes/reportRoutes.ts) later reads files from that local storage for authenticated/private image serving.
- This API also uses in-memory rate-limit buckets, which would be instance-local in a horizontally scaled serverless deployment.

### Existing Docker deployment

- The root [`Dockerfile`](./Dockerfile) is a multi-stage full application image: it installs all workspaces, builds both API and frontend, copies both build outputs, and starts `apps/api/dist/server.js` with `SERVE_WEB_DIST=true`.
- It is **not an API-only image**. It serves the React SPA and Express API together, so using it as the suggested `app` service while also deploying `apps/api` separately would duplicate the backend and create two isolated runtimes/stores.
- [`docker-compose.yml`](./docker-compose.yml) makes the current persistence model explicit: SQLite is at `/data/findora.sqlite`, uploads at `/storage/uploads`, and both are named persistent volumes. This storage contract is missing from Vercel.

### Authentication, cookies, CSRF, and CORS

- [`apps/api/src/config.ts`](./apps/api/src/config.ts) reads `CORS_ORIGIN`, `APP_HMAC_SECRET`, `DATABASE_PATH`, `UPLOAD_STORAGE_DIR`/`UPLOAD_DIR`, `COOKIE_SECURE`, `TRUST_PROXY`, and other runtime settings.
- [`apps/api/src/app.ts`](./apps/api/src/app.ts) enables credentialed CORS using configured allowed origins; mutating `/api` requests pass through CSRF validation.
- [`apps/api/src/routes/authRoutes.ts`](./apps/api/src/routes/authRoutes.ts) sets `HttpOnly`, `SameSite=Lax`, path `/` cookies, with `Secure` driven by production configuration.
- [`apps/api/src/middleware/auth.ts`](./apps/api/src/middleware/auth.ts) checks the request `Origin` against the exact configured origins and validates session-bound or signed pre-auth CSRF tokens.
- The frontend sends credentials. For an API on a different origin, use HTTPS custom subdomains sharing a registrable domain (for example `app.example.edu` and `api.example.edu`) so the `SameSite=Lax` cookies remain same-site, and configure API CORS to allow the exact frontend origin. A frontend on a default `*.vercel.app` site and API on a different provider's domain may be cross-site; `SameSite=Lax` cookies are not a safe assumption in that arrangement.
- `VITE_API_BASE_URL` is compiled into browser JavaScript. An API origin is public configuration, not a secret. Never put HMAC keys, database credentials, or Gemini keys in any `VITE_*` variable.

## Compatibility Decisions

| Question | Finding |
|---|---|
| A. Can the frontend be a Vercel frontend service? | **Yes.** It is a conventional Vite static SPA with a verified build. Use the root workspace to install/build the shared package correctly. |
| B. Can Express run on Vercel? | **Technically yes; not safely with this current backend state model.** Express is supported, but local SQLite/WAL and image writes are not durable across instance lifetimes or isolated instances. Additional runtime concerns include running migrations at cold start and ensuring the SQL migration files are included in the function bundle. |
| C. Does the root Dockerfile duplicate the API or run the entire application? | **It runs the entire application.** It builds both frontend and API and starts the Express server with static SPA hosting enabled. It is not a frontend-only container or API-only image. |
| D. Will SQLite and uploads persist reliably on Vercel? | **No.** Vercel documents local container writes as instance-local and non-persistent after an instance stops. Serverless function instances also do not provide the stable shared filesystem/volume that SQLite WAL and local uploads require. `/tmp` or an instance filesystem is not a production database/storage solution. |
| E. Are external data services required? | **For the current SQLite app, use a persistent-volume host for the API. For a Vercel-hosted API, yes:** a durable database and object storage are required, plus application code changes. A managed Postgres service and private object store (Vercel Blob or another supported provider) are possible targets, but neither can be substituted by environment variables alone. |

## Current Vercel Services Configuration

As of this audit, Vercel's current multi-service configuration uses the top-level `services` key (Services are documented as Beta), a required `root` per service, and top-level public rewrite rules whose destination is an object such as `{"service":"api"}`. The request keeps its original path when routed into that service. `experimentalServices` is the earlier model; Vercel documents it as unavailable for projects created on or after 2026-07-06.

There are no backend-to-frontend calls that need private service-to-service access. A browser calling a public `/api/*` route is public routing, not a service binding. Therefore **no service binding is appropriate** here.

Although a two-service configuration can route `/api/*` to an Express service and other paths to a frontend service, it cannot supply durable disk for this API. The Vercel-suggested root container plus `apps/api` service is especially unsuitable: the root Dockerfile already starts the API, while the separate API service would start another copy.

## Proposed Safe Vercel Configuration (Frontend Only)

This proposal places the Vercel project root at the repository root (`.`), explicitly selects Vite rather than the root Dockerfile's Container runtime, installs the npm workspaces, builds the web workspace, emits the existing Vite output, and adds SPA deep-link fallback:

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "framework": "vite",
  "installCommand": "npm ci",
  "buildCommand": "npm run build:web",
  "outputDirectory": "apps/web/dist",
  "rewrites": [
    {
      "source": "/(.*)",
      "destination": "/index.html"
    }
  ]
}
```

`VITE_API_BASE_URL` must be set in Vercel's build environment to the actual HTTPS API origin, e.g. `https://api.example.edu`; the example hostname is a placeholder, not a configured deployment endpoint. If the API is served through a same-origin external Vercel rewrite instead, keep `VITE_API_BASE_URL` unset and add an `/api/:path*` external rewrite to the actual API URL before the SPA fallback. That requires an approved API hostname and is not included in the JSON above.

This is **not** a two-service Vercel deployment: the API remains on persistent infrastructure. The API's exact production `CORS_ORIGIN` must match the browser's frontend origin, for example `https://app.example.edu`. Preview deployments need an explicit preview-origin policy; do not use a permissive wildcard with credentialed authentication.

## Environment Variables

### Vercel frontend project

| Variable | Value | Notes |
|---|---|---|
| `VITE_API_BASE_URL` | `https://api.example.edu` (replace with actual API origin) | Build-time public API origin; no secret. Omit only if using a same-origin `/api` reverse-proxy rewrite. |

No database, HMAC, upload, or Gemini secrets belong in the Vercel frontend environment.

### Persistent Express API host

| Variable | Production value/requirement | Notes |
|---|---|---|
| `NODE_ENV` | `production` | Activates production validation/defaults. |
| `PORT` | Provider-assigned port (currently local default `3001`) | The existing server listens on `config.port`. |
| `APP_HMAC_SECRET` | Unique random secret, at least 32 characters | Required by production startup. Keep only in API host secrets. |
| `CORS_ORIGIN` | Exact frontend origin, e.g. `https://app.example.edu` | Comma-separated exact origins if multiple are approved. |
| `COOKIE_SECURE` | `true` | HTTPS-only cookies. |
| `TRUST_PROXY` | `true` when behind a trusted reverse proxy | Configure only when the proxy topology is known. |
| `SEED_DEMO_DATA` | `false` | Avoids inserting synthetic demo records in production. |
| `DATABASE_PATH` | Persistent mounted path, e.g. `/data/findora.sqlite` | Must reside on durable storage, not a Vercel instance filesystem. |
| `UPLOAD_STORAGE_DIR` | Persistent private path, e.g. `/storage/uploads` | Must reside on durable storage and stay outside public web root. |
| `GEMINI_API_KEY` | Optional | Server-only secret; omit if using deterministic local matching. |

## Migration Alternative if the API Must Run on Vercel

Do not make this change as part of deployment configuration alone. A proper Vercel API migration would require, at minimum:

1. Select and provision a durable database. Current migrations and queries are SQLite-specific; add a real adapter and database migrations while preserving existing data through a tested export/import.
2. Move uploaded images to private object storage. Update upload, access-control, deletion, and image-serving code; private evidence must not become public.
3. Review session storage, rate limiting, startup migration behavior, investigation orchestration/idempotency, and concurrent requests for horizontally scaled instances.
4. Test cold starts, parallel invocations, rollback/restore, private uploads, cookie/CSRF behavior, and the complete recovery workflow before cutover.
5. Keep the existing database and uploads unchanged until a verified migration and rollback plan is approved.

Vercel Marketplace databases (for example Postgres providers) and Vercel Blob are platform-compatible storage options, but changing from `node:sqlite` and local filesystem storage is a real architectural migration, not a harmless deployment setting.

## Verification Boundaries

- **Inspected:** workspaces, package manifests, Vite app/build config, Express startup/routes, API URL handling, auth cookies/CSRF/CORS, SQLite/migrations/WAL, uploads, Dockerfile, and Compose volumes.
- **Executed in this audit:** `npm --workspace=apps/web run build` from the monorepo root succeeded.
- **Not executed:** Vercel CLI build/deployment, live function/service invocation, DNS/TLS configuration, or production cookie verification.
- **Not claimed:** no deployment has been performed or verified.

## Official Vercel References Checked

- [Services](https://vercel.com/docs/services) — current `services` model, Beta status, roots, public service rewrites, container services, local development.
- [Service configuration reference](https://vercel.com/docs/services/config-reference) — supported service fields including `root`, `framework`, `runtime`, `entrypoint`, build settings, and bindings.
- [Services routing](https://vercel.com/docs/services/routing) — public rewrites use `{ "service": "..." }`; original request paths reach services.
- [Service bindings](https://vercel.com/docs/services/bindings) — caller-declared internal service-to-service URLs.
- [Vite on Vercel](https://vercel.com/docs/frameworks/frontend/vite) — Vite deployment and SPA rewrite requirements.
- [Express on Vercel](https://vercel.com/docs/frameworks/backend/express) — Express function support and limitations.
- [Container Runtime](https://vercel.com/docs/functions/runtimes/container) and [Docker migration guide](https://vercel.com/docs/functions/runtimes/container/migrate) — container scaling and explicit local-file non-persistence warning.
- [Vercel Storage](https://vercel.com/docs/storage) and [Blob server uploads](https://vercel.com/docs/vercel-blob/server-upload) — database marketplace and object-storage options.
- [Experimental Services](https://vercel.com/docs/services/experimental) — legacy `experimentalServices` eligibility boundary.
