"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { getSyncCoordinator } from "@/lib/sync/sync-coordinator";
import type { E2EEClientState } from "@/lib/sync/e2ee/types";
import { CredentialFields, E2eeDialogShell } from "./e2ee-dialog-shell";

async function executeUnlockOrResume(
	ownerId: string,
	e2eeState: E2EEClientState,
	mode: "passphrase" | "recovery",
	secret: string,
): Promise<void> {
	if (!secret.trim()) {
		throw new Error(mode === "passphrase" ? "Enter your sync passphrase." : "Enter your 56-character recovery key.");
	}
	const credential = mode === "passphrase" ? { passphrase: secret } : { recoveryKey: secret };
	if (e2eeState === "migrating") {
		const { resumePendingMigration } = await import("@/lib/sync/e2ee/migration-ops");
		await resumePendingMigration({ ownerId, credential });
		toast.success("Encryption migration completed");
	} else if (e2eeState === "rotating") {
		const { abortVaultRotation } = await import("@/lib/sync/e2ee/rotation-ops");
		await abortVaultRotation({ ownerId, credential });
		toast.success("Paused key rotation cancelled safely");
	} else {
		const { unlockVaultWithCredential } = await import("@/lib/sync/e2ee/vault-ops");
		const res = await unlockVaultWithCredential(ownerId, credential);
		toast.success(res.inMemoryOnly ? "Unlocked for this session (Private Browsing)" : "Encrypted sync unlocked");
	}
	void getSyncCoordinator().requestSync("user");
}

function unlockDialogTitle(state: E2EEClientState): string {
	if (state === "migrating") return "Resume encryption migration";
	if (state === "rotating") return "Cancel paused key rotation";
	return "Unlock encrypted sync";
}

function UnlockFormBody(props: {
	mode: "passphrase" | "recovery"; secret: string; busy: boolean; error: string | null;
	onMode: (m: "passphrase" | "recovery") => void; onSecret: (v: string) => void;
	onCancel: () => void; onSubmit: () => void;
}) {
	return (
		<div className="space-y-3">
			<CredentialFields mode={props.mode} onModeChange={props.onMode} value={props.secret} onValueChange={props.onSecret} disabled={props.busy} />
			<p className="text-xs text-foreground-muted">
				Forgot your passphrase? Use your Recovery Key here, or reset your passphrase from an already-unlocked iOS, macOS, Android, or system-installed Linux device.
			</p>
			{props.error && <p className="text-xs text-status-overdue-ink">{props.error}</p>}
			<div className="flex justify-end gap-2 pt-1">
				<Button type="button" variant="subtle" onClick={props.onCancel} disabled={props.busy}>Cancel</Button>
				<Button type="button" onClick={props.onSubmit} disabled={props.busy}>{props.busy ? "Verifying…" : "Continue"}</Button>
			</div>
		</div>
	);
}

export function E2eeUnlockDialog({
	open, ownerId, e2eeState, onClose,
}: { open: boolean; ownerId: string; e2eeState: E2EEClientState; onClose: () => void }) {
	const [mode, setMode] = useState<"passphrase" | "recovery">("passphrase");
	const [secret, setSecret] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const resetAndClose = () => {
		setSecret("");
		setError(null);
		onClose();
	};

	const handleSubmit = async () => {
		setError(null);
		setBusy(true);
		try {
			await executeUnlockOrResume(ownerId, e2eeState, mode, secret);
			setBusy(false);
			resetAndClose();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not unlock vault.");
			setBusy(false);
		}
	};

	return (
		<E2eeDialogShell open={open} title={unlockDialogTitle(e2eeState)} subtitle="Your tasks stay safely stored on this device while sync is locked." onClose={resetAndClose} busy={busy}>
			<UnlockFormBody mode={mode} secret={secret} busy={busy} error={error} onMode={setMode} onSecret={setSecret} onCancel={resetAndClose} onSubmit={() => void handleSubmit()} />
		</E2eeDialogShell>
	);
}
