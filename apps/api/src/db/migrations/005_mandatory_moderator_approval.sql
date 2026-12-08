-- pragma:disable-fk
-- Phase 9: require moderator approval before recovery can proceed.

CREATE TABLE verification_sessions_v5 (
  id TEXT PRIMARY KEY,
  lost_report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  found_report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  claimant_id TEXT NOT NULL REFERENCES users(id),
  item_title TEXT NOT NULL,
  status TEXT NOT NULL CHECK (
    status IN ('pending', 'in_progress', 'pending_review', 'verified', 'rejected', 'escalated', 'expired')
  ) DEFAULT 'pending',
  attempt_count INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3 CHECK (max_attempts > 0 AND max_attempts <= 3),
  escalation_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  submission_note TEXT,
  reviewed_by_id TEXT REFERENCES users(id),
  review_notes TEXT,
  reviewed_at TEXT,
  expires_at TEXT NOT NULL
);

INSERT INTO verification_sessions_v5 (
  id, lost_report_id, found_report_id, claimant_id, item_title, status,
  attempt_count, max_attempts, escalation_reason, created_at, updated_at,
  submission_note, reviewed_by_id, review_notes, reviewed_at, expires_at
)
SELECT
  vs.id,
  vs.lost_report_id,
  vs.found_report_id,
  vs.claimant_id,
  vs.item_title,
  CASE
    WHEN vs.status = 'verified'
      AND EXISTS (
        SELECT 1 FROM handovers h
        WHERE h.verification_session_id = vs.id
          AND h.status IN ('awaiting_verification', 'requested', 'scheduled', 'awaiting_confirmation')
      )
      AND NOT EXISTS (
        SELECT 1 FROM verification_attempts va
        WHERE va.session_id = vs.id AND va.passed = 1
      )
    THEN CASE
      WHEN julianday(vs.created_at, '+7 days') <= julianday('now') THEN 'expired'
      ELSE 'escalated'
    END
    WHEN vs.status = 'verified'
      AND vs.reviewed_by_id IS NULL
      AND EXISTS (
        SELECT 1 FROM handovers h
        WHERE h.verification_session_id = vs.id
          AND h.status IN ('awaiting_verification', 'requested', 'scheduled', 'awaiting_confirmation')
      )
    THEN CASE
      WHEN julianday(vs.created_at, '+7 days') <= julianday('now') THEN 'expired'
      ELSE 'pending_review'
    END
    WHEN vs.status IN ('pending', 'in_progress', 'pending_review', 'escalated')
      AND julianday(vs.created_at, '+7 days') <= julianday('now')
    THEN 'expired'
    ELSE vs.status
  END,
  vs.attempt_count,
  vs.max_attempts,
  CASE
    WHEN vs.status = 'verified'
      AND EXISTS (
        SELECT 1 FROM handovers h
        WHERE h.verification_session_id = vs.id
          AND h.status IN ('awaiting_verification', 'requested', 'scheduled', 'awaiting_confirmation')
      )
      AND NOT EXISTS (
        SELECT 1 FROM verification_attempts va
        WHERE va.session_id = vs.id AND va.passed = 1
      )
    THEN 'Legacy approval had no successful evidence match; moderator may reject but cannot approve without evidence.'
    ELSE vs.escalation_reason
  END,
  vs.created_at,
  vs.updated_at,
  vs.submission_note,
  vs.reviewed_by_id,
  vs.review_notes,
  vs.reviewed_at,
  strftime('%Y-%m-%dT%H:%M:%fZ', vs.created_at, '+7 days')
FROM verification_sessions vs;

DROP TABLE verification_sessions;
ALTER TABLE verification_sessions_v5 RENAME TO verification_sessions;

CREATE INDEX IF NOT EXISTS idx_verification_claimant
  ON verification_sessions(claimant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_verification_expiry
  ON verification_sessions(status, expires_at);

INSERT INTO handover_events (
  id, handover_id, actor_id, actor_role, event_type, from_status, to_status, detail
)
SELECT
  'HEVT-V5-REVIEW-' || h.id,
  h.id,
  NULL,
  'system',
  'LEGACY_HANDOVER_LOCKED_PENDING_MODERATOR_REVIEW',
  h.status,
  'awaiting_verification',
  'Legacy automated verification requires moderator approval before handover can continue.'
FROM handovers h
JOIN verification_sessions vs ON vs.id = h.verification_session_id
WHERE vs.status IN ('pending_review', 'escalated')
  AND h.status IN ('requested', 'scheduled', 'awaiting_confirmation');

UPDATE handovers
SET status = 'awaiting_verification',
    owner_confirmed = 0,
    finder_confirmed = 0,
    contact_consent_owner = 0,
    contact_consent_finder = 0,
    updated_at = datetime('now')
WHERE status IN ('requested', 'scheduled', 'awaiting_confirmation')
  AND verification_session_id IN (
    SELECT id FROM verification_sessions WHERE status IN ('pending_review', 'escalated')
  );

INSERT INTO handover_events (
  id, handover_id, actor_id, actor_role, event_type, from_status, to_status, detail
)
SELECT
  'HEVT-V5-EXPIRED-' || h.id,
  h.id,
  NULL,
  'system',
  'HANDOVER_CANCELLED_VERIFICATION_EXPIRED',
  h.status,
  'cancelled',
  'Handover cancelled because ownership verification expired before moderator approval.'
FROM handovers h
JOIN verification_sessions vs ON vs.id = h.verification_session_id
WHERE vs.status = 'expired'
  AND h.status IN ('awaiting_verification', 'requested', 'scheduled', 'awaiting_confirmation');

UPDATE handovers
SET status = 'cancelled',
    cancelled_by_id = NULL,
    cancellation_reason = 'Ownership verification expired before moderator approval.',
    owner_confirmed = 0,
    finder_confirmed = 0,
    contact_consent_owner = 0,
    contact_consent_finder = 0,
    updated_at = datetime('now')
WHERE status IN ('awaiting_verification', 'requested', 'scheduled', 'awaiting_confirmation')
  AND verification_session_id IN (
    SELECT id FROM verification_sessions WHERE status = 'expired'
  );
