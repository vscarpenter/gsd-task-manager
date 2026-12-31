import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { SyncE2eeSection } from "@/components/settings/e2ee/sync-e2ee-section";
import { clearRuntimeE2eeSession, updateRuntimeE2eeSnapshot } from "@/lib/sync/e2ee-runtime";

vi.mock("@/lib/sync/pocketbase-client", () => ({
	getPocketBase: () => ({ authStore: { isValid: true, record: { id: "user_ui_1" } } }),
}));

vi.mock("@/lib/sync/e2ee/state", () => ({
	evaluateVaultState: vi.fn().mockResolvedValue(undefined),
}));

describe("SyncE2eeSection", () => {
	beforeEach(() => {
		clearRuntimeE2eeSession();
	});

	it("stays hidden for plaintext users when enrollment is disabled", () => {
		const { container } = render(<SyncE2eeSection />);
		expect(container.firstChild).toBeNull();
	});

	it("renders opt-in enable button when enrollment is enabled", () => {
		updateRuntimeE2eeSnapshot({
			state: "plaintext",
			ownerId: "user_ui_1",
			accountMode: "legacy_opt_in",
			enrollEnabled: true,
			vault: null,
			pin: null,
			keyVersion: null,
			inMemoryOnly: false,
		});
		render(<SyncE2eeSection />);
		expect(screen.getByText("End-to-end encryption")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Enable encryption…" })).toBeInTheDocument();
	});

	it("renders active management actions including DEK rotation and MCP key export", () => {
		updateRuntimeE2eeSnapshot({
			state: "active",
			ownerId: "user_ui_1",
			accountMode: "e2ee",
			enrollEnabled: true,
			vault: null,
			pin: null,
			keyVersion: 2,
			inMemoryOnly: true,
		});
		render(<SyncE2eeSection />);
		expect(screen.getByText("End-to-end encryption active")).toBeInTheDocument();
		expect(screen.getByText("Key v2")).toBeInTheDocument();
		expect(screen.getByText(/Private browsing detected/i)).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Change passphrase…" })).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "New recovery key…" })).toBeInTheDocument();
		expect(screen.getByRole("button", { name: /Rotate key…/i })).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Copy MCP key…" })).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Reset vault…" })).toBeInTheDocument();
	});

	it("renders locked, vault_changed, and vault_missing security states cleanly", () => {
		updateRuntimeE2eeSnapshot({
			state: "locked",
			ownerId: "user_ui_1",
			accountMode: "e2ee",
			enrollEnabled: true,
			vault: null,
			pin: null,
			keyVersion: null,
			inMemoryOnly: false,
		});
		const { rerender } = render(<SyncE2eeSection />);
		expect(screen.getByRole("button", { name: "Unlock sync…" })).toBeInTheDocument();

		updateRuntimeE2eeSnapshot({
			state: "vault_changed",
			ownerId: "user_ui_1",
			accountMode: "e2ee",
			enrollEnabled: true,
			vault: null,
			pin: null,
			keyVersion: null,
			inMemoryOnly: false,
		});
		rerender(<SyncE2eeSection />);
		expect(screen.getByRole("button", { name: "Upload local tasks to new vault" })).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Start fresh from new vault" })).toBeInTheDocument();

		updateRuntimeE2eeSnapshot({
			state: "vault_missing",
			ownerId: "user_ui_1",
			accountMode: "legacy_opt_in",
			enrollEnabled: true,
			vault: null,
			pin: null,
			keyVersion: null,
			inMemoryOnly: false,
		});
		rerender(<SyncE2eeSection />);
		expect(screen.getByText("Encryption vault missing on server")).toBeInTheDocument();
	});
});
