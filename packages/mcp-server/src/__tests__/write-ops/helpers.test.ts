import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GsdConfig, Task } from '../../types.js';

const mocks = vi.hoisted(() => {
  const tasks = {
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getFirstListItem: vi.fn(),
    getFullList: vi.fn(),
    getOne: vi.fn(),
  };
  const encryptedTasks = {
    create: vi.fn(),
    getFirstListItem: vi.fn(),
    getFullList: vi.fn(),
    getOne: vi.fn(),
  };
  const users = { authRefresh: vi.fn() };
  const pb = {
    send: vi.fn(async () => undefined),
    authStore: { token: 'token', record: { id: 'owner-1' } as { id: string } | null },
    collection: vi.fn((name: string) =>
      name === 'users' ? users : name === 'encrypted_tasks' ? encryptedTasks : tasks
    ),
  };
  return {
    tasks,
    encryptedTasks,
    users,
    pb,
    getPocketBase: vi.fn(() => pb),
    requireUsersPrincipal: vi.fn(),
    confirmUsersPrincipal: vi.fn(),
    resolveAccountEncryption: vi.fn(),
    invalidate: vi.fn(),
    taskToPBFields: vi.fn((..._args: unknown[]): unknown => ({ mapped: true })),
    actualTaskToPBFields: null as null | typeof import('../../types.js').taskToPBFields,
  };
});

vi.mock('../../pocketbase-client.js', () => ({
  getPocketBase: mocks.getPocketBase,
  requireUsersPrincipal: mocks.requireUsersPrincipal,
  confirmUsersPrincipal: mocks.confirmUsersPrincipal,
}));

vi.mock('../../cache.js', () => ({
  getTaskCache: () => ({ invalidate: mocks.invalidate }),
}));

vi.mock('../../e2ee/vault.js', () => ({
  resolveAccountEncryption: mocks.resolveAccountEncryption,
}));

vi.mock('../../types.js', async () => {
  const actual = await vi.importActual<typeof import('../../types.js')>('../../types.js');
  mocks.actualTaskToPBFields = actual.taskToPBFields;
  return { ...actual, taskToPBFields: mocks.taskToPBFields };
});

import { McpE2eeError } from '../../e2ee/crypto.js';
import { decryptWireToPBTask, encryptTaskToWire } from '../../e2ee/wire.js';
import {
  createTaskInPB,
  deleteTaskInPB,
  deleteTaskInPBById,
  deriveQuadrant,
  escapeFilterValue,
  fetchPBRecordIdsForTasks,
  fetchPBSnapshotForTasks,
  fetchSinglePBTaskFresh,
  generateTaskId,
  getAuthInfo,
  updateTaskInPB,
  updateTaskInPBById,
  updateTaskDependenciesInPBById,
} from '../../write-ops/helpers.js';

const config = {
  pocketBaseUrl: 'http://example.invalid',
  authToken: 'token',
} as GsdConfig;

const task = {
  id: 'task-1',
  title: 'Task',
  description: '',
  urgent: false,
  important: false,
  quadrant: 'not-urgent-not-important',
  completed: false,
  tags: [],
  subtasks: [],
  recurrence: 'none',
  dependencies: [],
  createdAt: '2026-04-01T00:00:00Z',
  updatedAt: '2026-04-01T00:00:00Z',
} satisfies Task;

