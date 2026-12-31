import { E2EEError } from "./constants";

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });

/** Convert any Uint8Array into an ArrayBuffer-backed view for WebCrypto TS strictness. */
export function toBufferSource(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

export function utf8Encode(value: string): Uint8Array<ArrayBuffer> {
  return toBufferSource(textEncoder.encode(value));
}

export function utf8Decode(bytes: Uint8Array): string {
  try {
    return textDecoder.decode(bytes);
  } catch {
    throw new E2EEError("invalid_encoding", "Invalid UTF-8 byte sequence");
  }
}

/** Normalize passphrase with Unicode NFC before UTF-8 encoding for cross-platform parity. */
export function normalizePassphrase(passphrase: string): Uint8Array<ArrayBuffer> {
  return utf8Encode(passphrase.normalize("NFC"));
}

export function concatBytes(...parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  let total = 0;
  for (const part of parts) total += part.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

/** Encode bytes as strict unpadded RFC 4648 section 5 base64url. */
export function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/** Decode strict unpadded RFC 4648 section 5 base64url (rejects padding, whitespace, invalid chars). */
export function decodeBase64Url(encoded: string): Uint8Array<ArrayBuffer> {
  if (encoded.length === 0 || encoded.length % 4 === 1 || !BASE64URL_RE.test(encoded)) {
    throw new E2EEError("invalid_encoding", "Malformed unpadded base64url string");
  }
  const padLen = (4 - (encoded.length % 4)) % 4;
  const std = encoded.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat(padLen);
  const binary = atob(std);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  if (encodeBase64Url(out) !== encoded) {
    throw new E2EEError("invalid_encoding", "Non-canonical trailing bits in base64url string");
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, "0");
  }
  return out;
}

/** Canonical length-prefixed UTF-8 encoding (uint32_be(len) || utf8(field)) for injective AAD/info. */
export function encodeLP(fields: readonly string[]): Uint8Array<ArrayBuffer> {
  const encoded = fields.map((field) => utf8Encode(field));
  let total = 0;
  for (const item of encoded) total += 4 + item.byteLength;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  let offset = 0;
  for (const item of encoded) {
    view.setUint32(offset, item.byteLength, false);
    offset += 4;
    out.set(item, offset);
    offset += item.byteLength;
  }
  return out;
}

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < a.byteLength; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}
