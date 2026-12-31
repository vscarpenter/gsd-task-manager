"use client";

import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { KeyRoundIcon, LockIcon, ShieldAlertIcon, ShieldCheckIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { getPocketBase } from "@/lib/sync/pocketbase-client";
import {
	getRuntimeE2eeSnapshot,
	subscribeRuntimeE2eeSnapshot,
} from "@/lib/sync/e2ee-runtime";
import { getSyncCoordinator } from "@/lib/sync/sync-coordinator";
import type { ManageDialogKind } from "./e2ee-manage-dialogs";

const E2eeEnableDialog = lazy(() =>
	import("./e2ee-enable-dialog").then((m) => ({ default: m.E2eeEnableDialog })),
);
const E2eeUnlockDialog = lazy(() =>
	import("./e2ee-unlock-dialog").then((m) => ({ default: m.E2eeUnlockDialog })),
);
const E2eeManageDialog = lazy(() =>
	import("./e2ee-manage-dialogs").then((m) => ({ default: m.E2eeManageDialog })),
);

function useE2eeVaultStatus(ownerId: string | null) {
	const snapshot = useSyncExternalStore(
		subscribeRuntimeE2eeSnapshot,
		getRuntimeE2eeSnapshot,
		getRuntimeE2eeSnapshot,
	);
	useEffect(() => {
		if (!ownerId) return;
		void import("@/lib/sync/e2ee/state")
			.then(({ evaluateVaultState }) => evaluateVaultState(ownerId))
			.catch(() => undefined);
	}, [ownerId]);
	return snapshot;
}

function readOwnerId(): string | null {
	const store = getPocketBase()?.authStore;
	const id = store?.record?.id;
	return store?.isValid && typeof id === "string" && id.length > 0 ? id : null;
}

async function runDeferAction(ownerId: string): Promise<void> {
	const { deferE2eeEnrollment } = await import("@/lib/sync/e2ee/vault-api");
	const { evaluateVaultState } = await import("@/lib/sync/e2ee/state");
	await deferE2eeEnrollment();
	await evaluateVaultState(ownerId);
	toast.success("Continuing without end-to-end encryption for now");
}

async function runAbortMigrationAction(ownerId: string): Promise<void> {
	const { abortPendingMigration } = await import("@/lib/sync/e2ee/migration-ops");
	await abortPendingMigration(ownerId);
	toast.success("Encryption migration cancelled");
}

async function runVaultChangedAction(ownerId: string, keepLocalTasks: boolean): Promise<void> {
	const { acknowledgeVaultChanged } = await import("@/lib/sync/e2ee/vault-ops");
	await acknowledgeVaultChanged({ ownerId, keepLocalTasks });
}

function E2eeDialogs(props: {
	ownerId: string;
	e2eeState: ReturnType<typeof getRuntimeE2eeSnapshot>["state"];
	enableOpen: boolean;
	unlockOpen: boolean;
	manageKind: ManageDialogKind;
	onCloseEnable: () => void;
	onCloseUnlock: () => void;
	onCloseManage: () => void;
}) {
	return (
		<Suspense fallback={null}>
			{props.enableOpen && <E2eeEnableDialog open={props.enableOpen} ownerId={props.ownerId} onClose={props.onCloseEnable} />}
			{props.unlockOpen && (
				<E2eeUnlockDialog
					open={props.unlockOpen} ownerId={props.ownerId} e2eeState={props.e2eeState}
					onClose={() => { props.onCloseUnlock(); void getSyncCoordinator().requestSync("user"); }}
				/>
			)}
			{props.manageKind && <E2eeManageDialog kind={props.manageKind} ownerId={props.ownerId} onClose={props.onCloseManage} />}
		</Suspense>
	);
}

export function SyncE2eeSection() {
	const ownerId = readOwnerId();
	const snapshot = useE2eeVaultStatus(ownerId);
	const [enableOpen, setEnableOpen] = useState(false);
	const [unlockOpen, setUnlockOpen] = useState(false);
	const [manageKind, setManageKind] = useState<ManageDialogKind>(null);
	const [busy, setBusy] = useState(false);

	if (!ownerId || (snapshot.state === "plaintext" && !snapshot.enrollEnabled)) return null;

	const runGuarded = async (task: () => Promise<void>, failMsg: string, openUnlockAfter = false) => {
		setBusy(true);
		try {
			await task();
			setBusy(false);
			if (openUnlockAfter) setUnlockOpen(true);
		} catch {
			toast.error(failMsg);
			setBusy(false);
		}
	};

	return (
		<div className="px-4 py-3.5 border-t border-card-border">
			<div className="rounded-lg border border-card-border bg-background-muted/35 p-4 space-y-3">
				<E2eeSectionBody
					state={snapshot.state} keyVersion={snapshot.keyVersion} inMemoryOnly={snapshot.inMemoryOnly} busy={busy}
					onOpenEnable={() => setEnableOpen(true)} onOpenUnlock={() => setUnlockOpen(true)} onOpenManage={setManageKind}
					onDefer={() => void runGuarded(() => runDeferAction(ownerId), "Could not update encryption preference")}
					onAbortMigration={() => void runGuarded(() => runAbortMigrationAction(ownerId), "Could not cancel migration")}
					onVaultChangedChoice={(keep) => void runGuarded(() => runVaultChangedAction(ownerId, keep), "Could not prepare new vault", true)}
				/>
			</div>
			<E2eeDialogs
				ownerId={ownerId} e2eeState={snapshot.state} enableOpen={enableOpen} unlockOpen={unlockOpen} manageKind={manageKind}
				onCloseEnable={() => setEnableOpen(false)} onCloseUnlock={() => setUnlockOpen(false)} onCloseManage={() => setManageKind(null)}
			/>
		</div>
	);
}

interface BodyProps {
	state: ReturnType<typeof getRuntimeE2eeSnapshot>["state"];
	keyVersion: number | null;
	inMemoryOnly: boolean;
	busy: boolean;
	onOpenEnable: () => void;
	onOpenUnlock: () => void;
	onOpenManage: (kind: ManageDialogKind) => void;
	onDefer: () => void;
	onAbortMigration: () => void;
	onVaultChangedChoice: (keepLocalTasks: boolean) => void;
}

function E2eeSectionBody(props: BodyProps) {
	if (props.state === "active") {
		return <ActiveVaultCard {...props} />;
	}
	if (props.state === "plaintext" || props.state === "new_e2ee_default" || props.state === "e2ee_required") {
		return <OptInVaultCard {...props} />;
	}
	if (props.state === "vault_missing" || props.state === "vault_rollback") {
		return <VaultSecurityAlarmCard state={props.state} />;
	}
	if (props.state === "vault_changed") {
		return <VaultChangedCard busy={props.busy} onChoice={props.onVaultChangedChoice} />;
	}
	return <LockedOrPausedCard {...props} />;
}

function OptInVaultCard({ state, busy, onOpenEnable, onDefer }: BodyProps) {
	return (
		<div className="space-y-2.5">
			<div className="flex items-center gap-2">
				<LockIcon className="h-4 w-4 text-accent" aria-hidden="true" />
				<p className="text-sm font-semibold text-foreground">End-to-end encryption</p>
			</div>
			<p className="text-xs text-foreground-muted">
				{state === "e2ee_required"
					? "This server requires client-side end-to-end encryption before syncing tasks."
					: "Encrypt your synced task titles, notes, subtasks, tags, and time logs on your device so the sync server never reads them."}
			</p>
			<div className="flex flex-wrap gap-2">
				<Button type="button" onClick={onOpenEnable} disabled={busy}>
					{state === "plaintext" ? "Enable encryption…" : "Set up encryption…"}
				</Button>
				{state === "new_e2ee_default" && (
					<Button type="button" variant="subtle" onClick={onDefer} disabled={busy}>
						Not now
					</Button>
				)}
			</div>
		</div>
	);
}

function ActiveVaultCard({ keyVersion, inMemoryOnly, onOpenManage }: BodyProps) {
	return (
		<div className="space-y-3">
			<div className="flex items-center justify-between gap-2">
				<div className="flex items-center gap-2">
					<ShieldCheckIcon className="h-4 w-4 text-status-success" aria-hidden="true" />
					<p className="text-sm font-semibold text-foreground">End-to-end encryption active</p>
				</div>
				{keyVersion && (
					<span className="rounded bg-background-muted px-2 py-0.5 text-xs text-foreground-muted">
						Key v{keyVersion}
					</span>
				)}
			</div>
			{inMemoryOnly && (
				<p className="text-xs text-status-blocked-ink">
					Private browsing detected: your key is kept in memory only and you will need to unlock again after closing this tab.
				</p>
			)}
			<div className="flex flex-wrap gap-2">
				<Button type="button" variant="subtle" onClick={() => onOpenManage("passphrase")}>
					Change passphrase…
				</Button>
				<Button type="button" variant="subtle" onClick={() => onOpenManage("recovery")}>
					New recovery key…
				</Button>
				<Button type="button" variant="subtle" onClick={() => onOpenManage("rotate")}>
					<KeyRoundIcon className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
					Rotate key…
				</Button>
				<Button type="button" variant="subtle" onClick={() => onOpenManage("mcp-key")}>
					Copy MCP key…
				</Button>
				<Button type="button" variant="destructive" onClick={() => onOpenManage("reset")}>
					Reset vault…
				</Button>
			</div>
		</div>
	);
}

function LockedOrPausedCard({ state, busy, onOpenUnlock, onOpenManage, onAbortMigration }: BodyProps) {
	const heading = state === "migrating"
		? "Encryption migration paused"
		: (state === "rotating" ? "Key rotation in progress" : "Encrypted sync locked");
	return (
		<div className="space-y-2.5">
			<div className="flex items-center gap-2">
				<LockIcon className="h-4 w-4 text-status-blocked" aria-hidden="true" />
				<p className="text-sm font-semibold text-foreground">{heading}</p>
			</div>
			<p className="text-xs text-foreground-muted">
				Sync is paused safely and your local edits are preserved until you unlock or finish this step.
			</p>
			<div className="flex flex-wrap gap-2">
				<Button type="button" onClick={onOpenUnlock} disabled={busy}>
					{state === "migrating" ? "Resume migration…" : (state === "rotating" ? "Cancel rotation…" : "Unlock sync…")}
				</Button>
				{state === "migrating" && (
					<Button type="button" variant="subtle" onClick={onAbortMigration} disabled={busy}>
						Cancel migration
					</Button>
				)}
				{state === "locked" && (
					<Button type="button" variant="destructive" onClick={() => onOpenManage("reset")} disabled={busy}>
						Reset vault…
					</Button>
				)}
			</div>
		</div>
	);
}

function VaultSecurityAlarmCard({ state }: { state: "vault_missing" | "vault_rollback" }) {
	return (
		<div className="space-y-1.5">
			<div className="flex items-center gap-2">
				<ShieldAlertIcon className="h-4 w-4 text-status-overdue" aria-hidden="true" />
				<p className="text-sm font-semibold text-status-overdue-ink">
					{state === "vault_missing" ? "Encryption vault missing on server" : "Encryption vault rollback detected"}
				</p>
			</div>
			<p className="text-xs text-foreground-muted">
				Sync has been paused to protect your tasks from downgrade or rollback. Verify your server state before resuming sync.
			</p>
		</div>
	);
}

function VaultChangedCard({ busy, onChoice }: { busy: boolean; onChoice: (keepLocal: boolean) => void }) {
	return (
		<div className="space-y-2.5">
			<div className="flex items-center gap-2">
				<ShieldAlertIcon className="h-4 w-4 text-status-blocked" aria-hidden="true" />
				<p className="text-sm font-semibold text-foreground">Encryption vault was reset on another device</p>
			</div>
			<p className="text-xs text-foreground-muted">
				Choose how to handle the tasks currently stored on this device before unlocking the new vault.
			</p>
			<div className="flex flex-wrap gap-2">
				<Button type="button" onClick={() => onChoice(true)} disabled={busy}>
					Upload local tasks to new vault
				</Button>
				<Button type="button" variant="subtle" onClick={() => onChoice(false)} disabled={busy}>
					Start fresh from new vault
				</Button>
			</div>
		</div>
	);
}
