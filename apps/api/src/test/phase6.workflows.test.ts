import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { openDatabase, runMigrations } from '../db/database.js';
import { seedDemoDatabase } from '../db/seed.js';
import { createApp } from '../app.js';
import { InvestigationOrchestrator } from '../orchestration/orchestrator.js';
import { createNotification } from '../services/notificationService.js';

const tempDirs: string[] = [];
const openDbs: Array<ReturnType<typeof openDatabase>> = [];

function createTestEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'findora-phase6-'));
  tempDirs.push(dir);
  const dbPath = path.join(dir, 'test.sqlite');
  const uploadDir = path.join(dir, 'uploads');
  fs.mkdirSync(uploadDir, { recursive: true });

  const config = loadConfig({
    databasePath: dbPath,
    uploadStorageDir: uploadDir,
    cookieSecure: false,
    hmacSecret: 'phase6-test-hmac-secret',
  });

  const db = openDatabase(dbPath);
  openDbs.push(db);
  const mig = runMigrations(db);
  seedDemoDatabase(db, config);
  const orchestrator = new InvestigationOrchestrator(db, config);
  const app = createApp(db, config, mig.currentVersion, orchestrator);
  return { db, config, app };
}

async function loginAgent(
  app: ReturnType<typeof createApp>,
  email: string,
  password: string,
): Promise<{ agent: request.Agent; csrf: string; userId: string }> {
  const agent = request.agent(app);
  const csrfRes = await agent.get('/api/auth/csrf');
  const res = await agent
    .post('/api/auth/login')
    .set('X-CSRF-Token', csrfRes.body.csrfToken)
    .send({ email, password });
  expect(res.status).toBe(200);
  return {
    agent,
    csrf: res.body.csrfToken as string,
    userId: res.body.user.id as string,
  };
}

