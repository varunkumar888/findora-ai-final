# Findora AI — The Lost & Found Detective

> **Your Campus. Your Belongings. Found Intelligently.**

Findora AI is a privacy-preserving campus lost-and-found application. Its staged investigation pipeline compares visual, descriptive, and campus-context evidence, presents candidate matches for human review, and coordinates moderated recovery.

## Core Capabilities
- **Investigation Orchestration:** A persisted, staged TypeScript workflow runs local image, text, and campus-context analysis, candidate ranking, and evidence assembly with retries and execution history. These are software modules, not autonomous agents.
- **Hybrid Matching Engine:** Fuses local visual color/perceptual-hash features, semantic text features and attribute extraction, campus-zone proximity, and temporal compatibility with missing-data-aware normalization. Optional Gemini support enriches descriptions only; it is not a vision model in this pipeline.
- **Privacy-Preserving Verification:** Stores HMAC-based private clue digests, limits submissions to three attempts, and requires a separate moderator approval after a matching clue before any handover can start. Expired, disputed, or rejected cases cannot authorize recovery.
- **Dedicated Demo Mode:** Clearly labeled synthetic campus investigation scenarios enabling judges to explore lost/found matching, live detective runs, verification success/failure, handover, and moderation end-to-end.

## Repository Structure
- `apps/web` — React + TypeScript + Vite + Tailwind CSS frontend
- `apps/api` — Node.js 22 + Express + TypeScript backend and investigation orchestrator using SQLite
- `shared` — Shared TypeScript types, Zod schemas, and campus zone graph constants

## Documentation Index
- [PROJECT_PLAN.md](./PROJECT_PLAN.md) — Product vision, phase roadmap, and risk mitigations
- [ARCHITECTURE.md](./ARCHITECTURE.md) — System architecture, SQLite schema, security and workflow design
- [DECISIONS.md](./DECISIONS.md) — Architectural decision records
- [IMPLEMENTATION_STATUS.md](./IMPLEMENTATION_STATUS.md) — Current phase progress and known constraints
- [DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md) — Typography scale, color tokens, user journeys, and forensic UI architecture
- [API.md](./API.md) — Backend REST API contracts, CSRF/session rules, and error format
- [.env.example](./.env.example) — Environment configuration reference
- [PHASE8_PILOT_PLAN.md](./PHASE8_PILOT_PLAN.md) — Pre-deployment pilot audit, blockers, and human decisions
- [PILOT_USER_GUIDE.md](./PILOT_USER_GUIDE.md) — Participant onboarding and safe recovery guide
- [PILOT_MODERATOR_GUIDE.md](./PILOT_MODERATOR_GUIDE.md) — Moderator review, dispute handling, and audit guide
- [PILOT_METRICS.md](./PILOT_METRICS.md) — Zero-PII pilot success metric definitions
- [DEPLOYMENT.md](./DEPLOYMENT.md) — Hosting, reverse proxy, TLS/cookies, backup/restore, secret rotation, and container guide
- [PRODUCTION_CHECKLIST.md](./PRODUCTION_CHECKLIST.md) — Security, observability, and operational readiness checklist
- [PHASE7_AUDIT.md](./PHASE7_AUDIT.md) — Full Phase 7 audit findings and mitigations
- [TESTING.md](./TESTING.md) — Automated testing, security checks, and matching evaluation plan
- [PROJECT_STATUS.md](./PROJECT_STATUS.md) — Evidence-based implementation status and blockers
- [HACKATHON_PRESENTATION.md](./HACKATHON_PRESENTATION.md) — Demo presentation with measured synthetic evaluation and limitations
- [DEMO_SCRIPT.md](./DEMO_SCRIPT.md) — 3–5 minute local demonstration steps

## Quick Start
```bash
npm install
npm run build:api
npm run dev:api   # Terminal 1: Express + SQLite API on http://localhost:3001
npm run dev:web   # Terminal 2: Vite frontend on http://localhost:5173 (proxies /api)
```
Verified workspace scripts:
- `npm run typecheck` — Type-check `shared`, `apps/web`, and `apps/api`
- `npm run lint` — ESLint across `apps/` and `shared/`
- `npm run test:api` — Backend unit + integration tests (real temp SQLite DB)
- `npm run test:web` — Frontend Vitest + Testing Library tests
- `npm --workspace=apps/api run eval` — Reproducible matching evaluation benchmark (`Precision@1`, `Recall@3`, `MRR`, latency)
- `npm run build:api` & `npm run build:web` — Production builds

## Matching, Security & Evaluation Summary
- **10-Stage State Machine (`InvestigationOrchestrator`):** Manages `request_received` through `investigation_completion` across explicit workflow states (`queued`, `validating`, `analyzing`, `retrieving_candidates`, `ranking`, `assembling_evidence`, `completed`, `completed_with_warnings`, `failed`, `cancelled`) with SQLite persistence (`003_phase5_orchestration.sql` + `004_phase6_workflows.sql`), bounded retries + jitter, per-stage timeouts, cancellation, idempotency deduplication, strict `is_demo` isolation, and startup crash recovery.
- **Signals:** Visual (`64-bit dHash` + `16-bin HSV` palette + `qualityScore`), Description (prompt-injection sanitization + TF-IDF + char 3-gram + distinctive-mark weighting + optional schema-validated Gemini enrichment), Context (Campus Zone Graph shortest walk + chronological plausibility), and Attributes (color/brand/material matching & contradiction penalties).
- **Evaluation:** Run `npm --workspace=apps/api run eval` for the current synthetic benchmark. Results and denominators are synthetic-only and are not evidence of real-world accuracy; no manually labeled campus dataset has been evaluated.

## Database Migrations & Backup Strategy
- Migrations live in `apps/api/src/db/migrations/` (`001`–`005`) and run transactionally on API startup via `schema_migrations` (`PRAGMA foreign_keys = ON`, `PRAGMA journal_mode = WAL`). Migration 005 adds mandatory moderator approval and seven-day verification expiry while preserving completed recovery history.
- Backup: With SQLite WAL mode, copy consistent snapshots using SQLite's online backup (`sqlite3 data/findora.sqlite ".backup 'backup.sqlite'"`) or stop the API server before archiving `data/findora.sqlite` alongside `storage/uploads/`.

## Status
Core product and local workflows are implemented, including mandatory moderator review. Local automated checks cover API and component workflows; browser E2E, manual responsive review, live container execution, deployment, provider email delivery, and real-world labeled evaluation remain unverified. See [PROJECT_STATUS.md](./PROJECT_STATUS.md) and [PRODUCTION_CHECKLIST.md](./PRODUCTION_CHECKLIST.md) for phase-by-phase status. No external deployment has been performed.
