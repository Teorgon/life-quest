export type TaskInput = {
  title: string;
  description: string;
  priority: 'low' | 'medium' | 'high';
  status: 'todo' | 'doing' | 'done';
  due_date: string | null;
  due_at: string | null;
  category_id?: string | null;
  goal_id?: string | null;
};

export type Task = TaskInput & { id: string; version: number };

export function localDate(value: Date) {
  const part = (n: number) => String(n).padStart(2, '0');
  return [value.getFullYear(), part(value.getMonth() + 1), part(value.getDate())].join('-');
}

export function deadlineGroup(task: TaskInput, now: Date, zone?: string) {
  if (task.status === 'done') return 'done';
  const date = task.due_at ? new Date(task.due_at) : null;
  const day = taskDay(task, zone);
  if (!day) return 'unscheduled';
  const today = zone ? zonedMinute(now, zone).slice(0, 10) : localDate(now);
  if (day < today || (date && date.getTime() < now.getTime())) return 'overdue';
  return day === today ? 'today' : 'upcoming';
}

export function zonedMinute(date: Date, zone: string) {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const fields = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${fields.year}-${fields.month}-${fields.day}T${fields.hour}:${fields.minute}`;
}

export function zonedInstant(minute: string, zone: string) {
  const naive = Date.parse(minute + 'Z');
  if (!Number.isFinite(naive)) throw new RangeError('Дата и время некорректны.');
  const hour = 3_600_000;
  const candidates = [-36, 0, 36].map((delta) => {
    const sample = naive + delta * hour;
    const offset = Date.parse(zonedMinute(new Date(sample), zone) + 'Z') - sample;
    return naive - offset;
  }).filter((candidate) => zonedMinute(new Date(candidate), zone) === minute);
  if (!candidates.length) throw new RangeError('Такого местного времени нет из-за перехода часов.');
  return new Date(Math.min(...candidates)).toISOString();
}

export function addDays(day: string, count: number) {
  const date = new Date(day + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

export function taskDay(task: TaskInput, zone?: string): string | null {
  if (!task.due_at) return task.due_date;
  return zone ? zonedMinute(new Date(task.due_at), zone).slice(0, 10) : localDate(new Date(task.due_at));
}
