# Findora AI — Backend API Contracts (Phase 3)

Base URL (local dev): `http://localhost:3001/api` (proxied via Vite `/api` in dev).

## Security & Session Model
- **Authentication:** `HttpOnly`, `SameSite=Lax`, `Path=/` opaque session cookie (`findora_session`). `Secure` is enabled automatically when `NODE_ENV=production` or `COOKIE_SECURE=true`.
- **CSRF Protection:** Double-submit / session-bound `X-CSRF-Token` header required on all state-mutating requests (`POST`, `PUT`, `PATCH`, `DELETE`), issued on `/api/auth/login`, `/api/auth/signup`, and `/api/auth/me` (or `/api/auth/csrf`).
- **Rate Limiting:** Sliding-window rate limiters on `/api/auth/*`, password-reset requests (5/hour/IP), password-reset confirmations (10/15 minutes/IP), `/api/verifications/*/attempts`, and `/api/uploads`.
- **Error Shape:**
  ```json
  {
    "error": {
      "code": "VALIDATION_ERROR | UNAUTHORIZED | FORBIDDEN | NOT_FOUND | RATE_LIMITED | CONFLICT | BAD_REQUEST",
      "message": "Human-readable description",
      "details": {}
    }
  }
  ```

---

## Endpoints

### 1. Health & Meta
- `GET /api/health` — Runs SQLite `SELECT 1` liveness probe, verifies `UPLOAD_STORAGE_DIR`, and returns `{ ok: true, db: "sqlite", migrationVersion: 5, environment, storageReady: true, activeInvestigations, failedInvestigationsLast24h, databaseSizeBytes, uploadStorageBytes }` (`503` if database unavailable).

### 2. Authentication & Session
- `GET /api/auth/csrf` — Returns `{ csrfToken }` (rotates or binds to active session/anonymous pre-auth token).
- `POST /api/auth/signup` — Body: `signupSchema`. Creates `student` account (ignores any client `role` field!), hashes password via `crypto.scrypt`, creates session, sets `HttpOnly` cookie, returns `{ user, csrfToken }`.
- `POST /api/auth/login` — Body: `loginSchema`. Verifies `scrypt` hash with `timingSafeEqual`, creates session, sets `HttpOnly` cookie, returns `{ user, csrfToken }`.
- `POST /api/auth/logout` — Revokes active session in `auth_sessions`, clears cookie.
- `GET /api/auth/me` — Returns `{ user, csrfToken }` (`401` if unauthenticated).
- `POST /api/auth/password-reset/request` — Body: `passwordResetSchema`. Requires `RESEND_API_KEY`, `EMAIL_FROM`, and `APP_BASE_URL` together. Sends a 15-minute reset link using a cryptographically random token; only its SHA-256 hash is stored. Returns the same generic `202` for known and unknown accounts when configured, including provider delivery failures; the response explicitly does not confirm delivery. Returns `503` with a safe configuration message if delivery is not configured.
- `POST /api/auth/password-reset/confirm` — Body: `{ token, newPassword }` (64-character hex token; password minimum 8 characters). Atomically consumes a valid, unexpired, single-use token, updates the scrypt password hash, and revokes existing sessions. Tokens are carried in the frontend URL fragment and are not sent in the initial page request.

### 3. Lost & Found Reports
- `GET /api/reports` — Query: `?type=lost|found&category=...&zone=...&status=...&q=...&includeDemo=true|false&page=1&limit=20`. Returns paginated `PublicReportSummary[]` (`private_item_clues` NEVER joined or returned).
- `GET /api/reports/:id` — Returns single `PublicReportSummary` (`is_private_evidence` images excluded unless requester is owner or moderator).
- `POST /api/reports/lost` — Auth required. Body: `reportLostSchema`. Inserts `reports` + isolated `private_item_clues` (hashed answer) in a single SQLite transaction.
- `POST /api/reports/found` — Auth required. Body: `reportFoundSchema`. Inserts `reports` (`report_type = 'found'`).
- `PATCH /api/reports/:id/status` — Auth required (owner or moderator). Updates lifecycle status cleanly and logs audit event if moderator.
- `DELETE /api/reports/:id` — Auth required (owner or moderator). Soft-deletes (`deleted_at`) non-recovered reports.

