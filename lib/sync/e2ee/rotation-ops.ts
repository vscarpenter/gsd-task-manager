import { getDeviceId } from '../pb-sync-helpers';
import { importNonExtractableDek } from './crypto';
import { decodeBase64Url } from './encoding';
import { storeLocalDek, withE2eeLock, writeE2eePin } from './key-store';
import {
  buildPendingRotationMaterial,
  drainAndStageRotation,
  finalizeStagedRotation,
  finishRotationState,
  unwrapPendingDekFromVault,
} from './rotation-helpers';
import { setE2eeSnapshot } from './state';
import type { RotationProgress, VaultRecord } from './types';
import { abortRemoteRotation, fetchVaultStatus, startRemoteRotation } from './vault-api';
import {
  deriveNextAuthHash,
  unwrapRawDekFromVault,
  verifyDekCommitment,
  type UnlockCredential,
} from './vault-helpers';

async function runTwoStepOrPromote(params: {
  ownerId: string;
  started: { state: VaultRecord['state']; vault: VaultRecord };
  rawOldDek: Uint8Array;
  rawNewDek: Uint8Array;
  pendingAuthSalt: Uint8Array;
  newKeyVersion: number;
  deviceId: string;
  forceTakeover: boolean;
  onProgress?: (p: RotationProgress) => void;
}): Promise<{ promotedVault: VaultRecord; rotatedCount: number }> {
  if (params.started.state !== 'rotating') {
    return { promotedVault: params.started.vault, rotatedCount: 0 };
  }
  const [oldDek, newDek] = await Promise.all([
    importNonExtractableDek(params.rawOldDek),
    importNonExtractableDek(params.rawNewDek),
  ]);
  const rotatedCount = await drainAndStageRotation({
    ownerId: params.ownerId,
    oldDek,
    newDek,
    newKeyVersion: params.newKeyVersion,
    deviceId: params.deviceId,
    forceTakeover: params.forceTakeover,
    onProgress: params.onProgress,
  });
  params.onProgress?.({ phase: 'finalizing', completed: rotatedCount, total: rotatedCount });
  const promotedVault = await finalizeStagedRotation({
    ownerId: params.ownerId,
    vault: params.started.vault,
    rawNewDek: params.rawNewDek,
    pendingAuthSalt: params.pendingAuthSalt,
    newKeyVersion: params.newKeyVersion,
  });
  return { promotedVault, rotatedCount };
}

async function executeNewRotation(params: {
  ownerId: string;
  vault: VaultRecord;
  rawOldDek: Uint8Array;
  newPassphrase: string;
  deviceId: string;
  revokeOtherDevices: boolean;
  forceTakeover: boolean;
  onProgress?: (p: RotationProgress) => void;
  onRecoveryKeyCreated?: (recoveryKeyFormatted: string) => void;
}): Promise<{ vault: VaultRecord; newRecoveryKeyFormatted: string; rotatedCount: number }> {
  const { ownerId, vault, rawOldDek } = params;
  params.onProgress?.({ phase: 'starting', completed: 0, total: 0 });
  const authProof = await verifyDekCommitment(ownerId, rawOldDek, vault, vault.vault_auth_hash);
  const nextOldAuthHash = await deriveNextAuthHash(
    ownerId, rawOldDek, vault.vault_auth_salt, vault.vault_uuid, vault.key_version, vault.vault_version + 1,
  );
  const mat = await buildPendingRotationMaterial({
    ownerId, vault, newPassphrase: params.newPassphrase, authProof, nextOldAuthHash, deviceId: params.deviceId,
  });
  try {
    const started = await startRemoteRotation(mat.body);
    // Surface the committed rotation recovery key immediately so a failure in
    // staging, finalization, or session revocation cannot silently discard it.
    params.onRecoveryKeyCreated?.(mat.newRecoveryFormatted);
    const { promotedVault, rotatedCount } = await runTwoStepOrPromote({
      ownerId, started, rawOldDek, rawNewDek: mat.rawNewDek, pendingAuthSalt: mat.pendingAuthSalt,
      newKeyVersion: mat.body.pending_key_version, deviceId: params.deviceId, forceTakeover: params.forceTakeover,
      onProgress: params.onProgress,
    });
    const newDek = await importNonExtractableDek(mat.rawNewDek);
    await finishRotationState({
      ownerId, promotedVault, newDek, revokeOtherDevices: params.revokeOtherDevices, onProgress: params.onProgress,
    });
    params.onProgress?.({ phase: 'done', completed: rotatedCount, total: rotatedCount });
    return { vault: promotedVault, newRecoveryKeyFormatted: mat.newRecoveryFormatted, rotatedCount };
  } finally {
    mat.rawNewDek.fill(0);
  }
}

