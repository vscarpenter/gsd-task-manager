import { chmodSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash, timingSafeEqual } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { GsdConfig } from '../types.js';
import { confirmUsersPrincipal, getPocketBase, requireUsersPrincipal } from '../pocketbase-client.js';
import {
  E2EE_CONSTANTS,
  McpE2eeError,
  buildPassphraseWrapAad,
  buildRecoveryWrapAad,
  decodeBase64Url,
  derivePassphraseKek,
  deriveRecoveryKek,
  deriveVaultAuthProof,
  encodeBase64Url,
  parseRecoveryKey,
  unwrapDek,
  validateKdfParams,
} from './crypto.js';

export interface McpVaultRecord {
  id: string;
  user: string;
  vault_uuid: string;
  state: 'migrating' | 'active' | 'rotating';
  vault_version: number;
  key_version: number;
  passphrase_version: number;
  recovery_version: number;
  kdf: 'pbkdf2-sha256';
  kdf_params: { iterations: number };
  kdf_salt: string;
  recovery_salt: string;
  vault_auth_salt: string;
  wrapped_dek_passphrase: string;
  wrapped_dek_recovery: string;
  vault_auth_hash: string;
}

export interface McpVaultStatus {
  hasVault: boolean;
  enrollEnabled: boolean;
  accountMode: string;
  vault: McpVaultRecord | null;
}

export interface McpKeyFilePayload {
  format: 'gsd-e2ee-mcp-key-v1';
  ownerId: string;
  vaultUuid: string;
  keyVersion: number;
  dekBase64Url: string;
}

export type AccountEncryptionMode =
  | { mode: 'plaintext' }
  | {
      mode: 'e2ee';
      ownerId: string;
      vault: McpVaultRecord;
      dekBytes: Buffer;
      dekFingerprint: string;
    };

interface CachedKeyEntry {
  cacheKey: string;
  vaultUuid: string;
  vaultVersion: number;
  keyVersion: number;
  dekBytes: Buffer;
  dekFingerprint: string;
}

const keyCache = new Map<string, CachedKeyEntry>();

export function resetMcpE2eeCache(): void {
  for (const entry of keyCache.values()) entry.dekBytes.fill(0);
  keyCache.clear();
}

export function defaultMcpKeyFilePath(): string {
  return join(homedir(), '.config', 'gsd-mcp-server', 'e2ee-key.json');
}

export function writeMcpKeyFile(filePath: string, payload: McpKeyFilePayload): void {
  mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
  writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 });
  if (process.platform !== 'win32') {
    chmodSync(filePath, 0o600);
  }
}

function assertSafeKeyFilePermissions(filePath: string): void {
  let stat;
  try {
    stat = lstatSync(filePath);
  } catch {
    throw new McpE2eeError('key_file_missing', `GSD_ENCRYPTION_KEY_FILE not found: ${filePath}`);
  }
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw new McpE2eeError('key_file_unsafe', 'GSD_ENCRYPTION_KEY_FILE must be a regular file (not a symlink).');
  }
  if (process.platform === 'win32') return;
  if (typeof process.getuid === 'function' && stat.uid !== process.getuid()) {
    throw new McpE2eeError('key_file_unsafe', 'GSD_ENCRYPTION_KEY_FILE must be owned by the current user.');
  }
  if ((stat.mode & 0o077) !== 0) {
    throw new McpE2eeError(
      'key_file_unsafe',
      `GSD_ENCRYPTION_KEY_FILE has overly permissive permissions. Fix with: chmod 600 "${filePath}"`,
    );
  }
}

function isValidKeyFilePayload(parsed: Partial<McpKeyFilePayload>): parsed is McpKeyFilePayload {
  const validFormat = parsed.format === 'gsd-e2ee-mcp-key-v1';
  const validStrings = typeof parsed.vaultUuid === 'string' && typeof parsed.dekBase64Url === 'string';
  const validVersion = typeof parsed.keyVersion === 'number' && Number.isInteger(parsed.keyVersion);
  return validFormat && validStrings && validVersion;
}

export function readValidatedMcpKeyFile(filePath: string): McpKeyFilePayload {
  assertSafeKeyFilePermissions(filePath);
  let parsed: Partial<McpKeyFilePayload>;
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<McpKeyFilePayload>;
  } catch {
    throw new McpE2eeError('key_file_invalid', 'GSD_ENCRYPTION_KEY_FILE contains malformed JSON.');
  }
  if (!isValidKeyFilePayload(parsed)) {
    throw new McpE2eeError('key_file_invalid', 'GSD_ENCRYPTION_KEY_FILE does not match gsd-e2ee-mcp-key-v1 format.');
  }
  return parsed;
}

const PLAINTEXT_VAULT_STATUS: McpVaultStatus = {
  hasVault: false,
  enrollEnabled: false,
  accountMode: 'legacy_opt_in',
  vault: null,
};

