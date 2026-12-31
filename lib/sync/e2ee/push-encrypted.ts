import { getDb } from '@/lib/db';
import { createLogger } from '@/lib/logger';
import { readDefaultReminder } from '@/lib/notifications/default-reminder';
import { SYNC_CONFIG } from '@/lib/constants/sync';
import { extractRetryAfterMs, isTransientSyncFailure, sanitizeSyncError } from '../error-categorizer';
import {
  SessionIdentityMismatchError,
  SessionRejectedError,
  THROTTLE_MS,
  confirmSessionIdentity,
  delay,
  getCurrentUserId,
  getDeviceId,
} from '../pb-sync-helpers';
import { preparePendingForSession } from '../push-queue';
import { getSyncQueue } from '../queue';
import { claimQueuedWrite } from '../queued-write';
import { StaleSyncSessionError, assertSyncSessionCurrent } from '../sync-session';
import { isWireVersion, placementToWire, taskRecordToPocketBase } from '../task-mapper';
import type { RemoteTaskIndexEntry, SyncQueueItem } from '../types';
import type { NonExtractableDekHandle } from './constants';
import { buildEncryptedPayloadV1, encryptTaskForWire } from './payload';
import type { VaultRecord } from './types';
import {
  createEncryptedTaskRecord,
  deleteEncryptedTaskRecord,
  extractErrorCode,
  fetchEncryptedTaskEntry,
  patchEncryptedTaskRecord,
} from './vault-api';

const logger = createLogger('SYNC_ENGINE');

export class E2eeStateChangedError extends Error {
  constructor(public readonly code: string) {
    super(`Encrypted sync interrupted by vault state change (${code})`);
    this.name = 'E2eeStateChangedError';
  }
}

export interface EncryptedPushResult {
  pushedCount: number;
  failedCount: number;
  lastError: string | null;
  authenticated: boolean;
  retryAfterMs?: number | null;
}

function isRemoteNewer(remoteIso: string, localIso: string, nowMs = Date.now()): boolean {
  const r = Date.parse(remoteIso);
  const l = Date.parse(localIso);
  if (Number.isNaN(r) || Number.isNaN(l)) return false;
  if (r > nowMs + SYNC_CONFIG.MAX_CLIENT_CLOCK_SKEW_MS) return false;
  return r > l;
}

function isStaleDelete(item: SyncQueueItem, remoteAt: string): boolean {
  if (isRemoteNewer(remoteAt, new Date(item.timestamp).toISOString())) return true;
  const archivedVersion = item.payload?.updatedAt;
  return archivedVersion !== undefined && isRemoteNewer(remoteAt, archivedVersion);
}

async function dequeueForSession(ownerId: string, id: string): Promise<void> {
  const db = getDb();
  await db.transaction('rw', [db.syncMetadata, db.syncQueue], async () => {
    await assertSyncSessionCurrent(ownerId);
    await getSyncQueue().dequeue(id);
  });
}

async function chargeFailureForSession(ownerId: string, id: string, code: string): Promise<void> {
  const db = getDb();
  await db.transaction('rw', [db.syncMetadata, db.syncQueue], async () => {
    await assertSyncSessionCurrent(ownerId);
    await getSyncQueue().recordAttemptFailure(id, code);
  });
}

async function prepareEncryptedUpsertData(
  payload: NonNullable<SyncQueueItem['payload']>,
  ownerId: string,
  deviceId: string,
  dek: NonExtractableDekHandle,
  vault: VaultRecord,
  expectedVersion?: string,
) {
  const defaultReminder = await readDefaultReminder();
  const current = await getDb().tasks.get(payload.id);
  const notifyBefore = typeof payload.notifyBefore === 'number'
    ? payload.notifyBefore
    : (typeof current?.notifyBefore === 'number' ? current.notifyBefore : defaultReminder);
  const base = taskRecordToPocketBase({ ...payload, notifyBefore }, ownerId, deviceId, defaultReminder);
  const merged = { ...base, ...placementToWire(current) };
  if (expectedVersion && merged.client_updated_at === expectedVersion) {
    merged.client_updated_at = new Date(Date.parse(expectedVersion) + 1).toISOString();
  }
  const v1 = buildEncryptedPayloadV1(merged as unknown as Record<string, unknown>, payload.createdAt);
  return encryptTaskForWire(
    dek,
    { ownerId, taskId: payload.id, keyVersion: vault.key_version, clientUpdatedAt: merged.client_updated_at, deviceId },
    v1,
  );
}

async function pushEncryptedUpsert(
  item: SyncQueueItem,
  remote: RemoteTaskIndexEntry | null,
  fetchSucceeded: boolean,
  ctx: { ownerId: string; deviceId: string; dek: NonExtractableDekHandle; vault: VaultRecord },
): Promise<'pushed' | 'skipped' | 'index_unavailable'> {
  if (!item.payload) {
    await dequeueForSession(ctx.ownerId, item.id);
    return 'skipped';
  }
  if (!fetchSucceeded) {
    await chargeFailureForSession(ctx.ownerId, item.id, 'remote_index_unavailable');
    return 'index_unavailable';
  }
  if (remote && isRemoteNewer(remote.clientUpdatedAt, item.payload.updatedAt)) {
    await dequeueForSession(ctx.ownerId, item.id);
    return 'skipped';
  }
  const claim = await claimQueuedWrite('upsert', item.id, ctx.ownerId);
  if (!claim) return 'skipped';

  const wireData = await prepareEncryptedUpsertData(
    item.payload,
    ctx.ownerId,
    ctx.deviceId,
    ctx.dek,
    ctx.vault,
    remote?.clientUpdatedAt,
  );
  if (remote) await patchEncryptedTaskRecord(remote.pbRecordId, remote.clientUpdatedAt, wireData);
  else {
    await confirmSessionIdentity(ctx.ownerId);
    await createEncryptedTaskRecord(wireData);
  }
  await dequeueForSession(ctx.ownerId, item.id);
  return 'pushed';
}

