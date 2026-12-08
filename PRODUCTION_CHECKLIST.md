# Findora AI — Production & Pilot Readiness Checklist

## Security & Secrets
- [x] `NODE_ENV=production` refuses startup if `APP_HMAC_SECRET` is missing, `< 32` chars, or dev default, or if `CORS_ORIGIN` is empty.
- [x] `SEED_DEMO_DATA=false` enforced automatically in `NODE_ENV=production`.
- [x] Real user reports (`is_demo = 0`) never mix with demo fixtures (`is_demo = 1`) in matching or `/api/moderation/pilot-metrics`.
- [x] `private_item_clues` isolated at DB/DTO boundary and hidden from finders.
- [x] Passwords hashed (`scryptSync` + 16-byte random salt + `timingSafeEqual`), sessions `SHA-256` hashed (`HttpOnly`, `SameSite=Lax`, `Secure` in production), CSRF + Origin checks active.
- [x] Production startup rejects `SEED_DEMO_DATA=true`, refuses demo moderator login/session use, and rejects `COOKIE_SECURE=false`.
- [x] A successful ownership clue match only enters `pending_review`; only a moderator may approve an eligible non-expired case. Rejection, expiry, cancellation, and dispute do not authorize a handover.
- [x] Upload magic-byte checks, Jimp re-encode / WebP RIFF metadata scrub, `storageRoot + path.sep` containment check, orphan file cleanup on failure.
- [ ] **Manual Pre-Launch Action:** Set strong `APP_HMAC_SECRET`, exact `CORS_ORIGIN`, provision HTTPS/TLS reverse proxy, and verify `Secure` cookie delivery on target domain.
- [ ] **Manual Pre-Launch Action:** Configure `RESEND_API_KEY`, `EMAIL_FROM`, and HTTPS `APP_BASE_URL` together to enable password reset; verify the sender domain and delivery before inviting users.
- [ ] **Manual Pre-Launch Action:** Create authorized Campus Moderator account in SQLite without demo credentials.
- [ ] **Manual Pre-Launch Action:** Install/start Docker and execute `docker build` plus a live container health check.
- [ ] **Manual Pre-Launch Action:** Run the full student-to-moderator-to-handover journey in a browser on desktop/mobile and verify focus, responsive layout, and real notification delivery.

## Reliability, Backup & Pilot Governance
- [x] Consistent WAL backup (`VACUUM INTO`), isolated restore verification (`verifyRestoreInIsolatedDir`), and `PRAGMA integrity_check` / `foreign_key_check` implemented and automated-tested (`phase8.ops.test.ts`).
- [x] `GET /api/health` checks SQLite liveness, upload storage, `failedInvestigationsLast24h`, `databaseSizeBytes`, and `uploadStorageBytes`.
- [x] Graceful `SIGINT` & `SIGTERM` server shutdown draining active HTTP connections and closing SQLite cleanly.
- [x] Offline network error (`NETWORK_OFFLINE`) and mid-operation `401` session expiration handling in `apiClient.ts` + `AuthContext.tsx`.
- [x] Zero-PII aggregate metrics (`GET /api/moderation/pilot-metrics`) and split-isolated evaluation harness (`pilotEvalHarness.ts`).
- [x] Pilot participant & moderator guides (`PILOT_USER_GUIDE.md`, `PILOT_MODERATOR_GUIDE.md`, `PILOT_METRICS.md`).
- [x] Migration `005_mandatory_moderator_approval.sql` adds the seven-day verification expiry and safely locks legacy unreviewed handovers; migration preservation and foreign-key checks are covered by API tests.
- [ ] **Manual Pre-Launch Action:** Schedule host cron/timer running `ops:backup` and wire external uptime alert to `GET /api/health`.
- [ ] **Manual Pre-Launch Action:** Obtain institution sign-off on campus zone names/branding before replacing generic campus zones.

## Acknowledged Non-Implemented Scope
- [ ] Malware/AV scanning (`ClamAV`) on image uploads is **not implemented**.
- [ ] External push/notification email delivery is **not wired**. Password-reset emails use optional Resend delivery when configured; without all three email settings the reset-request endpoint reports that delivery is unavailable and creates no token.
- [ ] Real-world labeled evaluation data has **not yet been collected** (`pilotEvalHarness.ts` reports `null` until pilot pairs are labeled).
- [ ] Browser E2E is **not configured or executed**. Playwright is a dependency, but no runnable Playwright project/configuration was found.
- [ ] External cloud deployment was **not executed** in this session (requires target host credentials & approval).
