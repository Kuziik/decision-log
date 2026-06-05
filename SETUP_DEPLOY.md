# Пошаговый запуск Decision Log (для Natali)

Порядок важен: сначала Supabase (получим URL для Google), потом GitHub (получим адрес сайта),
потом Google (нужны оба адреса), в конце — настройки Auth в Supabase. Я веду на каждом шаге.

---

## ЧАСТЬ A — Supabase (5 мин)

1. Зайди на **supabase.com** → Sign in (можно через GitHub) → **New project**.
   - Name: `decision-log`
   - Database Password: придумай и сохрани (понадобится редко)
   - Region: **Frankfurt (eu-central-1)** (ближе к РФ)
   - → Create new project, подожди ~2 мин пока поднимется.
2. **Project Settings → API** → скопируй два значения:
   - **Project URL** (вид `https://xxxx.supabase.co`)
   - **Publishable / anon key** (длинная строка) — это ПУБЛИЧНЫЙ ключ, его можно в код.
   - ⛔ `service_role` ключ НЕ трогаем и НИКУДА не копируем.
   - 👉 Пришли мне оба значения — я впишу их в `src/config.js`.
3. **SQL Editor → New query** → открой файл `supabase/schema.sql`, скопируй ВЕСЬ текст,
   вставь в редактор → **Run**. Должно выполниться без ошибок (создаст таблицы + RLS + RPC).

---

## ЧАСТЬ B — GitHub репозиторий (5 мин)

1. На **github.com** → New repository → имя `decision-log` → **Public** → Create.
2. Запушить код (я подготовлю команды; или загрузить файлы через UI).
3. Repo **Settings → Pages → Source = GitHub Actions**.
   - После пуша workflow сам опубликует сайт.
   - Адрес будет: `https://<твой-логин>.github.io/decision-log/`
   - 👉 Скажи мне твой GitHub-логин — он нужен для настройки Google и Supabase.

---

## ЧАСТЬ C — Google OAuth (10 мин)

1. **console.cloud.google.com** → создай/выбери проект.
2. **APIs & Services → OAuth consent screen**:
   - User type: **External** → Create
   - App name: `Decision Log`, support email — твой
   - **Test users** → добавь СВОЙ e-mail и e-mail второго аккаунта (для теста вступления по ссылке)
   - Save (можно не публиковать — для теста хватит режима Testing)
3. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - Application type: **Web application**
   - **Authorized JavaScript origins:**
     - `http://localhost:8000`
     - `https://<твой-логин>.github.io`
   - **Authorized redirect URIs:**
     - `https://<твой-supabase>.supabase.co/auth/v1/callback`  ← из Части A
   - Create → скопируй **Client ID** и **Client secret**.

---

## ЧАСТЬ D — связать Google ↔ Supabase (3 мин)

1. Supabase → **Authentication → Sign In / Providers → Google** → Enable:
   - вставь **Client ID** и **Client Secret** из Части C → Save.
2. Supabase → **Authentication → URL Configuration**:
   - **Site URL:** `https://<твой-логин>.github.io/decision-log/`
   - **Redirect URLs** (Add):
     - `http://localhost:8000`
     - `https://<твой-логин>.github.io/decision-log/`

---

## ЧАСТЬ E — локальный smoke (со мной, ДО публикации)

1. Я впишу твои URL+ключ в `src/config.js`.
2. Локально подниму статику и проверим: вход Google → создать команду → скопировать ссылку →
   вторым аккаунтом вступить по ссылке → оба видят общие решения, чужое не видно.
3. Только после зелёного smoke — `git push` → сайт live → smoke на live-URL.

---

### Что прислать мне, чтобы я продолжил
- [ ] Supabase **Project URL** + **publishable key** (Часть A.2)
- [ ] Твой **GitHub-логин** (Часть B.3)
- [ ] Подтверждение, что `schema.sql` выполнился без ошибок (Часть A.3)

Дальше я впишу конфиг, подготовлю git-команды и проведу smoke.
