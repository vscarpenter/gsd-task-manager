import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GsdConfig, Task } from '../../types.js';
import {
  McpE2eeError,
  deriveVaultAuthProof,
  encodeBase64Url,
} from '../../e2ee/crypto.js';
import {
  buildKeyFilePayloadFromDek,
  readValidatedMcpKeyFile,
  resetMcpE2eeCache,
  writeMcpKeyFile,
  type McpVaultRecord,
} from '../../e2ee/vault.js';
import { decryptWireToPBTask, encryptTaskToWire, type EncryptedPBTaskRecord } from '../../e2ee/wire.js';

const mockState = vi.hoisted(() => ({
  vault: null as McpVaultRecord | null,
  accountModeOverride: null as string | null,
  ownerId: 'user_e2ee_ops',
  records: new Map<string, EncryptedPBTaskRecord>(),
  sendCalls: [] as Array<{ path: string; method: string; body: unknown }>,
  forceSend409: false,
}));

vi.mock('../../pocketbase-client.js', () => {
  const pb = {
    authStore: {
      isValid: true,
      token: 'valid-token',
      record: { id: 'user_e2ee_ops', collectionName: 'users' },
    },
    health: { check: async () => ({ code: 200 }) },
    send: async (path: string, opts?: { method?: string; body?: unknown }) => {
      const method = opts?.method ?? 'GET';
      mockState.sendCalls.push({ path, method, body: opts?.body });
      if (path === '/api/gsd/e2ee/vault' && method === 'GET') {
        return {
          hasVault: Boolean(mockState.vault),
          enrollEnabled: true,
          accountMode: mockState.accountModeOverride ?? (mockState.vault ? 'e2ee' : 'legacy_opt_in'),
          vault: mockState.vault,
        };
      }
      if (mockState.forceSend409) {
        throw Object.assign(new Error('Vault rotating'), { status: 409 });
      }
      if (path.startsWith('/api/gsd/encrypted-tasks/')) {
        const recId = decodeURIComponent(path.split('/').pop()!);
        const existing = mockState.records.get(recId);
        if (!existing) throw Object.assign(new Error('Not found'), { status: 404 });
        const body = opts?.body as { expected_version?: string; data?: Record<string, unknown> };
        if (existing.client_updated_at !== body.expected_version) {
          throw Object.assign(new Error('Conflict'), { status: 412 });
        }
        if (method === 'DELETE') {
          mockState.records.delete(recId);
          return undefined;
        }
        if (method === 'PATCH' && body.data) {
          const updated: EncryptedPBTaskRecord = {
            ...existing,
            client_updated_at: String(body.data.client_updated_at),
            device_id: String(body.data.device_id),
            key_version: Number(body.data.key_version),
            ciphertext: String(body.data.ciphertext),
            updated: new Date().toISOString().replace('T', ' '),
          };
          mockState.records.set(recId, updated);
          return undefined;
        }
      }
      throw Object.assign(new Error(`Unhandled path: ${path}`), { status: 404 });
    },
    collection: (name: string) => {
      if (name !== 'encrypted_tasks') {
        throw new Error(`Unexpected collection access in E2EE mode: ${name}`);
      }
      return {
        getList: async () => ({
          totalItems: mockState.records.size,
          items: [...mockState.records.values()].slice(0, 1),
        }),
        getFullList: async (opts?: { filter?: string }) => {
          const all = [...mockState.records.values()];
          if (!opts?.filter) return all;
          const ids = [...opts.filter.matchAll(/task_id = "([^"]+)"/g)].map((m) => m[1]);
          return all.filter((r) => ids.includes(r.task_id));
        },
        getOne: async (id: string) => {
          const rec = mockState.records.get(id);
          if (!rec) throw Object.assign(new Error('Not found'), { status: 404 });
          return rec;
        },
        getFirstListItem: async (filter: string) => {
          const match = /task_id = "([^"]+)"/.exec(filter);
          const taskId = match?.[1];
          const found = [...mockState.records.values()].find((r) => r.task_id === taskId);
          if (!found) throw Object.assign(new Error('Not found'), { status: 404 });
          return found;
        },
        create: async (data: Record<string, unknown>) => {
          if (mockState.forceSend409) {
            throw Object.assign(new Error('Vault rotating'), { status: 409 });
          }
          const recId = `pb_${randomUUID().slice(0, 8)}`;
          const now = new Date().toISOString().replace('T', ' ');
          const created: EncryptedPBTaskRecord = {
            id: recId,
            owner: String(data.owner),
            task_id: String(data.task_id),
            client_updated_at: String(data.client_updated_at),
            device_id: String(data.device_id),
            enc_version: 1,
            key_version: Number(data.key_version),
            ciphertext: String(data.ciphertext),
            created: now,
            updated: now,
          };
          mockState.records.set(recId, created);
          return created;
        },
      };
    },
  };
  return {
    getPocketBase: () => pb,
    requireUsersPrincipal: async () => ({ pb, ownerId: mockState.ownerId }),
    confirmUsersPrincipal: async () => undefined,
  };
});

