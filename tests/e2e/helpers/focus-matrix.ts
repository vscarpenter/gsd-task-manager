import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { WHATS_NEW_LAST_SEEN_KEY } from "../../../lib/whats-new/last-seen";
import { expect } from "../fixtures/test-fixtures";
import { waitForAppLoad } from "./test-helpers";

const SEED_SCRIPT = readFileSync("tools/stagehand/page-scripts/seed-tasks.js", "utf8");
const TASKS = [
  { title: "Pay rent", urgent: true, important: true },
  { title: "Plan the roadmap", important: true },
  { title: "Reply to the landlord", urgent: true },
  { title: "Clean the garage" },
  { title: "File taxes", urgent: true, important: true },
  { title: "Read the RFC", important: true },
  { title: "Book the dentist", urgent: true },
  { title: "Sort the photos" },
  { title: "Renew passport", important: true },
];

type SeedWindow = Window & { gsdSeed: { seed(tasks: typeof TASKS): Promise<string> } };

// Focus walks need the cards, but capturing each one also scrolls the matrix.
// Write once and reload so the app reads the rows through its normal startup.
//
// A first run records its What's new version when the cue's lazy code arrives,
// about 300ms after the matrix. A reload that beats it finds tasks and no
// version, so the cue mounts during the walk and pushes the cards down.
export async function loadFocusMatrix(page: Page, count: 4 | 9 = 9): Promise<void> {
  await waitForAppLoad(page);
  await page.waitForFunction((key) => localStorage.getItem(key) !== null, WHATS_NEW_LAST_SEEN_KEY);
  await page.evaluate(SEED_SCRIPT);
  await page.evaluate((tasks) => (window as unknown as SeedWindow).gsdSeed.seed(tasks), TASKS.slice(0, count));
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForAppLoad(page);
  await expect(page.getByTestId("task-card")).toHaveCount(count);
}