afterEach(() => {
  while (openDbs.length > 0) {
    try {
      openDbs.pop()?.close();
    } catch {
      // ignore
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Phase 6 End-to-End Notifications, Verification & Recovery Workflows', () => {
  it('enforces notification isolation, read updates, event creation, and deduplication', async () => {
    const { db, app } = createTestEnv();
    const student = await loginAgent(app, 'maya.chen@campus.edu', 'FindoraStudent2026!');
    const finder = await loginAgent(app, 'jordan.patel@campus.edu', 'FindoraFinder2026!');

    // Deduplication check: same dedupKey twice only creates once
    const first = createNotification(db, {
      userId: student.userId,
      type: 'potential_match',
      title: 'Match Discovered',
      body: 'Candidate score 85/100',
      linkPath: '/matches',
      dedupKey: 'dup-match-test-1',
    });
    const dup = createNotification(db, {
      userId: student.userId,
      type: 'potential_match',
      title: 'Match Discovered',
      body: 'Candidate score 85/100',
      linkPath: '/matches',
      dedupKey: 'dup-match-test-1',
    });
    expect(first.created).toBe(true);
    expect(dup.created).toBe(false);

    // Finder cannot access or mark student notification as read (403)
    const forbiddenMark = await finder.agent
      .patch(`/api/notifications/${first.id}/read`)
      .set('X-CSRF-Token', finder.csrf);
    expect(forbiddenMark.status).toBe(403);

    // Student reads own notifications & marks individual then all read
    const list1 = await student.agent.get('/api/notifications');
    expect(list1.status).toBe(200);
    expect(list1.body.notifications.some((n: { id: string }) => n.id === first.id)).toBe(true);

    const markOne = await student.agent
      .patch(`/api/notifications/${first.id}/read`)
      .set('X-CSRF-Token', student.csrf);
    expect(markOne.status).toBe(200);

    const markAll = await student.agent
      .post('/api/notifications/read-all')
      .set('X-CSRF-Token', student.csrf);
    expect(markAll.status).toBe(200);

    const list2 = await student.agent.get('/api/notifications?unreadOnly=true');
    expect(list2.body.unreadCount).toBe(0);
    expect(list2.body.notifications).toHaveLength(0);
  });

  it('supports verification creation, validation, moderator approval & rejection, clue isolation, and notification triggers', async () => {
    const { app, db } = createTestEnv();
    const student = await loginAgent(app, 'maya.chen@campus.edu', 'FindoraStudent2026!');
    const finder = await loginAgent(app, 'jordan.patel@campus.edu', 'FindoraFinder2026!');
    const mod = await loginAgent(app, 'mod.safety@campus.edu', 'FindoraMod2026!');

    // Student creates lost report (triggers private_item_clues isolation); finder creates found report
    const lost = await student.agent
      .post('/api/reports/lost')
      .set('X-CSRF-Token', student.csrf)
      .send({
        title: 'Space Gray iPad Air 5th Gen',
        category: 'electronics',
        color: 'Gray',
        brand: 'Apple',
        description: 'Left in Main Library 3F booth with an orange pencil sleeve.',
        campusZoneId: 'main-lib',
        locationDetail: '3F Study Booth',
        eventAt: '2026-12-08T10:00',
        privateCluePrompt: 'What engraving is on the back near the Apple logo?',
        privateClueAnswer: 'MAYA-IPAD-2026',
        contactPreference: 'email_after_verify',
        privacyAck: true,
      });
    expect(lost.status).toBe(201);

    const found = await finder.agent
      .post('/api/reports/found')
      .set('X-CSRF-Token', finder.csrf)
      .send({
        title: 'Found Gray Apple Tablet',
        category: 'electronics',
        color: 'Gray',
        brand: 'Apple',
        description: 'Found gray tablet with orange sleeve near Main Library 3F study desks.',
        campusZoneId: 'main-lib',
        eventAt: '2026-12-08T11:30',
        custodyStatus: 'library_security_desk',
        handoverPreference: 'Main Library Ground Floor Security Counter',
        noSensitiveContentsAck: true,
      });
    expect(found.status).toBe(201);

    // Orchestrator triggers real potential_match notification to finder or student cleanly
    const finderNotifsAfterMatch = await finder.agent.get('/api/notifications');
    expect(
      finderNotifsAfterMatch.body.notifications.some(
        (n: { type: string }) => n.type === 'potential_match',
      ),
    ).toBe(true);

    // Finder cannot initiate verification on someone else's lost item -> 403
    const finderCreate = await finder.agent
      .post('/api/verifications')
      .set('X-CSRF-Token', finder.csrf)
      .send({ lostReportId: lost.body.report.id, foundReportId: found.body.report.id });
    expect(finderCreate.status).toBe(403);

    // Student initiates verification & duplicate returns deduplicated: true
    const ver1 = await student.agent
      .post('/api/verifications')
      .set('X-CSRF-Token', student.csrf)
      .send({ lostReportId: lost.body.report.id, foundReportId: found.body.report.id });
    expect(ver1.status).toBe(201);
    const verId = ver1.body.sessionId as string;

    const verDup = await student.agent
      .post('/api/verifications')
      .set('X-CSRF-Token', student.csrf)
      .send({ lostReportId: lost.body.report.id, foundReportId: found.body.report.id });
    expect(verDup.status).toBe(200);
    expect(verDup.body.deduplicated).toBe(true);
    expect(verDup.body.sessionId).toBe(verId);

    // Finder inspects /api/verifications -> private prompt & secret answer MUST be hidden!
    const finderVerList = await finder.agent.get('/api/verifications');
    const serializedFinderVer = JSON.stringify(finderVerList.body);
    expect(serializedFinderVer).not.toContain('MAYA-IPAD-2026');
    expect(serializedFinderVer).not.toContain('engraving is on the back');

    // Invalid empty answer submission rejected by Zod (400)
    const invalidAttempt = await student.agent
      .post(`/api/verifications/${verId}/attempts`)
      .set('X-CSRF-Token', student.csrf)
      .send({ answers: { q1: '   ' } });
    expect(invalidAttempt.status).toBe(400);

    const matchedEvidence = await student.agent
      .post(`/api/verifications/${verId}/attempts`)
      .set('X-CSRF-Token', student.csrf)
      .send({ answers: { q1: 'MAYA-IPAD-2026' } });
    expect(matchedEvidence.status).toBe(200);
    expect(matchedEvidence.body.status).toBe('pending_review');

    const bypassHandover = await student.agent
      .post('/api/handovers')
      .set('X-CSRF-Token', student.csrf)
      .send({ verificationSessionId: verId });
    expect(bypassHandover.status).toBe(409);

    // Student cannot self-approve as moderator (403)
    const studentModHack = await student.agent
      .post(`/api/verifications/${verId}/review`)
      .set('X-CSRF-Token', student.csrf)
      .send({ decision: 'approve', notes: 'Self approve attempt' });
    expect(studentModHack.status).toBe(403);

    // Moderator rejects session with rationale -> rejected status + notification + cannot re-approve (409)
    const modReject = await mod.agent
      .post(`/api/verifications/${verId}/review`)
      .set('X-CSRF-Token', mod.csrf)
      .send({ decision: 'reject', notes: 'Wait for additional receipt photo proof.' });
    expect(modReject.status).toBe(200);
    expect(modReject.body.status).toBe('rejected');
    const duplicateReject = await mod.agent
      .post(`/api/verifications/${verId}/review`)
      .set('X-CSRF-Token', mod.csrf)
      .send({ decision: 'reject', notes: 'Duplicate decision is forbidden.' });
    expect(duplicateReject.status).toBe(409);

    const stuNotifsAfterReject = await student.agent.get('/api/notifications');
    expect(
      stuNotifsAfterReject.body.notifications.some(
        (n: { type: string }) => n.type === 'verification_rejected',
      ),
    ).toBe(true);
    const claimantRejectedSession = (await student.agent.get('/api/verifications')).body.sessions.find(
      (s: { id: string }) => s.id === verId,
    );
    expect(claimantRejectedSession.reviewNotes).toBeNull();
    expect(
      stuNotifsAfterReject.body.notifications.some(
        (n: { body: string }) => n.body.includes('additional receipt photo proof'),
      ),
    ).toBe(false);

    // New verification session after rejection -> Moderator approves cleanly -> unlocks recovery!
    const ver2 = await student.agent
      .post('/api/verifications')
      .set('X-CSRF-Token', student.csrf)
      .send({ lostReportId: lost.body.report.id, foundReportId: found.body.report.id });
    expect(ver2.status).toBe(201);
    const ver2Id = ver2.body.sessionId as string;
    db.prepare('UPDATE verification_sessions SET claimant_id = ? WHERE id = ?').run(
      mod.userId,
      ver2Id,
    );
    const moderatorSelfReview = await mod.agent
      .post(`/api/verifications/${ver2Id}/review`)
      .set('X-CSRF-Token', mod.csrf)
      .send({ decision: 'reject', notes: 'Moderators cannot decide their own claim.' });
    expect(moderatorSelfReview.status).toBe(403);
    db.prepare('UPDATE verification_sessions SET claimant_id = ? WHERE id = ?').run(
      student.userId,
      ver2Id,
    );

    const approveWithoutEvidence = await mod.agent
      .post(`/api/verifications/${ver2Id}/review`)
      .set('X-CSRF-Token', mod.csrf)
      .send({ decision: 'approve', notes: 'Attempt to approve without matched evidence.' });
    expect(approveWithoutEvidence.status).toBe(409);

    const matchedEvidence2 = await student.agent
      .post(`/api/verifications/${ver2Id}/attempts`)
      .set('X-CSRF-Token', student.csrf)
      .send({ answers: { q1: 'MAYA-IPAD-2026' } });
    expect(matchedEvidence2.body.status).toBe('pending_review');

    const modApprove = await mod.agent
      .post(`/api/verifications/${ver2Id}/review`)
      .set('X-CSRF-Token', mod.csrf)
      .send({ decision: 'approve', notes: 'Purchase receipt matched serial tag.' });
    expect(modApprove.status).toBe(200);
    expect(modApprove.body.status).toBe('verified');

    const stuVerAfterApprove = await student.agent.get('/api/verifications');
    const approvedSession = stuVerAfterApprove.body.sessions.find(
      (s: { id: string }) => s.id === ver2Id,
    );
    expect(approvedSession.reviewedByName).toBe('Alex Rivera');
    expect(approvedSession.reviewNotes).toBeNull();
    expect(approvedSession.reviewedById).toBe(mod.userId);
    expect(approvedSession.reviewedAt).toBeTruthy();
    const moderatorSession = (await mod.agent.get('/api/verifications')).body.sessions.find(
      (s: { id: string }) => s.id === ver2Id,
    );
    expect(moderatorSession.reviewNotes).toContain('Purchase receipt');
    expect(
      (await student.agent.get('/api/notifications')).body.notifications.some(
        (notification: { body: string }) =>
          notification.body.includes('must approve it before recovery'),
      ),
    ).toBe(true);

    const duplicateApproval = await mod.agent
      .post(`/api/verifications/${ver2Id}/review`)
      .set('X-CSRF-Token', mod.csrf)
      .send({ decision: 'approve', notes: 'A second approval must not occur.' });
    expect(duplicateApproval.status).toBe(409);
  });

  it('enforces recovery initiation, duplicate checks, state transitions, mutual confirmation, cancellation, and history', async () => {
    const { app, db } = createTestEnv();
    const student = await loginAgent(app, 'maya.chen@campus.edu', 'FindoraStudent2026!');
    const finder = await loginAgent(app, 'jordan.patel@campus.edu', 'FindoraFinder2026!');
    const mod = await loginAgent(app, 'mod.safety@campus.edu', 'FindoraMod2026!');

    // Create two lost+found pairs: one for happy path completion, one for cancellation
    const createPair = async (titleSuffix: string) => {
      const lost = await student.agent
        .post('/api/reports/lost')
        .set('X-CSRF-Token', student.csrf)
        .send({
          title: `Recovery Test Item ${titleSuffix}`,
          category: 'accessories',
          color: 'Black',
          description: `Lost matte black item ${titleSuffix} near Engineering Quad lounge.`,
          campusZoneId: 'eng-quad',
          locationDetail: 'Atrium',
          eventAt: '2026-12-08T09:00',
          privateCluePrompt: 'Sticker inside flap?',
          privateClueAnswer: 'COSMOS-99',
          contactPreference: 'email_after_verify',
          privacyAck: true,
        });
      const found = await finder.agent
        .post('/api/reports/found')
        .set('X-CSRF-Token', finder.csrf)
        .send({
          title: `Found Accessory ${titleSuffix}`,
          category: 'accessories',
          color: 'Black',
          description: `Found black accessory ${titleSuffix} near Engineering Quad entrance.`,
          campusZoneId: 'eng-quad',
          eventAt: '2026-12-08T10:30',
          custodyStatus: 'held_by_finder',
          handoverPreference: 'Engineering Quad Reception Desk',
          noSensitiveContentsAck: true,
        });
      const ver = await student.agent
        .post('/api/verifications')
        .set('X-CSRF-Token', student.csrf)
        .send({ lostReportId: lost.body.report.id, foundReportId: found.body.report.id });
      return {
        lostId: lost.body.report.id as string,
        foundId: found.body.report.id as string,
        verId: ver.body.sessionId as string,
      };
    };

    const p1 = await createPair('Alpha');
    // Cannot initiate recovery before verification passes -> 409 VERIFICATION_REQUIRED
    const preVerReq = await student.agent
      .post('/api/handovers')
      .set('X-CSRF-Token', student.csrf)
      .send({ verificationSessionId: p1.verId });
    expect(preVerReq.status).toBe(409);

    const evidence = await student.agent
      .post(`/api/verifications/${p1.verId}/attempts`)
      .set('X-CSRF-Token', student.csrf)
      .send({ answers: { q1: 'COSMOS-99' } });
    expect(evidence.body.status).toBe('pending_review');

    // Moderator approval is separate from evidence evaluation.
    await mod.agent
      .post(`/api/verifications/${p1.verId}/review`)
      .set('X-CSRF-Token', mod.csrf)
      .send({ decision: 'approve', notes: 'Verified owner proof' });

    // Approval leaves the handover awaiting explicit claimant initiation.
    const hList1 = await student.agent.get('/api/handovers');
    const h1 = hList1.body.handovers.find(
      (h: { verificationSessionId: string }) => h.verificationSessionId === p1.verId,
    );
    expect(h1).toBeDefined();

    const initiateReq = await student.agent
      .post('/api/handovers')
      .set('X-CSRF-Token', student.csrf)
      .send({ verificationSessionId: p1.verId });
    expect(initiateReq.status).toBe(201);

    // Duplicate POST /api/handovers rejected with 409 DUPLICATE_RECOVERY.
    const dupReq = await student.agent
      .post('/api/handovers')
      .set('X-CSRF-Token', student.csrf)
      .send({ verificationSessionId: p1.verId });
    expect(dupReq.status).toBe(409);

    // Moderator cannot schedule/confirm handover as non-participant -> 403
    const modConfirm = await mod.agent
      .post(`/api/handovers/${h1.id}/confirm`)
      .set('X-CSRF-Token', mod.csrf);
    expect(modConfirm.status).toBe(403);

    // Schedule meetup -> 'scheduled'
    const sched = await student.agent
      .patch(`/api/handovers/${h1.id}`)
      .set('X-CSRF-Token', student.csrf)
      .send({
        campusSafeSpot: 'Engineering Quad Reception Desk',
        scheduledWindow: 'Today 16:00 - 16:30',
        consentContactShare: true,
      });
    expect(sched.status).toBe(200);
    expect(sched.body.status).toBe('scheduled');

    // Owner confirms first -> 'awaiting_confirmation'
    const c1 = await student.agent
      .post(`/api/handovers/${h1.id}/confirm`)
      .set('X-CSRF-Token', student.csrf);
    expect(c1.status).toBe(200);
    expect(c1.body.status).toBe('awaiting_confirmation');

    // Finder confirms second -> 'completed'
    const c2 = await finder.agent
      .post(`/api/handovers/${h1.id}/confirm`)
      .set('X-CSRF-Token', finder.csrf);
    expect(c2.status).toBe(200);
    expect(c2.body.status).toBe('completed');

    // Terminal state rejects subsequent cancel or reschedule -> 409
    const badCancelAfterDone = await student.agent
      .post(`/api/handovers/${h1.id}/cancel`)
      .set('X-CSRF-Token', student.csrf)
      .send({ reason: 'Changed my mind after recovery' });
    expect(badCancelAfterDone.status).toBe(409);

    // Auditable history recorded
    const hAfter = await student.agent.get('/api/handovers');
    const h1Done = hAfter.body.handovers.find((h: { id: string }) => h.id === h1.id);
    expect(h1Done.history.length).toBeGreaterThanOrEqual(4);

    // Test Pair 2 cancellation flow:
    const p2 = await createPair('Beta');
    await student.agent
      .post(`/api/verifications/${p2.verId}/attempts`)
      .set('X-CSRF-Token', student.csrf)
      .send({ answers: { q1: 'COSMOS-99' } });

    const hList2 = await student.agent.get('/api/handovers');
    const h2 = hList2.body.handovers.find(
      (h: { verificationSessionId: string }) => h.verificationSessionId === p2.verId,
    );
    const cancelRes = await student.agent
      .post(`/api/handovers/${h2.id}/cancel`)
      .set('X-CSRF-Token', student.csrf)
      .send({ reason: 'Found item separately at dormitory desk' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.status).toBe('cancelled');
    const approveCancelled = await mod.agent
      .post(`/api/verifications/${p2.verId}/review`)
      .set('X-CSRF-Token', mod.csrf)
      .send({ decision: 'approve', notes: 'Cancelled handovers must not be approved.' });
    expect(approveCancelled.status).toBe(409);

    // Counterparty finder received handover_cancelled notification
    const finderNotifs = await finder.agent.get('/api/notifications');
    expect(
      finderNotifs.body.notifications.some(
        (n: { type: string }) => n.type === 'handover_cancelled',
      ),
    ).toBe(true);

    const p3 = await createPair('Disputed');
    const hList3 = await student.agent.get('/api/handovers');
    const h3 = hList3.body.handovers.find(
      (h: { verificationSessionId: string }) => h.verificationSessionId === p3.verId,
    );
    const dispute = await student.agent
      .post(`/api/handovers/${h3.id}/dispute`)
      .set('X-CSRF-Token', student.csrf)
      .send({ reason: 'Item custody details need moderator investigation.' });
    expect(dispute.status).toBe(201);
    const evidenceAfterDispute = await student.agent
      .post(`/api/verifications/${p3.verId}/attempts`)
      .set('X-CSRF-Token', student.csrf)
      .send({ answers: { q1: 'COSMOS-99' } });
    expect(evidenceAfterDispute.status).toBe(409);
    const approveDisputed = await mod.agent
      .post(`/api/verifications/${p3.verId}/review`)
      .set('X-CSRF-Token', mod.csrf)
      .send({ decision: 'approve', notes: 'Disputed cases cannot be approved.' });
    expect(approveDisputed.status).toBe(409);

    const p4 = await createPair('Expired');
    const evidenceBeforeExpiry = await student.agent
      .post(`/api/verifications/${p4.verId}/attempts`)
      .set('X-CSRF-Token', student.csrf)
      .send({ answers: { q1: 'COSMOS-99' } });
    expect(evidenceBeforeExpiry.body.status).toBe('pending_review');
    db.prepare("UPDATE verification_sessions SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(
      p4.verId,
    );
    const approveExpired = await mod.agent
      .post(`/api/verifications/${p4.verId}/review`)
      .set('X-CSRF-Token', mod.csrf)
      .send({ decision: 'approve', notes: 'Expired cases cannot be approved.' });
    expect(approveExpired.status).toBe(409);
    const expiredSession = (await student.agent.get('/api/verifications')).body.sessions.find(
      (s: { id: string }) => s.id === p4.verId,
    );
    expect(expiredSession.status).toBe('expired');
    const handoversAfterExpiry = await student.agent.get('/api/handovers');
    const expiredHandover = handoversAfterExpiry.body.handovers.find(
      (h: { verificationSessionId: string }) => h.verificationSessionId === p4.verId,
    );
    expect(expiredHandover.status).toBe('cancelled');
  });
});
