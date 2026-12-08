# Findora AI — Architectural Decisions Log

The ADRs below retain decision history, but historical intent is not proof of implementation. Current code uses SQLite only (no PostgreSQL schema parity), optional Gemini description enrichment (not multimodal vision), modular pipeline functions rather than autonomous agents, and no verified manual desktop/mobile audit. Refer to `PROJECT_STATUS.md` for current evidence.

## ADR-001: Unified TypeScript Full-Stack over Python/FastAPI
- **Date:** 2026-12-08 (Phase 0)
- **Context:** The host environment has Node.js `v22.18.0` and npm `10.9.3` installed, whereas Python (`python.exe`, `py.exe`, `python3.exe`) resolves only to inaccessible WindowsApps store stubs and `pip` is absent.
- **Decision:** Implement the backend in **Node.js 22 + Express + TypeScript** alongside a **React + Vite + TypeScript** frontend in a unified workspace (`apps/api`, `apps/web`, `shared`).
- **Consequences:** Single-language type safety via shared Zod schemas; zero external Python runtime dependency; immediate local execution and testability.

## ADR-002: Node 22 Built-in `node:sqlite` (PostgreSQL Deferred)
- **Date:** 2026-12-08 (Phase 0)
- **Context:** No `DATABASE_URL` or `SUPABASE_URL` is configured, and native C++ addons like `better-sqlite3` often require Python/`node-gyp` to build if prebuilds fail. Node 22 ships `node:sqlite` (`DatabaseSync`) natively.
- **Decision:** Use `node:sqlite` with WAL mode and strict foreign keys as the active database engine. A future PostgreSQL port is deferred; no equivalent production schema or upgrade path is currently implemented.
- **Consequences:** Zero-setup local persistence with relational integrity. Production use of SQLite requires a single API instance and durable storage.

## ADR-003: Real Local CV + Hybrid Retrieval with Optional Gemini Description Enrichment
- **Date:** 2026-12-08 (Phase 0)
- **Context:** No `GEMINI_API_KEY` or `OPENAI_API_KEY` is currently configured. Rule 3 forbids fake AI responses.
- **Decision:** Implement deterministic image features (`jimp` pixel decoding, HSV color histograms, 64-bit dHash, quality scoring), text attribute/TF-IDF features, and a Campus Zone Graph + temporal engine. An optional Gemini adapter may enrich public descriptions when configured; it does not analyze images or approve claims.
- **Consequences:** Reproducible local matching without API keys. Optional provider behavior requires separately configured credentials and has not been exercised for this release.

## ADR-004: Explicit Typed State-Machine Orchestrator over Heavy Agent Frameworks
- **Date:** 2026-12-08 (Phase 0)
- **Context:** Multi-agent reliability requires deterministic retries, idempotency, schema validation, and fine-grained audit trails in `agent_runs`.
- **Decision:** Build an explicit TypeScript `InvestigationOrchestrator` coordinating typed analysis and workflow modules with Zod contracts, per-stage timeouts, retries, and persisted execution logging. These modules are not autonomous agents.
- **Consequences:** Full observability in the AI Detective Workspace with zero opaque framework magic.

## ADR-005: Missing-Data-Aware Hybrid Scoring Formula
- **Date:** 2026-12-08 (Phase 0)
- **Context:** Many lost/found reports omit photos or brands. Assigning `0` to missing modalities unfairly penalizes valid text-only reports.
- **Decision:** Use provisional weights (`visual: 0.30`, `semantic: 0.25`, `category: 0.15`, `location: 0.10`, `brand: 0.10`, `time: 0.10`), dynamically re-normalizing across present modalities, and explicitly reporting missing fields in `missing_info_json`. Present scores as an evidence-based Match Index (0–100) with Low/Medium/High confidence bands rather than calibrated probabilities.
- **Consequences:** Fairer ranking across partial reports and honest uncertainty communication.

## ADR-006: `npm` Workspaces over `pnpm` on Windows Host
- **Date:** 2026-12-08 (Phase 0)
- **Context:** Direct invocation of `pnpm -v` in the Windows sandbox failed with `EPERM: operation not permitted, open 'C:\Users\varun\package.json'`, whereas `npm 10.9.3` runs cleanly within the workspace.
- **Decision:** Use native `npm` workspaces (`package.json` workspaces for `apps/web`, `apps/api`, and `shared`) and build a clean Tailwind CSS + Lucide React + Radix/accessible primitive UI system compatible with shadcn/ui conventions.
- **Consequences:** Reliable, deterministic dependency installation and script execution across both sandboxed and standard local terminals.

## ADR-007: Forensic Design System & Evidence Framing
- **Date:** 2026-12-08 (Phase 1)
- **Context:** Generic SaaS templates and uncalibrated "95% Match Probability" badges undermine credibility in investigative AI tools. Additionally, Tailwind CSS v4 CSS Grid layouts can overflow on narrow (`390px`) viewports if grid columns lack `min-w-0`.
- **Decision:** Adopt an obsidian/cyan/restrained-violet investigative palette (`DESIGN_SYSTEM.md`) with `Space Grotesk` + `Inter` + `JetBrains Mono`, present matching scores explicitly as a non-calibrated `Evidence Match Index (0–100)` with missing-modality weight redistribution, enforce `min-w-0` across all responsive grid tracks, and explicitly badge all synthetic Phase 1 workflows as `Demo Mode`.
- **Consequences:** Distinctive investigative styling and narrow-grid safeguards are implemented. Manual verification at `1440x900` and `390x844` remains outstanding.