import { resetTaskCache } from '../../cache.js';
import { listTasks } from '../../tools/list-tasks.js';
import { getSyncStatus, getTaskStats } from '../../tools/sync-status.js';
import { createTask, deleteTask, updateTask } from '../../write-ops/task-operations.js';
import { updateTaskInPBById } from '../../write-ops/helpers.js';
import { handleValidateConfig } from '../../tools/handlers/system-handlers.js';

function makeVault(dek: Buffer, overrides: Partial<McpVaultRecord> = {}): McpVaultRecord {
  const vaultUuid = overrides.vault_uuid ?? randomUUID();
  const keyVersion = overrides.key_version ?? 1;
  const vaultVersion = overrides.vault_version ?? 1;
  const authSalt = randomBytes(32);
  const { hashHex } = deriveVaultAuthProof(dek, {
    vaultAuthSalt: authSalt,
    userId: mockState.ownerId,
    vaultUuid,
    keyVersion,
    vaultVersion,
  });
  return {
    id: 'vault_rec_1',
    user: mockState.ownerId,
    vault_uuid: vaultUuid,
    state: 'active',
    vault_version: vaultVersion,
    key_version: keyVersion,
    passphrase_version: 1,
    recovery_version: 1,
    kdf: 'pbkdf2-sha256',
    kdf_params: { iterations: 600_000 },
    kdf_salt: encodeBase64Url(randomBytes(32)),
    recovery_salt: encodeBase64Url(randomBytes(32)),
    vault_auth_salt: encodeBase64Url(authSalt),
    wrapped_dek_passphrase: encodeBase64Url(randomBytes(60)),
    wrapped_dek_recovery: encodeBase64Url(randomBytes(60)),
    vault_auth_hash: hashHex,
    ...overrides,
  };
}

