import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  pbkdf2Sync,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

export const E2EE_CONSTANTS = {
  ENVELOPE_VERSION: 1,
  PAYLOAD_VERSION: 1,
  DEK_BYTES: 32,
  SALT_BYTES: 32,
  RECORD_SALT_BYTES: 16,
  IV_BYTES: 12,
  TAG_BYTES: 16,
  WRAPPED_DEK_BYTES: 60,
  RECOVERY_KEY_BYTES: 32,
  RECOVERY_CHECKSUM_BYTES: 3,
  RECOVERY_TOTAL_BYTES: 35,
  RECOVERY_BASE32_LENGTH: 56,
  RECOVERY_PREFIX: 'GSD1',
  MIN_BUCKET_BYTES: 256,
  SMALL_BUCKET_THRESHOLD: 4096,
  LARGE_BUCKET_BYTES: 1024,
  MIN_PLAINTEXT_BYTES: 2,
  MAX_PLAINTEXT_BYTES: 1_500_000,
  MIN_CIPHERTEXT_BYTES: 301,
  MAX_CIPHERTEXT_B64_LENGTH: 2_097_152,
  PBKDF2_MIN_ITERATIONS: 600_000,
  PBKDF2_MAX_ITERATIONS: 5_000_000,
} as const;

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CHECKSUM_DOMAIN = Buffer.from('gsd:rk-chk:v1|', 'utf8');

const DECODE_TABLE = (() => {
  const map = new Map<string, number>();
  for (let i = 0; i < CROCKFORD.length; i += 1) map.set(CROCKFORD[i], i);
  map.set('I', 1);
  map.set('L', 1);
  map.set('O', 0);
  return map;
})();

export class McpE2eeError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'McpE2eeError';
  }
}

export function encodeBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url');
}

export function decodeBase64Url(encoded: string): Buffer {
  if (encoded.length === 0 || encoded.length % 4 === 1 || !BASE64URL_RE.test(encoded)) {
    throw new McpE2eeError('invalid_encoding', 'Malformed base64url string');
  }
  const out = Buffer.from(encoded, 'base64url');
  if (out.toString('base64url') !== encoded) {
    throw new McpE2eeError('invalid_encoding', 'Non-canonical trailing bits in base64url string');
  }
  return out;
}

export function encodeLP(fields: readonly string[]): Buffer {
  const parts = fields.map((f) => Buffer.from(f, 'utf8'));
  const total = parts.reduce((sum, p) => sum + 4 + p.length, 0);
  const out = Buffer.allocUnsafe(total);
  let offset = 0;
  for (const part of parts) {
    out.writeUInt32BE(part.length, offset);
    offset += 4;
    part.copy(out, offset);
    offset += part.length;
  }
  return out;
}

export function padPlaintext(plain: Buffer): Buffer {
  const len = plain.length;
  if (len < E2EE_CONSTANTS.MIN_PLAINTEXT_BYTES || len > E2EE_CONSTANTS.MAX_PLAINTEXT_BYTES) {
    throw new McpE2eeError('invalid_padding', 'Plaintext size out of bounds');
  }
  const rawTotal = 4 + len;
  const bucket = rawTotal <= E2EE_CONSTANTS.SMALL_BUCKET_THRESHOLD
    ? E2EE_CONSTANTS.MIN_BUCKET_BYTES
    : E2EE_CONSTANTS.LARGE_BUCKET_BYTES;
  const paddedLen = Math.ceil(rawTotal / bucket) * bucket;
  const out = Buffer.alloc(paddedLen, 0);
  out.writeUInt32BE(len, 0);
  plain.copy(out, 4);
  return out;
}

export function unpadPlaintext(padded: Buffer): Buffer {
  if (padded.length < E2EE_CONSTANTS.MIN_BUCKET_BYTES) {
    throw new McpE2eeError('invalid_padding', 'Padded buffer shorter than minimum bucket');
  }
  const len = padded.readUInt32BE(0);
  if (
    len < E2EE_CONSTANTS.MIN_PLAINTEXT_BYTES ||
    len > E2EE_CONSTANTS.MAX_PLAINTEXT_BYTES ||
    len > padded.length - 4
  ) {
    throw new McpE2eeError('invalid_padding', 'Invalid length prefix');
  }
  for (let i = 4 + len; i < padded.length; i += 1) {
    if (padded[i] !== 0) {
      throw new McpE2eeError('invalid_padding', 'Non-zero trailing padding byte');
    }
  }
  return padded.subarray(4, 4 + len);
}

