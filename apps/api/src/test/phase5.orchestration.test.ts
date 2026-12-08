import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { openDatabase, runMigrations } from '../db/database.js';
import { seedDemoDatabase } from '../db/seed.js';
import { createApp } from '../app.js';
import { optionalGeminiDescriptionEnrichment } from '../ai/aiProvider.js';
import { getInvestigationDetail } from '../ai/investigationService.js';
import {
  InvalidStateTransitionError,
  VALID_STATE_TRANSITIONS,
  assertValidStateTransition,
  canTransitionState,
} from '../orchestration/stateMachine.js';
import {
  InvestigationOrchestrator,
  ORCHESTRATION_STAGES,
  PermanentOrchestrationError,
  TransientOrchestrationError,
} from '../orchestration/orchestrator.js';

const tempDirs: string[] = [];
const openDbs: Array<ReturnType<typeof openDatabase>> = [];

function createTestEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'findora-phase5-'));
  tempDirs.push(dir);
  const dbPath = path.join(dir, 'test.sqlite');
  const uploadDir = path.join(dir, 'uploads');
  fs.mkdirSync(uploadDir, { recursive: true });

  const config = loadConfig({
    databasePath: dbPath,
    uploadStorageDir: uploadDir,
    cookieSecure: false,
    hmacSecret: 'phase5-test-hmac-secret',
  });

  const db = openDatabase(dbPath);
  openDbs.push(db);
  const mig = runMigrations(db);
  seedDemoDatabase(db, config);
  return { dir, db, config, migrationVersion: mig.currentVersion };
}

async function getCsrf(agent: request.Agent) {
  const res = await agent.get('/api/auth/csrf');
  expect(res.status).toBe(200);
  return res.body.csrfToken as string;
}

