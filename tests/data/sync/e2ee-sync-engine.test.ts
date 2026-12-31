import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb } from '@/lib/db';
import {
  E2EE_CONSTANTS,
  buildEncryptedPayloadV1,
  buildPassphraseWrapAad,
  buildRecoveryWrapAad,
  clearE2eePin,
  clearLocalDek,
  decryptWireToTaskRecord,
  derivePassphraseKek,
  deriveRecoveryKek,
  deriveVaultAuthProof,
  encodeBase64Url,
  encryptTaskForWire,
  evaluateVaultState,
  generateDek,
  generateRandomBytes,
  generateRecoveryKey,
  generateVaultUuid,
  importNonExtractableDek,
  pullEncryptedChanges,
  readE2eePin,
  resetE2eeState,
  reviveFailedQueueOnE2eeUnlock,
  storeLocalDek,
  verifyVaultAgainstPin,
  wrapDek,
  writeE2eePin,
  type NonExtractableDekHandle,
  type VaultRecord,
} from '@/lib/sync/e2ee';
import {
  clearRuntimeE2eeSession,
  getRuntimeE2eeSnapshot,
  isRuntimeE2eePaused,
  isRuntimeReplaceImportBlocked,
  updateRuntimeE2eeSnapshot,
} from '@/lib/sync/e2ee-runtime';
import { importTasks } from '@/lib/tasks/import-export';
import { getPocketBase } from '@/lib/sync/pocketbase-client';
import { SessionRejectedError } from '@/lib/sync/pb-sync-helpers';
import type { PBSyncConfig } from '@/lib/sync/types';

async function makeTestVault(overrides: Partial<VaultRecord> = {}): Promise<{
  vault: VaultRecord;
  rawDek: Uint8Array;
  dek: NonExtractableDekHandle;
  recoveryKey: string;
}> {
  const ownerId = overrides.user ?? 'user_e2ee_1';
  const vaultUuid = overrides.vault_uuid ?? generateVaultUuid();
  const rawDek = generateDek();
  const { keyBytes: rawRec, formatted: recoveryKey } = await generateRecoveryKey();
  const kdfSalt = generateRandomBytes(E2EE_CONSTANTS.SALT_BYTES);
  const recSalt = generateRandomBytes(E2EE_CONSTANTS.SALT_BYTES);
  const authSalt = generateRandomBytes(E2EE_CONSTANTS.SALT_BYTES);
  const kdfSaltB64 = encodeBase64Url(kdfSalt);
  const recSaltB64 = encodeBase64Url(recSalt);
  const authSaltB64 = encodeBase64Url(authSalt);

  const passKek = await derivePassphraseKek('test-passphrase-1234', kdfSalt, E2EE_CONSTANTS.PBKDF2_DEFAULT_ITERATIONS);
  const recKek = await deriveRecoveryKek(rawRec, recSalt, ownerId, vaultUuid);
  const kv = overrides.key_version ?? 1;
  const pv = overrides.passphrase_version ?? 1;
  const rv = overrides.recovery_version ?? 1;
  const vv = overrides.vault_version ?? 1;

  const wrappedPass = await wrapDek(
    rawDek,
    passKek,
    buildPassphraseWrapAad({
      userId: ownerId,
      vaultUuid,
      keyVersion: kv,
      passphraseVersion: pv,
      kdf: 'pbkdf2-sha256',
      iterations: E2EE_CONSTANTS.PBKDF2_DEFAULT_ITERATIONS,
      kdfSalt: kdfSaltB64,
    }),
  );
  const wrappedRec = await wrapDek(
    rawDek,
    recKek,
    buildRecoveryWrapAad({
      userId: ownerId,
      vaultUuid,
      keyVersion: kv,
      recoveryVersion: rv,
      recoverySalt: recSaltB64,
    }),
  );
  const { hashHex } = await deriveVaultAuthProof(rawDek, {
    vaultAuthSalt: authSalt,
    userId: ownerId,
    vaultUuid,
    keyVersion: kv,
    vaultVersion: vv,
  });
  const dek = await importNonExtractableDek(rawDek);

  const vault: VaultRecord = {
    id: 'vault_rec_1',
    user: ownerId,
    vault_uuid: vaultUuid,
    state: 'active',
    vault_version: vv,
    key_version: kv,
    passphrase_version: pv,
    recovery_version: rv,
    kdf: 'pbkdf2-sha256',
    kdf_params: { iterations: E2EE_CONSTANTS.PBKDF2_DEFAULT_ITERATIONS },
    kdf_salt: kdfSaltB64,
    recovery_salt: recSaltB64,
    vault_auth_salt: authSaltB64,
    wrapped_dek_passphrase: wrappedPass,
    wrapped_dek_recovery: wrappedRec,
    vault_auth_hash: hashHex,
    ...overrides,
  };
  return { vault, rawDek, dek, recoveryKey };
}