### 4. Image Uploads & Private Retrieval
- `POST /api/reports/:id/images` — Auth required (owner only). `multipart/form-data` (`image` field, max 5 MB, max 4 per report). Validates actual file magic bytes (`JPEG`, `PNG`, `WebP`), re-encodes via `jimp` to strip EXIF metadata, writes random UUID filename to `STORAGE_DIR` outside public web root.
- `GET /api/images/:imageId` — Serves image bytes with `X-Content-Type-Options: nosniff`. If `is_private_evidence = 1`, enforces requester is uploader, item owner, or `moderator` (`403` otherwise).

### 5. Ownership Verification
- `GET /api/verifications` — Auth required. Lists verification sessions where requester is claimant, lost-item owner, found-item owner, or `moderator` (private prompts, claimant submission notes, attempt details, and moderator rationale are withheld from finders; moderator rationale is only returned to moderators. Secret clue values/hashes are never returned).
- `POST /api/verifications` — Auth required (lost-item owner or `moderator`) + CSRF. Initiates or deduplicates an active/approved verification session (`{ lostReportId, foundReportId, submissionNote? }`), sets a seven-day expiry, logs `audit_logs`, initializes a locked handover (`awaiting_verification`), and emits a deduplicated `verification_required` notification.
- `POST /api/verifications/:id/attempts` — Auth required (claimant only) + CSRF + rate limit. Evaluates normalized answer against HMAC-hashed `private_item_clues`, enforces at most three attempts, and blocks terminal/advanced handovers. A matching clue changes the session to `pending_review`; it does **not** authorize recovery. Exhausted or clue-less cases are escalated and may only be rejected through moderator review. Unresolved sessions expire after seven days.
- `POST /api/verifications/:id/review` — Moderator only (`requireRole('moderator')`) + CSRF. Body: `{ decision: 'approve' | 'reject', notes }`. Only `pending_review` sessions with an active `awaiting_verification` handover may be approved; escalated sessions can only be rejected. Case participants cannot review, and cancelled, completed, disputed, or expired cases are blocked. Decisions atomically record `reviewed_by_id`, `reviewed_at`, rationale, audit entry, handover history, and participant notifications. Approval leaves the handover awaiting explicit recovery initiation.

### 6. Notifications
- `GET /api/notifications` — Auth required. Lists current user's notifications (`?unreadOnly=true&type=...`) including `relatedReportId`, `relatedInvestigationId`, and `unreadCount`.
- `PATCH /api/notifications/:id/read` — Auth required (owner of notification). Marks notification read (`403` for other users).
- `POST /api/notifications/read-all` — Auth required. Marks all user notifications read.

### 7. Recovery, Handover & Disputes
- `GET /api/handovers` — Auth required. Lists handovers where requester is `owner_id`, `finder_id`, or `moderator`, including chronological `history` (`handover_events`). Contact email remains `null` unless `verification_status === 'verified'` AND both `contact_consent_owner` & `contact_consent_finder` are true.
- `POST /api/handovers` — Auth required (participant or moderator) + CSRF. Initiates a recovery request (`requested`) for an eligible `verified` session (`409 VERIFICATION_REQUIRED` if unverified, `409 DUPLICATE_RECOVERY` if already active/completed).
- `PATCH /api/handovers/:id` — Auth required (owner or finder, only after verification, non-terminal only). Updates `campus_safe_spot`, `scheduled_window`, `proposedNotes`, and party consent (`scheduled`), appends `handover_events`, and notifies counterparty.
- `POST /api/handovers/:id/confirm` — Auth required (owner or finder). Marks `owner_confirmed` or `finder_confirmed`, transitions `scheduled -> awaiting_confirmation` on first party confirm and `-> completed` (marking linked reports `recovered`, notifying both parties, and logging `audit_logs`) on mutual confirmation.
- `POST /api/handovers/:id/cancel` — Auth required (participant or moderator) + CSRF. Body: `{ reason }`. Cancels non-terminal handover (`cancelled`), records `handover_events` & `audit_logs`, and notifies counterparty.
- `POST /api/handovers/:id/dispute` — Auth required (owner or finder). Marks non-completed/non-cancelled handover `disputed`, creates a `high`-severity `moderation_cases` record, logs `handover_events` & `audit_logs`, and notifies counterparty + moderators.

