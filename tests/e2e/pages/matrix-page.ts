import { expect, Page, Locator } from "@playwright/test";

export class MatrixPage {
  readonly page: Page;
  readonly captureBar: Locator;
  readonly matrixGrid: Locator;
  readonly q1Quadrant: Locator;
  readonly q2Quadrant: Locator;
  readonly q3Quadrant: Locator;
  readonly q4Quadrant: Locator;
  readonly searchInput: Locator;
  readonly navSettings: Locator;
  readonly navDashboard: Locator;
  readonly navMatrix: Locator;

  constructor(page: Page) {
    this.page = page;
    this.captureBar = page.locator("[data-testid='capture-bar']");
    this.matrixGrid = page.locator("[data-testid='matrix-grid']");
    this.q1Quadrant = page.locator("[data-testid='quadrant-q1']");
    this.q2Quadrant = page.locator("[data-testid='quadrant-q2']");
    this.q3Quadrant = page.locator("[data-testid='quadrant-q3']");
    this.q4Quadrant = page.locator("[data-testid='quadrant-q4']");
    this.searchInput = page.locator("[data-testid='search-input']");
    this.navSettings = page.locator("[data-testid='nav-settings']");
    this.navDashboard = page.locator("[data-testid='nav-dashboard']");
    this.navMatrix = page.locator("[data-testid='nav-matrix']");
  }

  async goto(): Promise<void> {
    await this.page.goto("/", { waitUntil: "domcontentloaded" });
    
    // Handle redirect to about page by navigating to matrix
    if (this.page.url().includes("/about")) {
      await this.navMatrix.click();
    }
    
    await this.matrixGrid.waitFor({ state: "visible", timeout: 20000 });
    await expect(this.page.getByRole("button", { name: /^Schedule( is empty| · )/ })).toBeEnabled();
  }

  async openToday(): Promise<void> {
    const toggle = this.page.getByRole("button", { name: "Today", exact: true });
    await expect(toggle).toBeVisible();
    if (await toggle.getAttribute("aria-expanded") === "false") await toggle.click();
  }

  async createTask(title: string): Promise<void> {
    const taskCount = await this.page.locator("[data-testid='task-card']").count();
    await this.captureBar.locator("[data-testid='capture-input']").fill(title);
    await this.captureBar.locator("[data-testid='submit-task']").click();
    await expect(this.captureBar.locator("[data-testid='capture-input']")).toHaveValue("");
    await expect(this.page.locator("[data-testid='task-card']")).toHaveCount(taskCount + 1);
  }

  async saveForLater(title: string): Promise<void> {
    const card = this.page.getByTestId("task-card").filter({ hasText: title });
    if (await card.getByTestId("save-task").isVisible()) {
      await card.hover();
      await card.getByTestId("save-task").click();
    } else {
      await card.getByRole("button", { name: "More actions" }).click();
      await this.page.getByRole("menuitem", { name: "Move to Saved" }).click();
    }
    await expect(card).toHaveCount(0);
  }

  async getTaskCount(): Promise<number> {
    return await this.page.locator("[data-testid='task-card']").count();
  }

  async getQuadrantTaskCount(quadrant: "q1" | "q2" | "q3" | "q4"): Promise<number> {
    const quadrantSelector = `[data-testid='quadrant-${quadrant}']`;
    await this.page.waitForSelector(quadrantSelector);
    return await this.page
      .locator(quadrantSelector)
      .locator("[data-testid='task-card']")
      .count();
  }

  async completeTask(title: string): Promise<void> {
    const taskCard = this.page.locator("[data-testid='task-card']").filter({ hasText: title });
    // A recurring task's next instance keeps the title but has a new id.
    const id = await taskCard.evaluate((card) => {
      const value = card.getAttribute("data-task-id");
      if (!value) throw new Error("Missing task id");
      return CSS.escape(value);
    });
    const original = this.page.locator(`[data-testid="task-card"][data-task-id="${id}"]`);
    await original.getByTestId("complete-task").click();
    await expect(original).toBeHidden();
  }

