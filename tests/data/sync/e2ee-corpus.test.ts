import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildPassphraseWrapAad,
  buildRecoveryWrapAad,
  buildTaskAad,
  decodeBase64Url,
  decryptTaskPayload,
  derivePassphraseKek,
  deriveRecoveryKek,
  deriveVaultAuthProof,
  encodeBase64Url,
  encodeLP,
  encryptTaskPayload,
  formatRecoveryKey,
  padPlaintext,
  parseRecoveryKey,
  unpadPlaintext,
  unwrapDek,
  utf8Encode,
  wrapDek,
  type EncryptedTaskPayloadV1,
} from "@/lib/sync/e2ee";

interface Corpus {
  schemaVersion: number;
  protocol: string;
  encodeLPVector: { fields: string[]; expectedBase64Url: string };
  paddingVectors: Array<{
    name: string;
    plaintextUtf8?: string;
    plaintextBytesLength?: number;
    expectedBucketBytes: number;
    expectedPaddedBase64Url?: string;
  }>;
  recoveryKeyVector: {
    rawKeyBase64Url: string;
    formatted: string;
    normalizedAliases: string[];
    invalidCases: string[];
  };
  vaultVector: {
    userId: string;
    vaultUuid: string;
    dek1Base64Url: string;
    dek2Base64Url: string;
    passphraseNfc: string;
    passphraseNfd: string;
    kdf: "pbkdf2-sha256";
    iterations: number;
    kdfSaltBase64Url: string;
    recoverySaltBase64Url: string;
    vaultAuthSalt1Base64Url: string;
    vaultAuthSalt2Base64Url: string;
    expectedPassphraseKekBase64Url: string;
    expectedRecoveryKekBase64Url: string;
    wrapIvPassphraseBase64Url: string;
    wrapIvRecoveryBase64Url: string;
    expectedPassphraseWrapAadBase64Url: string;
    expectedRecoveryWrapAadBase64Url: string;
    expectedWrappedDekPassphrase: string;
    expectedWrappedDekRecovery: string;
    vaultAuthProofs: Record<string, { proofBase64Url: string; hashHex: string }>;
  };
  taskVectors: Array<{
    name: string;
    dekRef: "dek1" | "dek2";
    meta: {
      owner: string;
      taskId: string;
      clientUpdatedAt: string;
      encVersion: 1;
      keyVersion: number;
    };
    recordSaltBase64Url: string;
    ivBase64Url: string;
    expectedAadBase64Url: string;
    payload: EncryptedTaskPayloadV1;
    expectedCiphertext: string;
  }>;
}

const corpus: Corpus = JSON.parse(
  readFileSync(resolve("tests/fixtures/cross-platform/e2ee-crypto-corpus.json"), "utf8"),
);