function pbRecord(id = 'record-1', taskId = 'task-1') {
  return {
    id,
    task_id: taskId,
    client_updated_at: '2026-04-01T00:00:00Z',
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.taskToPBFields.mockReturnValue({ mapped: true });
  mocks.pb.authStore.token = 'token';
  mocks.pb.authStore.record = { id: 'owner-1' };
  mocks.tasks.create.mockResolvedValue(pbRecord());
  mocks.tasks.update.mockResolvedValue(pbRecord());
  mocks.tasks.delete.mockResolvedValue(true);
  mocks.tasks.getFirstListItem.mockResolvedValue(pbRecord());
  mocks.tasks.getFullList.mockResolvedValue([]);
  mocks.tasks.getOne.mockResolvedValue(pbRecord());
  mocks.encryptedTasks.create.mockResolvedValue(pbRecord());
  mocks.encryptedTasks.getFirstListItem.mockResolvedValue(pbRecord());
  mocks.encryptedTasks.getFullList.mockResolvedValue([]);
  mocks.encryptedTasks.getOne.mockResolvedValue(pbRecord());
  mocks.users.authRefresh.mockResolvedValue({});
  mocks.requireUsersPrincipal.mockResolvedValue({ pb: mocks.pb, ownerId: 'owner-1' });
  mocks.confirmUsersPrincipal.mockResolvedValue(undefined);
  mocks.resolveAccountEncryption.mockResolvedValue({
    mode: 'plaintext',
    ownerId: 'owner-1',
    status: { hasVault: false, enrollEnabled: false, accountMode: 'legacy_opt_in', vault: null },
  });
});

