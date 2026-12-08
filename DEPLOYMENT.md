# Findora AI — Deployment Guide (Pilot Release Preparation)

> **Important Honesty Note:** This guide documents the verified production container (`Dockerfile`, `docker-compose.yml`), environment contract, native Node 22 SQLite backup/restore tooling, and Nginx TLS proxy configuration. **No external cloud host deployment has been executed in this session (awaiting host credentials and human approval).**

---

## 1. Architecture Summary & Hosting Requirements

| Tier | Stack | Hosting Requirements | Viable Options |
| :--- | :--- | :--- | :--- |
| **Unified Single-Node (Recommended Pilot)** | `Dockerfile` (`node:22-alpine`) running Express 5 + compiled React SPA (`SERVE_WEB_DIST=true`) | Persistent Linux/Windows host or Docker VM with attached disk volumes (`/data`, `/storage/uploads`) | Single VPS (Hetzner/DigitalOcean `$5–6/mo`), Railway/Render/Fly.io with attached persistent disk |
| **Split Static + API** | Static `apps/web/dist/` + `apps/api/dist/server.js` behind Nginx/Caddy | Reverse proxy `/api/*` -> `:3001`, persistent disk for `DATABASE_PATH` & `UPLOAD_STORAGE_DIR` | Cloudflare Pages / Nginx static + VPS API backend |

> **Cost & Infrastructure Constraint:** Because the active database uses Node 22 built-in `node:sqlite` (`WAL` mode) and uploaded images live in local `UPLOAD_STORAGE_DIR`, **ephemeral serverless functions (Vercel Functions / AWS Lambda) or containers without persistent volume mounts are incompatible** unless migrated to PostgreSQL + external object storage.

---

## 2. Environment Variable Reference (`apps/api` & `apps/web`)

| Variable | Production Requirement | Default (Dev) |
| :--- | :--- | :--- |
| `NODE_ENV` | `production` | `development` |
| `PORT` | Internal listening port (e.g., `3001`) | `3001` |
| `APP_HMAC_SECRET` | **MANDATORY** random secret (`>= 32` non-default chars; startup throws `SECURITY_CONFIG_ERROR` otherwise) | Dev placeholder |
| `CORS_ORIGIN` | Exact HTTPS frontend origin(s), comma-separated (startup fails if empty in production) | `http://localhost:5173` |
| `DATABASE_PATH` | Persistent volume path (e.g., `/data/findora.sqlite`) | `./data/findora.sqlite` |
| `UPLOAD_STORAGE_DIR` / `UPLOAD_DIR` | Private persistent volume path outside web root (e.g., `/storage/uploads`) | `./storage/uploads` |
| `COOKIE_SECURE` | `true` (enforced automatically when `NODE_ENV=production`) | `false` |
| `TRUST_PROXY` | `true` behind Nginx/Caddy/ALB so rate limiters inspect real client IP | `false` |
| `SEED_DEMO_DATA` | `false` (enforced default when `NODE_ENV=production` so demo accounts are never seeded) | `true` |
| `SERVE_WEB_DIST` | `true` for single-container deployment serving `apps/web/dist` with SPA fallback | `false` |
| `WEB_DIST_DIR` | Path to compiled frontend bundle (`apps/web/dist`) | `../../apps/web/dist` |
| `GEMINI_API_KEY` | Optional; omit to stay 100% `deterministic-local` (`$0.00` external API cost) | Unset |
| `VITE_API_BASE_URL` | Optional build-time API origin if frontend and API sit on distinct domains | Empty (relative `/api`) |
| `RESEND_API_KEY` | Optional Resend API key for password-reset email; configure together with `EMAIL_FROM` and `APP_BASE_URL` | Unset (reset email delivery disabled) |
| `EMAIL_FROM` | Verified sender address/name used by Resend; configure together with the other reset-email settings | Unset |
| `APP_BASE_URL` | Frontend origin used to construct reset links; must be HTTPS in production | Unset |

Password-reset delivery stays disabled unless all three email settings are provided. When disabled, the reset-request endpoint responds with a generic `503` and does not create tokens. Configure the Resend sender domain before enabling it. Reset links use a 15-minute, single-use token in the URL fragment; only the token hash is stored, and provider errors are logged without recipient addresses or tokens. Email/push delivery for in-app notifications is not included.

The current auth and pre-auth CSRF cookies use `SameSite=Lax`. When hosting the frontend and API on different sites (for example, their default Vercel and Render hostnames), browsers may omit these cookies on cross-site API `fetch` requests. Use frontend/API hostnames that are same-site, or separately review and test an explicit cross-site cookie configuration without weakening CSRF protections.

### Secret Rotation Procedure (`APP_HMAC_SECRET`)
1. Pre-auth CSRF cookies (`findora_csrf_pre`, 1h TTL) are signed with `APP_HMAC_SECRET`; active user sessions (`findora_session`) use `SHA-256` digests and stay valid across secret rotation.
2. However, `private_item_clues.answer_hash` and `keywords_hmac_json` use `APP_HMAC_SECRET` at report creation time. During an active pilot, rotating `APP_HMAC_SECRET` invalidates automated HMAC verification matching for existing open lost reports unless moderators fall back to manual review (`POST /api/verifications/:id/review`) or re-hash clues during planned migration. Rotate secrets cleanly between pilot cohorts or when re-initializing databases.

---

## 3. HTTPS, Reverse Proxy & Container Deployment

- **TLS Mandatory:** `COOKIE_SECURE=true` prevents browsers from sending cookies over plain `HTTP`. Always terminate TLS (`443`) in front of Findora AI before public access.
- **Docker Compose Quick Start (Persistent Named Volumes):**
  ```bash
  export APP_HMAC_SECRET="$(openssl rand -hex 32)"
  export CORS_ORIGIN="https://pilot.findora.example"
  docker compose up -d --build
  ```

---

## 4. Operational Backup, Integrity Verification & Restore Testing

Findora ships cross-platform native `node:sqlite` operational commands in [backupRestore.ts](./apps/api/src/ops/backupRestore.ts):

- **Frequency & Retention Recommendation:** Run `ops:backup` every **6–24 hours** before maintenance windows; retain **7 daily** and **4 weekly** archives off-host.
- **Hot WAL-Consistent Backup (runs cleanly while API is online via `VACUUM INTO`):**
  ```bash
  npm --workspace=apps/api run ops:backup
  ```
- **Live Integrity Check (`PRAGMA integrity_check` + `PRAGMA foreign_key_check`):**
  ```bash
  npm --workspace=apps/api run ops:check
  ```
- **Isolated Restore Drill:** Restore `findora.sqlite` + `uploads/` into a temporary staging folder using `verifyRestoreInIsolatedDir()` (verified automated in `phase8.ops.test.ts`); **never overwrite the live database during a restore test**.
- **Health & Monitoring (`GET /api/health`):** Reports `ok`, SQLite `SELECT 1` liveness, `migrationVersion`, `activeInvestigations`, `failedInvestigationsLast24h`, `databaseSizeBytes`, and `uploadStorageBytes` (`503` if DB unreachable). External alerting/Prometheus/Grafana is **not pre-configured**; connect your host uptime monitor to `GET /api/health`.
