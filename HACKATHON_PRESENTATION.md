# Findora AI — Hackathon Presentation

## 1. Problem

Campus lost-and-found is fragmented across desks, group chats, and informal posts. A plausible visual match is not proof of ownership, and publicly asking for detailed identifiers can expose private information or help a false claimant.

## 2. Solution and target users

Findora AI gives students a shared lost/found reporting workflow and gives campus moderators an explicit role in ownership decisions. Students report lost items or found custody; campus staff review evidence and coordinate recovery through public campus handover points.

## 3. Core product flow

1. A student reports an item with public appearance details and optional photos.
2. The system ranks compatible lost/found candidates and explains supporting, conflicting, and missing evidence.
3. The claimant answers a private ownership challenge; the server evaluates the answer without returning its stored secret.
4. A matching answer enters `pending_review`; it does not unlock recovery.
5. An independent moderator approves or rejects the claim with a recorded rationale.
6. Only approved cases can initiate recovery. Contact sharing is gated by verification and both parties' consent; both parties must confirm the handover.

## 4. Matching and AI capabilities

- Local image features include perceptual-hash/color and image-quality signals.
- Description analysis uses normalized text, extracted attributes, and TF-IDF-style features.
- Campus-zone proximity and report timing contribute contextual signals.
- Candidate scores are advisory and include explainable evidence; they do not prove identity or approve ownership.
- Optional Gemini description enrichment is schema-validated and falls back to the deterministic local path. It is not enabled or verified in the current evaluation run.

## 5. Architecture

- `apps/web`: React 19, TypeScript, Vite, React Router, TanStack Query, and form validation.
- `apps/api`: Node.js 22, Express, TypeScript, SQLite (`node:sqlite`, WAL), transactional migrations, and local filesystem image storage.
- `shared`: shared TypeScript contracts and Zod schemas.
- SQLite migration 005 adds mandatory moderator approval and seven-day verification expiry. Local filesystem storage means the database and uploaded images require durable storage in any production host.

## 6. Security and privacy

- Passwords use scrypt; session identifiers are opaque and stored hashed.
- Sessions use HttpOnly cookies; state changes require CSRF validation and protected APIs enforce server-side roles.
- Production refuses demo seeding, demo moderator use, and insecure cookies.
- Private clues are stored as HMAC digests; only authorized participants receive challenge prompts, never the secret answer.
- Moderator ID, decision, rationale, timestamp, audit entry, and handover history are recorded.
- AI ranking and clue matching never authorize possession. A separate moderator decision is mandatory.

## 7. Evaluation — synthetic only

Latest deterministic-local benchmark:

- 18 synthetic queries: 15 with a labeled expected match and 3 hard-negative-only; candidate pool size 18.
- Precision@1: **1.000 (15/15)**; Precision@3: **0.283 (15 relevant / 53 retrieved top-three positions)**.
- Recall@3: **1.000 (15/15)**; MRR: **1.000 (15/15)**.
- False-positive rate at score >=60: **0/92 negative pairs**.
- Matching latency on this local run: mean **9.22 ms/query**, P95 **159 ms/query**.
- One expected item was ranked first but remained low-confidence at score 64.

These are synthetic benchmark results, not real-world accuracy, a pilot result, or a production performance guarantee. No real campus-labeled dataset has been evaluated.

## 8. Testing and limits

API and frontend automated tests, TypeScript checks, lint, and production builds are run locally. Browser E2E and manual desktop/mobile review have not been completed. No deployment, live Docker container, or real Resend email delivery has been verified.

Known limitations include optional/unconfigured reset email, in-app-only notifications, no independent campus identity verification, no malware scanner, process-local rate limits, and production persistence/backup setup that remains a host operation. Separate Vercel/Render domains also need an explicit cookie strategy before deployment.

## 9. Next steps

Run full browser E2E and accessibility review; configure and exercise email delivery if required; verify durable production storage, backups, and cookie/CORS behavior; add malware scanning and shared rate limiting; and collect consented real-world labeled cases before making accuracy claims.
