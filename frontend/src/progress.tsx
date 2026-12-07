import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { addDays } from './tasks';
import type { Task } from './tasks';

export type Goal = {
  id: string; title: string; description: string; due_date: string | null;
  status: 'active' | 'achieved' | 'archived'; version: number;
  done: number; total: number; percent: number | null;
};
type Period = { count: number; scheduled: number | null; percent: number | null };
type Habit = {
  id: string; title: string; description: string; start_date: string;
  mode: 'daily' | 'weekly' | 'actual'; weekdays: number; archived_on: string | null;
  version: number; today: string; scheduled_today: boolean; marked: string[];
  stats: { lifetime: Period; last7: Period; last30: Period; current_streak: number | null; best_streak: number | null };
};
type TaskPeriod = {
  start: string; end: string; scheduled: number; done: number; percent: number | null;
  daily: { date: string; count: number }[];
};
type Statistics = {
  today: TaskPeriod & { remaining: number; overdue: number; unscheduled: number };
  week: TaskPeriod; month: TaskPeriod; goals: { active: number; achieved: number };
};
type Read = <T>(path: string) => Promise<T>;
type Write = (path: string, method: 'PUT' | 'POST', payload: unknown, key?: string) => Promise<boolean>;
type Props = {
  view: string; today: string; tasks: Task[]; refresh: unknown;
  read: Read; write: Write; pending: boolean;
  addTask: (goal: Goal) => void; openTask: (task: Task) => void; statistics: () => void;
};

const statuses = { active: 'Активная', achieved: 'Достигнута', archived: 'Архивная' };
const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

function percent(value: number | null, empty = 'Нет данных') {
  return value === null ? empty : `${Math.round(value)}%`;
}

function useCreateKey() {
  const request = useRef<{ fingerprint: string; key: string } | null>(null);
  return (payload: unknown) => {
    const fingerprint = JSON.stringify(payload);
    if (request.current?.fingerprint !== fingerprint) {
      request.current = { fingerprint, key: crypto.randomUUID() };
    }
    return request.current.key;
  };
}