function normalizeVaultStatus(res: Partial<McpVaultStatus> | undefined): McpVaultStatus {
  if (!res || typeof res.hasVault !== 'boolean') return PLAINTEXT_VAULT_STATUS;
  return {
    hasVault: res.hasVault,
    enrollEnabled: Boolean(res.enrollEnabled),
    accountMode: res.accountMode ?? (res.hasVault ? 'e2ee' : 'legacy_opt_in'),
    vault: res.vault ?? null,
  };
}

export async function fetchMcpVaultStatus(config: GsdConfig): Promise<McpVaultStatus> {
  const pb = getPocketBase(config);
  if (typeof pb.send !== 'function') return PLAINTEXT_VAULT_STATUS;
  try {
    const res = await pb.send<Partial<McpVaultStatus> | undefined>('/api/gsd/e2ee/vault', { method: 'GET' });
    return normalizeVaultStatus(res);
  } catch (error) {
    const status = (error as { status?: number } | null)?.status;
    if (status === 404) return PLAINTEXT_VAULT_STATUS;
    if (status === 401 || status === 403) await confirmUsersPrincipal(config);
    throw error;
  }
}

function verifyDekCommitment(ownerId: string, dekBytes: Buffer, vault: McpVaultRecord): void {
  const authSalt = decodeBase64Url(vault.vault_auth_salt);
  const { hashHex } = deriveVaultAuthProof(dekBytes, {
    vaultAuthSalt: authSalt,
    userId: ownerId,
    vaultUuid: vault.vault_uuid,
    keyVersion: vault.key_version,
    vaultVersion: vault.vault_version,
  });
  const a = Buffer.from(hashHex, 'utf8');
  const b = Buffer.from(vault.vault_auth_hash, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new McpE2eeError(
      'key_mismatch',
      'Configured encryption key does not match the account vault. Re-run gsd-mcp-server --setup or update GSD_ENCRYPTION_KEY_FILE.',
    );
  }
}

export function unwrapDekFromCredential(
  ownerId: string,
  vault: McpVaultRecord,
  credential: { passphrase?: string; recoveryKey?: string },
): Buffer {
  validateKdfParams(vault.kdf, vault.kdf_params);
  let dek: Buffer;
  if (credential.passphrase) {
    const kek = derivePassphraseKek(
      credential.passphrase,
      decodeBase64Url(vault.kdf_salt),
      vault.kdf_params.iterations,
    );
    const aad = buildPassphraseWrapAad({
      userId: ownerId,
      vaultUuid: vault.vault_uuid,
      keyVersion: vault.key_version,
      passphraseVersion: vault.passphrase_version,
      kdf: vault.kdf,
      iterations: vault.kdf_params.iterations,
      kdfSalt: vault.kdf_salt,
    });
    dek = unwrapDek(vault.wrapped_dek_passphrase, kek, aad);
  } else if (credential.recoveryKey) {
    const rawRec = parseRecoveryKey(credential.recoveryKey);
    const kek = deriveRecoveryKek(rawRec, decodeBase64Url(vault.recovery_salt), ownerId, vault.vault_uuid);
    const aad = buildRecoveryWrapAad({
      userId: ownerId,
      vaultUuid: vault.vault_uuid,
      keyVersion: vault.key_version,
      recoveryVersion: vault.recovery_version,
      recoverySalt: vault.recovery_salt,
    });
    dek = unwrapDek(vault.wrapped_dek_recovery, kek, aad);
  } else {
    throw new McpE2eeError('missing_key', 'An encryption key or passphrase is required.');
  }
  verifyDekCommitment(ownerId, dek, vault);
  return dek;
}

function loadDekFromKeyFile(keyFile: string, ownerId: string, vault: McpVaultRecord): Buffer {
  const fileData = readValidatedMcpKeyFile(keyFile);
  if (fileData.vaultUuid !== vault.vault_uuid) {
    throw new McpE2eeError(
      'vault_changed',
      'Vault was reset on another device (vault_uuid mismatch). Export a new key file and run gsd-mcp-server --setup.',
    );
  }
  if (fileData.keyVersion !== vault.key_version) {
    throw new McpE2eeError(
      'key_rotated',
      `Vault key was rotated (server v${vault.key_version}, local key file v${fileData.keyVersion}). Run gsd-mcp-server --setup or update GSD_ENCRYPTION_KEY_FILE.`,
    );
  }
  const dekBytes = decodeBase64Url(fileData.dekBase64Url);
  if (dekBytes.length !== E2EE_CONSTANTS.DEK_BYTES) {
    throw new McpE2eeError('key_file_invalid', 'GSD_ENCRYPTION_KEY_FILE contains an invalid DEK length.');
  }
  verifyDekCommitment(ownerId, dekBytes, vault);
  return dekBytes;
}

function loadDekFromRawKey(rawKey: string, ownerId: string, vault: McpVaultRecord): Buffer {
  const dekBytes = decodeBase64Url(rawKey.trim());
  if (dekBytes.length !== E2EE_CONSTANTS.DEK_BYTES) {
    throw new McpE2eeError('invalid_key', 'GSD_ENCRYPTION_KEY must be a 32-byte unpadded base64url key.');
  }
  verifyDekCommitment(ownerId, dekBytes, vault);
  return dekBytes;
}

