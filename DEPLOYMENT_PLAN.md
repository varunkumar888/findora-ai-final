# Findora AI — Vercel + Render Production Deployment Plan

**Status:** Planning only. No deployment configuration or application code has been changed.
**Deployment URLs:** Not yet known; placeholders below must be replaced with actual provider-assigned/custom domains.

## 1. Recommended Architecture

- **Frontend:** Vercel static Vite deployment from the monorepo root.
- **Backend:** Render native Node.js Web Service using the existing Express API.
- **Persistent data:** One paid Render persistent disk mounted at `/var/data`, holding the SQLite database/WAL files and private uploaded images.
- **Browser-to-API routing:** Vercel proxies `/api/*` to the actual Render service URL. The browser continues to call relative `/api/...` endpoints on the Vercel site. This also keeps existing image URLs such as `/api/images/:id` working without changing frontend code.
- **No Vercel API service/container:** The root Dockerfile already builds and runs both frontend and API; it is not an API-only image. The API should not be deployed a second time on Vercel.

The Render disk must be attached to a paid web-service instance. Render documents that a disk is only available to one service instance; it prevents scaling to multiple instances and zero-downtime deploys. Plan for a short outage during deploy/restart and do not increase the service instance count while using SQLite on this disk.

## 2. Repository and Runtime Inspection

- Root [`package.json`](./package.json) defines npm workspaces `shared` and `apps/*`; [`package-lock.json`](./package-lock.json) is at the repository root.
- Workspace packages are [`shared/package.json`](./shared/package.json), [`apps/web/package.json`](./apps/web/package.json), and [`apps/api/package.json`](./apps/api/package.json).
- The React app starts at [`apps/web/src/main.tsx`](./apps/web/src/main.tsx), uses Vite in [`apps/web/vite.config.ts`](./apps/web/vite.config.ts), and emits static files to `apps/web/dist`.
- Root scripts include `build:web` and `build:api`. The API build script first builds shared and then compiles the API; the API workspace build copies SQL migrations into `dist`.
- [`apps/api/src/server.ts`](./apps/api/src/server.ts) runs startup configuration, opens SQLite, applies migrations, configures the orchestrator, and listens on `config.port`.
- [`apps/api/src/app.ts`](./apps/api/src/app.ts) exposes the `/api/health` endpoint and mounts all API routes under `/api`.
- [`apps/api/src/db/database.ts`](./apps/api/src/db/database.ts) creates parent directories and enables SQLite WAL and a busy timeout for file-backed databases. Migrations run at server startup.
- [`apps/api/src/security/uploads.ts`](./apps/api/src/security/uploads.ts) writes sanitized uploads to the configured local directory. Image routes serve files using database storage keys and access checks.
- [`apps/api/src/config.ts`](./apps/api/src/config.ts) reads `PORT`, production secrets, CORS, database path, upload path, cookie, proxy, demo-seed, and SPA settings.
- [`apps/api/src/routes/authRoutes.ts`](./apps/api/src/routes/authRoutes.ts) sets `HttpOnly`, `SameSite=Lax`, path `/` cookies and uses the configured secure-cookie flag.
- [`apps/api/src/middleware/auth.ts`](./apps/api/src/middleware/auth.ts) validates allowed `Origin` values and session-bound or signed pre-auth CSRF tokens.
- [`apps/web/src/lib/apiClient.ts`](./apps/web/src/lib/apiClient.ts) honors `VITE_API_BASE_URL` when set and otherwise uses relative `/api` URLs, sending credentials. Vite proxies local `/api` requests to `http://localhost:3001`.
- API responses contain relative image paths such as `/api/images/${imageId}`. A Vercel `/api/*` external rewrite is necessary if keeping API URL configuration same-origin and avoiding frontend image URL changes.
- Root [`Dockerfile`](./Dockerfile) builds both workspaces and starts the Express API with `SERVE_WEB_DIST=true`. [`docker-compose.yml`](./docker-compose.yml) mounts persistent volumes at `/data` and `/storage/uploads`.

## 3. Vercel Frontend Settings

Configure a Vercel project connected to this repository:

| Setting | Value |
|---|---|
| Root Directory | `.` (repository root) |
| Framework Preset | Vite |
| Install Command | `npm ci` |
| Build Command | `npm run build:web` |
| Output Directory | `apps/web/dist` |
| Node/build version | Use a supported Node version compatible with the repository; the frontend build uses the root npm workspace install. |

