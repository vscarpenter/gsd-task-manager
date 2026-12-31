import { describe, expect, it } from "vitest";
import {
  E2EE_CONSTANTS,
  E2EEError,
  buildPassphraseWrapAad,
  buildRecoveryWrapAad,
  buildTaskAad,
  decryptTaskPayload,
  derivePassphraseKek,
  deriveRecoveryKek,
  deriveVaultAuthProof,
  encodeBase64Url,
  decodeBase64Url,
  encodeLP,
  encryptTaskPayload,
  formatRecoveryKey,
  generateRecoveryKey,
  importNonExtractableDek,
  normalizePassphrase,
  padPlaintext,
  parseRecoveryKey,
  unpadPlaintext,
  unwrapDek,
  utf8Encode,
  validateKdfParams,
  wrapDek,
  type EncryptedTaskPayloadV1,
} from "@/lib/sync/e2ee";

const DETERMINISTIC_DEK = new Uint8Array(32).map((_, i) => (i * 7 + 3) & 0xff);
const DETERMINISTIC_SALT = new Uint8Array(32).map((_, i) => (i * 11 + 5) & 0xff);
const DETERMINISTIC_RECOVERY_SALT = new Uint8Array(32).map((_, i) => (i * 13 + 9) & 0xff);
const DETERMINISTIC_AUTH_SALT = new Uint8Array(32).map((_, i) => (i * 17 + 1) & 0xff);
const DETERMINISTIC_RECORD_SALT = new Uint8Array(16).map((_, i) => (i * 19 + 2) & 0xff);
const DETERMINISTIC_IV = new Uint8Array(12).map((_, i) => (i * 23 + 4) & 0xff);

const SAMPLE_PAYLOAD: EncryptedTaskPayloadV1 = {
  v: 1,
  title: "Ship E2EE 🔐",
  description: "Verify cross-platform AES-256-GCM & HKDF",
  urgent: true,
  important: true,
  quadrant: "urgent-important",
  due_date: "2026-12-31T17:00:00.000Z",
  completed: false,
  completed_at: "",
  recurrence: "weekly",
  tags: ["security", "café"],
  subtasks: [{ id: "sub-1", title: "Verify AAD", completed: true }],
  dependencies: ["dep-1"],
  notification_enabled: true,
  notification_sent: false,
  notify_before: 15,
  last_notification_at: "",
  estimated_minutes: 45,
  time_spent: 15,
  time_entries: [
    {
      id: "te-1",
      startedAt: "2026-12-31T10:00:00.000Z",
      endedAt: "2026-12-31T10:15:00.000Z",
      notes: "Draft spec",
      minutes: 15,
    },
  ],
  snoozed_until: "",
  saved_at: "",
  focus_date: "2026-12-31",
  focus_rank: 1,
  client_created_at: "2026-12-31T09:00:00.000Z",
};

describe("GSD-E2EE-v1 encoding & length-prefixed AAD", () => {
  it("encodes and decodes strict unpadded RFC 4648 base64url", () => {
    expect(encodeBase64Url(DETERMINISTIC_SALT)).toHaveLength(43);
    expect(encodeBase64Url(new Uint8Array(60))).toHaveLength(80);
    const encoded = encodeBase64Url(DETERMINISTIC_DEK);
    expect(decodeBase64Url(encoded)).toEqual(DETERMINISTIC_DEK);
  });

  it("rejects padded, whitespace-containing, or non-base64url strings", () => {
    expect(() => decodeBase64Url("abc=")).toThrow(E2EEError);
    expect(() => decodeBase64Url("ab+c")).toThrow(E2EEError);
    expect(() => decodeBase64Url("ab/c")).toThrow(E2EEError);
    expect(() => decodeBase64Url("abcd ")).toThrow(E2EEError);
    expect(() => decodeBase64Url("a")).toThrow(E2EEError);
  });

  it("makes encodeLP injective even when fields contain pipe delimiters", () => {
    const aadA = encodeLP(["gsd:task:v1", "user1", "task|a", "2026-12-31T10:00:00.000Z"]);
    const aadB = encodeLP(["gsd:task:v1", "user1", "task", "a|2026-12-31T10:00:00.000Z"]);
    expect(aadA).not.toEqual(aadB);
  });

  it("normalizes composed and decomposed Unicode passphrases identically (NFC)", () => {
    const composed = normalizePassphrase("caf\u00e9-passphrase-123");
    const decomposed = normalizePassphrase("cafe\u0301-passphrase-123");
    expect(composed).toEqual(decomposed);
  });
});

