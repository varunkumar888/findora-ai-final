# Findora AI — System Architecture

## 1. Architectural Overview
Findora AI uses a **modular monorepo** structured around a shared TypeScript domain contract (`shared/`), a React + Vite frontend (`apps/web/`), and a Node.js 22 + Express + TypeScript backend (`apps/api/`). SQLite with WAL is the implemented database; PostgreSQL parity is not present.

```
+-----------------------------------------------------------------------+
|                         Frontend (apps/web)                           |
|  React 19 + TypeScript + Vite + Tailwind CSS + Lucide + Framer Motion |
|  TanStack Query | React Hook Form + Zod | React Router                |
+-----------------------------------+-----------------------------------+
                                    | HTTPS / JSON + Multipart (Cookie Auth)
+-----------------------------------v-----------------------------------+
|                        API Gateway (apps/api)                         |
|  Express + Zod Validation + Rate Limiting + RBAC + Audit Middleware   |
+---------+-------------------------+-------------------------+---------+
          |                         |                         |
          v                         v                         v
+-------------------+   +-----------------------+   +-------------------+
| Auth & Security   |   | Investigation         |   | Storage & Media   |
| - scrypt hashing  |   | Orchestrator          |   | - Magic-byte check|
| - HMAC/JWT cookie |   | - State machine       |   | - Re-encode strip |
| - Ownership check |   | - Retries & timeouts  |   | - Private/signed  |
+-------------------+   +-----------+-----------+   +-------------------+
                                    |
        +-------------+-------------+-------------+-------------+
        v             v             v             v             v
  [Vision       [Semantic     [Context      [Match        [Verification
   analysis]     analysis]     analysis]     ranking]      & Notification]
        |             |             |             |             |
        +-------------+-------------+-------------+-------------+
                                    |
                                    v
+-----------------------------------------------------------------------+
|  Data Layer (SQLite)                                                     |
|  Node 22 `node:sqlite` (WAL, FK ON) + transactional SQL migrations        |
|  Reports, Auth, Matching, Verification, Moderation & Recovery data        |
+-----------------------------------------------------------------------+
```

## 2. 10-Stage Investigation Orchestration Pipeline (Phase 5)
The `InvestigationOrchestrator` (`apps/api/src/orchestration/orchestrator.ts`) executes an explicit, typed state machine (`apps/api/src/orchestration/stateMachine.ts`) persisted to SQLite (`003_phase5_orchestration.sql`) across 10 deterministic stages:

1. `request_received` — Intake & idempotency check (`queued -> validating`)
2. `input_validation` — Report integrity validation; `private_item_clues` explicitly excluded
3. `visual_analysis` — (`validating -> analyzing`) `jimp` 64-bit dHash, 16-bin HSV palette, quality score (partial failures degrade cleanly to `warning` rather than aborting)
4. `description_analysis` — Sanitized NLP extraction + TF-IDF/3-gram features + optional schema-validated Gemini enrichment (`aiProvider.ts`, `deterministic-local` fallback on timeout/429/5xx/invalid JSON)
5. `context_analysis` — Campus Zone Graph node & event timestamp preparation
6. `candidate_retrieval` — (`analyzing -> retrieving_candidates`) Opposite-type category-compatible filtering
7. `match_ranking` — (`retrieving_candidates -> ranking`) Hybrid missing-data-aware scoring (`visual: 0.30`, `semantic: 0.25`, `category: 0.15`, `location: 0.10`, `brand: 0.10`, `time: 0.10`)
8. `evidence_assembly` — (`ranking -> assembling_evidence`) Decomposed supporting/conflicting/missing signals & evidence graph preparation
9. `result_persistence` — Idempotent transactional write to `candidate_matches` and `result_match_ids_json`
10. `investigation_completion` — (`assembling_evidence -> completed | completed_with_warnings`) Final state persistence

