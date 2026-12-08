import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { Jimp } from 'jimp';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { openDatabase, runMigrations } from '../db/database.js';
import { seedDemoDatabase } from '../db/seed.js';
import { createApp } from '../app.js';
import { InvestigationOrchestrator } from '../orchestration/orchestrator.js';
import {
  checkDatabaseIntegrity,
  createConsistentBackup,
  verifyRestoreInIsolatedDir,
} from '../ops/backupRestore.js';
import {
  evaluateLabeledPilotDataset,
  validateAnonymizedEvalPairs,
} from '../eval/pilotEvalHarness.js';

const tempDirs: string[] = [];
const openDbs: Array<ReturnType<typeof openDatabase>> = [];

function createEnv(serveWebDist = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'findora-phase8-'));
  tempDirs.push(dir);
  const dbPath = path.join(dir, 'live.sqlite');
  const uploadDir = path.join(dir, 'uploads');
  const webDistDir = path.join(dir, 'web-dist');
  fs.mkdirSync(uploadDir, { recursive: true });
  fs.mkdirSync(webDistDir, { recursive: true });
  fs.writeFileSync(path.join(webDistDir, 'index.html'), '<!doctype html><div id="root"></div>');

  const config = loadConfig({
    databasePath: dbPath,
    uploadStorageDir: uploadDir,
    cookieSecure: false,
    hmacSecret: 'phase8-pilot-secret-32-chars-minimum!!',
    serveWebDist,
    webDistDir,
  });

  const db = openDatabase(dbPath);
  openDbs.push(db);
  const mig = runMigrations(db);
  seedDemoDatabase(db, config);
  const orchestrator = new InvestigationOrchestrator(db, config);
  const app = createApp(db, config, mig.currentVersion, orchestrator);
  return { dir, db, config, app, dbPath, uploadDir };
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