function isValidIterationCount(iters: unknown): iters is number {
  return (
    typeof iters === 'number' &&
    Number.isSafeInteger(iters) &&
    iters >= E2EE_CONSTANTS.PBKDF2_MIN_ITERATIONS &&
    iters <= E2EE_CONSTANTS.PBKDF2_MAX_ITERATIONS
  );
}

export function validateKdfParams(kdf: unknown, params: unknown): { iterations: number } {
  if (kdf !== 'pbkdf2-sha256' || !params || typeof params !== 'object' || Array.isArray(params)) {
    throw new McpE2eeError('invalid_kdf', 'Unsupported or invalid KDF configuration');
  }
  const keys = Object.keys(params);
  const iters = (params as { iterations?: unknown }).iterations;
  if (keys.length !== 1 || keys[0] !== 'iterations' || !isValidIterationCount(iters)) {
    throw new McpE2eeError('invalid_kdf', 'PBKDF2 iterations out of bounds');
  }
  return { iterations: iters };
}

export function derivePassphraseKek(passphrase: string, salt: Buffer, iterations: number): Buffer {
  validateKdfParams('pbkdf2-sha256', { iterations });
  if (salt.length !== E2EE_CONSTANTS.SALT_BYTES) {
    throw new McpE2eeError('invalid_kdf', 'KDF salt must be 32 bytes');
  }
  return pbkdf2Sync(Buffer.from(passphrase.normalize('NFC'), 'utf8'), salt, iterations, 32, 'sha256');
}

export function hkdfSha256(ikm: Buffer, salt: Buffer, info: Buffer): Buffer {
  return Buffer.from(hkdfSync('sha256', ikm, salt, info, 32));
}

export function deriveRecoveryKek(
  recoveryKeyBytes: Buffer,
  recoverySalt: Buffer,
  userId: string,
  vaultUuid: string,
): Buffer {
  if (recoveryKeyBytes.length !== E2EE_CONSTANTS.RECOVERY_KEY_BYTES) {
    throw new McpE2eeError('invalid_key', 'Recovery key must be 32 bytes');
  }
  if (recoverySalt.length !== E2EE_CONSTANTS.SALT_BYTES) {
    throw new McpE2eeError('invalid_kdf', 'Recovery salt must be 32 bytes');
  }
  return hkdfSha256(recoveryKeyBytes, recoverySalt, encodeLP(['gsd:recovery-kek:v1', userId, vaultUuid]));
}

export function parseRecoveryKey(input: string): Buffer {
  const compact = input.toUpperCase().replace(/[\s-]+/g, '');
  if (!compact.startsWith(E2EE_CONSTANTS.RECOVERY_PREFIX)) {
    throw new McpE2eeError('invalid_recovery_key', 'Recovery key must start with GSD1');
  }
  const body = compact.slice(E2EE_CONSTANTS.RECOVERY_PREFIX.length);
  if (body.length !== E2EE_CONSTANTS.RECOVERY_BASE32_LENGTH) {
    throw new McpE2eeError('invalid_recovery_key', 'Recovery key length is invalid');
  }
  const decoded = Buffer.alloc(E2EE_CONSTANTS.RECOVERY_TOTAL_BYTES);
  let bitBuf = 0;
  let bits = 0;
  let idx = 0;
  for (const ch of body) {
    const val = DECODE_TABLE.get(ch);
    if (val === undefined) throw new McpE2eeError('invalid_recovery_key', 'Invalid recovery key character');
    bitBuf = (bitBuf << 5) | val;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      decoded[idx++] = (bitBuf >> bits) & 0xff;
    }
  }
  const keyBytes = decoded.subarray(0, E2EE_CONSTANTS.RECOVERY_KEY_BYTES);
  const givenChk = decoded.subarray(E2EE_CONSTANTS.RECOVERY_KEY_BYTES);
  const expectedChk = createHash('sha256')
    .update(CHECKSUM_DOMAIN)
    .update(keyBytes)
    .digest()
    .subarray(0, E2EE_CONSTANTS.RECOVERY_CHECKSUM_BYTES);
  if (!timingSafeEqual(givenChk, expectedChk)) {
    throw new McpE2eeError('invalid_recovery_key', 'Recovery key checksum mismatch');
  }
  return Buffer.from(keyBytes);
}