- **States & Transitions:** `queued`, `validating`, `analyzing`, `retrieving_candidates`, `ranking`, `assembling_evidence`, `completed`, `completed_with_warnings`, `failed` (`-> queued` on explicit manual retry only), `cancelled`. Invalid transitions throw `InvalidStateTransitionError`.
- **Reliability Controls:** Bounded per-stage retries with exponential backoff + jitter (`investigation_retry_attempts`), per-stage `AbortController` timeouts, `maxConcurrent` semaphore, `idempotency_key` deduplication, active/queued cancellation, safe resume skipping already completed stages, and startup recovery (`recoverInterruptedInvestigations()`).
- **Observability:** Structured JSON logger (`apps/api/src/logging/logger.ts`) redacting sensitive tokens, passwords, emails, and private clues.

## 3. Database Schema (Incremental SQLite Migrations)
### Phase 3 Core Schema (`apps/api/src/db/migrations/001_phase3_core.sql` — Active & Tested)
Single-source-of-truth SQLite database (`node:sqlite`, `PRAGMA foreign_keys = ON`, `PRAGMA journal_mode = WAL`, see `ADR-009`):
- `users` (id, email, password_hash [`scrypt`], full_name, role [`student` | `moderator`], campus_id, created_at, deleted_at)
- `auth_sessions` (id, user_id, token_hash, csrf_token, expires_at, revoked_at, created_at)
- `password_reset_tokens` (id, user_id, token_hash, expires_at, used_at, created_at)
- `reports` (id, reporter_id, report_type [`lost` | `found`], title, category, description, color, brand, model, distinguishing_features_json, event_at, campus_zone_id, location_detail_redacted, custody_status, handover_preference, contact_preference, status, is_demo, created_at, updated_at, deleted_at)
- `report_images` (id, report_id, uploader_id, storage_key, mime_type, size_bytes, sha256, is_private_evidence, created_at)
- `private_item_clues` (id, report_id, owner_id, clue_prompt, answer_hash, keywords_hmac_json, created_at) — **strictly server-only; never returned to public or finder endpoints**
- `verification_sessions` (id, lost_report_id, found_report_id, claimant_id, item_title, status [`pending`, `in_progress`, `pending_review`, `verified`, `rejected`, `escalated`, `expired`], attempt_count, max_attempts, expires_at, submission_note, reviewed_by_id, review_notes, reviewed_at, created_at, updated_at)
- `verification_attempts` (id, session_id, attempt_number, passed, evaluator_notes, created_at)
- `notifications` (id, user_id, type, title, body, link_path, is_read, dedup_key, is_demo, created_at)
- `handovers` (id, verification_session_id, owner_id, finder_id, item_title, campus_safe_spot, scheduled_window, status, owner_confirmed, finder_confirmed, contact_consent_owner, contact_consent_finder, dispute_reason, created_at, updated_at)
- `moderation_cases` (id, target_type, target_id, reported_by_id, title, reason, severity, status, assigned_moderator_id, resolution_notes, created_at, updated_at)
- `audit_logs` (id, actor_id, actor_role, action, resource_type, resource_id, metadata_json, ip_address, created_at)

### Phase 4 AI Intelligence Schema (`apps/api/src/db/migrations/002_phase4_matching.sql` — Active & Tested)
- `report_visual_features` (id, report_id, image_id, dhash_hex, hsv_histogram_json, dominant_colors_json, edge_density, brightness_mean, quality_score, analyzer_mode, notes, created_at)
- `report_text_features` (report_id, sanitized_text, extracted_attributes_json, distinctive_tokens_json, tfidf_vector_json, injection_flags_json, analyzer_mode, updated_at)
- `investigation_runs` (id, subject_report_id, status, processing_mode [`deterministic-local` | `gemini-hybrid`], total_duration_ms, summary, unresolved_questions_json, created_at, completed_at)
- `investigation_stages` (id, investigation_id, stage_order, stage_key, stage_name, status, processing_mode, duration_ms, summary, output_json, error_message, created_at)
- `candidate_matches` (id, investigation_id, lost_report_id, found_report_id, ranking_score, confidence_level, score_components_json, matching_attributes_json, supporting_signals_json, conflicting_signals_json, missing_evidence_json, why_ranked_high, needs_human_verification, recommended_action, status, is_demo, created_at, updated_at)

