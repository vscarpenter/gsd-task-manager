"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { RotationProgress } from "@/lib/sync/e2ee/types";
import { CredentialFields, E2eeDialogShell, RecoveryKeyBox } from "./e2ee-dialog-shell";
import { executeManageVaultAction, type ManageDialogKind } from "./manage-actions";

export type { ManageDialogKind } from "./manage-actions";

interface E2eeManageDialogProps {
	kind: ManageDialogKind;
	ownerId: string;
	onClose: () => void;
}

function rotationLabel(progress: RotationProgress | null): string {
	if (!progress) return "Preparing encryption key rotation…";
	if (progress.phase === "starting") return "Starting key rotation…";
	if (progress.phase === "staging") return `Re-encrypting tasks (${progress.completed}/${progress.total})…`;
	if (progress.phase === "finalizing") return "Swapping active key version atomically…";
	if (progress.phase === "revoking") return "Signing out other devices…";
	return "Encryption key rotated";
}

function dialogTitle(kind: ManageDialogKind): string {
	if (kind === "passphrase") return "Change sync passphrase";
	if (kind === "recovery") return "Regenerate recovery key";
	if (kind === "rotate") return "Rotate encryption key";
	if (kind === "mcp-key") return "Export MCP encryption key";
	return "Reset encrypted vault";
}

interface NewPassphraseInputsProps {
	newPassphrase: string;
	confirmNew: string;
	busy: boolean;
	onNewChange: (v: string) => void;
	onConfirmChange: (v: string) => void;
}

function NewPassphraseInputs({ newPassphrase, confirmNew, busy, onNewChange, onConfirmChange }: NewPassphraseInputsProps) {
	return (
		<>
			<input
				type="password"
				value={newPassphrase}
				onChange={(e) => onNewChange(e.target.value)}
				disabled={busy}
				autoComplete="new-password"
				placeholder="New sync passphrase (12+ chars)"
				className="w-full rounded-md border border-card-border bg-background px-3 py-2 text-sm text-foreground"
			/>
			<input
				type="password"
				value={confirmNew}
				onChange={(e) => onConfirmChange(e.target.value)}
				disabled={busy}
				autoComplete="new-password"
				placeholder="Confirm new passphrase"
				className="w-full rounded-md border border-card-border bg-background px-3 py-2 text-sm text-foreground"
			/>
		</>
	);
}

interface ResetVaultInputsProps {
	keepLocal: boolean;
	confirmText: string;
	busy: boolean;
	onKeepLocalChange: (v: boolean) => void;
	onConfirmTextChange: (v: string) => void;
}

function ResetVaultInputs({ keepLocal, confirmText, busy, onKeepLocalChange, onConfirmTextChange }: ResetVaultInputsProps) {
	return (
		<div className="space-y-2.5">
			<p className="text-xs text-status-overdue-ink">
				Resetting erases all cloud encrypted tasks and creates a brand-new encryption vault. Requires a fresh sign-in within the last 5 minutes.
			</p>
			<label className="flex items-start gap-2 text-xs text-foreground cursor-pointer">
				<input
					type="checkbox"
					checked={keepLocal}
					onChange={(e) => onKeepLocalChange(e.target.checked)}
					disabled={busy}
					className="mt-0.5 rounded border-card-border"
				/>
				<span>Keep tasks currently on this device and upload them to the new vault</span>
			</label>
			<input
				type="text"
				value={confirmText}
				onChange={(e) => onConfirmTextChange(e.target.value)}
				disabled={busy}
				placeholder='Type "RESET_VAULT" to confirm'
				className="w-full rounded-md border border-card-border bg-background px-3 py-2 text-sm text-foreground"
			/>
		</div>
	);
}

