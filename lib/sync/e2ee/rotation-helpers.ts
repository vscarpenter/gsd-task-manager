import { E2EE_CONSTANTS, type NonExtractableDekHandle } from './constants';
import {
  buildPassphraseWrapAad,
  buildRecoveryWrapAad,
  decryptTaskPayload,
  derivePassphraseKek,
  deriveRecoveryKek,
  deriveVaultAuthProof,
  encryptTaskPayload,
  generateDek,
  generateRandomBytes,
  unwrapDek,
  validateKdfParams,
  wrapDek,
} from './crypto';
import { decodeBase64Url, encodeBase64Url } from './encoding';
import { storeLocalDek, writeE2eePin } from './key-store';
import { reviveFailedQueueOnE2eeUnlock } from './pull-encrypted';
import { generateRecoveryKey, parseRecoveryKey } from './recovery-key';
import { setE2eeSnapshot } from './state';
import type { EncryptedTaskWireRecord, RotationProgress, VaultRecord } from './types';
import {
  fetchRotationSourceBatch,
  finalizeRemoteRotation,
  revokeOtherSessions,
  uploadRotationBatch,
  type RotationBatchItem,
  type StartRotationBody,
} from './vault-api';
import type { UnlockCredential } from './vault-helpers';

const MAX_BATCH_ITEMS = 100;
const MAX_BATCH_JSON_BYTES = 2 * 1024 * 1024;

interface PendingRotationSalts {
  kdfSalt: Uint8Array<ArrayBuffer>;
  recSalt: Uint8Array<ArrayBuffer>;
  authSalt: Uint8Array<ArrayBuffer>;
  kdfSaltB64: string;
  recSaltB64: string;
  authSaltB64: string;
}

function generatePendingSalts(): PendingRotationSalts {
  const kdfSalt = generateRandomBytes(E2EE_CONSTANTS.SALT_BYTES);
  const recSalt = generateRandomBytes(E2EE_CONSTANTS.SALT_BYTES);
  const authSalt = generateRandomBytes(E2EE_CONSTANTS.SALT_BYTES);
  return {
    kdfSalt,
    recSalt,
    authSalt,
    kdfSaltB64: encodeBase64Url(kdfSalt),
    recSaltB64: encodeBase64Url(recSalt),
    authSaltB64: encodeBase64Url(authSalt),
  };
}

async function wrapPendingDek(
  ownerId: string,
  vault: VaultRecord,
  rawNewDek: Uint8Array<ArrayBuffer>,
  rawNewRecovery: Uint8Array<ArrayBuffer>,
  newPassphrase: string,
  salts: PendingRotationSalts,
): Promise<{ wrappedPass: string; wrappedRec: string; pendingAuthHash: string }> {
  const newKv = vault.key_version + 1;
  const iters = E2EE_CONSTANTS.PBKDF2_DEFAULT_ITERATIONS;
  const [passKek, recKek] = await Promise.all([
    derivePassphraseKek(newPassphrase, salts.kdfSalt, iters),
    deriveRecoveryKek(rawNewRecovery, salts.recSalt, ownerId, vault.vault_uuid),
  ]);
  const passAad = buildPassphraseWrapAad({
    userId: ownerId, vaultUuid: vault.vault_uuid, keyVersion: newKv, passphraseVersion: vault.passphrase_version + 1,
    kdf: 'pbkdf2-sha256', iterations: iters, kdfSalt: salts.kdfSaltB64,
  });
  const recAad = buildRecoveryWrapAad({
    userId: ownerId, vaultUuid: vault.vault_uuid, keyVersion: newKv, recoveryVersion: vault.recovery_version + 1,
    recoverySalt: salts.recSaltB64,
  });
  const [wrappedPass, wrappedRec, pendingAuth] = await Promise.all([
    wrapDek(rawNewDek, passKek, passAad),
    wrapDek(rawNewDek, recKek, recAad),
    deriveVaultAuthProof(rawNewDek, {
      vaultAuthSalt: salts.authSalt, userId: ownerId, vaultUuid: vault.vault_uuid,
      keyVersion: newKv, vaultVersion: vault.vault_version + 1,
    }),
  ]);
  return { wrappedPass, wrappedRec, pendingAuthHash: pendingAuth.hashHex };
}

