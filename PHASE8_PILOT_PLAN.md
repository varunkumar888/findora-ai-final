# Findora AI — Phase 8 Real-World Pilot & Deployment Audit Plan (`PHASE8_PILOT_PLAN.md`)

**Date:** 2026-12-08  
**Current Milestone:** Preparing Phases 1–7 platform for a controlled campus pilot & single-node persistent cloud/VPS deployment.

---

## 1. What Is Already Ready
- **Core Product Workflows (Phases 1–6):** Lost & found reporting, private-clue HMAC isolation, magic-byte image validation + EXIF/XMP scrubbing, 10-stage stateful `InvestigationOrchestrator`, hybrid matching (`visual` dHash/HSV + `description` TF-IDF/3-gram + `context` Campus Zone Graph + missing-weight redistribution), event-driven deduplicated notifications, blind verification + 3-attempt lockout + moderator approval/rejection, dual-party recovery confirmation, cancellation, disputes, and immutable audit logs.
- **Security Hardening (Phase 7):** Production `APP_HMAC_SECRET` startup enforcement (`>= 32` chars), `SEED_DEMO_DATA=false` default in production, strict `is_demo` matching isolation, `storageRoot + path.sep` image path containment + orphan cleanup, rate-limiter stale-IP pruning, live `GET /api/health` SQLite `SELECT 1` liveness probe, and `SIGINT`/`SIGTERM` graceful shutdown.
- **Automated Quality Baselines:** `27/27` backend tests, `19/19` frontend tests, `typecheck`, `lint`, and multi-user Playwright E2E verified locally.

---

## 2. What Is Incomplete & Addressed in Phase 8
1. **Deployment Packaging & Static SPA / Split-Origin Support:**
   - Need `Dockerfile` + `docker-compose.yml` targeting Node 22 with persistent volume mounts (`/data` and `/storage/uploads`), optional `SERVE_WEB_DIST=true` SPA hosting inside Express (plus `VITE_API_BASE_URL` support in `apiClient.ts`), and `UPLOAD_DIR` / `UPLOAD_STORAGE_DIR` env compatibility.
   - Need `secret` rotation procedure documented cleanly in `DEPLOYMENT.md`.
2. **Real Operational Backup, Restore & Monitoring Tools:**
   - Currently backups are only documented via external `sqlite3` CLI (unavailable by default on all hosts). Need native Node 22 (`node:sqlite` `VACUUM INTO` + `PRAGMA integrity_check`) backup, separate-environment restore verification, disk/storage telemetry, and investigation failure count in `/api/health`.
3. **Privacy-Safe Real-World Evaluation Pipeline & Aggregate Pilot Metrics:**
   - Current `runEval.ts` uses an 18×18 synthetic dataset. Need a formal split-isolated evaluation harness (`tuning` / `validation` / `held_out_eval`) rejecting PII inputs, reporting sample denominators & statistical caveats, plus a moderator-only non-PII aggregate metrics endpoint (`GET /api/moderation/pilot-metrics`).
4. **Network Failure & Expired Session Resilience + Accessibility Review:**
   - Improve `apiClient.ts` handling for offline `TypeError` failures and mid-operation `401` session expiration so users never lose form context silently or get stale UI states.
5. **Pilot Operational Runbooks:**
   - Need `PILOT_USER_GUIDE.md`, `PILOT_MODERATOR_GUIDE.md`, and `PILOT_METRICS.md`.

---

## 3. External Deployment Blockers & Required Human Decisions
- **[BLOCKER — NO HOST CREDENTIALS]:** No external cloud account, SSH key, domain name, TLS certificate, or `APP_HMAC_SECRET` production secret is present in this environment. Deployment files/containers will be prepared and verified locally, **not pushed to an external host without explicit credentials and authorization**.
- **[HUMAN DECISION — CAMPUS ZONE MODEL]:** Current zone names (`eng-quad`, `main-lib`, etc.) are generic campus placeholders; institution approval is required before substituting real building names or official campus branding.
- **[MANUAL CONFIGURATION — RESET EMAIL]:** Password-reset emails can be sent through Resend when `RESEND_API_KEY`, `EMAIL_FROM`, and `APP_BASE_URL` are configured together. Without them, the endpoint fails safely and creates no reset token. Other notifications remain in-app only; campus leadership should decide whether additional email/push delivery is needed.
- **[HUMAN DECISION — STORAGE SCANNING]:** Malware/antivirus scanning (`ClamAV`) is not installed; pilot admins must decide if uploaded photos require an AV sidecar prior to opening signup beyond pilot participants.

---

## 4. Verification Matrix: Testable Without Real Users vs. Requires Real Users

| Category | Testable Locally Without Real Users | Requires Real Pilot Users / Live Host |
| :--- | :--- | :--- |
| **Workflow Logic & Security** | Unit, integration, negative edge-case tests (`401`/`403`/`409`/`429`), backup/restore verification in isolated temp DB, network-offline & session-expiry UX | TLS `HTTPS` termination, `Secure` cookie delivery over real domain, real cloud proxy header rate-limiting |
| **AI Matching Quality** | Synthetic benchmark (`runEval.ts`), split-isolation & schema verification of `pilotEvalHarness.ts` | Precision/Recall/FPR/MRR & human false-positive rate on genuine donated campus lost-and-found reports |
| **Pilot Usability** | Playwright desktop & mobile E2E across 3 accounts, keyboard navigation, accessible contrast & ARIA audit | First-time student & moderator comprehension, recovery drop-off rate, median time to recovery |
