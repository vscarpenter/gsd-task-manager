/**
 * PocketBase sync engine — orchestration layer
 *
 * Re-exports push/pull operations and provides fullSync orchestration
 * with retry management, history recording, and notifications.
 */

import { getDb } from '@/lib/db';
import { SYNC_CONFIG } from '@/lib/constants/sync';
import { getPocketBaseTaskId, pocketBaseToTaskRecord } from './task-mapper';
import { createLogger } from '@/lib/logger';
import { getRetryManager } from './retry-manager';
import { recordSyncSuccess, recordSyncError, recordSyncPartial } from '@/lib/sync-history';
import { notifySyncSuccess, notifySyncError } from './notifications';
import { isTransientSyncFailure, sanitizeSyncError, extractRetryAfterMs } from './error-categorizer';
import { ensureValidAuth } from './pb-auth';
import { getPocketBase } from './pocketbase-client';
import { SessionRejectedError, getDeviceId, holdsOffFarFutureRemote, isRemoteNewerThanArchive, mapOverLocalCopy, readClientUpdatedAt } from './pb-sync-helpers';
import { pushLocalChanges, type PushResult } from './pb-push';
import { pullRemoteChanges } from './pb-pull';
import { resurrectOnSight } from './resurrect-on-sight';
import { classifyRemoteDeletion } from './queue';
import { StaleSyncSessionError, assertSyncSessionCurrent, getSessionOwner } from './sync-session';
import { toTrashedRecord } from '@/lib/trash';
import type { PBSyncResult, PBSyncConfig } from './types';
import type { RecordModel } from 'pocketbase';
import type { TaskRecord } from '@/lib/types';

// Re-export for backward compatibility
export { pushLocalChanges } from './pb-push';
export type { PushResult } from './pb-push';
export { pullRemoteChanges } from './pb-pull';

const logger = createLogger('SYNC_ENGINE');

/**
 * Apply a single remote change to IndexedDB (used by realtime handler)
 */
/**
 * Apply a delete that arrived over the realtime channel.
 *
 * Mirrors reconcileDeletedTasks through the same classifier so the two guards
 * cannot drift: a still-push-eligible queued op suppresses the delete (it will
 * be re-pushed and recreate the remote record); a retry-exhausted op never will,
 * so the task goes to Trash and its dead rows go with it.
 */
async function applyRemoteDeletion(taskId: string, ownerId: string): Promise<void> {
  const db = getDb();
  await db.transaction('rw', [db.tasks, db.deletedTasks, db.syncQueue, db.syncMetadata], async () => {
    await assertSyncSessionCurrent(ownerId);
    const rowsForTask = (await db.syncQueue.toArray()).filter((op) => op.taskId === taskId);
    const { verdict, staleRowIds } = classifyRemoteDeletion(rowsForTask);

    if (verdict === 'protect') {
      logger.debug('Realtime delete skipped: local change pending', { taskId });
      return;
    }
    if (verdict === 'abandon') {
      const local = await db.tasks.get(taskId);
      if (local) await db.deletedTasks.put(toTrashedRecord(local));
      logger.warn('Abandoned retry-exhausted local edits to trash', { taskId });
    }

    if (staleRowIds.length > 0) await db.syncQueue.bulkDelete(staleRowIds);
    await db.tasks.delete(taskId);
    logger.debug('Realtime delete applied', { taskId });
  });
}

/**
 * Whether a realtime event leaves the local row alone. A create can name a task
 * this device already has (edit-beats-delete re-creates the record), and the
 * pull cursor may never fetch it again, so it follows the same strictly-newer
 * rule as an update. A far-future remote over a pending write is held off.
 */