export async function buildPendingRotationMaterial(params: {
  ownerId: string;
  vault: VaultRecord;
  newPassphrase: string;
  authProof: string;
  nextOldAuthHash: string;
  deviceId: string;
}): Promise<{ body: StartRotationBody; rawNewDek: Uint8Array<ArrayBuffer>; newRecoveryFormatted: string; pendingAuthSalt: Uint8Array<ArrayBuffer> }> {
  const { ownerId, vault } = params;
  const rawNewDek = generateDek();
  const { keyBytes: rawNewRecovery, formatted: newRecoveryFormatted } = await generateRecoveryKey();
  const salts = generatePendingSalts();
  const wrapped = await wrapPendingDek(ownerId, vault, rawNewDek, rawNewRecovery, params.newPassphrase, salts);
  const body: StartRotationBody = {
    expected_vault_version: vault.vault_version, auth_proof: params.authProof, next_auth_hash: params.nextOldAuthHash,
    pending_key_version: vault.key_version + 1, pending_passphrase_version: vault.passphrase_version + 1,
    pending_recovery_version: vault.recovery_version + 1, pending_kdf: 'pbkdf2-sha256',
    pending_kdf_params: { iterations: E2EE_CONSTANTS.PBKDF2_DEFAULT_ITERATIONS },
    pending_kdf_salt: salts.kdfSaltB64, pending_recovery_salt: salts.recSaltB64,
    pending_vault_auth_salt: salts.authSaltB64, pending_wrapped_dek_passphrase: wrapped.wrappedPass,
    pending_wrapped_dek_recovery: wrapped.wrappedRec, pending_vault_auth_hash: wrapped.pendingAuthHash,
    device_id: params.deviceId,
  };
  return { rawNewDek, newRecoveryFormatted, pendingAuthSalt: salts.authSalt, body };
}

async function reencryptRowForRotation(
  row: EncryptedTaskWireRecord,
  params: { ownerId: string; oldDek: NonExtractableDekHandle; newDek: NonExtractableDekHandle; newKeyVersion: number },
): Promise<RotationBatchItem> {
  const payload = await decryptTaskPayload(
    params.oldDek,
    {
      owner: params.ownerId,
      taskId: row.task_id,
      clientUpdatedAt: row.client_updated_at,
      encVersion: E2EE_CONSTANTS.ENVELOPE_VERSION,
      keyVersion: row.key_version,
    },
    row.ciphertext,
  );
  const ciphertext = await encryptTaskPayload(
    params.newDek,
    {
      owner: params.ownerId,
      taskId: row.task_id,
      clientUpdatedAt: row.client_updated_at,
      encVersion: E2EE_CONSTANTS.ENVELOPE_VERSION,
      keyVersion: params.newKeyVersion,
    },
    payload,
  );
  return { task_id: row.task_id, expected_version: row.client_updated_at, key_version: params.newKeyVersion, ciphertext };
}

async function uploadReencryptedPage(
  items: EncryptedTaskWireRecord[],
  params: {
    ownerId: string;
    oldDek: NonExtractableDekHandle;
    newDek: NonExtractableDekHandle;
    newKeyVersion: number;
    deviceId: string;
    forceTakeover: boolean;
    completed: number;
    total: number;
    onProgress?: (p: RotationProgress) => void;
  },
): Promise<number> {
  let completed = params.completed;
  let batch: RotationBatchItem[] = [];
  let batchBytes = 2;
  for (const row of items) {
    // react-doctor-disable-next-line react-doctor/async-await-in-loop -- sequential re-encryption
    const staged = await reencryptRowForRotation(row, params);
    const size = JSON.stringify(staged).length + 1;
    if (batch.length > 0 && batchBytes + size > MAX_BATCH_JSON_BYTES) {
      await uploadRotationBatch(params.deviceId, batch, params.forceTakeover);
      completed += batch.length;
      batch = [];
      batchBytes = 2;
      params.onProgress?.({ phase: 'staging', completed, total: params.total });
    }
    batch.push(staged);
    batchBytes += size;
  }
  if (batch.length > 0) {
    await uploadRotationBatch(params.deviceId, batch, params.forceTakeover);
    completed += batch.length;
    params.onProgress?.({ phase: 'staging', completed, total: params.total });
  }
  return completed;
}

export async function drainAndStageRotation(params: {
  ownerId: string;
  oldDek: NonExtractableDekHandle;
  newDek: NonExtractableDekHandle;
  newKeyVersion: number;
  deviceId: string;
  forceTakeover: boolean;
  onProgress?: (p: RotationProgress) => void;
}): Promise<number> {
  let completed = 0;
  let total = 0;
  while (true) {
    // react-doctor-disable-next-line react-doctor/async-await-in-loop -- zero-offset anti-join drain
    const src = await fetchRotationSourceBatch(MAX_BATCH_ITEMS);
    if (total === 0) total = src.remaining;
    if (src.remaining === 0 || src.items.length === 0) break;
    completed = await uploadReencryptedPage(src.items, { ...params, completed, total });
  }
  return completed;
}