export function formatRecoveryKey(keyBytes: Buffer): string {
  if (keyBytes.length !== E2EE_CONSTANTS.RECOVERY_KEY_BYTES) {
    throw new McpE2eeError('invalid_recovery_key', 'Recovery key must be 32 bytes');
  }
  const chk = createHash('sha256')
    .update(CHECKSUM_DOMAIN)
    .update(keyBytes)
    .digest()
    .subarray(0, E2EE_CONSTANTS.RECOVERY_CHECKSUM_BYTES);
  const bytes35 = Buffer.concat([keyBytes, chk]);
  let raw56 = '';
  let bitBuf = 0;
  let bits = 0;
  for (const b of bytes35) {
    bitBuf = (bitBuf << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      raw56 += CROCKFORD[(bitBuf >> bits) & 0x1f];
    }
  }
  const groups: string[] = [E2EE_CONSTANTS.RECOVERY_PREFIX];
  for (let i = 0; i < raw56.length; i += 4) groups.push(raw56.slice(i, i + 4));
  return groups.join('-');
}

export function buildPassphraseWrapAad(params: {
  userId: string;
  vaultUuid: string;
  keyVersion: number;
  passphraseVersion: number;
  kdf: 'pbkdf2-sha256';
  iterations: number;
  kdfSalt: string;
}): Buffer {
  return encodeLP([
    'gsd:dek-wrap:v1',
    params.userId,
    params.vaultUuid,
    'passphrase',
    String(params.keyVersion),
    String(params.passphraseVersion),
    params.kdf,
    String(params.iterations),
    params.kdfSalt,
  ]);
}

export function buildRecoveryWrapAad(params: {
  userId: string;
  vaultUuid: string;
  keyVersion: number;
  recoveryVersion: number;
  recoverySalt: string;
}): Buffer {
  return encodeLP([
    'gsd:dek-wrap:v1',
    params.userId,
    params.vaultUuid,
    'recovery',
    String(params.keyVersion),
    String(params.recoveryVersion),
    'hkdf-sha256',
    params.recoverySalt,
  ]);
}

export function unwrapDek(wrappedB64: string, kekBytes: Buffer, aad: Buffer): Buffer {
  const raw = decodeBase64Url(wrappedB64);
  if (raw.length !== E2EE_CONSTANTS.WRAPPED_DEK_BYTES) {
    throw new McpE2eeError('invalid_ciphertext', 'Wrapped DEK must be 60 raw bytes');
  }
  const iv = raw.subarray(0, E2EE_CONSTANTS.IV_BYTES);
  const tag = raw.subarray(raw.length - E2EE_CONSTANTS.TAG_BYTES);
  const ct = raw.subarray(E2EE_CONSTANTS.IV_BYTES, raw.length - E2EE_CONSTANTS.TAG_BYTES);
  try {
    const decipher = createDecipheriv('aes-256-gcm', kekBytes, iv);
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]);
  } catch {
    throw new McpE2eeError('decrypt_failed', 'Unable to unwrap DEK with provided credential');
  }
}

export function deriveVaultAuthProof(
  dekBytes: Buffer,
  params: { vaultAuthSalt: Buffer; userId: string; vaultUuid: string; keyVersion: number; vaultVersion: number },
): { proofBase64Url: string; hashHex: string } {
  const info = encodeLP([
    'gsd:vault-auth:v1',
    params.userId,
    params.vaultUuid,
    String(params.keyVersion),
    String(params.vaultVersion),
  ]);
  const derived = hkdfSha256(dekBytes, params.vaultAuthSalt, info);
  const proofBase64Url = encodeBase64Url(derived);
  const hashHex = createHash('sha256').update(proofBase64Url, 'utf8').digest('hex');
  return { proofBase64Url, hashHex };
}

