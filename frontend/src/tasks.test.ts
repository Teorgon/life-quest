import { describe, expect, it } from 'vitest';
import { deadlineGroup, localDate } from './tasks';
import type { TaskInput } from './tasks';

const base: TaskInput = {
  title: 'Task', description: '', priority: 'medium', status: 'todo', due_date: null, due_at: null,
};
const now = new Date(2026, 11, 7, 9);

describe('deadline groups', () => {
  it('uses the local calendar for date-only deadlines', () => {
    expect(localDate(now)).toBe('2026-12-07');
    expect(deadlineGroup({ ...base, due_date: '2026-12-07' }, now)).toBe('today');
    expect(deadlineGroup({ ...base, due_date: '2026-12-06' }, now)).toBe('overdue');
    expect(deadlineGroup({ ...base, due_date: '2026-12-08' }, now)).toBe('upcoming');
  });

  it('compares timed deadlines as instants', () => {
    expect(deadlineGroup({ ...base, due_at: new Date(2026, 11, 7, 8).toISOString() }, now)).toBe('overdue');
    expect(deadlineGroup({ ...base, due_at: new Date(2026, 11, 7, 10).toISOString() }, now)).toBe('today');
  });

  it('keeps done and undated tasks distinct', () => {
    expect(deadlineGroup(base, now)).toBe('unscheduled');
    expect(deadlineGroup({ ...base, status: 'done' }, now)).toBe('done');
  });
});

describe('account timezone and DST', () => {
  it('rejects a spring gap and uses the first instant in a fall overlap', async () => {
    const { zonedInstant } = await import('./tasks');
    expect(() => zonedInstant('2026-03-29T02:30', 'Europe/Berlin')).toThrow();
    expect(zonedInstant('2026-10-25T02:30', 'Europe/Berlin')).toBe('2026-10-25T00:30:00.000Z');
  });
  it('keeps date-only deadlines independent of timezone', () => {
    const instant = new Date('2026-12-07T01:00:00Z');
    expect(deadlineGroup({ ...base, due_date: '2026-12-07' }, instant, 'Asia/Tokyo')).toBe('today');
    expect(deadlineGroup({ ...base, due_date: '2026-12-07' }, instant, 'America/Los_Angeles')).toBe('upcoming');
  });
});
