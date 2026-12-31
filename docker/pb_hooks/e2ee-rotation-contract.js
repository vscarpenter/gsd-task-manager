// docker/pb_hooks/e2ee-rotation-contract.js
// Pure contract logic for full DEK rotation (key_version N -> N+1) using
// rotation_staging for lossless abort, zero-offset anti-join draining, and
// atomic single-transaction swap.
"use strict";

function clearPendingFields(vault) {
  vault.set("pending_key_version", 0);
  vault.set("pending_passphrase_version", 0);
  vault.set("pending_recovery_version", 0);
  vault.set("pending_kdf", "");
  vault.set("pending_kdf_params", null);
  vault.set("pending_kdf_salt", "");
  vault.set("pending_recovery_salt", "");
  vault.set("pending_vault_auth_salt", "");
  vault.set("pending_wrapped_dek_passphrase", "");
  vault.set("pending_wrapped_dek_recovery", "");
  vault.set("pending_vault_auth_hash", "");
  vault.set("rotation_device_id", "");
  vault.set("rotation_leased_until", "");
}

function validatePendingVaultFields(body, vault, common) {
  const expectedNewKv = vault.getInt("key_version") + 1;
  const expectedNewPv = vault.getInt("passphrase_version") + 1;
  const expectedNewRv = vault.getInt("recovery_version") + 1;

  if (body.pending_key_version !== expectedNewKv) {
    throw new BadRequestError("pending_key_version must equal current key_version + 1.");
  }
  if (body.pending_passphrase_version !== expectedNewPv) {
    throw new BadRequestError("pending_passphrase_version must equal current passphrase_version + 1.");
  }
  if (body.pending_recovery_version !== expectedNewRv) {
    throw new BadRequestError("pending_recovery_version must equal current recovery_version + 1.");
  }
  const kdfParams = common.validateKdfAndParams(body.pending_kdf, body.pending_kdf_params);
  common.assertSalt(body.pending_kdf_salt, "pending_kdf_salt");
  common.assertSalt(body.pending_recovery_salt, "pending_recovery_salt");
  common.assertSalt(body.pending_vault_auth_salt, "pending_vault_auth_salt");
  common.assertWrappedDek(body.pending_wrapped_dek_passphrase, "pending_wrapped_dek_passphrase");
  common.assertWrappedDek(body.pending_wrapped_dek_recovery, "pending_wrapped_dek_recovery");
  common.assertHex64(body.pending_vault_auth_hash, "pending_vault_auth_hash");

  return {
    pending_key_version: expectedNewKv,
    pending_passphrase_version: expectedNewPv,
    pending_recovery_version: expectedNewRv,
    pending_kdf: body.pending_kdf,
    pending_kdf_params: kdfParams,
    pending_kdf_salt: body.pending_kdf_salt,
    pending_recovery_salt: body.pending_recovery_salt,
    pending_vault_auth_salt: body.pending_vault_auth_salt,
    pending_wrapped_dek_passphrase: body.pending_wrapped_dek_passphrase,
    pending_wrapped_dek_recovery: body.pending_wrapped_dek_recovery,
    pending_vault_auth_hash: body.pending_vault_auth_hash,
  };
}