async function localCopyHolds(
  localTask: TaskRecord | undefined,
  remoteTask: TaskRecord,
  rawUpdatedAt: string | undefined,
): Promise<boolean> {
  if (!localTask) return false;
  if (await holdsOffFarFutureRemote(rawUpdatedAt, localTask.id)) {
    logger.debug('Realtime change held off: far-future stamp over a pending local write', { taskId: localTask.id });
    return true;
  }
  return new Date(remoteTask.updatedAt).getTime() <= new Date(localTask.updatedAt).getTime();
}

/**
 * Apply one realtime event. `ownerId` is the user signed in when the event
 * arrived, and the write lands only while that user still owns the sync session.
 */
export async function applyRemoteChange(
  action: 'create' | 'update' | 'delete',
  record: RecordModel,
  ownerId: string,
): Promise<void> {
  const db = getDb();

  if (action === 'delete') {
    const taskId = getPocketBaseTaskId(record);
    if (!taskId) {
      logger.warn('Realtime delete skipped: invalid record');
      return;
    }
    await applyRemoteDeletion(taskId, ownerId);
    return;
  }

  const remoteTask = pocketBaseToTaskRecord(record, null);
  if (!remoteTask) {
    logger.warn('Realtime change skipped: invalid record', { action });
    return;
  }

  // syncQueue is read for the far-future hold-off, inside the same transaction.
  await db.transaction('rw', [db.tasks, db.archivedTasks, db.deletedTasks, db.syncQueue, db.syncMetadata], async () => {
    await assertSyncSessionCurrent(ownerId);
    const rawUpdatedAt = readClientUpdatedAt(record);
    const archived = await db.archivedTasks.get(remoteTask.id);
    if (archived && !isRemoteNewerThanArchive(rawUpdatedAt, archived.archivedAt)) {
      logger.debug('Realtime change skipped: task is archived locally', { taskId: remoteTask.id });
      return;
    }
    const deleted = await db.deletedTasks.get(remoteTask.id);
    if (deleted && !isRemoteNewerThanArchive(rawUpdatedAt, deleted.deletedAt)) {
      logger.debug('Realtime change skipped: task is deleted locally', { taskId: remoteTask.id });
      return;
    }
    const localTask = await db.tasks.get(remoteTask.id);
    if (await localCopyHolds(localTask, remoteTask, rawUpdatedAt)) return;
    const mergedTask = mapOverLocalCopy(record, remoteTask, localTask, archived, deleted);
    if (!mergedTask) return;
    if (archived) await db.archivedTasks.delete(remoteTask.id);
    if (deleted) await db.deletedTasks.delete(remoteTask.id);
    await db.tasks.put(mergedTask);
    logger.debug(`Realtime ${action} applied`, { taskId: mergedTask.id });
  });
}

/** Everything the outcome writers need to record a sync for its session owner. */
interface SyncOutcomeContext {
  ownerId: string;
  retryManager: ReturnType<typeof getRetryManager>;
  deviceId: string;
  triggeredBy: 'user' | 'auto';
  startTime: number;
}

interface PullPlan {
  cursor: string | null;
  mergeSameVersion: boolean;
  /** The contract the local rows were stored under; undefined when none was recorded. */
  storedContractVersion: number | undefined;
}

/**
 * Resolve the client_updated_at pull cursor. The persisted field keeps its
 * historical name for storage compatibility. A config written under an older
 * pull contract pulls everything once and merges same-version rows, so a
 * field this build is the first to read reaches rows an older build already
 * pulled. That also covers a config with no version: a legacy `lastSyncAt`,
 * or the retired server-domain cursor, which must never be reused because
 * mixing it with client_updated_at can permanently skip a slow-clock write.
 */
function resolvePullCursor(config: PBSyncConfig | undefined): PullPlan {
  const storedContractVersion = config?.pullCursorVersion;
  if (!isBackfillOwed(storedContractVersion)) {
    return { cursor: config?.lastClientUpdatedAt ?? null, mergeSameVersion: false, storedContractVersion };
  }
  return { cursor: null, mergeSameVersion: true, storedContractVersion };
}

