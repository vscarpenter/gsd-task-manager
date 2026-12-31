import { execFileSync, spawn, type ChildProcessByStdio } from 'node:child_process';
import type { Readable } from 'node:stream';
import { createServer } from 'node:net';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { EventSource } from 'eventsource';
import PocketBase from 'pocketbase';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  deriveVaultAuthProof,
  encodeBase64Url,
  encryptTaskPayload,
  decryptTaskPayload,
} from '../../e2ee/crypto.js';
import {
  buildKeyFilePayloadFromDek,
  resetMcpE2eeCache,
  writeMcpKeyFile,
  type McpVaultRecord,
} from '../../e2ee/vault.js';
import { clearPocketBase } from '../../pocketbase-client.js';
import { resetTaskCache } from '../../cache.js';
import { listTasks } from '../../tools/list-tasks.js';
import { getSyncStatus, getTaskStats } from '../../tools/sync-status.js';
import { createTask, deleteTask, updateTask } from '../../write-ops/task-operations.js';
import type { GsdConfig } from '../../types.js';

type PipedProcess = ChildProcessByStdio<null, Readable, Readable>;

const POCKETBASE_BIN = process.env.POCKETBASE_BIN;
const describeSystem = POCKETBASE_BIN ? describe : describe.skip;
const REPO_ROOT = resolve(import.meta.dirname, '../../../../..');
const ADMIN_EMAIL = 'e2ee-admin@example.test';
const ADMIN_PASSWORD = 'local-system-admin-1234';
const USER_PASSWORD = 'local-user-password-1234';

Object.defineProperty(globalThis, 'EventSource', {
  configurable: true,
  value: EventSource,
});

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function availablePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('Could not allocate local port'));
        return;
      }
      server.close((err) => (err ? reject(err) : resolvePort(address.port)));
    });
  });
}

async function waitForHealth(baseUrl: string, proc: PipedProcess): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) {
      throw new Error(`PocketBase exited early with code ${proc.exitCode}`);
    }
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {
      // Not listening yet.
    }
    await delay(100);
  }
  throw new Error('PocketBase did not become healthy within 15s');
}

function b64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url');
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function makeCiphertext(secretMarker: string): string {
  // Valid envelope shape: 0x01 || 16B salt || 12B iv || 256B bucket || 16B tag = 301B (402 base64url chars)
  const raw = Buffer.alloc(301, 0x42);
  raw[0] = 0x01;
  Buffer.from(sha256Hex(secretMarker), 'hex').copy(raw, 29);
  return b64url(raw);
}

function buildFreshMigrationsDir(tempRoot: string): string {
  const dest = join(tempRoot, 'migrations');
  mkdirSync(dest, { recursive: true });
  const shipped = join(REPO_ROOT, 'docker/pb_migrations');
  const fresh = join(REPO_ROOT, 'docker/pb_fresh_migrations');
  for (const file of readdirSync(shipped)) {
    if (file.endsWith('.js')) copyFileSync(join(shipped, file), join(dest, file));
  }
  for (const file of readdirSync(fresh)) {
    if (file.endsWith('.js')) copyFileSync(join(fresh, file), join(dest, file));
  }
  return dest;
}

async function apiJson(
  baseUrl: string,
  method: string,
  path: string,
  token: string,
  body?: unknown,
): Promise<{ status: number; data: Record<string, unknown> }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Authorization: token,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try { data = JSON.parse(text) as Record<string, unknown>; } catch { data = { raw: text }; }
  }
  return { status: res.status, data };
}

