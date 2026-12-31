import { getDeviceId } from '../pb-sync-helpers';
import { assertSyncSessionCurrent } from '../sync-session';
import { E2EE_CONSTANTS } from './constants';
import {
  buildPassphraseWrapAad,
  buildRecoveryWrapAad,
  derivePassphraseKek,
  deriveRecoveryKek,
  generateRandomBytes,
  importNonExtractableDek,
  wrapDek,
} from './crypto';
import { encodeBase64Url } from './encoding';
import {
  clearE2eePin,
  clearLocalDek,
  readE2eePin,
  storeLocalDek,
  verifyVaultAgainstPin,
  withE2eeLock,
  writeE2eePin,
} from './key-store';
import { generateRecoveryKey } from './recovery-key';
import { setE2eeSnapshot } from './state';
import { reviveFailedQueueOnE2eeUnlock } from './pull-encrypted';
import type { VaultRecord } from './types';
import { fetchVaultStatus, resetRemoteVault, updateRemoteVault } from './vault-api';
import {
  buildFreshVaultMaterial,
  deriveNextAuthHash,
  prepareLocalDataAfterVaultChange,
  unwrapRawDekFromVault,
  verifyDekCommitment,
  type UnlockCredential,
} from './vault-helpers';

export type { UnlockCredential } from './vault-helpers';

async function publishUpdatedVault(
  ownerId: string,
  updated: VaultRecord,
  enrollEnabled: boolean,
): Promise<void> {
  const pin = await writeE2eePin(ownerId, updated);
  setE2eeSnapshot(
    {
      state: 'active',
      ownerId,
      accountMode: 'e2ee',
      enrollEnabled,
      vault: updated,
      pin,
      keyVersion: updated.key_version,
      inMemoryOnly: false,
    },
    'state_changed',
  );
}

function vaultStateToClientState(state: VaultRecord['state']) {
  if (state === 'migrating') return 'migrating' as const;
  if (state === 'rotating') return 'rotating' as const;
  return 'active' as const;
}

export async function unlockVaultWithCredential(
  ownerId: string,
  credential: UnlockCredential,
): Promise<{ vault: VaultRecord; inMemoryOnly: boolean }> {
  return withE2eeLock(ownerId, async () => {
    const status = await fetchVaultStatus();
    if (!status.hasVault || !status.vault) throw new Error('No encryption vault found for this account.');
    const check = verifyVaultAgainstPin(await readE2eePin(ownerId), status.vault);
    if (!check.ok) throw new Error(`Vault safety check failed (${check.reason}).`);

    const rawDek = await unwrapRawDekFromVault(ownerId, status.vault, credential);
    try {
      await verifyDekCommitment(ownerId, rawDek, status.vault, status.vault.vault_auth_hash);
      const dek = await importNonExtractableDek(rawDek);
      const handle = await storeLocalDek(ownerId, status.vault, dek);
      const pin = await writeE2eePin(ownerId, status.vault);
      await reviveFailedQueueOnE2eeUnlock(ownerId);
      setE2eeSnapshot(
        {
          state: vaultStateToClientState(status.vault.state),
          ownerId,
          accountMode: status.accountMode,
          enrollEnabled: status.enrollEnabled,
          vault: status.vault,
          pin,
          keyVersion: status.vault.key_version,
          inMemoryOnly: handle.inMemoryOnly,
        },
        'unlocked',
      );
      return { vault: status.vault, inMemoryOnly: handle.inMemoryOnly };
    } finally {
      rawDek.fill(0);
    }
  });
}

async function buildPassphraseRewrap(
  ownerId: string,
  vault: VaultRecord,
  rawDek: Uint8Array,
  newPassphrase: string,
) {
  const iters = E2EE_CONSTANTS.PBKDF2_DEFAULT_ITERATIONS;
  const nextSalt = generateRandomBytes(E2EE_CONSTANTS.SALT_BYTES);
  const nextSaltB64 = encodeBase64Url(nextSalt);
  const nextKek = await derivePassphraseKek(newPassphrase, nextSalt, iters);
  const aad = buildPassphraseWrapAad({
    userId: ownerId, vaultUuid: vault.vault_uuid, keyVersion: vault.key_version,
    passphraseVersion: vault.passphrase_version + 1, kdf: 'pbkdf2-sha256', iterations: iters, kdfSalt: nextSaltB64,
  });
  return { nextSaltB64, iterations: iters, wrapped: await wrapDek(rawDek, nextKek, aad) };
}

export async function changeVaultPassphrase(params: {
  ownerId: string;
  credential: UnlockCredential;
  newPassphrase: string;
}): Promise<VaultRecord> {
  return withE2eeLock(params.ownerId, async () => {
    const status = await fetchVaultStatus();
    if (!status.vault || status.vault.state !== 'active') {
      throw new Error('Vault must be active to change the sync passphrase.');
    }
    const vault = status.vault;
    const rawDek = await unwrapRawDekFromVault(params.ownerId, vault, params.credential);
    try {
      const authProof = await verifyDekCommitment(params.ownerId, rawDek, vault, vault.vault_auth_hash);
      const nextAuthHash = await deriveNextAuthHash(
        params.ownerId, rawDek, vault.vault_auth_salt, vault.vault_uuid, vault.key_version, vault.vault_version + 1,
      );
      const rewrap = await buildPassphraseRewrap(params.ownerId, vault, rawDek, params.newPassphrase);
      const updated = await updateRemoteVault({
        expected_vault_version: vault.vault_version,
        auth_proof: authProof,
        next_auth_hash: nextAuthHash,
        kdf: 'pbkdf2-sha256',
        kdf_params: { iterations: rewrap.iterations },
        kdf_salt: rewrap.nextSaltB64,
        wrapped_dek_passphrase: rewrap.wrapped,
      });
      await publishUpdatedVault(params.ownerId, updated, status.enrollEnabled);
      return updated;
    } finally {
      rawDek.fill(0);
    }
  });
}

