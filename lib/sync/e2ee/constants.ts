/**
 * Protocol constants and types for GSD-E2EE-v1 client-side end-to-end encryption.
 */

export const E2EE_CONSTANTS = {
  ENVELOPE_VERSION: 1,
  PAYLOAD_VERSION: 1,
  DEK_BYTES: 32,
  SALT_BYTES: 32,
  SALT_B64_LENGTH: 43,
  RECORD_SALT_BYTES: 16,
  IV_BYTES: 12,
  TAG_BYTES: 16,
  WRAPPED_DEK_BYTES: 60,
  WRAPPED_DEK_B64_LENGTH: 80,
  VAULT_AUTH_HASH_HEX_LENGTH: 64,
  RECOVERY_KEY_BYTES: 32,
  RECOVERY_CHECKSUM_BYTES: 3,
  RECOVERY_TOTAL_BYTES: 35,
  RECOVERY_BASE32_LENGTH: 56,
  RECOVERY_PREFIX: "GSD1",
  MIN_BUCKET_BYTES: 256,
  SMALL_BUCKET_THRESHOLD: 4096,
  LARGE_BUCKET_BYTES: 1024,
  MIN_PLAINTEXT_BYTES: 2,
  MAX_PLAINTEXT_BYTES: 1_500_000,
  MIN_CIPHERTEXT_BYTES: 301,
  MIN_CIPHERTEXT_B64_LENGTH: 402,
  MAX_CIPHERTEXT_B64_LENGTH: 2_097_152,
  PBKDF2_DEFAULT_ITERATIONS: 600_000,
  PBKDF2_MIN_ITERATIONS: 600_000,
  PBKDF2_MAX_ITERATIONS: 5_000_000,
  MIN_PASSPHRASE_LENGTH: 12,
} as const;

export type E2EEErrorCode =
  | "invalid_encoding"
  | "invalid_padding"
  | "invalid_recovery_key"
  | "invalid_kdf"
  | "invalid_key"
  | "invalid_ciphertext"
  | "decrypt_failed"
  | "invalid_payload";

export class E2EEError extends Error {
  readonly code: E2EEErrorCode;

  constructor(code: E2EEErrorCode, message: string) {
    super(message);
    this.name = "E2EEError";
    this.code = code;
  }
}

export interface Pbkdf2Params {
  iterations: number;
}

export interface PassphraseWrapAadParams {
  userId: string;
  vaultUuid: string;
  keyVersion: number;
  passphraseVersion: number;
  kdf: "pbkdf2-sha256";
  iterations: number;
  kdfSalt: string;
}

export interface RecoveryWrapAadParams {
  userId: string;
  vaultUuid: string;
  keyVersion: number;
  recoveryVersion: number;
  recoverySalt: string;
}

export interface VaultAuthProofParams {
  vaultAuthSalt: Uint8Array;
  userId: string;
  vaultUuid: string;
  keyVersion: number;
  vaultVersion: number;
}

export interface TaskAadParams {
  owner: string;
  taskId: string;
  clientUpdatedAt: string;
  encVersion: 1;
  keyVersion: number;
}

export interface EncryptedTimeEntryV1 {
  id: string;
  startedAt: string;
  endedAt?: string;
  notes?: string;
  minutes: number;
}

export interface EncryptedSubtaskV1 {
  id: string;
  title: string;
  completed: boolean;
}

export interface EncryptedTaskPayloadV1 {
  v: 1;
  title: string;
  description: string;
  urgent: boolean;
  important: boolean;
  quadrant: string;
  due_date: string;
  completed: boolean;
  completed_at: string;
  recurrence: string;
  tags: string[];
  subtasks: EncryptedSubtaskV1[];
  dependencies: string[];
  notification_enabled: boolean;
  notification_sent: boolean;
  notify_before: number;
  last_notification_at: string;
  estimated_minutes: number | null;
  time_spent: number;
  time_entries: EncryptedTimeEntryV1[];
  snoozed_until: string;
  saved_at: string;
  focus_date: string;
  focus_rank: number;
  client_created_at: string;
}

export interface NonExtractableDekHandle {
  kind: "hkdf";
  key: CryptoKey;
}

export interface E2EEPin {
  ownerId: string;
  vaultId: string;
  vaultUuid: string;
  minKeyVersion: number;
  minVaultVersion: number;
  minPassphraseVersion: number;
  minRecoveryVersion: number;
}
