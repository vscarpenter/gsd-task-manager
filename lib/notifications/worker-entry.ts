import { runBackgroundNotifications, type BackgroundContext } from './background';
import { handleReminderClick, type ClickContext } from './reminder-actions';

const worker = globalThis as unknown as BackgroundContext & ClickContext & {
  checkBackgroundNotifications: () => Promise<void>;
  handleReminderClick: (click: { action: unknown; data: unknown }) => Promise<void>;
};
worker.checkBackgroundNotifications = () => runBackgroundNotifications(worker);
worker.handleReminderClick = (click) => handleReminderClick(worker, click);
