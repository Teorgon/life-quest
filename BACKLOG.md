# Backlog — release gates

See SPEC.md for full acceptance criteria. IDs are proposed, not implemented. E0 only upon explicit owner approval; other phases remain queued, not authorized.

| ID | Task | Dependencies | Acceptance evidence |
|---|---|---|---|
| E0-01 | Inspect empty repository/environment; ADR stack, README, gitignore, env.example, folder layout | none | no unrelated files touched; tool versions documented |
| E0-02 | PostgreSQL compose, initial migrations, API health endpoint, test DB | E0-01 | fresh migration and health smoke test |
| E0-03 | Local test-account authentication and task data access (not public registration) | E0-02 | two users cannot read/update each other's tasks; invalid session rejected |
| E0-04 | Task CRUD, status/priority/date, server version, idempotency | E0-03 | integration tests for duplicate creates, conflicts, completion/undo, timezone views |
| E0-05 | Responsive task UI and Today view, loading/error/empty states, design tokens | E0-04 (mock contract work can precede) | real local API, persisted data, screenshots at mobile/desktop widths |
| E0-06 | CI, E2E, smoke, progress report and limitations | E0-02–05 | build + lint + typecheck + unit + integration + E2E results; stop for approval |
| E1-01 | Registration, verified email and reset via dev mail, session controls | E0 gate | auth tests, rate limiting, CSRF, isolation |
| E1-02 | Views, categories, calendar, settings, online refresh/conflicts | E1-01 | two client scenarios, date-only/timezone tests |
| E1-03 | Export/delete account, backup/restore, PWA installability | E1-01/02 | restore drill and platform check; stop |
| E2-01 | Goals and relations/progress | E1 gate | progress recomputes after changes |
| E2-02 | Habits, schedules and streaks | E1 gate | fixed-date tests, uniqueness, skips, undo |
| E2-03 | Dashboard and basic charts | E2-01/02 | real aggregates, empty states; personal trial; stop |
| E3-01 | XP ledger, levels, achievements | E2 gate | no duplicate XP, undo and replay tests |
| E3-02 | Repeat tasks and reminder outbox | E2 gate | restart/DST/idempotency and failure tests |
| E3-03 | Private beta hardening, onboarding and approved graphics | E3-01/02 | security, privacy, accessibility and device checks; owner approval to invite |
| E4-01 | Feedback/retention, onboarding improvements, payment validation | E3 gate | evidence of demand, safe staging; no charges without approval |
| E5-01 | Commercial release, support and store decisions | E4 gate | owner approval + legal/security/ops gates |

## Test matrix minimum
- E0: two accounts, duplicate create, concurrent update conflict, invalid status, empty title, date-only and timed tasks, today view, failed network, persisted reload, mobile/desktop viewport.
- E1+: expired/revoked sessions, password reset reuse, rate limits, CSRF, export/delete, device 1 change visible on device 2 after refresh, backup restore.
- E2+: habit schedule gaps and today grace, duplicates, leap day, timezone/DST, no denominator, goal no tasks, archive and undo.
- E3+: repeated completion events, XP undo/re-completion, retry/restart schedule, notifications without duplicate outbox rows, opt-out.