describe("GSD-E2EE-v1 bucketed padding", () => {
  it("pads small payloads to 256-byte buckets and large payloads to 1024-byte buckets", () => {
    const small = utf8Encode('{"v":1}');
    const paddedSmall = padPlaintext(small);
    expect(paddedSmall.length).toBe(256);
    expect(unpadPlaintext(paddedSmall)).toEqual(small);

    const boundary = new Uint8Array(4092).fill(0x61);
    const paddedBoundary = padPlaintext(boundary);
    expect(paddedBoundary.length).toBe(4096);
    expect(unpadPlaintext(paddedBoundary)).toEqual(boundary);

    const large = new Uint8Array(4093).fill(0x62);
    const paddedLarge = padPlaintext(large);
    expect(paddedLarge.length).toBe(5120);
    expect(unpadPlaintext(paddedLarge)).toEqual(large);
  });

  it("rejects non-zero trailing padding, invalid bucket size, and 32-bit length overflow", () => {
    const padded = padPlaintext(new TextEncoder().encode('{"v":1}'));
    const corruptedPad = new Uint8Array(padded);
    corruptedPad[corruptedPad.length - 1] = 0x01;
    expect(() => unpadPlaintext(corruptedPad)).toThrow(E2EEError);

    const overflowLen = new Uint8Array(256);
    new DataView(overflowLen.buffer).setUint32(0, 0xfffffffd, false);
    expect(() => unpadPlaintext(overflowLen)).toThrow(E2EEError);

    const badBucket = new Uint8Array(300);
    new DataView(badBucket.buffer).setUint32(0, 7, false);
    expect(() => unpadPlaintext(badBucket)).toThrow(E2EEError);
  });
});

describe("GSD-E2EE-v1 56-char Crockford Base32 Recovery Key", () => {
  it("formats 32 random bytes + 3-byte checksum into exact GSD1- + 14x4 chars and round-trips", async () => {
    const formatted = await formatRecoveryKey(DETERMINISTIC_DEK);
    expect(formatted).toMatch(/^GSD1(-[0-9A-HJKMNP-TV-Z]{4}){14}$/);
    const parsed = await parseRecoveryKey(formatted);
    expect(parsed).toEqual(DETERMINISTIC_DEK);
  });

  it("accepts lowercase, spaces, and I/L->1 and O->0 normalization, while rejecting U and single-char typos", async () => {
    const formatted = await formatRecoveryKey(DETERMINISTIC_DEK);
    const normalizedInput = `${formatted.slice(0, 5)}${formatted
      .slice(5)
      .toLowerCase()
      .replaceAll("-", " ")
      .replaceAll("1", "l")
      .replaceAll("0", "o")}`;
    expect(await parseRecoveryKey(normalizedInput)).toEqual(DETERMINISTIC_DEK);

    // Reject 'U' explicitly
    const withU = `${formatted.slice(0, 6)}U${formatted.slice(7)}`;
    await expect(parseRecoveryKey(withU)).rejects.toThrow(E2EEError);

    // Reject single-char checksum typo
    const rawBody = formatted.slice(5);
    const flipChar = rawBody[0] === "A" ? "B" : "A";
    const typo = `GSD1-${flipChar}${rawBody.slice(1)}`;
    await expect(parseRecoveryKey(typo)).rejects.toThrow(E2EEError);

    // Reject missing GSD1 prefix
    await expect(parseRecoveryKey(formatted.slice(5))).rejects.toThrow(E2EEError);
  });

  it("generates fresh random 32-byte recovery keys", async () => {
    const first = await generateRecoveryKey();
    const second = await generateRecoveryKey();
    expect(first.keyBytes).toHaveLength(32);
    expect(first.formatted).not.toBe(second.formatted);
    expect(await parseRecoveryKey(first.formatted)).toEqual(first.keyBytes);
  });
});