## ADR-008: Step-Scoped Multi-Step Validation & Route Code Splitting
- **Date:** 2026-12-08 (Phase 2)
- **Context:** Calling React Hook Form `trigger(stepFields)` against a merged multi-step Zod schema (`reportLostSchema`) with `mode: 'onTouched'` can cause blur-time error collapse layout shifts or step advancement mismatches when later-step fields are unmounted. Additionally, bundling all 11 pages into one chunk exceeded 500 kB.
- **Decision:** Validate active wizard steps explicitly against `reportLostStep1Schema` / `reportLostStep2Schema` using `mode: 'onChange'` and `reValidateMode: 'onChange'`, separate frontend-only in-memory state cleanly into `DemoWorkspaceContext` with explicit simulation notices, and apply route-level `React.lazy` + Vite `manualChunks`.
- **Consequences:** Main entry JS reduced from `508.55 kB` to `275.57 kB` (`85.14 kB` gzip) with zero chunk warnings and deterministic step transitions.

## ADR-009: Focused 11-Table Phase 3 SQLite Schema (Single-DB Truth over Dual-DB Parity)
- **Date:** 2026-12-08 (Phase 3)
- **Context:** Phase 0 envisioned 18 tables plus mirrored PostgreSQL/`pgvector` migrations. Maintaining untested dual SQLite + Postgres SQL files before AI/vector features exist adds surface area without real verification.
- **Decision:** Implement **11 strictly justified SQLite tables** (`users`, `auth_sessions`, `password_reset_tokens`, `reports`, `report_images`, `private_item_clues`, `verification_sessions`, `verification_attempts`, `notifications`, `handovers`, `moderation_cases`, `audit_logs` — 12 total including attempts) in `001_phase3_core.sql` using `node:sqlite` (`WAL`, `foreign_keys = ON`), deferring AI orchestration tables (`investigations`, `agent_runs`, `embeddings`) to `002_ai_orchestration.sql` in Phases 4–5 and deferring Postgres deployment scripts until real Postgres credentials are configured.
- **Consequences:** Every single table and column in Phase 3 is exercised and tested against a real SQLite database with zero unused schema or false Postgres claims.

## ADR-010: Deterministic-Local Hybrid Intelligence Baseline & Evidence Relationship Graph
- **Date:** 2026-12-08 (Phase 4)
- **Context:** No external paid LLM or embedding API keys are configured in the default environment, and generic "black-box % match" UIs fail to communicate why matches rank or what still requires human verification.
- **Decision:** Implement 4 independent, testable deterministic signals (`visualAnalyzer` 64-bit dHash + 16-bin HSV histogram + quality score via `jimp`; `descriptionAnalyzer` prompt-injection sanitization + lexicon attribute extraction + TF-IDF/3-gram cosine similarity; `contextAnalyzer` Campus Zone Graph BFS + temporal plausibility; `matchEngine` missing-data weight redistribution + contradiction penalties), expose an optional schema-validated Gemini adapter (`aiProvider.ts`) gated on `GEMINI_API_KEY`, and render a live SQLite-derived **Evidence Relationship Graph** (`EvidenceGraph.tsx`) plus **8-stage pipeline**.
- **Consequences:** Full end-to-end explainable matching at `$0.00` external API cost with transparent documentation of lexical-baseline and background-framing limitations.

## ADR-011: Explicit 10-Stage State Machine Orchestrator & SQLite Migration `003` (Phase 5)
- **Date:** 2026-12-08 (Phase 5)
- **Context:** Running pipeline stages in-memory inside an HTTP handler leaves investigations vulnerable to process crashes, duplicate submissions, uncapped concurrency, and silent partial failures. Meanwhile, SQLite ignores `PRAGMA foreign_keys = OFF` when executed inside a `BEGIN...COMMIT` transaction during table rebuild migrations.
- **Decision:** Implement an explicit 10-stage, 10-state orchestrator (`InvestigationOrchestrator` + `VALID_STATE_TRANSITIONS`) persisted across rebuilt `investigation_runs`, `investigation_stages`, and new `investigation_retry_attempts` tables (`003_phase5_orchestration.sql`), update `database.ts` to manage `-- pragma:disable-fk` outside migration transactions, bound stage retries with exponential backoff + jitter, enforce per-stage `AbortController` timeouts and concurrency limits, isolate Gemini enrichment failures (`gemini-hybrid` -> `deterministic-local` fallback), and execute `recoverInterruptedInvestigations()` on server boot.
- **Consequences:** Crash-recoverable, idempotent, cancellable, and observable investigation runs with clean `completed_with_warnings` degradation and zero fake progress simulation in `/workspace`.