interface ManageFormBodyProps {
	kind: Exclude<ManageDialogKind, null>;
	credMode: "passphrase" | "recovery";
	currentSecret: string;
	newPassphrase: string;
	confirmNew: string;
	resetConfirmText: string;
	keepLocalOnReset: boolean;
	revokeOthers: boolean;
	busy: boolean;
	error: string | null;
	progress: RotationProgress | null;
	onCredModeChange: (m: "passphrase" | "recovery") => void;
	onCurrentSecretChange: (v: string) => void;
	onNewPassphraseChange: (v: string) => void;
	onConfirmNewChange: (v: string) => void;
	onResetConfirmTextChange: (v: string) => void;
	onKeepLocalChange: (v: boolean) => void;
	onRevokeOthersChange: (v: boolean) => void;
	onCancel: () => void;
	onSubmit: () => void;
}

function RotateOptionCheckbox({
	checked,
	busy,
	onChange,
}: {
	checked: boolean;
	busy: boolean;
	onChange: (v: boolean) => void;
}) {
	return (
		<label className="flex items-start gap-2 text-xs text-foreground cursor-pointer">
			<input
				type="checkbox"
				checked={checked}
				onChange={(e) => onChange(e.target.checked)}
				disabled={busy}
				className="mt-0.5 rounded border-card-border"
			/>
			<span>Sign out other devices after rotating the encryption key (recommended)</span>
		</label>
	);
}

function ManageKindExtras(props: ManageFormBodyProps) {
	if (props.kind === "rotate") {
		return (
			<>
				<RotateOptionCheckbox checked={props.revokeOthers} busy={props.busy} onChange={props.onRevokeOthersChange} />
				{props.busy && <p className="text-xs text-accent">{rotationLabel(props.progress)}</p>}
			</>
		);
	}
	if (props.kind === "reset") {
		return (
			<ResetVaultInputs
				keepLocal={props.keepLocalOnReset} confirmText={props.resetConfirmText} busy={props.busy}
				onKeepLocalChange={props.onKeepLocalChange} onConfirmTextChange={props.onResetConfirmTextChange}
			/>
		);
	}
	return null;
}

function ManageFormBody(props: ManageFormBodyProps) {
	const needsNewPass = props.kind === "passphrase" || props.kind === "rotate" || props.kind === "reset";
	return (
		<div className="space-y-3">
			{props.kind !== "reset" && (
				<CredentialFields
					mode={props.credMode} onModeChange={props.onCredModeChange}
					value={props.currentSecret} onValueChange={props.onCurrentSecretChange} disabled={props.busy}
				/>
			)}
			{needsNewPass && (
				<NewPassphraseInputs
					newPassphrase={props.newPassphrase} confirmNew={props.confirmNew} busy={props.busy}
					onNewChange={props.onNewPassphraseChange} onConfirmChange={props.onConfirmNewChange}
				/>
			)}
			<ManageKindExtras {...props} />
			{props.error && <p className="text-xs text-status-overdue-ink">{props.error}</p>}
			<div className="flex justify-end gap-2 pt-1">
				<Button type="button" variant="subtle" onClick={props.onCancel} disabled={props.busy}>Cancel</Button>
				<Button type="button" variant={props.kind === "reset" ? "destructive" : "primary"} onClick={props.onSubmit} disabled={props.busy}>
					{props.busy ? "Working…" : "Confirm"}
				</Button>
			</div>
		</div>
	);
}

function useManageFormState(onClose: () => void) {
	const [credMode, setCredMode] = useState<"passphrase" | "recovery">("passphrase");
	const [currentSecret, setCurrentSecret] = useState("");
	const [newPassphrase, setNewPassphrase] = useState("");
	const [confirmNew, setConfirmNew] = useState("");
	const [resetConfirmText, setResetConfirmText] = useState("");
	const [keepLocalOnReset, setKeepLocalOnReset] = useState(true);
	const [revokeOthers, setRevokeOthers] = useState(true);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [progress, setProgress] = useState<RotationProgress | null>(null);
	const [newRecoveryKey, setNewRecoveryKey] = useState<string | null>(null);
	const [savedAck, setSavedAck] = useState(false);

	const closeAndReset = () => {
		setCurrentSecret("");
		setNewPassphrase("");
		setConfirmNew("");
		setResetConfirmText("");
		setError(null);
		setProgress(null);
		setNewRecoveryKey(null);
		setSavedAck(false);
		onClose();
	};
	return {
		credMode, setCredMode, currentSecret, setCurrentSecret, newPassphrase, setNewPassphrase,
		confirmNew, setConfirmNew, resetConfirmText, setResetConfirmText, keepLocalOnReset, setKeepLocalOnReset,
		revokeOthers, setRevokeOthers, busy, setBusy, error, setError, progress, setProgress,
		newRecoveryKey, setNewRecoveryKey, savedAck, setSavedAck, closeAndReset,
	};
}

