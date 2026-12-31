import { toast } from "sonner";
import { getSyncCoordinator } from "@/lib/sync/sync-coordinator";
import type { RotationProgress } from "@/lib/sync/e2ee/types";
import type { UnlockCredential } from "@/lib/sync/e2ee/vault-helpers";

export type ManageDialogKind = "passphrase" | "recovery" | "rotate" | "mcp-key" | "reset" | null;

export interface ManageActionInput {
	kind: Exclude<ManageDialogKind, null>;
	ownerId: string;
	credential: UnlockCredential;
	newPassphrase: string;
	confirmNew: string;
	resetConfirmText: string;
	keepLocalOnReset: boolean;
	revokeOthers: boolean;
	onProgress: (p: RotationProgress) => void;
	onRecoveryKeyCreated?: (key: string) => void;
}

export interface ManageActionOutcome {
	shouldClose: boolean;
	newRecoveryKey?: string;
}

function validateNewPassphrase(passphrase: string, confirm: string): void {
	if (passphrase.length < 12) throw new Error("Use at least 12 characters for the new passphrase.");
	if (passphrase !== confirm) throw new Error("New passphrases do not match.");
}

async function runPassphraseChange(input: ManageActionInput): Promise<ManageActionOutcome> {
	validateNewPassphrase(input.newPassphrase, input.confirmNew);
	const { changeVaultPassphrase } = await import("@/lib/sync/e2ee/vault-ops");
	await changeVaultPassphrase({
		ownerId: input.ownerId,
		credential: input.credential,
		newPassphrase: input.newPassphrase,
	});
	toast.success("Sync passphrase updated");
	return { shouldClose: true };
}

async function runRecoveryRegen(input: ManageActionInput): Promise<ManageActionOutcome> {
	const { regenerateVaultRecoveryKey } = await import("@/lib/sync/e2ee/vault-ops");
	const res = await regenerateVaultRecoveryKey({ ownerId: input.ownerId, credential: input.credential });
	toast.success("New recovery key generated");
	return { shouldClose: false, newRecoveryKey: res.recoveryKeyFormatted };
}

async function runKeyRotation(input: ManageActionInput): Promise<ManageActionOutcome> {
	validateNewPassphrase(input.newPassphrase, input.confirmNew);
	const { rotateVaultDek } = await import("@/lib/sync/e2ee/rotation-ops");
	const res = await rotateVaultDek({
		ownerId: input.ownerId,
		credential: input.credential,
		newPassphrase: input.newPassphrase,
		revokeOtherDevices: input.revokeOthers,
		onProgress: input.onProgress,
		onRecoveryKeyCreated: input.onRecoveryKeyCreated,
	});
	toast.success(`Encryption key rotated to v${res.vault.key_version}`);
	void getSyncCoordinator().requestSync("user");
	return { shouldClose: false, newRecoveryKey: res.newRecoveryKeyFormatted };
}

async function runMcpExport(input: ManageActionInput): Promise<ManageActionOutcome> {
	const { exportMcpKeyFileJson } = await import("@/lib/sync/e2ee/vault-ops");
	const json = await exportMcpKeyFileJson(input.ownerId, input.credential);
	await navigator.clipboard.writeText(json);
	toast.success("MCP encryption key JSON copied to clipboard");
	return { shouldClose: true };
}

async function runVaultReset(input: ManageActionInput): Promise<ManageActionOutcome> {
	if (input.resetConfirmText !== "RESET_VAULT") throw new Error('Type "RESET_VAULT" to confirm.');
	validateNewPassphrase(input.newPassphrase, input.confirmNew);
	const { resetEncryptedVault } = await import("@/lib/sync/e2ee/vault-ops");
	const res = await resetEncryptedVault({
		ownerId: input.ownerId,
		newPassphrase: input.newPassphrase,
		keepLocalTasks: input.keepLocalOnReset,
	});
	toast.success("Encrypted vault reset");
	void getSyncCoordinator().requestSync("user");
	return { shouldClose: false, newRecoveryKey: res.recoveryKeyFormatted };
}

export function executeManageVaultAction(input: ManageActionInput): Promise<ManageActionOutcome> {
	switch (input.kind) {
		case "passphrase":
			return runPassphraseChange(input);
		case "recovery":
			return runRecoveryRegen(input);
		case "rotate":
			return runKeyRotation(input);
		case "mcp-key":
			return runMcpExport(input);
		case "reset":
			return runVaultReset(input);
	}
}
