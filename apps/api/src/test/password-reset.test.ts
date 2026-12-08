import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, runMigrations } from '../db/database.js';
import type { DatabaseSync } from 'node:sqlite';
import { defaultLogger } from '../logging/logger.js';
import { hashPassword, sha256Hex, verifyPassword } from '../security/crypto.js';

const TEST_EMAIL = 'reset-test@campus.example';
const OLD_PASSWORD = 'OldPassword123!';
const NEW_PASSWORD = 'NewPassword456!';

let tempDir: string | undefined;
let db: DatabaseSync | undefined;

function createEnvironment(emailDeliveryEnabled = true) {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'findora-password-reset-'));
  const dbPath = path.join(tempDir, 'test.sqlite');
  const config = loadConfig({
    nodeEnv: 'test',
    databasePath: dbPath,
    uploadStorageDir: path.join(tempDir, 'uploads'),
    cookieSecure: false,
    hmacSecret: 'test-password-reset-hmac-secret',
    seedDemoData: false,
    resendApiKey: emailDeliveryEnabled ? 're_test_key' : null,
    emailFrom: emailDeliveryEnabled ? 'Findora Test <reset@example.test>' : null,
    appBaseUrl: emailDeliveryEnabled ? 'http://localhost:5173' : null,
  });

  db = openDatabase(dbPath);
  runMigrations(db);
  db.prepare(
    `INSERT INTO users (id, email, password_hash, full_name, role, campus_id)
     VALUES (?, ?, ?, ?, 'student', ?)`,
  ).run('USR-RESET-TEST', TEST_EMAIL, hashPassword(OLD_PASSWORD), 'Reset Test', 'TEST-001');

  return { app: createApp(db, config), db };
}

