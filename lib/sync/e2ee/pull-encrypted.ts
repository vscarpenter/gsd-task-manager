import type { RecordModel } from 'pocketbase';
import { getDb } from '@/lib/db';
import { createLogger } from '@/lib/logger';
import { toTrashedRecord } from '@/lib/trash';
import type { TaskRecord } from '@/lib/types';
import {
  assertSafeRecordId,
  confirmSessionIdentity,
  escapeFilterValue,
  holdsOffFarFutureRemote,
  isRemoteNewerThanArchive,
  mapOverLocalCopy,
  readClientUpdatedAt,
} from '../pb-sync-helpers';
import { classifyRemoteDeletion, isPendingSyncQueueItem } from '../queue';
import { forgetForResurrect, readRememberedTaskIds } from '../resurrect-ids';
import { assertSyncSessionCurrent } from '../sync-session';
import { pocketBaseToTaskRecord } from '../task-mapper';
import type { PBSyncConfig, SyncQueueItem } from '../types';
import type { NonExtractableDekHandle } from './constants';
import { decryptWireToRecordModel } from './payload';
import type { EncryptedTaskWireRecord } from './types';
import { fetchBoundedEncryptedTasks, fetchEncryptedTaskIndex } from './vault-api';

const logger = createLogger('SYNC_ENGINE');

const ENCRYPTED_CURSOR_OVERLAP_MS = 5_000;

function toPbSpaceUtc(ms: number): string {
  return new Date(ms).toISOString().replace('T', ' ');
}

function parsePbUtcMs(value: string | undefined): number {
  if (!value) return Number.NaN;
  return Date.parse(value.replace(' ', 'T'));
}

export async function reviveFailedQueueOnE2eeUnlock(ownerId: string): Promise<number> {
  const db = getDb();
  let revived = 0;
  await db.transaction('rw', [db.syncQueue, db.syncMetadata], async () => {
    await assertSyncSessionCurrent(ownerId);
    const rows = await db.syncQueue.toArray();
    for (const row of rows) {
      if (row.status !== 'failed') continue;
      // react-doctor-disable-next-line react-doctor/async-await-in-loop -- single atomic Dexie tx
      await db.syncQueue.update(row.id, {
        status: 'pending',
        retryCount: 0,
        lastError: undefined,
        failedAt: undefined,
      });
      revived += 1;
    }
    const config = (await db.syncMetadata.get('sync_config')) as PBSyncConfig | undefined;
    if (config && config.key === 'sync_config') {
      await db.syncMetadata.put({ ...config, lastClientUpdatedAt: null, lastEncryptedUpdatedAt: null });
    }
  });
  return revived;
}

interface DecryptedWireEntry {
  wire: EncryptedTaskWireRecord;
  record: RecordModel;
  task: TaskRecord;
}

async function shouldKeepLocalCopy(
  localTask: TaskRecord | undefined,
  merged: TaskRecord,
  rawUpdatedAt: string | undefined,
): Promise<boolean> {
  if (!localTask) return false;
  if (await holdsOffFarFutureRemote(rawUpdatedAt, localTask.id)) return true;
  return Date.parse(merged.updatedAt) <= Date.parse(localTask.updatedAt);
}

async function applyDecryptedRecord(
  db: ReturnType<typeof getDb>,
  entry: DecryptedWireEntry,
): Promise<number> {
  const { record, task } = entry;
  const rawUpdatedAt = readClientUpdatedAt(record);
  const archived = await db.archivedTasks.get(task.id);
  if (archived && !isRemoteNewerThanArchive(rawUpdatedAt, archived.archivedAt)) return 0;
  const deleted = await db.deletedTasks.get(task.id);
  if (deleted && !isRemoteNewerThanArchive(rawUpdatedAt, deleted.deletedAt)) return 0;

  const localTask = await db.tasks.get(task.id);
  const merged = mapOverLocalCopy(record, task, localTask, archived, deleted);
  if (!merged || (await shouldKeepLocalCopy(localTask, merged, rawUpdatedAt))) return 0;
  if (archived) await db.archivedTasks.delete(task.id);
  if (deleted) await db.deletedTasks.delete(task.id);
  if (localTask) await db.tasks.put(merged);
  else await db.tasks.add(merged);
  return 1;
}

function computeNextEncryptedCursor(applied: DecryptedWireEntry[], skippedCount: number): string | null {
  if (skippedCount > 0) return null;
  let maxMs = Number.NEGATIVE_INFINITY;
  for (const item of applied) {
    const ms = parsePbUtcMs(item.wire.updated);
    if (!Number.isNaN(ms)) maxMs = Math.max(maxMs, ms);
  }
  return Number.isFinite(maxMs) ? toPbSpaceUtc(Math.max(0, maxMs - ENCRYPTED_CURSOR_OVERLAP_MS)) : null;
}

