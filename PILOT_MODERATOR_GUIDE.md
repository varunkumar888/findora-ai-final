# Findora AI — Pilot Moderator Operations Guide

This guide governs authorized `moderator` actions during the controlled campus pilot. Moderator privileges are enforced server-side (`403` for student accounts) and every decision writes to an append-only audit trail.

---

## 1. Reviewing Reports & Suspect Patterns
- Visit **Moderator Audit (`/moderator`)** to inspect open `moderation_cases`, flagged reports, 3-attempt verification lockouts, handover disputes, and live non-PII `Pilot Metrics`.
- Red flags to check:
  - Multiple rapid lost claims against unrelated high-value items (electronics/laptops).
  - Generic descriptions copying a found listing verbatim after it was posted.
  - Prompt-injection strings inside descriptions (`"ignore instructions..."` — automatically flagged by `descriptionAnalyzer.ts`).
- Note: Do **not** expose `private_item_clues` answers or claimant submission notes to finders or outside participants.

## 2. Inspecting Matches & Investigations
- Open **AI Detective Console (`/workspace`)** or **Match Discovery (`/matches`)** to review `10-stage` execution ledgers, warnings (`completed_with_warnings`), failed runs (`Retry Failed Run`), supporting vs. conflicting signals, and missing modalities.
- AI match scores remain strictly advisory; never approve a claim on score alone.

## 3. Ownership Verification Approval & Rejection (`/verification`)
1. Open **Verification Center (`/verification`)** signed in as a moderator.
2. Review sessions in `pending_review`, attempt history, seven-day expiry, and claimant notes (`submissionNote`). A matching clue is evidence to inspect, not authorization.
3. Independently validate the claim using available custody evidence. Do not review a case in which you are a participant. Escalated sessions have no successful clue match and may be rejected but cannot be approved.
4. Use **Authorized Moderator Verification Decision**:
   - Approve only a non-expired `pending_review` session with a live handover in `awaiting_verification`; include a rationale (`>= 5` chars). The system records reviewer, decision, timestamp, rationale, audit event, and participant notifications. The claimant must still initiate recovery.
   - Reject with a clear reason -> sets status `rejected`, cancels the pending handover, clears contact/confirmation consent, and notifies both parties.
   - Expired, cancelled, completed, or disputed cases cannot be approved. Expiry is seven days from session creation; do not extend it by changing the database.

## 4. Handling Disputes & Non-Matching Reports
- **Handover Disputes:** When an owner or finder files a dispute (`POST /api/handovers/:id/dispute`), handover transitions to `disputed` and creates a high-severity moderation case. Contact parties separately via campus desk protocol before resolving the case on `/moderator`.
- **Unmatched Reports:** Reports with `0` compatible candidates remain `active`. Advise submitters to upload clear daylight photos (`JPEG`/`PNG`) or expand physical feature descriptions and re-run investigation on `/workspace`.
- **PII Hygiene:** Never paste full student emails, secret clue answers, or private receipts into public report titles, notifications, or screenshots.
