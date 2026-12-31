"use client";

import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { CopyIcon, DownloadIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

interface E2eeDialogShellProps {
	open: boolean;
	title: string;
	subtitle?: string;
	onClose: () => void;
	busy?: boolean;
	children: ReactNode;
}

export function E2eeDialogShell({ open, title, subtitle, onClose, busy = false, children }: E2eeDialogShellProps) {
	if (!open || typeof document === "undefined") return null;
	const closeIfIdle = () => {
		if (!busy) onClose();
	};
	return createPortal(
		<div
			className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--backdrop)] p-4 backdrop-blur-sm"
			onClick={closeIfIdle}
			role="presentation"
		>
			<div
				role="dialog"
				aria-modal="true"
				aria-label={title}
				className="w-full max-w-md rounded-lg border border-card-border bg-card p-6 shadow-[var(--shadow-lg)] space-y-4"
				onClick={(e) => e.stopPropagation()}
				onKeyDown={(e) => {
					if (e.key === "Escape" && !busy) onClose();
				}}
			>
				<DialogTitleRow title={title} subtitle={subtitle} busy={busy} onClose={onClose} />
				{children}
			</div>
		</div>,
		document.body,
	);
}

function DialogTitleRow({ title, subtitle, busy, onClose }: { title: string; subtitle?: string; busy: boolean; onClose: () => void }) {
	return (
		<div className="flex items-start justify-between gap-3">
			<div>
				<h3 className="text-base font-semibold text-foreground">{title}</h3>
				{subtitle && <p className="text-xs text-foreground-muted mt-0.5">{subtitle}</p>}
			</div>
			<button
				type="button"
				onClick={onClose}
				disabled={busy}
				aria-label="Close"
				className="rounded-md p-1 text-foreground-muted hover:bg-background-muted hover:text-foreground disabled:opacity-50"
			>
				<XIcon className="h-4 w-4" aria-hidden="true" />
			</button>
		</div>
	);
}

function downloadRecoveryFile(recoveryKey: string): void {
	const blob = new Blob([`GSD Task Manager Recovery Key\n\n${recoveryKey}\n`], { type: "text/plain;charset=utf-8" });
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement("a");
	anchor.href = url;
	anchor.download = "gsd-recovery-key.txt";
	anchor.click();
	URL.revokeObjectURL(url);
}

async function copyRecoveryKey(recoveryKey: string): Promise<void> {
	try {
		await navigator.clipboard.writeText(recoveryKey);
		toast.success("Recovery key copied");
	} catch {
		toast.error("Could not copy recovery key");
	}
}

export function RecoveryKeyBox({
	recoveryKey,
	acknowledged,
	onAcknowledgeChange,
}: {
	recoveryKey: string;
	acknowledged: boolean;
	onAcknowledgeChange: (checked: boolean) => void;
}) {
	return (
		<div className="space-y-3">
			<div className="rounded-md border border-card-border bg-background-muted/60 p-3 font-mono text-xs break-all select-all text-foreground">
				{recoveryKey}
			</div>
			<div className="flex gap-2">
				<Button type="button" variant="subtle" onClick={() => void copyRecoveryKey(recoveryKey)} className="flex-1">
					<CopyIcon className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
					Copy key
				</Button>
				<Button type="button" variant="subtle" onClick={() => downloadRecoveryFile(recoveryKey)} className="flex-1">
					<DownloadIcon className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
					Save .txt
				</Button>
			</div>
			<label className="flex items-start gap-2 text-xs text-foreground cursor-pointer">
				<input
					type="checkbox"
					checked={acknowledged}
					onChange={(e) => onAcknowledgeChange(e.target.checked)}
					className="mt-0.5 rounded border-card-border"
				/>
				<span>
					I have saved this 56-character Recovery Key in a safe place. GSD cannot recover my passphrase without it.
				</span>
			</label>
		</div>
	);
}

function CredentialModeToggle({
	mode,
	disabled,
	onSelect,
}: {
	mode: "passphrase" | "recovery";
	disabled: boolean;
	onSelect: (next: "passphrase" | "recovery") => void;
}) {
	const btnClass = (active: boolean) =>
		`rounded-md px-2.5 py-1 font-medium ${active ? "bg-accent text-on-accent" : "bg-background-muted text-foreground-muted"}`;
	return (
		<div className="flex gap-2 text-xs">
			<button type="button" onClick={() => onSelect("passphrase")} disabled={disabled} className={btnClass(mode === "passphrase")}>
				Sync passphrase
			</button>
			<button type="button" onClick={() => onSelect("recovery")} disabled={disabled} className={btnClass(mode === "recovery")}>
				Recovery key
			</button>
		</div>
	);
}

export function CredentialFields({
	mode,
	onModeChange,
	value,
	onValueChange,
	disabled = false,
}: {
	mode: "passphrase" | "recovery";
	onModeChange: (mode: "passphrase" | "recovery") => void;
	value: string;
	onValueChange: (value: string) => void;
	disabled?: boolean;
}) {
	return (
		<div className="space-y-2.5">
			<CredentialModeToggle
				mode={mode}
				disabled={disabled}
				onSelect={(next) => { onModeChange(next); onValueChange(""); }}
			/>
			<input
				type={mode === "passphrase" ? "password" : "text"}
				value={value}
				onChange={(e) => onValueChange(e.target.value)}
				disabled={disabled}
				autoComplete={mode === "passphrase" ? "current-password" : "off"}
				placeholder={mode === "passphrase" ? "Enter your sync passphrase" : "GSD1-XXXX-XXXX-..."}
				className="w-full rounded-md border border-card-border bg-background px-3 py-2 text-sm text-foreground"
			/>
		</div>
	);
}