function startRotation(e, common, security, nowMs) {
  const userId = e.auth.id;
  const body = e.requestInfo().body;
  if (!body || typeof body !== "object") throw new BadRequestError("Rotation start body is required.");
  if (!Number.isInteger(body.expected_vault_version) || body.expected_vault_version < 1) {
    throw new BadRequestError("expected_vault_version is required.");
  }
  common.assertHex64(body.next_auth_hash, "next_auth_hash");
  const callerDevice = typeof body.device_id === "string" ? body.device_id.slice(0, 100) : "";
  const now = nowMs === undefined ? Date.now() : nowMs;

  let resultVault = null;
  let remaining = 0;

  const tx = common.runTxWithJsonErrors(e, (txApp, fail) => {
    const vault = common.findUserVault(txApp, userId);
    if (!vault) throw new NotFoundError();
    if (vault.getString("state") !== "active") {
      fail(409, "Vault must be active to start key rotation.", { code: "vault_busy" });
    }
    if (vault.getInt("vault_version") !== body.expected_vault_version) {
      fail(412, "Vault version changed; refresh and retry.", { code: "vault_version_conflict" });
    }
    common.verifyProof(body.auth_proof, vault.getString("vault_auth_hash"), security, fail);
    const pending = validatePendingVaultFields(body, vault, common);

    txApp.db().newQuery("DELETE FROM rotation_staging WHERE owner = {:owner}").bind({ owner: userId }).execute();
    const encCount = txApp.countRecords("encrypted_tasks", $dbx.exp("owner = {:owner}", { owner: userId }));
    remaining = encCount;

    if (encCount === 0) {
      // Fast-path: 0 tasks to rotate -> promote immediately to V+1 with UNREVEALED pending_vault_auth_hash.
      vault.set("key_version", pending.pending_key_version);
      vault.set("passphrase_version", pending.pending_passphrase_version);
      vault.set("recovery_version", pending.pending_recovery_version);
      vault.set("vault_version", vault.getInt("vault_version") + 1);
      vault.set("kdf", pending.pending_kdf);
      vault.set("kdf_params", pending.pending_kdf_params);
      vault.set("kdf_salt", pending.pending_kdf_salt);
      vault.set("recovery_salt", pending.pending_recovery_salt);
      vault.set("vault_auth_salt", pending.pending_vault_auth_salt);
      vault.set("wrapped_dek_passphrase", pending.pending_wrapped_dek_passphrase);
      vault.set("wrapped_dek_recovery", pending.pending_wrapped_dek_recovery);
      vault.set("vault_auth_hash", pending.pending_vault_auth_hash);
      clearPendingFields(vault);
      vault.set("state", "active");
    } else {
      // Two-step: keep DEK_old PoP active via next_auth_hash (V+1) for lossless abort.
      vault.set("state", "rotating");
      vault.set("vault_version", vault.getInt("vault_version") + 1);
      vault.set("vault_auth_hash", body.next_auth_hash);
      vault.set("pending_key_version", pending.pending_key_version);
      vault.set("pending_passphrase_version", pending.pending_passphrase_version);
      vault.set("pending_recovery_version", pending.pending_recovery_version);
      vault.set("pending_kdf", pending.pending_kdf);
      vault.set("pending_kdf_params", pending.pending_kdf_params);
      vault.set("pending_kdf_salt", pending.pending_kdf_salt);
      vault.set("pending_recovery_salt", pending.pending_recovery_salt);
      vault.set("pending_vault_auth_salt", pending.pending_vault_auth_salt);
      vault.set("pending_wrapped_dek_passphrase", pending.pending_wrapped_dek_passphrase);
      vault.set("pending_wrapped_dek_recovery", pending.pending_wrapped_dek_recovery);
      vault.set("pending_vault_auth_hash", pending.pending_vault_auth_hash);
      vault.set("rotation_device_id", callerDevice);
      vault.set("rotation_leased_until", common.isoNow(now + common.LEASE_MS));
    }
    txApp.save(vault);
    resultVault = vault;
  });
  if (tx.handled) return tx.response;

  return e.json(200, {
    state: resultVault.getString("state"),
    remaining,
    vault: common.serializeVault(resultVault),
  });
}

function requireRotatingVault(app, userId, common, fail) {
  const vault = common.findUserVault(app, userId);
  if (!vault || vault.getString("state") !== "rotating") {
    if (fail) {
      fail(409, "Vault key rotation is not in progress.", { code: "not_rotating" });
    }
    return null;
  }
  return vault;
}

function rotationSource(e, common) {
  const userId = e.auth.id;
  const vault = requireRotatingVault(e.app, userId, common);
  if (!vault) {
    return common.sendJsonError(e, 409, "Vault key rotation is not in progress.", { code: "not_rotating" });
  }
  const newKv = vault.getInt("pending_key_version");
  const query = e.requestInfo().query || {};
  const rawPerPage = parseInt(String(query.perPage || "100"), 10) || 100;
  const perPage = Math.min(100, Math.max(1, rawPerPage));

  const remModel = new DynamicModel({ remaining: 0 });
  e.app.db().newQuery(
    "SELECT COUNT(*) AS remaining FROM encrypted_tasks e "
      + "LEFT JOIN rotation_staging s "
      + "  ON s.owner = e.owner AND s.task_id = e.task_id AND s.key_version = {:newKv} "
      + "WHERE e.owner = {:owner} AND s.id IS NULL",
  ).bind({ owner: userId, newKv }).one(remModel);

  const items = arrayOf(new DynamicModel({
    id: "",
    owner: "",
    task_id: "",
    client_updated_at: "",
    device_id: "",
    enc_version: 0,
    key_version: 0,
    ciphertext: "",
  }));

  if (remModel.remaining > 0) {
    e.app.db().newQuery(
      "SELECT e.id, e.owner, e.task_id, e.client_updated_at, e.device_id, e.enc_version, e.key_version, e.ciphertext "
        + "FROM encrypted_tasks e "
        + "LEFT JOIN rotation_staging s "
        + "  ON s.owner = e.owner AND s.task_id = e.task_id AND s.key_version = {:newKv} "
        + "WHERE e.owner = {:owner} AND s.id IS NULL "
        + "ORDER BY e.task_id, e.id LIMIT {:limit}",
    ).bind({ owner: userId, newKv, limit: perPage }).all(items);
  }

  return e.json(200, {
    remaining: remModel.remaining,
    items,
  });
}

