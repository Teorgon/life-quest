import { useState } from 'react';
import type { FormEvent } from 'react';

export type Settings = {
  timezone: string;
  language: 'ru' | 'en';
  week_start: 0 | 1;
  gamification: boolean;
};
export type ActiveSession = { id: string; current: boolean; expires_at: string };
export const defaults: Settings = {
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  language: 'ru', week_start: 1, gamification: false,
};

const modes = {
  login: 'Вход', register: 'Регистрация', verify: 'Подтверждение почты',
  forgot: 'Запрос кода', reset: 'Новый пароль',
} as const;
type Mode = keyof typeof modes;

export function AccountForm({ pending, submit }: {
  pending: boolean;
  submit: (mode: Mode, body: Record<string, string>) => Promise<boolean>;
}) {
  const [mode, setMode] = useState<Mode>('login');
  const [notice, setNotice] = useState('');
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    if (!await submit(mode, data)) return;
    if (mode === 'register' || mode === 'forgot') {
      setNotice('Если запрос принят, код появится в локальном почтовом ящике.');
      setMode(mode === 'register' ? 'verify' : 'reset');
    } else if (mode === 'reset' || mode === 'verify') {
      setNotice(mode === 'verify' ? 'Почта подтверждена. Войдите в аккаунт.' : 'Пароль обновлён. Войдите снова.');
      setMode('login');
    }
  }

  return <section className="panel">
    <h2>{modes[mode]}</h2>
    {notice && <p role="status">{notice}</p>}
    <form className="form-grid" key={mode} onSubmit={(event) => void send(event)}>
      {['login', 'register', 'forgot'].includes(mode) &&
        <label>Электронная почта<input type="email" name="email" autoComplete="email" required maxLength={254} /></label>}
      {(mode === 'verify' || mode === 'reset') &&
        <label>Код из письма<input name="token" autoComplete="one-time-code" required maxLength={36} /></label>}
      {['login', 'register', 'reset'].includes(mode) &&
        <label>Пароль<input type="password" name="password" required minLength={12} maxLength={128}
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></label>}
      <button className="primary" disabled={pending}>{mode === 'login' ? 'Войти' : 'Отправить'}</button>
    </form>
    <div className="actions">{Object.entries(modes).filter(([id]) => id !== mode).map(([id, label]) =>
      <button key={id} disabled={pending} onClick={() => { setNotice(''); setMode(id as Mode); }}>{label}</button>)}</div>
  </section>;
}

export function Profile({ settings, sessions, pending, save, logout, revoke, download, remove }: {
  settings: Settings; sessions: ActiveSession[]; pending: boolean;
  save: (settings: Settings) => void; logout: () => void; revoke: (session: ActiveSession) => void;
  download: () => void; remove: (password: string) => void;
}) {
  const [confirm, setConfirm] = useState(false);
  return <div className="sections">
    <section className="panel"><h2>Настройки</h2>
      <form className="form-grid" onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        save({
          timezone: String(data.get('timezone')).trim(), language: data.get('language') as Settings['language'],
          week_start: Number(data.get('week_start')) as Settings['week_start'],
          gamification: data.has('gamification'),
        });
      }}>
        <label>Часовой пояс (IANA)<input name="timezone" defaultValue={settings.timezone} required maxLength={64} /></label>
        <label>Язык дат<select name="language" defaultValue={settings.language}><option value="ru">Русский</option><option value="en">English</option></select></label>
        <label>Начало недели<select name="week_start" defaultValue={settings.week_start}><option value="1">Понедельник</option><option value="0">Воскресенье</option></select></label>
        <label className="inline"><input name="gamification" type="checkbox" defaultChecked={settings.gamification} />Показывать геймификацию, когда она появится</label>
        <button className="primary" disabled={pending}>Сохранить настройки</button>
      </form>
    </section>
    <section className="panel"><h2>Активные сессии</h2>
      <ul>{sessions.map((session) => <li key={session.id}>
        <span>{session.current ? 'Текущая сессия' : 'Другая сессия'} · до {new Date(session.expires_at).toLocaleString(settings.language, { timeZone: settings.timezone })}</span>
        {!session.current && <button disabled={pending} onClick={() => revoke(session)}>Завершить сессию</button>}
      </li>)}</ul>
      <button disabled={pending} onClick={logout}>Выйти</button>
    </section>
    <section className="panel"><h2>Управление данными</h2>
      <div className="actions"><button disabled={pending} onClick={download}>Скачать мои данные</button>
        <button disabled={pending} onClick={() => setConfirm(true)}>Удалить аккаунт</button></div>
      {confirm && <form className="form-grid" onSubmit={(event) => {
        event.preventDefault();
        remove(String(new FormData(event.currentTarget).get('password')));
      }}>
        <p>Аккаунт, задачи и сессии будут удалены из рабочей базы.</p>
        <label>Подтвердите пароль<input name="password" type="password" required maxLength={128} autoComplete="current-password" /></label>
        <div className="actions"><button disabled={pending}>Подтвердить удаление</button>
          <button type="button" disabled={pending} onClick={() => setConfirm(false)}>Отмена</button></div>
      </form>}
    </section>
  </div>;
}
