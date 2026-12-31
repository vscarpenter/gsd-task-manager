import {
  E2EE_CONSTANTS,
  E2EEError,
  type EncryptedTaskPayloadV1,
  type NonExtractableDekHandle,
  type PassphraseWrapAadParams,
  type Pbkdf2Params,
  type RecoveryWrapAadParams,
  type TaskAadParams,
  type VaultAuthProofParams,
} from "./constants";
import {
  bytesToHex,
  concatBytes,
  decodeBase64Url,
  encodeBase64Url,
  encodeLP,
  normalizePassphrase,
  toBufferSource,
  utf8Decode,
  utf8Encode,
} from "./encoding";
import { padPlaintext, unpadPlaintext } from "./padding";

function subtle(): SubtleCrypto {
  const api = globalThis.crypto?.subtle;
  if (!api) {
    throw new E2EEError("invalid_key", "WebCrypto SubtleCrypto is unavailable");
  }
  return api;
}

export function generateRandomBytes(length: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(length);
  globalThis.crypto.getRandomValues(out);
  return out;
}

export function generateDek(): Uint8Array<ArrayBuffer> {
  return generateRandomBytes(E2EE_CONSTANTS.DEK_BYTES);
}

export function generateVaultUuid(): string {
  return globalThis.crypto.randomUUID();
}

function isValidPbkdf2Iterations(value: unknown): value is number {
  return (
    typeof value === "number"
    && Number.isSafeInteger(value)
    && value >= E2EE_CONSTANTS.PBKDF2_MIN_ITERATIONS
    && value <= E2EE_CONSTANTS.PBKDF2_MAX_ITERATIONS
  );
}

export function validateKdfParams(kdf: unknown, params: unknown): Pbkdf2Params {
  if (kdf !== "pbkdf2-sha256") {
    throw new E2EEError("invalid_kdf", "Unsupported KDF algorithm");
  }
  if (!params || typeof params !== "object" || Array.isArray(params)) {
    throw new E2EEError("invalid_kdf", "KDF params must be an object");
  }
  const keys = Object.keys(params);
  if (keys.length !== 1 || keys[0] !== "iterations") {
    throw new E2EEError("invalid_kdf", "KDF params contain unexpected fields");
  }
  const iterations = (params as { iterations?: unknown }).iterations;
  if (!isValidPbkdf2Iterations(iterations)) {
    throw new E2EEError("invalid_kdf", "PBKDF2 iterations outside allowed bounds");
  }
  return { iterations };
}

export async function derivePassphraseKek(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
): Promise<Uint8Array<ArrayBuffer>> {
  validateKdfParams("pbkdf2-sha256", { iterations });
  if (salt.byteLength !== E2EE_CONSTANTS.SALT_BYTES) {
    throw new E2EEError("invalid_kdf", "KDF salt must be 32 bytes");
  }
  const baseKey = await subtle().importKey("raw", normalizePassphrase(passphrase), "PBKDF2", false, ["deriveBits"]);
  const bits = await subtle().deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: toBufferSource(salt), iterations },
    baseKey,
    256,
  );
  return toBufferSource(new Uint8Array(bits));
}

export async function hkdfSha256(
  ikm: Uint8Array | NonExtractableDekHandle,
  salt: Uint8Array,
  info: Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> {
  const key = ikm instanceof Uint8Array
    ? await subtle().importKey("raw", toBufferSource(ikm), "HKDF", false, ["deriveBits"])
    : ikm.key;
  const bits = await subtle().deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: toBufferSource(salt), info: toBufferSource(info) },
    key,
    256,
  );
  return toBufferSource(new Uint8Array(bits));
}

/** Import raw 32-byte DEK into a non-extractable HKDF CryptoKey suitable for IndexedDB storage. */
export async function importNonExtractableDek(dekBytes: Uint8Array): Promise<NonExtractableDekHandle> {
  if (dekBytes.byteLength !== E2EE_CONSTANTS.DEK_BYTES) {
    throw new E2EEError("invalid_key", "DEK must be 32 bytes");
  }
  const key = await subtle().importKey("raw", toBufferSource(dekBytes), "HKDF", false, ["deriveBits"]);
  return { kind: "hkdf", key };
}

export async function deriveRecoveryKek(
  recoveryKeyBytes: Uint8Array,
  recoverySalt: Uint8Array,
  userId: string,
  vaultUuid: string,
): Promise<Uint8Array<ArrayBuffer>> {
  if (recoveryKeyBytes.byteLength !== E2EE_CONSTANTS.RECOVERY_KEY_BYTES) {
    throw new E2EEError("invalid_key", "Recovery key must be 32 bytes");
  }
  if (recoverySalt.byteLength !== E2EE_CONSTANTS.SALT_BYTES) {
    throw new E2EEError("invalid_kdf", "Recovery salt must be 32 bytes");
  }
  const info = encodeLP(["gsd:recovery-kek:v1", userId, vaultUuid]);
  return hkdfSha256(recoveryKeyBytes, recoverySalt, info);
}