function rotationBatch(e, common, nowMs) {
  const userId = e.auth.id;
  const body = e.requestInfo().body;
  if (!body || typeof body !== "object") throw new BadRequestError("Rotation batch body is required.");
  common.assertBatchBudget(body.items);

  const callerDevice = typeof body.device_id === "string" ? body.device_id.slice(0, 100) : "";
  const forceTakeover = body.forceTakeover === true;
  const now = nowMs === undefined ? Date.now() : nowMs;
  let staged = 0;

  const tx = common.runTxWithJsonErrors(e, (txApp, fail) => {
    const vault = requireRotatingVault(txApp, userId, common, fail);
    common.checkLease(vault, "rotation_leased_until", "rotation_device_id", callerDevice, forceTakeover, now, fail);
    const newKv = vault.getInt("pending_key_version");
    const stagingCol = txApp.findCollectionByNameOrId("rotation_staging");

    for (const item of body.items) {
      if (!item || typeof item !== "object" || typeof item.task_id !== "string" || item.task_id.length < 1) {
        throw new BadRequestError("Invalid rotation item.");
      }
      if (typeof item.expected_version !== "string" || !item.expected_version) {
        throw new BadRequestError("expected_version is required for every rotation item.");
      }
      if (item.key_version !== newKv) {
        throw new BadRequestError("Rotation item key_version must match pending_key_version.");
      }
      common.assertCiphertext(item.ciphertext);

      const source = txApp.findFirstRecordByFilter(
        "encrypted_tasks",
        "owner = {:owner} && task_id = {:tid}",
        { owner: userId, tid: item.task_id },
      );
      if (source.getString("client_updated_at") !== item.expected_version) {
        fail(412, "Task changed during rotation; refresh and retry.", {
          code: "rotation_version_conflict",
        });
      }

      let existingStage = null;
      try {
        existingStage = txApp.findFirstRecordByFilter(
          "rotation_staging",
          "owner = {:owner} && task_id = {:tid}",
          { owner: userId, tid: item.task_id },
        );
      } catch {
        existingStage = null;
      }
      if (existingStage) {
        existingStage.set("key_version", newKv);
        existingStage.set("client_updated_at", item.expected_version);
        existingStage.set("ciphertext", item.ciphertext);
        txApp.save(existingStage);
      } else {
        const rec = new Record(stagingCol);
        rec.set("owner", userId);
        rec.set("task_id", item.task_id);
        rec.set("key_version", newKv);
        rec.set("client_updated_at", item.expected_version);
        rec.set("ciphertext", item.ciphertext);
        txApp.save(rec);
      }
      staged += 1;
    }

    if (callerDevice) vault.set("rotation_device_id", callerDevice);
    vault.set("rotation_leased_until", common.isoNow(now + common.LEASE_MS));
    txApp.save(vault);
  });
  if (tx.handled) return tx.response;

  return e.json(200, { staged });
}

