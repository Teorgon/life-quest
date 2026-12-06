import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { FormEvent } from 'react';
import { deadlineGroup, localDate } from './tasks';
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

function localTime(value: string) {
  const date = new Date(value);
  return `${localDate(date)}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function TaskForm({ task, pending, submit, close }: {
  task: Task | null; pending: boolean; submit: (draft: TaskInput) => void; close: () => void;
}) {
  const initial = task ?? emptyTask;
  const [deadline, setDeadline] = useState(initial.due_at ? 'time' : initial.due_date ? 'date' : 'none');
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const date = String(data.get('due') ?? '');
    submit({
      title: String(data.get('title')).trim(),
      description: String(data.get('description')),
      priority: data.get('priority') as TaskInput['priority'],
      status: data.get('status') as TaskInput['status'],
      due_date: deadline === 'date' && date ? date : null,
      due_at: deadline === 'time' && date ? new Date(date).toISOString() : null,
    });
  }

  return <form className="editor" onSubmit={save} aria-label={task ? 'Редактирование задачи' : 'Новая задача'}>
    <label>Название<input name="title" defaultValue={initial.title} maxLength={160} required autoFocus /></label>
    <label>Описание<textarea name="description" defaultValue={initial.description} maxLength={2000} /></label>
    <div className="fields">
      <label>Приоритет<select name="priority" defaultValue={initial.priority}>
        {Object.entries(priorities).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>Статус<select name="status" defaultValue={initial.status}>
        {Object.entries(statuses).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>Срок<select value={deadline} onChange={(event) => setDeadline(event.target.value)}>
        <option value="none">Без срока</option><option value="date">Дата</option>
        <option value="time">Дата и время</option>
      </select></label>
    </div>
    {deadline !== 'none' && <label>{deadline === 'time' ? 'Дата и время' : 'Дата'}
      <input key={deadline} name="due" required type={deadline === 'time' ? 'datetime-local' : 'date'}
        defaultValue={deadline === 'time' && initial.due_at ? localTime(initial.due_at) : initial.due_date ?? ''} />
    </label>}
    <div className="actions"><button className="primary" disabled={pending}>Сохранить</button>
      <button type="button" disabled={pending} onClick={close}>Отмена</button></div>
  </form>;
}

function App() {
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
    setEditing(undefined);
    setArchiving(null);
    creation.current = null;
  }

  function report(cause: unknown) {
    if (cause instanceof ApiError && (cause.code === 412 || cause.code === 401)) {
      setAccount(null);
      resetAccountState();
      setError('Сессия изменилась. Несохранённые изменения сброшены. Обновите список.');
    } else if (cause instanceof ApiError && cause.code === 409) {
      setError('Задача изменилась в другом окне. Обновите список перед повторным редактированием.');
    } else if (cause instanceof ApiError && cause.code === 422) {
      setError('Проверьте название и срок задачи.');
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
      const fresh = await api<Task[]>('/tasks', undefined, session.account);
      if (session.account !== account) resetAccountState();
      setAccount(session.account);
      setTasks(fresh);
      setEditing((current) => current ? fresh.find((task) => task.id === current.id) : current);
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

  useEffect(() => { void load(); }, []);

  async function run(action: () => Promise<void>) {
    setPending(true);
    setError('');
    try { await action(); } catch (cause) { report(cause); } finally { setPending(false); }
  }

  async function update(task: Task, changes: TaskInput) {
    const saved = await api<Task>(`/tasks/${task.id}`, mutation('PUT', { ...changes, version: task.version }), account);
    setTasks((list) => list.map((item) => item.id === saved.id ? saved : item));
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
      }
      setEditing(undefined);
    });
  }

  const today = new Date();
  const buckets = Object.entries(groups).filter(([id]) => view === 'Задачи' || id === 'today' || id === 'overdue');
  return <div className="layout">
    <aside><span className="brand">LIFE QUEST</span>
      <nav aria-label="Разделы">
        {['Сегодня', 'Задачи', 'Цели', 'Привычки', 'Профиль'].map((name) =>
          <button key={name} onClick={() => setView(name)}
            aria-current={view === name ? 'page' : undefined}
            disabled={name === 'Цели' || name === 'Привычки'}>{name}</button>)}
      </nav>
    </aside>
    <main>
      <header><div><h1>{view}</h1>
        {view === 'Сегодня' && <p className="muted">{today.toLocaleDateString('ru-RU', { weekday: 'long', month: 'long', day: 'numeric' })}</p>}
      </div>
      {account && view !== 'Профиль' && <button className="primary" disabled={pending || loading} onClick={() => setEditing(null)}>+ Задача</button>}</header>
      {error && <div className="alert" role="alert">{error} <button disabled={pending || loading} onClick={() => {
        void load();
      }}>Обновить список</button></div>}
      {loading && <p role="status">Загрузка…</p>}
      {!account ? (!loading &&
        <section className="panel"><h2>Выберите тестовый аккаунт</h2><div className="actions">
          {['demo-a', 'demo-b'].map((id, index) => <button key={id} disabled={pending}
            onClick={() => void run(async () => {
              await api('/session', mutation('POST', { account: id }));
              await load();
            })}>Аккаунт {index + 1}</button>)}
        </div></section>) : view === 'Профиль' ?
        <section className="panel"><h2>Тестовый аккаунт</h2><p>{account}</p>
          <button disabled={pending} onClick={() => void run(async () => {
            await api('/session', mutation('DELETE'), account);
            setAccount(null); resetAccountState(); setView('Сегодня');
          })}>Выйти</button>
        </section> : <>
          {editing !== undefined && <TaskForm key={editing?.id ?? 'new'}
            task={editing} pending={pending || loading} submit={(draft) => void save(draft)}
            close={() => { setEditing(undefined); creation.current = null; }} />}
          <div className="sections">{buckets.map(([id, label]) => {
            const list = tasks.filter((task) => {
              const group = deadlineGroup(task, today);
              return group === id || (id === 'today' && group === 'overdue' &&
                task.due_at !== null && localDate(new Date(task.due_at)) === localDate(today));
            });
            return <section className="panel" key={id}><h2>{label}</h2>
              {!list.length && <p className="muted">Задач пока нет</p>}
              {list.length > 0 && <ul>{list.map((task) => <li key={task.id}>
                <div><strong>{task.title}</strong>
                  {task.description && <p>{task.description}</p>}
                  <small>{priorities[task.priority]} · {statuses[task.status]}
                    {task.due_at ? ' · ' + new Date(task.due_at).toLocaleString('ru-RU') : task.due_date ? ' · ' + task.due_date : ''}
                  </small>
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
                    const { title, description, priority, status, due_date, due_at } = task;
                    void run(() => update(task, { title, description, priority,
                      status: status === 'done' ? 'todo' : 'done', due_date, due_at }));
                  }}>{task.status === 'done' ? 'Вернуть' : 'Выполнить'}</button>
                  <button disabled={pending} onClick={() => setEditing(task)}>Изменить</button>
                  <button disabled={pending} onClick={() => setArchiving(task.id)}>В архив</button>
                </div>}
              </li>)}</ul>}
            </section>;
          })}</div>
        </>}
    </main>
  </div>;
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
