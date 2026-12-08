# Findora AI — Project Plan

> **Tagline:** Your Campus. Your Belongings. Found Intelligently.

## 1. Product Vision
Findora AI is a privacy-preserving, multi-agent Campus Lost & Found Detective platform. Instead of forcing students to scroll endlessly through unorganized bulletin boards, Findora AI actively investigates lost and found reports using specialized AI agents, fuses visual, semantic, and spatiotemporal evidence, verifies true ownership without leaking private clues, and coordinates safe campus handovers.

## 2. Environment & Feasibility Findings (Phase 0)
Workspace and host inspection revealed:
- **Workspace state:** Empty greenfield workspace (`c:\Users\varun\OneDrive\Desktop\Hackthon Wars`).
- **Available runtimes:** Node.js `v22.18.0`, npm `10.9.3`, Git `2.53.0`. Node 22 includes built-in `node:sqlite` (`DatabaseSync`).
- **Unavailable runtimes:** Python (`python.exe`, `py.exe`, `python3.exe`) points only to inaccessible Windows Store stubs; `pip` is unavailable.
- **Configured external credentials:** None currently set (`GEMINI_API_KEY`, `SUPABASE_URL`, `DATABASE_URL` are `NOT_SET`).
- **Available built-in AI/Asset tools:** Antigravity `image-generator` and `browser` subagent for visual asset generation and real browser E2E testing.

**Current implementation note:** The repository implements React + Vite, Node.js 22 + Express, SQLite/WAL, Jimp-based local image features, deterministic text/context matching, and optional schema-validated Gemini description enrichment. PostgreSQL/pgvector parity and Gemini multimodal vision are not implemented. See [ARCHITECTURE.md](./ARCHITECTURE.md) and [PROJECT_STATUS.md](./PROJECT_STATUS.md) for verified scope.

## 3. Incremental Phase Roadmap

| Phase | Name | Scope & Exit Criteria | Status |
| :--- | :--- | :--- | :--- |
| **Phase 0** | Workspace Discovery & Planning | Inspect environment, define architecture, risks, DB schema, and create all 6 planning docs. | **Complete** |
| **Phase 1** | Product Design & UX | Define user journeys, design tokens (dark navy/charcoal + cyan/electric blue + violet), component architecture, custom generated visual assets, and responsive shell prototype verified in browser. | **Complete** |
| **Phase 2** | Frontend Foundation | Implement React + Vite + Tailwind + Router + TanStack Query + RHF/Zod app shell, all 11 required pages, typed models, reusable components, and accessible navigation. | **Complete** |
| **Phase 3** | Backend & Database | Implement SQLite (`node:sqlite`) migrations, Express TypeScript API, `scrypt` + `HttpOnly` session auth, RBAC, upload validation, rate limiting, audit logging, and API tests. | **Complete locally; SQLite only** |
| **Phase 4** | AI Intelligence & Matching Engine | Implement real pixel-level CV analysis + perceptual hashing (`jimp`), TF-IDF/BM25 + attribute extraction, campus spatial graph + temporal compatibility, missing-data-aware hybrid ranking, confidence bands, and optional Gemini multimodal integration. | **Complete** |
| **Phase 5** | Investigation Orchestration & Reliability | Implement 10-stage, 10-state typed orchestrator (`InvestigationOrchestrator` + `stateMachine.ts`), SQLite v3 orchestration/retry persistence, timeouts, bounded exponential backoff, idempotency, cancellation, startup crash recovery, resilient Gemini fallback, and live `/workspace` controls. | **Complete** |
| **Phase 6** | Ownership Verification & Recovery | Connect Notifications, Verification Center (blind challenge + moderator Approve/Reject), and Recovery Handover (`requested`, `scheduled`, `awaiting_confirmation`, `completed`, `cancelled`, `disputed`, `handover_events`) end-to-end with multi-user Playwright E2E verification. | **Complete** |
| **Phase 7** | Production Readiness & Release Hardening | Full codebase/security audit (`PHASE7_AUDIT.md`), production secret & demo isolation guards, upload containment + orphan cleanup, expanded 18×18 synthetic eval benchmark, dashboard error/demo cleanup, deployment/checklist docs (`DEPLOYMENT.md`, `PRODUCTION_CHECKLIST.md`), and expanded Playwright E2E verification. | **Complete** |
| **Phase 8** | Real-World Pilot & Cloud Deployment Prep | Pre-deployment audit (`PHASE8_PILOT_PLAN.md`), Docker + persistent volume specs, WAL backup/restore + integrity scripts (`ops/backupRestore.ts`), PII-free split evaluation harness (`eval/pilotEvalHarness.ts`), zero-PII pilot metrics API, offline/expired-session UX resilience, and pilot guides (`PILOT_USER_GUIDE.md`, `PILOT_MODERATOR_GUIDE.md`, `PILOT_METRICS.md`). | **Complete (Local; External Host Pending Credentials)** |
| **Phase 9** | Testing, Security & Evaluation | Run unit, integration, security, and browser E2E tests + reproducible matching evaluation script (Precision@K, Recall@K, FPR, Verification FAR, latency) against labeled campus dataset. | Pending |
| **Phase 10** | Deployment Readiness | Environment docs, seed/migration scripts, production build verification, health checks, README, and demo guide. | Pending |
| **Phase 11** | Hackathon Presentation | Architecture diagram, 3-minute demo flow, evaluation summary, security posture, and documented limitations. | Pending |

## 4. Technical Risks & Mitigations
1. **No external LLM/Vector DB keys in default environment:** Mitigated by building genuine deterministic CV (`jimp` color histograms, dHash, image quality) + BM25/TF-IDF + structured NLP + campus spatial graph engines locally, while supporting seamless `@google/genai` multimodal activation via `GEMINI_API_KEY`. Every `agent_runs` record logs its exact execution engine (`local-deterministic` vs `gemini-multimodal`).
2. **Private clue leakage via LLM or public APIs:** Mitigated by storing `private_item_clues` in an isolated table never joined into public/finder DTOs, sanitizing untrusted inputs against prompt injection, and enforcing deterministic rule checks + retry locks before any contact info is shared.
3. **Node `node:sqlite` experimental warning / concurrency:** Mitigated by wrapping `DatabaseSync` in a clean repository layer with `WAL` mode, `busy_timeout`, `foreign_keys = ON`, and strict prepared statements.
4. **Image upload security:** Mitigated by magic-byte MIME verification (PNG/JPEG/WebP only), 5 MB size cap, filename randomization (UUID), and EXIF/metadata stripping via re-encoding.