function loadFreshDekForVault(config: GsdConfig, ownerId: string, vault: McpVaultRecord): Buffer {
  const keyFile = config.encryptionKeyFile ?? process.env.GSD_ENCRYPTION_KEY_FILE;
  if (keyFile) return loadDekFromKeyFile(keyFile, ownerId, vault);

  const rawKey = config.encryptionKey ?? process.env.GSD_ENCRYPTION_KEY;
  if (rawKey) return loadDekFromRawKey(rawKey, ownerId, vault);

  const passphrase = config.encryptionPassphrase ?? process.env.GSD_ENCRYPTION_PASSPHRASE;
  if (passphrase) return unwrapDekFromCredential(ownerId, vault, { passphrase });

  throw new McpE2eeError(
    'missing_key',
    'This GSD account has end-to-end encryption enabled, but no encryption key is configured.\n' +
      'Set GSD_ENCRYPTION_KEY_FILE (recommended) by running: gsd-mcp-server --setup',
  );
}

function buildCacheKey(config: GsdConfig): string {
  const keyFile = config.encryptionKeyFile ?? process.env.GSD_ENCRYPTION_KEY_FILE ?? '';
  const rawKey = config.encryptionKey ?? process.env.GSD_ENCRYPTION_KEY ?? '';
  const pass = config.encryptionPassphrase ?? process.env.GSD_ENCRYPTION_PASSPHRASE ?? '';
  return createHash('sha256')
    .update(`${config.pocketBaseUrl}\0${config.authToken}\0${keyFile}\0${rawKey}\0${pass}`)
    .digest('hex');
}

function hasConfiguredE2eeCredentials(config: GsdConfig): boolean {
  return Boolean(
    config.encryptionKeyFile ??
      process.env.GSD_ENCRYPTION_KEY_FILE ??
      config.encryptionKey ??
      process.env.GSD_ENCRYPTION_KEY ??
      config.encryptionPassphrase ??
      process.env.GSD_ENCRYPTION_PASSPHRASE,
  );
}

function assertPlaintextFallbackAllowed(config: GsdConfig, status: McpVaultStatus): void {
  if (hasConfiguredE2eeCredentials(config)) {
    throw new McpE2eeError(
      'vault_missing',
      'An E2EE key or passphrase is configured, but the server reported no encrypted vault. Refusing to fall back to plaintext sync.',
    );
  }
  if (status.accountMode === 'e2ee_required' || status.accountMode === 'new_e2ee_default') {
    throw new McpE2eeError(
      'vault_missing',
      'This account requires end-to-end encryption, but no encrypted vault exists yet. Enable E2EE in GSD first.',
    );
  }
}

function assertVaultReady(vault: McpVaultRecord): void {
  if (vault.state === 'rotating') {
    throw new McpE2eeError(
      'vault_rotating',
      'Vault key rotation is currently in progress on another device. Wait for rotation to finish and retry.',
    );
  }
  if (vault.state === 'migrating') {
    throw new McpE2eeError(
      'vault_migrating',
      'Account is currently migrating to end-to-end encryption. Finish migration in GSD first.',
    );
  }
}

export async function resolveAccountEncryption(config: GsdConfig): Promise<AccountEncryptionMode> {
  const status = await fetchMcpVaultStatus(config);
  if (!status.hasVault || !status.vault) {
    assertPlaintextFallbackAllowed(config, status);
    return { mode: 'plaintext' };
  }
  const vault = status.vault;
  assertVaultReady(vault);

  const { ownerId } = await requireUsersPrincipal(config);
  const cKey = buildCacheKey(config);
  const cached = keyCache.get(cKey);
  if (cached && cached.vaultUuid === vault.vault_uuid && cached.keyVersion === vault.key_version) {
    return { mode: 'e2ee', ownerId, vault, dekBytes: cached.dekBytes, dekFingerprint: cached.dekFingerprint };
  }

  // Live reload on key_version or vault_uuid change (zero restart needed when swapping key file).
  if (cached) {
    cached.dekBytes.fill(0);
    keyCache.delete(cKey);
  }
  const dekBytes = loadFreshDekForVault(config, ownerId, vault);
  const dekFingerprint = createHash('sha256').update(dekBytes).digest('hex');
  keyCache.set(cKey, {
    cacheKey: cKey,
    vaultUuid: vault.vault_uuid,
    vaultVersion: vault.vault_version,
    keyVersion: vault.key_version,
    dekBytes,
    dekFingerprint,
  });
  return { mode: 'e2ee', ownerId, vault, dekBytes, dekFingerprint };
}

export function buildKeyFilePayloadFromDek(
  ownerId: string,
  vault: McpVaultRecord,
  dekBytes: Buffer,
): McpKeyFilePayload {
  return {
    format: 'gsd-e2ee-mcp-key-v1',
    ownerId,
    vaultUuid: vault.vault_uuid,
    keyVersion: vault.key_version,
    dekBase64Url: encodeBase64Url(dekBytes),
  };
}