describe('filter and identity helpers', () => {
  it('escapes backslashes then double quotes so a value stays a single filter literal', () => {
    expect(escapeFilterValue('a"b\\c')).toBe('a\\"b\\\\c');
  });

  it('returns plain values unchanged and accepts the exact length limit', () => {
    expect(escapeFilterValue('task-123_abc')).toBe('task-123_abc');
    expect(() => escapeFilterValue('x'.repeat(500))).not.toThrow();
  });

  it('rejects a filter value above the maximum length', () => {
    expect(() => escapeFilterValue('x'.repeat(501))).toThrow(/length/i);
  });

  it('generates an id without the global crypto object, as on Node 18', () => {
    // Node 18 exposes globalThis.crypto only behind --experimental-global-webcrypto.
    vi.stubGlobal('crypto', undefined);
    try {
      expect(generateTaskId()).toMatch(/^[a-f0-9]{32}$/);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('generates a compact UUID and derives every quadrant', () => {
    expect(generateTaskId()).toMatch(/^[a-f0-9]{32}$/);
    expect(deriveQuadrant(true, true)).toBe('urgent-important');
    expect(deriveQuadrant(false, true)).toBe('not-urgent-important');
    expect(deriveQuadrant(true, false)).toBe('urgent-not-important');
    expect(deriveQuadrant(false, false)).toBe('not-urgent-not-important');
  });
});

describe('PocketBase mutation helpers', () => {
  it('sends the caller snapshot as an atomic server precondition', async () => {
    await updateTaskInPBById(config, 'record-2', task, 'owner-1', 'device-1', 'observed-v1');
    expect(mocks.pb.send).toHaveBeenCalledWith('/api/gsd/tasks/record-2', {
      method: 'PATCH', body: { expected_version: 'observed-v1', data: { mapped: true } },
    });
    expect(mocks.tasks.update).not.toHaveBeenCalled();

    // Plaintext conditionalMutation bumps equal client_updated_at by +1ms (both ISO and non-ISO fallback)
    mocks.pb.send.mockClear();
    mocks.taskToPBFields.mockReturnValueOnce({ client_updated_at: '2026-04-01T00:00:00.000Z' });
    await updateTaskInPBById(config, 'record-2', task, 'owner-1', 'device-1', '2026-04-01T00:00:00.000Z');
    expect(mocks.pb.send).toHaveBeenCalledWith('/api/gsd/tasks/record-2', {
      method: 'PATCH',
      body: {
        expected_version: '2026-04-01T00:00:00.000Z',
        data: { client_updated_at: '2026-04-01T00:00:00.001Z' },
      },
    });

    mocks.pb.send.mockClear();
    mocks.taskToPBFields.mockReturnValueOnce({ client_updated_at: 'not-a-date' });
    await updateTaskInPBById(config, 'record-2', task, 'owner-1', 'device-1', 'not-a-date');
    const fallbackArgs = mocks.pb.send.mock.calls[0] as unknown as [string, { body: { data: { client_updated_at: string } } }];
    expect(fallbackArgs[1].body.data.client_updated_at).not.toBe('not-a-date');
  });

  it('creates mapped fields and invalidates the task cache', async () => {
    await createTaskInPB(config, task, 'owner-1', 'device-1');

    expect(mocks.taskToPBFields).toHaveBeenCalledWith(task, 'owner-1', 'device-1');
    expect(mocks.tasks.create).toHaveBeenCalledWith({ mapped: true });
    expect(mocks.invalidate).toHaveBeenCalledOnce();
  });

  it('looks up, updates, and invalidates by client task id', async () => {
    await updateTaskInPB(config, { ...task, id: 'quote"id' }, 'owner-1', 'device-1', 'observed-v1');

    expect(mocks.tasks.getFirstListItem).toHaveBeenCalledWith('task_id = "quote\\"id"');
    expect(mocks.pb.send).toHaveBeenCalledWith('/api/gsd/tasks/record-1', { method: 'PATCH', body: { expected_version: 'observed-v1', data: { mapped: true } } });
    expect(mocks.invalidate).toHaveBeenCalledOnce();
  });

  it('deletes by client task id, maps only 404, and preserves retryable status errors', async () => {
    await deleteTaskInPB(config, 'task-1', 'observed-v1');
    expect(mocks.pb.send).toHaveBeenCalledWith('/api/gsd/tasks/record-1', { method: 'DELETE', body: { expected_version: 'observed-v1' } });
    expect(mocks.invalidate).toHaveBeenCalledOnce();

    mocks.tasks.getFirstListItem.mockRejectedValueOnce({ status: 404 });
    await expect(deleteTaskInPB(config, 'missing', 'observed-v1')).rejects.toThrow(
      'Task not found in PocketBase: missing'
    );
    expect(mocks.confirmUsersPrincipal).toHaveBeenCalledWith(config);

    const rateLimited = { status: 429, response: { retryAfterMs: 2000 } };
    mocks.tasks.getFirstListItem.mockRejectedValueOnce(rateLimited);
    await expect(deleteTaskInPB(config, 'rate-limited', 'observed-v1')).rejects.toBe(rateLimited);
  });

  it('updates and deletes by known record id without invalidating the batch cache', async () => {
    await updateTaskInPBById(config, 'record-2', task, 'owner-1', 'device-1', 'observed-v1');
    await deleteTaskInPBById(config, 'record-2', 'observed-v1');

    expect(mocks.pb.send).toHaveBeenCalledWith('/api/gsd/tasks/record-2', { method: 'PATCH', body: { expected_version: 'observed-v1', data: { mapped: true } } });
    expect(mocks.pb.send).toHaveBeenCalledWith('/api/gsd/tasks/record-2', { method: 'DELETE', body: { expected_version: 'observed-v1' } });
    expect(mocks.invalidate).not.toHaveBeenCalled();
  });

  it('patches only dependency metadata by known record id', async () => {
    await updateTaskDependenciesInPBById(
      config,
      'record-2',
      ['dependency-1'],
      '2026-08-10T15:00:00.000Z',
      'device-1',
      'observed-v1'
    );

    expect(mocks.pb.send).toHaveBeenCalledWith('/api/gsd/tasks/record-2', { method: 'PATCH', body: { expected_version: 'observed-v1', data: {
      dependencies: ['dependency-1'],
      client_updated_at: '2026-08-10T15:00:00.000Z',
      device_id: 'device-1',
    } } });
    expect(mocks.invalidate).not.toHaveBeenCalled();
  });
});

describe('fresh read helpers', () => {
  it('returns a fresh record snapshot', async () => {
    const result = await fetchSinglePBTaskFresh(config, 'task-1');

    expect(result).toEqual({
      pbRecordId: 'record-1',
      clientUpdatedAt: '2026-04-01T00:00:00Z',
      record: pbRecord(),
    });
  });

  it('returns null only for a true 404 and rethrows other failures', async () => {
    mocks.tasks.getFirstListItem.mockRejectedValueOnce({ status: 404 });
    await expect(fetchSinglePBTaskFresh(config, 'missing')).resolves.toBeNull();

    const unauthorized = { status: 401 };
    mocks.tasks.getFirstListItem.mockRejectedValueOnce(unauthorized);
    await expect(fetchSinglePBTaskFresh(config, 'private')).rejects.toBe(unauthorized);
  });

  // A refused token reads as a guest, and a guest gets a 404 for every record.
  it('confirms the token before a 404 counts as "not found"', async () => {
    mocks.tasks.getFirstListItem.mockRejectedValueOnce({ status: 404 });
    await fetchSinglePBTaskFresh(config, 'missing');
    expect(mocks.confirmUsersPrincipal).toHaveBeenCalledWith(config);

    vi.clearAllMocks();
    mocks.tasks.getFirstListItem.mockRejectedValueOnce({ status: 429 });
    await expect(fetchSinglePBTaskFresh(config, 'rate-limited')).rejects.toEqual({ status: 429 });
    expect(mocks.confirmUsersPrincipal).not.toHaveBeenCalled();
  });

  it('raises the sign-in error for a 404 under a refused token', async () => {
    const signIn = new Error('Not authenticated as a normal users-collection account');
    mocks.confirmUsersPrincipal.mockRejectedValue(signIn);
    mocks.tasks.getFirstListItem.mockRejectedValue({ status: 404 });

    await expect(fetchSinglePBTaskFresh(config, 'task-1')).rejects.toBe(signIn);
    await expect(deleteTaskInPB(config, 'task-1', 'observed-v1')).rejects.toBe(signIn);
    expect(mocks.tasks.delete).not.toHaveBeenCalled();
  });

  it('confirms the token when a batch snapshot finds none of its tasks', async () => {
    await fetchPBSnapshotForTasks(config, ['task-1']);
    expect(mocks.confirmUsersPrincipal).toHaveBeenCalledWith(config);

    vi.clearAllMocks();
    mocks.tasks.getFullList.mockResolvedValueOnce([pbRecord('record-1', 'task-1')]);
    await fetchPBSnapshotForTasks(config, ['task-1', 'task-2']);
    expect(mocks.confirmUsersPrincipal).not.toHaveBeenCalled();
  });

  it('fetches a batch snapshot in one escaped filter request', async () => {
    mocks.tasks.getFullList.mockResolvedValueOnce([
      pbRecord('record-1', 'task-1'),
      pbRecord('record-2', 'task-2'),
    ]);

    const result = await fetchPBSnapshotForTasks(config, ['task-1', 'task-2']);

    expect(mocks.tasks.getFullList).toHaveBeenCalledWith({
      filter: 'task_id = "task-1" || task_id = "task-2"',
    });
    expect(result.get('task-2')?.pbRecordId).toBe('record-2');
  });

  it('short-circuits empty snapshots and record-id batches', async () => {
    await expect(fetchPBSnapshotForTasks(config, [])).resolves.toEqual(new Map());
    await expect(fetchPBRecordIdsForTasks(config, [])).resolves.toEqual(new Map());
    expect(mocks.tasks.getFullList).not.toHaveBeenCalled();
  });

  it('fetches record ids with a minimal field projection', async () => {
    mocks.tasks.getFullList.mockResolvedValueOnce([
      pbRecord('record-1', 'task-1'),
      pbRecord('record-2', 'task-2'),
    ]);

    const result = await fetchPBRecordIdsForTasks(config, ['task-1', 'task-2']);

    expect(mocks.tasks.getFullList).toHaveBeenCalledWith({
      filter: 'task_id = "task-1" || task_id = "task-2"',
      fields: 'id,task_id,client_updated_at',
    });
    expect(result).toEqual(
      new Map([
        ['task-1', 'record-1'],
        ['task-2', 'record-2'],
      ])
    );
  });
});

describe('auth hydration', () => {
  it('uses an already hydrated owner record', async () => {
    await expect(getAuthInfo(config)).resolves.toEqual({
      ownerId: 'owner-1',
      deviceId: 'mcp-server',
    });
    expect(mocks.requireUsersPrincipal).toHaveBeenCalledWith(config);
  });

  it('uses the owner returned by principal attestation', async () => {
    mocks.requireUsersPrincipal.mockResolvedValueOnce({
      pb: mocks.pb,
      ownerId: 'owner-refreshed',
    });

    await expect(getAuthInfo(config)).resolves.toEqual({
      ownerId: 'owner-refreshed',
      deviceId: 'mcp-server',
    });
  });

  it('propagates principal attestation failures without fallback', async () => {
    const error = new Error('Not authenticated as a normal users-collection account');
    mocks.requireUsersPrincipal.mockRejectedValueOnce(error);

    await expect(getAuthInfo(config)).rejects.toBe(error);
  });
});

describe('E2EE write-ops helpers', () => {
  const dekBytes = Buffer.alloc(32, 0x42);

  function enableE2eeMode(keyVersion = 2) {
    mocks.taskToPBFields.mockImplementation((...args: unknown[]) =>
      mocks.actualTaskToPBFields!(args[0] as Task, args[1] as string, args[2] as string)
    );
    mocks.resolveAccountEncryption.mockResolvedValue({
      mode: 'e2ee',
      ownerId: 'owner-1',
      dekBytes,
      vault: { id: 'vault-1', vault_uuid: '11111111-2222-4333-8444-555555555555', state: 'active', key_version: keyVersion, vault_version: 1 },
      status: { hasVault: true, enrollEnabled: true, accountMode: 'e2ee', vault: null },
    });
  }

  function encryptedWireRecord(overrideTask: Task = task, id = 'enc-1', keyVersion = 2) {
    const wire = encryptTaskToWire(overrideTask, 'owner-1', 'mcp-server', dekBytes, keyVersion);
    return {
      id,
      ...wire,
      created: '2026-04-01 00:00:00.000Z',
      updated: '2026-04-01 00:00:00.000Z',
    };
  }

  it('creates encrypted tasks, invalidates cache, and maps 409 conflicts to vault_conflict', async () => {
    enableE2eeMode(2);
    await createTaskInPB(config, task, 'owner-1', 'mcp-server');

    expect(mocks.encryptedTasks.create).toHaveBeenCalledTimes(1);
    const createdWire = mocks.encryptedTasks.create.mock.calls[0][0];
    expect(createdWire.key_version).toBe(2);
    expect(decryptWireToPBTask({ id: 'enc-1', created: '', updated: '', ...createdWire }, dekBytes).title).toBe('Task');
    expect(mocks.invalidate).toHaveBeenCalledOnce();

    mocks.encryptedTasks.create.mockRejectedValueOnce(Object.assign(new Error('conflict'), { status: 409 }));
    await expect(createTaskInPB(config, task, 'owner-1', 'mcp-server')).rejects.toMatchObject({
      code: 'vault_conflict',
    });

    const serverErr = Object.assign(new Error('boom'), { status: 500 });
    mocks.encryptedTasks.create.mockRejectedValueOnce(serverErr);
    await expect(createTaskInPB(config, task, 'owner-1', 'mcp-server')).rejects.toBe(serverErr);
  });

  it('fetches and decrypts single and batched encrypted snapshots and record ids', async () => {
    enableE2eeMode(2);
    const wire1 = encryptedWireRecord(task, 'enc-1', 2);
    const wire2 = encryptedWireRecord({ ...task, id: 'task-2', title: 'Second' }, 'enc-2', 2);

    mocks.encryptedTasks.getFirstListItem.mockResolvedValueOnce(wire1);
    const fresh = await fetchSinglePBTaskFresh(config, 'task-1');
    expect(fresh?.pbRecordId).toBe('enc-1');
    expect(fresh?.record.title).toBe('Task');

    // A decrypt failure (McpE2eeError) rethrows directly without falling into 404 confirmation
    mocks.encryptedTasks.getFirstListItem.mockResolvedValueOnce({ ...wire1, ciphertext: 'corrupted' });
    await expect(fetchSinglePBTaskFresh(config, 'task-1')).rejects.toBeInstanceOf(McpE2eeError);
    expect(mocks.confirmUsersPrincipal).not.toHaveBeenCalled();

    // Batch snapshot in E2EE mode (non-empty and empty confirmUsersPrincipal branch)
    mocks.encryptedTasks.getFullList.mockResolvedValueOnce([wire1, wire2]);
    const snap = await fetchPBSnapshotForTasks(config, ['task-1', 'task-2']);
    expect(snap.get('task-2')?.record.title).toBe('Second');
    expect(mocks.confirmUsersPrincipal).not.toHaveBeenCalled();

    mocks.encryptedTasks.getFullList.mockResolvedValueOnce([]);
    const emptySnap = await fetchPBSnapshotForTasks(config, ['missing-1']);
    expect(emptySnap.size).toBe(0);
    expect(mocks.confirmUsersPrincipal).toHaveBeenCalledWith(config);

    // Record IDs lookup queries encrypted_tasks
    mocks.encryptedTasks.getFullList.mockResolvedValueOnce([wire1]);
    const ids = await fetchPBRecordIdsForTasks(config, ['task-1']);
    expect(ids.get('task-1')).toBe('enc-1');
  });

  it('updates, bumps equal CAS timestamps before encrypting, deletes, and updates dependencies in E2EE mode', async () => {
    enableE2eeMode(2);
    const wire1 = encryptedWireRecord({ ...task, dependencies: ['dep-a', 'dep-b'] }, 'enc-1', 2);

    // updateTaskInPB looks up record id from encrypted_tasks and bumps equal client_updated_at by +1ms
    mocks.encryptedTasks.getFirstListItem.mockResolvedValueOnce({ id: 'enc-1' });
    await updateTaskInPB(config, task, 'owner-1', 'mcp-server', task.updatedAt);
    expect(mocks.pb.send).toHaveBeenCalledWith(
      '/api/gsd/encrypted-tasks/enc-1',
      expect.objectContaining({ method: 'PATCH' })
    );
    const patchArgs = mocks.pb.send.mock.calls[0] as unknown as [string, { body: { expected_version: string; data: ReturnType<typeof encryptTaskToWire> } }];
    const patchBody = patchArgs[1].body;
    expect(patchBody.data.client_updated_at).toBe('2026-04-01T00:00:00.001Z');
    // Verify ciphertext AAD matches the bumped client_updated_at
    expect(decryptWireToPBTask({ id: 'enc-1', created: '', updated: '', ...patchBody.data }, dekBytes).title).toBe('Task');

    // deleteTaskInPB & deleteTaskInPBById send DELETE to /api/gsd/encrypted-tasks/{id}
    mocks.pb.send.mockClear();
    mocks.encryptedTasks.getFirstListItem.mockResolvedValueOnce({ id: 'enc-1' });
    await deleteTaskInPB(config, 'task-1', '2026-04-01T00:00:00.001Z');
    expect(mocks.pb.send).toHaveBeenCalledWith('/api/gsd/encrypted-tasks/enc-1', {
      method: 'DELETE',
      body: { expected_version: '2026-04-01T00:00:00.001Z' },
    });

    // updateTaskDependenciesInPBById decrypts, strips deps, re-encrypts with +1ms bump
    mocks.pb.send.mockClear();
    mocks.encryptedTasks.getOne.mockResolvedValueOnce(wire1);
    await updateTaskDependenciesInPBById(
      config,
      'enc-1',
      ['dep-b'],
      '2026-04-01T00:00:00Z',
      'mcp-server',
      '2026-04-01T00:00:00Z'
    );
    const depArgs = mocks.pb.send.mock.calls[0] as unknown as [string, { body: { data: ReturnType<typeof encryptTaskToWire> } }];
    const depBody = depArgs[1].body;
    expect(decryptWireToPBTask({ id: 'enc-1', created: '', updated: '', ...depBody.data }, dekBytes).dependencies).toEqual(['dep-b']);

    // 409 conflict on encrypted PATCH maps to McpE2eeError('vault_conflict')
    mocks.pb.send.mockRejectedValueOnce(Object.assign(new Error('rotating'), { status: 409 }));
    await expect(
      updateTaskInPBById(config, 'enc-1', task, 'owner-1', 'mcp-server', '2026-04-01T00:00:00Z')
    ).rejects.toMatchObject({ code: 'vault_conflict' });
  });
});
