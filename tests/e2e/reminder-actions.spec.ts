import type { BrowserContext, Page } from '@playwright/test';
import { test, expect } from './fixtures/test-fixtures';
import { waitForAppLoad } from './helpers/test-helpers';
import { MatrixPage } from './pages/matrix-page';

// The headless shell denies notification permission; use Chromium's full
// headless channel, as background-reminders.spec.ts does.
test.use({ serviceWorkerEnabled: true, channel: 'chromium' });
test.skip(({ browserName }) => browserName !== 'chromium', 'Playwright reaches a service worker only in Chromium.'); // NOSONAR: context.serviceWorkers() is Chromium-only, and Chromium still runs the tests.

const MINUTE_MS = 60_000;

async function openMatrixWithWorker(page: Page, context: BrowserContext): Promise<MatrixPage> {
  await context.grantPermissions(['notifications'], { origin: new URL(page.url()).origin });
  await waitForAppLoad(page);
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  return new MatrixPage(page);
}

/**
 * Runs the shipped notificationclick listener inside the real worker. Nothing
 * can click a real notification from here, so the event is script-built. The
 * browser then refuses two things a real click allows: extending the event, and
 * opening a window. Any other error fails the test.
 */
async function clickReminder(context: BrowserContext, button: string, taskId: string): Promise<number> {
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const outcome = await worker.evaluate(async (click) => {
    // The worker's global is a ServiceWorkerGlobalScope, but this program
    // loads the DOM lib, which does not declare that type or ExtendableEvent.
    const scope = globalThis as unknown as {
      addEventListener(type: string, listener: (event: ErrorEvent) => void): void;
      addEventListener(type: string, listener: (event: PromiseRejectionEvent) => void): void;
      removeEventListener(type: string, listener: (event: ErrorEvent) => void): void;
      removeEventListener(type: string, listener: (event: PromiseRejectionEvent) => void): void;
      dispatchEvent(event: Event): boolean;
      ExtendableEvent: new (type: string) => Event;
    };
    const problems: string[] = [];
    const onError = (event: ErrorEvent) => { problems.push(event.message); event.preventDefault(); };
    const onRejection = (event: PromiseRejectionEvent) => { problems.push(String(event.reason)); event.preventDefault(); };
    scope.addEventListener('error', onError);
    scope.addEventListener('unhandledrejection', onRejection);
    const at = Date.now();
    scope.dispatchEvent(Object.assign(new scope.ExtendableEvent('notificationclick'), {
      action: click.button,
      notification: { data: { taskId: click.taskId }, close: () => {} },
    }));
    await new Promise((resolve) => setTimeout(resolve, 300));
    scope.removeEventListener('error', onError);
    scope.removeEventListener('unhandledrejection', onRejection);
    return { at, problems };
  }, { button, taskId });
  const unexpected = outcome.problems.filter((problem) => !/script constructed ExtendableEvent|Not allowed to open a window/.test(problem));
  expect(unexpected).toEqual([]);
  return outcome.at;
}

function readTasks(page: Page): Promise<Array<{ id: string; completed: boolean; parentTaskId?: string; snoozedUntil?: string }>> {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('GsdTaskManager');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const rows = db.transaction('tasks').objectStore('tasks').getAll();
      rows.onerror = () => reject(rows.error);
      rows.onsuccess = () => { db.close(); resolve(rows.result); };
    };
  }));
}

function cardFor(page: Page, title: string) {
  return page.getByTestId('task-card').filter({ hasText: title });
}

test('Complete on a reminder completes a recurring task once, from a cold start', async ({ page, context, clearIndexedDB }) => {
  const matrix = await openMatrixWithWorker(page, context);
  await matrix.createTask('Water the plants');
  await matrix.openEditDrawer('Water the plants');
  const drawer = page.getByTestId('edit-drawer');
  await drawer.getByTestId('edit-recurrence-daily').click();
  await drawer.getByTestId('save-task').click();
  await drawer.waitFor({ state: 'hidden' });
  const id = await cardFor(page, 'Water the plants').getAttribute('data-task-id') as string;
  await page.close();

  await clickReminder(context, 'complete', id);
  // Stands in for the window the browser opens on a real click.
  const cold = await context.newPage();
  await cold.goto('/');

  await expect(cold.getByText('Task completed')).toBeVisible();
  const next = (await readTasks(cold)).find((task) => task.id !== id);
  expect(next).toMatchObject({ completed: false, parentTaskId: id });

  // The same reminder clicked again never reaches the next instance.
  await cold.close();
  await clickReminder(context, 'complete', id);
  const again = await context.newPage();
  await again.goto('/');

  await expect(again.getByText('That task is already complete.')).toBeVisible();
  const tasks = await readTasks(again);
  expect(tasks).toHaveLength(2);
  expect(tasks.find((task) => task.id === next?.id)).toMatchObject({ completed: false });
});

test('Snooze 1 hour and a click on the reminder reach the open matrix', async ({ page, context, clearIndexedDB }) => {
  const matrix = await openMatrixWithWorker(page, context);
  await matrix.createTask('Call the plumber !!');
  const id = await cardFor(page, 'Call the plumber').getAttribute('data-task-id') as string;

  const snoozedAt = await clickReminder(context, 'snooze', id);

  await expect(cardFor(page, 'Call the plumber').getByTestId('task-card-snoozed-chip')).toBeVisible();
  const [snoozed] = await readTasks(page);
  const lasts = Date.parse(snoozed.snoozedUntil ?? '') - snoozedAt;
  expect(lasts).toBeGreaterThanOrEqual(60 * MINUTE_MS);
  expect(lasts).toBeLessThan(61 * MINUTE_MS);

  await clickReminder(context, '', id);

  await expect(page.getByTestId('task-detail-sheet')).toContainText('Call the plumber');
  expect(await readTasks(page)).toEqual([snoozed]);
});

// The app changes views without loading a page, and a worker sees only the URL
// a window was created with. So the worker can't tell that this window, opened
// on the matrix, now shows Settings. The click still has to reach the task.
test('a click on a reminder reaches a window that moved to another view', async ({ page, context, clearIndexedDB }) => {
  const matrix = await openMatrixWithWorker(page, context);
  await matrix.createTask('Renew the passport');
  const id = await cardFor(page, 'Renew the passport').getAttribute('data-task-id') as string;
  await matrix.navSettings.click();
  await expect(page).toHaveURL(/\/settings/);

  await clickReminder(context, 'complete', id);

  await expect(page).toHaveURL(new URL('/', page.url()).href);
  await expect(page.getByText('Task completed')).toBeVisible();
  expect(await readTasks(page)).toEqual([expect.objectContaining({ id, completed: true })]);
});