Use the following proposed root `vercel.json` after the actual Render service URL is known. Replace the placeholder host; it is intentionally not an invented deployment URL.

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "framework": "vite",
  "installCommand": "npm ci",
  "buildCommand": "npm run build:web",
  "outputDirectory": "apps/web/dist",
  "rewrites": [
    {
      "source": "/api/:path*",
      "destination": "https://<actual-render-service-host>/api/:path*"
    },
    {
      "source": "/(.*)",
      "destination": "/index.html"
    }
  ]
}
```

The API rewrite must remain before the SPA fallback. Preserve the `/api` prefix in its destination because Express routes themselves are mounted under `/api`. This configuration is a standard external rewrite, not a Vercel multi-service binding.

Set no `VITE_API_BASE_URL` for this proxy arrangement; the existing relative URL default is desired. If Vercel build environment variables contain `VITE_API_BASE_URL`, remove it or leave it empty so API and image requests use the same-origin rewrite. Never place backend secrets in a `VITE_*` variable.

Vercel's API rewrite destination is static configuration. Add the actual Render hostname after Render creates the service. Preview deployment origins also need an explicit policy; the API currently enforces an exact origin allowlist, so do not loosen it to an unrestricted wildcard.

## 4. Render Backend Settings

Create a **Web Service** using the connected Git repository:

| Setting | Value |
|---|---|
| Runtime | Node (native runtime, not Docker) |
| Root Directory | `.` (repository root) |
| Build Command | `npm ci --include=dev && npm run build:api` |
| Start Command | `npm --workspace=apps/api run start` |
| Health Check Path | `/api/health` |
| Node version | `22.22.0` (`NODE_VERSION`); aligns the current Docker image's Node 22 runtime and avoids Render's changing default version. |
| Region | Choose the region closest to intended users; not specified in this plan. |
| Instance plan | Paid plan that supports a persistent disk. |
| Instance count | One while SQLite is the active database. |

Choose **Node** explicitly in Render even though the repository has a root Dockerfile. The root Dockerfile is the full-stack local/container deployment and is not the native API build intended here.

The start command runs the API from its npm workspace, allowing the root workspace's `@findora/shared` link and compiled `shared/dist` to resolve. Explicit disk paths below avoid depending on the working-directory-derived development defaults in `loadConfig()`.

## 5. Persistent Disk Paths

Attach one Render persistent disk to the Web Service:

| Disk setting | Value |
|---|---|
| Mount path | `/var/data` |
| Database file (`DATABASE_PATH`) | `/var/data/findora.sqlite` |
| Upload directory (`UPLOAD_STORAGE_DIR`) | `/var/data/uploads` |

The SQLite `-wal` and `-shm` files are created beside the database file, so they remain under the mounted disk. The upload directory is a child of the same mount. Choose disk capacity using the expected database growth, image count/size, and backup retention; no usage forecast was provided, so a capacity is not fabricated here.

Render's disk is not available during build commands. This is acceptable because compilation does not need the database; the API opens the database and applies migrations at service startup after the disk is mounted.

## 6. Production Environment Variables

### Render Web Service

| Variable | Required value |
|---|---|
| `NODE_ENV` | `production` |
| `NODE_VERSION` | `22.22.0` |
| `APP_HMAC_SECRET` | Generate a unique random secret of at least 32 characters. Store it only in Render's secret environment settings. Do not copy it into this file or source control. |
| `CORS_ORIGIN` | Exact public Vercel frontend origin, e.g. `https://<actual-frontend-domain>`. Comma-separated exact origins only when explicitly required. |
| `COOKIE_SECURE` | `true` |
| `TRUST_PROXY` | `true` when using Render's proxy; confirm that the configured one-hop trust matches the actual path. |
| `SEED_DEMO_DATA` | `false` |
| `DATABASE_PATH` | `/var/data/findora.sqlite` |
| `UPLOAD_STORAGE_DIR` | `/var/data/uploads` |
| `SERVE_WEB_DIST` | `false` (Vercel serves the frontend; do not rely on Express static hosting.) |
| `PORT` | Do not set manually; Render supplies it. The API reads `process.env.PORT` and falls back to `3001` only outside the Render-provided environment. |
| `GEMINI_API_KEY` | Optional server-side secret. Leave unset for deterministic local matching. Never set as a Vercel frontend variable. |

The values containing `<actual-...>` are placeholders that must be replaced after the providers assign domains. No live URL or secret is known at planning time.

### Vercel project

- No secret variables are needed for the frontend proxy arrangement.
- Keep `VITE_API_BASE_URL` unset/empty so client requests remain relative to the frontend origin and pass through the `/api/*` rewrite.
- Do not add `APP_HMAC_SECRET`, `DATABASE_PATH`, `GEMINI_API_KEY`, upload credentials, or other backend-only values to Vercel.

## 7. URL, CORS, Cookie, and CSRF Behavior

1. The browser requests `https://<actual-frontend-domain>/api/...`.
2. Vercel forwards that request to `https://<actual-render-service-host>/api/...` without changing the browser-visible URL.
3. Express receives the original path, so existing `/api/...` route prefixes remain valid.
4. Vercel must pass request cookies, response `Set-Cookie`, request `Origin`, and CSRF headers through the external rewrite. Verify this end-to-end before enabling signups.
5. Set `CORS_ORIGIN` to the exact browser-facing Vercel origin. The CSRF middleware compares `Origin` to this allowlist; an incorrect value causes state-changing requests to fail.
6. Cookies remain `HttpOnly`, `SameSite=Lax`, `Path=/`, and `Secure` in production. With the same-origin Vercel proxy, the browser sends cookies to the frontend origin and Vercel forwards them to Render. Confirm that proxied `Set-Cookie` responses are stored and replayed by the browser.
7. `TRUST_PROXY=true` enables Express proxy awareness as configured in the app. Validate client IP/rate-limit behavior against Render's actual proxy chain.
8. Vercel preview hostnames differ from production. The API's exact CORS/CSRF origin policy will reject an unlisted preview origin; either use a dedicated approved preview API/origin or explicitly approve a stable preview domain. Do not broadly allow arbitrary origins with credentialed requests.