function GoalForm({ goal, pending, submit, close }: {
  goal: Goal | null; pending: boolean;
  submit: (payload: unknown, key: string) => void; close: () => void;
}) {
  const [status, setStatus] = useState<Goal['status']>(goal?.status ?? 'active');
  const createKey = useCreateKey();
  const confirm = !!goal && status === 'achieved' && goal.status !== 'achieved' && goal.done < goal.total;
  return <form className="editor" aria-label="Редактор цели" onSubmit={(event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const fields = { title: String(data.get('title')), description: String(data.get('description')),
      due_date: String(data.get('due_date')) || null };
    const payload = goal ? { ...fields, version: goal.version, status, confirm_incomplete: data.has('confirmed') } : fields;
    submit(payload, createKey(payload));
  }}>
    <label>Название цели<input name="title" defaultValue={goal?.title} maxLength={160} required autoFocus /></label>
    <label>Описание<textarea name="description" defaultValue={goal?.description} maxLength={2000} /></label>
    <label>Срок цели<input name="due_date" type="date" defaultValue={goal?.due_date ?? ''} /></label>
    {goal && <label>Статус цели<select value={status} onChange={(event) => setStatus(event.target.value as Goal['status'])}>
      {Object.entries(statuses).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
    </select></label>}
    {confirm && <label className="inline"><input name="confirmed" type="checkbox" required />Подтверждаю достижение цели с незавершёнными задачами</label>}
    <div className="actions"><button disabled={pending} className="primary">Сохранить цель</button>
      <button type="button" onClick={close}>Отмена</button></div>
  </form>;
}

function HabitForm({ habit, today, pending, submit, close }: {
  habit: Habit | null; today: string; pending: boolean;
  submit: (payload: unknown, key: string) => void; close: () => void;
}) {
  const [mode, setMode] = useState<Habit['mode']>(habit?.mode ?? 'daily');
  const [selected, setSelected] = useState(habit?.weekdays ?? 0);
  const createKey = useCreateKey();
  return <form className="editor" aria-label="Редактор привычки" onSubmit={(event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const fields = {
      title: String(data.get('title')), description: String(data.get('description')),
      start_date: String(data.get('start_date')), mode,
      weekdays: mode === 'weekly' ? selected : 0,
    };
    const payload = habit ? { ...fields, version: habit.version, archived: data.has('archived') } : fields;
    submit(payload, createKey(payload));
  }}>
    <label>Название привычки<input name="title" defaultValue={habit?.title} maxLength={160} required autoFocus /></label>
    <label>Описание<textarea name="description" defaultValue={habit?.description} maxLength={2000} /></label>
    <label>Дата начала<input name="start_date" type="date" min="1900-01-01" defaultValue={habit?.start_date ?? today} required /></label>
    <label>График<select value={mode} onChange={(event) => setMode(event.target.value as Habit['mode'])}>
      <option value="daily">Ежедневно</option><option value="weekly">По дням недели</option><option value="actual">По факту</option>
    </select></label>
    {mode === 'weekly' && <fieldset className="actions"><legend>Дни недели</legend>
      {weekdays.map((day, index) => <label key={day} className="inline">
        <input type="checkbox" checked={Boolean(selected & (1 << index))}
          onChange={() => setSelected(selected ^ (1 << index))} />{day}
      </label>)}
    </fieldset>}
    {habit && !habit.archived_on && <label className="inline"><input name="archived" type="checkbox" defaultChecked={!!habit.archived_on} />В архиве</label>}
    <div className="actions"><button disabled={pending || (mode === 'weekly' && !selected)} className="primary">Сохранить привычку</button>
      <button type="button" onClick={close}>Отмена</button></div>
  </form>;
}

function HabitHistory({ habit, mark, pending }: { habit: Habit; mark: (day: string) => void; pending: boolean }) {
  const [month, setMonth] = useState(habit.today.slice(0, 7) + '-01');
  const [date, setDate] = useState(habit.today);
  const marked = new Set(habit.marked);
  const starts = new Date(month + 'T12:00:00Z');
  const offset = (starts.getUTCDay() + 6) % 7;
  const start = addDays(month, -offset);
  const weekday = (new Date(date + 'T12:00:00Z').getUTCDay() + 6) % 7;
  const valid = date >= habit.start_date && date <= habit.today && !habit.archived_on &&
    (marked.has(date) || habit.mode !== 'weekly' || Boolean(habit.weekdays & (1 << weekday)));
  function move(amount: number) {
    const next = new Date(month + 'T12:00:00Z');
    next.setUTCMonth(next.getUTCMonth() + amount);
    setMonth(next.toISOString().slice(0, 10));
  }
  return <details>
    <summary>История · {habit.title}</summary>
    <div className="actions"><button onClick={() => move(-1)} aria-label="Предыдущий месяц привычки">‹</button>
      <span>{starts.toLocaleDateString('ru', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</span>
      <button onClick={() => move(1)} aria-label="Следующий месяц привычки">›</button></div>
    <div className="calendar">{weekdays.map((day) => <small key={day}>{day}</small>)}
      {Array.from({ length: 42 }, (_, index) => {
        const day = addDays(start, index);
        return <button key={day} aria-label={`${day}, ${marked.has(day) ? 'выполнено' : 'без отметки'}`}
          aria-pressed={day === date} onClick={() => setDate(day)}>
          {Number(day.slice(-2))}{marked.has(day) && <small aria-hidden="true">✓</small>}
        </button>;
      })}
    </div>
    <p>{date} · {marked.has(date) ? 'Выполнено' : 'Без отметки'}</p>
    <button disabled={!valid || pending} onClick={() => mark(date)}>{marked.has(date) ? 'Отменить отметку' : 'Отметить дату'}</button>
  </details>;
}

function HabitNumbers({ habit }: { habit: Habit }) {
  const { last7, last30, current_streak, best_streak } = habit.stats;
  return habit.mode === 'actual'
    ? <p>Занятия: {last7.count} за 7 дней, {last30.count} за 30 дней</p>
    : <p>7 дней: {percent(last7.percent)} · 30 дней: {percent(last30.percent)} · Серия: {current_streak}, лучшая: {best_streak}</p>;
}

function TaskChart({ title, data }: { title: string; data: TaskPeriod }) {
  const max = Math.max(1, ...data.daily.map(({ count }) => count));
  return <section className="panel"><h2>{title}</h2>
    <p>{data.start} — {data.end}</p>
    <p>{data.done} из {data.scheduled} задач со сроком в периоде выполнены сейчас · {percent(data.percent)}</p>
    <div className="chart" aria-hidden="true">{data.daily.map(({ date, count }) =>
      <span key={date} style={{ height: `${100 * count / max}%` }} title={`${date}: ${count}`} />)}
    </div>
    <details><summary>Числа по дням</summary>
      <ul>{data.daily.map(({ date, count }) => <li key={date}>{date} · {count}</li>)}</ul>
    </details>
  </section>;
}

export function ProgressWorkspace({ view, today, tasks, refresh, read, write, pending, addTask, openTask, statistics }: Props) {
  const [goals, setGoals] = useState<Goal[]>([]);
  const [habits, setHabits] = useState<Habit[]>([]);
  const [stats, setStats] = useState<Statistics | null>(null);
  const [goalForm, setGoalForm] = useState<Goal | null | undefined>();
  const [habitForm, setHabitForm] = useState<Habit | null | undefined>();
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);

  async function load(signal?: AbortSignal) {
    setBusy(true);
    setFailed(false);
    try {
      const [nextGoals, nextHabits, nextStats] = await Promise.all([
        view !== 'Привычки' ? read<Goal[]>('/goals') : [],
        view !== 'Цели' ? read<Habit[]>('/habits') : [],
        view === 'Сегодня' || view === 'Статистика' ? read<Statistics>('/statistics') : null,
      ]);
      if (signal?.aborted) return;
      setGoals(nextGoals); setHabits(nextHabits); setStats(nextStats);
    } catch {
      if (!signal?.aborted) setFailed(true);
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }

  const refreshView = useEffectEvent(load);
  useEffect(() => {
    const controller = new AbortController();
    void refreshView(controller.signal);
    return () => controller.abort();
  }, [view, refresh]);

  async function save(path: string, method: 'PUT' | 'POST', payload: unknown, key?: string) {
    if (!await write(path, method, payload, key)) {
      await load();
      return false;
    }
    await load();
    return true;
  }

  function mark(habit: Habit, day: string, quick = false) {
    return save(`/habits/${habit.id}/marks/${day}`, 'PUT',
      { done: !habit.marked.includes(day), version: habit.version, expected_today: quick ? day : null });
  }

  const disabled = pending || busy;
  const activeGoals = goals.filter((goal) => goal.status === 'active');

  return <div className="sections progress-workspace">
    {busy && <p role="status">Загрузка данных…</p>}
    {failed && <div role="alert" className="alert">Не удалось загрузить данные. <button onClick={() => void load()}>Повторить</button></div>}
    {view === 'Сегодня' && <>
      {stats && <section className="panel"><h2>Итоги дня</h2>
        <p>Выполнено {stats.today.done} из {stats.today.scheduled} · Осталось {stats.today.remaining} · {percent(stats.today.percent)}</p>
        <p>Просрочено: {stats.today.overdue} · Без срока: {stats.today.unscheduled}</p>
        <button onClick={statistics}>Статистика</button></section>}
      <section className="panel"><h2>Привычки на сегодня</h2>
        {habits.some((habit) => habit.scheduled_today) ? <ul>
          {habits.filter((habit) => habit.scheduled_today).map((habit) => <li key={habit.id}>
            <span>{habit.title}</span><button disabled={disabled} onClick={() => void mark(habit, habit.today, true)}>
              {habit.marked.includes(habit.today) ? 'Отменить отметку' : 'Отметить выполнение'}
            </button></li>)}</ul> : !busy && <p>На сегодня ничего не запланировано</p>}
      </section>
      <section className="panel"><h2>Активные цели</h2>
        {activeGoals.length ? <ul>{activeGoals.map((goal) => <li key={goal.id}>
          {goal.title} · {percent(goal.percent, 'Нет шагов')}</li>)}</ul> : !busy && <p>Активных целей пока нет</p>}
      </section>
    </>}
    {view === 'Цели' && <>
      <div className="actions"><button className="primary" disabled={disabled} onClick={() => setGoalForm(null)}>Новая цель</button></div>
      {goalForm !== undefined && <GoalForm key={goalForm?.id ?? 'new'} goal={goalForm} pending={disabled}
        close={() => setGoalForm(undefined)} submit={(payload, key) => {
          void save(goalForm ? '/goals/' + goalForm.id : '/goals', goalForm ? 'PUT' : 'POST', payload, key)
            .then((ok) => { if (ok) setGoalForm(undefined); });
        }} />}
      {!goals.length && !busy && <p>Целей пока нет.</p>}
      {goals.map((goal) => <section key={goal.id} className="panel">
        <h2>{goal.title}</h2><p>{statuses[goal.status]}{goal.due_date ? ' · до ' + goal.due_date : ''}</p>
        {goal.description && <p>{goal.description}</p>}
        <p>{percent(goal.percent, 'Нет шагов')}{goal.total > 0 && ` · ${goal.done} из ${goal.total} шагов`}</p>
        <div className="actions"><button disabled={disabled} onClick={() => setGoalForm(goal)}>Редактировать цель</button>
          {goal.status !== 'archived' && <button disabled={disabled} onClick={() => addTask(goal)}>Добавить задачу к цели</button>}</div>
        <details><summary>Связанные задачи</summary>
          <ul>{tasks.filter((task) => task.goal_id === goal.id).map((task) => <li key={task.id}>
            {task.title}{task.status === 'done' ? ' · Выполнена' : ''}
            <button disabled={disabled} onClick={() => openTask(task)}>Открыть задачу</button>
          </li>)}</ul>
        </details>
      </section>)}
    </>}
    {view === 'Привычки' && <>
      <div className="actions"><button className="primary" disabled={disabled} onClick={() => setHabitForm(null)}>Новая привычка</button></div>
      {habitForm !== undefined && <HabitForm key={habitForm?.id ?? 'new'} habit={habitForm} today={today} pending={disabled}
        close={() => setHabitForm(undefined)} submit={(payload, key) => {
          void save(habitForm ? '/habits/' + habitForm.id : '/habits', habitForm ? 'PUT' : 'POST', payload, key)
            .then((ok) => { if (ok) setHabitForm(undefined); });
        }} />}
      {!habits.length && !busy && <p>Привычек пока нет.</p>}
      {habits.map((habit) => <section className="panel" key={habit.id}>
        <h2>{habit.title}</h2>{habit.description && <p>{habit.description}</p>}
        <p>{habit.archived_on ? 'В архиве' : habit.mode === 'actual' ? 'По факту' :
          habit.mode === 'daily' ? 'Ежедневно' : weekdays.filter((_, index) => habit.weekdays & (1 << index)).join(', ')}</p>
        <HabitNumbers habit={habit} />
        {habit.mode !== 'actual' && <p>За всё время: {percent(habit.stats.lifetime.percent)}</p>}
        <button disabled={disabled} onClick={() => setHabitForm(habit)}>Редактировать привычку</button>
        <HabitHistory habit={habit} mark={(date) => void mark(habit, date)} pending={disabled} />
      </section>)}
    </>}
    {view === 'Статистика' && stats && <>
      <TaskChart title="Завершения за эту неделю" data={stats.week} />
      <TaskChart title="Завершения за этот месяц" data={stats.month} />
      <section className="panel"><h2>Цели</h2><p>Активных: {stats.goals.active} · Достигнутых: {stats.goals.achieved}</p>
        <ul>{activeGoals.map((goal) => <li key={goal.id}>{goal.title} · {percent(goal.percent, 'Нет шагов')}</li>)}</ul>
      </section>
      <section className="panel"><h2>Привычки</h2><ul>{habits.map((habit) =>
        <li key={habit.id}><strong>{habit.title}</strong><HabitNumbers habit={habit} />
          <HabitHistory habit={habit} mark={(date) => void mark(habit, date)} pending={disabled} /></li>)}</ul></section>
    </>}
  </div>;
}