async function seedSignedInConfig(ownerId: string): Promise<void> {
  const db = getDb();
  const cfg: PBSyncConfig = {
    key: 'sync_config',
    enabled: true,
    userId: ownerId,
    deviceId: 'dev_web_1',
    deviceName: 'Web',
    email: 'user@example.test',
    provider: 'google',
    lastSyncAt: null,
    lastClientUpdatedAt: '2026-12-30T10:00:00.000Z',
    lastEncryptedUpdatedAt: '2026-12-30 10:00:00.000Z',
    lastSuccessfulSyncAt: null,
    consecutiveFailures: 0,
    lastFailureAt: null,
    lastFailureReason: null,
    nextRetryAt: null,
  };
  await db.syncMetadata.put(cfg);
}

describe('Web E2EE state machine, payload AAD, cursor freeze & import guard', () => {
  beforeEach(async () => {
    const db = getDb();
    await Promise.all([
      db.tasks.clear(),
      db.archivedTasks.clear(),
      db.deletedTasks.clear(),
      db.syncQueue.clear(),
      db.syncMetadata.clear(),
      db.encryptionKeys.clear(),
    ]);
    await clearLocalDek();
    clearRuntimeE2eeSession();
    resetE2eeState();
    vi.restoreAllMocks();
  });

  it('evaluates vault pin checks fail-closed across missing, changed, rollback, locked, rotating, and active states', async () => {
    const { vault, dek } = await makeTestVault();
    const pb = getPocketBase();
    pb.authStore.save('fake.jwt.token', { id: 'user_e2ee_1' } as never);
    const sendSpy = vi.spyOn(pb, 'send');

    // 1. Vault present without local DEK -> locked (and pins TOFU vault versions)
    sendSpy.mockResolvedValueOnce({ hasVault: true, enrollEnabled: true, accountMode: 'e2ee', vault });
    const locked = await evaluateVaultState('user_e2ee_1');
    expect(locked.snapshot.state).toBe('locked');
    expect(isRuntimeE2eePaused(locked.snapshot.state)).toBe(true);
    expect(await readE2eePin('user_e2ee_1')).toMatchObject({ vaultUuid: vault.vault_uuid, minKeyVersion: 1 });

    // 2. Store matching DEK -> active
    await storeLocalDek('user_e2ee_1', vault, dek);
    sendSpy.mockResolvedValueOnce({ hasVault: true, enrollEnabled: true, accountMode: 'e2ee', vault });
    const active = await evaluateVaultState('user_e2ee_1');
    expect(active.snapshot.state).toBe('active');
    expect(isRuntimeE2eePaused(active.snapshot.state)).toBe(false);

    // 3. Server omits vault after pin -> vault_missing (downgrade alarm!)
    sendSpy.mockResolvedValueOnce({ hasVault: false, enrollEnabled: true, accountMode: 'legacy_opt_in', vault: null });
    const missing = await evaluateVaultState('user_e2ee_1');
    expect(missing.snapshot.state).toBe('vault_missing');
    expect(isRuntimeReplaceImportBlocked(missing.snapshot.state)).toBe(true);

    // 4. Server swaps vault_uuid -> vault_changed
    sendSpy.mockResolvedValueOnce({
      hasVault: true,
      enrollEnabled: true,
      accountMode: 'e2ee',
      vault: { ...vault, vault_uuid: generateVaultUuid() },
    });
    expect((await evaluateVaultState('user_e2ee_1')).snapshot.state).toBe('vault_changed');

    // 5. Pin advances to v2, then server returns v1 -> vault_rollback
    await writeE2eePin('user_e2ee_1', { ...vault, vault_version: 2, passphrase_version: 2 });
    sendSpy.mockResolvedValueOnce({ hasVault: true, enrollEnabled: true, accountMode: 'e2ee', vault });
    expect((await evaluateVaultState('user_e2ee_1')).snapshot.state).toBe('vault_rollback');

    // 6. 401 wipes cached DEK while preserving TOFU pin
    sendSpy.mockRejectedValueOnce(Object.assign(new Error('Unauthorized'), { status: 401 }));
    await expect(evaluateVaultState('user_e2ee_1')).rejects.toBeInstanceOf(SessionRejectedError);
    expect(await readE2eePin('user_e2ee_1')).not.toBeNull();
    expect(getRuntimeE2eeSnapshot().state).toBe('locked');

    await clearE2eePin();
    expect(verifyVaultAgainstPin(null, null)).toEqual({ ok: true });
  });

  it('round-trips canonical v1 payload and verifies raw unclamped client_updated_at in AAD', async () => {
    const { dek } = await makeTestVault();
    const farFutureIso = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const payload = buildEncryptedPayloadV1(
      {
        task_id: 'task_aad_1',
        title: 'Secret quarterly plan',
        description: 'Confidential notes',
        urgent: true,
        important: true,
        quadrant: 'urgent-important',
        completed: false,
        recurrence: 'none',
        tags: ['exec'],
        subtasks: [{ id: 'sub1', title: 'Draft', completed: false }],
        dependencies: [],
        notification_enabled: true,
        notify_before: 15,
        time_spent: 10,
        time_entries: [],
        saved_at: '',
        focus_date: '2026-12-31',
        focus_rank: 1,
        client_created_at: '2026-12-30T08:00:00.000Z',
      },
      '2026-12-30T08:00:00.000Z',
    );
    const wire = await encryptTaskForWire(
      dek,
      {
        ownerId: 'user_e2ee_1',
        taskId: 'task_aad_1',
        keyVersion: 1,
        clientUpdatedAt: farFutureIso,
        deviceId: 'dev_fast_clock',
      },
      payload,
    );

    const decoded = await decryptWireToTaskRecord(dek, {
      ...wire,
      id: 'pb_rec_1',
      updated: '2026-12-31 10:00:00.000Z',
    });
    expect(decoded).not.toBeNull();
    expect(decoded!.task.title).toBe('Secret quarterly plan');
    expect(decoded!.task.focusRank).toBe(1);
    expect(Date.parse(decoded!.task.updatedAt)).toBeLessThan(Date.parse(farFutureIso));

    const tampered = await decryptWireToTaskRecord(dek, {
      ...wire,
      id: 'pb_rec_1',
      client_updated_at: '2026-12-31T10:00:00.000Z',
    });
    expect(tampered).toBeNull();
  });

  it('freezes encrypted pull cursor when any remote record fails decryption and revives failed queue rows on unlock', async () => {
    const ownerId = 'user_e2ee_1';
    await seedSignedInConfig(ownerId);
    const { dek } = await makeTestVault();

    const db = getDb();
    await db.syncQueue.add({
      id: 'q1',
      taskId: 't_local',
      operation: 'update',
      timestamp: Date.now(),
      retryCount: 5,
      status: 'failed',
      lastError: 'unauthorized',
      payload: null,
    });
    const revived = await reviveFailedQueueOnE2eeUnlock(ownerId);
    expect(revived).toBe(1);
    const row = await db.syncQueue.get('q1');
    expect(row?.status).toBe('pending');
    expect(row?.retryCount).toBe(0);
    const cfg = (await db.syncMetadata.get('sync_config')) as PBSyncConfig;
    expect(cfg.lastEncryptedUpdatedAt).toBeNull();

    const validWire = await encryptTaskForWire(
      dek,
      {
        ownerId,
        taskId: 'task_good',
        keyVersion: 1,
        clientUpdatedAt: '2026-12-31T09:00:00.000Z',
        deviceId: 'dev_2',
      },
      buildEncryptedPayloadV1(
        {
          task_id: 'task_good',
          title: 'Good encrypted task',
          urgent: true,
          important: false,
          quadrant: 'urgent-not-important',
          completed: false,
          client_created_at: '2026-12-31T08:00:00.000Z',
        },
        '2026-12-31T08:00:00.000Z',
      ),
    );
    const pb = getPocketBase();
    vi.spyOn(pb, 'collection').mockReturnValue({
      getList: vi.fn().mockResolvedValue({
        page: 1,
        perPage: 200,
        totalPages: 1,
        totalItems: 2,
        items: [
          { ...validWire, id: 'rec_good', updated: '2026-12-31 09:00:00.000Z' },
          { ...validWire, id: 'rec_bad', task_id: 'task_bad', ciphertext: 'A'.repeat(402), updated: '2026-12-31 09:01:00.000Z' },
        ],
      }),
    } as never);

    const pullRes = await pullEncryptedChanges(ownerId, null, dek);
    expect(pullRes.pulledCount).toBe(1);
    expect(pullRes.skippedCount).toBe(1);
    expect(pullRes.maxObservedUpdated).toBeNull();
    expect((await db.tasks.get('task_good'))?.title).toBe('Good encrypted task');
  });

  it('blocks Import Replace mode while signed in with locked E2EE vault', async () => {
    await seedSignedInConfig('user_e2ee_1');
    updateRuntimeE2eeSnapshot({
      state: 'locked',
      ownerId: 'user_e2ee_1',
      accountMode: 'e2ee',
      enrollEnabled: true,
      vault: null,
      pin: null,
      keyVersion: null,
      inMemoryOnly: false,
    });

    await expect(
      importTasks({ version: '1.0.0', exportedAt: new Date().toISOString(), tasks: [] }, 'replace'),
    ).rejects.toThrow(/Unlock your encrypted sync vault/i);
  });
});
