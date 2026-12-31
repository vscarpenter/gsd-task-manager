import { getDb } from '@/lib/db';
import { getSyncQueue } from '../queue';
import { assertSyncSessionCurrent } from '../sync-session';
import type { PBSyncConfig } from '../types';
import { E2EE_CONSTANTS } from './constants';
import {
  buildPassphraseWrapAad,
  buildRecoveryWrapAad,
  derivePassphraseKek,
  deriveRecoveryKek,
  deriveVaultAuthProof,
  generateDek,
  generateRandomBytes,
  generateVaultUuid,
  unwrapDek,
  validateKdfParams,
  wrapDek,
} from './crypto';
import { constantTimeEqual, decodeBase64Url, encodeBase64Url, utf8Encode } from './encoding';
import { generateRecoveryKey, parseRecoveryKey } from './recovery-key';
import type { VaultRecord } from './types';
import type { CreateVaultBody } from './vault-api';

export interface UnlockCredential {
  passphrase?: string;
  recoveryKey?: string;
}

export async function unwrapRawDekFromVault(
  ownerId: string,
  vault: VaultRecord,
  credential: UnlockCredential,
): Promise<Uint8Array<ArrayBuffer>> {
  validateKdfParams(vault.kdf, vault.kdf_params);
  if (credential.passphrase) {
    const salt = decodeBase64Url(vault.kdf_salt);
    const kek = await derivePassphraseKek(credential.passphrase, salt, vault.kdf_params.iterations);
    const aad = buildPassphraseWrapAad({
      userId: ownerId,
      vaultUuid: vault.vault_uuid,
      keyVersion: vault.key_version,
      passphraseVersion: vault.passphrase_version,
      kdf: vault.kdf,
      iterations: vault.kdf_params.iterations,
      kdfSalt: vault.kdf_salt,
    });
    return unwrapDek(vault.wrapped_dek_passphrase, kek, aad);
  }
  if (credential.recoveryKey) {
    const rawRecovery = await parseRecoveryKey(credential.recoveryKey);
    const recoverySalt = decodeBase64Url(vault.recovery_salt);
    const kek = await deriveRecoveryKek(rawRecovery, recoverySalt, ownerId, vault.vault_uuid);
    const aad = buildRecoveryWrapAad({
      userId: ownerId,
      vaultUuid: vault.vault_uuid,
      keyVersion: vault.key_version,
      recoveryVersion: vault.recovery_version,
      recoverySalt: vault.recovery_salt,
    });
    return unwrapDek(vault.wrapped_dek_recovery, kek, aad);
  }
  throw new Error('Provide either your sync passphrase or recovery key.');
}

export async function verifyDekCommitment(
  ownerId: string,
  rawDek: Uint8Array,
  vault: VaultRecord,
  expectedAuthHash: string,
): Promise<string> {
  const { proofBase64Url, hashHex } = await deriveVaultAuthProof(rawDek, {
    vaultAuthSalt: decodeBase64Url(vault.vault_auth_salt),
    userId: ownerId,
    vaultUuid: vault.vault_uuid,
    keyVersion: vault.key_version,
    vaultVersion: vault.vault_version,
  });
  if (!constantTimeEqual(utf8Encode(hashHex), utf8Encode(expectedAuthHash))) {
    throw new Error('Vault key commitment verification failed.');
  }
  return proofBase64Url;
}

export async function deriveNextAuthHash(
  ownerId: string,
  rawDek: Uint8Array,
  vaultAuthSaltB64: string,
  vaultUuid: string,
  keyVersion: number,
  nextVaultVersion: number,
): Promise<string> {
  const { hashHex } = await deriveVaultAuthProof(rawDek, {
    vaultAuthSalt: decodeBase64Url(vaultAuthSaltB64),
    userId: ownerId,
    vaultUuid,
    keyVersion,
    vaultVersion: nextVaultVersion,
  });
  return hashHex;
}

