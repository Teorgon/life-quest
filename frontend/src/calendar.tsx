import { useState } from 'react';
import { addDays, taskDay } from './tasks';
import type { Task } from './tasks';
import type { Settings } from './account';

export function Calendar({ today, tasks, settings, add }: {
  today: string; tasks: Task[]; settings: Settings; add: (day: string) => void;
}) {
  const [selected, setSelected] = useState(today);
  const [anchor, setAnchor] = useState(today);
  const [month, setMonth] = useState(true);
  const startOfWeek = (day: string) => addDays(day,
    -((new Date(day + 'T12:00:00Z').getUTCDay() - settings.week_start + 7) % 7));
  const monthStart = anchor.slice(0, 7) + '-01';
  const start = startOfWeek(month ? monthStart : anchor);
  const locale = settings.language;
  function shift(direction: number) {
    if (!month) setAnchor(addDays(anchor, direction * 7));
    else {
      const date = new Date(monthStart + 'T12:00:00Z');
      date.setUTCMonth(date.getUTCMonth() + direction);
      setAnchor(date.toISOString().slice(0, 10));
    }
  }
  return <div className="sections">
    <section className="panel">
      <div className="actions">
        <button aria-pressed={!month} onClick={() => setMonth(false)}>Неделя</button>
        <button aria-pressed={month} onClick={() => setMonth(true)}>Месяц</button>
        <button aria-label="Предыдущий период" onClick={() => shift(-1)}>‹</button>
        <button aria-label="Следующий период" onClick={() => shift(1)}>›</button>
      </div>
      <h2>{new Date(anchor + 'T12:00:00Z').toLocaleDateString(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' })}</h2>
      <div className="calendar">{Array.from({ length: month ? 42 : 7 }, (_, index) => {
        const day = addDays(start, index);
        const count = tasks.filter((task) => taskDay(task, settings.timezone) === day).length;
        return <button key={day} aria-label={`${day}, задач: ${count}`} aria-pressed={day === selected}
          aria-current={day === today ? 'date' : undefined} onClick={() => setSelected(day)}>
          {Number(day.slice(-2))}{count > 0 && <small>{count}</small>}
        </button>;
      })}</div>
    </section>
    <section className="panel"><h2>{selected}</h2>
      <button onClick={() => add(selected)}>Добавить задачу на дату</button>
      <ul>{tasks.filter((task) => taskDay(task, settings.timezone) === selected).map((task) =>
        <li key={task.id}>{task.title}</li>)}</ul>
    </section>
  </div>;
}