  async deleteTask(title: string): Promise<void> {
    const taskCard = this.page.locator("[data-testid='task-card']").filter({ hasText: title });
    // Hover over the task card to reveal desktop actions
    await taskCard.hover();
    // Click the delete button directly (desktop actions)
    await taskCard.locator("[data-testid='delete-task']").click();
    await expect(taskCard).toHaveCount(0);
  }

  /**
   * Opens the edit drawer for the task with the given title.
   * Uses the desktop edit button revealed on hover; the same testid
   * exists on mobile so this works for both viewports.
   */
  async openEditDrawer(title: string): Promise<void> {
    const taskCard = this.page.locator("[data-testid='task-card']").filter({ hasText: title });
    await taskCard.hover();
    await taskCard.locator("[data-testid='edit-task']").first().click();
    await this.page.locator("[data-testid='edit-drawer']").waitFor({ state: "visible" });
    // The drawer autofocuses the title ~100ms after mount. Interacting with a
    // later field before that fires loses focus mid-action (it also dismisses
    // the dependency-suggestion popup), so wait for the autofocus to land.
    await this.page
      .locator("[data-testid='edit-title']:focus")
      .waitFor({ state: "visible" });
  }

  /**
   * Updates the open edit drawer's title, description, and quadrant, then saves.
   * Requires the drawer to be open (call openEditDrawer first).
   */
  async saveEditDrawer(updates: {
    title?: string;
    description?: string;
    quadrant?: "q1" | "q2" | "q3" | "q4";
  }): Promise<void> {
    const drawer = this.page.locator("[data-testid='edit-drawer']");
    if (updates.title !== undefined) {
      await drawer.locator("[data-testid='edit-title']").fill(updates.title);
    }
    if (updates.description !== undefined) {
      await drawer.locator("[data-testid='edit-description']").fill(updates.description);
    }
    if (updates.quadrant) {
      await drawer.locator(`[data-testid='edit-quadrant-${updates.quadrant}']`).click();
    }
    await drawer.locator("[data-testid='save-task']").click();
    await drawer.waitFor({ state: "hidden" });
  }

  /**
   * In the open edit drawer, searches the "Depends on" field and picks the
   * suggestion whose title matches. Requires the drawer to be open.
   */
  async addDependencyInDrawer(query: string, suggestionTitle: string): Promise<void> {
    const drawer = this.page.locator("[data-testid='edit-drawer']");
    const search = drawer.locator("[data-testid='dep-search']");
    await search.fill(query);
    // The popup is position: fixed and re-measures the field on scroll, so it
    // sits wherever the field sits. "Depends on" is the last group in a drawer
    // that scrolls internally, and Firefox and WebKit leave that field off
    // screen after the fill — which parks the popup outside the viewport and
    // makes it unclickable. Bring the anchor back into view first.
    await search.scrollIntoViewIfNeeded();
    // Portalled to document.body so the drawer's scroll container cannot clip
    // it (#483), so this is scoped to the page rather than the drawer.
    await this.page
      .locator("[data-testid='dep-suggestion']")
      .filter({ hasText: suggestionTitle })
      .click();
    await drawer
      .locator("[data-testid='dep-chip']")
      .filter({ hasText: suggestionTitle })
      .waitFor({ state: "visible" });
  }

  /**
   * In the open edit drawer, removes the dependency chip for the given title.
   */
  async removeDependencyInDrawer(title: string): Promise<void> {
    const drawer = this.page.locator("[data-testid='edit-drawer']");
    await drawer.locator(`button[aria-label='Remove dependency ${title}']`).click();
    await drawer
      .locator("[data-testid='dep-chip']")
      .filter({ hasText: title })
      .waitFor({ state: "hidden" });
  }

  async search(query: string): Promise<void> {
    await this.searchInput.fill(query);
  }

  async clearSearch(): Promise<void> {
    await this.searchInput.fill("");
  }

  async openSettings(): Promise<void> {
    await this.navSettings.click();
    await expect(this.page).toHaveURL(/\/settings/);
  }

  async openDashboard(): Promise<void> {
    await this.navDashboard.click();
    await expect(this.page).toHaveURL(/\/dashboard/);
  }

  async openMatrix(): Promise<void> {
    await this.navMatrix.click();
    await expect(this.matrixGrid).toBeVisible();
  }
}
