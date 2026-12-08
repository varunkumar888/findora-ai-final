import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { Jimp } from 'jimp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { openDatabase, runMigrations } from '../db/database.js';
import { seedDemoDatabase } from '../db/seed.js';
import { createApp } from '../app.js';

let tempDir: string;
let dbPath: string;
let uploadDir: string;
let db: ReturnType<typeof openDatabase>;
let app: ReturnType<typeof createApp>;

beforeAll(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'findora-api-test-'));
  dbPath = path.join(tempDir, 'test.sqlite');
  uploadDir = path.join(tempDir, 'uploads');

  const config = loadConfig({
    databasePath: dbPath,
    uploadStorageDir: uploadDir,
    cookieSecure: false,
    hmacSecret: 'test-hmac-secret-key',
  });

  db = openDatabase(dbPath);
  const first = runMigrations(db);
  expect(first.currentVersion).toBe(5);
  // Verify migration repeatability (idempotent)
  const second = runMigrations(db);
  expect(second.applied).toHaveLength(0);

  seedDemoDatabase(db, config);
  app = createApp(db, config, first.currentVersion);
});

afterAll(() => {
  db.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

async function getCsrf(agent: request.Agent) {
  const res = await agent.get('/api/auth/csrf');
  expect(res.status).toBe(200);
  return res.body.csrfToken as string;
}

describe('Findora AI Phase 3 Backend Integration & Security Suite', () => {
  it('enforces CSRF on state-changing requests and blocks privilege escalation on signup', async () => {
    const agent = request.agent(app);

    // Missing CSRF rejected
    const noCsrf = await agent.post('/api/auth/signup').send({
      fullName: 'Alice Student',
      email: 'alice@campus.edu',
      campusId: 'STU-1001',
      password: 'Password123!',
      confirmPassword: 'Password123!',
    });
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.error.code).toBe('CSRF_INVALID');

    const csrf = await getCsrf(agent);

    // Even if client injects role: 'moderator', server forces 'student'
    const signupRes = await agent
      .post('/api/auth/signup')
      .set('X-CSRF-Token', csrf)
      .send({
        fullName: 'Alice Student',
        email: 'alice@campus.edu',
        campusId: 'STU-1001',
        password: 'Password123!',
        confirmPassword: 'Password123!',
        role: 'moderator',
      });

    expect(signupRes.status).toBe(201);
    expect(signupRes.body.user.role).toBe('student');
    expect(signupRes.headers['set-cookie']?.[0]).toContain('HttpOnly');

    // Verify password is scrypt-hashed in DB (never plaintext)
    const row = db
      .prepare('SELECT password_hash, role FROM users WHERE email = ?')
      .get('alice@campus.edu') as { password_hash: string; role: string };
    expect(row.role).toBe('student');
    expect(row.password_hash).not.toContain('Password123!');
    expect(row.password_hash.split(':')).toHaveLength(2);
  });

  it('enforces RBAC boundaries between student and moderator roles', async () => {
    const studentAgent = request.agent(app);
    const modAgent = request.agent(app);

    // Unauthenticated rejected with 401
    const unauthRes = await request(app).get('/api/moderation/cases');
    expect(unauthRes.status).toBe(401);

    // Login as demo student
    const sCsrf = await getCsrf(studentAgent);
    const sLogin = await studentAgent
      .post('/api/auth/login')
      .set('X-CSRF-Token', sCsrf)
      .send({ email: 'maya.chen@campus.edu', password: 'FindoraStudent2026!' });
    expect(sLogin.status).toBe(200);

    // Student blocked from moderation endpoints (403)
    const forbiddenCases = await studentAgent.get('/api/moderation/cases');
    expect(forbiddenCases.status).toBe(403);
    const forbiddenAudit = await studentAgent.get('/api/moderation/audit-logs');
    expect(forbiddenAudit.status).toBe(403);

    // Login as demo moderator
    const mCsrf = await getCsrf(modAgent);
    const mLogin = await modAgent
      .post('/api/auth/login')
      .set('X-CSRF-Token', mCsrf)
      .send({ email: 'mod.safety@campus.edu', password: 'FindoraMod2026!' });
    expect(mLogin.status).toBe(200);
    expect(mLogin.body.user.role).toBe('moderator');

    const casesRes = await modAgent.get('/api/moderation/cases');
    expect(casesRes.status).toBe(200);
    expect(casesRes.body.cases.length).toBeGreaterThanOrEqual(1);

    const patchRes = await modAgent
      .patch('/api/moderation/cases/MOD-DEMO-101')
      .set('X-CSRF-Token', mLogin.body.csrfToken)
      .send({ status: 'resolved', resolutionNotes: 'Verified ownership receipt on file.' });
    expect(patchRes.status).toBe(200);

    const auditRes = await modAgent.get('/api/moderation/audit-logs');
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.auditLogs[0].action).toBe('MODERATION_RESOLVED');
  });

  it('prevents private clue leakage and enforces image signature + private retrieval auth', async () => {
    const ownerAgent = request.agent(app);
    const otherAgent = request.agent(app);

    const ownerPreCsrf = await getCsrf(ownerAgent);
    const ownerLogin = await ownerAgent
      .post('/api/auth/login')
      .set('X-CSRF-Token', ownerPreCsrf)
      .send({ email: 'alice@campus.edu', password: 'Password123!' });
    const ownerCsrf = ownerLogin.body.csrfToken as string;

    const otherPreCsrf = await getCsrf(otherAgent);
    await otherAgent
      .post('/api/auth/login')
      .set('X-CSRF-Token', otherPreCsrf)
      .send({ email: 'jordan.patel@campus.edu', password: 'FindoraFinder2026!' });

    // Create lost report with private clue
    const createLost = await ownerAgent
      .post('/api/reports/lost')
      .set('X-CSRF-Token', ownerCsrf)
      .send({
        title: 'Silver Dell XPS 13 Laptop',
        category: 'electronics',
        color: 'Silver',
        brand: 'Dell',
        model: 'XPS 13',
        description: 'Left in Engineering Quad seminar room with matte black dbrand skin.',
        distinguishingFeatures: 'Matte black skin',
        campusZoneId: 'eng-quad',
        locationDetail: 'Seminar Room 204',
        eventAt: '2026-12-08T10:00',
        privateCluePrompt: 'What is the custom BIOS asset tag on the bottom plate?',
        privateClueAnswer: 'ASSET-9921-XPS',
        contactPreference: 'in_app_only',
        privacyAck: true,
      });
    expect(createLost.status).toBe(201);
    const reportId = createLost.body.report.id as string;

    // Public listing and detail must NEVER leak private clue strings or hashes
    const publicList = await request(app).get('/api/reports?includeDemo=false');
    expect(publicList.status).toBe(200);
    const rawJson = JSON.stringify(publicList.body);
    expect(rawJson).not.toContain('ASSET-9921-XPS');
    expect(rawJson).not.toContain('BIOS asset tag');

    const otherDetail = await otherAgent.get(`/api/reports/${reportId}`);
    expect(otherDetail.status).toBe(200);
    expect(JSON.stringify(otherDetail.body)).not.toContain('ASSET-9921-XPS');

    // Reject disguised fake PNG (plain text pretending to be image/png)
    const fakePng = await ownerAgent
      .post(`/api/reports/${reportId}/images`)
      .set('X-CSRF-Token', ownerCsrf)
      .attach('image', Buffer.from('%PDF-1.4 fake payload'), {
        filename: 'evil.png',
        contentType: 'image/png',
      });
    expect(fakePng.status).toBe(400);
    expect(fakePng.body.error.code).toBe('INVALID_IMAGE_SIGNATURE');

    // Accept real PNG image and test private evidence authorization
    const realImg = new Jimp({ width: 16, height: 16, color: 0x22d3eeff });
    const pngBuffer = await realImg.getBuffer('image/png');
    const privateUpload = await ownerAgent
      .post(`/api/reports/${reportId}/images?private=true`)
      .set('X-CSRF-Token', ownerCsrf)
      .attach('image', pngBuffer, {
        filename: 'receipt.png',
        contentType: 'image/png',
      });
    expect(privateUpload.status).toBe(201);
    const privateImageId = privateUpload.body.image.id as string;

    // Other user cannot retrieve private evidence (403), unauth gets 401
    const unauthImg = await request(app).get(`/api/images/${privateImageId}`);
    expect(unauthImg.status).toBe(401);
    const otherImg = await otherAgent.get(`/api/images/${privateImageId}`);
    expect(otherImg.status).toBe(403);

    // Owner CAN retrieve private evidence with nosniff header
    const ownerImg = await ownerAgent.get(`/api/images/${privateImageId}`);
    expect(ownerImg.status).toBe(200);
    expect(ownerImg.headers['x-content-type-options']).toBe('nosniff');

    // Other user cannot delete owner's report (403)
    const otherDel = await otherAgent
      .delete(`/api/reports/${reportId}`)
      .set('X-CSRF-Token', (await otherAgent.get('/api/auth/me')).body.csrfToken);
    expect(otherDel.status).toBe(403);
  });

  it('enforces verification 3-attempt lockout, happy-path handover consent, and recovery completion', async () => {
    const ownerAgent = request.agent(app);
    const finderAgent = request.agent(app);

    const oPreCsrf = await getCsrf(ownerAgent);
    const oLogin = await ownerAgent
      .post('/api/auth/login')
      .set('X-CSRF-Token', oPreCsrf)
      .send({ email: 'alice@campus.edu', password: 'Password123!' });
    expect(oLogin.status).toBe(200);
    const ownerCsrf = oLogin.body.csrfToken as string;

    const fPreCsrf = await getCsrf(finderAgent);
    const fLogin = await finderAgent
      .post('/api/auth/login')
      .set('X-CSRF-Token', fPreCsrf)
      .send({ email: 'jordan.patel@campus.edu', password: 'FindoraFinder2026!' });
    expect(fLogin.status).toBe(200);
    const finderCsrf = fLogin.body.csrfToken as string;

    // Create lost + found pair
    const lost = await ownerAgent
      .post('/api/reports/lost')
      .set('X-CSRF-Token', ownerCsrf)
      .send({
        title: 'Blue Hydro Flask',
        category: 'drinkware',
        color: 'Blue',
        description: '32oz insulated bottle left near Science Commons courtyard bench.',
        campusZoneId: 'sci-commons',
        locationDetail: 'West Bench',
        eventAt: '2026-12-08T11:00',
        privateCluePrompt: 'What initials are carved on the cap?',
        privateClueAnswer: 'AL-2026',
        contactPreference: 'email_after_verify',
        privacyAck: true,
      });
    const found = await finderAgent
      .post('/api/reports/found')
      .set('X-CSRF-Token', finderCsrf)
      .send({
        title: 'Found Blue Bottle',
        category: 'drinkware',
        color: 'Blue',
        description: 'Found blue insulated bottle outside Science Commons cafe.',
        campusZoneId: 'sci-commons',
        eventAt: '2026-12-08T12:00',
        custodyStatus: 'held_by_finder',
        handoverPreference: 'Student Union Info Booth',
        noSensitiveContentsAck: true,
      });

    // 1. Test 3-attempt lockout on a verification session
    const verLock = await ownerAgent
      .post('/api/verifications')
      .set('X-CSRF-Token', ownerCsrf)
      .send({ lostReportId: lost.body.report.id, foundReportId: found.body.report.id });
    expect(verLock.status).toBe(201);
    const lockSessionId = verLock.body.sessionId as string;

    for (let i = 1; i <= 3; i++) {
      const attempt = await ownerAgent
        .post(`/api/verifications/${lockSessionId}/attempts`)
        .set('X-CSRF-Token', ownerCsrf)
        .send({ answers: { q1: 'wrong-answer' } });
      expect(attempt.status).toBe(200);
      expect(attempt.body.passed).toBe(false);
      if (i === 3) {
        expect(attempt.body.status).toBe('escalated');
      }
    }

    // 4th attempt rejected with 409
    const blocked4 = await ownerAgent
      .post(`/api/verifications/${lockSessionId}/attempts`)
      .set('X-CSRF-Token', ownerCsrf)
      .send({ answers: { q1: 'AL-2026' } });
    expect(blocked4.status).toBe(409);

    // 2. Test happy-path verification -> handover consent -> mutual recovery completion
    const verPass = await ownerAgent
      .post('/api/verifications')
      .set('X-CSRF-Token', ownerCsrf)
      .send({ lostReportId: lost.body.report.id, foundReportId: found.body.report.id });
    const passSessionId = verPass.body.sessionId as string;

    const passAttempt = await ownerAgent
      .post(`/api/verifications/${passSessionId}/attempts`)
      .set('X-CSRF-Token', ownerCsrf)
      .send({ answers: { q1: 'AL-2026' } });
    expect(passAttempt.status).toBe(200);
    expect(passAttempt.body.passed).toBe(true);
    expect(passAttempt.body.status).toBe('pending_review');

    const bypassRecovery = await ownerAgent
      .post('/api/handovers')
      .set('X-CSRF-Token', ownerCsrf)
      .send({ verificationSessionId: passSessionId });
    expect(bypassRecovery.status).toBe(409);

    const moderatorAgent = request.agent(app);
    const moderatorCsrf = await getCsrf(moderatorAgent);
    const moderatorLogin = await moderatorAgent
      .post('/api/auth/login')
      .set('X-CSRF-Token', moderatorCsrf)
      .send({ email: 'mod.safety@campus.edu', password: 'FindoraMod2026!' });
    expect(moderatorLogin.status).toBe(200);

    const moderatorApproval = await moderatorAgent
      .post(`/api/verifications/${passSessionId}/review`)
      .set('X-CSRF-Token', moderatorLogin.body.csrfToken)
      .send({ decision: 'approve', notes: 'Independent ownership evidence review passed.' });
    expect(moderatorApproval.status).toBe(200);
    expect(moderatorApproval.body.status).toBe('verified');

    const recoveryRequest = await ownerAgent
      .post('/api/handovers')
      .set('X-CSRF-Token', ownerCsrf)
      .send({ verificationSessionId: passSessionId });
    expect(recoveryRequest.status).toBe(201);

    const handoversRes = await ownerAgent.get('/api/handovers');
    const handover = handoversRes.body.handovers.find(
      (h: { verificationSessionId: string }) => h.verificationSessionId === passSessionId,
    );
    expect(handover).toBeDefined();
    // Email hidden before mutual consent
    expect(handover.counterpartyEmail).toBeNull();

    // Both parties give consent
    await ownerAgent
      .patch(`/api/handovers/${handover.id}`)
      .set('X-CSRF-Token', ownerCsrf)
      .send({
        campusSafeSpot: 'Student Union Info Booth',
        scheduledWindow: 'Today 16:00 - 16:30',
        consentContactShare: true,
      });
    await finderAgent
      .patch(`/api/handovers/${handover.id}`)
      .set('X-CSRF-Token', finderCsrf)
      .send({
        campusSafeSpot: 'Student Union Info Booth',
        scheduledWindow: 'Today 16:00 - 16:30',
        consentContactShare: true,
      });

    const afterConsent = await ownerAgent.get('/api/handovers');
    const consented = afterConsent.body.handovers.find(
      (h: { id: string }) => h.id === handover.id,
    );
    expect(consented.counterpartyEmail).toBe('jordan.patel@campus.edu');

    // Both confirm recovery
    await ownerAgent.post(`/api/handovers/${handover.id}/confirm`).set('X-CSRF-Token', ownerCsrf);
    const finalConfirm = await finderAgent
      .post(`/api/handovers/${handover.id}/confirm`)
      .set('X-CSRF-Token', finderCsrf);
    expect(finalConfirm.body.status).toBe('completed');

    // Linked report transitions to recovered and cannot be deleted (409)
    const delRecovered = await ownerAgent
      .delete(`/api/reports/${lost.body.report.id}`)
      .set('X-CSRF-Token', ownerCsrf);
    expect(delRecovered.status).toBe(409);
  });

  it('revokes session on logout, rejects expired sessions, and enforces rate limits', async () => {
    const agent = request.agent(app);
    const csrf = await getCsrf(agent);
    const login = await agent
      .post('/api/auth/login')
      .set('X-CSRF-Token', csrf)
      .send({ email: 'alice@campus.edu', password: 'Password123!' });
    expect(login.status).toBe(200);

    // Force-expire the active session in SQLite and verify /me rejects it (401)
    db.prepare("UPDATE auth_sessions SET expires_at = '2020-01-01T00:00:00.000Z' WHERE revoked_at IS NULL").run();
    const expiredMe = await agent.get('/api/auth/me');
    expect(expiredMe.status).toBe(401);

    // Re-login and test explicit logout
    const csrf2 = await getCsrf(agent);
    const login2 = await agent
      .post('/api/auth/login')
      .set('X-CSRF-Token', csrf2)
      .send({ email: 'alice@campus.edu', password: 'Password123!' });
    expect(login2.status).toBe(200);

    const logout = await agent
      .post('/api/auth/logout')
      .set('X-CSRF-Token', login2.body.csrfToken);
    expect(logout.status).toBe(200);

    const meAfterLogout = await agent.get('/api/auth/me');
    expect(meAfterLogout.status).toBe(401);

    // Verify rate limiter trips 429 on rapid repeated login attempts (>30/min)
    const rlAgent = request.agent(app);
    const rlCsrf = await getCsrf(rlAgent);
    let saw429 = false;
    for (let i = 0; i < 32; i++) {
      const r = await rlAgent
        .post('/api/auth/login')
        .set('X-CSRF-Token', rlCsrf)
        .send({ email: 'alice@campus.edu', password: 'wrong-password' });
      if (r.status === 429) {
        saw429 = true;
        break;
      }
    }
    expect(saw429).toBe(true);
  });
});