async function wrapInitialDekMaterial(params: {
  ownerId: string;
  vaultUuid: string;
  passphrase: string;
  rawDek: Uint8Array<ArrayBuffer>;
  rawRecovery: Uint8Array<ArrayBuffer>;
  kdfSalt: Uint8Array<ArrayBuffer>;
  recoverySalt: Uint8Array<ArrayBuffer>;
  vaultAuthSalt: Uint8Array<ArrayBuffer>;
}) {
  const kdfSaltB64 = encodeBase64Url(params.kdfSalt);
  const recoverySaltB64 = encodeBase64Url(params.recoverySalt);
  const iters = E2EE_CONSTANTS.PBKDF2_DEFAULT_ITERATIONS;
  const [passKek, recKek] = await Promise.all([
    derivePassphraseKek(params.passphrase, params.kdfSalt, iters),
    deriveRecoveryKek(params.rawRecovery, params.recoverySalt, params.ownerId, params.vaultUuid),
  ]);
  const [wrappedPass, wrappedRec, authProof] = await Promise.all([
    wrapDek(params.rawDek, passKek, buildPassphraseWrapAad({
      userId: params.ownerId, vaultUuid: params.vaultUuid, keyVersion: 1, passphraseVersion: 1,
      kdf: 'pbkdf2-sha256', iterations: iters, kdfSalt: kdfSaltB64,
    })),
    wrapDek(params.rawDek, recKek, buildRecoveryWrapAad({
      userId: params.ownerId, vaultUuid: params.vaultUuid, keyVersion: 1, recoveryVersion: 1,
      recoverySalt: recoverySaltB64,
    })),
    deriveVaultAuthProof(params.rawDek, {
      vaultAuthSalt: params.vaultAuthSalt, userId: params.ownerId, vaultUuid: params.vaultUuid,
      keyVersion: 1, vaultVersion: 1,
    }),
  ]);
  return { kdfSaltB64, recoverySaltB64, wrappedPass, wrappedRec, authHash: authProof.hashHex };
}

export async function buildFreshVaultMaterial(
  ownerId: string,
  passphrase: string,
  deviceId?: string,
): Promise<{ body: CreateVaultBody; rawDek: Uint8Array<ArrayBuffer>; recoveryKeyFormatted: string }> {
  const vaultUuid = generateVaultUuid();
  const rawDek = generateDek();
  const { keyBytes: rawRecovery, formatted: recoveryKeyFormatted } = await generateRecoveryKey();
  const kdfSalt = generateRandomBytes(E2EE_CONSTANTS.SALT_BYTES);
  const recoverySalt = generateRandomBytes(E2EE_CONSTANTS.SALT_BYTES);
  const vaultAuthSalt = generateRandomBytes(E2EE_CONSTANTS.SALT_BYTES);
  const wrapped = await wrapInitialDekMaterial({
    ownerId, vaultUuid, passphrase, rawDek, rawRecovery, kdfSalt, recoverySalt, vaultAuthSalt,
  });
  return {
    rawDek,
    recoveryKeyFormatted,
    body: {
      vault_uuid: vaultUuid,
      kdf: 'pbkdf2-sha256',
      kdf_params: { iterations: E2EE_CONSTANTS.PBKDF2_DEFAULT_ITERATIONS },
      kdf_salt: wrapped.kdfSaltB64,
      recovery_salt: wrapped.recoverySaltB64,
      vault_auth_salt: encodeBase64Url(vaultAuthSalt),
      wrapped_dek_passphrase: wrapped.wrappedPass,
      wrapped_dek_recovery: wrapped.wrappedRec,
      vault_auth_hash: wrapped.authHash,
      ...(deviceId ? { device_id: deviceId } : {}),
    },
  };
}

export async function prepareLocalDataAfterVaultChange(
  ownerId: string,
  keepLocalTasks: boolean,
): Promise<void> {
  const db = getDb();
  await db.transaction('rw', [db.tasks, db.archivedTasks, db.deletedTasks, db.syncQueue, db.syncMetadata], async () => {
    // Fence destructive cleanup to the originating account before mutating any table.
    await assertSyncSessionCurrent(ownerId);
    await db.syncQueue.clear();
    if (!keepLocalTasks) {
      await db.tasks.clear();
      await db.archivedTasks.clear();
      await db.deletedTasks.clear();
    }
    const cfg = (await db.syncMetadata.get('sync_config')) as PBSyncConfig | undefined;
    if (cfg && cfg.key === 'sync_config') {
      await db.syncMetadata.put({ ...cfg, lastClientUpdatedAt: null, lastEncryptedUpdatedAt: null });
    }
  });
  if (keepLocalTasks) {
    await assertSyncSessionCurrent(ownerId);
    await getSyncQueue().populateFromExistingTasks();
  }
}
