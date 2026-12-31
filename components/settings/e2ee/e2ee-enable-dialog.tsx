"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { getSyncCoordinator } from "@/lib/sync/sync-coordinator";
import type { MigrationProgress } from "@/lib/sync/e2ee/types";
import { E2eeDialogShell, RecoveryKeyBox } from "./e2ee-dialog-shell";

const MIN_PASSPHRASE_LENGTH = 12;

function progressLabel(progress: MigrationProgress | null): string {
	if (!progress) return "Preparing encryption vault…";
	if (progress.phase === "creating_vault") return "Creating encrypted vault…";
	if (progress.phase === "uploading") {
		return progress.total > 0
			? `Encrypting and uploading tasks (${progress.completed}/${progress.total})…`
			: "Encrypting tasks…";
	}
	if (progress.phase === "finalizing") return "Finalizing encryption and wiping plaintext copies…";
	return "Encryption active";
}

async function runEnableMigration(
	ownerId: string,
	passphrase: string,
	confirmPassphrase: string,
	onProgress: (p: MigrationProgress) => void,
	onRecoveryKeyCreated: (key: string) => void,
): Promise<string> {
	if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
		throw new Error(`Use at least ${MIN_PASSPHRASE_LENGTH} characters for your sync passphrase.`);
	}
	if (passphrase !== confirmPassphrase) throw new Error("Passphrases do not match.");
	const { enableE2eeAndMigrate } = await import("@/lib/sync/e2ee/migration-ops");
	const res = await enableE2eeAndMigrate({ ownerId, passphrase, onProgress, onRecoveryKeyCreated });
	toast.success(
		res.migratedCount > 0
			? `End-to-end encryption enabled (${res.migratedCount} tasks encrypted)`
			: "End-to-end encryption enabled",
	);
	void getSyncCoordinator().requestSync("user");
	return res.recoveryKeyFormatted;
}

function EnableFormFields(props: {
	passphrase: string; confirm: string; busy: boolean; error: string | null; progress: MigrationProgress | null;
	onPassphrase: (v: string) => void; onConfirm: (v: string) => void; onCancel: () => void; onSubmit: () => void;
}) {
	const inputCls = "w-full rounded-md border border-card-border bg-background px-3 py-2 text-sm text-foreground";
	return (
		<div className="space-y-3">
			<p className="text-xs text-foreground-muted">
				Choose a strong sync passphrase (12+ characters). You will enter it once per device.
			</p>
			<input type="password" value={props.passphrase} onChange={(e) => props.onPassphrase(e.target.value)} disabled={props.busy} autoComplete="new-password" placeholder="New sync passphrase (12+ chars)" className={inputCls} />
			<input type="password" value={props.confirm} onChange={(e) => props.onConfirm(e.target.value)} disabled={props.busy} autoComplete="new-password" placeholder="Confirm sync passphrase" className={inputCls} />
			{props.busy && <p className="text-xs text-accent">{progressLabel(props.progress)}</p>}
			{props.error && <p className="text-xs text-status-overdue-ink">{props.error}</p>}
			<div className="flex justify-end gap-2 pt-1">
				<Button type="button" variant="subtle" onClick={props.onCancel} disabled={props.busy}>Cancel</Button>
				<Button type="button" onClick={props.onSubmit} disabled={props.busy}>{props.busy ? "Encrypting…" : "Enable encryption"}</Button>
			</div>
		</div>
	);
}

function useEnableState(onClose: () => void) {
	const [passphrase, setPassphrase] = useState("");
	const [confirm, setConfirm] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [progress, setProgress] = useState<MigrationProgress | null>(null);
	const [recoveryKey, setRecoveryKey] = useState<string | null>(null);
	const [savedAck, setSavedAck] = useState(false);

	const resetAndClose = () => {
		setPassphrase("");
		setConfirm("");
		setError(null);
		setProgress(null);
		setRecoveryKey(null);
		setSavedAck(false);
		onClose();
	};
	return { passphrase, setPassphrase, confirm, setConfirm, busy, setBusy, error, setError, progress, setProgress, recoveryKey, setRecoveryKey, savedAck, setSavedAck, resetAndClose };
}

function EnableRecoveryKeyStep(props: {
	recoveryKey: string; busy: boolean; error: string | null; progress: MigrationProgress | null;
	savedAck: boolean; onAcknowledgeChange: (v: boolean) => void; onDone: () => void;
}) {
	return (
		<div className="space-y-4">
			{props.busy && <p className="text-xs text-accent">{progressLabel(props.progress)}</p>}
			{props.error && (
				<p className="text-xs text-status-overdue-ink">
					{props.error} Save this Recovery Key first, then resume migration in Settings.
				</p>
			)}
			<RecoveryKeyBox recoveryKey={props.recoveryKey} acknowledged={props.savedAck} onAcknowledgeChange={props.onAcknowledgeChange} />
			<Button type="button" onClick={props.onDone} disabled={props.busy || !props.savedAck} className="w-full">Done</Button>
		</div>
	);
}

export function E2eeEnableDialog({ open, ownerId, onClose }: { open: boolean; ownerId: string; onClose: () => void }) {
	const s = useEnableState(onClose);

	const handleSubmit = async () => {
		s.setError(null);
		s.setBusy(true);
		try {
			const key = await runEnableMigration(
				ownerId, s.passphrase, s.confirm, s.setProgress, s.setRecoveryKey,
			);
			s.setRecoveryKey(key);
			s.setBusy(false);
		} catch (err) {
			s.setError(err instanceof Error ? err.message : "Failed to enable encryption.");
			s.setBusy(false);
		}
	};

	return (
		<E2eeDialogShell
			open={open}
			title={s.recoveryKey ? "Save your Recovery Key" : "Enable end-to-end encryption"}
			subtitle={s.recoveryKey ? "Store this key safely before closing." : "Your tasks are encrypted on this device before syncing."}
			onClose={s.recoveryKey && !s.savedAck ? () => undefined : s.resetAndClose}
			busy={s.busy}
		>
			{s.recoveryKey ? (
				<EnableRecoveryKeyStep
					recoveryKey={s.recoveryKey} busy={s.busy} error={s.error} progress={s.progress}
					savedAck={s.savedAck} onAcknowledgeChange={s.setSavedAck} onDone={s.resetAndClose}
				/>
			) : (
				<EnableFormFields
					passphrase={s.passphrase} confirm={s.confirm} busy={s.busy} error={s.error} progress={s.progress}
					onPassphrase={s.setPassphrase} onConfirm={s.setConfirm} onCancel={s.resetAndClose}
					onSubmit={() => void handleSubmit()}
				/>
			)}
		</E2eeDialogShell>
	);
}
