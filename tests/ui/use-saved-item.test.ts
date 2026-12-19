import type { FormEvent } from 'react';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSavedItem } from '@/components/saved/use-saved-item';
import { timeOf } from '@/lib/due-time';
import { createMockTask } from '@/tests/fixtures';

// Berlin is east of UTC: an all-day due date, stored as local midnight, falls on
// the previous UTC day. The Saved and weekly-sweep return forms share this hook.
const originalTimezone = process.env.TZ;
beforeEach(() => {
  process.env.TZ = 'Europe/Berlin';
});
afterEach(() => {
  if (originalTimezone === undefined) delete process.env.TZ;
  else process.env.TZ = originalTimezone;
});

const submitEvent = { preventDefault() {} } as FormEvent;

function renderReturnForm(dueDate?: string) {
  const onReturn = vi.fn().mockResolvedValue(true);
  const task = createMockTask({ dueDate, savedAt: '2026-11-01T00:00:00.000Z' });
  const hook = renderHook(() => useSavedItem({ task, onNotes: vi.fn(), onReturn, onDelete: vi.fn() }));
  act(() => hook.result.current.open('return'));
  return { hook, onReturn, task };
}

describe('the return form', () => {
  it('shows the local day of an all-day due date', () => {
    const { hook } = renderReturnForm(new Date(2026, 10, 10).toISOString());

    expect(hook.result.current.dueDate).toBe('2026-11-10');
  });

  it('returns an unchanged date exactly as stored', async () => {
    const stored = new Date(2026, 10, 10).toISOString();
    const { hook, onReturn, task } = renderReturnForm(stored);

    await act(() => hook.result.current.submit(submitEvent));

    expect(onReturn).toHaveBeenCalledWith(task, task.quadrant, stored);
  });

  it('keeps a newly picked date all day, with no 12:00 time', async () => {
    const { hook, onReturn } = renderReturnForm(new Date(2026, 10, 10).toISOString());
    act(() => hook.result.current.setDueDate('2026-11-12'));

    await act(() => hook.result.current.submit(submitEvent));

    const saved = onReturn.mock.calls[0][2] as string;
    expect(saved).toBe(new Date(2026, 10, 12).toISOString());
    expect(timeOf(saved)).toBeUndefined();
  });
});

describe('the return form due choices', () => {
  // A Friday: Today and This week both resolve to November 13.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 13, 12));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const timed = () => new Date(2026, 10, 10, 16, 30, 45, 123).toISOString();
  const allDay = () => new Date(2026, 10, 10).toISOString();

  async function submitted(form: ReturnType<typeof renderReturnForm>): Promise<string | undefined> {
    await act(() => form.hook.result.current.submit(submitEvent));
    return form.onReturn.mock.calls[0][2] as string | undefined;
  }

  it('seeds the stored time of day', () => {
    expect(renderReturnForm(timed()).hook.result.current.dueTime).toBe('16:30');
  });

  it('seeds no time for an all-day date', () => {
    const { hook } = renderReturnForm(allDay());

    expect(hook.result.current).toHaveProperty('dueTime', undefined);
  });

  it('returns an untouched timed date exactly as stored, down to the millisecond', async () => {
    expect(await submitted(renderReturnForm(timed()))).toBe(timed());
  });

  it('returns no date for an untouched task that has none', async () => {
    expect(await submitted(renderReturnForm())).toBeUndefined();
  });

  it('makes a timed task all day on the local day of a picked preset', async () => {
    const form = renderReturnForm(timed());

    act(() => form.hook.result.current.pickDuePreset('next-week'));

    expect(form.hook.result.current.dueDate).toBe('2026-11-16');
    expect(await submitted(form)).toBe(new Date(2026, 10, 16).toISOString());
  });

  it('clears a stored date with the None preset', async () => {
    const form = renderReturnForm(timed());

    act(() => form.hook.result.current.pickDuePreset('none'));

    expect(form.hook.result.current.dueDate).toBe('');
    expect(await submitted(form)).toBeUndefined();
  });

  it('saves a picked time on the same day once All day is off', async () => {
    const form = renderReturnForm(allDay());

    act(() => form.hook.result.current.setDueTime('09:15'));

    expect(await submitted(form)).toBe(new Date(2026, 10, 10, 9, 15).toISOString());
  });

  it('saves local midnight of the same day once All day is on', async () => {
    const form = renderReturnForm(timed());

    act(() => form.hook.result.current.setDueTime(undefined));

    expect(await submitted(form)).toBe(allDay());
  });

  it('keeps an untouched time on a new day, down to the millisecond', async () => {
    const form = renderReturnForm(timed());

    act(() => form.hook.result.current.setDueDate('2026-11-12'));

    expect(await submitted(form)).toBe(new Date(2026, 10, 12, 16, 30, 45, 123).toISOString());
  });

  it('marks the preset that falls on the stored local day', () => {
    // Local midnight on the 13th in Berlin is still the 12th in UTC.
    const dueToday = renderReturnForm(new Date(2026, 10, 13).toISOString());

    expect(dueToday.hook.result.current.duePreset).toBe('today');
    expect(renderReturnForm().hook.result.current.duePreset).toBe('none');
    expect(renderReturnForm(allDay()).hook.result.current).toHaveProperty('duePreset', undefined);
  });

  it('marks the preset the user picked when two share a day', () => {
    const { hook } = renderReturnForm();

    act(() => hook.result.current.pickDuePreset('this-week'));

    expect(hook.result.current.dueDate).toBe('2026-11-13');
    expect(hook.result.current.duePreset).toBe('this-week');
  });

  it('marks no preset once a custom date replaces a picked one', () => {
    const { hook } = renderReturnForm();
    act(() => hook.result.current.pickDuePreset('this-week'));

    act(() => hook.result.current.setDueDate('2026-11-25'));

    expect(hook.result.current).toHaveProperty('duePreset', undefined);
  });

  it('drops unsaved due choices when the form reopens', () => {
    const { hook } = renderReturnForm(timed());
    act(() => hook.result.current.pickDuePreset('none'));

    act(() => hook.result.current.close());
    act(() => hook.result.current.open('return'));

    expect(hook.result.current).toMatchObject({ dueDate: '2026-11-10', dueTime: '16:30' });
    expect(hook.result.current).toHaveProperty('duePreset', undefined);
  });
});