async function decryptWireBatch(
  dek: NonExtractableDekHandle,
  wireRecords: EncryptedTaskWireRecord[],
): Promise<{ decrypted: DecryptedWireEntry[]; skippedCount: number }> {
  const decrypted: DecryptedWireEntry[] = [];
  let skippedCount = 0;
  for (const wire of wireRecords) {
    // react-doctor-disable-next-line react-doctor/async-await-in-loop -- sequential decryption bounds peak memory
    const record = await decryptWireToRecordModel(dek, wire);
    const task = record ? pocketBaseToTaskRecord(record, null) : null;
    if (!record || !task) skippedCount += 1;
    else decrypted.push({ wire, record, task });
  }
  return { decrypted, skippedCount };
}

export interface EncryptedPullResult {
  pulledCount: number;
  skippedCount: number;
  authenticated: boolean;
  maxObservedUpdated: string | null;
}

export async function pullEncryptedChanges(
  ownerId: string,
  lastEncryptedUpdatedAt: string | null,
  dek: NonExtractableDekHandle,
): Promise<EncryptedPullResult> {
  assertSafeRecordId(ownerId, 'ownerId');
  const filter = lastEncryptedUpdatedAt
    ? `owner = "${escapeFilterValue(ownerId)}" && updated >= "${escapeFilterValue(lastEncryptedUpdatedAt)}"`
    : `owner = "${escapeFilterValue(ownerId)}"`;

  const wireRecords = await fetchBoundedEncryptedTasks({ filter, sort: 'updated,id' });
  const { decrypted, skippedCount } = await decryptWireBatch(dek, wireRecords);

  const db = getDb();
  let pulledCount = 0;
  await db.transaction('rw', [db.tasks, db.archivedTasks, db.deletedTasks, db.syncQueue, db.syncMetadata], async () => {
    await assertSyncSessionCurrent(ownerId);
    for (const entry of decrypted) {
      // react-doctor-disable-next-line react-doctor/async-await-in-loop -- atomic Dexie transaction
      pulledCount += await applyDecryptedRecord(db, entry);
    }
  });
  if (skippedCount > 0) {
    logger.warn('Encrypted pull skipped undecryptable records; cursor frozen', { skippedCount });
  }
  return {
    pulledCount,
    skippedCount,
    authenticated: true,
    maxObservedUpdated: computeNextEncryptedCursor(decrypted, skippedCount),
  };
}

async function applyResurrectedEntry(
  db: ReturnType<typeof getDb>,
  taskId: string,
  entry: { record: RecordModel; task: TaskRecord },
): Promise<'retry' | 'done'> {
  if (await holdsOffFarFutureRemote(readClientUpdatedAt(entry.record), taskId)) return 'retry';
  const rows = await db.syncQueue.where('taskId').equals(taskId).toArray();
  if (rows.some((r) => r.operation === 'delete' && isPendingSyncQueueItem(r))) return 'retry';

  const local = await db.tasks.get(taskId);
  if (local) {
    const merged = pocketBaseToTaskRecord(entry.record, local);
    if (merged && Date.parse(merged.updatedAt) > Date.parse(local.updatedAt)) await db.tasks.put(merged);
    return 'done';
  }
  if (await db.archivedTasks.get(taskId)) return 'done';
  const trashed = await db.deletedTasks.get(taskId);
  if (!trashed) return 'done';
  await db.deletedTasks.delete(taskId);
  await db.tasks.put(pocketBaseToTaskRecord(entry.record, trashed) ?? entry.task);
  return 'done';
}