### 8. Moderation & Audit Logs (RBAC: `moderator` only)
- `GET /api/moderation/cases` — Moderator only (`403` for `student`). Lists moderation cases with status filter.
- `PATCH /api/moderation/cases/:id` — Moderator only. Updates status (`investigating` | `resolved` | `dismissed`) + `resolution_notes`, and writes an immutable `audit_logs` record in the same transaction.
- `GET /api/moderation/audit-logs` — Moderator only. Returns paginated append-only `audit_logs`.
- `GET /api/moderation/pilot-metrics` — Moderator only. Returns aggregate-only non-PII pilot counts and median latencies computed strictly over `is_demo = 0` live records (`registeredUsers`, `lostReports`, `foundReports`, `potentialMatches`, `moderatorReviewedClaims`, `verifiedClaims`, `completedRecoveries`, `cancelledRecoveries`, `disputedRecoveries`, `failedInvestigations`, `medianSecondsToMatch`, `medianHoursToRecovery`).

### 9. Phase 4–5 Match Discovery & Orchestrated Investigations
- `GET /api/matches` — Query: `?confidence=high|medium|low&q=...&includeDemo=true|false`. Returns ranked `ExplainableCandidateMatch[]` with decomposed signal scores, matching/conflicting/missing evidence, `whyRankedHigh`, `needsHumanVerification`, and `processingMode` (`private_item_clues` never accessed).
- `GET /api/investigations` — Returns `RealInvestigationDetail[]` (demo investigations publicly visible; non-demo user investigations require session auth & owner/moderator check), including workflow `state`, `currentStage`, `retryCount`, `warnings`, `stages` (10 stages), `retryHistory`, `evidenceGraph`, and `timeline`.
- `POST /api/investigations` — Auth required (owner or `moderator`) + CSRF + rate limit. Body: `{ reportId, idempotencyKey?, force?, async? }`. Starts orchestrated investigation (returns `202` if `async: true`, `200` if deduplicated by `idempotencyKey`, `201` on sync completion).
- `POST /api/investigations/run/:reportId` — Auth required (owner or `moderator`) + CSRF + rate limit. Runs the 10-stage orchestrated pipeline synchronously for `reportId`.
- `GET /api/investigations/:id` — Returns full `RealInvestigationDetail` (owner/moderator required for non-demo investigations).
- `GET /api/investigations/:id/stages` — Returns stage-by-stage progress (`state`, `currentStage`, `retryCount`, `warnings`, `stages`, `retryHistory`).
- `GET /api/investigations/:id/results` — Returns final results (`state`, `summary`, `candidateMatches`, `evidenceGraph`, `unresolvedQuestions`, `warnings`).
- `POST /api/investigations/:id/retry` — Auth required (owner or `moderator`) + CSRF + rate limit. Resumes a `failed` investigation from its last incomplete stage (`409 Conflict` if not in `failed` state).
- `POST /api/investigations/:id/cancel` — Auth required (owner or `moderator`) + CSRF + rate limit. Cancels an active or `queued` investigation cleanly (`409 Conflict` if already terminal).