async function pushEncryptedDelete(
  item: SyncQueueItem,
  remote: RemoteTaskIndexEntry | null,
  fetchSucceeded: boolean,
  ownerId: string,
): Promise<'pushed' | 'skipped' | 'index_unavailable'> {
  if (remote) {
    if (isWireVersion(remote.clientUpdatedAt) && isStaleDelete(item, remote.clientUpdatedAt)) {
      await dequeueForSession(ownerId, item.id);
      return 'skipped';
    }
    const claim = await claimQueuedWrite('delete', item.id, ownerId);
    if (!claim) return 'skipped';
    await deleteEncryptedTaskRecord(remote.pbRecordId, remote.clientUpdatedAt);
    await dequeueForSession(ownerId, item.id);
    return 'pushed';
  }
  if (!fetchSucceeded) {
    await chargeFailureForSession(ownerId, item.id, 'remote_index_unavailable');
    return 'index_unavailable';
  }
  await confirmSessionIdentity(ownerId);
  await dequeueForSession(ownerId, item.id);
  return 'pushed';
}

function isFatalPushError(error: unknown): boolean {
  return (
    error instanceof SessionRejectedError ||
    error instanceof SessionIdentityMismatchError ||
    error instanceof StaleSyncSessionError
  );
}

function maybeThrowVaultConflict(error: unknown): void {
  if ((error as { status?: number } | null)?.status !== 409) return;
  const code = extractErrorCode(error) ?? 'vault_conflict';
  if (code === 'key_version_mismatch' || code === 'vault_not_active' || code === 'vault_conflict') {
    throw new E2eeStateChangedError(code);
  }
}

async function handlePushItemError(
  error: unknown,
  item: SyncQueueItem,
  ownerId: string,
): Promise<{ lastError: string; rateLimitMs: number | null }> {
  if (isFatalPushError(error)) throw error;
  maybeThrowVaultConflict(error);
  const status = (error as { status?: number } | null)?.status;
  if (status === 412) return { lastError: 'conflict_retry', rateLimitMs: null };

  const code = sanitizeSyncError(error);
  if (!isTransientSyncFailure(error)) {
    logger.error('Encrypted push item failed', undefined, { taskId: item.taskId, code });
  }
  await chargeFailureForSession(ownerId, item.id, code);
  return { lastError: code, rateLimitMs: status === 429 ? extractRetryAfterMs(error) : null };
}

async function executeSinglePush(
  item: SyncQueueItem,
  ctx: { ownerId: string; deviceId: string; dek: NonExtractableDekHandle; vault: VaultRecord },
): Promise<'pushed' | 'skipped' | 'index_unavailable'> {
  const lookup = await fetchEncryptedTaskEntry(ctx.ownerId, item.taskId);
  return item.operation === 'delete'
    ? pushEncryptedDelete(item, lookup.entry, lookup.fetchSucceeded, ctx.ownerId)
    : pushEncryptedUpsert(item, lookup.entry, lookup.fetchSucceeded, ctx);
}

function applyPushOutcome(
  outcome: 'pushed' | 'skipped' | 'index_unavailable',
  acc: { pushedCount: number; failedCount: number; lastError: string | null },
): void {
  if (outcome === 'pushed') acc.pushedCount += 1;
  if (outcome === 'index_unavailable') {
    acc.failedCount += 1;
    acc.lastError = 'remote_index_unavailable';
  }
}

export async function pushEncryptedChanges(
  ownerId: string,
  dek: NonExtractableDekHandle,
  vault: VaultRecord,
): Promise<EncryptedPushResult> {
  const sdkUser = getCurrentUserId();
  if (sdkUser && sdkUser !== ownerId) throw new StaleSyncSessionError();
  if (!sdkUser) return { pushedCount: 0, failedCount: 0, lastError: null, authenticated: false };

  const pending = await preparePendingForSession(ownerId);
  if (pending.length === 0) return { pushedCount: 0, failedCount: 0, lastError: null, authenticated: true };

  const ctx = { ownerId, deviceId: await getDeviceId(), dek, vault };
  const acc = { pushedCount: 0, failedCount: 0, lastError: null as string | null, retryAfterMs: null as number | null };

  for (let i = 0; i < pending.length; i += 1) {
    const item = pending[i];
    try {
      // react-doctor-disable-next-line react-doctor/async-await-in-loop -- throttled sequential push
      applyPushOutcome(await executeSinglePush(item, ctx), acc);
    } catch (error) {
      acc.failedCount += 1;
      const handled = await handlePushItemError(error, item, ownerId);
      acc.lastError = handled.lastError;
      if (handled.rateLimitMs !== null) {
        acc.retryAfterMs = handled.rateLimitMs;
        break;
      }
    }
    if (i + 1 < pending.length) await delay(THROTTLE_MS);
  }
  return { ...acc, authenticated: true };
}