function ManageDialogContent({
	kind,
	form,
	onSubmit,
}: {
	kind: ManageDialogKind;
	form: ReturnType<typeof useManageFormState>;
	onSubmit: () => void;
}) {
	if (form.newRecoveryKey) {
		return (
			<div className="space-y-4">
				{form.error && <p className="text-xs text-status-overdue-ink">{form.error} Save this Recovery Key before closing.</p>}
				<RecoveryKeyBox recoveryKey={form.newRecoveryKey} acknowledged={form.savedAck} onAcknowledgeChange={form.setSavedAck} />
				<Button type="button" onClick={form.closeAndReset} disabled={form.busy || !form.savedAck} className="w-full">Done</Button>
			</div>
		);
	}
	if (!kind) return null;
	return (
		<ManageFormBody
			kind={kind} credMode={form.credMode} currentSecret={form.currentSecret} newPassphrase={form.newPassphrase}
			confirmNew={form.confirmNew} resetConfirmText={form.resetConfirmText} keepLocalOnReset={form.keepLocalOnReset}
			revokeOthers={form.revokeOthers} busy={form.busy} error={form.error} progress={form.progress}
			onCredModeChange={form.setCredMode} onCurrentSecretChange={form.setCurrentSecret}
			onNewPassphraseChange={form.setNewPassphrase} onConfirmNewChange={form.setConfirmNew}
			onResetConfirmTextChange={form.setResetConfirmText} onKeepLocalChange={form.setKeepLocalOnReset}
			onRevokeOthersChange={form.setRevokeOthers} onCancel={form.closeAndReset} onSubmit={onSubmit}
		/>
	);
}

export function E2eeManageDialog({ kind, ownerId, onClose }: E2eeManageDialogProps) {
	const form = useManageFormState(onClose);

	const handleSubmit = async () => {
		if (!kind) return;
		form.setError(null);
		form.setBusy(true);
		const credential = form.credMode === "passphrase" ? { passphrase: form.currentSecret } : { recoveryKey: form.currentSecret };
		try {
			const outcome = await executeManageVaultAction({
				kind, ownerId, credential, newPassphrase: form.newPassphrase, confirmNew: form.confirmNew,
				resetConfirmText: form.resetConfirmText, keepLocalOnReset: form.keepLocalOnReset,
				revokeOthers: form.revokeOthers, onProgress: form.setProgress,
				onRecoveryKeyCreated: form.setNewRecoveryKey,
			});
			if (outcome.newRecoveryKey) form.setNewRecoveryKey(outcome.newRecoveryKey);
			form.setBusy(false);
			if (outcome.shouldClose) form.closeAndReset();
		} catch (err) {
			form.setError(err instanceof Error ? err.message : "Operation failed.");
			form.setBusy(false);
		}
	};

	const closeDialog = form.newRecoveryKey && !form.savedAck ? () => undefined : form.closeAndReset;
	return (
		<E2eeDialogShell open={kind !== null} title={form.newRecoveryKey ? "Save your new Recovery Key" : dialogTitle(kind)} onClose={closeDialog} busy={form.busy}>
			<ManageDialogContent kind={kind} form={form} onSubmit={() => void handleSubmit()} />
		</E2eeDialogShell>
	);
}