export async function finalizeStagedRotation(params: {
  ownerId: string;
  vault: VaultRecord;
  rawNewDek: Uint8Array;
  pendingAuthSalt: Uint8Array;
  newKeyVersion: number;
}): Promise<VaultRecord> {
  const { proofBase64Url: pendingProof } = await deriveVaultAuthProof(params.rawNewDek, {
    vaultAuthSalt: params.pendingAuthSalt,
    userId: params.ownerId,
    vaultUuid: params.vault.vault_uuid,
    keyVersion: params.newKeyVersion,
    vaultVersion: params.vault.vault_version,
  });
  const { hashHex: nextNewAuthHash } = await deriveVaultAuthProof(params.rawNewDek, {
    vaultAuthSalt: params.pendingAuthSalt,
    userId: params.ownerId,
    vaultUuid: params.vault.vault_uuid,
    keyVersion: params.newKeyVersion,
    vaultVersion: params.vault.vault_version + 1,
  });
  return finalizeRemoteRotation({
    expected_vault_version: params.vault.vault_version,
    pending_auth_proof: pendingProof,
    next_new_auth_hash: nextNewAuthHash,
  });
}

export async function finishRotationState(params: {
  ownerId: string;
  promotedVault: VaultRecord;
  newDek: NonExtractableDekHandle;
  revokeOtherDevices: boolean;
  onProgress?: (p: RotationProgress) => void;
}): Promise<void> {
  const handle = await storeLocalDek(params.ownerId, params.promotedVault, params.newDek);
  const pin = await writeE2eePin(params.ownerId, params.promotedVault);
  await reviveFailedQueueOnE2eeUnlock(params.ownerId);
  if (params.revokeOtherDevices) {
    params.onProgress?.({ phase: 'revoking', completed: 1, total: 1 });
    await revokeOtherSessions();
  }
  setE2eeSnapshot(
    {
      state: 'active',
      ownerId: params.ownerId,
      accountMode: 'e2ee',
      enrollEnabled: true,
      vault: params.promotedVault,
      pin,
      keyVersion: params.promotedVault.key_version,
      inMemoryOnly: handle.inMemoryOnly,
    },
    'unlocked',
  );
}

async function unwrapPendingWithPassphrase(
  ownerId: string,
  vault: VaultRecord,
  passphrase: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const salt = decodeBase64Url(vault.pending_kdf_salt!);
  const iters = vault.pending_kdf_params!.iterations;
  const kek = await derivePassphraseKek(passphrase, salt, iters);
  const aad = buildPassphraseWrapAad({
    userId: ownerId,
    vaultUuid: vault.vault_uuid,
    keyVersion: vault.pending_key_version!,
    passphraseVersion: vault.pending_passphrase_version!,
    kdf: vault.pending_kdf!,
    iterations: iters,
    kdfSalt: vault.pending_kdf_salt!,
  });
  return unwrapDek(vault.pending_wrapped_dek_passphrase!, kek, aad);
}

async function unwrapPendingWithRecovery(
  ownerId: string,
  vault: VaultRecord,
  recoveryKey: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const rawRec = await parseRecoveryKey(recoveryKey);
  const salt = decodeBase64Url(vault.pending_recovery_salt!);
  const kek = await deriveRecoveryKek(rawRec, salt, ownerId, vault.vault_uuid);
  const aad = buildRecoveryWrapAad({
    userId: ownerId,
    vaultUuid: vault.vault_uuid,
    keyVersion: vault.pending_key_version!,
    recoveryVersion: vault.pending_recovery_version!,
    recoverySalt: vault.pending_recovery_salt!,
  });
  return unwrapDek(vault.pending_wrapped_dek_recovery!, kek, aad);
}

function assertPendingRotationMetadata(vault: VaultRecord): void {
  const ok = Boolean(vault.pending_key_version && vault.pending_passphrase_version && vault.pending_recovery_version);
  if (!ok || !vault.pending_kdf || !vault.pending_kdf_params) {
    throw new Error('Vault is missing pending rotation metadata.');
  }
  validateKdfParams(vault.pending_kdf, vault.pending_kdf_params);
}

export async function unwrapPendingDekFromVault(
  ownerId: string,
  vault: VaultRecord,
  credential: UnlockCredential,
): Promise<Uint8Array<ArrayBuffer>> {
  assertPendingRotationMetadata(vault);
  if (credential.passphrase && vault.pending_kdf_salt && vault.pending_wrapped_dek_passphrase) {
    return unwrapPendingWithPassphrase(ownerId, vault, credential.passphrase);
  }
  if (credential.recoveryKey && vault.pending_recovery_salt && vault.pending_wrapped_dek_recovery) {
    return unwrapPendingWithRecovery(ownerId, vault, credential.recoveryKey);
  }
  throw new Error('Provide the new passphrase or recovery key to resume rotation.');
}
