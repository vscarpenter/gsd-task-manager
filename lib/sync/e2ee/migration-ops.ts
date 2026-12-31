import type { RecordModel } from 'pocketbase';
import { getDeviceId } from '../pb-sync-helpers';
import { E2EE_CONSTANTS, type NonExtractableDekHandle } from './constants';
import { importNonExtractableDek } from './crypto';
import { clearE2eePin, clearLocalDek, storeLocalDek, withE2eeLock, writeE2eePin } from './key-store';
import { buildEncryptedPayloadV1, encryptTaskForWire } from './payload';
import { setE2eeSnapshot } from './state';
import { reviveFailedQueueOnE2eeUnlock } from './pull-encrypted';
import type { MigrationProgress, VaultRecord } from './types';
import {
  abortRemoteMigration,
  createRemoteVault,
  fetchMigrationSourcePage,
  fetchVaultStatus,
  finalizeRemoteMigration,
  uploadMigrationBatch,
  type MigrationBatchItem,
} from './vault-api';
import {
  buildFreshVaultMaterial,
  unwrapRawDekFromVault,
  verifyDekCommitment,
  type UnlockCredential,
} from './vault-helpers';

const MAX_BATCH_ITEMS = 100;
const MAX_BATCH_JSON_BYTES = 2 * 1024 * 1024;

function resolveMigrationTimestamp(raw: unknown, fallbackIso: string): string {
  if (typeof raw === 'string' && raw.length >= 10 && !Number.isNaN(Date.parse(raw))) {
    return raw;
  }
  return fallbackIso;
}

async function encryptRowForMigration(
  row: RecordModel,
  params: { ownerId: string; vault: VaultRecord; dek: NonExtractableDekHandle; deviceId: string; fallbackIso: string },
): Promise<MigrationBatchItem | null> {
  const taskId = String(row['task_id'] ?? '');
  if (!taskId) return null;
  const clientUpdatedAt = resolveMigrationTimestamp(row['client_updated_at'], params.fallbackIso);
  const payload = buildEncryptedPayloadV1(row as Record<string, unknown>, clientUpdatedAt);
  const wire = await encryptTaskForWire(
    params.dek,
    {
      ownerId: params.ownerId,
      taskId,
      keyVersion: params.vault.key_version,
      clientUpdatedAt,
      deviceId: params.deviceId,
    },
    payload,
  );
  return {
    task_id: wire.task_id,
    client_updated_at: wire.client_updated_at,
    device_id: wire.device_id,
    enc_version: E2EE_CONSTANTS.ENVELOPE_VERSION,
    key_version: wire.key_version,
    ciphertext: wire.ciphertext,
  };
}

interface PumpState {
  batch: MigrationBatchItem[];
  batchBytes: number;
  completed: number;
  total: number;
}

async function flushBatch(
  state: PumpState,
  deviceId: string,
  forceTakeover: boolean,
  onProgress?: (p: MigrationProgress) => void,
): Promise<void> {
  if (state.batch.length === 0) return;
  await uploadMigrationBatch(deviceId, state.batch, forceTakeover);
  state.completed += state.batch.length;
  state.batch = [];
  state.batchBytes = 2;
  onProgress?.({ phase: 'uploading', completed: state.completed, total: state.total });
}

async function appendMigrationRow(
  state: PumpState,
  item: MigrationBatchItem,
  deviceId: string,
  forceTakeover: boolean,
  onProgress?: (p: MigrationProgress) => void,
): Promise<void> {
  const itemBytes = JSON.stringify(item).length + 1;
  const hitsCap = state.batch.length >= MAX_BATCH_ITEMS
    || (state.batch.length > 0 && state.batchBytes + itemBytes > MAX_BATCH_JSON_BYTES);
  if (hitsCap) await flushBatch(state, deviceId, forceTakeover, onProgress);
  state.batch.push(item);
  state.batchBytes += itemBytes;
}

async function runMigrationPump(params: {
  ownerId: string;
  vault: VaultRecord;
  dek: NonExtractableDekHandle;
  deviceId: string;
  forceTakeover: boolean;
  onProgress?: (p: MigrationProgress) => void;
}): Promise<{ migratedCount: number; migratedAt: string }> {
  const state: PumpState = { batch: [], batchBytes: 2, completed: 0, total: 0 };
  const fallbackIso = new Date().toISOString();
  let page = 1;
  let totalPages = 1;

  while (page <= totalPages) {
    // react-doctor-disable-next-line react-doctor/async-await-in-loop -- sequential pagination
    const res = await fetchMigrationSourcePage(page, 200);
    totalPages = res.totalPages;
    state.total = res.totalItems;
    params.onProgress?.({ phase: 'uploading', completed: state.completed, total: state.total });
    for (const row of res.items) {
      // react-doctor-disable-next-line react-doctor/async-await-in-loop -- sequential encryption
      const item = await encryptRowForMigration(row, { ...params, fallbackIso });
      if (item) await appendMigrationRow(state, item, params.deviceId, params.forceTakeover, params.onProgress);
    }
    page += 1;
  }

  await flushBatch(state, params.deviceId, params.forceTakeover, params.onProgress);
  params.onProgress?.({ phase: 'finalizing', completed: state.completed, total: state.total });
  return finalizeRemoteMigration();
}