afterEach(() => {
  while (openDbs.length > 0) {
    const db = openDbs.pop();
    try {
      db?.close();
    } catch {
      // already closed
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Phase 5 Investigation Orchestration & Reliability', () => {
  it('locks legacy unreviewed handovers during the v5 migration without losing history', () => {
    const db = openDatabase(':memory:');
    db.exec(`
      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        filename TEXT NOT NULL UNIQUE,
        applied_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);
    const migrationsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../db/migrations');
    const priorMigrations = fs
      .readdirSync(migrationsDir)
      .filter((name) => /^\d+_.*\.sql$/.test(name) && Number(name.split('_')[0]) <= 4)
      .sort();
    for (const filename of priorMigrations) {
      const version = Number(filename.split('_')[0]);
      const sql = fs.readFileSync(path.join(migrationsDir, filename), 'utf8');
      const disableFk = sql.includes('-- pragma:disable-fk');
      if (disableFk) db.exec('PRAGMA foreign_keys = OFF;');
      db.exec('BEGIN;');
      try {
        db.exec(sql);
        db.prepare('INSERT INTO schema_migrations (version, filename) VALUES (?, ?)').run(
          version,
          filename,
        );
        db.exec('COMMIT;');
      } catch (error) {
        db.exec('ROLLBACK;');
        throw error;
      } finally {
        if (disableFk) db.exec('PRAGMA foreign_keys = ON;');
      }
    }

    db.prepare(
      `INSERT INTO users (id, email, password_hash, full_name, role, campus_id)
       VALUES (?, ?, 'hash', ?, ?, ?)`,
    ).run('legacy-owner', 'owner@example.test', 'Owner', 'student', 'O-1');
    db.prepare(
      `INSERT INTO users (id, email, password_hash, full_name, role, campus_id)
       VALUES (?, ?, 'hash', ?, ?, ?)`,
    ).run('legacy-finder', 'finder@example.test', 'Finder', 'student', 'F-1');
    db.prepare(
      `INSERT INTO users (id, email, password_hash, full_name, role, campus_id)
       VALUES (?, ?, 'hash', ?, ?, ?)`,
    ).run('legacy-moderator', 'moderator@example.test', 'Moderator', 'moderator', 'M-1');

    const insertReport = db.prepare(
      `INSERT INTO reports (
        id, reporter_id, report_type, title, category, description, color,
        event_at, campus_zone_id, location_detail_redacted
      ) VALUES (?, ?, ?, ?, 'other', 'legacy fixture', 'gray', datetime('now'), 'zone', 'private')`,
    );
    insertReport.run('legacy-lost', 'legacy-owner', 'lost', 'Legacy Item');
    insertReport.run('legacy-found', 'legacy-finder', 'found', 'Legacy Item');

    const insertSession = db.prepare(
      `INSERT INTO verification_sessions (
        id, lost_report_id, found_report_id, claimant_id, item_title, status,
        attempt_count, reviewed_by_id, review_notes, reviewed_at
      ) VALUES (?, 'legacy-lost', 'legacy-found', 'legacy-owner', 'Legacy Item', 'verified', ?, ?, ?, ?)`,
    );
    insertSession.run('legacy-auto-verified', 1, null, null, null);
    insertSession.run(
      'legacy-unsubstantiated-approval',
      0,
      'legacy-moderator',
      'Previously approved without a matched attempt.',
      new Date().toISOString(),
    );
    insertSession.run('legacy-completed-history', 0, null, null, null);
    db.prepare(
      `INSERT INTO verification_attempts (id, session_id, attempt_number, passed, evaluator_notes)
       VALUES ('legacy-passing-attempt', 'legacy-auto-verified', 1, 1, 'Evidence matched.')`,
    ).run();

    const insertHandover = db.prepare(
      `INSERT INTO handovers (
        id, verification_session_id, owner_id, finder_id, item_title,
        campus_safe_spot, scheduled_window, status,
        owner_confirmed, finder_confirmed, contact_consent_owner, contact_consent_finder
      ) VALUES (?, ?, 'legacy-owner', 'legacy-finder', 'Legacy Item', 'Library desk', 'Today', ?, 1, 1, 1, 1)`,
    );
    insertHandover.run('legacy-active-handover', 'legacy-auto-verified', 'scheduled');
    insertHandover.run('legacy-unsubstantiated-handover', 'legacy-unsubstantiated-approval', 'requested');
    insertHandover.run('legacy-completed-handover', 'legacy-completed-history', 'completed');

    const migration = runMigrations(db);
    expect(migration.currentVersion).toBe(5);
    const statuses = db
      .prepare('SELECT id, status FROM verification_sessions ORDER BY id')
      .all() as Array<{ id: string; status: string }>;
    expect(statuses).toEqual([
      { id: 'legacy-auto-verified', status: 'pending_review' },
      { id: 'legacy-completed-history', status: 'verified' },
      { id: 'legacy-unsubstantiated-approval', status: 'escalated' },
    ]);

    const handovers = db
      .prepare(
        `SELECT id, status, owner_confirmed, finder_confirmed,
                contact_consent_owner, contact_consent_finder
         FROM handovers ORDER BY id`,
      )
      .all() as Array<{
      id: string;
      status: string;
      owner_confirmed: number;
      finder_confirmed: number;
      contact_consent_owner: number;
      contact_consent_finder: number;
    }>;
    expect(handovers[0]).toMatchObject({
      id: 'legacy-active-handover',
      status: 'awaiting_verification',
      owner_confirmed: 0,
      finder_confirmed: 0,
      contact_consent_owner: 0,
      contact_consent_finder: 0,
    });
    expect(handovers[1]).toMatchObject({ id: 'legacy-completed-handover', status: 'completed' });
    expect(handovers[2]).toMatchObject({
      id: 'legacy-unsubstantiated-handover',
      status: 'awaiting_verification',
    });
    expect(db.prepare('PRAGMA foreign_key_check').all()).toHaveLength(0);
    db.close();
  });

  it('enforces explicit state transitions and rejects invalid transitions', () => {
    expect(VALID_STATE_TRANSITIONS.queued).toContain('validating');
    expect(VALID_STATE_TRANSITIONS.failed).toEqual(['queued']);
    expect(canTransitionState('completed', 'failed')).toBe(false);
    expect(canTransitionState('queued', 'completed')).toBe(false);
    expect(canTransitionState('validating', 'analyzing')).toBe(true);

    expect(() => assertValidStateTransition('completed', 'analyzing')).toThrow(
      InvalidStateTransitionError,
    );
    expect(() => assertValidStateTransition('cancelled', 'queued')).toThrow(
      InvalidStateTransitionError,
    );
  });

  it('upgrades existing databases safely to v5 and preserves seeded data', () => {
    const { db, migrationVersion } = createTestEnv();
    expect(migrationVersion).toBe(5);

    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as Array<{ name: string }>;
    const tableNames = tables.map((t) => t.name);
    expect(tableNames).toContain('investigation_runs');
    expect(tableNames).toContain('investigation_stages');
    expect(tableNames).toContain('investigation_retry_attempts');
    expect(tableNames).toContain('handover_events');

    const rerun = runMigrations(db);
    expect(rerun.applied).toHaveLength(0);
    expect(rerun.currentVersion).toBe(5);
    db.close();
  });

  it('executes all 10 stages cleanly to completed state and records idempotency hits', async () => {
    const { db, config } = createTestEnv();
    const orchestrator = new InvestigationOrchestrator(db, config);

    const first = await orchestrator.startInvestigation({
      reportId: 'RPT-DEMO-L419',
      idempotencyKey: 'idem-l419-001',
      awaitCompletion: true,
    });
    expect(first.deduplicated).toBe(false);
    expect(first.state).toBe('completed');

    const detail = getInvestigationDetail(db, first.investigationId);
    expect(detail).not.toBeNull();
    expect(detail?.state).toBe('completed');
    expect(detail?.currentStage).toBe('investigation_completion');
    expect(detail?.stages.map((s) => s.stageKey)).toEqual(
      ORCHESTRATION_STAGES.map((s) => s.key),
    );
    expect(detail?.stages.every((s) => s.status === 'completed' || s.status === 'skipped')).toBe(
      true,
    );

    const second = await orchestrator.startInvestigation({
      reportId: 'RPT-DEMO-L419',
      idempotencyKey: 'idem-l419-001',
      awaitCompletion: true,
    });
    expect(second.deduplicated).toBe(true);
    expect(second.investigationId).toBe(first.investigationId);

    db.close();
  });

  it('tolerates non-critical partial stage failures via completed_with_warnings', async () => {
    const { db, config } = createTestEnv();

    // Create a report whose only image is a WebP buffer unsupported by jimp pixel decoding
    const webpPath = path.join(config.uploadStorageDir, 'corrupt-or-webp.webp');
    fs.writeFileSync(webpPath, Buffer.from('RIFF\x1a\x00\x00\x00WEBPVP8 \x0e\x00\x00\x00', 'binary'));

    db.prepare(
      `INSERT INTO reports (
        id, reporter_id, report_type, title, category, description, color, brand,
        distinguishing_features_json, event_at, campus_zone_id, location_detail_redacted, status, is_demo
      ) VALUES (?, 'USR-DEMO-STUDENT', 'lost', ?, 'electronics', ?, 'Matte Black', 'Sony', ?, '2026-12-08T14:00:00+05:30', 'eng-quad', 'Engineering Quad', 'active', 1)`,
    ).run(
      'RPT-WARN-WEBP',
      'Sony WH-1000XM5 Headphones (WebP photo)',
      'Matte black Sony noise cancelling headphones with silver compass sticker.',
      JSON.stringify(['Silver compass sticker']),
    );

    db.prepare(
      `INSERT INTO report_images (id, report_id, uploader_id, storage_key, mime_type, size_bytes, sha256, is_private_evidence)
       VALUES (?, 'RPT-WARN-WEBP', 'USR-DEMO-STUDENT', ?, 'image/webp', 24, 'deadbeef', 0)`,
    ).run('IMG-WEBP-01', 'corrupt-or-webp.webp');

    const orchestrator = new InvestigationOrchestrator(db, config);
    const started = await orchestrator.startInvestigation({
      reportId: 'RPT-WARN-WEBP',
      awaitCompletion: true,
    });

    expect(started.state).toBe('completed_with_warnings');
    const detail = getInvestigationDetail(db, started.investigationId);
    expect(detail?.warnings.length).toBeGreaterThanOrEqual(1);
    const visualStage = detail?.stages.find((s) => s.stageKey === 'visual_analysis');
    expect(visualStage?.status).toBe('warning');
    expect(detail?.candidateMatches.length).toBeGreaterThanOrEqual(1);

    db.close();
  });

  it('retries transient stage failures with bounded backoff, preserves completed prior stages, and supports manual retry resume', async () => {
    const { db, config } = createTestEnv();
    let candidateHookCalls = 0;
    let failAllAttempts = false;

    const executedStages: string[] = [];
    const orchestrator = new InvestigationOrchestrator(db, config, {
      maxRetries: 2,
      baseRetryDelayMs: 10,
      maxRetryDelayMs: 30,
      beforeStageHook: async ({ stageKey, attempt }) => {
        executedStages.push(`${stageKey}:${attempt}`);
        if (stageKey === 'candidate_retrieval') {
          candidateHookCalls += 1;
          if (failAllAttempts || attempt === 1) {
            throw new TransientOrchestrationError('DB_TRANSIENT', 'Temporary candidate store lock');
          }
        }
      },
    });

    const recovered = await orchestrator.startInvestigation({
      reportId: 'RPT-DEMO-L419',
      awaitCompletion: true,
    });
    expect(recovered.state).toBe('completed');
    const detail = getInvestigationDetail(db, recovered.investigationId);
    expect(detail?.retryCount).toBe(1);
    expect(detail?.retryHistory).toHaveLength(1);
    expect(detail?.retryHistory[0]?.stageKey).toBe('candidate_retrieval');
    expect(candidateHookCalls).toBe(2);

    executedStages.length = 0;
    failAllAttempts = true;
    const failedRun = await orchestrator.startInvestigation({
      reportId: 'RPT-DEMO-L419',
      awaitCompletion: true,
    });
    expect(failedRun.state).toBe('failed');
    const failedDetail = getInvestigationDetail(db, failedRun.investigationId);
    expect(failedDetail?.errorCode).toBe('DB_TRANSIENT');
    expect(
      failedDetail?.stages.find((s) => s.stageKey === 'description_analysis')?.status,
    ).toBe('completed');

    failAllAttempts = false;
    executedStages.length = 0;
    const resumed = await orchestrator.retryInvestigation(failedRun.investigationId, true);
    expect(resumed.state).toBe('completed');
    expect(executedStages.some((e) => e.startsWith('visual_analysis'))).toBe(false);
    expect(executedStages.some((e) => e.startsWith('description_analysis'))).toBe(false);
    expect(executedStages.some((e) => e.startsWith('candidate_retrieval'))).toBe(true);

    db.close();
  });

  it('fails immediately without retries on PermanentOrchestrationError and enforces stage timeouts', async () => {
    const { db, config } = createTestEnv();

    const permOrch = new InvestigationOrchestrator(db, config, {
      maxRetries: 2,
      beforeStageHook: async ({ stageKey }) => {
        if (stageKey === 'description_analysis') {
          throw new PermanentOrchestrationError(
            'INVALID_REPORT_INPUT',
            'Malformed subject metadata.',
          );
        }
      },
    });
    const permRes = await permOrch.startInvestigation({
      reportId: 'RPT-DEMO-L419',
      awaitCompletion: true,
    });
    expect(permRes.state).toBe('failed');
    const permDetail = getInvestigationDetail(db, permRes.investigationId);
    expect(permDetail?.retryCount).toBe(0);
    expect(permDetail?.errorCode).toBe('INVALID_REPORT_INPUT');

    const timeoutOrch = new InvestigationOrchestrator(db, config, {
      maxRetries: 0,
      stageTimeoutMs: 35,
      beforeStageHook: async ({ stageKey, signal }) => {
        if (stageKey === 'context_analysis') {
          await new Promise<void>((resolve) => {
            const t = setTimeout(resolve, 250);
            signal.addEventListener(
              'abort',
              () => {
                clearTimeout(t);
                resolve();
              },
              { once: true },
            );
          });
        }
      },
    });
    const toRes = await timeoutOrch.startInvestigation({
      reportId: 'RPT-DEMO-L419',
      awaitCompletion: true,
    });
    expect(toRes.state).toBe('failed');
    const toDetail = getInvestigationDetail(db, toRes.investigationId);
    expect(toDetail?.errorCode).toBe('STAGE_TIMEOUT');

    db.close();
  });

  it('supports active cancellation, bounded concurrency, and startup crash recovery', async () => {
    const { db, config } = createTestEnv();

    let maxObservedConcurrent = 0;
    let currentHookActive = 0;
    const concOrch = new InvestigationOrchestrator(db, config, {
      maxConcurrent: 1,
      beforeStageHook: async ({ stageKey }) => {
        if (stageKey === 'match_ranking') {
          currentHookActive += 1;
          maxObservedConcurrent = Math.max(maxObservedConcurrent, currentHookActive);
          await new Promise((r) => setTimeout(r, 40));
          currentHookActive -= 1;
        }
      },
    });

    const [a, b] = await Promise.all([
      concOrch.startInvestigation({ reportId: 'RPT-DEMO-L419', awaitCompletion: true }),
      concOrch.startInvestigation({ reportId: 'RPT-DEMO-L414', awaitCompletion: true }),
    ]);
    expect(maxObservedConcurrent).toBe(1);
    expect(a.state).toBe('completed');
    expect(b.state).toBe('completed');

    const cancelOrch = new InvestigationOrchestrator(db, config, {
      beforeStageHook: async ({ stageKey, signal }) => {
        if (stageKey === 'context_analysis') {
          await new Promise<void>((resolve) => {
            const t = setTimeout(resolve, 400);
            signal.addEventListener(
              'abort',
              () => {
                clearTimeout(t);
                resolve();
              },
              { once: true },
            );
          });
        }
      },
    });
    const active = await cancelOrch.startInvestigation({
      reportId: 'RPT-DEMO-L419',
      awaitCompletion: false,
    });
    await new Promise((r) => setTimeout(r, 35));
    const cancelled = cancelOrch.cancelInvestigation(active.investigationId);
    expect(cancelled.state).toBe('cancelled');
    await new Promise((r) => setTimeout(r, 40));

    const stuckId = 'INV-CRASH-REC';
    db.prepare(
      `INSERT INTO investigation_runs (
        id, subject_report_id, lost_report_id, idempotency_key, state, current_stage, processing_mode, summary, started_at
      ) VALUES (?, 'RPT-DEMO-L419', 'RPT-DEMO-L419', 'crash-key-1', 'analyzing', 'context_analysis', 'deterministic-local', 'Crashed run', datetime('now'))`,
    ).run(stuckId);
    for (const st of ORCHESTRATION_STAGES) {
      const status = st.order <= 4 ? 'completed' : st.order === 5 ? 'running' : 'pending';
      db.prepare(
        `INSERT INTO investigation_stages (id, investigation_id, stage_order, stage_key, stage_name, status, summary, output_json)
         VALUES (?, ?, ?, ?, ?, ?, 'recovered stage', '{}')`,
      ).run(`STG-REC-${st.order}`, stuckId, st.order, st.key, st.name, status);
    }

    const recoveryOrch = new InvestigationOrchestrator(db, config);
    const recoveryRes = await recoveryOrch.recoverInterruptedInvestigations();
    expect(recoveryRes.recoveredIds).toContain(stuckId);
    expect(getInvestigationDetail(db, stuckId)?.state).toBe('completed');

    db.close();
  });

  it('handles optional Gemini enrichment cleanly across missing key, valid JSON, malformed JSON, 503 retries, and timeout', async () => {
    const noKey = await optionalGeminiDescriptionEnrichment(
      'Sony WH-1000XM5 matte black ANC headphones with silver compass sticker',
      { apiKey: '' },
    );
    expect(noKey.mode).toBe('deterministic-local');
    expect(noKey.attempts).toBe(0);

    const valid = await optionalGeminiDescriptionEnrichment(
      'Sony WH-1000XM5 matte black ANC headphones with compass sticker',
      {
        apiKey: 'fake-key-for-test',
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          normalizedSummary: 'Sony matte black ANC headphones with silver compass sticker',
                          suggestedMarks: ['compass sticker', 'silver finish'],
                        }),
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      },
    );
    expect(valid.mode).toBe('gemini-hybrid');
    expect(valid.enrichment?.suggestedMarks).toEqual(['compass sticker', 'silver finish']);
    expect(valid.attempts).toBe(1);

    const malformed = await optionalGeminiDescriptionEnrichment(
      'Black headphones',
      {
        apiKey: 'fake-key-for-test',
        maxRetries: 0,
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: '{not-valid-json' }] } }],
            }),
            { status: 200 },
          ),
      },
    );
    expect(malformed.mode).toBe('deterministic-local');
    expect(malformed.fallbackReason).toBe('MALFORMED_JSON');
    expect(malformed.note).toMatch(/malformed JSON/i);

    const invalidSchema = await optionalGeminiDescriptionEnrichment(
      'Black headphones',
      {
        apiKey: 'fake-key-for-test',
        maxRetries: 0,
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [{ text: JSON.stringify({ wrongField: true }) }],
                  },
                },
              ],
            }),
            { status: 200 },
          ),
      },
    );
    expect(invalidSchema.mode).toBe('deterministic-local');
    expect(invalidSchema.fallbackReason).toBe('SCHEMA_VALIDATION_FAILED');

    let fetchAttempts = 0;
    const retried503 = await optionalGeminiDescriptionEnrichment(
      'Black headphones',
      {
        apiKey: 'fake-key-for-test',
        maxRetries: 1,
        baseDelayMs: 5,
        fetchImpl: async () => {
          fetchAttempts += 1;
          return new Response('Upstream unavailable', { status: 503 });
        },
      },
    );
    expect(fetchAttempts).toBe(2);
    expect(retried503.mode).toBe('deterministic-local');
    expect(retried503.fallbackReason).toBe('HTTP_503');

    const timedOut = await optionalGeminiDescriptionEnrichment(
      'Black headphones',
      {
        apiKey: 'fake-key-for-test',
        maxRetries: 0,
        timeoutMs: 25,
        fetchImpl: (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener(
              'abort',
              () => reject(new Error('Aborted')),
              { once: true },
            );
          }),
      },
    );
    expect(timedOut.mode).toBe('deterministic-local');
    expect(timedOut.fallbackReason).toBe('PROVIDER_TIMEOUT');
  });

  it('enforces authentication, ownership, idempotency, retry, cancel, and 409 conflicts on orchestration HTTP routes', async () => {
    const { db, config, migrationVersion } = createTestEnv();
    const orchestrator = new InvestigationOrchestrator(db, config);
    const app = createApp(db, config, migrationVersion, orchestrator);

    const anonAgent = request.agent(app);
    const anonCsrf = await getCsrf(anonAgent);
    const unauthPost = await anonAgent
      .post('/api/investigations')
      .set('X-CSRF-Token', anonCsrf)
      .send({ reportId: 'RPT-DEMO-L419' });
    expect(unauthPost.status).toBe(401);

    const studentAgent = request.agent(app);
    const stuCsrf = await getCsrf(studentAgent);
    const loginStu = await studentAgent
      .post('/api/auth/login')
      .set('X-CSRF-Token', stuCsrf)
      .send({ email: 'maya.chen@campus.edu', password: 'FindoraStudent2026!' });
    expect(loginStu.status).toBe(200);
    const stuCsrfAuthed = await getCsrf(studentAgent);

    const start1 = await studentAgent
      .post('/api/investigations')
      .set('X-CSRF-Token', stuCsrfAuthed)
      .send({ reportId: 'RPT-DEMO-L419', idempotencyKey: 'http-idem-1' });
    expect(start1.status).toBe(201);
    expect(start1.body.state).toBe('completed');
    expect(start1.body.deduplicated).toBe(false);

    const start2 = await studentAgent
      .post('/api/investigations')
      .set('X-CSRF-Token', stuCsrfAuthed)
      .send({ reportId: 'RPT-DEMO-L419', idempotencyKey: 'http-idem-1' });
    expect(start2.status).toBe(200);
    expect(start2.body.deduplicated).toBe(true);
    expect(start2.body.id).toBe(start1.body.id);

    const stagesRes = await studentAgent.get(`/api/investigations/${start1.body.id}/stages`);
    expect(stagesRes.status).toBe(200);
    expect(stagesRes.body.stages).toHaveLength(10);

    const resultsRes = await studentAgent.get(`/api/investigations/${start1.body.id}/results`);
    expect(resultsRes.status).toBe(200);
    expect(resultsRes.body.state).toBe('completed');

    const badRetry = await studentAgent
      .post(`/api/investigations/${start1.body.id}/retry`)
      .set('X-CSRF-Token', stuCsrfAuthed)
      .send({});
    expect(badRetry.status).toBe(409);

    const badCancel = await studentAgent
      .post(`/api/investigations/${start1.body.id}/cancel`)
      .set('X-CSRF-Token', stuCsrfAuthed)
      .send({});
    expect(badCancel.status).toBe(409);

    const finderAgent = request.agent(app);
    const fndCsrf = await getCsrf(finderAgent);
    await finderAgent
      .post('/api/auth/login')
      .set('X-CSRF-Token', fndCsrf)
      .send({ email: 'jordan.patel@campus.edu', password: 'FindoraFinder2026!' });
    const fndCsrfAuthed = await getCsrf(finderAgent);
    const forbidden = await finderAgent
      .post('/api/investigations')
      .set('X-CSRF-Token', fndCsrfAuthed)
      .send({ reportId: 'RPT-DEMO-L419' });
    expect(forbidden.status).toBe(403);

    db.close();
  });
});