describe("cross-platform e2ee-crypto-corpus.json", () => {
  it("matches length-prefixed AAD and bucketed padding vectors", () => {
    expect(corpus.protocol).toBe("GSD-E2EE-v1");
    expect(encodeBase64Url(encodeLP(corpus.encodeLPVector.fields))).toBe(corpus.encodeLPVector.expectedBase64Url);

    for (const vec of corpus.paddingVectors) {
      const plain = vec.plaintextUtf8 !== undefined
        ? utf8Encode(vec.plaintextUtf8)
        : new Uint8Array(vec.plaintextBytesLength!).fill(0x61);
      const padded = padPlaintext(plain);
      expect(padded.byteLength, vec.name).toBe(vec.expectedBucketBytes);
      if (vec.expectedPaddedBase64Url) {
        expect(encodeBase64Url(padded), vec.name).toBe(vec.expectedPaddedBase64Url);
      }
      expect(unpadPlaintext(padded), vec.name).toEqual(plain);
    }
  });

  it("matches 56-char Crockford Base32 recovery key vectors", async () => {
    const rawKey = decodeBase64Url(corpus.recoveryKeyVector.rawKeyBase64Url);
    expect(await formatRecoveryKey(rawKey)).toBe(corpus.recoveryKeyVector.formatted);
    expect(await parseRecoveryKey(corpus.recoveryKeyVector.formatted)).toEqual(rawKey);
    for (const alias of corpus.recoveryKeyVector.normalizedAliases) {
      expect(await parseRecoveryKey(alias)).toEqual(rawKey);
    }
    for (const invalid of corpus.recoveryKeyVector.invalidCases) {
      await expect(parseRecoveryKey(invalid)).rejects.toThrow();
    }
  });

  it("matches vault KDF, wrap/unwrap, and DEK PoP vectors (including rotation V+1 / V+2)", async () => {
    const v = corpus.vaultVector;
    const dek1 = decodeBase64Url(v.dek1Base64Url);
    const dek2 = decodeBase64Url(v.dek2Base64Url);
    const kdfSalt = decodeBase64Url(v.kdfSaltBase64Url);
    const recoverySalt = decodeBase64Url(v.recoverySaltBase64Url);
    const recoveryKey = decodeBase64Url(corpus.recoveryKeyVector.rawKeyBase64Url);

    const kekNfc = await derivePassphraseKek(v.passphraseNfc, kdfSalt, v.iterations);
    const kekNfd = await derivePassphraseKek(v.passphraseNfd, kdfSalt, v.iterations);
    expect(encodeBase64Url(kekNfc)).toBe(v.expectedPassphraseKekBase64Url);
    expect(encodeBase64Url(kekNfd)).toBe(v.expectedPassphraseKekBase64Url);

    const kekRec = await deriveRecoveryKek(recoveryKey, recoverySalt, v.userId, v.vaultUuid);
    expect(encodeBase64Url(kekRec)).toBe(v.expectedRecoveryKekBase64Url);

    const passAad = buildPassphraseWrapAad({
      userId: v.userId,
      vaultUuid: v.vaultUuid,
      keyVersion: 1,
      passphraseVersion: 1,
      kdf: v.kdf,
      iterations: v.iterations,
      kdfSalt: v.kdfSaltBase64Url,
    });
    expect(encodeBase64Url(passAad)).toBe(v.expectedPassphraseWrapAadBase64Url);

    const recAad = buildRecoveryWrapAad({
      userId: v.userId,
      vaultUuid: v.vaultUuid,
      keyVersion: 1,
      recoveryVersion: 1,
      recoverySalt: v.recoverySaltBase64Url,
    });
    expect(encodeBase64Url(recAad)).toBe(v.expectedRecoveryWrapAadBase64Url);

    expect(await wrapDek(dek1, kekNfc, passAad, decodeBase64Url(v.wrapIvPassphraseBase64Url)))
      .toBe(v.expectedWrappedDekPassphrase);
    expect(await unwrapDek(v.expectedWrappedDekPassphrase, kekNfd, passAad)).toEqual(dek1);

    expect(await wrapDek(dek1, kekRec, recAad, decodeBase64Url(v.wrapIvRecoveryBase64Url)))
      .toBe(v.expectedWrappedDekRecovery);
    expect(await unwrapDek(v.expectedWrappedDekRecovery, kekRec, recAad)).toEqual(dek1);

    const authSalt1 = decodeBase64Url(v.vaultAuthSalt1Base64Url);
    const authSalt2 = decodeBase64Url(v.vaultAuthSalt2Base64Url);
    expect(await deriveVaultAuthProof(dek1, { vaultAuthSalt: authSalt1, userId: v.userId, vaultUuid: v.vaultUuid, keyVersion: 1, vaultVersion: 1 }))
      .toEqual(v.vaultAuthProofs.kv1_vv1);
    expect(await deriveVaultAuthProof(dek1, { vaultAuthSalt: authSalt1, userId: v.userId, vaultUuid: v.vaultUuid, keyVersion: 1, vaultVersion: 2 }))
      .toEqual(v.vaultAuthProofs.kv1_vv2);
    expect(await deriveVaultAuthProof(dek2, { vaultAuthSalt: authSalt2, userId: v.userId, vaultUuid: v.vaultUuid, keyVersion: 2, vaultVersion: 2 }))
      .toEqual(v.vaultAuthProofs.kv2_vv2_pending_or_fastpath);
    expect(await deriveVaultAuthProof(dek2, { vaultAuthSalt: authSalt2, userId: v.userId, vaultUuid: v.vaultUuid, keyVersion: 2, vaultVersion: 3 }))
      .toEqual(v.vaultAuthProofs.kv2_vv3_post_finalize);
  });

  it("matches deterministic task encryption and decryption vectors across key versions", async () => {
    const deks = {
      dek1: decodeBase64Url(corpus.vaultVector.dek1Base64Url),
      dek2: decodeBase64Url(corpus.vaultVector.dek2Base64Url),
    };
    for (const vec of corpus.taskVectors) {
      const dek = deks[vec.dekRef];
      expect(encodeBase64Url(buildTaskAad(vec.meta)), vec.name).toBe(vec.expectedAadBase64Url);
      const ct = await encryptTaskPayload(dek, vec.meta, vec.payload, {
        recordSalt: decodeBase64Url(vec.recordSaltBase64Url),
        iv: decodeBase64Url(vec.ivBase64Url),
      });
      expect(ct, vec.name).toBe(vec.expectedCiphertext);
      const decoded = await decryptTaskPayload(dek, vec.meta, vec.expectedCiphertext);
      expect(decoded, vec.name).toEqual(vec.payload);
    }
  });
});