describeSystem('PocketBase 0.40.4 live E2EE lifecycle, rotation & Docker E2EE-only', () => {
  let rootDir = '';
  let pbDataDir = '';
  let pbUrl = '';
  let pbProc: PipedProcess | null = null;
  let logs = '';

  const encKey = randomBytes(16).toString('hex'); // 32 chars

  beforeAll(async () => {
    rootDir = mkdtempSync(join(tmpdir(), 'gsd-e2ee-sys-'));
    pbDataDir = join(rootDir, 'pb_data');
    const migrationsDir = buildFreshMigrationsDir(rootDir);
    const hooksDir = join(REPO_ROOT, 'docker/pb_hooks');
    const port = await availablePort();
    pbUrl = `http://127.0.0.1:${port}`;

    const baseEnv = {
      ...process.env,
      GSD_TASKS_ENC_KEY: encKey,
      GSD_E2EE_ENROLL_ENABLED: 'true',
      GSD_E2EE_DEFAULT_NEW_ACCOUNTS_AFTER: '2099-01-01T00:00:00.000Z',
    };

    execFileSync(
      POCKETBASE_BIN!,
      ['migrate', 'up', `--dir=${pbDataDir}`, `--hooksDir=${hooksDir}`, `--migrationsDir=${migrationsDir}`, '--automigrate=false'],
      { env: baseEnv, stdio: 'pipe' },
    );

    execFileSync(
      POCKETBASE_BIN!,
      ['superuser', 'upsert', ADMIN_EMAIL, ADMIN_PASSWORD, `--dir=${pbDataDir}`, `--hooksDir=${hooksDir}`, `--migrationsDir=${migrationsDir}`, '--automigrate=false'],
      { env: baseEnv, stdio: 'pipe' },
    );

    pbProc = spawn(
      POCKETBASE_BIN!,
      ['serve', `--http=127.0.0.1:${port}`, `--dir=${pbDataDir}`, `--hooksDir=${hooksDir}`, `--migrationsDir=${migrationsDir}`, '--automigrate=false'],
      { env: baseEnv, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    pbProc.stdout.on('data', (chunk) => { logs += chunk.toString(); });
    pbProc.stderr.on('data', (chunk) => { logs += chunk.toString(); });

    await waitForHealth(pbUrl, pbProc);

    // Provision `tasks` collection via the real setup script (tests tasks + E2EE coexistence).
    execFileSync('bash', [join(REPO_ROOT, 'scripts/setup-pocketbase-collections.sh')], {
      env: { ...process.env, PB_URL: pbUrl, PB_ADMIN_EMAIL: ADMIN_EMAIL, PB_ADMIN_PASSWORD: ADMIN_PASSWORD },
      stdio: 'pipe',
    });
  }, 30_000);

  afterAll(async () => {
    if (pbProc && pbProc.exitCode === null) {
      pbProc.kill('SIGTERM');
      await delay(200);
    }
    if (rootDir) rmSync(rootDir, { recursive: true, force: true });
  });

  it('migrates Docker-encrypted plaintext tasks to E2EE with zero legacy SSE wipes, runs full DEK rotation, revokes sessions, resets vault, and deletes account', async () => {
    const adminPb = new PocketBase(pbUrl);
    await adminPb.collection('_superusers').authWithPassword(ADMIN_EMAIL, ADMIN_PASSWORD);
    const userEmail = `e2ee-${randomUUID()}@example.test`;
    const userRec = await adminPb.collection('users').create({
      email: userEmail,
      password: USER_PASSWORD,
      passwordConfirm: USER_PASSWORD,
      verified: true,
    });

    const userPb = new PocketBase(pbUrl);
    userPb.autoClearAuthStore(false);
    const authRes = await userPb.collection('users').authWithPassword(userEmail, USER_PASSWORD);
    const token1 = authRes.token;
    const userId = userRec.id;

    // 1. Create two plaintext tasks in `tasks` (server-side Docker hook encrypts them as enc:v1: at rest).
    const secretTitle1 = `TOP_SECRET_MIGRATE_${randomUUID()}`;
    const secretTitle2 = `TOP_SECRET_SECOND_${randomUUID()}`;
    const t1 = await userPb.collection('tasks').create({
      owner: userId,
      task_id: 'task_migrate_0001',
      title: secretTitle1,
      description: 'Plaintext before migration',
      urgent: true,
      important: true,
      quadrant: 'urgent-important',
      completed: false,
      recurrence: 'none',
      tags: ['secret-tag'],
      subtasks: [],
      dependencies: [],
      notification_enabled: true,
      notification_sent: false,
      notify_before: 15,
      time_spent: 0,
      time_entries: [],
      client_updated_at: '2026-12-31T10:00:00.100Z',
      client_created_at: '2026-12-31T09:00:00.000Z',
      device_id: 'legacy-dev',
    });
    await userPb.collection('tasks').create({
      owner: userId,
      task_id: 'task_migrate_0002',
      title: secretTitle2,
      description: 'Second task',
      urgent: false,
      important: true,
      quadrant: 'not-urgent-important',
      completed: false,
      recurrence: 'none',
      tags: [],
      subtasks: [],
      dependencies: [],
      notification_enabled: true,
      notification_sent: false,
      notify_before: 15,
      time_spent: 0,
      time_entries: [],
      client_updated_at: '2026-12-31T10:05:00.200Z',
      client_created_at: '2026-12-31T09:05:00.000Z',
      device_id: 'legacy-dev',
    });

    // 2. Verify GET /api/gsd/e2ee/vault returns legacy_opt_in for valid token and 401 for bogus/revoked token.
    const preVault = await apiJson(pbUrl, 'GET', '/api/gsd/e2ee/vault', token1);
    expect(preVault.status, logs).toBe(200);
    expect(preVault.data.hasVault).toBe(false);
    expect(preVault.data.enrollEnabled).toBe(true);
    expect(preVault.data.accountMode).toBe('legacy_opt_in');

    const bogusAuth = await apiJson(pbUrl, 'GET', '/api/gsd/e2ee/vault', 'invalid.jwt.token');
    expect(bogusAuth.status).toBe(401);

    // 3. Open an active legacy SSE stream on `tasks` BEFORE enabling E2EE!
    const legacySseEvents: Array<{ action: string; taskId: string }> = [];
    const unsubscribeLegacy = await userPb.collection('tasks').subscribe('*', (ev) => {
      legacySseEvents.push({ action: ev.action, taskId: String(ev.record.task_id ?? '') });
    });

    // 4. Create E2EE vault -> must enter state="migrating" since 2 plaintext tasks exist.
    const vaultUuid = randomUUID();
    const proof1 = b64url(randomBytes(32));
    const hash1 = sha256Hex(proof1);
    const proof2 = b64url(randomBytes(32));
    const hash2 = sha256Hex(proof2);
    const proof3 = b64url(randomBytes(32));
    const hash3 = sha256Hex(proof3);

    const createdVault = await apiJson(pbUrl, 'POST', '/api/gsd/e2ee/vault', token1, {
      vault_uuid: vaultUuid,
      kdf: 'pbkdf2-sha256',
      kdf_params: { iterations: 600000 },
      kdf_salt: b64url(randomBytes(32)),
      recovery_salt: b64url(randomBytes(32)),
      vault_auth_salt: b64url(randomBytes(32)),
      wrapped_dek_passphrase: b64url(randomBytes(60)),
      wrapped_dek_recovery: b64url(randomBytes(60)),
      vault_auth_hash: hash1,
      device_id: 'dev-migrator',
    });
    expect(createdVault.status, JSON.stringify(createdVault.data)).toBe(201);
    expect((createdVault.data.vault as Record<string, unknown>).state).toBe('migrating');

    // 5. Legacy REST endpoints on `tasks` must now return 403 WITHOUT "403"/"forbidden"/"auth" in message!
    const legacyList = await apiJson(pbUrl, 'GET', '/api/collections/tasks/records', token1);
    expect(legacyList.status).toBe(403);
    const msgLower = String(legacyList.data.message ?? '').toLowerCase();
    expect(msgLower).not.toContain('403');
    expect(msgLower).not.toContain('forbidden');
    expect(msgLower).not.toContain('auth');
    expect((legacyList.data.data as Record<string, unknown>)?.code).toBe('e2ee_required');

    const legacyPatch = await apiJson(pbUrl, 'PATCH', `/api/gsd/tasks/${t1.id}`, token1, {
      expected_version: '2026-12-31T10:00:00.100Z',
      data: { title: 'Blocked', client_updated_at: '2026-12-31T10:00:01.000Z' },
    });
    expect(legacyPatch.status).toBe(403);

    // 6. migration-source must transparently decrypt Docker's enc:v1: rows back to plaintext!
    const src = await apiJson(pbUrl, 'GET', '/api/gsd/e2ee/migration-source?page=1&perPage=200', token1);
    expect(src.status, JSON.stringify(src.data)).toBe(200);
    expect(src.data.totalItems).toBe(2);
    const srcItems = src.data.items as Array<Record<string, unknown>>;
    expect(srcItems.map((r) => r.title).sort()).toEqual([secretTitle1, secretTitle2].sort());

    // 7. Upload only 1 task -> finalize-migration MUST fail closed with 409 { missing: 1 }.
    const batch1 = await apiJson(pbUrl, 'POST', '/api/gsd/e2ee/migrate-batch', token1, {
      device_id: 'dev-migrator',
      items: [
        {
          task_id: 'task_migrate_0001',
          client_updated_at: '2026-12-31T10:00:00.100Z',
          device_id: 'dev-migrator',
          enc_version: 1,
          key_version: 1,
          ciphertext: makeCiphertext('t1-kv1'),
        },
      ],
    });
    expect(batch1.status, JSON.stringify(batch1.data)).toBe(200);

    const incompleteFinalize = await apiJson(pbUrl, 'POST', '/api/gsd/e2ee/finalize-migration', token1);
    expect(incompleteFinalize.status).toBe(409);

    // Upload second task + re-upload first (idempotency check) -> finalize succeeds!
    const batch2 = await apiJson(pbUrl, 'POST', '/api/gsd/e2ee/migrate-batch', token1, {
      device_id: 'dev-migrator',
      items: [
        {
          task_id: 'task_migrate_0001',
          client_updated_at: '2026-12-31T10:00:00.100Z',
          device_id: 'dev-migrator',
          enc_version: 1,
          key_version: 1,
          ciphertext: makeCiphertext('t1-kv1-idempotent'),
        },
        {
          task_id: 'task_migrate_0002',
          client_updated_at: '2026-12-31T10:05:00.200Z',
          device_id: 'dev-migrator',
          enc_version: 1,
          key_version: 1,
          ciphertext: makeCiphertext('t2-kv1'),
        },
      ],
    });
    expect(batch2.status).toBe(200);

    const finalized = await apiJson(pbUrl, 'POST', '/api/gsd/e2ee/finalize-migration', token1);
    expect(finalized.status, JSON.stringify(finalized.data)).toBe(200);
    expect(finalized.data.migratedCount).toBe(2);

    // 8. CRITICAL CHECK: Already-open legacy SSE stream MUST have received ZERO delete events!
    await delay(250);
    await unsubscribeLegacy();
    expect(legacySseEvents.filter((ev) => ev.action === 'delete')).toEqual([]);

    // 9. Verify raw SQLite data.db holds 0 plaintext rows in `tasks` and zero plaintext title bytes!
    const dbBytes = readFileSync(join(pbDataDir, 'data.db'));
    expect(dbBytes.includes(Buffer.from(secretTitle1))).toBe(false);
    expect(dbBytes.includes(Buffer.from(secretTitle2))).toBe(false);

    // 10. Test encrypted_tasks CAS PATCH (204, 412 on stale, 409 on wrong key_version) & vault PoP PATCH.
    const encList = await apiJson(pbUrl, 'GET', '/api/collections/encrypted_tasks/records?sort=updated,id', token1);
    expect(encList.status).toBe(200);
    const encItems = encList.data.items as Array<Record<string, unknown>>;
    expect(encItems).toHaveLength(2);
    const enc1 = encItems.find((r) => r.task_id === 'task_migrate_0001')!;

    const okPatch = await apiJson(pbUrl, 'PATCH', `/api/gsd/encrypted-tasks/${enc1.id}`, token1, {
      expected_version: '2026-12-31T10:00:00.100Z',
      data: {
        client_updated_at: '2026-12-31T10:10:00.000Z',
        device_id: 'dev-migrator',
        enc_version: 1,
        key_version: 1,
        ciphertext: makeCiphertext('t1-kv1-updated'),
      },
    });
    expect(okPatch.status, JSON.stringify(okPatch.data)).toBe(204);

    const stalePatch = await apiJson(pbUrl, 'PATCH', `/api/gsd/encrypted-tasks/${enc1.id}`, token1, {
      expected_version: '2026-12-31T10:00:00.100Z',
      data: {
        client_updated_at: '2026-12-31T10:11:00.000Z',
        device_id: 'dev-migrator',
        enc_version: 1,
        key_version: 1,
        ciphertext: makeCiphertext('t1-stale'),
      },
    });
    expect(stalePatch.status).toBe(412);

    // Vault PATCH without valid PoP -> 403; with valid PoP -> 200 (vv 1 -> 2, pv 1 -> 2).
    const badVaultPatch = await apiJson(pbUrl, 'PATCH', '/api/gsd/e2ee/vault', token1, {
      expected_vault_version: 1,
      auth_proof: b64url(randomBytes(32)),
      next_auth_hash: hash2,
      kdf: 'pbkdf2-sha256',
      kdf_params: { iterations: 600000 },
      kdf_salt: b64url(randomBytes(32)),
      wrapped_dek_passphrase: b64url(randomBytes(60)),
    });
    expect(badVaultPatch.status).toBe(403);

    const goodVaultPatch = await apiJson(pbUrl, 'PATCH', '/api/gsd/e2ee/vault', token1, {
      expected_vault_version: 1,
      auth_proof: proof1,
      next_auth_hash: hash2,
      kdf: 'pbkdf2-sha256',
      kdf_params: { iterations: 600000 },
      kdf_salt: b64url(randomBytes(32)),
      wrapped_dek_passphrase: b64url(randomBytes(60)),
    });
    expect(goodVaultPatch.status, JSON.stringify(goodVaultPatch.data)).toBe(200);
    expect((goodVaultPatch.data.vault as Record<string, unknown>).vault_version).toBe(2);

    // 11. Full DEK Rotation (key_version 1 -> 2): start -> abort losslessly -> restart -> drain -> finalize!
    const pendingProofA = b64url(randomBytes(32));
    const pendingHashA = sha256Hex(pendingProofA);
    const rotStart1 = await apiJson(pbUrl, 'POST', '/api/gsd/e2ee/rotation/start', token1, {
      expected_vault_version: 2,
      auth_proof: proof2,
      next_auth_hash: hash3,
      pending_key_version: 2,
      pending_passphrase_version: 3,
      pending_recovery_version: 2,
      pending_kdf: 'pbkdf2-sha256',
      pending_kdf_params: { iterations: 600000 },
      pending_kdf_salt: b64url(randomBytes(32)),
      pending_recovery_salt: b64url(randomBytes(32)),
      pending_vault_auth_salt: b64url(randomBytes(32)),
      pending_wrapped_dek_passphrase: b64url(randomBytes(60)),
      pending_wrapped_dek_recovery: b64url(randomBytes(60)),
      pending_vault_auth_hash: pendingHashA,
      device_id: 'dev-rotator',
    });
    expect(rotStart1.status, JSON.stringify(rotStart1.data)).toBe(200);
    expect(rotStart1.data.state).toBe('rotating');
    expect(rotStart1.data.remaining).toBe(2);

    // Writes to encrypted_tasks MUST be blocked with 409 while rotating!
    const blockedDuringRot = await apiJson(pbUrl, 'PATCH', `/api/gsd/encrypted-tasks/${enc1.id}`, token1, {
      expected_version: '2026-12-31T10:10:00.000Z',
      data: {
        client_updated_at: '2026-12-31T10:12:00.000Z',
        device_id: 'dev-rotator',
        enc_version: 1,
        key_version: 1,
        ciphertext: makeCiphertext('blocked'),
      },
    });
    expect(blockedDuringRot.status).toBe(409);

    // Zero-offset drain 1 item -> stage -> abort losslessly!
    const rotSrc1 = await apiJson(pbUrl, 'GET', '/api/gsd/e2ee/rotation/source?perPage=1', token1);
    expect(rotSrc1.status).toBe(200);
    expect(rotSrc1.data.remaining).toBe(2);
    const firstRow = (rotSrc1.data.items as Array<Record<string, unknown>>)[0];

    const stage1 = await apiJson(pbUrl, 'POST', '/api/gsd/e2ee/rotation/batch', token1, {
      device_id: 'dev-rotator',
      items: [{
        task_id: firstRow.task_id,
        expected_version: firstRow.client_updated_at,
        key_version: 2,
        ciphertext: makeCiphertext('staged-1'),
      }],
    });
    expect(stage1.status).toBe(200);

    // Remaining must now drop from 2 -> 1 without page drift!
    const rotSrc2 = await apiJson(pbUrl, 'GET', '/api/gsd/e2ee/rotation/source?perPage=1', token1);
    expect(rotSrc2.data.remaining).toBe(1);

    // Abort rotation losslessly!
    const proof4 = b64url(randomBytes(32));
    const hash4 = sha256Hex(proof4);
    const aborted = await apiJson(pbUrl, 'POST', '/api/gsd/e2ee/rotation/abort', token1, {
      expected_vault_version: 3,
      auth_proof: proof3,
      next_auth_hash: hash4,
    });
    expect(aborted.status, JSON.stringify(aborted.data)).toBe(200);
    expect((aborted.data.vault as Record<string, unknown>).state).toBe('active');
    expect((aborted.data.vault as Record<string, unknown>).key_version).toBe(1);

    // Restart rotation -> stage all 2 items -> finalize -> verify kv=2 & space-separated `updated`!
    const proof5 = b64url(randomBytes(32));
    const hash5 = sha256Hex(proof5);
    const pendingProofB = b64url(randomBytes(32));
    const pendingHashB = sha256Hex(pendingProofB);
    const postRotNextHash = sha256Hex(b64url(randomBytes(32)));

    const rotStart2 = await apiJson(pbUrl, 'POST', '/api/gsd/e2ee/rotation/start', token1, {
      expected_vault_version: 4,
      auth_proof: proof4,
      next_auth_hash: hash5,
      pending_key_version: 2,
      pending_passphrase_version: 3,
      pending_recovery_version: 2,
      pending_kdf: 'pbkdf2-sha256',
      pending_kdf_params: { iterations: 600000 },
      pending_kdf_salt: b64url(randomBytes(32)),
      pending_recovery_salt: b64url(randomBytes(32)),
      pending_vault_auth_salt: b64url(randomBytes(32)),
      pending_wrapped_dek_passphrase: b64url(randomBytes(60)),
      pending_wrapped_dek_recovery: b64url(randomBytes(60)),
      pending_vault_auth_hash: pendingHashB,
      device_id: 'dev-rotator',
    });
    expect(rotStart2.status, JSON.stringify(rotStart2.data)).toBe(200);

    const allSrc = await apiJson(pbUrl, 'GET', '/api/gsd/e2ee/rotation/source?perPage=100', token1);
    expect(allSrc.data.remaining).toBe(2);
    const allItems = allSrc.data.items as Array<Record<string, unknown>>;
    const stageAll = await apiJson(pbUrl, 'POST', '/api/gsd/e2ee/rotation/batch', token1, {
      device_id: 'dev-rotator',
      items: allItems.map((row) => ({
        task_id: row.task_id,
        expected_version: row.client_updated_at,
        key_version: 2,
        ciphertext: makeCiphertext(`rotated-${String(row.task_id)}`),
      })),
    });
    expect(stageAll.status).toBe(200);

    const rotFin = await apiJson(pbUrl, 'POST', '/api/gsd/e2ee/rotation/finalize', token1, {
      expected_vault_version: 5,
      pending_auth_proof: pendingProofB,
      next_new_auth_hash: postRotNextHash,
    });
    expect(rotFin.status, JSON.stringify(rotFin.data)).toBe(200);
    expect((rotFin.data.vault as Record<string, unknown>).state).toBe('active');
    expect((rotFin.data.vault as Record<string, unknown>).key_version).toBe(2);
    expect((rotFin.data.vault as Record<string, unknown>).vault_version).toBe(6);

    const postRotTasks = await apiJson(pbUrl, 'GET', '/api/collections/encrypted_tasks/records?sort=updated,id', token1);
    const postItems = postRotTasks.data.items as Array<Record<string, unknown>>;
    expect(postItems).toHaveLength(2);
    for (const row of postItems) {
      expect(row.key_version).toBe(2);
      // Verify PocketBase space-separated UTC format (no 'T') so updated >= cursor stays ordered.
      expect(String(row.updated)).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    }

    // 12. Revoke other sessions: old token1 must become 401 while returned token2 works!
    const revokeRes = await apiJson(pbUrl, 'POST', '/api/gsd/sessions/revoke-others', token1);
    expect(revokeRes.status, JSON.stringify(revokeRes.data)).toBe(200);
    const token2 = String(revokeRes.data.token);
    expect(token2).not.toBe(token1);

    expect((await apiJson(pbUrl, 'GET', '/api/gsd/e2ee/vault', token1)).status).toBe(401);
    expect((await apiJson(pbUrl, 'GET', '/api/gsd/e2ee/vault', token2)).status).toBe(200);

    // 13. Atomic vault reset with fresh token2 -> wipes encrypted_tasks & replaces vault atomically.
    const resetRes = await apiJson(pbUrl, 'POST', '/api/gsd/e2ee/vault/reset', token2, {
      confirm: 'RESET_VAULT',
      vault: {
        vault_uuid: randomUUID(),
        kdf: 'pbkdf2-sha256',
        kdf_params: { iterations: 600000 },
        kdf_salt: b64url(randomBytes(32)),
        recovery_salt: b64url(randomBytes(32)),
        vault_auth_salt: b64url(randomBytes(32)),
        wrapped_dek_passphrase: b64url(randomBytes(60)),
        wrapped_dek_recovery: b64url(randomBytes(60)),
        vault_auth_hash: sha256Hex(b64url(randomBytes(32))),
      },
    });
    expect(resetRes.status, JSON.stringify(resetRes.data)).toBe(200);
    expect((resetRes.data.vault as Record<string, unknown>).state).toBe('active');
    const afterReset = await apiJson(pbUrl, 'GET', '/api/collections/encrypted_tasks/records', token2);
    expect((afterReset.data.items as unknown[]).length).toBe(0);

    // 14. DELETE /api/gsd/account cleans up encrypted_tasks, user_vaults, cohort, and user cleanly.
    const delAcct = await apiJson(pbUrl, 'DELETE', '/api/gsd/account', token2);
    expect(delAcct.status).toBe(204);
    expect((await apiJson(pbUrl, 'GET', '/api/gsd/e2ee/vault', token2)).status).toBe(401);
  }, 30_000);

  it('runs real MCP server CRUD, dependency cleanup, stats, and live key-file swap across DEK rotation against PocketBase 0.40.4', async () => {
    clearPocketBase();
    resetMcpE2eeCache();
    resetTaskCache();

    const adminPb = new PocketBase(pbUrl);
    await adminPb.collection('_superusers').authWithPassword(ADMIN_EMAIL, ADMIN_PASSWORD);
    const userEmail = `mcp-e2ee-${randomUUID()}@example.test`;
    const userRec = await adminPb.collection('users').create({
      email: userEmail,
      password: USER_PASSWORD,
      passwordConfirm: USER_PASSWORD,
      verified: true,
    });
    const userPb = new PocketBase(pbUrl);
    const authRes = await userPb.collection('users').authWithPassword(userEmail, USER_PASSWORD);
    const token = authRes.token;
    const userId = userRec.id;

    // Create active E2EE vault with real DEK #1 and real vault auth proof.
    const vaultUuid = randomUUID();
    const dek1 = randomBytes(32);
    const authSalt1 = randomBytes(32);
    const proof1 = deriveVaultAuthProof(dek1, {
      vaultAuthSalt: authSalt1,
      userId,
      vaultUuid,
      keyVersion: 1,
      vaultVersion: 1,
    });
    const createVaultRes = await apiJson(pbUrl, 'POST', '/api/gsd/e2ee/vault', token, {
      vault_uuid: vaultUuid,
      kdf: 'pbkdf2-sha256',
      kdf_params: { iterations: 600_000 },
      kdf_salt: encodeBase64Url(randomBytes(32)),
      recovery_salt: encodeBase64Url(randomBytes(32)),
      vault_auth_salt: encodeBase64Url(authSalt1),
      wrapped_dek_passphrase: encodeBase64Url(randomBytes(60)),
      wrapped_dek_recovery: encodeBase64Url(randomBytes(60)),
      vault_auth_hash: proof1.hashHex,
      device_id: 'mcp-live-test',
    });
    expect(createVaultRes.status, JSON.stringify(createVaultRes.data)).toBe(201);
    const vault1 = createVaultRes.data.vault as unknown as McpVaultRecord;
    expect(vault1.state).toBe('active');

    const keyFile = join(rootDir, 'mcp-e2ee-live-key.json');
    writeMcpKeyFile(keyFile, buildKeyFilePayloadFromDek(userId, vault1, dek1));
    const mcpConfig: GsdConfig = {
      pocketBaseUrl: pbUrl,
      authToken: token,
      encryptionKeyFile: keyFile,
    };

    const secretMarker = `MCP_LIVE_E2EE_SECRET_${randomUUID()}`;
    const blocker = await createTask(mcpConfig, {
      title: secretMarker,
      description: 'Stored only as AES-256-GCM ciphertext in PocketBase',
      urgent: true,
      important: true,
    });
    const dependent = await createTask(mcpConfig, {
      title: 'Follow-up after secret',
      urgent: false,
      important: true,
      dependencies: [blocker.task.id],
    });

    const syncStatus = await getSyncStatus(mcpConfig);
    expect(syncStatus).toEqual({ healthy: true, taskCount: 2, lastSyncAt: null, encrypted: true });
    const stats = await getTaskStats(mcpConfig);
    expect(stats).toMatchObject({ totalTasks: 2, activeTasks: 2, completedTasks: 0 });

    const listed = await listTasks(mcpConfig);
    expect(listed.map((t) => t.title).sort()).toEqual(['Follow-up after secret', secretMarker].sort());

    const updated = await updateTask(mcpConfig, { id: dependent.task.id, title: 'Follow-up updated' });
    expect(updated.task.title).toBe('Follow-up updated');

    // Delete blocker -> dependent gets re-encrypted without blocker dependency!
    const deleted = await deleteTask(mcpConfig, blocker.task.id, { dryRun: false });
    expect(deleted.partial).toBe(false);
    expect(deleted.dependenciesCleaned).toBe(1);
    const surviving = await listTasks(mcpConfig);
    expect(surviving).toHaveLength(1);
    expect(surviving[0]!.dependencies).toEqual([]);

    // Rotate DEK (v1 -> v2) on the live server!
    const dek2 = randomBytes(32);
    const authSalt2 = randomBytes(32);
    const nextOldProof = deriveVaultAuthProof(dek1, {
      vaultAuthSalt: authSalt1,
      userId,
      vaultUuid,
      keyVersion: 1,
      vaultVersion: 2,
    });
    const pendingProof = deriveVaultAuthProof(dek2, {
      vaultAuthSalt: authSalt2,
      userId,
      vaultUuid,
      keyVersion: 2,
      vaultVersion: 2,
    });
    const postFinProof = deriveVaultAuthProof(dek2, {
      vaultAuthSalt: authSalt2,
      userId,
      vaultUuid,
      keyVersion: 2,
      vaultVersion: 3,
    });

    const rotStart = await apiJson(pbUrl, 'POST', '/api/gsd/e2ee/rotation/start', token, {
      expected_vault_version: 1,
      auth_proof: proof1.proofBase64Url,
      next_auth_hash: nextOldProof.hashHex,
      pending_key_version: 2,
      pending_passphrase_version: 2,
      pending_recovery_version: 2,
      pending_kdf: 'pbkdf2-sha256',
      pending_kdf_params: { iterations: 600_000 },
      pending_kdf_salt: encodeBase64Url(randomBytes(32)),
      pending_recovery_salt: encodeBase64Url(randomBytes(32)),
      pending_vault_auth_salt: encodeBase64Url(authSalt2),
      pending_wrapped_dek_passphrase: encodeBase64Url(randomBytes(60)),
      pending_wrapped_dek_recovery: encodeBase64Url(randomBytes(60)),
      pending_vault_auth_hash: pendingProof.hashHex,
      device_id: 'mcp-live-rotator',
    });
    expect(rotStart.status, JSON.stringify(rotStart.data)).toBe(200);

    // While rotating, MCP listTasks must fail closed with vault_rotating!
    await expect(listTasks(mcpConfig)).rejects.toMatchObject({ code: 'vault_rotating' });

    // Drain & re-encrypt the surviving row with real dek2 -> finalize rotation!
    const rotSrc = await apiJson(pbUrl, 'GET', '/api/gsd/e2ee/rotation/source?perPage=100', token);
    const rows = rotSrc.data.items as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    const plainPayload = decryptTaskPayload(
      dek1,
      {
        owner: userId,
        taskId: String(row.task_id),
        clientUpdatedAt: String(row.client_updated_at),
        encVersion: 1,
        keyVersion: 1,
      },
      String(row.ciphertext),
    );
    const newCt = encryptTaskPayload(
      dek2,
      {
        owner: userId,
        taskId: String(row.task_id),
        clientUpdatedAt: String(row.client_updated_at),
        encVersion: 1,
        keyVersion: 2,
      },
      plainPayload,
    );
    const batchRes = await apiJson(pbUrl, 'POST', '/api/gsd/e2ee/rotation/batch', token, {
      device_id: 'mcp-live-rotator',
      items: [{
        task_id: String(row.task_id),
        expected_version: String(row.client_updated_at),
        key_version: 2,
        ciphertext: newCt,
      }],
    });
    expect(batchRes.status, JSON.stringify(batchRes.data)).toBe(200);

    const finRes = await apiJson(pbUrl, 'POST', '/api/gsd/e2ee/rotation/finalize', token, {
      expected_vault_version: 2,
      pending_auth_proof: pendingProof.proofBase64Url,
      next_new_auth_hash: postFinProof.hashHex,
    });
    expect(finRes.status, JSON.stringify(finRes.data)).toBe(200);
    const vault2 = finRes.data.vault as unknown as McpVaultRecord;

    // Old v1 key file on disk -> key_rotated; replace file on disk -> live hot-reload without restart!
    await expect(listTasks(mcpConfig)).rejects.toMatchObject({ code: 'key_rotated' });
    writeMcpKeyFile(keyFile, buildKeyFilePayloadFromDek(userId, vault2, dek2));
    const afterSwap = await listTasks(mcpConfig);
    expect(afterSwap).toHaveLength(1);
    expect(afterSwap[0]!.title).toBe('Follow-up updated');

    // Confirm raw SQLite data.db never contains the plaintext secret marker!
    const dbBytes = readFileSync(join(pbDataDir, 'data.db'));
    expect(dbBytes.includes(Buffer.from(secretMarker))).toBe(false);
    expect(dbBytes.includes(Buffer.from('Follow-up updated'))).toBe(false);

    clearPocketBase();
    resetMcpE2eeCache();
    resetTaskCache();
  }, 30_000);

  it('boots cleanly in GSD_E2EE_ONLY=true mode without GSD_TASKS_ENC_KEY and blocks plaintext tasks with 403', async () => {
    const e2eeRoot = mkdtempSync(join(tmpdir(), 'gsd-e2ee-only-'));
    const e2eeData = join(e2eeRoot, 'pb_data');
    const migrationsDir = buildFreshMigrationsDir(e2eeRoot);
    const hooksDir = join(REPO_ROOT, 'docker/pb_hooks');
    const port = await availablePort();
    const url = `http://127.0.0.1:${port}`;
    const env = { ...process.env, GSD_E2EE_ONLY: 'true', GSD_TASKS_ENC_KEY: '' };
    let proc: PipedProcess | null = null;
    try {
      execFileSync(
        POCKETBASE_BIN!,
        ['migrate', 'up', `--dir=${e2eeData}`, `--hooksDir=${hooksDir}`, `--migrationsDir=${migrationsDir}`, '--automigrate=false'],
        { env, stdio: 'pipe' },
      );
      execFileSync(
        POCKETBASE_BIN!,
        ['superuser', 'upsert', ADMIN_EMAIL, ADMIN_PASSWORD, `--dir=${e2eeData}`, `--hooksDir=${hooksDir}`, `--migrationsDir=${migrationsDir}`, '--automigrate=false'],
        { env, stdio: 'pipe' },
      );
      proc = spawn(
        POCKETBASE_BIN!,
        ['serve', `--http=127.0.0.1:${port}`, `--dir=${e2eeData}`, `--hooksDir=${hooksDir}`, `--migrationsDir=${migrationsDir}`, '--automigrate=false'],
        { env, stdio: ['ignore', 'pipe', 'pipe'] },
      );
      await waitForHealth(url, proc);

      execFileSync('bash', [join(REPO_ROOT, 'scripts/setup-pocketbase-collections.sh')], {
        env: { ...process.env, PB_URL: url, PB_ADMIN_EMAIL: ADMIN_EMAIL, PB_ADMIN_PASSWORD: ADMIN_PASSWORD },
        stdio: 'pipe',
      });

      const adminPb = new PocketBase(url);
      await adminPb.collection('_superusers').authWithPassword(ADMIN_EMAIL, ADMIN_PASSWORD);
      const u = await adminPb.collection('users').create({
        email: `only-${randomUUID()}@example.test`,
        password: USER_PASSWORD,
        passwordConfirm: USER_PASSWORD,
        verified: true,
      });
      const userPb = new PocketBase(url);
      const auth = await userPb.collection('users').authWithPassword(u.email, USER_PASSWORD);

      const vaultCheck = await apiJson(url, 'GET', '/api/gsd/e2ee/vault', auth.token);
      expect(vaultCheck.status).toBe(200);
      expect(vaultCheck.data.accountMode).toBe('e2ee_required');

      // Plaintext tasks listing & create MUST be blocked with 403 even before vault creation!
      const blockedList = await apiJson(url, 'GET', '/api/collections/tasks/records', auth.token);
      expect(blockedList.status).toBe(403);
    } finally {
      if (proc && proc.exitCode === null) {
        proc.kill('SIGTERM');
        await delay(150);
      }
      rmSync(e2eeRoot, { recursive: true, force: true });
    }
  }, 30_000);
});
