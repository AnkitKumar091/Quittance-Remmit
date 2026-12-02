import { describe, expect, it } from 'vitest';
import { planReminders } from './schedule';

const due = new Date('2026-12-10T00:00:00.000Z');

describe('planReminders', () => {
  it('plans three reminders at 09:00 UTC around the due date', () => {
    expect(planReminders(due, new Date('2026-11-17T12:00:00Z'))).toEqual([
      { kind: 'BEFORE_DUE', scheduledFor: new Date('2026-12-07T09:00:00Z') },
      { kind: 'ON_DUE', scheduledFor: new Date('2026-12-10T09:00:00Z') },
      { kind: 'OVERDUE', scheduledFor: new Date('2026-12-13T09:00:00Z') },
    ]);
  });

  it('drops reminders that are already in the past', () => {
    expect(planReminders(due, new Date('2026-12-10T10:00:00Z')).map((r) => r.kind)).toEqual([
      'OVERDUE',
    ]);
    expect(planReminders(due, new Date('2026-12-20T00:00:00Z'))).toEqual([]);
  });
});
