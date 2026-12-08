# Findora AI — Repository Status

**Audit scope:** Current monorepo source, SQLite migrations, routes, UI, tests, and deployment files. Status is based on code inspection and commands listed below; it is not a production or pilot certification.

## Phase status

| Phase | Status | Verified evidence and boundary |
|---|---|---|
| 1 — Security hardening | **Partial** | Production demo-seed/login/cookie guards, CSRF/RBAC, private evidence protections, password hashing, and rate-limits are tested. Process-local rate limits and absent malware scanning remain risks. |
| 2 — Authentication and recovery | **Implemented locally** | Signup/login/logout/session revocation and password reset token handling/tests pass. Real email provider setup/delivery is not verified. |
| 3 — Mandatory moderator approval | **Implemented and API-tested** | Successful clue match enters `pending_review`; only an independent moderator may approve; rejection, expiry, cancellation, and dispute cannot authorize handover. |
| 4 — Matching engine | **Implemented; synthetic-only evaluation** | Image/text/context ranking and confidence are tested. No real-world accuracy evidence exists. |
| 5 — Investigation workflow | **Implemented and API-tested** | Report-to-investigation stages, retries, cancellation, idempotency, candidate results, and notifications are exercised. No browser journey run. |
| 6 — Recovery and handover | **Implemented and API-tested** | Moderator approval gates initiation; schedule, consent, dual confirmation, cancellation, dispute, and history are covered. |
| 7 — Moderator dashboard | **Implemented locally** | Backend role protection, ownership-review queue, cases, audit history, and aggregate metrics are present. No real moderator pilot has occurred. |
| 8 — UX and interface | **Partial** | Loading/error/empty states and responsive classes exist; desktop/mobile visual, accessibility, and full navigation review remain unverified. |
| 9 — Testing and QA | **Partial** | Typecheck, lint, API/web tests, builds, migration checks, backup/restore tests, and synthetic evaluation pass. Browser E2E and real labeled evaluation remain outstanding. |
| 10 — Local production readiness | **Partial** | Production API/web builds and Compose configuration validate. Docker image/runtime, persistent host setup, cross-domain cookies, and external backups are unverified. |
| 11 — Hackathon package | **Drafted locally** | Presentation and timed demo script are provided; no live browser demonstration has been delivered. |

## Feature inventory

### Fully implemented and locally verified
- Registration, login, logout, session expiry/revocation, CSRF, server-side role checks, and production demo-account restrictions.
- Lost/found reports, image upload validation, private clue isolation, candidate discovery, and staged investigation execution.
- Password reset with cryptographically random tokens, hash-only persistence, 15-minute expiry, atomic one-time consumption, session revocation, rate limits, and frontend success/failure states.
- Ownership clue evaluation, mandatory moderator approval, rejection, expiry, cancellation/dispute guards, audit metadata, and participant notifications.
- Recovery scheduling, consent, dual-party completion, cancellation/dispute history, SQLite backup, isolated restore, and database integrity checks.

### Partial or requiring external/manual verification
- Password-reset emails: integration tests use a provider stub; credentials, sender verification, real delivery, and failure monitoring are not configured.
- Matching evaluation: only synthetic data. The latest synthetic run is recorded below; it is not a real-world accuracy estimate.
- Deployment: local Docker definitions require durable database and upload mounts; no Docker container, external host, TLS, or deployment was verified.
- UI: unit/component tests pass, but no full browser E2E or manual desktop/mobile/accessibility test is available.
- Notifications: in-app only; no external email/push delivery.
- Campus identity: campus email/ID is not independently verified at signup.

### Missing / known operational risks
- Malware/antivirus scanning for uploaded images.
- Distributed rate limiting: current counters are process-local and reset on API restart; keep a single API instance unless this changes.
- Production persistence/backup monitoring and restore drills are not provisioned.
- The default auth cookie is `SameSite=Lax`; separately hosted Vercel/Render origins need a deliberate same-site/custom-domain design or another secure cookie strategy before deployment.
- Password-reset responses have generic content, but provider calls are awaited only for existing accounts; response-time behavior may still be distinguishable. No timing-side-channel test has been performed.

## Verification run for this report

- `npm run typecheck` — pass.
- `npm run lint` — pass.
- `npm run test:api` — **38 tests passed**, 7 files. Includes moderation transitions, expired/cancelled/disputed rejection, migration preservation/foreign-key validation, password reset, and backup/restore.
- `npm run test:web` — **26 tests passed**, 7 files.
- `npm run build:api` — pass.
- `npm run build:web` — pass.
- `docker compose config --quiet` — pass with temporary non-production values; Docker engine was unavailable, so image/container execution was not possible.
- `npm --workspace=apps/api run eval` — pass, deterministic-local synthetic benchmark:
  - 18 queries (15 with expected match, 3 hard-negative-only); pool of 18; 92 negative pairs.
  - Precision@1 1.000 (15/15); Precision@3 0.283 (15 relevant / 53 retrieved top-three positions); Recall@3 1.000 (15/15); MRR 1.000 (15/15).
  - False-positive rate at score >=60: 0/92; mean 9.22 ms/query; P95 159 ms/query on this local run.
  - One expected item ranked first but was flagged low-confidence at score 64. Synthetic results are not real-world accuracy claims.
- Browser E2E, manual responsive review, Docker image/container, external deployment, real email delivery, and real-world evaluation — **not tested**.

## Prioritized remaining work
1. Run browser-based student → evidence → moderator → recovery journey, plus rejection/cancel/dispute/expiry, on desktop and mobile.
2. Decide and verify cross-origin cookie/custom-domain topology before any separated frontend/API production hosting.
3. Configure and exercise a real email provider if password reset is required.
4. Build/run the Docker image with durable SQLite/WAL and upload mounts; exercise scheduled/off-host backup and restore.
5. Add malware scanning and shared rate-limit storage before accepting untrusted public traffic at scale.
6. Collect consented, manually labeled real-world cases and report denominators before making accuracy claims.

## Overall completion estimate

**Approximately 78%.** The core product, security-sensitive ownership policy, backend workflows, tests, and local builds are present. Remaining work is substantial because browser validation, real provider delivery, production storage/operations, external deployment, and real-world evaluation have not occurred. This is an effort-based estimate, not a phase-count calculation.