function stubEmailProvider(status = 200) {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => {
    return new Response(null, { status });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function getCsrf(agent: request.Agent): Promise<string> {
  const response = await agent.get('/api/auth/csrf');
  expect(response.status).toBe(200);
  return response.body.csrfToken as string;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  db?.close();
  db = undefined;
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  tempDir = undefined;
});

describe('password reset', () => {
  it('requires complete email settings and an HTTPS frontend origin in production', () => {
    expect(() =>
      loadConfig({
        nodeEnv: 'test',
        resendApiKey: 're_test_key',
        emailFrom: null,
        appBaseUrl: null,
      }),
    ).toThrow('EMAIL_CONFIG_ERROR');

    expect(() =>
      loadConfig({
        nodeEnv: 'production',
        seedDemoData: false,
        hmacSecret: 'production-hmac-secret-that-is-long-enough',
        corsOrigins: ['https://app.example.test'],
        resendApiKey: 're_test_key',
        emailFrom: 'Findora <reset@example.test>',
        appBaseUrl: 'http://app.example.test',
      }),
    ).toThrow('EMAIL_CONFIG_ERROR');

    const config = loadConfig({
      nodeEnv: 'production',
      seedDemoData: false,
      hmacSecret: 'production-hmac-secret-that-is-long-enough',
      corsOrigins: ['https://app.example.test'],
      resendApiKey: 're_test_key',
      emailFrom: 'Findora <reset@example.test>',
      appBaseUrl: 'https://app.example.test/',
    });
    expect(config.appBaseUrl).toBe('https://app.example.test');
  });

  it('emails a hashed, expiring token and atomically resets the password once', async () => {
    const fetchMock = stubEmailProvider();
    const env = createEnvironment();
    const agent = request.agent(env.app);
    const preAuthCsrf = await getCsrf(agent);
    const login = await agent
      .post('/api/auth/login')
      .set('X-CSRF-Token', preAuthCsrf)
      .send({ email: TEST_EMAIL, password: OLD_PASSWORD });
    expect(login.status).toBe(200);

    const requestedAt = Date.now();
    const resetResponse = await agent
      .post('/api/auth/password-reset/request')
      .set('X-CSRF-Token', login.body.csrfToken)
      .send({ email: TEST_EMAIL });

    expect(resetResponse.status).toBe(202);
    expect(resetResponse.body.message).toContain('does not confirm account existence');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const providerPayload = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as {
      text: string;
      html: string;
    };
    const resetLink = providerPayload.text.match(/https?:\/\/\S+/)?.[0];
    expect(resetLink).toBeTruthy();
    const resetUrl = new URL(resetLink!);
    const token = new URLSearchParams(resetUrl.hash.slice(1)).get('resetToken');
    expect(token).toMatch(/^[a-f0-9]{64}$/i);
    expect(resetUrl.hash).toContain('resetToken=');
    expect(providerPayload.html).toContain('Reset your password');
    expect(JSON.stringify(resetResponse.body)).not.toContain(token);

    const stored = env.db
      .prepare(
        'SELECT token_hash, expires_at, used_at FROM password_reset_tokens WHERE user_id = ?',
      )
      .get('USR-RESET-TEST') as {
      token_hash: string;
      expires_at: string;
      used_at: string | null;
    };
    expect(stored.token_hash).toBe(sha256Hex(token!));
    expect(stored.token_hash).not.toBe(token);
    expect(Date.parse(stored.expires_at)).toBeGreaterThan(requestedAt + 14 * 60_000);
    expect(Date.parse(stored.expires_at)).toBeLessThan(requestedAt + 16 * 60_000);
    expect(stored.used_at).toBeNull();

    const confirmed = await agent
      .post('/api/auth/password-reset/confirm')
      .set('X-CSRF-Token', login.body.csrfToken)
      .send({ token, newPassword: NEW_PASSWORD });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body).toEqual({ ok: true });

    const updatedUser = env.db
      .prepare('SELECT password_hash FROM users WHERE id = ?')
      .get('USR-RESET-TEST') as { password_hash: string };
    expect(verifyPassword(NEW_PASSWORD, updatedUser.password_hash)).toBe(true);
    expect(verifyPassword(OLD_PASSWORD, updatedUser.password_hash)).toBe(false);
    expect(
      (
        env.db
          .prepare('SELECT used_at FROM password_reset_tokens WHERE token_hash = ?')
          .get(sha256Hex(token!)) as { used_at: string | null }
      ).used_at,
    ).not.toBeNull();
    expect((await agent.get('/api/auth/me')).status).toBe(401);

    const anotherAgent = request.agent(env.app);
    const anotherCsrf = await getCsrf(anotherAgent);
    const reused = await anotherAgent
      .post('/api/auth/password-reset/confirm')
      .set('X-CSRF-Token', anotherCsrf)
      .send({ token, newPassword: 'AnotherPassword789!' });
    expect(reused.status).toBe(400);
    expect(reused.body.error.code).toBe('INVALID_RESET_TOKEN');
  });

  it('rejects expired and unknown tokens without changing the password', async () => {
    stubEmailProvider();
    const env = createEnvironment();
    const expiredToken = 'b'.repeat(64);
    env.db
      .prepare(
        `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(
        'RST-EXPIRED-TEST',
        'USR-RESET-TEST',
        sha256Hex(expiredToken),
        new Date(Date.now() - 60_000).toISOString(),
      );

    const agent = request.agent(env.app);
    const csrf = await getCsrf(agent);
    for (const token of [expiredToken, 'c'.repeat(64)]) {
      const response = await agent
        .post('/api/auth/password-reset/confirm')
        .set('X-CSRF-Token', csrf)
        .send({ token, newPassword: NEW_PASSWORD });
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('INVALID_RESET_TOKEN');
    }

    const user = env.db
      .prepare('SELECT password_hash FROM users WHERE id = ?')
      .get('USR-RESET-TEST') as { password_hash: string };
    expect(verifyPassword(OLD_PASSWORD, user.password_hash)).toBe(true);
  });

  it('rate limits reset requests and confirmation attempts independently', async () => {
    stubEmailProvider();
    const env = createEnvironment();
    const agent = request.agent(env.app);
    const csrf = await getCsrf(agent);
    const requestStatuses: number[] = [];

    for (let attempt = 0; attempt < 6; attempt += 1) {
      const response = await agent
        .post('/api/auth/password-reset/request')
        .set('X-CSRF-Token', csrf)
        .send({ email: `unknown-${attempt}@campus.example` });
      requestStatuses.push(response.status);
    }
    expect(requestStatuses).toEqual([202, 202, 202, 202, 202, 429]);

    const confirmationStatuses: number[] = [];
    for (let attempt = 0; attempt < 11; attempt += 1) {
      const response = await agent
        .post('/api/auth/password-reset/confirm')
        .set('X-CSRF-Token', csrf)
        .send({ token: 'd'.repeat(64), newPassword: NEW_PASSWORD });
      confirmationStatuses.push(response.status);
    }
    expect(confirmationStatuses.slice(0, 10)).toEqual(Array(10).fill(400));
    expect(confirmationStatuses[10]).toBe(429);
  });

  it('returns an enumeration-safe response and invalidates the token when delivery fails', async () => {
    const fetchMock = stubEmailProvider(503);
    const env = createEnvironment();
    const loggerSpy = vi.spyOn(defaultLogger, 'error');
    const agent = request.agent(env.app);
    const csrf = await getCsrf(agent);

    const knownAccountResponse = await agent
      .post('/api/auth/password-reset/request')
      .set('X-CSRF-Token', csrf)
      .send({ email: TEST_EMAIL });
    const unknownAccountResponse = await agent
      .post('/api/auth/password-reset/request')
      .set('X-CSRF-Token', csrf)
      .send({ email: 'unknown@campus.example' });

    expect(knownAccountResponse.status).toBe(202);
    expect(unknownAccountResponse.status).toBe(202);
    expect(knownAccountResponse.body).toEqual(unknownAccountResponse.body);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as { text: string };
    const resetLink = payload.text.match(/https?:\/\/\S+/)?.[0];
    const token = new URLSearchParams(new URL(resetLink!).hash.slice(1)).get('resetToken');
    const tokenRow = env.db
      .prepare('SELECT used_at FROM password_reset_tokens WHERE token_hash = ?')
      .get(sha256Hex(token!)) as { used_at: string | null };
    expect(tokenRow.used_at).not.toBeNull();
    expect(JSON.stringify(loggerSpy.mock.calls)).not.toContain(TEST_EMAIL);
    expect(JSON.stringify(loggerSpy.mock.calls)).not.toContain(token);
  });

  it('reports unavailable delivery safely when email is not configured', async () => {
    const fetchMock = stubEmailProvider();
    const env = createEnvironment(false);
    const agent = request.agent(env.app);
    const csrf = await getCsrf(agent);

    const response = await agent
      .post('/api/auth/password-reset/request')
      .set('X-CSRF-Token', csrf)
      .send({ email: TEST_EMAIL });

    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('PASSWORD_RESET_UNAVAILABLE');
    expect(response.body.error.message).toContain('contact support');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(
      (env.db.prepare('SELECT COUNT(*) AS count FROM password_reset_tokens').get() as { count: number })
        .count,
    ).toBe(0);
  });
});