/**
 * A backfill is owed when the stored contract is missing or below this build's
 * (C4-1). A newer build's stamp isn't one: its rows already hold every field this
 * build reads. ADR 0020 narrows ADR 0019's "differs" to this.
 */
function isBackfillOwed(storedContractVersion: number | undefined): boolean {
  return storedContractVersion === undefined || storedContractVersion < SYNC_CONFIG.PULL_CURSOR_VERSION;
}

interface SyncPasses {
  pushResult: PushResult;
  pullResult: Awaited<ReturnType<typeof pullRemoteChanges>>;
}

/**
 * An ordinary sync pushes, then pulls. While a backfill is owed it pulls
 * first, so a row an older build stored without a field is repaired before
 * any push sends that field empty and clears it on the server. Returns null
 * when the pull ran without a session; a backfill then pushes nothing.
 */
async function runSyncPasses(ownerId: string, plan: PullPlan): Promise<SyncPasses | null> {
  const pull = () => pullRemoteChanges(plan.cursor, {
    mergeSameVersion: plan.mergeSameVersion,
    storedContractVersion: plan.storedContractVersion,
  });
  if (!plan.mergeSameVersion) {
    const pushResult = await pushLocalChanges(ownerId);
    const pullResult = await pull();
    return pullResult.authenticated ? { pushResult, pullResult } : null;
  }
  const pullResult = await pull();
  if (!pullResult.authenticated) return null;
  const pushResult = await pushLocalChanges(ownerId);
  return { pushResult, pullResult };
}

function cancelledSync(): PBSyncResult {
  logger.debug('Sync cancelled: no current sync session');
  return { status: 'cancelled' };
}

/**
 * Full sync: push local changes, then pull remote changes (pull first while a
 * backfill is owed, see runSyncPasses).
 * Handles auth checks, cursor updates, partial failures, and error reporting.
 * A sync whose session ends partway through returns `cancelled` and leaves no
 * cursor, retry state, history row, or toast behind.
 */
async function shouldProbeE2ee(ownerId: string): Promise<boolean> {
  const pin = await getDb().syncMetadata.get('e2ee_pin');
  if (pin && pin.key === 'e2ee_pin' && pin.ownerId === ownerId) return true;
  return Boolean(getPocketBase()?.authStore?.token);
}

async function runE2eeSyncIfNeeded(
  ownerId: string,
  config: PBSyncConfig | undefined,
  ctx: SyncOutcomeContext,
): Promise<PBSyncResult | null> {
  if (!(await shouldProbeE2ee(ownerId))) return null;
  const { runSyncWithE2eeGate } = await import('./e2ee/engine-runner');
  const gate = await runSyncWithE2eeGate(ownerId, config);
  if (gate.mode === 'plaintext') return null;
  if (gate.mode === 'paused') {
    logger.debug('Sync paused by E2EE state', { e2eeState: gate.e2eeState });
    return { status: 'cancelled' };
  }
  return gate.pushResult.failedCount > 0
    ? reportPartialFailure(gate.pushResult, gate.pullResult, ctx)
    : reportSuccess(gate.pushResult, gate.pullResult, ctx);
}

