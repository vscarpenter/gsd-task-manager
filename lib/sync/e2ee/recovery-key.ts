import { E2EE_CONSTANTS, E2EEError } from "./constants";
import { concatBytes, constantTimeEqual, toBufferSource, utf8Encode } from "./encoding";

const CROCKFORD_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CHECKSUM_DOMAIN = utf8Encode("gsd:rk-chk:v1|");

function buildDecodeTable(): ReadonlyMap<string, number> {
  const table = new Map<string, number>();
  for (let i = 0; i < CROCKFORD_ALPHABET.length; i++) {
    table.set(CROCKFORD_ALPHABET[i], i);
  }
  table.set("I", 1);
  table.set("L", 1);
  table.set("O", 0);
  return table;
}

const DECODE_TABLE = buildDecodeTable();

async function computeRecoveryChecksum(keyBytes: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", concatBytes(CHECKSUM_DOMAIN, keyBytes));
  return toBufferSource(new Uint8Array(digest, 0, E2EE_CONSTANTS.RECOVERY_CHECKSUM_BYTES));
}

function encodeCrockford280(bytes35: Uint8Array): string {
  let out = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes35) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += CROCKFORD_ALPHABET[(buffer >> bits) & 0x1f];
    }
  }
  return out;
}

function decodeCrockford280(chars56: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(E2EE_CONSTANTS.RECOVERY_TOTAL_BYTES);
  let buffer = 0;
  let bits = 0;
  let idx = 0;
  for (const ch of chars56) {
    const val = DECODE_TABLE.get(ch);
    if (val === undefined) {
      throw new E2EEError("invalid_recovery_key", "Recovery key contains an invalid character");
    }
    buffer = (buffer << 5) | val;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out[idx++] = (buffer >> bits) & 0xff;
    }
  }
  return out;
}

/**
 * Format a 32-byte recovery key as GSD1 + 14 groups of 4 Crockford Base32 chars
 * (32 random bytes + 3-byte SHA-256 checksum = 35 bytes = exact 56 chars, zero unused bits).
 */
export async function formatRecoveryKey(keyBytes: Uint8Array): Promise<string> {
  if (keyBytes.byteLength !== E2EE_CONSTANTS.RECOVERY_KEY_BYTES) {
    throw new E2EEError("invalid_recovery_key", "Recovery key must be 32 bytes");
  }
  const checksum = await computeRecoveryChecksum(keyBytes);
  const raw56 = encodeCrockford280(concatBytes(keyBytes, checksum));
  const groups: string[] = [E2EE_CONSTANTS.RECOVERY_PREFIX];
  for (let i = 0; i < raw56.length; i += 4) {
    groups.push(raw56.slice(i, i + 4));
  }
  return groups.join("-");
}

/**
 * Parse and offline-verify a GSD1 recovery key (normalizing case/spaces/hyphens and I/L->1, O->0,
 * strictly rejecting 'U' and verifying the 24-bit SHA-256 checksum).
 */
export async function parseRecoveryKey(input: string): Promise<Uint8Array<ArrayBuffer>> {
  const compact = input.toUpperCase().replace(/[\s-]+/g, "");
  if (!compact.startsWith(E2EE_CONSTANTS.RECOVERY_PREFIX)) {
    throw new E2EEError("invalid_recovery_key", "Recovery key must start with GSD1");
  }
  const body = compact.slice(E2EE_CONSTANTS.RECOVERY_PREFIX.length);
  if (body.length !== E2EE_CONSTANTS.RECOVERY_BASE32_LENGTH) {
    throw new E2EEError("invalid_recovery_key", "Recovery key length is invalid");
  }
  const decoded = decodeCrockford280(body);
  const keyBytes = toBufferSource(decoded.subarray(0, E2EE_CONSTANTS.RECOVERY_KEY_BYTES));
  const givenChk = decoded.subarray(E2EE_CONSTANTS.RECOVERY_KEY_BYTES);
  const expectedChk = await computeRecoveryChecksum(keyBytes);
  if (!constantTimeEqual(givenChk, expectedChk)) {
    throw new E2EEError("invalid_recovery_key", "Recovery key checksum mismatch");
  }
  return keyBytes;
}

export async function generateRecoveryKey(): Promise<{ keyBytes: Uint8Array<ArrayBuffer>; formatted: string }> {
  const keyBytes = new Uint8Array(E2EE_CONSTANTS.RECOVERY_KEY_BYTES);
  globalThis.crypto.getRandomValues(keyBytes);
  const formatted = await formatRecoveryKey(keyBytes);
  return { keyBytes, formatted };
}
