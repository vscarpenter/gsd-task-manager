import { E2EE_CONSTANTS, E2EEError } from "./constants";

function targetBucketLength(framedLength: number): number {
  const step = framedLength <= E2EE_CONSTANTS.SMALL_BUCKET_THRESHOLD
    ? E2EE_CONSTANTS.MIN_BUCKET_BYTES
    : E2EE_CONSTANTS.LARGE_BUCKET_BYTES;
  return Math.ceil(framedLength / step) * step;
}

function isValidBucketLength(length: number): boolean {
  if (length < E2EE_CONSTANTS.MIN_BUCKET_BYTES) return false;
  const step = length <= E2EE_CONSTANTS.SMALL_BUCKET_THRESHOLD
    ? E2EE_CONSTANTS.MIN_BUCKET_BYTES
    : E2EE_CONSTANTS.LARGE_BUCKET_BYTES;
  return length % step === 0;
}

/**
 * Frame UTF-8 plaintext bytes as [uint32_be(L) || P || 0x00*] padded to a 256B/1024B bucket.
 */
export function padPlaintext(plaintext: Uint8Array): Uint8Array<ArrayBuffer> {
  const len = plaintext.byteLength;
  if (len < E2EE_CONSTANTS.MIN_PLAINTEXT_BYTES || len > E2EE_CONSTANTS.MAX_PLAINTEXT_BYTES) {
    throw new E2EEError("invalid_padding", "Plaintext length outside allowed bounds");
  }
  const bucket = targetBucketLength(4 + len);
  const out = new Uint8Array(bucket);
  new DataView(out.buffer).setUint32(0, len, false);
  out.set(plaintext, 4);
  return out;
}

/**
 * Unframe and strictly validate bucketed plaintext (overflow-safe across 32-bit platforms).
 * Must be called only AFTER AEAD authentication succeeds.
 */
export function unpadPlaintext(framed: Uint8Array): Uint8Array<ArrayBuffer> {
  if (!isValidBucketLength(framed.byteLength)) {
    throw new E2EEError("invalid_padding", "Padded plaintext length is not a valid bucket");
  }
  const view = new DataView(framed.buffer, framed.byteOffset, framed.byteLength);
  const len = view.getUint32(0, false);
  const maxBody = framed.byteLength - 4;
  if (len < E2EE_CONSTANTS.MIN_PLAINTEXT_BYTES || len > maxBody || len > E2EE_CONSTANTS.MAX_PLAINTEXT_BYTES) {
    throw new E2EEError("invalid_padding", "Framed plaintext length is out of bounds");
  }
  if (targetBucketLength(4 + len) !== framed.byteLength) {
    throw new E2EEError("invalid_padding", "Bucket size does not match canonical target");
  }
  for (let i = 4 + len; i < framed.byteLength; i++) {
    if (framed[i] !== 0) {
      throw new E2EEError("invalid_padding", "Non-zero padding byte detected");
    }
  }
  const out = new Uint8Array(len);
  out.set(framed.subarray(4, 4 + len));
  return out;
}