export async function resurrectEncryptedOnSight(
  ownerId: string,
  dek: NonExtractableDekHandle,
): Promise<void> {
  const remembered = await readRememberedTaskIds();
  if (remembered.length === 0) return;

  assertSafeRecordId(ownerId, 'ownerId');
  const records = await fetchBoundedEncryptedTasks({
    filter: `owner = "${escapeFilterValue(ownerId)}"`,
    sort: 'task_id,id',
  });
  await confirmSessionIdentity(ownerId);

  const byTaskId = new Map(records.map((r) => [r.task_id, r]));
  const retryIds: string[] = [];
  const decrypted = new Map<string, { record: RecordModel; task: TaskRecord }>();

  for (const taskId of remembered) {
    const wire = byTaskId.get(taskId);
    if (!wire) continue;
    // react-doctor-disable-next-line react-doctor/async-await-in-loop -- sequential decryption
    const record = await decryptWireToRecordModel(dek, wire);
    const task = record ? pocketBaseToTaskRecord(record, null) : null;
    if (!record || !task) retryIds.push(taskId);
    else decrypted.set(taskId, { record, task });
  }

  const db = getDb();
  await db.transaction('rw', [db.tasks, db.archivedTasks, db.deletedTasks, db.syncQueue, db.syncMetadata], async () => {
    await assertSyncSessionCurrent(ownerId);
    for (const [taskId, entry] of decrypted) {
      // react-doctor-disable-next-line react-doctor/async-await-in-loop -- atomic Dexie transaction
      if ((await applyResurrectedEntry(db, taskId, entry)) === 'retry') retryIds.push(taskId);
    }
    await forgetForResurrect(remembered.filter((id) => !retryIds.includes(id)));
  });
}

function collectAbsentPlan(localTasks: TaskRecord[], remoteIds: Set<string>, queueRows: SyncQueueItem[]) {
  const deleteIds: string[] = [];
  const trashRecords: TaskRecord[] = [];
  const staleRowIds: string[] = [];
  for (const local of localTasks) {
    if (remoteIds.has(local.id)) continue;
    const decision = classifyRemoteDeletion(queueRows.filter((r) => r.taskId === local.id));
    if (decision.verdict === 'protect') continue;
    if (decision.verdict === 'abandon') trashRecords.push(toTrashedRecord(local));
    staleRowIds.push(...decision.staleRowIds);
    deleteIds.push(local.id);
  }
  return { deleteIds, trashRecords, staleRowIds };
}

export async function reconcileEncryptedDeletedTasks(ownerId: string): Promise<void> {
  const { index, fetchSucceeded } = await fetchEncryptedTaskIndex(ownerId);
  if (!fetchSucceeded) return;
  const remoteIds = new Set(index.keys());
  const db = getDb();
  const candidates = await db.tasks.toArray();
  if (!candidates.some((t) => !remoteIds.has(t.id))) return;
  await confirmSessionIdentity(ownerId);

  await db.transaction('rw', [db.tasks, db.deletedTasks, db.syncQueue, db.syncMetadata], async () => {
    await assertSyncSessionCurrent(ownerId);
    const [localTasks, queueRows] = await Promise.all([db.tasks.toArray(), db.syncQueue.toArray()]);
    const plan = collectAbsentPlan(localTasks, remoteIds, queueRows);
    if (plan.trashRecords.length > 0) await db.deletedTasks.bulkPut(plan.trashRecords);
    if (plan.staleRowIds.length > 0) await db.syncQueue.bulkDelete(plan.staleRowIds);
    if (plan.deleteIds.length > 0) await db.tasks.bulkDelete(plan.deleteIds);
  });
}

async function applyEncryptedRealtimeDelete(taskId: string, ownerId: string): Promise<void> {
  const db = getDb();
  await db.transaction('rw', [db.tasks, db.deletedTasks, db.syncQueue, db.syncMetadata], async () => {
    await assertSyncSessionCurrent(ownerId);
    const rows = (await db.syncQueue.toArray()).filter((op) => op.taskId === taskId);
    const { verdict, staleRowIds } = classifyRemoteDeletion(rows);
    if (verdict === 'protect') return;
    if (verdict === 'abandon') {
      const local = await db.tasks.get(taskId);
      if (local) await db.deletedTasks.put(toTrashedRecord(local));
    }
    if (staleRowIds.length > 0) await db.syncQueue.bulkDelete(staleRowIds);
    await db.tasks.delete(taskId);
  });
}

export async function applyEncryptedRemoteChange(
  action: 'create' | 'update' | 'delete',
  wire: EncryptedTaskWireRecord,
  ownerId: string,
  dek: NonExtractableDekHandle,
): Promise<boolean> {
  if (action === 'delete') {
    if (!wire.task_id) return false;
    await applyEncryptedRealtimeDelete(wire.task_id, ownerId);
    return true;
  }
  const record = await decryptWireToRecordModel(dek, wire);
  const task = record ? pocketBaseToTaskRecord(record, null) : null;
  if (!record || !task) {
    logger.warn('Encrypted realtime event failed decryption; skipped', { taskId: wire.task_id });
    return false;
  }
  const db = getDb();
  await db.transaction('rw', [db.tasks, db.archivedTasks, db.deletedTasks, db.syncQueue, db.syncMetadata], async () => {
    await assertSyncSessionCurrent(ownerId);
    await applyDecryptedRecord(db, { wire, record, task });
  });
  return true;
}
