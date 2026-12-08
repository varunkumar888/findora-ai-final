import crypto from 'node:crypto';
import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import {
  handoverCancelSchema,
  handoverRequestSchema,
  handoverScheduleSchema,
  type HandoverStatus,
} from '@findora/shared';
import type { AppConfig } from '../config.js';
import { createAuthMiddleware } from '../middleware/auth.js';
import { ApiError } from '../middleware/errors.js';
import { writeAuditLog } from '../services/auditService.js';
import { createNotification, notifyActiveModerators } from '../services/notificationService.js';
import { expireStaleVerificationSessions } from '../services/verificationExpiry.js';

const disputeSchema = z.object({
  reason: z.string().trim().min(5, 'Describe the dispute reason (min 5 characters)').max(500),
});

const TERMINAL_HANDOVER_STATES = new Set<HandoverStatus>(['completed', 'cancelled', 'disputed']);

function recordHandoverEvent(
  db: DatabaseSync,
  input: {
    handoverId: string;
    actorId: string;
    actorRole: string;
    eventType: string;
    fromStatus: string | null;
    toStatus: string;
    detail: string;
  },
) {
  db.prepare(
    `INSERT INTO handover_events (id, handover_id, actor_id, actor_role, event_type, from_status, to_status, detail)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    `HEVT-${crypto.randomUUID().slice(0, 8)}`,
    input.handoverId,
    input.actorId,
    input.actorRole,
    input.eventType,
    input.fromStatus,
    input.toStatus,
    input.detail,
  );
}

export function createHandoverRouter(db: DatabaseSync, config: AppConfig) {
  const router = Router();
  const { requireAuth } = createAuthMiddleware(db, config);

  router.get('/', requireAuth, (req, res) => {
    expireStaleVerificationSessions(db);
    const isMod = req.authUser!.role === 'moderator';
    const rows = db
      .prepare(
        `SELECT h.*, vs.status AS verification_status, vs.lost_report_id, vs.found_report_id,
                uo.email AS owner_email, uf.email AS finder_email
         FROM handovers h
         JOIN verification_sessions vs ON vs.id = h.verification_session_id
         JOIN users uo ON uo.id = h.owner_id
         JOIN users uf ON uf.id = h.finder_id
         WHERE ? = 1 OR h.owner_id = ? OR h.finder_id = ?
         ORDER BY h.updated_at DESC, h.rowid DESC`,
      )
      .all(isMod ? 1 : 0, req.authUser!.id, req.authUser!.id) as Array<{
      id: string;
      verification_session_id: string;
      lost_report_id: string;
      found_report_id: string;
      owner_id: string;
      finder_id: string;
      item_title: string;
      campus_safe_spot: string;
      scheduled_window: string;
      proposed_notes: string | null;
      status: HandoverStatus;
      owner_confirmed: number;
      finder_confirmed: number;
      contact_consent_owner: number;
      contact_consent_finder: number;
      dispute_reason: string | null;
      cancellation_reason: string | null;
      updated_at: string;
      verification_status: string;
      owner_email: string;
      finder_email: string;
    }>;

    const handovers = rows.map((h) => {
      const canShareContacts =
        h.verification_status === 'verified' &&
        h.contact_consent_owner === 1 &&
        h.contact_consent_finder === 1;

      const userIsOwner = h.owner_id === req.authUser!.id;
      const userIsFinder = h.finder_id === req.authUser!.id;

      const events = db
        .prepare(
          `SELECT he.id, he.handover_id, he.actor_role, he.event_type, he.from_status, he.to_status, he.detail, he.created_at,
                  u.full_name AS actor_name
           FROM handover_events he
           LEFT JOIN users u ON u.id = he.actor_id
           WHERE he.handover_id = ?
           ORDER BY he.created_at ASC, he.rowid ASC`,
        )
        .all(h.id) as Array<{
        id: string;
        handover_id: string;
        actor_role: string;
        event_type: string;
        from_status: string | null;
        to_status: string;
        detail: string;
        created_at: string;
        actor_name: string | null;
      }>;

      return {
        id: h.id,
        verificationSessionId: h.verification_session_id,
        verificationStatus: h.verification_status,
        lostReportId: h.lost_report_id,
        foundReportId: h.found_report_id,
        ownerId: h.owner_id,
        finderId: h.finder_id,
        itemTitle: h.item_title,
        campusSafeSpot: h.campus_safe_spot,
        scheduledWindow: h.scheduled_window,
        proposedNotes: h.proposed_notes,
        status: h.status,
        ownerConfirmed: h.owner_confirmed === 1,
        finderConfirmed: h.finder_confirmed === 1,
        myConsentGiven: userIsOwner
          ? h.contact_consent_owner === 1
          : userIsFinder
            ? h.contact_consent_finder === 1
            : false,
        mutualContactConsent: canShareContacts,
        counterpartyEmail: canShareContacts
          ? userIsOwner
            ? h.finder_email
            : h.owner_email
          : null,
        disputeReason: h.dispute_reason ?? undefined,
        cancellationReason: h.cancellation_reason ?? undefined,
        history: events.map((e) => ({
          id: e.id,
          handoverId: e.handover_id,
          actorName: e.actor_name ?? 'System',
          actorRole: e.actor_role,
          eventType: e.event_type,
          fromStatus: e.from_status,
          toStatus: e.to_status,
          detail: e.detail,
          createdAt: e.created_at,
        })),
        updatedAt: h.updated_at,
      };
    });

    res.json({ handovers });
  });

  // Explicit recovery initiation for an eligible verified session (prevents duplicates)
  router.post('/', requireAuth, (req, res) => {
    const parsed = handoverRequestSchema.parse(req.body);
    expireStaleVerificationSessions(db);
    const session = db
      .prepare(
        `SELECT vs.*, lr.reporter_id AS lost_owner_id, fr.reporter_id AS found_owner_id,
                fr.handover_preference
         FROM verification_sessions vs
         JOIN reports lr ON lr.id = vs.lost_report_id
         JOIN reports fr ON fr.id = vs.found_report_id
         WHERE vs.id = ?`,
      )
      .get(parsed.verificationSessionId) as
      | {
          id: string;
          lost_report_id: string;
          found_report_id: string;
          lost_owner_id: string;
          found_owner_id: string;
          item_title: string;
          status: string;
          handover_preference: string | null;
        }
      | undefined;

    if (!session) {
      throw new ApiError(404, 'NOT_FOUND', 'Verification session not found.');
    }

    const isParticipant =
      req.authUser!.id === session.lost_owner_id ||
      req.authUser!.id === session.found_owner_id ||
      req.authUser!.role === 'moderator';
    if (!isParticipant) {
      throw new ApiError(403, 'FORBIDDEN', 'Only matched report participants may initiate recovery.');
    }

    if (session.status !== 'verified') {
      throw new ApiError(
        409,
        'VERIFICATION_REQUIRED',
        'Ownership verification must pass before initiating a recovery request.',
      );
    }

    const existing = db
      .prepare('SELECT id, status FROM handovers WHERE verification_session_id = ?')
      .get(session.id) as { id: string; status: HandoverStatus } | undefined;

    const spot =
      parsed.campusSafeSpot ??
      session.handover_preference ??
      'Main Library Ground Floor Security Counter';
    const windowStr = parsed.scheduledWindow ?? 'Pending coordination';

    if (existing && existing.status !== 'awaiting_verification') {
      throw new ApiError(
        409,
        'DUPLICATE_RECOVERY',
        `A recovery workflow already exists for ${session.id} (${existing.status}).`,
      );
    }

    const handoverId = existing?.id ?? `HND-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

    db.exec('BEGIN;');
    try {
      if (existing) {
        db.prepare(
          `UPDATE handovers
           SET status = 'requested', campus_safe_spot = ?, scheduled_window = ?, proposed_notes = ?, updated_at = datetime('now')
           WHERE id = ?`,
        ).run(spot, windowStr, parsed.notes ?? null, handoverId);
      } else {
        db.prepare(
          `INSERT INTO handovers (id, verification_session_id, owner_id, finder_id, item_title, campus_safe_spot, scheduled_window, proposed_notes, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'requested')`,
        ).run(
          handoverId,
          session.id,
          session.lost_owner_id,
          session.found_owner_id,
          session.item_title,
          spot,
          windowStr,
          parsed.notes ?? null,
        );
      }

      recordHandoverEvent(db, {
        handoverId,
        actorId: req.authUser!.id,
        actorRole: req.authUser!.role,
        eventType: 'RECOVERY_REQUESTED',
        fromStatus: existing?.status ?? null,
        toStatus: 'requested',
        detail: `Recovery initiated at ${spot} (${windowStr}).`,
      });

      const counterpartyId =
        req.authUser!.id === session.lost_owner_id ? session.found_owner_id : session.lost_owner_id;
      createNotification(db, {
        userId: counterpartyId,
        type: 'handover_scheduled',
        title: `Recovery Requested (${session.item_title})`,
        body: `Handover request opened for ${spot}. Review or propose meetup window in Recovery.`,
        linkPath: '/recovery',
        dedupKey: `recovery-req:${handoverId}`,
        relatedReportId: session.lost_report_id,
      });

      writeAuditLog(db, {
        actorId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: 'RECOVERY_REQUEST_CREATED',
        resourceType: 'handover',
        resourceId: handoverId,
        ipAddress: req.ip,
      });

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    res.status(201).json({ handoverId, status: 'requested' });
  });

  router.patch('/:id', requireAuth, (req, res) => {
    const parsed = handoverScheduleSchema.parse(req.body);
    const row = db
      .prepare(
        `SELECT h.*, vs.status AS verification_status, vs.lost_report_id
         FROM handovers h
         JOIN verification_sessions vs ON vs.id = h.verification_session_id
         WHERE h.id = ?`,
      )
      .get(String(req.params.id ?? '')) as
      | {
          id: string;
          owner_id: string;
          finder_id: string;
          item_title: string;
          status: HandoverStatus;
          verification_status: string;
          lost_report_id: string;
        }
      | undefined;

    if (!row) throw new ApiError(404, 'NOT_FOUND', 'Handover record not found.');
    const isOwner = row.owner_id === req.authUser!.id;
    const isFinder = row.finder_id === req.authUser!.id;
    if (!isOwner && !isFinder) {
      throw new ApiError(403, 'FORBIDDEN', 'Only handover participants may update coordination.');
    }
    if (row.verification_status !== 'verified') {
      throw new ApiError(
        409,
        'VERIFICATION_REQUIRED',
        'Ownership verification must pass before scheduling handover.',
      );
    }
    if (TERMINAL_HANDOVER_STATES.has(row.status)) {
      throw new ApiError(
        409,
        'INVALID_STATE_TRANSITION',
        `Cannot reschedule handover in terminal state (${row.status}).`,
      );
    }

    const consentCol = isOwner ? 'contact_consent_owner' : 'contact_consent_finder';
    const nextStatus: HandoverStatus =
      row.status === 'awaiting_confirmation' ? 'awaiting_confirmation' : 'scheduled';

    db.exec('BEGIN;');
    try {
      db.prepare(
        `UPDATE handovers
         SET campus_safe_spot = ?, scheduled_window = ?, proposed_notes = COALESCE(?, proposed_notes),
             ${consentCol} = ?, status = ?, updated_at = datetime('now')
         WHERE id = ?`,
      ).run(
        parsed.campusSafeSpot,
        parsed.scheduledWindow,
        parsed.proposedNotes ?? null,
        parsed.consentContactShare ? 1 : 0,
        nextStatus,
        row.id,
      );

      recordHandoverEvent(db, {
        handoverId: row.id,
        actorId: req.authUser!.id,
        actorRole: req.authUser!.role,
        eventType: 'HANDOVER_SCHEDULE_UPDATED',
        fromStatus: row.status,
        toStatus: nextStatus,
        detail: `Proposed ${parsed.campusSafeSpot} (${parsed.scheduledWindow}); contact consent=${parsed.consentContactShare}.`,
      });

      const counterpartyId = isOwner ? row.finder_id : row.owner_id;
      createNotification(db, {
        userId: counterpartyId,
        type: 'handover_scheduled',
        title: `Handover Schedule Updated (${row.item_title})`,
        body: `Proposed ${parsed.campusSafeSpot} for ${parsed.scheduledWindow}.`,
        linkPath: '/recovery',
        dedupKey: `sched:${row.id}:${parsed.campusSafeSpot}:${parsed.scheduledWindow}`,
        relatedReportId: row.lost_report_id,
      });

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    res.json({ ok: true, status: nextStatus });
  });

  router.post('/:id/confirm', requireAuth, (req, res) => {
    const row = db
      .prepare(
        `SELECT h.*, vs.status AS verification_status, vs.lost_report_id, vs.found_report_id
         FROM handovers h
         JOIN verification_sessions vs ON vs.id = h.verification_session_id
         WHERE h.id = ?`,
      )
      .get(String(req.params.id ?? '')) as
      | {
          id: string;
          owner_id: string;
          finder_id: string;
          item_title: string;
          status: HandoverStatus;
          owner_confirmed: number;
          finder_confirmed: number;
          verification_status: string;
          lost_report_id: string;
          found_report_id: string;
        }
      | undefined;

    if (!row) throw new ApiError(404, 'NOT_FOUND', 'Handover record not found.');
    const isOwner = row.owner_id === req.authUser!.id;
    const isFinder = row.finder_id === req.authUser!.id;
    if (!isOwner && !isFinder) {
      throw new ApiError(403, 'FORBIDDEN', 'Only handover participants may confirm recovery.');
    }
    if (row.verification_status !== 'verified') {
      throw new ApiError(
        409,
        'VERIFICATION_REQUIRED',
        'Cannot confirm recovery before verification passes.',
      );
    }
    if (TERMINAL_HANDOVER_STATES.has(row.status)) {
      throw new ApiError(
        409,
        'INVALID_STATE_TRANSITION',
        `Cannot confirm handover in terminal state (${row.status}).`,
      );
    }

    const nextOwnerConfirmed = isOwner ? 1 : row.owner_confirmed;
    const nextFinderConfirmed = isFinder ? 1 : row.finder_confirmed;
    const completed = nextOwnerConfirmed === 1 && nextFinderConfirmed === 1;
    const nextStatus: HandoverStatus = completed ? 'completed' : 'awaiting_confirmation';

    db.exec('BEGIN;');
    try {
      db.prepare(
        `UPDATE handovers
         SET owner_confirmed = ?, finder_confirmed = ?,
             status = ?, updated_at = datetime('now')
         WHERE id = ?`,
      ).run(nextOwnerConfirmed, nextFinderConfirmed, nextStatus, row.id);

      recordHandoverEvent(db, {
        handoverId: row.id,
        actorId: req.authUser!.id,
        actorRole: req.authUser!.role,
        eventType: completed ? 'RECOVERY_COMPLETED' : 'PARTY_CONFIRMED_RECEIPT',
        fromStatus: row.status,
        toStatus: nextStatus,
        detail: completed
          ? 'Both owner and finder confirmed item recovery.'
          : `${isOwner ? 'Owner' : 'Finder'} confirmed receipt/handover; awaiting counterparty confirmation.`,
      });

      const counterpartyId = isOwner ? row.finder_id : row.owner_id;
      if (completed) {
        db.prepare(
          "UPDATE reports SET status = 'recovered', updated_at = datetime('now') WHERE id IN (?, ?)",
        ).run(row.lost_report_id, row.found_report_id);

        for (const uid of [row.owner_id, row.finder_id]) {
          createNotification(db, {
            userId: uid,
            type: 'recovery_confirmed',
            title: `Recovery Completed (${row.item_title})`,
            body: 'Both parties confirmed safe item return. Reports marked as recovered.',
            linkPath: '/recovery',
            dedupKey: `recovered:${row.id}:${uid}`,
            relatedReportId: row.lost_report_id,
          });
        }

        writeAuditLog(db, {
          actorId: req.authUser!.id,
          actorRole: req.authUser!.role,
          action: 'RECOVERY_COMPLETED',
          resourceType: 'handover',
          resourceId: row.id,
          ipAddress: req.ip,
        });
      } else {
        createNotification(db, {
          userId: counterpartyId,
          type: 'handover_scheduled',
          title: `Confirmation Needed (${row.item_title})`,
          body: `${isOwner ? 'Owner' : 'Finder'} confirmed handover; please confirm completion in Recovery.`,
          linkPath: '/recovery',
          dedupKey: `awaiting-confirm:${row.id}:${counterpartyId}`,
          relatedReportId: row.lost_report_id,
        });
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    res.json({
      ok: true,
      ownerConfirmed: nextOwnerConfirmed === 1,
      finderConfirmed: nextFinderConfirmed === 1,
      status: nextStatus,
    });
  });

  router.post('/:id/cancel', requireAuth, (req, res) => {
    const parsed = handoverCancelSchema.parse(req.body);
    const row = db
      .prepare(
        `SELECT h.*, vs.lost_report_id
         FROM handovers h
         JOIN verification_sessions vs ON vs.id = h.verification_session_id
         WHERE h.id = ?`,
      )
      .get(String(req.params.id ?? '')) as
      | {
          id: string;
          owner_id: string;
          finder_id: string;
          item_title: string;
          status: HandoverStatus;
          lost_report_id: string;
        }
      | undefined;

    if (!row) throw new ApiError(404, 'NOT_FOUND', 'Handover record not found.');
    const isOwner = row.owner_id === req.authUser!.id;
    const isFinder = row.finder_id === req.authUser!.id;
    if (!isOwner && !isFinder && req.authUser!.role !== 'moderator') {
      throw new ApiError(403, 'FORBIDDEN', 'Only participants or a moderator may cancel handover.');
    }
    if (TERMINAL_HANDOVER_STATES.has(row.status)) {
      throw new ApiError(
        409,
        'INVALID_STATE_TRANSITION',
        `Cannot cancel handover in terminal state (${row.status}).`,
      );
    }

    db.exec('BEGIN;');
    try {
      db.prepare(
        `UPDATE handovers
         SET status = 'cancelled', cancelled_by_id = ?, cancellation_reason = ?, updated_at = datetime('now')
         WHERE id = ?`,
      ).run(req.authUser!.id, parsed.reason, row.id);

      recordHandoverEvent(db, {
        handoverId: row.id,
        actorId: req.authUser!.id,
        actorRole: req.authUser!.role,
        eventType: 'HANDOVER_CANCELLED',
        fromStatus: row.status,
        toStatus: 'cancelled',
        detail: parsed.reason,
      });

      const recipients = new Set([row.owner_id, row.finder_id]);
      recipients.delete(req.authUser!.id);
      for (const uid of recipients) {
        createNotification(db, {
          userId: uid,
          type: 'handover_cancelled',
          title: `Recovery Cancelled (${row.item_title})`,
          body: `Handover cancelled: ${parsed.reason}`,
          linkPath: '/recovery',
          dedupKey: `cancelled:${row.id}:${uid}`,
          relatedReportId: row.lost_report_id,
        });
      }

      writeAuditLog(db, {
        actorId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: 'HANDOVER_CANCELLED',
        resourceType: 'handover',
        resourceId: row.id,
        metadata: { reason: parsed.reason },
        ipAddress: req.ip,
      });

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    res.json({ ok: true, status: 'cancelled' });
  });

  router.post('/:id/dispute', requireAuth, (req, res) => {
    const parsed = disputeSchema.parse(req.body);
    const row = db
      .prepare(
        `SELECT h.id, h.owner_id, h.finder_id, h.item_title, h.status, vs.lost_report_id
         FROM handovers h
         JOIN verification_sessions vs ON vs.id = h.verification_session_id
         WHERE h.id = ?`,
      )
      .get(String(req.params.id ?? '')) as
      | {
          id: string;
          owner_id: string;
          finder_id: string;
          item_title: string;
          status: HandoverStatus;
          lost_report_id: string;
        }
      | undefined;

    if (!row) throw new ApiError(404, 'NOT_FOUND', 'Handover record not found.');
    if (row.owner_id !== req.authUser!.id && row.finder_id !== req.authUser!.id) {
      throw new ApiError(403, 'FORBIDDEN', 'Only handover participants may report a dispute.');
    }
    if (row.status === 'completed' || row.status === 'cancelled') {
      throw new ApiError(
        409,
        'INVALID_STATE_TRANSITION',
        `Cannot dispute a handover that is already ${row.status}.`,
      );
    }

    const modCaseId = `MOD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    db.exec('BEGIN;');
    try {
      db.prepare(
        "UPDATE handovers SET status = 'disputed', dispute_reason = ?, updated_at = datetime('now') WHERE id = ?",
      ).run(parsed.reason, row.id);

      recordHandoverEvent(db, {
        handoverId: row.id,
        actorId: req.authUser!.id,
        actorRole: req.authUser!.role,
        eventType: 'HANDOVER_DISPUTED',
        fromStatus: row.status,
        toStatus: 'disputed',
        detail: parsed.reason,
      });

      db.prepare(
        `INSERT INTO moderation_cases (id, target_type, target_id, reported_by_id, title, reason, severity, status)
         VALUES (?, 'handover', ?, ?, ?, ?, 'high', 'open')`,
      ).run(
        modCaseId,
        row.id,
        req.authUser!.id,
        `Handover Dispute: ${row.item_title}`,
        parsed.reason,
      );

      const counterpartyId = row.owner_id === req.authUser!.id ? row.finder_id : row.owner_id;
      createNotification(db, {
        userId: counterpartyId,
        type: 'dispute_filed',
        title: `Handover Dispute Filed (${row.item_title})`,
        body: 'Handover paused and escalated to Campus Moderators.',
        linkPath: '/recovery',
        dedupKey: `dispute:${row.id}`,
        relatedReportId: row.lost_report_id,
      });

      notifyActiveModerators(db, {
        type: 'dispute_filed',
        title: `Handover Dispute Escalated (${row.id})`,
        body: parsed.reason,
        linkPath: '/moderator',
        dedupKey: `mod-dispute:${modCaseId}`,
        relatedReportId: row.lost_report_id,
      });

      writeAuditLog(db, {
        actorId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: 'HANDOVER_DISPUTE_FILED',
        resourceType: 'handover',
        resourceId: row.id,
        metadata: { modCaseId },
        ipAddress: req.ip,
      });
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    res.status(201).json({ ok: true, moderationCaseId: modCaseId, status: 'disputed' });
  });

  return router;
}
