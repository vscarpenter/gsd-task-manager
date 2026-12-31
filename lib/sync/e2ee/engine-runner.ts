import { getDb } from '@/lib/db';
import type { RecordModel } from 'pocketbase';
import { assertSyncSessionCurrent } from '../sync-session';
import type { PBSyncConfig } from '../types';
import { withE2eeLock } from './key-store';
import { evaluateVaultState } from './state';
import {
  applyEncryptedRemoteChange,
  pullEncryptedChanges,
  reconcileEncryptedDeletedTasks,
  resurrectEncryptedOnSight,
  type EncryptedPullResult,
} from './pull-encrypted';
import { E2eeStateChangedError, pushEncryptedChanges } from './push-encrypted';
import type { E2EEClientState, EncryptedTaskWireRecord } from './types';

export interface EncryptedPushSummary {
  pushedCount: number;
  failedCount: number;
  lastError: string | null;
  authenticated: boolean;
  retryAfterMs?: number | null;
}

export type SyncModeOutcome =
  | { mode: 'plaintext' }
  | { mode: 'paused'; e2eeState: E2EEClientState }
  | { mode: 'encrypted'; pushResult: EncryptedPushSummary; pullResult: EncryptedPullResult };

async function updateEncryptedCursor(ownerId: string, maxUpdated: string | null): Promise<void> {
  const db = getDb();
  await db.transaction('rw', [db.syncMetadata], async () => {
    await assertSyncSessionCurrent(ownerId);
    const current = (await db.syncMetadata.get('sync_config')) as PBSyncConfig;
    await db.syncMetadata.put({
      ...current,
      lastEncryptedUpdatedAt: maxUpdated ?? current.lastEncryptedUpdatedAt ?? null,
      lastSuccessfulSyncAt: new Date().toISOString(),
    });
  });
}

/**
 * Evaluate E2EE state under a cross-tab Web Lock and execute the strict
 * encrypted sync order (`pull -> resurrect -> push -> reconcile`) when active.
 */
export async function runSyncWithE2eeGate(
  ownerId: string,
  config: PBSyncConfig | undefined,
): Promise<SyncModeOutcome> {
  return withE2eeLock(ownerId, async () => {
    const { snapshot, dek } = await evaluateVaultState(ownerId);
    if (snapshot.state === 'plaintext') {
      return { mode: 'plaintext' };
    }
    if (snapshot.state !== 'active' || !dek || !snapshot.vault) {
      return { mode: 'paused', e2eeState: snapshot.state };
    }

    try {
      const pullResult = await pullEncryptedChanges(
        ownerId,
        config?.lastEncryptedUpdatedAt ?? null,
        dek.dek,
      );
      await resurrectEncryptedOnSight(ownerId, dek.dek);
      const pushResult = await pushEncryptedChanges(ownerId, dek.dek, snapshot.vault);
      await reconcileEncryptedDeletedTasks(ownerId);
      await updateEncryptedCursor(ownerId, pullResult.maxObservedUpdated);
      return { mode: 'encrypted', pushResult, pullResult };
    } catch (error) {
      if (error instanceof E2eeStateChangedError) {
        const refreshed = await evaluateVaultState(ownerId);
        return { mode: 'paused', e2eeState: refreshed.snapshot.state };
      }
      throw error;
    }
  });
}

export async function handleEncryptedRealtimeRecord(
  action: 'create' | 'update' | 'delete',
  record: RecordModel,
  ownerId: string,
): Promise<boolean> {
  const { snapshot, dek } = await evaluateVaultState(ownerId);
  if (snapshot.state !== 'active' || !dek || !snapshot.vault) return false;
  return applyEncryptedRemoteChange(
    action,
    record as unknown as EncryptedTaskWireRecord,
    ownerId,
    dek.dek,
  );
}