export function buildPassphraseWrapAad(params: PassphraseWrapAadParams): Uint8Array<ArrayBuffer> {
  return encodeLP([
    "gsd:dek-wrap:v1",
    params.userId,
    params.vaultUuid,
    "passphrase",
    String(params.keyVersion),
    String(params.passphraseVersion),
    params.kdf,
    String(params.iterations),
    params.kdfSalt,
  ]);
}

export function buildRecoveryWrapAad(params: RecoveryWrapAadParams): Uint8Array<ArrayBuffer> {
  return encodeLP([
    "gsd:dek-wrap:v1",
    params.userId,
    params.vaultUuid,
    "recovery",
    String(params.keyVersion),
    String(params.recoveryVersion),
    "hkdf-sha256",
    params.recoverySalt,
  ]);
}

async function importAesGcmKey(rawKey: Uint8Array, usage: KeyUsage): Promise<CryptoKey> {
  if (rawKey.byteLength !== E2EE_CONSTANTS.DEK_BYTES) {
    throw new E2EEError("invalid_key", "AES-256-GCM key must be 32 bytes");
  }
  return subtle().importKey("raw", toBufferSource(rawKey), { name: "AES-GCM", length: 256 }, false, [usage]);
}

export async function wrapDek(
  dekBytes: Uint8Array,
  kekBytes: Uint8Array,
  aad: Uint8Array,
  ivOverride?: Uint8Array,
): Promise<string> {
  if (dekBytes.byteLength !== E2EE_CONSTANTS.DEK_BYTES) {
    throw new E2EEError("invalid_key", "DEK must be 32 bytes");
  }
  const iv = ivOverride ? toBufferSource(ivOverride) : generateRandomBytes(E2EE_CONSTANTS.IV_BYTES);
  if (iv.byteLength !== E2EE_CONSTANTS.IV_BYTES) {
    throw new E2EEError("invalid_key", "IV must be 12 bytes");
  }
  const key = await importAesGcmKey(kekBytes, "encrypt");
  const encrypted = await subtle().encrypt(
    { name: "AES-GCM", iv, additionalData: toBufferSource(aad), tagLength: 128 },
    key,
    toBufferSource(dekBytes),
  );
  return encodeBase64Url(concatBytes(iv, new Uint8Array(encrypted)));
}

