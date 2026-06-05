# Пошаговый запуск Decision Log (для Natali)

> **Auth = magic-link** (ссылка для входа приходит на корпоративную почту `@tutu.ru` или `@tootravel.com`).
> Google OAuth не используется — пивот 2026-06-04: меньше настроек (не нужен Google Cloud
> проект вообще), а доменное ограничение всё равно живёт в БД-триггере `enforce_email_domain`.

---

## ЧАСТЬ A — Supabase ✅ СДЕЛАНО

1. ✅ Проект создан: `decision-log_by Kuziik` (`zjyrafliockbajswgsxz`, Frankfurt).
2. ✅ Project URL + publishable key вписаны в `src/config.js`.
   - ⛔ `service_role` ключ НЕ трогаем и НИКУДА не копируем.
3. ✅ `supabase/schema.sql` применена (2026-06-05, через Supabase MCP, миграции
   `initial_schema_decision_log` + `security_hardening_advisors`).
   RLS-смоук в БД: аноним не видит строк и не может вызвать RPC, чужак не пишет в чужой workspace.

---

## ЧАСТЬ B — GitHub репозиторий

1. ✅ `git init` + первый коммит (`c91d972`).
2. Создать репо `decision-log` (Public) у аккаунта **Kuziik** — делаем через `gh` CLI.
3. `git push` → workflow `.github/workflows/pages.yml` сам опубликует сайт.
4. Repo **Settings → Pages → Source = GitHub Actions** (через `gh api` или руками).
   - Адрес сайта: `https://kuziik.github.io/decision-log/`

---

## ЧАСТЬ C — Auth-настройки Supabase (magic-link)

1. **Authentication → Sign In / Providers → Email**: включён по умолчанию — проверить,
   что **Enable Email provider = ON** (пароль не нужен, используем только OTP-ссылку).
2. **Authentication → URL Configuration**:
   - **Site URL:** `https://kuziik.github.io/decision-log/`
   - **Redirect URLs** (Add):
     - `http://localhost:8000`
     - `https://kuziik.github.io/decision-log/`
3. ⚠️ **Лимит писем:** встроенная почта Supabase шлёт всего несколько писем в час —
   для пилота на 3–5 человек хватает, для команды побольше подключим свой SMTP (v2).

---

## ЧАСТЬ D — Smoke (локально → live)

1. Локально: `python -m http.server 8000` в папке проекта → `http://localhost:8000` →
   ввести корпопочту → войти по ссылке из письма → создать команду → скопировать инвайт →
   вторым аккаунтом вступить по `?join=<code>` → оба видят общие решения, чужое не видно.
2. Только после зелёного локального smoke — push → Pages live → повторить smoke на live-URL.

---

### Чек-лист текущего статуса

- [x] Supabase проект + ключи в config.js
- [x] schema.sql применена + hardening
- [x] Тесты 18/18, RLS-смоук в БД 3/3
- [x] git commit
- [ ] GitHub repo + push (Часть B.2–B.4)
- [ ] Auth URL Configuration (Часть C.2)
- [ ] Smoke live (Часть D)