describe("GSD-E2EE-v1 KDF, DEK wrapping & vault PoP chain", () => {
  it("validates KDF bounds strictly (blocks downgrade and DoS iterations)", () => {
    expect(validateKdfParams("pbkdf2-sha256", { iterations: 600_000 })).toEqual({ iterations: 600_000 });
    expect(() => validateKdfParams("argon2id", { iterations: 600_000 })).toThrow(E2EEError);
    expect(() => validateKdfParams("pbkdf2-sha256", { iterations: 599_999 })).toThrow(E2EEError);
    expect(() => validateKdfParams("pbkdf2-sha256", { iterations: 5_000_001 })).toThrow(E2EEError);
    expect(() => validateKdfParams("pbkdf2-sha256", { iterations: 600_000, extra: 1 })).toThrow(E2EEError);
  });

  it("derives identical KEKs for NFC vs NFD passphrases and wraps/unwraps DEK with strict AAD", async () => {
    const kekNfc = await derivePassphraseKek("caf\u00e9-secure-passphrase", DETERMINISTIC_SALT, 600_000);
    const kekNfd = await derivePassphraseKek("cafe\u0301-secure-passphrase", DETERMINISTIC_SALT, 600_000);
    expect(kekNfc).toEqual(kekNfd);

    const saltB64 = encodeBase64Url(DETERMINISTIC_SALT);
    const aad = buildPassphraseWrapAad({
      userId: "user_1234567890",
      vaultUuid: "11111111-2222-4333-8444-555555555555",
      keyVersion: 1,
      passphraseVersion: 1,
      kdf: "pbkdf2-sha256",
      iterations: 600_000,
      kdfSalt: saltB64,
    });
    const wrapped = await wrapDek(DETERMINISTIC_DEK, kekNfc, aad, DETERMINISTIC_IV);
    expect(wrapped).toHaveLength(E2EE_CONSTANTS.WRAPPED_DEK_B64_LENGTH);

    const unwrapped = await unwrapDek(wrapped, kekNfd, aad);
    expect(unwrapped).toEqual(DETERMINISTIC_DEK);

    // Wrong passphrase_version in AAD must fail (blocks passphrase-change rollback)
    const rolledBackAad = buildPassphraseWrapAad({
      userId: "user_1234567890",
      vaultUuid: "11111111-2222-4333-8444-555555555555",
      keyVersion: 1,
      passphraseVersion: 2,
      kdf: "pbkdf2-sha256",
      iterations: 600_000,
      kdfSalt: saltB64,
    });
    await expect(unwrapDek(wrapped, kekNfd, rolledBackAad)).rejects.toThrow(E2EEError);
  });

  it("wraps and unwraps DEK via Recovery Key HKDF and enforces recovery AAD", async () => {
    const recoveryKey = new Uint8Array(32).map((_, i) => (255 - i) & 0xff);
    const userId = "user_1234567890";
    const vaultUuid = "11111111-2222-4333-8444-555555555555";
    const kek = await deriveRecoveryKek(recoveryKey, DETERMINISTIC_RECOVERY_SALT, userId, vaultUuid);
    const aad = buildRecoveryWrapAad({
      userId,
      vaultUuid,
      keyVersion: 1,
      recoveryVersion: 1,
      recoverySalt: encodeBase64Url(DETERMINISTIC_RECOVERY_SALT),
    });
    const wrapped = await wrapDek(DETERMINISTIC_DEK, kek, aad, DETERMINISTIC_IV);
    expect(await unwrapDek(wrapped, kek, aad)).toEqual(DETERMINISTIC_DEK);

    const wrongUserKek = await deriveRecoveryKek(recoveryKey, DETERMINISTIC_RECOVERY_SALT, "user_other", vaultUuid);
    await expect(unwrapDek(wrapped, wrongUserKek, aad)).rejects.toThrow(E2EEError);
  });

  it("produces distinct deterministic vault PoP hashes across vault_version and key_version", async () => {
    const common = {
      vaultAuthSalt: DETERMINISTIC_AUTH_SALT,
      userId: "user_1234567890",
      vaultUuid: "11111111-2222-4333-8444-555555555555",
    };
    const v1 = await deriveVaultAuthProof(DETERMINISTIC_DEK, { ...common, keyVersion: 1, vaultVersion: 1 });
    const v2 = await deriveVaultAuthProof(DETERMINISTIC_DEK, { ...common, keyVersion: 1, vaultVersion: 2 });
    const kv2v2 = await deriveVaultAuthProof(DETERMINISTIC_DEK, { ...common, keyVersion: 2, vaultVersion: 2 });

    expect(v1.proofBase64Url).toHaveLength(43);
    expect(v1.hashHex).toMatch(/^[0-9a-f]{64}$/);
    expect(v1.hashHex).not.toBe(v2.hashHex);
    expect(v2.hashHex).not.toBe(kv2v2.hashHex);
  });
});