export async function unwrapDek(
  wrappedB64: string,
  kekBytes: Uint8Array,
  aad: Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> {
  const raw = decodeBase64Url(wrappedB64);
  if (raw.byteLength !== E2EE_CONSTANTS.WRAPPED_DEK_BYTES) {
    throw new E2EEError("invalid_ciphertext", "Wrapped DEK must be 60 raw bytes");
  }
  const iv = toBufferSource(raw.subarray(0, E2EE_CONSTANTS.IV_BYTES));
  const body = toBufferSource(raw.subarray(E2EE_CONSTANTS.IV_BYTES));
  const key = await importAesGcmKey(kekBytes, "decrypt");
  try {
    const plain = await subtle().decrypt(
      { name: "AES-GCM", iv, additionalData: toBufferSource(aad), tagLength: 128 },
      key,
      body,
    );
    return toBufferSource(new Uint8Array(plain));
  } catch {
    throw new E2EEError("decrypt_failed", "Unable to unwrap DEK with provided key");
  }
}

export async function deriveVaultAuthProof(
  dek: Uint8Array | NonExtractableDekHandle,
  params: VaultAuthProofParams,
): Promise<{ proofBase64Url: string; hashHex: string }> {
  if (params.vaultAuthSalt.byteLength !== E2EE_CONSTANTS.SALT_BYTES) {
    throw new E2EEError("invalid_kdf", "Vault auth salt must be 32 bytes");
  }
  const info = encodeLP([
    "gsd:vault-auth:v1",
    params.userId,
    params.vaultUuid,
    String(params.keyVersion),
    String(params.vaultVersion),
  ]);
  const keyBytes = await hkdfSha256(dek, params.vaultAuthSalt, info);
  const proofBase64Url = encodeBase64Url(keyBytes);
  const digest = await subtle().digest("SHA-256", utf8Encode(proofBase64Url));
  return { proofBase64Url, hashHex: bytesToHex(new Uint8Array(digest)) };
}

export function buildTaskAad(params: TaskAadParams): Uint8Array<ArrayBuffer> {
  return encodeLP([
    "gsd:task:v1",
    params.owner,
    params.taskId,
    params.clientUpdatedAt,
    String(params.encVersion),
    String(params.keyVersion),
  ]);
}

async function deriveTaskCek(
  dek: Uint8Array | NonExtractableDekHandle,
  recordSalt: Uint8Array,
  params: TaskAadParams,
): Promise<Uint8Array<ArrayBuffer>> {
  const info = encodeLP(["gsd:task-cek:v1", params.owner, String(params.keyVersion), String(params.encVersion)]);
  return hkdfSha256(dek, recordSalt, info);
}

export async function encryptTaskPayload(
  dek: Uint8Array | NonExtractableDekHandle,
  params: TaskAadParams,
  payload: EncryptedTaskPayloadV1,
  deterministic?: { recordSalt: Uint8Array; iv: Uint8Array },
): Promise<string> {
  const recordSalt = deterministic
    ? toBufferSource(deterministic.recordSalt)
    : generateRandomBytes(E2EE_CONSTANTS.RECORD_SALT_BYTES);
  const iv = deterministic
    ? toBufferSource(deterministic.iv)
    : generateRandomBytes(E2EE_CONSTANTS.IV_BYTES);
  if (recordSalt.byteLength !== E2EE_CONSTANTS.RECORD_SALT_BYTES || iv.byteLength !== E2EE_CONSTANTS.IV_BYTES) {
    throw new E2EEError("invalid_key", "Invalid record salt or IV length");
  }
  const cek = await deriveTaskCek(dek, recordSalt, params);
  const aesKey = await importAesGcmKey(cek, "encrypt");
  const padded = padPlaintext(utf8Encode(JSON.stringify(payload)));
  const encrypted = await subtle().encrypt(
    { name: "AES-GCM", iv, additionalData: buildTaskAad(params), tagLength: 128 },
    aesKey,
    padded,
  );
  const envelope = concatBytes(
    new Uint8Array([E2EE_CONSTANTS.ENVELOPE_VERSION]),
    recordSalt,
    iv,
    new Uint8Array(encrypted),
  );
  const encoded = encodeBase64Url(envelope);
  if (encoded.length > E2EE_CONSTANTS.MAX_CIPHERTEXT_B64_LENGTH) {
    throw new E2EEError("invalid_ciphertext", "Encrypted task payload exceeds maximum wire size");
  }
  return encoded;
}

export async function decryptTaskPayload(
  dek: Uint8Array | NonExtractableDekHandle,
  params: TaskAadParams,
  ciphertextB64: string,
): Promise<EncryptedTaskPayloadV1> {
  if (ciphertextB64.length > E2EE_CONSTANTS.MAX_CIPHERTEXT_B64_LENGTH) {
    throw new E2EEError("invalid_ciphertext", "Ciphertext exceeds maximum wire size");
  }
  const raw = decodeBase64Url(ciphertextB64);
  if (raw.byteLength < E2EE_CONSTANTS.MIN_CIPHERTEXT_BYTES || raw[0] !== E2EE_CONSTANTS.ENVELOPE_VERSION) {
    throw new E2EEError("invalid_ciphertext", "Unsupported or truncated task ciphertext envelope");
  }
  const saltEnd = 1 + E2EE_CONSTANTS.RECORD_SALT_BYTES;
  const ivEnd = saltEnd + E2EE_CONSTANTS.IV_BYTES;
  const recordSalt = toBufferSource(raw.subarray(1, saltEnd));
  const iv = toBufferSource(raw.subarray(saltEnd, ivEnd));
  const body = toBufferSource(raw.subarray(ivEnd));
  const cek = await deriveTaskCek(dek, recordSalt, params);
  const aesKey = await importAesGcmKey(cek, "decrypt");
  let decrypted: ArrayBuffer;
  try {
    decrypted = await subtle().decrypt(
      { name: "AES-GCM", iv, additionalData: buildTaskAad(params), tagLength: 128 },
      aesKey,
      body,
    );
  } catch {
    throw new E2EEError("decrypt_failed", "Task ciphertext authentication failed");
  }
  const jsonText = utf8Decode(unpadPlaintext(new Uint8Array(decrypted)));
  return parsePayloadV1(jsonText);
}

function parsePayloadV1(jsonText: string): EncryptedTaskPayloadV1 {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new E2EEError("invalid_payload", "Decrypted task JSON is malformed");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || (parsed as { v?: unknown }).v !== 1) {
    throw new E2EEError("invalid_payload", "Decrypted task payload version is unsupported");
  }
  return parsed as EncryptedTaskPayloadV1;
}