async function buildRecoveryRewrap(ownerId: string, vault: VaultRecord, rawDek: Uint8Array) {
  const { keyBytes: rawRecovery, formatted: recoveryKeyFormatted } = await generateRecoveryKey();
  const recSalt = generateRandomBytes(E2EE_CONSTANTS.SALT_BYTES);
  const recSaltB64 = encodeBase64Url(recSalt);
  const recKek = await deriveRecoveryKek(rawRecovery, recSalt, ownerId, vault.vault_uuid);
  const aad = buildRecoveryWrapAad({
    userId: ownerId, vaultUuid: vault.vault_uuid, keyVersion: vault.key_version,
    recoveryVersion: vault.recovery_version + 1, recoverySalt: recSaltB64,
  });
  return { recSaltB64, recoveryKeyFormatted, wrapped: await wrapDek(rawDek, recKek, aad) };
}

export async function regenerateVaultRecoveryKey(params: {
  ownerId: string;
  credential: UnlockCredential;
}): Promise<{ vault: VaultRecord; recoveryKeyFormatted: string }> {
  return withE2eeLock(params.ownerId, async () => {
    const status = await fetchVaultStatus();
    if (!status.vault || status.vault.state !== 'active') {
      throw new Error('Vault must be active to regenerate the recovery key.');
    }
    const vault = status.vault;
    const rawDek = await unwrapRawDekFromVault(params.ownerId, vault, params.credential);
    try {
      const authProof = await verifyDekCommitment(params.ownerId, rawDek, vault, vault.vault_auth_hash);
      const nextAuthHash = await deriveNextAuthHash(
        params.ownerId, rawDek, vault.vault_auth_salt, vault.vault_uuid, vault.key_version, vault.vault_version + 1,
      );
      const rewrap = await buildRecoveryRewrap(params.ownerId, vault, rawDek);
      const updated = await updateRemoteVault({
        expected_vault_version: vault.vault_version,
        auth_proof: authProof,
        next_auth_hash: nextAuthHash,
        recovery_salt: rewrap.recSaltB64,
        wrapped_dek_recovery: rewrap.wrapped,
      });
      await publishUpdatedVault(params.ownerId, updated, status.enrollEnabled);
      return { vault: updated, recoveryKeyFormatted: rewrap.recoveryKeyFormatted };
    } finally {
      rawDek.fill(0);
    }
  });
}

export async function exportMcpKeyFileJson(
  ownerId: string,
  credential: UnlockCredential,
): Promise<string> {
  const status = await fetchVaultStatus();
  if (!status.vault) throw new Error('No encryption vault found.');
  const rawDek = await unwrapRawDekFromVault(ownerId, status.vault, credential);
  try {
    await verifyDekCommitment(ownerId, rawDek, status.vault, status.vault.vault_auth_hash);
    return JSON.stringify(
      {
        format: 'gsd-e2ee-mcp-key-v1',
        ownerId,
        vaultUuid: status.vault.vault_uuid,
        keyVersion: status.vault.key_version,
        dekBase64Url: encodeBase64Url(rawDek),
      },
      null,
      2,
    );
  } finally {
    rawDek.fill(0);
  }
}

export async function resetEncryptedVault(params: {
  ownerId: string;
  newPassphrase: string;
  keepLocalTasks: boolean;
}): Promise<{ vault: VaultRecord; recoveryKeyFormatted: string }> {
  return withE2eeLock(params.ownerId, async () => {
    const deviceId = await getDeviceId();
    const { body, rawDek, recoveryKeyFormatted } = await buildFreshVaultMaterial(
      params.ownerId,
      params.newPassphrase,
      deviceId,
    );
    const created = await resetRemoteVault({ confirm: 'RESET_VAULT', vault: body });
    const dek = await importNonExtractableDek(rawDek);
    rawDek.fill(0);

    await assertSyncSessionCurrent(params.ownerId);
    await clearE2eePin();
    const handle = await storeLocalDek(params.ownerId, created, dek);
    const pin = await writeE2eePin(params.ownerId, created);
    await prepareLocalDataAfterVaultChange(params.ownerId, params.keepLocalTasks);

    setE2eeSnapshot(
      {
        state: created.state === 'migrating' ? 'migrating' : 'active',
        ownerId: params.ownerId,
        accountMode: 'e2ee',
        enrollEnabled: true,
        vault: created,
        pin,
        keyVersion: created.key_version,
        inMemoryOnly: handle.inMemoryOnly,
      },
      'vault_changed',
    );
    return { vault: created, recoveryKeyFormatted };
  });
}

export async function acknowledgeVaultChanged(params: {
  ownerId: string;
  keepLocalTasks: boolean;
}): Promise<void> {
  return withE2eeLock(params.ownerId, async () => {
    await assertSyncSessionCurrent(params.ownerId);
    await clearLocalDek(params.ownerId);
    await clearE2eePin();
    await prepareLocalDataAfterVaultChange(params.ownerId, params.keepLocalTasks);
    const status = await fetchVaultStatus();
    setE2eeSnapshot(
      {
        state: status.hasVault ? 'locked' : 'plaintext',
        ownerId: params.ownerId,
        accountMode: status.accountMode,
        enrollEnabled: status.enrollEnabled,
        vault: status.vault,
        pin: null,
        keyVersion: null,
        inMemoryOnly: false,
      },
      'vault_changed',
    );
  });
}
