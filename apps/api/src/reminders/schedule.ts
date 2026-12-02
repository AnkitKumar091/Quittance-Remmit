import type { ReminderKind } from '../generated/prisma/client';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Reminders go out at 09:00 UTC. */
const SEND_HOUR_UTC = 9;

export interface PlannedReminder {
  kind: ReminderKind;
  scheduledFor: Date;
}

/**
 * Reminder plan for an invoice due on `dueDate` (UTC midnight): three days before, on the due
 * date and three days after. Reminders whose time has already passed are dropped.
 */
export function planReminders(dueDate: Date, now: Date): PlannedReminder[] {
  const dueAt = new Date(dueDate.getTime() + SEND_HOUR_UTC * 60 * 60 * 1000);
  const plan: PlannedReminder[] = [
    { kind: 'BEFORE_DUE', scheduledFor: new Date(dueAt.getTime() - 3 * DAY_MS) },
    { kind: 'ON_DUE', scheduledFor: dueAt },
    { kind: 'OVERDUE', scheduledFor: new Date(dueAt.getTime() + 3 * DAY_MS) },
  ];
  return plan.filter((reminder) => reminder.scheduledFor.getTime() > now.getTime());
}
