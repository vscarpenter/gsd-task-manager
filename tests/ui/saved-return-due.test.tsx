import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { createMockTask } from "@/tests/fixtures";
import type { TaskRecord } from "@/lib/types";
import SavedPage from "@/components/saved/saved-page";
import { SweepReturnForm } from "@/components/weekly-sweep/sweep-return-form";

const mocks = vi.hoisted(() => ({ saved: [] as TaskRecord[], returnItem: vi.fn() }));
vi.mock("@/lib/use-tasks", () => ({ useTasks: () => ({ saved: mocks.saved, isLoading: false }) }));
vi.mock("@/components/matrix-simplified/app-shell", () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/lib/tasks", () => ({ updateTask: vi.fn(), deleteTask: vi.fn(), restoreTask: vi.fn() }));
vi.mock("@/lib/tasks/saved", () => ({ returnSavedTask: (...args: unknown[]) => mocks.returnItem(...args), saveTaskForLater: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// "Now" is Monday, April 27, 2026 at noon: this week ends Friday, May 1.
const NOW = new Date(2026, 3, 27, 12, 0);
const localIso = (month: number, day: number, hour = 0, minute = 0, second = 0): string =>
  new Date(2026, month - 1, day, hour, minute, second).toISOString();
const savedTask = (dueDate?: string): TaskRecord =>
  createMockTask({ id: "saved-article", title: "Read an article", savedAt: localIso(4, 1), dueDate });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.resetAllMocks();
});
afterEach(() => {
  vi.useRealTimers();
});

async function openReturnForm(dueDate?: string): Promise<UserEvent> {
  mocks.saved = [savedTask(dueDate)];
  const user = userEvent.setup();
  render(<SavedPage />);
  await user.click(screen.getByRole("button", { name: "Return to matrix" }));
  return user;
}

const preset = (name: string) => within(screen.getByRole("group", { name: "Due date" })).getByRole("button", { name });
const dateInput = () => screen.getByLabelText("Due date (optional)");
const allDay = () => screen.getByRole("switch", { name: "All day" });

async function returnedDueDate(user: UserEvent): Promise<unknown> {
  await user.click(screen.getByRole("button", { name: "Add to matrix" }));
  await waitFor(() => expect(mocks.returnItem).toHaveBeenCalled());
  return mocks.returnItem.mock.calls[0][2];
}

describe("Return to matrix due date choices", () => {
  it("offers the four presets, with None pressed for a task that has no date", async () => {
    await openReturnForm();

    expect(preset("None")).toHaveAttribute("aria-pressed", "true");
    for (const name of ["Today", "This week", "Next week"]) expect(preset(name)).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("switch", { name: "All day" })).toBeNull();
  });

  it.each([
    ["Today", "2026-04-27", localIso(4, 27)],
    ["This week", "2026-05-01", localIso(5, 1)],
    ["Next week", "2026-05-04", localIso(5, 4)],
  ])("%s sets its day and returns a timed task all day", async (name, day, iso) => {
    const user = await openReturnForm(localIso(4, 30, 15, 30));

    await user.click(preset(name));

    expect(preset(name)).toHaveAttribute("aria-pressed", "true");
    expect(dateInput()).toHaveValue(day);
    expect(allDay()).toBeChecked();
    expect(await returnedDueDate(user)).toBe(iso);
  });

  it("None clears a stored date and puts the time controls away", async () => {
    const user = await openReturnForm(localIso(4, 30, 15, 30));

    await user.click(preset("None"));

    expect(dateInput()).toHaveValue("");
    expect(screen.queryByRole("switch", { name: "All day" })).toBeNull();
    expect(await returnedDueDate(user)).toBeUndefined();
  });

  it("shows All day on for an all-day date, and returns a time once it's off", async () => {
    const user = await openReturnForm(localIso(4, 30));
    expect(allDay()).toBeChecked();
    expect(screen.queryByLabelText("Due time")).toBeNull();

    await user.click(allDay());
    fireEvent.change(screen.getByLabelText("Due time"), { target: { value: "14:45" } });

    expect(await returnedDueDate(user)).toBe(localIso(4, 30, 14, 45));
  });

  it("shows the stored time, and returns local midnight once All day is on", async () => {
    const user = await openReturnForm(localIso(4, 30, 15, 30));
    expect(allDay()).not.toBeChecked();
    expect(screen.getByLabelText("Due time")).toHaveValue("15:30");

    await user.click(allDay());

    expect(await returnedDueDate(user)).toBe(localIso(4, 30));
  });

  it.each([
    ["an all-day date", localIso(4, 30)],
    ["a timed date", localIso(4, 30, 15, 30, 45)],
    ["no date", undefined],
  ])("returns %s exactly as stored when the form is untouched", async (_label, stored) => {
    const user = await openReturnForm(stored);

    expect(await returnedDueDate(user)).toBe(stored);
  });

  it("keeps the stored time on a custom date, and presses no preset", async () => {
    const user = await openReturnForm(localIso(4, 30, 15, 30));

    fireEvent.change(dateInput(), { target: { value: "2026-05-20" } });

    for (const name of ["None", "Today", "This week", "Next week"]) expect(preset(name)).toHaveAttribute("aria-pressed", "false");
    expect(await returnedDueDate(user)).toBe(localIso(5, 20, 15, 30));
  });

  it("reaches and presses a preset from the keyboard", async () => {
    const user = await openReturnForm();
    expect(screen.getByLabelText("Quadrant")).toHaveFocus();

    await user.tab();
    expect(preset("None")).toHaveFocus();
    await user.tab();
    await user.keyboard("{Enter}");

    expect(preset("Today")).toHaveAttribute("aria-pressed", "true");
    expect(dateInput()).toHaveValue("2026-04-27");
  });

  it("disables every due choice while the return saves", async () => {
    let finish: (task: TaskRecord) => void = () => {};
    mocks.returnItem.mockReturnValue(new Promise<TaskRecord>((resolve) => { finish = resolve; }));
    const user = await openReturnForm(localIso(4, 30, 15, 30));

    await user.click(screen.getByRole("button", { name: "Add to matrix" }));

    for (const control of [preset("Today"), dateInput(), allDay(), screen.getByLabelText("Due time")]) expect(control).toBeDisabled();
    finish(mocks.saved[0]);
    await waitFor(() => expect(screen.queryByLabelText("Quadrant")).toBeNull());
  });

  it("gives the weekly sweep's return form the same choices", async () => {
    const task = savedTask(localIso(4, 30, 15, 30));
    const onReturn = vi.fn().mockResolvedValue(true);
    const user = userEvent.setup();
    render(<SweepReturnForm task={task} onReturn={onReturn} onCancel={vi.fn()} />);

    await user.click(preset("Next week"));
    await user.click(screen.getByRole("button", { name: "Add to matrix" }));

    await waitFor(() => expect(onReturn).toHaveBeenCalledWith(task.quadrant, localIso(5, 4)));
  });
});
