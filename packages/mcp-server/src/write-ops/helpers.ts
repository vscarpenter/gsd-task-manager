import { randomUUID } from 'node:crypto';
import type { GsdConfig, PBTask } from '../types.js';
import { pbTaskSnapshotFields, pbTaskToTask, taskDependencyPatchToPBFields, taskToPBFields } from '../types.js';
import type { Task } from '../types.js';
import { confirmUsersPrincipal, getPocketBase, requireUsersPrincipal } from '../pocketbase-client.js';
import { getTaskCache } from '../cache.js';
import { McpE2eeError } from '../e2ee/crypto.js';
import { resolveAccountEncryption } from '../e2ee/vault.js';
import {
  decryptWireToPBTask,
  encryptTaskToWire,
  type EncryptedPBTaskRecord,
  type EncryptedTaskWriteBody,
} from '../e2ee/wire.js';

/** Maximum allowed length for filter values, mirroring lib/sync/pb-sync-helpers.ts. */
const MAX_FILTER_VALUE_LENGTH = 500;

/**
 * Escape a string value for safe use in PocketBase filter expressions.
 * Escaping `\` then `"` keeps the value a single quoted literal (no injection);
 * the length cap is defense-in-depth against a pathologically long value
 * reaching the PB filter parser.
 */
export function escapeFilterValue(value: string): string {
  if (value.length > MAX_FILTER_VALUE_LENGTH) {
    throw new Error(`Filter value exceeds maximum length of ${MAX_FILTER_VALUE_LENGTH}`);
  }
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

export function generateTaskId(): string {
  // From node:crypto, not the global: Node 18 has no global crypto without a flag.
  const uuid = randomUUID();
  return uuid.replace(/-/g, '');
}

export function deriveQuadrant(urgent: boolean, important: boolean): string {
  if (urgent && important) return 'urgent-important';
  if (!urgent && important) return 'not-urgent-important';
  if (urgent && !important) return 'urgent-not-important';
  return 'not-urgent-not-important';
}

function computeGuardedClientUpdatedAt(candidate: string, expectedVersion: string): string {
  if (candidate !== expectedVersion) return candidate;
  const parsed = Date.parse(expectedVersion);
  return new Date(Number.isFinite(parsed) ? parsed + 1 : Date.now() + 1).toISOString();
}

function rethrowEncryptedWriteConflict(error: unknown): never {
  const status = (error as { status?: unknown } | null)?.status;
  if (status === 409) {
    throw new McpE2eeError(
      'vault_conflict',
      'Encrypted write rejected because vault key rotation or a key version change is in progress. Retry after rotation completes or re-run gsd-mcp-server --setup.'
    );
  }
  throw error;
}

export async function createTaskInPB(
  config: GsdConfig,
  task: Task,
  ownerId: string,
  deviceId: string
): Promise<void> {
  const pb = getPocketBase(config);
  const enc = await resolveAccountEncryption(config);

  if (enc.mode === 'e2ee') {
    const wire = encryptTaskToWire(task, ownerId, deviceId, enc.dekBytes, enc.vault.key_version);
    try {
      await pb.collection('encrypted_tasks').create(wire);
    } catch (error) {
      rethrowEncryptedWriteConflict(error);
    }
    getTaskCache().invalidate();
    return;
  }

  const fields = taskToPBFields(task, ownerId, deviceId);
  await pb.collection('tasks').create(fields);

  getTaskCache().invalidate();
}

/**
 * Update a task in PocketBase (looks up by task_id)
 */
export async function updateTaskInPB(
  config: GsdConfig,
  task: Task,
  ownerId: string,
  deviceId: string,
  expectedVersion: string
): Promise<void> {
  const pbRecordId = await findPBRecordId(config, task.id);
  await updateTaskInPBById(config, pbRecordId, task, ownerId, deviceId, expectedVersion);

  getTaskCache().invalidate();
}

/**
 * Delete a task in PocketBase (looks up by task_id)
 */
export async function deleteTaskInPB(
  config: GsdConfig,
  taskId: string,
  expectedVersion: string
): Promise<void> {
  const pbRecordId = await findPBRecordId(config, taskId);
  await deleteTaskInPBById(config, pbRecordId, expectedVersion);

  getTaskCache().invalidate();
}

/**
 * A refused token reads as a guest, and a guest gets a 404 for every record,
 * so a 404 means "not found" only once the token is confirmed.
 */
async function isConfirmedNotFound(config: GsdConfig, error: unknown): Promise<boolean> {
  if ((error as { status?: unknown } | null)?.status !== 404) return false;
  await confirmUsersPrincipal(config);
  return true;
}

async function findPBRecordId(config: GsdConfig, taskId: string): Promise<string> {
  const pb = getPocketBase(config);
  const enc = await resolveAccountEncryption(config);
  const collection = enc.mode === 'e2ee' ? 'encrypted_tasks' : 'tasks';

  try {
    const record = await pb.collection(collection).getFirstListItem<{ id: string }>(
      `task_id = "${escapeFilterValue(taskId)}"`
    );
    return record.id;
  } catch (error) {
    if (await isConfirmedNotFound(config, error)) {
      throw new Error(`Task not found in PocketBase: ${taskId}`);
    }
    throw error;
  }
}

/**
 * Fetch a single PocketBase task record by its client task_id, bypassing any
 * cache. Returns null if the record does not exist.
 *
 * Used by updateTask + bulk operations to read a fresh `client_updated_at`
 * snapshot for LWW precondition checks. The task cache is intentionally NOT
 * consulted here — a stale snapshot would defeat the conflict detection.
 */
export async function fetchSinglePBTaskFresh(
  config: GsdConfig,
  taskId: string
): Promise<{ pbRecordId: string; clientUpdatedAt: string; record: PBTask } | null> {
  const pb = getPocketBase(config);
  const enc = await resolveAccountEncryption(config);
  try {
    if (enc.mode === 'e2ee') {
      const wire = await pb
        .collection('encrypted_tasks')
        .getFirstListItem<EncryptedPBTaskRecord>(`task_id = "${escapeFilterValue(taskId)}"`);
      const record = decryptWireToPBTask(wire, enc.dekBytes);
      return {
        pbRecordId: wire.id,
        clientUpdatedAt: wire.client_updated_at,
        record,
      };
    }

    const record = await pb
      .collection('tasks')
      .getFirstListItem<PBTask>(`task_id = "${escapeFilterValue(taskId)}"`);
    return {
      pbRecordId: record.id,
      clientUpdatedAt: pbTaskSnapshotFields(record).clientUpdatedAt,
      record,
    };
  } catch (err) {
    if (err instanceof McpE2eeError) throw err;
    // PocketBase's ClientResponseError surfaces an HTTP status. Only treat a
    // true 404 as "not found" (return null). Any other status — 401 auth, 5xx,
    // network failure — must propagate; otherwise downstream code would
    // misreport it as "task deleted between read and write" and the LLM may
    // try to recreate a task that still exists.
    if (await isConfirmedNotFound(config, err)) return null;
    throw err;
  }
}

/**
 * Pre-fetch fresh PocketBase records for a batch of client task ids in a
 * single request. Returns a map keyed by client task_id.
 *
 * Returns the full PBTask record (not just identifiers) so the caller can both
 * derive task content via `pbTaskToTask` AND use `client_updated_at` for LWW
 * conflict detection. This deliberately bypasses the task cache.
 */
export async function fetchPBSnapshotForTasks(
  config: GsdConfig,
  taskIds: string[]
): Promise<Map<string, { pbRecordId: string; clientUpdatedAt: string; record: PBTask }>> {
  const map = new Map<
    string,
    { pbRecordId: string; clientUpdatedAt: string; record: PBTask }
  >();
  if (taskIds.length === 0) return map;

  const pb = getPocketBase(config);
  const enc = await resolveAccountEncryption(config);
  const filter = taskIds
    .map((id) => `task_id = "${escapeFilterValue(id)}"`)
    .join(' || ');

  if (enc.mode === 'e2ee') {
    const encrypted = await pb.collection('encrypted_tasks').getFullList<EncryptedPBTaskRecord>({ filter });
    if (encrypted.length === 0) await confirmUsersPrincipal(config);
    for (const wire of encrypted) {
      const record = decryptWireToPBTask(wire, enc.dekBytes);
      map.set(wire.task_id, {
        pbRecordId: wire.id,
        clientUpdatedAt: wire.client_updated_at,
        record,
      });
    }
    return map;
  }

  const records = await pb.collection('tasks').getFullList<PBTask>({ filter });
  // A refused token lists nothing, so finding none of the tasks needs a confirmed token.
  if (records.length === 0) await confirmUsersPrincipal(config);
  for (const record of records) {
    const snapshot = pbTaskSnapshotFields(record);
    map.set(snapshot.taskId, {
      pbRecordId: record.id,
      clientUpdatedAt: snapshot.clientUpdatedAt,
      record,
    });
  }
  return map;
}

/**
 * Pre-fetch PocketBase record ids for a batch of client task ids in a single
 * request. Avoids the N+1 lookup pattern when bulk-updating many tasks.
 */
export async function fetchPBRecordIdsForTasks(
  config: GsdConfig,
  taskIds: string[]
): Promise<Map<string, string>> {
  if (taskIds.length === 0) return new Map();

  const pb = getPocketBase(config);
  const enc = await resolveAccountEncryption(config);
  const collection = enc.mode === 'e2ee' ? 'encrypted_tasks' : 'tasks';
  const filter = taskIds
    .map((id) => `task_id = "${escapeFilterValue(id)}"`)
    .join(' || ');

  const records = await pb.collection(collection).getFullList<PBTask>({
    filter,
    fields: 'id,task_id,client_updated_at',
  });

  const map = new Map<string, string>();
  for (const record of records) {
    map.set(pbTaskSnapshotFields(record).taskId, record.id);
  }
  return map;
}

/**
 * Update a task by known PocketBase record id (skips the per-task lookup that
 * updateTaskInPB performs). Used by bulk-operations which pre-fetches ids.
 *
 * Cache contract: unlike updateTaskInPB, this does NOT invalidate the task
 * cache — the caller must call getTaskCache().invalidate() after its batch so
 * subsequent reads don't serve stale data.
 */
export async function updateTaskInPBById(
  config: GsdConfig,
  pbRecordId: string,
  task: Task,
  ownerId: string,
  deviceId: string,
  expectedVersion: string
): Promise<void> {
  const enc = await resolveAccountEncryption(config);
  if (enc.mode === 'e2ee') {
    // Compute the +1ms CAS bump BEFORE encrypting so the AAD's client_updated_at
    // matches the exact wire client_updated_at sent to PocketBase.
    const guardedVersion = computeGuardedClientUpdatedAt(task.updatedAt, expectedVersion);
    const wire = encryptTaskToWire(
      task,
      ownerId,
      deviceId,
      enc.dekBytes,
      enc.vault.key_version,
      guardedVersion
    );
    await conditionalEncryptedMutation(config, pbRecordId, 'PATCH', expectedVersion, wire);
    return;
  }

  const fields = taskToPBFields(task, ownerId, deviceId);
  await conditionalMutation(config, pbRecordId, 'PATCH', expectedVersion, fields);
}

/**
 * Delete a task by known PocketBase record id (skips the per-task lookup).
 */
export async function deleteTaskInPBById(
  config: GsdConfig,
  pbRecordId: string,
  expectedVersion: string
): Promise<void> {
  const enc = await resolveAccountEncryption(config);
  if (enc.mode === 'e2ee') {
    await conditionalEncryptedMutation(config, pbRecordId, 'DELETE', expectedVersion);
    return;
  }

  await conditionalMutation(config, pbRecordId, 'DELETE', expectedVersion);
}

export async function updateTaskDependenciesInPBById(
  config: GsdConfig,
  pbRecordId: string,
  dependencies: string[],
  clientUpdatedAt: string,
  deviceId: string,
  expectedVersion: string
): Promise<void> {
  const enc = await resolveAccountEncryption(config);
  if (enc.mode === 'e2ee') {
    const pb = getPocketBase(config);
    const wire = await pb.collection('encrypted_tasks').getOne<EncryptedPBTaskRecord>(pbRecordId);
    const current = pbTaskToTask(decryptWireToPBTask(wire, enc.dekBytes));
    const guardedVersion = computeGuardedClientUpdatedAt(clientUpdatedAt, expectedVersion);
    const updatedTask: Task = {
      ...current,
      dependencies,
      updatedAt: guardedVersion,
    };
    const body = encryptTaskToWire(
      updatedTask,
      enc.ownerId,
      deviceId,
      enc.dekBytes,
      enc.vault.key_version,
      guardedVersion
    );
    await conditionalEncryptedMutation(config, pbRecordId, 'PATCH', expectedVersion, body);
    return;
  }

  const fields = taskDependencyPatchToPBFields(dependencies, clientUpdatedAt, deviceId);
  await conditionalMutation(config, pbRecordId, 'PATCH', expectedVersion, fields);
}

/**
 * Get the current user's ID and device ID from PocketBase auth.
 *
 * When the MCP server is configured via GSD_AUTH_TOKEN, `getPocketBase` only
 * seeds `authStore.token`; the user record is null until we hydrate it. Reads
 * work header-only, but writes need `ownerId` for the `owner` field.
 */
export async function getAuthInfo(
  config: GsdConfig
): Promise<{ ownerId: string; deviceId: string }> {
  const { ownerId } = await requireUsersPrincipal(config);

  return {
    ownerId,
    deviceId: 'mcp-server', // MCP server always uses this device ID
  };
}

/** A missing contract fails closed; there is no unconditional mutation fallback. */
async function conditionalMutation(
  config: GsdConfig,
  recordId: string,
  method: 'PATCH' | 'DELETE',
  expectedVersion: string,
  data?: Partial<PBTask>
): Promise<void> {
  if (data?.client_updated_at === expectedVersion) {
    data = { ...data, client_updated_at: computeGuardedClientUpdatedAt(data.client_updated_at, expectedVersion) };
  }
  await getPocketBase(config).send(`/api/gsd/tasks/${encodeURIComponent(recordId)}`, {
    method, body: { expected_version: expectedVersion, ...(data ? { data } : {}) },
  });
}

async function conditionalEncryptedMutation(
  config: GsdConfig,
  recordId: string,
  method: 'PATCH' | 'DELETE',
  expectedVersion: string,
  data?: EncryptedTaskWriteBody
): Promise<void> {
  try {
    await getPocketBase(config).send(`/api/gsd/encrypted-tasks/${encodeURIComponent(recordId)}`, {
      method,
      body: { expected_version: expectedVersion, ...(data ? { data } : {}) },
    });
  } catch (error) {
    rethrowEncryptedWriteConflict(error);
  }
}
