import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  McpE2eeError,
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
  validateKdfParams,
} from '../../e2ee/crypto.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../../..');
const corpus = JSON.parse(
  readFileSync(resolve(REPO_ROOT, 'tests/fixtures/cross-platform/e2ee-crypto-corpus.json'), 'utf8'),
);

describe('MCP Node crypto GSD-E2EE-v1 cross-platform corpus parity', () => {
  it('matches canonical encodeLP vector byte-for-byte', () => {
    const actual = encodeLP(corpus.encodeLPVector.fields);
    expect(encodeBase64Url(actual)).toBe(corpus.encodeLPVector.expectedBase64Url);
  });

  it('matches bucketed padding vectors and rejects non-zero trailing bytes', () => {
    for (const vec of corpus.paddingVectors) {
      const plain = vec.plaintextUtf8
        ? Buffer.from(vec.plaintextUtf8, 'utf8')
        : Buffer.alloc(vec.plaintextBytesLength, 0x61);
      const padded = padPlaintext(plain);
      expect(padded.length).toBe(vec.expectedBucketBytes);
      if (vec.expectedPaddedBase64Url) {
        expect(encodeBase64Url(padded)).toBe(vec.expectedPaddedBase64Url);
      }
      expect(unpadPlaintext(padded)).toEqual(plain);

      // Fail-closed on non-zero padding byte whenever trailing padding exists
      if (padded.length > 4 + plain.length) {
        const tampered = Buffer.from(padded);
        tampered[tampered.length - 1] = 1;
        expect(() => unpadPlaintext(tampered)).toThrow(McpE2eeError);
      }
    }
  });

  it('matches 56-char Crockford Base32 recovery key formatting, normalization, and checksum rejection', () => {
    const raw = decodeBase64Url(corpus.recoveryKeyVector.rawKeyBase64Url);
    expect(formatRecoveryKey(raw)).toBe(corpus.recoveryKeyVector.formatted);
    expect(parseRecoveryKey(corpus.recoveryKeyVector.formatted)).toEqual(raw);

    for (const alias of corpus.recoveryKeyVector.normalizedAliases) {
      expect(parseRecoveryKey(alias)).toEqual(raw);
    }
    for (const invalid of corpus.recoveryKeyVector.invalidCases) {
      expect(() => parseRecoveryKey(invalid)).toThrow(McpE2eeError);
    }
  });

  it('matches PBKDF2-SHA256 (NFC == NFD), HKDF-SHA256 recovery KEK, AADs, DEK unwrapping, and vault auth proofs', () => {
    const v = corpus.vaultVector;
    const kdfSalt = decodeBase64Url(v.kdfSaltBase64Url);
    const recoverySalt = decodeBase64Url(v.recoverySaltBase64Url);
    const dek1 = decodeBase64Url(v.dek1Base64Url);
    const dek2 = decodeBase64Url(v.dek2Base64Url);
    const rawRec = decodeBase64Url(corpus.recoveryKeyVector.rawKeyBase64Url);

    const passKekNfc = derivePassphraseKek(v.passphraseNfc, kdfSalt, v.iterations);
    const passKekNfd = derivePassphraseKek(v.passphraseNfd, kdfSalt, v.iterations);
    expect(encodeBase64Url(passKekNfc)).toBe(v.expectedPassphraseKekBase64Url);
    expect(passKekNfd).toEqual(passKekNfc);

    const recKek = deriveRecoveryKek(rawRec, recoverySalt, v.userId, v.vaultUuid);
    expect(encodeBase64Url(recKek)).toBe(v.expectedRecoveryKekBase64Url);

    const passAad = buildPassphraseWrapAad({
      userId: v.userId,
      vaultUuid: v.vaultUuid,
      keyVersion: 1,
      passphraseVersion: 1,
      kdf: 'pbkdf2-sha256',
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

    expect(unwrapDek(v.expectedWrappedDekPassphrase, passKekNfc, passAad)).toEqual(dek1);
    expect(unwrapDek(v.expectedWrappedDekRecovery, recKek, recAad)).toEqual(dek1);

    // Tampered wrap AAD must fail closed
    const badAad = buildPassphraseWrapAad({
      userId: v.userId,
      vaultUuid: v.vaultUuid,
      keyVersion: 2,
      passphraseVersion: 1,
      kdf: 'pbkdf2-sha256',
      iterations: v.iterations,
      kdfSalt: v.kdfSaltBase64Url,
    });
    expect(() => unwrapDek(v.expectedWrappedDekPassphrase, passKekNfc, badAad)).toThrow(McpE2eeError);

    // Vault auth proofs across kv1/vv1, kv1/vv2, kv2/vv2, kv2/vv3
    const authSalt1 = decodeBase64Url(v.vaultAuthSalt1Base64Url);
    const authSalt2 = decodeBase64Url(v.vaultAuthSalt2Base64Url);
    expect(
      deriveVaultAuthProof(dek1, {
        vaultAuthSalt: authSalt1,
        userId: v.userId,
        vaultUuid: v.vaultUuid,
        keyVersion: 1,
        vaultVersion: 1,
      }),
    ).toEqual(v.vaultAuthProofs.kv1_vv1);
    expect(
      deriveVaultAuthProof(dek1, {
        vaultAuthSalt: authSalt1,
        userId: v.userId,
        vaultUuid: v.vaultUuid,
        keyVersion: 1,
        vaultVersion: 2,
      }),
    ).toEqual(v.vaultAuthProofs.kv1_vv2);
    expect(
      deriveVaultAuthProof(dek2, {
        vaultAuthSalt: authSalt2,
        userId: v.userId,
        vaultUuid: v.vaultUuid,
        keyVersion: 2,
        vaultVersion: 2,
      }),
    ).toEqual(v.vaultAuthProofs.kv2_vv2_pending_or_fastpath);
    expect(
      deriveVaultAuthProof(dek2, {
        vaultAuthSalt: authSalt2,
        userId: v.userId,
        vaultUuid: v.vaultUuid,
        keyVersion: 2,
        vaultVersion: 3,
      }),
    ).toEqual(v.vaultAuthProofs.kv2_vv3_post_finalize);
  });

  it('encrypts and decrypts every task vector byte-for-byte and fails closed on tampered AAD', () => {
    const dek1 = decodeBase64Url(corpus.vaultVector.dek1Base64Url);
    const dek2 = decodeBase64Url(corpus.vaultVector.dek2Base64Url);

    for (const vec of corpus.taskVectors) {
      const dek = vec.dekRef === 'dek1' ? dek1 : dek2;
      const aad = buildTaskAad(vec.meta);
      expect(encodeBase64Url(aad)).toBe(vec.expectedAadBase64Url);

      const ct = encryptTaskPayload(dek, vec.meta, vec.payload, {
        recordSalt: decodeBase64Url(vec.recordSaltBase64Url),
        iv: decodeBase64Url(vec.ivBase64Url),
      });
      expect(ct).toBe(vec.expectedCiphertext);

      const decrypted = decryptTaskPayload(dek, vec.meta, vec.expectedCiphertext);
      expect(decrypted).toEqual(vec.payload);

      // Tampering clientUpdatedAt in AAD must fail closed!
      expect(() =>
        decryptTaskPayload(dek, { ...vec.meta, clientUpdatedAt: '2099-01-01T00:00:00.000Z' }, ct),
      ).toThrow(McpE2eeError);

      // Wrong key must fail closed!
      expect(() => decryptTaskPayload(vec.dekRef === 'dek1' ? dek2 : dek1, vec.meta, ct)).toThrow(McpE2eeError);
    }
  });

  it('enforces strict KDF parameter bounds and base64url canonicalization', () => {
    expect(() => validateKdfParams('pbkdf2-sha256', { iterations: 599_999 })).toThrow(McpE2eeError);
    expect(() => validateKdfParams('pbkdf2-sha256', { iterations: 5_000_001 })).toThrow(McpE2eeError);
    expect(() => validateKdfParams('pbkdf2-sha256', { iterations: 600_000, extra: 1 })).toThrow(McpE2eeError);
    expect(() => validateKdfParams('argon2id', { iterations: 600_000 })).toThrow(McpE2eeError);
    expect(() => decodeBase64Url('abc=')).toThrow(McpE2eeError);
    expect(() => decodeBase64Url('A')).toThrow(McpE2eeError);
  });
});