### Phase 5 Orchestration & Reliability Schema (`apps/api/src/db/migrations/003_phase5_orchestration.sql` — Active & Tested)
- Rebuilds `investigation_runs` with `idempotency_key`, `state`, `current_stage`, `retry_count`, `max_retries`, `cancel_requested`, `error_code`, `error_message`, `warnings_json`, `result_match_ids_json`, `created_by_id`, `started_at`, `completed_at`, `updated_at`.
- Rebuilds `investigation_stages` with `pending`/`running`/`completed`/`skipped`/`warning`/`failed`/`cancelled` statuses, `attempt_number`, `error_code`, `started_at`, `completed_at`, and `UNIQUE(investigation_id, stage_key)`.
- Adds `investigation_retry_attempts` (`id`, `investigation_id`, `stage_key`, `attempt_number`, `delay_ms`, `error_code`, `error_message`, `created_at`).

### Phase 6 End-to-End Workflows Schema (`apps/api/src/db/migrations/004_phase6_workflows.sql` — Active & Tested)
- Adds `related_report_id`, `related_investigation_id`, and `UNIQUE(user_id, dedup_key)` partial index on `notifications` to prevent duplicate system event alerts.
- Extends `verification_sessions` with `submission_note`, `reviewed_by_id`, `review_notes`, `reviewed_at` for moderator approval/rejection auditability.
- Rebuilds `handovers` with explicit recovery lifecycle states (`awaiting_verification`, `requested`, `scheduled`, `awaiting_confirmation`, `completed`, `cancelled`, `disputed`), `proposed_notes`, `cancelled_by_id`, and `cancellation_reason`.
- Adds `handover_events` (`id`, `handover_id`, `actor_id`, `actor_role`, `event_type`, `from_status`, `to_status`, `detail`, `created_at`) for immutable recovery timeline auditing.

### Phase 9 Mandatory Moderator Approval (`apps/api/src/db/migrations/005_mandatory_moderator_approval.sql`)
- Rebuilds `verification_sessions` with `pending_review` and `expired` states plus a seven-day `expires_at`.
- Migrates legacy auto-verified active claims back to moderator review and locks associated handovers; unsubstantiated legacy approvals are escalated and cannot be approved. Completed/cancelled/disputed history is retained.
- A clue match only enters `pending_review`. Only a moderator can approve it; only an approved (`verified`) session can initiate recovery. Rejections, expiry, cancellation, and disputes do not authorize handover.

## 4. Security & Privacy Architecture
- **Zero-Trust Untrusted Input:** Report text and OCR/vision strings are never concatenated directly into system prompts; if Gemini is active, inputs are delimited and validated against strict Zod schemas.
- **Clue Isolation:** `private_item_clues` are encrypted/hashed or stored separately and filtered at the repository layer so neither finders nor public report endpoints can read them.
- **Anti-Bruteforce Verification:** Max 3 verification attempts per session; failed attempts can escalate to moderation. A successful clue match remains `pending_review`; AI and clues never authorize possession.
- **PII Redaction:** Contact details remain hidden until a moderator-approved `verification_sessions.status === 'verified'` AND both parties consent to handover.
- **Upload Hardening:** Magic-byte validation, max 5 MB, max 4 images/report, UUID storage keys outside web root, EXIF/XMP stripping via `jimp` / WebP RIFF scrubbing, canonical `storageRoot + path.sep` containment check + orphan cleanup, private authenticated image endpoint `/api/images/:imageId`.
- **Production Guards:** Enforced strong `APP_HMAC_SECRET` (`>= 32` chars) & `SEED_DEMO_DATA=false` defaults when `NODE_ENV=production`, strict `is_demo` isolation in `candidate_retrieval`, rate-limiter stale-IP pruning, and `SIGINT`/`SIGTERM` graceful shutdown.
