import { StrictMode, useEffect, useEffectEvent, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { FormEvent } from 'react';
import { addDays, deadlineGroup, taskDay, zonedInstant, zonedMinute } from './tasks';
import { AccountForm, defaults, Profile } from './account';
import type { ActiveSession, Settings } from './account';
import { Calendar } from './calendar';
import { ProgressWorkspace } from './progress';
import type { Goal } from './progress';
import type { Task, TaskInput } from './tasks';
import './style.css';

const emptyTask: TaskInput = {
  title: '', description: '', priority: 'medium', status: 'todo', due_date: null, due_at: null,
};
const priorities = { low: 'Низкий', medium: 'Средний', high: 'Высокий' };
const statuses = { todo: 'Не начата', doing: 'В процессе', done: 'Выполнена' };
const groups = {
  overdue: 'Просрочено', today: 'На сегодня', upcoming: 'Предстоящие',
  unscheduled: 'Без срока', done: 'Выполнено',
} as const;

class ApiError extends Error {
  code: number;
  constructor(code: number) {
    super(`HTTP ${code}`);
    this.code = code;
  }
}

async function api<T>(path: string, init?: RequestInit, expectedAccount?: string | null): Promise<T> {
  const headers = new Headers(init?.headers);
  if (expectedAccount) headers.set('X-Life-Quest-Account', expectedAccount);
  const response = await fetch('/api/v1' + path, { ...init, headers, cache: 'no-store' });
  if (!response.ok) throw new ApiError(response.status);
  return response.status === 204 ? undefined as T : response.json();
}

function mutation(method: string, body?: unknown, key?: string): RequestInit {
  return {
    method,
    headers: {
      'X-Life-Quest': '1',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
}

type Category = { id: string; name: string };

function TaskForm({ task, date, zone, categories, goals, initialGoal, pending, submit, close }: {
  goals: Goal[]; initialGoal: Goal | null;
  date: string | null; zone: string; categories: Category[];
  task: Task | null; pending: boolean; submit: (draft: TaskInput) => void; close: () => void;
}) {
  const initial = task ?? { ...emptyTask, due_date: date };
  const [timeError, setTimeError] = useState('');
  const [deadline, setDeadline] = useState(initial.due_at ? 'time' : initial.due_date ? 'date' : 'none');
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const date = String(data.get('due') ?? '');
    let instant: string | null = null;
    if (deadline === 'time' && date) {
      try {
        instant = initial.due_at && date === zonedMinute(new Date(initial.due_at), zone)
          ? initial.due_at : zonedInstant(date, zone);
      } catch (error) {
        setTimeError(error instanceof Error ? error.message : 'Дата и время некорректны.');
        return;
      }
    }
    setTimeError('');
    submit({
      title: String(data.get('title')).trim(),
      description: String(data.get('description')),
      priority: data.get('priority') as TaskInput['priority'],
      status: data.get('status') as TaskInput['status'],
      due_date: deadline === 'date' && date ? date : null,
      due_at: instant,
      category_id: String(data.get('category_id') ?? '') || null,
      goal_id: String(data.get('goal_id') ?? '') || null,
    });
  }

  return <form className="editor" onSubmit={save} aria-label={task ? 'Редактирование задачи' : 'Новая задача'}>
    <label>Название<input name="title" defaultValue={initial.title} maxLength={160} required autoFocus /></label>
    <label>Описание<textarea name="description" defaultValue={initial.description} maxLength={2000} /></label>
    <div className="fields">
      <label>Приоритет<select name="priority" defaultValue={initial.priority}>
        {Object.entries(priorities).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>Статус<select aria-label="Статус" name="status" defaultValue={initial.status}>
        {Object.entries(statuses).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>Срок<select value={deadline} onChange={(event) => setDeadline(event.target.value)}>
        <option value="none">Без срока</option><option value="date">Дата</option>
        <option value="time">Дата и время</option>
      </select></label>
    </div>
    {deadline !== 'none' && <label>{deadline === 'time' ? 'Дата и время' : 'Дата'}
      <input key={deadline} name="due" required type={deadline === 'time' ? 'datetime-local' : 'date'}
        defaultValue={deadline === 'time' && initial.due_at ? zonedMinute(new Date(initial.due_at), zone) : initial.due_date ?? ''} />
    </label>}
    <label>Категория<select name="category_id" defaultValue={initial.category_id ?? ''}>
      <option value="">Без категории</option>
      {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
    </select></label>
    <label>Цель задачи<select aria-label="Цель задачи" name="goal_id" defaultValue={(task ? task.goal_id : initialGoal?.id) ?? ''}>
      <option value="">Без цели</option>
      {goals.filter((goal) => goal.status !== 'archived' || goal.id === task?.goal_id)
        .map((goal) => <option key={goal.id} value={goal.id}>{goal.title}</option>)}
    </select></label>
    {timeError && <p role="alert">{timeError}</p>}
    <div className="actions"><button className="primary" disabled={pending}>Сохранить</button>
      <button type="button" disabled={pending} onClick={close}>Отмена</button></div>
  </form>;
}

function App() {
  const [demo, setDemo] = useState(false);
  const [settings, setSettings] = useState(defaults);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [initialGoal, setInitialGoal] = useState<Goal | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [sessions, setSessions] = useState<ActiveSession[]>([]);
  const [day, setDay] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('active');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [sort, setSort] = useState('deadline');
  const [offline, setOffline] = useState(!navigator.onLine);
  const [quickTitle, setQuickTitle] = useState('');
  const [account, setAccount] = useState<string | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [view, setView] = useState('Сегодня');
  const [editing, setEditing] = useState<Task | null | undefined>(undefined);
  const [archiving, setArchiving] = useState<string | null>(null);
  const creation = useRef<{ body: string; key: string } | null>(null);

  function resetAccountState() {
    setTasks([]);
    setCategories([]);
    setGoals([]);
    setInitialGoal(null);
    setSessions([]);
    setQuickTitle('');
    setCategoryFilter('');
    setDay(null);
    setEditing(undefined);
    setArchiving(null);
    creation.current = null;
  }

  function report(cause: unknown) {
    if (cause instanceof ApiError && cause.code === 401 && !account) {
      setError('Проверьте пароль и подтверждение почты.');
    } else if (cause instanceof ApiError && (cause.code === 412 || cause.code === 401)) {
      setAccount(null);
      resetAccountState();
      setError('Сессия изменилась. Несохранённые изменения сброшены. Обновите список.');
    } else if (cause instanceof ApiError && cause.code === 429) {
      setError('Слишком много попыток. Повторите через 15 минут.');
    } else if (cause instanceof ApiError && cause.code === 409) {
      setError('Конфликт данных. Скопируйте нужные правки, закройте редактор и обновите список.');
    } else if (cause instanceof ApiError && cause.code === 422) {
      setError('Проверьте заполненные поля.');
    } else if (!navigator.onLine) {
      setError('Нет подключения к сети.');
    } else {
      setError('Не удалось выполнить запрос. Попробуйте ещё раз.');
    }
  }

  async function load() {
    setLoading(true);
    setError('');
    try {
      const session = await api<{ account: string }>('/session');
      const expected = session.account;
      const isDemo = expected.startsWith('demo-');
      const [fresh, freshCategories, preferences, freshGoals] = await Promise.all([
        api<Task[]>('/tasks', undefined, expected),
        api<Category[]>('/categories', mutation('GET'), expected),
        isDemo ? defaults : api<Settings>('/settings', mutation('GET'), expected),
        api<Goal[]>('/goals', undefined, expected),
      ]);
      if (session.account !== account) resetAccountState();
      setAccount(session.account);
      setTasks(fresh);
      setCategories(freshCategories);
      setGoals(freshGoals);
      setSettings(preferences);
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 401) {
        setAccount(null);
        resetAccountState();
      } else {
        report(cause);
      }
    } finally {
      setLoading(false);
    }
  }

  const refreshOnReturn = useEffectEvent(() => {
    if (document.visibilityState === 'visible' && !loading && !pending && account) void load();
  });

  useEffect(() => {
    void load();
    void api<{ demo: boolean }>('/capabilities').then((value) => setDemo(value.demo)).catch(() => {});
    const network = () => { setOffline(!navigator.onLine); refreshOnReturn(); };
    const visibility = () => refreshOnReturn();
    window.addEventListener('online', network);
    window.addEventListener('offline', network);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener('online', network);
      window.removeEventListener('offline', network);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, []);

  async function run(action: () => Promise<void>) {
    setPending(true);
    setError('');
    try { await action(); return true; } catch (cause) { report(cause); return false; } finally { setPending(false); }
  }

  async function update(task: Task, changes: TaskInput) {
    const saved = await api<Task>(`/tasks/${task.id}`, mutation('PUT', { ...changes, version: task.version }), account);
    setTasks((list) => list.map((item) => item.id === saved.id ? saved : item));
  }

  function openNew(date: string | null = null, goal: Goal | null = null) {
    setDay(date);
    setInitialGoal(goal);
    setEditing(null);
  }

  function logout() {
    return run(async () => {
      await api('/session', mutation('DELETE'), account);
      setAccount(null);
      resetAccountState();
      setView('Сегодня');
    });
  }

  function save(draft: TaskInput) {
    return run(async () => {
      if (editing) {
        await update(editing, draft);
      } else {
        const body = JSON.stringify(draft);
        if (!creation.current || creation.current.body !== body) {
          creation.current = { body, key: crypto.randomUUID() };
        }
        const task = await api<Task>('/tasks', mutation('POST', draft, creation.current.key), account);
        setTasks((list) => list.some(({ id }) => id === task.id) ? list : [...list, task]);
        creation.current = null;
        setQuickTitle('');
      }
      setEditing(undefined);
    });
  }

  const today = new Date();
  const dayKey = zonedMinute(today, settings.timezone).slice(0, 10);
  const buckets = Object.entries(groups).filter(([id]) =>
    view === 'Сегодня' ? id === 'today' || id === 'overdue' :
      filter === 'active' ? id !== 'done' : filter === 'tomorrow' ? id === 'upcoming' : filter === id);
  const filtered = tasks.filter((task) =>
    (!search || `${task.title} ${task.description}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())) &&
    (!priorityFilter || task.priority === priorityFilter) &&
    (!statusFilter || task.status === statusFilter) &&
    (!categoryFilter || task.category_id === categoryFilter));
  filtered.sort((a, b) => {
    if (sort === 'title') return a.title.localeCompare(b.title, settings.language);
    if (sort === 'priority') {
      const weights = { high: 0, medium: 1, low: 2 };
      return weights[a.priority] - weights[b.priority];
    }
    const due = (task: Task) => task.due_at ? zonedMinute(new Date(task.due_at), settings.timezone) : task.due_date ?? '9999';
    return due(a).localeCompare(due(b));
  });
  const realAccount = account && !account.startsWith('demo-');
  return <div className="layout">
    <aside><span className="brand">LIFE QUEST</span>
      <nav aria-label="Разделы">
        {['Сегодня', 'Задачи', 'Цели', 'Привычки', 'Профиль'].map((name) =>
          <button key={name} onClick={() => {
              setView(name);
              if (name === 'Профиль' && realAccount) void run(async () =>
                setSessions(await api<ActiveSession[]>('/accounts/sessions', mutation('GET'), account)));
            }}
            aria-current={view === name ? 'page' : undefined}
            >{name}</button>)}
      </nav>
    </aside>
    <main>
      <header><div><h1>{view}</h1>
        {view === 'Сегодня' && <p className="muted">{today.toLocaleDateString(settings.language, { timeZone: settings.timezone, weekday: 'long', month: 'long', day: 'numeric' })}</p>}
      </div>
      {account && view !== 'Профиль' && <button className="primary" disabled={pending || loading} onClick={() => openNew()}>+ Задача</button>}</header>
      {offline && <div role="status" className="alert">Нет подключения. Изменения не будут сохранены до восстановления сети.</div>}
      {error && <div className="alert" role="alert">{error} <button disabled={pending || loading} onClick={() => {
        void load();
      }}>Обновить список</button></div>}
      {loading && <p role="status">Загрузка…</p>}
      {!account ? (!loading &&
        <div className="sections">
          <AccountForm pending={pending} submit={(mode, data) => run(async () => {
            await api('/accounts/' + mode, mutation('POST', data));
            if (mode === 'login') await load();
          })} />
          {demo && <section className="panel"><h2>Выберите тестовый аккаунт</h2><div className="actions">
            {['demo-a', 'demo-b'].map((id, index) => <button key={id} disabled={pending}
              onClick={() => void run(async () => {
                await api('/session', mutation('POST', { account: id }));
                await load();
              })}>Аккаунт {index + 1}</button>)}
          </div></section>}
        </div>) : view === 'Профиль' ?
        realAccount ? <Profile key={account + JSON.stringify(settings)} settings={settings} sessions={sessions} pending={pending}
          save={(value) => void run(async () => setSettings(await api<Settings>('/settings', mutation('PUT', value), account)))}
          logout={() => void logout()}
          revoke={(session) => void run(async () => {
            await api('/accounts/sessions/' + session.id, mutation('DELETE'), account);
            setSessions((rows) => rows.filter(({ id }) => id !== session.id));
          })}
          download={() => void run(async () => {
            const data = await api('/account/export', mutation('GET'), account);
            const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
            const link = document.createElement('a');
            link.href = url; link.download = 'life-quest-export.json'; link.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          })}
          remove={(password) => void run(async () => {
            await api('/account/delete', mutation('POST', { confirm: true, password }), account);
            setAccount(null); resetAccountState(); setView('Сегодня');
          })} /> :
          <section className="panel"><h2>Тестовый аккаунт</h2><p>{account}</p>
            <button disabled={pending} onClick={() => void logout()}>Выйти</button>
          </section> : <>
          {editing !== undefined && <TaskForm key={editing?.id ?? day ?? initialGoal?.id ?? 'new'}
            task={editing} date={day} zone={settings.timezone} categories={categories} goals={goals} initialGoal={initialGoal}
            pending={pending || loading || offline} submit={(draft) => void save(draft)}
            close={() => { setEditing(undefined); creation.current = null; }} />}
          {view === 'Сегодня' && editing === undefined && <form className="actions quick" onSubmit={(event) => {
            event.preventDefault();
            if (quickTitle.trim()) void save({ ...emptyTask, title: quickTitle.trim(), due_date: dayKey });
          }}>
            <label>Быстро добавить на сегодня<input value={quickTitle} maxLength={160} required onChange={(event) => setQuickTitle(event.target.value)} /></label>
            <button disabled={pending || loading || offline}>Добавить</button>
          </form>}
          {['Сегодня', 'Цели', 'Привычки', 'Статистика'].includes(view) &&
            <ProgressWorkspace key={account + view} view={view} today={dayKey} tasks={tasks} refresh={tasks}
              read={(path) => api(path, undefined, account)}
              write={(path, method, payload, key) => run(async () => {
                await api(path, mutation(method, payload, key), account);
                if (path.startsWith('/goals')) setGoals(await api<Goal[]>('/goals', undefined, account));
              })}
              pending={pending || loading || offline} addTask={(goal) => openNew(null, goal)}
              openTask={(task) => setEditing(task)} statistics={() => setView('Статистика')} />}
          {(view === 'Задачи' || view === 'Календарь') && <div className="actions quick">
            <button onClick={() => setView('Задачи')} aria-pressed={view === 'Задачи'}>Список</button>
            <button onClick={() => setView('Календарь')} aria-pressed={view === 'Календарь'}>Календарь</button>
          </div>}
          {view === 'Календарь' ? <Calendar today={dayKey} tasks={tasks} settings={settings} add={openNew} /> : (view === 'Сегодня' || view === 'Задачи') && <>
          {view === 'Задачи' && <section className="panel quick form-grid">
            <div className="fields">
              <label>Поиск<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
              <label>Представление<select value={filter} onChange={(event) => setFilter(event.target.value)}>
                <option value="active">Все активные</option><option value="today">Сегодня</option>
                <option value="tomorrow">Завтра</option><option value="overdue">Просроченные</option>
                <option value="unscheduled">Без срока</option><option value="done">Выполненные</option>
              </select></label>
              <label>Приоритет<select value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value)}>
                <option value="">Все</option>{Object.entries(priorities).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select></label>
              <label>Статус<select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
                <option value="">Все</option>{Object.entries(statuses).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select></label>
              <label>Категория<select value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)}>
                <option value="">Все</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
              </select></label>
              <label>Сортировка<select value={sort} onChange={(event) => setSort(event.target.value)}>
                <option value="deadline">По сроку</option><option value="priority">По приоритету</option><option value="title">По названию</option>
              </select></label>
            </div>
            <form className="actions quick" onSubmit={(event) => {
              event.preventDefault();
              const form = event.currentTarget;
              const name = String(new FormData(form).get('name')).trim();
              if (name) void run(async () => {
                const category = await api<Category>('/categories', mutation('POST', { name }), account);
                setCategories((rows) => [...rows, category]); form.reset();
              });
            }}>
              <label>Новая категория<input name="name" required maxLength={80} /></label>
              <button disabled={pending || offline}>Добавить категорию</button>
            </form>
          </section>}
          <div className="sections">{buckets.map(([id, label]) => {
            const list = filtered.filter((task) => {
              const group = deadlineGroup(task, today, settings.timezone);
              if (view === 'Задачи' && filter === 'tomorrow') return group !== 'done' && taskDay(task, settings.timezone) === addDays(dayKey, 1);
              return group === id || (id === 'today' && group === 'overdue' &&
                task.due_at !== null && taskDay(task, settings.timezone) === dayKey);
            });
            return <section className="panel" key={id}><h2>{view === 'Задачи' && filter === 'tomorrow' ? 'На завтра' : label}</h2>
              {!list.length && <p className="muted">Задач пока нет</p>}
              {list.length > 0 && <ul>{list.map((task) => <li key={task.id}>
                <div><strong>{task.title}</strong>
                  {task.description && <p>{task.description}</p>}
                  <small>{priorities[task.priority]} · {statuses[task.status]}
                    {task.due_at ? ' · ' + new Date(task.due_at).toLocaleString(settings.language, { timeZone: settings.timezone }) : task.due_date ? ' · ' + task.due_date : ''}
                  {task.category_id && ' · ' + (categories.find(({ id }) => id === task.category_id)?.name ?? '')}</small>
                </div>
                {archiving === task.id ? <div className="actions">
                  <span>Архивировать задачу?</span>
                  <button disabled={pending} onClick={() => void run(async () => {
                    await api(`/tasks/${task.id}?version=${task.version}`, mutation('DELETE'), account);
                    setTasks((items) => items.filter((item) => item.id !== task.id));
                    if (editing?.id === task.id) setEditing(undefined);
                    setArchiving(null);
                  })}>Да</button>
                  <button disabled={pending} onClick={() => setArchiving(null)}>Отмена</button>
                </div> : <div className="actions">
                  <button disabled={pending} onClick={() => {
                    const { title, description, priority, status, due_date, due_at, category_id, goal_id } = task;
                    void run(() => update(task, { title, description, priority,
                      status: status === 'done' ? 'todo' : 'done', due_date, due_at, category_id, goal_id }));
                  }}>{task.status === 'done' ? 'Вернуть' : 'Выполнить'}</button>
                  <button disabled={pending} onClick={() => setEditing(task)}>Изменить</button>
                  <button disabled={pending} onClick={() => setArchiving(task.id)}>В архив</button>
                </div>}
              </li>)}</ul>}
            </section>;
          })}</div>
          </>}
        </>}
    </main>
  </div>;
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js').catch(() => {
    // The online planner still works if browser policy blocks the service worker.
  });
}