export async function fullSync(triggeredBy: 'user' | 'auto' = 'auto'): Promise<PBSyncResult> {
  const startTime = Date.now();
  const config = await getDb().syncMetadata.get('sync_config') as PBSyncConfig | undefined;
  const ownerId = getSessionOwner(config);
  // A request queued before sign-out or reset has no session to sync for.
  if (!ownerId) return cancelledSync();

  const ctx: SyncOutcomeContext = {
    ownerId,
    retryManager: getRetryManager(),
    deviceId: await getDeviceId(),
    triggeredBy,
    startTime,
  };

  try {
    // ensureValidAuth renews a token in its last seven days. No session, or one
    // the server refused, stops here with the sign-in prompt.
    // react-doctor-disable-next-line react-doctor/async-parallel -- auth->push->pull ordering is required; not independent
    if (!(await ensureValidAuth())) return await reportAuthFailure(ctx);

    const e2eeResult = await runE2eeSyncIfNeeded(ownerId, config, ctx);
    if (e2eeResult) return e2eeResult;

    const passes = await runSyncPasses(ownerId, resolvePullCursor(config));

    // A pull that ran without a session fetched nothing, so reporting success
    // would claim a full sync that never happened.
    if (!passes) {
      return await reportAuthFailure(ctx);
    }
    const { pushResult, pullResult } = passes;
    await resurrectOnSight(ownerId);

    await updateSyncCursor(ownerId, pullResult.maxObservedTimestamp, pullResult.authenticated);

    if (pushResult.failedCount > 0) {
      return await reportPartialFailure(pushResult, pullResult, ctx);
    }
    return await reportSuccess(pushResult, pullResult, ctx);
  } catch (error) {
    return await reportSyncError(error, ctx);
  }
}

/**
 * Retry state and history rows are the sync's outcome. They commit in one
 * transaction with the session check, so a sync that outlived its session
 * records nothing. Callers show a toast only after this resolves.
 *
 * A stale session throws StaleSyncSessionError. The report helpers let it
 * propagate, so they must stay inside fullSync's try block, whose catch turns
 * it into `cancelled`. reportSyncError runs in that catch and handles it itself.
 */
async function writeSyncOutcome(ownerId: string, write: () => Promise<void>): Promise<void> {
  const db = getDb();
  await db.transaction('rw', [db.syncMetadata, db.syncHistory], async () => {
    await assertSyncSessionCurrent(ownerId);
    await write();
  });
}

function skippedField(pullResult: { skippedCount?: number }): { skippedCount?: number } {
  return pullResult.skippedCount ? { skippedCount: pullResult.skippedCount } : {};
}

async function reportSuccess(
  pushResult: { pushedCount: number },
  pullResult: { pulledCount: number; skippedCount?: number },
  ctx: SyncOutcomeContext,
): Promise<PBSyncResult> {
  const { pushedCount } = pushResult;
  const { pulledCount } = pullResult;
  await writeSyncOutcome(ctx.ownerId, async () => {
    await ctx.retryManager.recordSuccess();
    await recordSyncSuccess(pushedCount, pulledCount, 0, ctx.deviceId, ctx.triggeredBy, Date.now() - ctx.startTime);
  });

  if (pushedCount > 0 || pulledCount > 0) {
    notifySyncSuccess(pushedCount, pulledCount);
  }
  return { status: 'success', pushedCount, pulledCount, ...skippedField(pullResult) };
}

/**
 * No session, or one the server refused. The message reads as an auth error to
 * the sync button (isAuthError), which then offers Re-login.
 */
async function reportAuthFailure(ctx: SyncOutcomeContext): Promise<PBSyncResult> {
  const authError = new Error('Sync skipped: authentication required, sign in again');
  await writeSyncOutcome(ctx.ownerId, async () => {
    await ctx.retryManager.recordFailure(authError);
    await recordSyncError(authError.message, ctx.deviceId, ctx.triggeredBy, Date.now() - ctx.startTime);
  });
  notifySyncError('Please sign in to sync your tasks', false);
  return { status: 'error', error: authError.message };
}

/**
 * Merge only the cursor fields into the row as it is now. Writing back the
 * start-of-sync snapshot would undo changes made during the sync, including
 * a sign-out.
 */