export interface TaskAadParams {
  owner: string;
  taskId: string;
  clientUpdatedAt: string;
  encVersion: 1;
  keyVersion: number;
}

export function buildTaskAad(params: TaskAadParams): Buffer {
  return encodeLP([
    'gsd:task:v1',
    params.owner,
    params.taskId,
    params.clientUpdatedAt,
    String(params.encVersion),
    String(params.keyVersion),
  ]);
}

function deriveTaskCek(dekBytes: Buffer, recordSalt: Buffer, params: TaskAadParams): Buffer {
  const info = encodeLP(['gsd:task-cek:v1', params.owner, String(params.keyVersion), String(params.encVersion)]);
  return hkdfSha256(dekBytes, recordSalt, info);
}

export function encryptTaskPayload(
  dekBytes: Buffer,
  params: TaskAadParams,
  payloadObj: Record<string, unknown>,
  deterministic?: { recordSalt: Buffer; iv: Buffer },
): string {
  const recordSalt = deterministic?.recordSalt ?? randomBytes(E2EE_CONSTANTS.RECORD_SALT_BYTES);
  const iv = deterministic?.iv ?? randomBytes(E2EE_CONSTANTS.IV_BYTES);
  const cek = deriveTaskCek(dekBytes, recordSalt, params);
  const padded = padPlaintext(Buffer.from(JSON.stringify(payloadObj), 'utf8'));
  const cipher = createCipheriv('aes-256-gcm', cek, iv);
  cipher.setAAD(buildTaskAad(params));
  const encrypted = Buffer.concat([cipher.update(padded), cipher.final()]);
  const tag = cipher.getAuthTag();
  const envelope = Buffer.concat([Buffer.from([E2EE_CONSTANTS.ENVELOPE_VERSION]), recordSalt, iv, encrypted, tag]);
  const encoded = encodeBase64Url(envelope);
  if (encoded.length > E2EE_CONSTANTS.MAX_CIPHERTEXT_B64_LENGTH) {
    throw new McpE2eeError('invalid_ciphertext', 'Encrypted task payload exceeds 2 MB limit');
  }
  return encoded;
}

export function decryptTaskPayload(
  dekBytes: Buffer,
  params: TaskAadParams,
  ciphertextB64: string,
): Record<string, unknown> {
  if (ciphertextB64.length > E2EE_CONSTANTS.MAX_CIPHERTEXT_B64_LENGTH) {
    throw new McpE2eeError('invalid_ciphertext', 'Ciphertext exceeds 2 MB limit');
  }
  const raw = decodeBase64Url(ciphertextB64);
  if (raw.length < E2EE_CONSTANTS.MIN_CIPHERTEXT_BYTES || raw[0] !== E2EE_CONSTANTS.ENVELOPE_VERSION) {
    throw new McpE2eeError('invalid_ciphertext', 'Unsupported or truncated ciphertext envelope');
  }
  const saltEnd = 1 + E2EE_CONSTANTS.RECORD_SALT_BYTES;
  const ivEnd = saltEnd + E2EE_CONSTANTS.IV_BYTES;
  const recordSalt = raw.subarray(1, saltEnd);
  const iv = raw.subarray(saltEnd, ivEnd);
  const ct = raw.subarray(ivEnd, raw.length - E2EE_CONSTANTS.TAG_BYTES);
  const tag = raw.subarray(raw.length - E2EE_CONSTANTS.TAG_BYTES);

  const cek = deriveTaskCek(dekBytes, recordSalt, params);
  let padded: Buffer;
  try {
    const decipher = createDecipheriv('aes-256-gcm', cek, iv);
    decipher.setAAD(buildTaskAad(params));
    decipher.setAuthTag(tag);
    padded = Buffer.concat([decipher.update(ct), decipher.final()]);
  } catch {
    throw new McpE2eeError('decrypt_failed', 'Task ciphertext authentication failed');
  }

  const plain = unpadPlaintext(padded);
  const text = new TextDecoder('utf-8', { fatal: true }).decode(plain);
  const parsed = JSON.parse(text) as Record<string, unknown>;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.v !== 1) {
    throw new McpE2eeError('invalid_payload', 'Decrypted task payload version is unsupported');
  }
  return parsed;
}