describe('Phase 8 Pilot Operations, Backup/Restore, Evaluation Harness & Aggregate Telemetry', () => {
  it('performs WAL-safe SQLite + uploads backup and verifies isolated restore without overwriting live DB', async () => {
    const { dir, db, app, dbPath, uploadDir } = createEnv();

    // Sign in & create a real persisted report + PNG upload
    const agent = request.agent(app);
    const csrfRes = await agent.get('/api/auth/csrf');
    const login = await agent
      .post('/api/auth/login')
      .set('X-CSRF-Token', csrfRes.body.csrfToken)
      .send({ email: 'maya.chen@campus.edu', password: 'FindoraStudent2026!' });
    expect(login.status).toBe(200);

    const created = await agent
      .post('/api/reports/lost')
      .set('X-CSRF-Token', login.body.csrfToken)
      .send({
        title: 'Backup Integrity Verification Backpack',
        category: 'bags',
        color: 'Black',
        description: 'Black Osprey backpack tested before backup snapshot.',
        campusZoneId: 'main-lib',
        locationDetail: 'Lobby',
        eventAt: '2026-12-08T10:00',
        privateCluePrompt: 'Keyring tag?',
        privateClueAnswer: 'ALPHA-42',
        contactPreference: 'in_app_only',
        privacyAck: true,
      });
    expect(created.status).toBe(201);

    const img = new Jimp({ width: 10, height: 10, color: 0x06b6d4ff });
    const pngBuf = await img.getBuffer('image/png');
    const up = await agent
      .post(`/api/reports/${created.body.report.id}/images`)
      .set('X-CSRF-Token', login.body.csrfToken)
      .attach('image', pngBuf, { filename: 'pack.png', contentType: 'image/png' });
    expect(up.status).toBe(201);

    expect(checkDatabaseIntegrity(db).integrityOk).toBe(true);

    // Run consistent hot backup into separate folder
    const backupRoot = path.join(dir, 'backups');
    const manifest = createConsistentBackup({
      databasePath: dbPath,
      uploadStorageDir: uploadDir,
      backupRootDir: backupRoot,
    });
    expect(manifest.integrityOk).toBe(true);
    expect(manifest.uploadedFilesCount).toBe(1);

    // Restore into isolated directory cleanly (live DB stays intact)
    const restoreDir = path.join(dir, 'isolated-restore-test');
    const restore = verifyRestoreInIsolatedDir({
      backupDir: manifest.backupDir,
      restoreWorkDir: restoreDir,
    });
    expect(restore.ok).toBe(true);
    expect(restore.integrityOk).toBe(true);
    expect(restore.migrationVersion).toBe(5);
    expect(restore.restoredUploadsCount).toBe(1);
    expect(restore.counts.reports).toBeGreaterThanOrEqual(7);
  });

  it('enforces PII stripping, split isolation, honest empty state, and preliminary sample notices in pilotEvalHarness', async () => {
    // Reject email PII inside descriptions
    expect(() =>
      validateAnonymizedEvalPairs([
        {
          pairId: 'P-PII-1',
          split: 'held_out_eval',
          lost: {
            reportId: 'L-PII',
            title: 'Lost Wallet',
            category: 'other',
            description: 'Contact me at alice@campus.edu if found.',
            color: 'Brown',
            campusZoneId: 'main-lib',
            eventAt: '2026-12-08T10:00',
            hasImage: false,
            isIncompleteDescription: false,
          },
          found: {
            reportId: 'F-PII',
            title: 'Found Wallet',
            category: 'other',
            description: 'Brown wallet near desk.',
            color: 'Brown',
            campusZoneId: 'main-lib',
            eventAt: '2026-12-08T11:00',
            hasImage: false,
            isIncompleteDescription: false,
          },
          isGenuineMatch: true,
          isSimilarLookalike: false,
        },
      ]),
    ).toThrow(/PRIVACY_VIOLATION/);

    // Reject cross-split leakage
    expect(() =>
      validateAnonymizedEvalPairs([
        {
          pairId: 'P-LEAK-1',
          split: 'tuning',
          lost: {
            reportId: 'SHARED-RPT',
            title: 'Blue Bottle',
            category: 'drinkware',
            description: 'Insulated navy bottle.',
            color: 'Blue',
            campusZoneId: 'sci-commons',
            eventAt: '2026-12-08T10:00',
            hasImage: false,
            isIncompleteDescription: false,
          },
          found: {
            reportId: 'F-1',
            title: 'Found Bottle',
            category: 'drinkware',
            description: 'Navy bottle.',
            color: 'Blue',
            campusZoneId: 'sci-commons',
            eventAt: '2026-12-08T11:00',
            hasImage: false,
            isIncompleteDescription: false,
          },
          isGenuineMatch: true,
          isSimilarLookalike: false,
        },
        {
          pairId: 'P-LEAK-2',
          split: 'held_out_eval',
          lost: {
            reportId: 'SHARED-RPT',
            title: 'Blue Bottle',
            category: 'drinkware',
            description: 'Insulated navy bottle.',
            color: 'Blue',
            campusZoneId: 'sci-commons',
            eventAt: '2026-12-08T10:00',
            hasImage: false,
            isIncompleteDescription: false,
          },
          found: {
            reportId: 'F-2',
            title: 'Green Bottle',
            category: 'drinkware',
            description: 'Green bottle.',
            color: 'Green',
            campusZoneId: 'arts-hall',
            eventAt: '2026-12-08T11:00',
            hasImage: false,
            isIncompleteDescription: false,
          },
          isGenuineMatch: false,
          isSimilarLookalike: true,
        },
      ]),
    ).toThrow(/SPLIT_LEAKAGE_ERROR/);

    // Honest empty dataset reports null metrics rather than fabricating scores
    const emptyRes = await evaluateLabeledPilotDataset([], 'held_out_eval');
    expect(emptyRes.totalPairsEvaluated).toBe(0);
    expect(emptyRes.metrics.precisionAt1).toBeNull();

    // Valid small held_out_eval sample reports preliminary flag + breakdowns
    const pairs = validateAnonymizedEvalPairs([
      {
        pairId: 'PILOT-POS-1',
        split: 'held_out_eval',
        lost: {
          reportId: 'PL-1',
          title: 'Matte Black Casio Watch',
          category: 'accessories',
          description: 'Black digital Casio G-Shock watch with minor bezel scuff.',
          color: 'Black',
          brand: 'Casio',
          campusZoneId: 'north-rec',
          eventAt: '2026-12-08T10:00',
          hasImage: false,
          isIncompleteDescription: false,
        },
        found: {
          reportId: 'PF-1',
          title: 'Found Black Casio G-Shock',
          category: 'accessories',
          description: 'Black Casio digital watch near locker room bench.',
          color: 'Black',
          brand: 'Casio',
          campusZoneId: 'north-rec',
          eventAt: '2026-12-08T10:45',
          hasImage: false,
          isIncompleteDescription: false,
        },
        isGenuineMatch: true,
        isSimilarLookalike: false,
      },
      {
        pairId: 'PILOT-NEG-1',
        split: 'held_out_eval',
        lost: {
          reportId: 'PL-2',
          title: 'Silver MacBook Pro 14',
          category: 'electronics',
          description: 'Silver Apple laptop with matte decal.',
          color: 'Silver',
          brand: 'Apple',
          campusZoneId: 'eng-quad',
          eventAt: '2026-12-08T09:00',
          hasImage: false,
          isIncompleteDescription: true,
        },
        found: {
          reportId: 'PF-2',
          title: 'Black Lenovo ThinkPad',
          category: 'electronics',
          description: 'Black ThinkPad laptop.',
          color: 'Black',
          brand: 'Lenovo',
          campusZoneId: 'arts-hall',
          eventAt: '2026-12-08T11:00',
          hasImage: false,
          isIncompleteDescription: true,
        },
        isGenuineMatch: false,
        isSimilarLookalike: true,
      },
    ]);

    const heldOutSummary = await evaluateLabeledPilotDataset(pairs, 'held_out_eval');
    expect(heldOutSummary.totalPairsEvaluated).toBe(2);
    expect(heldOutSummary.isPreliminarySample).toBe(true);
    expect(heldOutSummary.disclaimer).toContain('Preliminary sample');
    expect(heldOutSummary.conditions.missingImagePairs.count).toBe(2);
    expect(heldOutSummary.conditions.similarLookalikeNegatives.rejectedBelow60).toBe(1);
  });

  it('enforces moderator RBAC on /api/moderation/pilot-metrics, serves SPA dist when enabled, and exposes disk/failure health metrics', async () => {
    const { app } = createEnv(true);

    // SPA fallback serves HTML on /matches when SERVE_WEB_DIST=true
    const spaRes = await request(app).get('/matches');
    expect(spaRes.status).toBe(200);
    expect(spaRes.text).toContain('<div id="root">');

    // Health exposes storage & failure telemetry
    const health = await request(app).get('/api/health');
    expect(health.status).toBe(200);
    expect(typeof health.body.databaseSizeBytes).toBe('number');
    expect(typeof health.body.uploadStorageBytes).toBe('number');
    expect(health.body.failedInvestigationsLast24h).toBe(0);

    // Student blocked from /api/moderation/pilot-metrics (403)
    const stu = request.agent(app);
    const sCsrf = await stu.get('/api/auth/csrf');
    await stu
      .post('/api/auth/login')
      .set('X-CSRF-Token', sCsrf.body.csrfToken)
      .send({ email: 'maya.chen@campus.edu', password: 'FindoraStudent2026!' });
    const forbiddenMetrics = await stu.get('/api/moderation/pilot-metrics');
    expect(forbiddenMetrics.status).toBe(403);

    // Moderator receives strict non-PII aggregate metrics
    const mod = request.agent(app);
    const mCsrf = await mod.get('/api/auth/csrf');
    await mod
      .post('/api/auth/login')
      .set('X-CSRF-Token', mCsrf.body.csrfToken)
      .send({ email: 'mod.safety@campus.edu', password: 'FindoraMod2026!' });
    const modMetrics = await mod.get('/api/moderation/pilot-metrics');
    expect(modMetrics.status).toBe(200);
    expect(modMetrics.body.lostReports).toBe(0); // Excludes RPT-DEMO-* items cleanly
    expect(modMetrics.body.registeredUsers).toBe(0); // Excludes USR-DEMO-* users cleanly
  });
});
