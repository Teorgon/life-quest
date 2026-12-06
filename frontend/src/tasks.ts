export type TaskInput = {
  title: string;
  description: string;
  priority: 'low' | 'medium' | 'high';
  status: 'todo' | 'doing' | 'done';
  due_date: string | null;
  due_at: string | null;
};

export type Task = TaskInput & { id: string; version: number };

export function localDate(value: Date) {
  const part = (n: number) => String(n).padStart(2, '0');
  return [value.getFullYear(), part(value.getMonth() + 1), part(value.getDate())].join('-');
}

export function deadlineGroup(task: TaskInput, now: Date) {
  if (task.status === 'done') return 'done';
  const date = task.due_at ? new Date(task.due_at) : null;
  const day = date ? localDate(date) : task.due_date;
  if (!day) return 'unscheduled';
  const today = localDate(now);
  if (day < today || (date && date.getTime() < now.getTime())) return 'overdue';
  return day === today ? 'today' : 'upcoming';
}