async function updateSyncCursor(ownerId: string, maxTimestamp: string | null, pullCompleted: boolean): Promise<void> {
  const db = getDb();
  await db.transaction('rw', [db.syncMetadata], async () => {
    await assertSyncSessionCurrent(ownerId);
    const current = await db.syncMetadata.get('sync_config') as PBSyncConfig;
    // The legacy `lastSyncAt` is intentionally not advanced. It only feeds the
    // one-time migration in resolvePullCursor.
    await db.syncMetadata.put({
      ...current,
      lastClientUpdatedAt: maxTimestamp ?? current.lastClientUpdatedAt ?? null,
      // Only a completed pull satisfies the contract; a backfill that did not
      // run must run on the next sync. Stamp this build's version, never the
      // highest seen: an older bundle's lower stamp is what tells a newer tab
      // that rows were rewritten without its newest field (ADR 0020).
      pullCursorVersion: pullCompleted ? SYNC_CONFIG.PULL_CURSOR_VERSION : current.pullCursorVersion,
      lastServerUpdatedAt: null,
      lastSuccessfulSyncAt: new Date().toISOString(),
    });
  });
}

async function reportPartialFailure(
  pushResult: { pushedCount: number; failedCount: number; lastError: string | null; retryAfterMs?: number | null },
  pullResult: { pulledCount: number; skippedCount?: number },
  ctx: SyncOutcomeContext,
): Promise<PBSyncResult> {
  const errorMsg = `${pushResult.failedCount} item(s) failed to sync: ${pushResult.lastError}`;
  await writeSyncOutcome(ctx.ownerId, async () => {
    await ctx.retryManager.recordFailure(new Error(errorMsg), { retryAfterMs: pushResult.retryAfterMs ?? null });
    await recordSyncPartial({
      pushedCount: pushResult.pushedCount,
      pulledCount: pullResult.pulledCount,
      failedCount: pushResult.failedCount,
      ...(pushResult.lastError ? { errorMessage: pushResult.lastError } : {}),
      deviceId: ctx.deviceId,
      triggeredBy: ctx.triggeredBy,
      duration: Date.now() - ctx.startTime,
    });
  });
  notifySyncError(errorMsg, false);
  return {
    status: 'partial',
    pushedCount: pushResult.pushedCount,
    pulledCount: pullResult.pulledCount,
    failedCount: pushResult.failedCount,
    ...skippedField(pullResult),
    error: errorMsg,
  };
}

/** The session can also end while a failure is being recorded. */
function cancelledIfStale(error: unknown): PBSyncResult {
  if (error instanceof StaleSyncSessionError) return cancelledSync();
  throw error;
}

async function reportSyncError(error: unknown, ctx: SyncOutcomeContext): Promise<PBSyncResult> {
  if (error instanceof StaleSyncSessionError) return cancelledSync();
  // A push, pull, or resurrect check found the session refused: the same prompt as no session.
  if (error instanceof SessionRejectedError) return reportAuthFailure(ctx).catch(cancelledIfStale);
  const errorObj = error instanceof Error ? error : new Error(String(error));
  // PB 4xx bodies can echo submitted field values (task titles), so persist
  // and surface only the stable code; keep the raw Error for diagnostics.
  const errorCode = sanitizeSyncError(errorObj);
  try {
    await writeSyncOutcome(ctx.ownerId, async () => {
      // A directly-thrown 429 (e.g. from pull) may carry a Retry-After hint.
      await ctx.retryManager.recordFailure(errorObj, { retryAfterMs: extractRetryAfterMs(errorObj) });
      await recordSyncError(errorCode, ctx.deviceId, ctx.triggeredBy, Date.now() - ctx.startTime);
    });
  } catch (writeError) {
    // The session can also end while this failure is being recorded.
    if (writeError instanceof StaleSyncSessionError) return cancelledSync();
    throw writeError;
  }
  notifySyncError(errorCode, false);
  if (isTransientSyncFailure(errorObj)) {
    logger.warn('Full sync failed (transient)', { triggeredBy: ctx.triggeredBy, errorCode });
  } else {
    logger.error('Full sync failed', errorObj, { triggeredBy: ctx.triggeredBy, errorCode });
  }
  return { status: 'error', error: errorCode };
}