describe('MCP dual-mode E2EE operations, security guards, and live DEK rotation', () => {
  let tempDir = '';

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'gsd-mcp-e2ee-'));
    resetMcpE2eeCache();
    resetTaskCache();
    mockState.vault = null;
    mockState.records.clear();
    mockState.sendCalls = [];
    mockState.forceSend409 = false;
  });

  afterEach(() => {
    resetMcpE2eeCache();
    resetTaskCache();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('enforces key-file mode 0600, non-symlink, and schema validation', () => {
    const dek = randomBytes(32);
    const vault = makeVault(dek);
    const keyPath = join(tempDir, 'e2ee-key.json');
    const payload = buildKeyFilePayloadFromDek(mockState.ownerId, vault, dek);

    writeMcpKeyFile(keyPath, payload);
    expect(readValidatedMcpKeyFile(keyPath)).toEqual(payload);

    if (process.platform !== 'win32') {
      chmodSync(keyPath, 0o644);
      expect(() => readValidatedMcpKeyFile(keyPath)).toThrow(/chmod 600/);
      chmodSync(keyPath, 0o600);
    }

    const linkPath = join(tempDir, 'link-key.json');
    symlinkSync(keyPath, linkPath);
    expect(() => readValidatedMcpKeyFile(linkPath)).toThrow(/not a symlink/);

    const badPath = join(tempDir, 'bad.json');
    writeFileSync(badPath, '{"format":"wrong"}', { mode: 0o600 });
    expect(() => readValidatedMcpKeyFile(badPath)).toThrow(/gsd-e2ee-mcp-key-v1/);
  });

  it('runs full E2EE create, list, update, stats, dependency-cleanup delete, and fails closed on corrupted ciphertext', async () => {
    const dek = randomBytes(32);
    const vault = makeVault(dek);
    mockState.vault = vault;

    const keyPath = join(tempDir, 'e2ee-key.json');
    writeMcpKeyFile(keyPath, buildKeyFilePayloadFromDek(mockState.ownerId, vault, dek));
    const config: GsdConfig = {
      pocketBaseUrl: 'https://pb.example.test',
      authToken: 'token-e2ee',
      encryptionKeyFile: keyPath,
    };

    const createdA = await createTask(config, {
      title: 'Confidential Blocker',
      description: 'Top secret body',
      urgent: true,
      important: true,
    });
    const createdB = await createTask(config, {
      title: 'Dependent Task',
      description: 'Depends on blocker',
      urgent: false,
      important: true,
      dependencies: [createdA.task.id],
    });

    // Verify wire records contain zero plaintext title/description
    expect(mockState.records.size).toBe(2);
    for (const rec of mockState.records.values()) {
      expect(JSON.stringify(rec)).not.toContain('Confidential Blocker');
      expect(JSON.stringify(rec)).not.toContain('Top secret body');
    }

    const status = await getSyncStatus(config);
    expect(status).toEqual({ healthy: true, taskCount: 2, lastSyncAt: null, encrypted: true });

    const listed = await listTasks(config);
    expect(listed.map((t) => t.title).sort()).toEqual(['Confidential Blocker', 'Dependent Task']);

    const stats = await getTaskStats(config);
    expect(stats).toMatchObject({ totalTasks: 2, activeTasks: 2, completedTasks: 0 });

    // Update dependent task title
    const updated = await updateTask(config, { id: createdB.task.id, title: 'Dependent Renamed' });
    expect(updated.task.title).toBe('Dependent Renamed');

    // Delete blocker -> must re-encrypt full dependent task without blocker in dependencies!
    const deleted = await deleteTask(config, createdA.task.id, { dryRun: false });
    expect(deleted.partial).toBe(false);
    expect(deleted.dependenciesCleaned).toBe(1);

    const remaining = await listTasks(config);
    expect(remaining).toHaveLength(1);
    expect(remaining[0]!.title).toBe('Dependent Renamed');
    expect(remaining[0]!.dependencies).toEqual([]);

    // Corrupt ciphertext -> listTasks MUST fail closed (never silently drop the row!)
    const surviving = [...mockState.records.values()][0]!;
    surviving.ciphertext = `${surviving.ciphertext.slice(0, -4)}AAAA`;
    resetTaskCache();
    await expect(listTasks(config)).rejects.toThrow(McpE2eeError);
  });

  it('computes the +1ms CAS bump BEFORE encrypting so AAD matches wire client_updated_at', async () => {
    const dek = randomBytes(32);
    const vault = makeVault(dek);
    mockState.vault = vault;

    const keyPath = join(tempDir, 'e2ee-key.json');
    writeMcpKeyFile(keyPath, buildKeyFilePayloadFromDek(mockState.ownerId, vault, dek));
    const config: GsdConfig = {
      pocketBaseUrl: 'https://pb.example.test',
      authToken: 'token-cas',
      encryptionKeyFile: keyPath,
    };

    const sameStamp = '2026-12-31T12:00:00.000Z';
    const task: Task = {
      id: 'task_same_ms',
      title: 'Same-millisecond update',
      description: '',
      urgent: true,
      important: true,
      quadrant: 'urgent-important',
      completed: false,
      tags: [],
      subtasks: [],
      recurrence: 'none',
      dependencies: [],
      createdAt: sameStamp,
      updatedAt: sameStamp,
    };
    const wireInit = encryptTaskToWire(task, mockState.ownerId, 'mcp-server', dek, 1, sameStamp);
    mockState.records.set('pb_same_ms', {
      id: 'pb_same_ms',
      ...wireInit,
      created: sameStamp,
      updated: sameStamp,
    });

    // Pass task with updatedAt === expectedVersion; helper must bump +1ms BEFORE encrypting!
    await updateTaskInPBById(config, 'pb_same_ms', { ...task, title: 'Bumped OK' }, mockState.ownerId, 'mcp-server', sameStamp);

    const stored = mockState.records.get('pb_same_ms')!;
    expect(stored.client_updated_at).toBe('2026-12-31T12:00:00.001Z');
    // Decrypting with stored wire client_updated_at proves AAD used the bumped timestamp!
    const decrypted = decryptWireToPBTask(stored, dek);
    expect(decrypted.title).toBe('Bumped OK');
  });

  it('hot-reloads a rotated key file without process restart and surfaces clear errors while rotating or missing key', async () => {
    const dek1 = randomBytes(32);
    const dek2 = randomBytes(32);
    const vaultV1 = makeVault(dek1, { key_version: 1, vault_version: 1 });
    mockState.vault = vaultV1;

    const keyPath = join(tempDir, 'e2ee-key.json');
    const configNoKey: GsdConfig = {
      pocketBaseUrl: 'https://pb.example.test',
      authToken: 'token-rot',
    };

    // Missing key fails with actionable McpE2eeError and surfaces in validate_config
    await expect(listTasks(configNoKey)).rejects.toMatchObject({ code: 'missing_key' });
    const validation = await handleValidateConfig(configNoKey);
    const text = validation.content[0]!.type === 'text' ? validation.content[0]!.text : '';
    expect(text).toContain('GSD_ENCRYPTION_KEY_FILE');

    // Configure v1 key file and create a task
    writeMcpKeyFile(keyPath, buildKeyFilePayloadFromDek(mockState.ownerId, vaultV1, dek1));
    const config: GsdConfig = { ...configNoKey, encryptionKeyFile: keyPath };
    await createTask(config, { title: 'Before Rotation', urgent: false, important: true });
    expect((await listTasks(config))[0]!.title).toBe('Before Rotation');

    // Server enters state='rotating' -> read/write immediately rejected with vault_rotating
    mockState.vault = { ...vaultV1, state: 'rotating' };
    await expect(listTasks(config)).rejects.toMatchObject({ code: 'vault_rotating' });

    // Server finishes rotation to key_version 2 and re-encrypts task with dek2
    const vaultV2 = makeVault(dek2, {
      vault_uuid: vaultV1.vault_uuid,
      key_version: 2,
      vault_version: 3,
      state: 'active',
    });
    mockState.vault = vaultV2;
    for (const [recId, rec] of mockState.records.entries()) {
      const plain = decryptWireToPBTask(rec, dek1);
      const reenc = encryptTaskToWire(
        {
          id: plain.task_id,
          title: plain.title,
          description: plain.description,
          urgent: plain.urgent,
          important: plain.important,
          quadrant: plain.quadrant,
          completed: plain.completed,
          tags: plain.tags,
          subtasks: plain.subtasks,
          recurrence: 'none',
          dependencies: plain.dependencies,
          createdAt: plain.client_created_at,
          updatedAt: plain.client_updated_at,
        },
        mockState.ownerId,
        'rotator',
        dek2,
        2,
        plain.client_updated_at,
      );
      mockState.records.set(recId, { ...rec, ...reenc });
    }

    // Old v1 key file on disk -> clear key_rotated error
    await expect(listTasks(config)).rejects.toMatchObject({ code: 'key_rotated' });

    // Swap the key file on disk WITHOUT calling resetMcpE2eeCache() -> live hot-reload succeeds!
    writeMcpKeyFile(keyPath, buildKeyFilePayloadFromDek(mockState.ownerId, vaultV2, dek2));
    const afterSwap = await listTasks(config);
    expect(afterSwap).toHaveLength(1);
    expect(afterSwap[0]!.title).toBe('Before Rotation');
  });

  it('fails closed with vault_missing when E2EE credentials are configured or server requires E2EE but returns no vault', async () => {
    const dek = randomBytes(32);
    const keyPath = join(tempDir, 'downgrade-key.json');
    const vaultV1 = makeVault(dek, { key_version: 1 });
    writeMcpKeyFile(keyPath, buildKeyFilePayloadFromDek(mockState.ownerId, vaultV1, dek));

    // Hostile or misrouted server reports hasVault:false while client has a configured key file -> must NOT fall back to plaintext
    mockState.vault = null;
    mockState.accountModeOverride = 'legacy_opt_in';
    const configWithKey: GsdConfig = {
      pocketBaseUrl: 'http://127.0.0.1:8090',
      authToken: 'valid-token',
      encryptionKeyFile: keyPath,
    };
    await expect(listTasks(configWithKey)).rejects.toMatchObject({ code: 'vault_missing' });
    await expect(createTask(configWithKey, { title: 'Never Plaintext', urgent: true, important: true })).rejects.toMatchObject({
      code: 'vault_missing',
    });

    // Even with no key configured, e2ee_required / new_e2ee_default with no vault refuses plaintext
    const configNoKey: GsdConfig = {
      pocketBaseUrl: 'http://127.0.0.1:8090',
      authToken: 'valid-token',
    };
    mockState.accountModeOverride = 'e2ee_required';
    await expect(listTasks(configNoKey)).rejects.toMatchObject({ code: 'vault_missing' });
    mockState.accountModeOverride = 'new_e2ee_default';
    await expect(listTasks(configNoKey)).rejects.toMatchObject({ code: 'vault_missing' });
    mockState.accountModeOverride = null;
  });
});