function finalizeRotation(e, common, security, nowMs) {
  const userId = e.auth.id;
  const body = e.requestInfo().body;
  if (!body || typeof body !== "object") throw new BadRequestError("Rotation finalize body is required.");
  if (!Number.isInteger(body.expected_vault_version) || body.expected_vault_version < 1) {
    throw new BadRequestError("expected_vault_version is required.");
  }
  common.assertHex64(body.next_new_auth_hash, "next_new_auth_hash");
  const pbNow = common.pbSpaceNow(nowMs);
  let promoted = null;

  const tx = common.runTxWithJsonErrors(e, (txApp, fail) => {
    const vault = requireRotatingVault(txApp, userId, common, fail);
    if (vault.getInt("vault_version") !== body.expected_vault_version) {
      fail(412, "Vault version changed; refresh and retry.", { code: "vault_version_conflict" });
    }
    common.verifyProof(body.pending_auth_proof, vault.getString("pending_vault_auth_hash"), security, fail);

    const newKv = vault.getInt("pending_key_version");
    const missingRow = new DynamicModel({ missing: 0 });
    txApp.db().newQuery(
      "SELECT COUNT(*) AS missing FROM encrypted_tasks e "
        + "LEFT JOIN rotation_staging s "
        + "  ON s.owner = e.owner AND s.task_id = e.task_id "
        + "  AND s.client_updated_at = e.client_updated_at "
        + "  AND s.key_version = {:newKv} AND length(s.ciphertext) >= {:minLen} "
        + "WHERE e.owner = {:owner} AND s.id IS NULL",
    ).bind({ owner: userId, newKv, minLen: common.MIN_CIPHERTEXT_LEN }).one(missingRow);

    if (missingRow.missing > 0) {
      fail(409, "Key rotation incomplete; stage all encrypted tasks first.", {
        code: "rotation_incomplete",
        missing: missingRow.missing,
      });
    }

    common.runSecureDeletePragma(txApp);
    // Atomic swap using PocketBase space-separated UTC for `updated` cursor ordering.
    txApp.db().newQuery(
      "UPDATE encrypted_tasks "
        + "SET ciphertext = (SELECT s.ciphertext FROM rotation_staging s WHERE s.owner = encrypted_tasks.owner AND s.task_id = encrypted_tasks.task_id), "
        + "    key_version = {:newKv}, "
        + "    updated = {:pbNow} "
        + "WHERE owner = {:owner}",
    ).bind({ owner: userId, newKv, pbNow }).execute();
    txApp.db().newQuery("DELETE FROM rotation_staging WHERE owner = {:owner}").bind({ owner: userId }).execute();

    vault.set("key_version", newKv);
    vault.set("passphrase_version", vault.getInt("pending_passphrase_version"));
    vault.set("recovery_version", vault.getInt("pending_recovery_version"));
    vault.set("vault_version", vault.getInt("vault_version") + 1);
    vault.set("kdf", vault.getString("pending_kdf"));
    vault.set("kdf_params", vault.get("pending_kdf_params"));
    vault.set("kdf_salt", vault.getString("pending_kdf_salt"));
    vault.set("recovery_salt", vault.getString("pending_recovery_salt"));
    vault.set("vault_auth_salt", vault.getString("pending_vault_auth_salt"));
    vault.set("wrapped_dek_passphrase", vault.getString("pending_wrapped_dek_passphrase"));
    vault.set("wrapped_dek_recovery", vault.getString("pending_wrapped_dek_recovery"));
    vault.set("vault_auth_hash", body.next_new_auth_hash);
    clearPendingFields(vault);
    vault.set("state", "active");
    txApp.save(vault);
    promoted = vault;
  });
  if (tx.handled) return tx.response;

  common.bestEffortWalCheckpoint(e.app);
  return e.json(200, { vault: common.serializeVault(promoted) });
}

function abortRotation(e, common, security) {
  const userId = e.auth.id;
  const body = e.requestInfo().body;
  if (!body || typeof body !== "object") throw new BadRequestError("Rotation abort body is required.");
  if (!Number.isInteger(body.expected_vault_version) || body.expected_vault_version < 1) {
    throw new BadRequestError("expected_vault_version is required.");
  }
  common.assertHex64(body.next_auth_hash, "next_auth_hash");
  let restored = null;

  const tx = common.runTxWithJsonErrors(e, (txApp, fail) => {
    const vault = requireRotatingVault(txApp, userId, common, fail);
    if (vault.getInt("vault_version") !== body.expected_vault_version) {
      fail(412, "Vault version changed; refresh and retry.", { code: "vault_version_conflict" });
    }
    common.verifyProof(body.auth_proof, vault.getString("vault_auth_hash"), security, fail);

    common.runSecureDeletePragma(txApp);
    txApp.db().newQuery("DELETE FROM rotation_staging WHERE owner = {:owner}").bind({ owner: userId }).execute();
    clearPendingFields(vault);
    vault.set("state", "active");
    vault.set("vault_version", vault.getInt("vault_version") + 1);
    vault.set("vault_auth_hash", body.next_auth_hash);
    txApp.save(vault);
    restored = vault;
  });
  if (tx.handled) return tx.response;

  common.bestEffortWalCheckpoint(e.app);
  return e.json(200, { vault: common.serializeVault(restored) });
}

module.exports = {
  startRotation,
  rotationSource,
  rotationBatch,
  finalizeRotation,
  abortRotation,
};