describe("GSD-E2EE-v1 task encryption & tampering rejection", () => {
  const taskMeta = {
    owner: "user_1234567890",
    taskId: "task_abc1234567890123",
    clientUpdatedAt: "2026-12-31T15:30:00.123Z",
    encVersion: 1 as const,
    keyVersion: 1,
  };

  it("round-trips task payloads with both raw DEK and non-extractable CryptoKey", async () => {
    const ciphertext = await encryptTaskPayload(DETERMINISTIC_DEK, taskMeta, SAMPLE_PAYLOAD, {
      recordSalt: DETERMINISTIC_RECORD_SALT,
      iv: DETERMINISTIC_IV,
    });
    expect(ciphertext.length).toBeGreaterThanOrEqual(E2EE_CONSTANTS.MIN_CIPHERTEXT_B64_LENGTH);

    const decryptedRaw = await decryptTaskPayload(DETERMINISTIC_DEK, taskMeta, ciphertext);
    expect(decryptedRaw).toEqual(SAMPLE_PAYLOAD);

    const nonExtractable = await importNonExtractableDek(DETERMINISTIC_DEK);
    expect(nonExtractable.key.extractable).toBe(false);
    const decryptedKey = await decryptTaskPayload(nonExtractable, taskMeta, ciphertext);
    expect(decryptedKey).toEqual(SAMPLE_PAYLOAD);
  });

  it("rejects ciphertext tampering and metadata substitution via AAD", async () => {
    const ciphertext = await encryptTaskPayload(DETERMINISTIC_DEK, taskMeta, SAMPLE_PAYLOAD, {
      recordSalt: DETERMINISTIC_RECORD_SALT,
      iv: DETERMINISTIC_IV,
    });
    const bytes = decodeBase64Url(ciphertext);
    bytes[bytes.length - 1] ^= 0xff;
    const tampered = encodeBase64Url(bytes);

    await expect(decryptTaskPayload(DETERMINISTIC_DEK, taskMeta, tampered)).rejects.toThrow(E2EEError);
    await expect(
      decryptTaskPayload(DETERMINISTIC_DEK, { ...taskMeta, taskId: "other_task_id" }, ciphertext),
    ).rejects.toThrow(E2EEError);
    await expect(
      decryptTaskPayload(DETERMINISTIC_DEK, { ...taskMeta, owner: "other_owner" }, ciphertext),
    ).rejects.toThrow(E2EEError);
    await expect(
      decryptTaskPayload(DETERMINISTIC_DEK, { ...taskMeta, clientUpdatedAt: "2026-12-31T15:30:00.124Z" }, ciphertext),
    ).rejects.toThrow(E2EEError);
    await expect(
      decryptTaskPayload(DETERMINISTIC_DEK, { ...taskMeta, keyVersion: 2 }, ciphertext),
    ).rejects.toThrow(E2EEError);
    expect(buildTaskAad(taskMeta)).toBeInstanceOf(Uint8Array);
  });
});
