import crypto from 'node:crypto';
import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { verificationCreateSchema, verificationReviewSchema } from '@findora/shared';
import type { AppConfig } from '../config.js';
import { createAuthMiddleware } from '../middleware/auth.js';
import { ApiError } from '../middleware/errors.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { extractNormalizedTokenHashes, hmacNormalizedAnswer } from '../security/crypto.js';
import { writeAuditLog } from '../services/auditService.js';
import { createNotification, notifyActiveModerators } from '../services/notificationService.js';
import {
  expireStaleVerificationSessions,
  expireVerificationSessionIfNeeded,
} from '../services/verificationExpiry.js';

const attemptSchema = z.object({
  answers: z.record(z.string().trim().min(1, 'Answer cannot be empty').max(300)),
  submissionNote: z.string().trim().max(400).optional(),
});

const VERIFICATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function createVerificationRouter(db: DatabaseSync, config: AppConfig) {
  const router = Router();
  const { requireAuth, requireRole } = createAuthMiddleware(db, config);
  const attemptLimiter = createRateLimiter({ windowMs: 60_000, max: 15, keyPrefix: 'verify' });

  router.get('/', requireAuth, (req, res) => {
    expireStaleVerificationSessions(db);
    const isMod = req.authUser!.role === 'moderator';
    const rows = db
      .prepare(
        `SELECT vs.*, lr.reporter_id AS lost_owner_id, fr.reporter_id AS found_owner_id,
                pc.id AS clue_id, pc.clue_prompt,
                ur.full_name AS reviewed_by_name
         FROM verification_sessions vs
         JOIN reports lr ON lr.id = vs.lost_report_id
         JOIN reports fr ON fr.id = vs.found_report_id
         LEFT JOIN private_item_clues pc ON pc.report_id = vs.lost_report_id
         LEFT JOIN users ur ON ur.id = vs.reviewed_by_id
         WHERE ? = 1 OR vs.claimant_id = ? OR lr.reporter_id = ? OR fr.reporter_id = ?
         ORDER BY vs.created_at DESC, vs.rowid DESC`,
      )
      .all(isMod ? 1 : 0, req.authUser!.id, req.authUser!.id, req.authUser!.id) as Array<{
      id: string;
      lost_report_id: string;
      found_report_id: string;
      claimant_id: string;
      lost_owner_id: string;
      found_owner_id: string;
      item_title: string;
      status: string;
      attempt_count: number;
      max_attempts: number;
      escalation_reason: string | null;
      submission_note: string | null;
      reviewed_by_name: string | null;
      reviewed_by_id: string | null;
      review_notes: string | null;
      reviewed_at: string | null;
      expires_at: string;
      clue_id: string | null;
      clue_prompt: string | null;
      created_at: string;
      updated_at: string;
    }>;

    const sessions = rows.map((row) => {
      const canViewClaimantDetails =
        isMod ||
        req.authUser!.id === row.claimant_id ||
        req.authUser!.id === row.lost_owner_id;

      const attempts = canViewClaimantDetails
        ? (db
            .prepare(
              `SELECT attempt_number, passed, evaluator_notes, created_at
               FROM verification_attempts
               WHERE session_id = ?
               ORDER BY attempt_number ASC`,
            )
            .all(row.id) as Array<{
            attempt_number: number;
            passed: number;
            evaluator_notes: string;
            created_at: string;
          }>)
        : [];

      return {
        id: row.id,
        lostReportId: row.lost_report_id,
        foundReportId: row.found_report_id,
        claimantId: row.claimant_id,
        lostOwnerId: row.lost_owner_id,
        foundOwnerId: row.found_owner_id,
        itemTitle: row.item_title,
        status: row.status,
        attemptCount: row.attempt_count,
        maxAttempts: row.max_attempts,
        escalationReason: row.escalation_reason ?? undefined,
        submissionNote: canViewClaimantDetails ? row.submission_note : null,
        reviewedByName: row.reviewed_by_name,
        reviewedById: row.reviewed_by_id,
        reviewNotes: isMod ? row.review_notes : null,
        reviewedAt: row.reviewed_at,
        expiresAt: row.expires_at,
        questions:
          canViewClaimantDetails && row.clue_prompt
            ? [
                {
                  id: row.clue_id ?? 'CLUE-PROMPT',
                  prompt: row.clue_prompt,
                  hintCategory: 'Private Ownership Proof',
                },
              ]
            : [],
        attempts: attempts.map((a) => ({
          attemptNumber: a.attempt_number,
          passed: a.passed === 1,
          evaluatorNotes: a.evaluator_notes,
          submittedAt: a.created_at,
        })),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      };
    });

    res.json({ sessions });
  });

  router.post('/', requireAuth, (req, res) => {
    const parsed = verificationCreateSchema.parse(req.body);
    const lost = db
      .prepare("SELECT * FROM reports WHERE id = ? AND report_type = 'lost' AND deleted_at IS NULL")
      .get(parsed.lostReportId) as { id: string; reporter_id: string; title: string } | undefined;
    const found = db
      .prepare("SELECT * FROM reports WHERE id = ? AND report_type = 'found' AND deleted_at IS NULL")
      .get(parsed.foundReportId) as
      | { id: string; reporter_id: string; handover_preference: string | null }
      | undefined;

    if (!lost || !found) {
      throw new ApiError(404, 'NOT_FOUND', 'Lost or found report not found.');
    }

    if (lost.reporter_id !== req.authUser!.id && req.authUser!.role !== 'moderator') {
      throw new ApiError(403, 'FORBIDDEN', 'Only the lost-item owner may initiate verification.');
    }

    expireStaleVerificationSessions(db);

    // Deduplicate active or already-verified sessions for the same pair
    const existing = db
      .prepare(
        `SELECT id, status FROM verification_sessions
         WHERE lost_report_id = ? AND found_report_id = ? AND claimant_id = ?
           AND status IN ('pending', 'in_progress', 'pending_review', 'verified')
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(lost.id, found.id, req.authUser!.id) as { id: string; status: string } | undefined;

    if (existing) {
      res.status(200).json({ sessionId: existing.id, deduplicated: true, status: existing.status });
      return;
    }

    const sessionId = `VER-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const handoverId = `HND-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const expiresAt = new Date(Date.now() + VERIFICATION_TTL_MS).toISOString();

    db.exec('BEGIN;');
    try {
      db.prepare(
        `INSERT INTO verification_sessions (
          id, lost_report_id, found_report_id, claimant_id, item_title, status,
          attempt_count, max_attempts, submission_note, expires_at
        ) VALUES (?, ?, ?, ?, ?, 'pending', 0, 3, ?, ?)`,
      ).run(
        sessionId,
        lost.id,
        found.id,
        req.authUser!.id,
        lost.title,
        parsed.submissionNote ?? null,
        expiresAt,
      );

      db.prepare(
        `INSERT INTO handovers (id, verification_session_id, owner_id, finder_id, item_title, campus_safe_spot, scheduled_window, status)
         VALUES (?, ?, ?, ?, ?, ?, 'Pending scheduling', 'awaiting_verification')`,
      ).run(
        handoverId,
        sessionId,
        lost.reporter_id,
        found.reporter_id,
        lost.title,
        found.handover_preference ?? 'Main Library Ground Floor Security Counter',
      );

      db.prepare(
        `INSERT INTO handover_events (id, handover_id, actor_id, actor_role, event_type, from_status, to_status, detail)
         VALUES (?, ?, ?, ?, 'HANDOVER_CREATED_LOCKED', NULL, 'awaiting_verification', 'Handover initialized pending ownership verification.')`,
      ).run(`HEVT-${crypto.randomUUID().slice(0, 8)}`, handoverId, req.authUser!.id, req.authUser!.role);

      createNotification(db, {
        userId: req.authUser!.id,
        type: 'verification_required',
        title: `Ownership Verification Started (${lost.title})`,
        body: `Blind ownership challenge ${sessionId} opened for ${lost.id} ↔ ${found.id}.`,
        linkPath: '/verification',
        dedupKey: `ver-open:${sessionId}`,
        relatedReportId: lost.id,
      });

      writeAuditLog(db, {
        actorId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: 'VERIFICATION_SESSION_CREATED',
        resourceType: 'verification_session',
        resourceId: sessionId,
        metadata: { lostReportId: lost.id, foundReportId: found.id },
        ipAddress: req.ip,
      });

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    res.status(201).json({ sessionId, deduplicated: false });
  });

  router.post('/:id/attempts', requireAuth, attemptLimiter, (req, res) => {
    const parsed = attemptSchema.parse(req.body);
    expireVerificationSessionIfNeeded(db, String(req.params.id ?? ''));
    const session = db
      .prepare(
        `SELECT vs.*, fr.reporter_id AS found_owner_id, h.status AS handover_status
         FROM verification_sessions vs
         JOIN reports fr ON fr.id = vs.found_report_id
         JOIN handovers h ON h.verification_session_id = vs.id
         WHERE vs.id = ?`,
      )
      .get(String(req.params.id ?? '')) as
      | {
          id: string;
          lost_report_id: string;
          found_report_id: string;
          claimant_id: string;
          found_owner_id: string;
          item_title: string;
          status: string;
          attempt_count: number;
          max_attempts: number;
          expires_at: string;
          handover_status: string;
        }
      | undefined;

    if (!session) {
      throw new ApiError(404, 'NOT_FOUND', 'Verification session not found.');
    }

    if (session.claimant_id !== req.authUser!.id) {
      throw new ApiError(403, 'FORBIDDEN', 'Only the session claimant may submit answers.');
    }

    if (session.status === 'expired') {
      throw new ApiError(409, 'VERIFICATION_EXPIRED', 'This ownership verification has expired.');
    }

    if (session.handover_status !== 'awaiting_verification') {
      throw new ApiError(
        409,
        'INVALID_STATE_TRANSITION',
        'Ownership evidence cannot be submitted after its handover is cancelled, disputed, or otherwise advanced.',
      );
    }

    if (
      session.status === 'escalated' ||
      session.status === 'pending_review' ||
      session.status === 'verified' ||
      session.status === 'rejected' ||
      session.status === 'expired' ||
      session.attempt_count >= session.max_attempts
    ) {
      throw new ApiError(
        409,
        'VERIFICATION_LOCKED',
        'Verification session is already finalized or locked.',
      );
    }

    const clue = db
      .prepare('SELECT * FROM private_item_clues WHERE report_id = ?')
      .get(session.lost_report_id) as
      | {
          id: string;
          answer_hash: string;
          keywords_hmac_json: string;
        }
      | undefined;

    const submittedText = Object.values(parsed.answers).join(' ');
    let passed = false;
    if (clue) {
      const exactHash = hmacNormalizedAnswer(submittedText, config.hmacSecret);
      const submittedTokens = new Set(extractNormalizedTokenHashes(submittedText, config.hmacSecret));
      const expectedKeywords = JSON.parse(clue.keywords_hmac_json) as string[];
      const keywordOverlap = expectedKeywords.some((kwHash) => submittedTokens.has(kwHash));
      passed = exactHash === clue.answer_hash || keywordOverlap;
    }

    const nextAttempt = session.attempt_count + 1;
    let nextStatus = passed ? 'pending_review' : 'in_progress';
    let notes = !clue
      ? 'Submitted for moderator ownership inspection (no automated private clue registered).'
      : passed
        ? 'Ownership evidence matched private clues and is pending moderator review. This does not authorize item transfer.'
        : `Verification mismatch (${session.max_attempts - nextAttempt} attempt(s) remaining).`;
    let escalationReason: string | null = null;

    if (!clue) {
      nextStatus = 'escalated';
      escalationReason = 'No automated clue registered; escalated to Campus Moderator for review.';
    } else if (!passed && nextAttempt >= session.max_attempts) {
      nextStatus = 'escalated';
      escalationReason = 'Exceeded 3 verification attempts (anti-bruteforce lockout).';
      notes = '3 failed attempts reached. Session locked and escalated to Campus Moderator.';
    }

    db.exec('BEGIN;');
    try {
      db.prepare(
        `UPDATE verification_sessions
         SET attempt_count = ?, status = ?, escalation_reason = COALESCE(?, escalation_reason),
             submission_note = COALESCE(?, submission_note), updated_at = datetime('now')
         WHERE id = ?`,
      ).run(
        nextAttempt,
        nextStatus,
        escalationReason,
        parsed.submissionNote ?? null,
        session.id,
      );

      db.prepare(
        `INSERT INTO verification_attempts (id, session_id, attempt_number, passed, evaluator_notes)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(`ATT-${crypto.randomUUID()}`, session.id, nextAttempt, passed ? 1 : 0, notes);

      if (passed) {
        createNotification(db, {
          userId: session.claimant_id,
          type: 'verification_required',
          title: `Evidence Received — Moderator Review Pending (${session.item_title})`,
          body: 'Your ownership evidence matched. A campus moderator must approve it before recovery or contact sharing is allowed.',
          linkPath: '/verification',
          dedupKey: `review-pending:${session.id}`,
          relatedReportId: session.lost_report_id,
        });

        createNotification(db, {
          userId: session.found_owner_id,
          type: 'verification_required',
          title: `Ownership Claim Awaiting Moderator Review (${session.item_title})`,
          body: 'A claimant submitted matching ownership evidence. No handover is authorized until a campus moderator decides.',
          linkPath: '/verification',
          dedupKey: `review-pending-finder:${session.id}`,
          relatedReportId: session.found_report_id,
        });

        notifyActiveModerators(db, {
          type: 'verification_required',
          title: `Ownership Review Needed (${session.id})`,
          body: `${session.item_title} has matching evidence and requires an explicit moderator decision before recovery.`,
          linkPath: '/verification',
          dedupKey: `ownership-review:${session.id}`,
          relatedReportId: session.lost_report_id,
        });

        writeAuditLog(db, {
          actorId: session.claimant_id,
          actorRole: req.authUser!.role,
          action: 'VERIFICATION_EVIDENCE_MATCHED_PENDING_REVIEW',
          resourceType: 'verification_session',
          resourceId: session.id,
          metadata: { expiresAt: session.expires_at },
          ipAddress: req.ip,
        });
      } else if (nextStatus === 'escalated') {
        const modCaseId = `MOD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
        db.prepare(
          `INSERT INTO moderation_cases (id, target_type, target_id, reported_by_id, title, reason, severity, status)
           VALUES (?, 'verification', ?, ?, ?, ?, 'high', 'open')`,
        ).run(
          modCaseId,
          session.id,
          session.claimant_id,
          `${session.item_title} — Verification Review Required`,
          escalationReason ?? 'Claimant reached max 3/3 verification attempts.',
        );

        createNotification(db, {
          userId: session.claimant_id,
          type: 'verification_required',
          title: `Verification Escalated (${session.item_title})`,
          body: 'Session locked for moderator review. You will be notified once a decision is recorded.',
          linkPath: '/verification',
          dedupKey: `escalated:${session.id}`,
          relatedReportId: session.lost_report_id,
        });

        notifyActiveModerators(db, {
          type: 'verification_required',
          title: `Moderator Review Needed (${session.id})`,
          body: `${session.item_title} verification requires moderator approval or rejection.`,
          linkPath: '/verification',
          dedupKey: `mod-review:${session.id}`,
          relatedReportId: session.lost_report_id,
        });

        writeAuditLog(db, {
          actorId: session.claimant_id,
          actorRole: req.authUser!.role,
          action: 'VERIFICATION_LOCKOUT_ESCALATED',
          resourceType: 'verification_session',
          resourceId: session.id,
          metadata: { modCaseId },
          ipAddress: req.ip,
        });
      }

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    res.json({
      passed,
      status: nextStatus,
      attemptCount: nextAttempt,
      maxAttempts: session.max_attempts,
      notes,
    });
  });

  // Authorized moderator explicit review (approve / reject)
  router.post('/:id/review', requireRole('moderator'), (req, res) => {
    const parsed = verificationReviewSchema.parse(req.body);
    const id = String(req.params.id ?? '');
    expireVerificationSessionIfNeeded(db, id);

    db.exec('BEGIN IMMEDIATE;');
    try {
      const session = db
        .prepare(
          `SELECT vs.*, fr.reporter_id AS found_owner_id, lr.reporter_id AS lost_owner_id
           FROM verification_sessions vs
           JOIN reports fr ON fr.id = vs.found_report_id
           JOIN reports lr ON lr.id = vs.lost_report_id
           WHERE vs.id = ?`,
        )
        .get(id) as
        | {
            id: string;
            lost_report_id: string;
            found_report_id: string;
            claimant_id: string;
            found_owner_id: string;
            lost_owner_id: string;
            item_title: string;
            status: string;
            expires_at: string;
          }
        | undefined;

      if (!session) {
        throw new ApiError(404, 'NOT_FOUND', 'Verification session not found.');
      }

      if (
        req.authUser!.id === session.claimant_id ||
        req.authUser!.id === session.lost_owner_id ||
        req.authUser!.id === session.found_owner_id
      ) {
        throw new ApiError(403, 'FORBIDDEN', 'A case participant cannot review its ownership claim.');
      }

      if (!Number.isFinite(Date.parse(session.expires_at)) || Date.parse(session.expires_at) <= Date.now()) {
        throw new ApiError(409, 'VERIFICATION_EXPIRED', 'The ownership verification review period has expired.');
      }

      const handover = db
        .prepare('SELECT id, status FROM handovers WHERE verification_session_id = ?')
        .get(session.id) as { id: string; status: string } | undefined;
      if (!handover) {
        throw new ApiError(409, 'INVALID_STATE_TRANSITION', 'No active handover is linked to this verification.');
      }
      if (['cancelled', 'completed', 'disputed'].includes(handover.status)) {
        throw new ApiError(
          409,
          'INVALID_STATE_TRANSITION',
          `A ${handover.status} handover cannot be approved or rejected.`,
        );
      }

      const canApprove = session.status === 'pending_review';
      const canReject = session.status === 'pending_review' || session.status === 'escalated';
      if (
        (parsed.decision === 'approve' && !canApprove) ||
        (parsed.decision === 'reject' && !canReject)
      ) {
        throw new ApiError(
          409,
          'INVALID_STATE_TRANSITION',
          'Only matching evidence awaiting moderator review may be approved; escalated evidence may only be rejected.',
        );
      }

      if (handover.status !== 'awaiting_verification') {
        throw new ApiError(
          409,
          'INVALID_STATE_TRANSITION',
          'This handover is not awaiting an ownership decision.',
        );
      }

      const nextStatus = parsed.decision === 'approve' ? 'verified' : 'rejected';
      const updated = db
        .prepare(
          `UPDATE verification_sessions
           SET status = ?, reviewed_by_id = ?, review_notes = ?,
               reviewed_at = datetime('now'), updated_at = datetime('now')
           WHERE id = ? AND status = ?`,
        )
        .run(nextStatus, req.authUser!.id, parsed.notes, session.id, session.status);
      if (updated.changes !== 1) {
        throw new ApiError(409, 'INVALID_STATE_TRANSITION', 'This verification was already reviewed.');
      }

      // Update linked open moderation cases cleanly
      db.prepare(
        `UPDATE moderation_cases
         SET status = 'resolved', assigned_moderator_id = ?, resolution_notes = ?, updated_at = datetime('now')
         WHERE target_type = 'verification' AND target_id = ? AND status IN ('open', 'investigating')`,
      ).run(req.authUser!.id, parsed.notes, session.id);

      if (nextStatus === 'verified') {
        createNotification(db, {
          userId: session.claimant_id,
          type: 'verification_completed',
          title: `Moderator Approved Verification (${session.item_title})`,
          body: 'A campus moderator approved the claim. You may now initiate a safe handover in Recovery.',
          linkPath: '/recovery',
          dedupKey: `mod-approved:${session.id}`,
          relatedReportId: session.lost_report_id,
        });

        createNotification(db, {
          userId: session.found_owner_id,
          type: 'verification_completed',
          title: `Ownership Approved by Moderator (${session.item_title})`,
          body: 'Campus moderation approved the claim. The claimant may now initiate recovery.',
          linkPath: '/recovery',
          dedupKey: `mod-approved-finder:${session.id}`,
          relatedReportId: session.found_report_id,
        });
      } else {
        const cancelled = db.prepare(
          `UPDATE handovers
           SET status = 'cancelled', cancelled_by_id = ?, cancellation_reason = ?,
               owner_confirmed = 0, finder_confirmed = 0,
               contact_consent_owner = 0, contact_consent_finder = 0,
               updated_at = datetime('now')
           WHERE verification_session_id = ? AND status = 'awaiting_verification'`,
        ).run(req.authUser!.id, `Verification rejected by moderator: ${parsed.notes}`, session.id);
        if (cancelled.changes !== 1) {
          throw new ApiError(409, 'INVALID_STATE_TRANSITION', 'The linked handover could not be rejected.');
        }

        createNotification(db, {
          userId: session.found_owner_id,
          type: 'verification_rejected',
          title: `Ownership Claim Rejected (${session.item_title})`,
          body: 'A moderator rejected the ownership claim. Contact campus support if you need more information.',
          linkPath: '/verification',
          dedupKey: `mod-rejected-finder:${session.id}`,
          relatedReportId: session.found_report_id,
        });

        createNotification(db, {
          userId: session.claimant_id,
          type: 'verification_rejected',
          title: `Verification Rejected (${session.item_title})`,
          body: 'A moderator rejected the ownership claim. Contact campus support if you need more information.',
          linkPath: '/verification',
          dedupKey: `mod-rejected:${session.id}`,
          relatedReportId: session.lost_report_id,
        });
      }

      db.prepare(
        `INSERT INTO handover_events (
          id, handover_id, actor_id, actor_role, event_type, from_status, to_status, detail
        ) VALUES (?, ?, ?, 'moderator', ?, ?, ?, ?)`,
      ).run(
        `HEVT-${crypto.randomUUID()}`,
        handover.id,
        req.authUser!.id,
        nextStatus === 'verified' ? 'VERIFICATION_MODERATOR_APPROVED' : 'VERIFICATION_MODERATOR_REJECTED',
        handover.status,
        nextStatus === 'verified' ? handover.status : 'cancelled',
        nextStatus === 'verified'
          ? 'Moderator approved the ownership claim.'
          : 'Moderator rejected the ownership claim.',
      );

      writeAuditLog(db, {
        actorId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action:
          nextStatus === 'verified'
            ? 'VERIFICATION_MODERATOR_APPROVED'
            : 'VERIFICATION_MODERATOR_REJECTED',
        resourceType: 'verification_session',
        resourceId: session.id,
        metadata: { notes: parsed.notes },
        ipAddress: req.ip,
      });

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    res.json({
      ok: true,
      id,
      status: parsed.decision === 'approve' ? 'verified' : 'rejected',
      reviewNotes: parsed.notes,
    });
  });

  return router;
}
