import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { writeAuditLog } from './auditService.js';
import { createNotification } from './notificationService.js';

const EXPIRABLE_STATUSES = ['pending', 'in_progress', 'pending_review', 'escalated'] as const;
const ACTIVE_HANDOVER_STATUSES = new Set([
  'awaiting_verification',
  'requested',
  'scheduled',
  'awaiting_confirmation',
]);

interface ExpiringSession {
  id: string;
  status: (typeof EXPIRABLE_STATUSES)[number];
  expires_at: string;
  claimant_id: string;
  lost_report_id: string;
  found_owner_id: string;
  item_title: string;
}

export function expireVerificationSessionIfNeeded(
  db: DatabaseSync,
  sessionId: string,
  now = Date.now(),
): boolean {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const session = db
      .prepare(
        `SELECT vs.id, vs.status, vs.expires_at, vs.claimant_id,
                vs.lost_report_id, vs.item_title,
                fr.reporter_id AS found_owner_id
         FROM verification_sessions vs
         JOIN reports fr ON fr.id = vs.found_report_id
         WHERE vs.id = ?`,
      )
      .get(sessionId) as ExpiringSession | undefined;

    if (
      !session ||
      !EXPIRABLE_STATUSES.includes(session.status) ||
      (Number.isFinite(Date.parse(session.expires_at)) && Date.parse(session.expires_at) > now)
    ) {
      db.exec('COMMIT;');
      return false;
    }

    const consumed = db
      .prepare(
        `UPDATE verification_sessions
         SET status = 'expired', updated_at = datetime('now')
         WHERE id = ? AND status = ?`,
      )
      .run(session.id, session.status);
    if (consumed.changes !== 1) {
      db.exec('COMMIT;');
      return false;
    }

    const handover = db
      .prepare('SELECT id, status FROM handovers WHERE verification_session_id = ?')
      .get(session.id) as { id: string; status: string } | undefined;
    if (handover && ACTIVE_HANDOVER_STATUSES.has(handover.status)) {
      db.prepare(
        `UPDATE handovers
         SET status = 'cancelled', cancelled_by_id = NULL,
             cancellation_reason = 'Ownership verification expired before moderator approval.',
             owner_confirmed = 0, finder_confirmed = 0,
             contact_consent_owner = 0, contact_consent_finder = 0,
             updated_at = datetime('now')
         WHERE id = ?`,
      ).run(handover.id);
      db.prepare(
        `INSERT INTO handover_events (
          id, handover_id, actor_id, actor_role, event_type, from_status, to_status, detail
        ) VALUES (?, ?, NULL, 'system', 'HANDOVER_CANCELLED_VERIFICATION_EXPIRED', ?, 'cancelled', ?)`,
      ).run(
        `HEVT-${crypto.randomUUID()}`,
        handover.id,
        handover.status,
        'Ownership verification expired before moderator approval.',
      );
    }

    for (const userId of new Set([session.claimant_id, session.found_owner_id])) {
      createNotification(db, {
        userId,
        type: 'verification_expired',
        title: `Ownership Verification Expired (${session.item_title})`,
        body: 'The seven-day review period ended before moderator approval. Start a new verification request if appropriate.',
        linkPath: '/verification',
        dedupKey: `verification-expired:${session.id}:${userId}`,
        relatedReportId: session.lost_report_id,
      });
    }

    writeAuditLog(db, {
      actorId: null,
      actorRole: 'system',
      action: 'VERIFICATION_EXPIRED',
      resourceType: 'verification_session',
      resourceId: session.id,
      metadata: { expiresAt: session.expires_at },
    });
    db.exec('COMMIT;');
    return true;
  } catch (error) {
    db.exec('ROLLBACK;');
    throw error;
  }
}

export function expireStaleVerificationSessions(db: DatabaseSync, now = Date.now()): void {
  const rows = db
    .prepare(
      `SELECT id, expires_at FROM verification_sessions
       WHERE status IN ('pending', 'in_progress', 'pending_review', 'escalated')`,
    )
    .all() as Array<{ id: string; expires_at: string }>;

  for (const row of rows) {
    if (!Number.isFinite(Date.parse(row.expires_at)) || Date.parse(row.expires_at) <= now) {
      expireVerificationSessionIfNeeded(db, row.id, now);
    }
  }
}
