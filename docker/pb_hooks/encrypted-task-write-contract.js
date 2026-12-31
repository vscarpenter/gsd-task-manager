// docker/pb_hooks/encrypted-task-write-contract.js
// Atomic CAS writes for encrypted_tasks (mirroring ADR 0021 task-write-contract.js).
"use strict";

const MUTABLE_ENCRYPTED_FIELDS = [
  "owner",
  "task_id",
  "client_updated_at",
  "device_id",
  "enc_version",
  "key_version",
  "ciphertext",
];

function checkedEncryptedPatch(data, record, vault, common, fail) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new BadRequestError("An encrypted task patch is required.");
  }
  for (const field of Object.keys(data)) {
    if (MUTABLE_ENCRYPTED_FIELDS.indexOf(field) === -1) {
      throw new BadRequestError("Unknown encrypted task field.");
    }
  }
  if (
    (data.owner !== undefined && data.owner !== record.getString("owner"))
    || (data.task_id !== undefined && data.task_id !== record.getString("task_id"))
  ) {
    throw new BadRequestError("Task identity is immutable.");
  }
  common.assertValidTimestamp(data.client_updated_at, "client_updated_at");
  if (data.client_updated_at === record.getString("client_updated_at")) {
    throw new BadRequestError("An update must change the task version.");
  }
  if (data.enc_version !== 1) {
    throw new BadRequestError("enc_version must be 1.");
  }
  if (data.key_version !== vault.getInt("key_version")) {
    fail(409, "Key version does not match active vault.", { code: "key_version_mismatch" });
  }
  common.assertCiphertext(data.ciphertext);
  return data;
}

function conditionalEncryptedWrite(e, operation, common) {
  const body = e.requestInfo().body;
  if (!body || typeof body.expected_version !== "string" || body.expected_version.length > 64) {
    throw new BadRequestError("An expected task version is required.");
  }
  const userId = e.auth.id;
  const tx = common.runTxWithJsonErrors(e, (txApp, fail) => {
    const vault = common.findUserVault(txApp, userId);
    if (!vault || vault.getString("state") !== "active") {
      fail(409, "Vault is not active for task writes.", { code: "vault_not_active" });
    }
    const record = txApp.findRecordById("encrypted_tasks", e.request.pathValue("id"));
    if (record.getString("owner") !== userId) throw new NotFoundError();
    if (record.getString("client_updated_at") !== body.expected_version) {
      throw new ApiError(412, "Task changed; refresh and retry.");
    }
    if (operation === "delete") {
      common.runSecureDeletePragma(txApp);
      txApp.delete(record);
    } else {
      record.load(checkedEncryptedPatch(body.data, record, vault, common, fail));
      txApp.save(record);
    }
  });
  if (tx.handled) return tx.response;
  return e.noContent(204);
}

function eraseAllEncryptedTasks(e, common) {
  const userId = e.auth.id;
  const tx = common.runTxWithJsonErrors(e, (txApp, fail) => {
    const vault = common.findUserVault(txApp, userId);
    if (!vault || vault.getString("state") !== "active") {
      fail(409, "Vault must be active to erase encrypted tasks.", { code: "vault_not_active" });
    }
    common.runSecureDeletePragma(txApp);
    txApp.db().newQuery("DELETE FROM encrypted_tasks WHERE owner = {:owner}").bind({ owner: userId }).execute();
  });
  if (tx.handled) return tx.response;
  common.bestEffortWalCheckpoint(e.app);
  return e.noContent(204);
}

function validateEncryptedCreateRequest(app, userId, common) {
  const vault = common.findUserVault(app, userId);
  if (!vault || vault.getString("state") !== "active") {
    return false;
  }
  return true;
}

function validateEncryptedCreate(txApp, record, common) {
  const owner = record.getString("owner");
  txApp.findRecordById("users", owner);
  const vault = common.findUserVault(txApp, owner);
  const state = vault ? vault.getString("state") : "";
  if (!vault || (state !== "active" && state !== "migrating")) {
    throw new ApiError(409, "Vault is not active for encrypted task creation.");
  }
  if (record.getInt("enc_version") !== 1) {
    throw new BadRequestError("enc_version must be 1.");
  }
  if (record.getInt("key_version") !== vault.getInt("key_version")) {
    throw new ApiError(409, "Key version does not match active vault.");
  }
  common.assertValidTimestamp(record.getString("client_updated_at"), "client_updated_at");
  common.assertCiphertext(record.getString("ciphertext"));
}

module.exports = {
  MUTABLE_ENCRYPTED_FIELDS,
  conditionalEncryptedWrite,
  eraseAllEncryptedTasks,
  validateEncryptedCreateRequest,
  validateEncryptedCreate,
};