async function publishActiveMigrationResult(
  ownerId: string,
  finalVault: VaultRecord,
  inMemoryOnly: boolean,
  enrollEnabled: boolean,
): Promise<void> {
  await reviveFailedQueueOnE2eeUnlock(ownerId);
  const pin = await writeE2eePin(ownerId, finalVault);
  setE2eeSnapshot(
    {
      state: 'active',
      ownerId,
      accountMode: 'e2ee',
      enrollEnabled,
      vault: finalVault,
      pin,
      keyVersion: finalVault.key_version,
      inMemoryOnly,
    },
    'unlocked',
  );
}

export async function enableE2eeAndMigrate(params: {
  ownerId: string;
  passphrase: string;
  forceTakeover?: boolean;
  onProgress?: (p: MigrationProgress) => void;
  onRecoveryKeyCreated?: (recoveryKeyFormatted: string) => void;
}): Promise<{ vault: VaultRecord; recoveryKeyFormatted: string; migratedCount: number }> {
  return withE2eeLock(params.ownerId, async () => {
    const deviceId = await getDeviceId();
    params.onProgress?.({ phase: 'creating_vault', completed: 0, total: 0 });
    const { body, rawDek, recoveryKeyFormatted } = await buildFreshVaultMaterial(
      params.ownerId,
      params.passphrase,
      deviceId,
    );
    const created = await createRemoteVault(body);
    // Surface the newly committed recovery key immediately before any fallible
    // local storage or migration batch calls so an interruption never loses it.
    params.onRecoveryKeyCreated?.(recoveryKeyFormatted);
    const dek = await importNonExtractableDek(rawDek);
    rawDek.fill(0);

    const handle = await storeLocalDek(params.ownerId, created, dek);
    await writeE2eePin(params.ownerId, created);

    let finalVault = created;
    let migratedCount = 0;
    if (created.state === 'migrating') {
      const res = await runMigrationPump({
        ownerId: params.ownerId,
        vault: created,
        dek,
        deviceId,
        forceTakeover: params.forceTakeover ?? false,
        onProgress: params.onProgress,
      });
      migratedCount = res.migratedCount;
      finalVault = { ...created, state: 'active', migrated_at: res.migratedAt };
    }

    await publishActiveMigrationResult(params.ownerId, finalVault, handle.inMemoryOnly, true);
    params.onProgress?.({ phase: 'done', completed: migratedCount, total: migratedCount });
    return { vault: finalVault, recoveryKeyFormatted, migratedCount };
  });
}

export async function resumePendingMigration(params: {
  ownerId: string;
  credential: UnlockCredential;
  forceTakeover?: boolean;
  onProgress?: (p: MigrationProgress) => void;
}): Promise<{ vault: VaultRecord; migratedCount: number }> {
  return withE2eeLock(params.ownerId, async () => {
    const status = await fetchVaultStatus();
    if (!status.vault || status.vault.state !== 'migrating') {
      throw new Error('No pending encryption migration found.');
    }
    const rawDek = await unwrapRawDekFromVault(params.ownerId, status.vault, params.credential);
    try {
      await verifyDekCommitment(params.ownerId, rawDek, status.vault, status.vault.vault_auth_hash);
      const dek = await importNonExtractableDek(rawDek);
      const handle = await storeLocalDek(params.ownerId, status.vault, dek);
      const deviceId = await getDeviceId();
      const res = await runMigrationPump({
        ownerId: params.ownerId,
        vault: status.vault,
        dek,
        deviceId,
        forceTakeover: params.forceTakeover ?? false,
        onProgress: params.onProgress,
      });
      const finalVault: VaultRecord = { ...status.vault, state: 'active', migrated_at: res.migratedAt };
      await publishActiveMigrationResult(params.ownerId, finalVault, handle.inMemoryOnly, status.enrollEnabled);
      params.onProgress?.({ phase: 'done', completed: res.migratedCount, total: res.migratedCount });
      return { vault: finalVault, migratedCount: res.migratedCount };
    } finally {
      rawDek.fill(0);
    }
  });
}

export async function abortPendingMigration(ownerId: string): Promise<void> {
  return withE2eeLock(ownerId, async () => {
    await abortRemoteMigration();
    await clearLocalDek(ownerId);
    await clearE2eePin();
    setE2eeSnapshot(
      {
        state: 'plaintext',
        ownerId,
        accountMode: 'legacy_opt_in',
        enrollEnabled: true,
        vault: null,
        pin: null,
        keyVersion: null,
        inMemoryOnly: false,
      },
      'state_changed',
    );
  });
}