## 8. Risks and Required Work Before Go-Live

### Required operational decisions

- Select approved production and preview domains. These were not provided.
- Create the Render service and record its actual public hostname before setting the Vercel external rewrite.
- Select Render region, paid plan, and disk size based on user and storage needs.
- Generate and store the HMAC secret only in Render.
- Decide whether to deploy an empty production database or migrate existing data. The repository has local SQLite data paths; do not reset, overwrite, or copy a live SQLite database without a verified backup and restore plan.
- Configure and test off-host backup retention. A disk alone is not a backup.

### Operational constraints and risks

- Render persistent disk supports one service instance and disallows zero-downtime deploys; plan deployment windows and short interruptions.
- Automatic schema migrations run on API startup. Take a verified backup before a release that changes schema.
- Render's disk cannot be mounted into build or one-off job environments. Run disk-dependent operations in the service's runtime shell, and copy backups off-host.
- WAL does not make multi-instance access safe. Keep one API instance while using this disk and SQLite.
- `TRUST_PROXY=true` trusts one proxy hop per current configuration; validate request IP behavior before relying on IP-based rate limiting.
- Proxied auth must be verified for initial CSRF cookie acquisition, login, session refresh, logout, image upload/download, and session expiry.
- Vercel's static frontend and Render's API are separate deploys. Ensure the Vercel rewrite is updated when the Render service hostname changes.
- Malware scanning and external email/push delivery remain unconfigured according to the existing project audit; decide whether those are pilot launch blockers.

### Code/configuration changes

- **No API URL code change is expected** with the Vercel same-origin `/api` proxy; `apiClient.ts` already defaults to relative URLs, and image links are relative `/api/...`.
- Add the root `vercel.json` only after the actual Render hostname is known (or edit the placeholder before deployment).
- No Render-specific application code change is currently identified for the configured port, disk paths, health route, CORS, and cookie settings.
- If direct browser-to-Render API access is chosen instead of the Vercel proxy, set `VITE_API_BASE_URL` to the actual API URL and separately fix API-returned relative image URLs so they resolve to the API host. Configure cross-origin credentialed CORS and test SameSite behavior. This is not the recommended plan.

## 9. Verification Commands and Go-Live Checks

### Before deployment (from repository root)

```powershell
npm ci
npm run typecheck
npm run lint
npm run test:api
npm run test:web
npm run build:api
npm run build:web
```

### Render shell checks

Run these in the Render Web Service's runtime shell after the disk is mounted:

```sh
node --version
printf 'database path: %s\n' "$DATABASE_PATH"
printf 'upload path: %s\n' "$UPLOAD_STORAGE_DIR"
test -d /var/data
npm --workspace=apps/api run ops:check
npm --workspace=apps/api run ops:backup
```

The backup command writes under the database directory. Copy verified backups off-host and do not treat a backup on the same disk as sufficient disaster recovery.

### HTTP checks

Replace placeholders with provider-assigned URLs before running:

```sh
curl -fsS "https://<actual-render-service-host>/api/health"
curl -fsSI "https://<actual-frontend-domain>/"
curl -fsSI "https://<actual-frontend-domain>/dashboard"
curl -fsS "https://<actual-frontend-domain>/api/health"
```

Expected: Render health returns `200` with `ok: true`, SQLite and upload storage ready; Vercel root and SPA deep link serve the app; the Vercel-proxied health request returns the same API health JSON.

### Manual browser checks before opening the pilot

- Register and log in; verify cookies are HttpOnly/Secure and requests include credentials.
- Verify `/api/auth/csrf`, a state-changing request, session refresh, and logout through the Vercel proxy.
- Create reports and upload/download an image. Confirm the file survives an API restart/redeploy and private evidence still enforces authorization.
- Confirm moderator-only APIs remain blocked for student accounts.
- Complete a test recovery flow; verify notifications and database records persist after restart.
- Check Render health and run SQLite integrity verification after the test.

No commands above imply deployment has happened. Provider configuration, URL assignment, data migration, and live verification are still pending.

## Official Provider Documentation Checked

- [Render Web Services](https://render.com/docs/web-services) — native Node service, public port binding, build/start commands.
- [Render Persistent Disks](https://render.com/docs/disks) — persistent mount behavior, paid service requirement, single-instance and deployment limitations.
- [Render Health Checks](https://render.com/docs/health-checks) — HTTP health path and accepted status codes.
- [Render Node.js Version](https://render.com/docs/node-version) — supported version selection and current defaults.
- [Vercel Vite](https://vercel.com/docs/frameworks/frontend/vite) — Vite builds and SPA deep-link rewrite.
- [Vercel External Rewrites](https://vercel.com/docs/routing/rewrites) — proxying API requests to an external origin.