export async function rotateVaultDek(params: {
  ownerId: string;
  credential: UnlockCredential;
  newPassphrase: string;
  revokeOtherDevices?: boolean;
  forceTakeover?: boolean;
  onProgress?: (p: RotationProgress) => void;
  onRecoveryKeyCreated?: (recoveryKeyFormatted: string) => void;
}): Promise<{ vault: VaultRecord; newRecoveryKeyFormatted: string; rotatedCount: number }> {
  return withE2eeLock(params.ownerId, async () => {
    const status = await fetchVaultStatus();
    if (!status.vault || status.vault.state !== 'active') {
      throw new Error('Vault must be active to start encryption key rotation.');
    }
    const deviceId = await getDeviceId();
    const rawOldDek = await unwrapRawDekFromVault(params.ownerId, status.vault, params.credential);
    try {
      return await executeNewRotation({
        ownerId: params.ownerId, vault: status.vault, rawOldDek, newPassphrase: params.newPassphrase, deviceId,
        revokeOtherDevices: params.revokeOtherDevices ?? true, forceTakeover: params.forceTakeover ?? false,
        onProgress: params.onProgress, onRecoveryKeyCreated: params.onRecoveryKeyCreated,
      });
    } finally {
      rawOldDek.fill(0);
    }
  });
}

export async function resumeVaultRotation(params: {
  ownerId: string;
  oldCredential: UnlockCredential;
  newCredential: UnlockCredential;
  revokeOtherDevices?: boolean;
  forceTakeover?: boolean;
  onProgress?: (p: RotationProgress) => void;
}): Promise<{ vault: VaultRecord; rotatedCount: number }> {
  return withE2eeLock(params.ownerId, async () => {
    const status = await fetchVaultStatus();
    if (!status.vault || status.vault.state !== 'rotating' || !status.vault.pending_vault_auth_salt) {
      throw new Error('No in-progress key rotation to resume.');
    }
    const vault = status.vault;
    const rawOldDek = await unwrapRawDekFromVault(params.ownerId, vault, params.oldCredential);
    const rawNewDek = await unwrapPendingDekFromVault(params.ownerId, vault, params.newCredential);
    try {
      const deviceId = await getDeviceId();
      const { promotedVault, rotatedCount } = await runTwoStepOrPromote({
        ownerId: params.ownerId, started: { state: 'rotating', vault }, rawOldDek, rawNewDek,
        pendingAuthSalt: decodeBase64Url(vault.pending_vault_auth_salt!),
        newKeyVersion: vault.pending_key_version!, deviceId, forceTakeover: params.forceTakeover ?? false,
        onProgress: params.onProgress,
      });
      const newDek = await importNonExtractableDek(rawNewDek);
      await finishRotationState({
        ownerId: params.ownerId, promotedVault, newDek,
        revokeOtherDevices: params.revokeOtherDevices ?? true, onProgress: params.onProgress,
      });
      params.onProgress?.({ phase: 'done', completed: rotatedCount, total: rotatedCount });
      return { vault: promotedVault, rotatedCount };
    } finally {
      rawOldDek.fill(0);
      rawNewDek.fill(0);
    }
  });
}

export async function abortVaultRotation(params: {
  ownerId: string;
  credential: UnlockCredential;
}): Promise<VaultRecord> {
  return withE2eeLock(params.ownerId, async () => {
    const status = await fetchVaultStatus();
    if (!status.vault || status.vault.state !== 'rotating') {
      throw new Error('No in-progress key rotation to abort.');
    }
    const vault = status.vault;
    const rawOldDek = await unwrapRawDekFromVault(params.ownerId, vault, params.credential);
    try {
      const authProof = await verifyDekCommitment(params.ownerId, rawOldDek, vault, vault.vault_auth_hash);
      const nextAuthHash = await deriveNextAuthHash(
        params.ownerId, rawOldDek, vault.vault_auth_salt, vault.vault_uuid, vault.key_version, vault.vault_version + 1,
      );
      const restored = await abortRemoteRotation({
        expected_vault_version: vault.vault_version,
        auth_proof: authProof,
        next_auth_hash: nextAuthHash,
      });
      const dek = await importNonExtractableDek(rawOldDek);
      const handle = await storeLocalDek(params.ownerId, restored, dek);
      const pin = await writeE2eePin(params.ownerId, restored);
      setE2eeSnapshot(
        {
          state: 'active', ownerId: params.ownerId, accountMode: 'e2ee',
          enrollEnabled: status.enrollEnabled, vault: restored, pin,
          keyVersion: restored.key_version, inMemoryOnly: handle.inMemoryOnly,
        },
        'state_changed',
      );
      return restored;
    } finally {
      rawOldDek.fill(0);
    }
  });
}
