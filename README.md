# Decision Log · Туту

Командный журнал решений «по ссылке»: фиксируем *что решили*, *почему* и *статус*.
Статический фронт (GitHub Pages) + Supabase (Postgres + RLS + RPC + magic-link auth).

Собран навыком `web-tool-builder` как тест архетипа. Оформление — в стиле tutu.ru (violet `#6B58FC`).

## Стек
- Фронт: чистые HTML/CSS/JS, без сборки. `supabase-js` с CDN.
- Бэкенд: Supabase. Вся логика и безопасность — в `supabase/schema.sql` (RLS + RPC).
- Хостинг: GitHub Pages (`.github/workflows/pages.yml`).

## Структура
```
index.html        UI (стиль Туту)
styles.css        дизайн-система Туту
src/logic.js      чистая логика (покрыта тестами)
src/app.js        auth + CRUD через Supabase
src/config.js     публичный конфиг (URL + publishable key) — БЕЗ секретов
supabase/schema.sql  таблицы + RLS + RPC (закалённый шаблон)
tests/            node --test на logic.js
```

## Тесты
```
npm test          # node --test → 18/18
```

## Запуск локально (smoke)
1. Заполни `src/config.js` (Supabase URL + publishable key).
2. Подними статику: `npx serve .` или `python -m http.server 8000`.
3. Открой `http://localhost:8000`, введи корпопочту (`@tutu.ru` / `@tootravel.com`), войди по ссылке
   из письма (magic-link), создай команду, добавь решение.
   ⚠️ В Supabase Auth → URL Configuration добавь `http://localhost:8000` в Redirect URLs.

## Деплой
`git push` в `main` → GitHub Actions публикует на Pages. Не забудь добавить live-URL
в Supabase Auth → URL Configuration (Site URL + Redirect URLs).

## Безопасность
- `service_role`-ключ НИКОГДА не во фронте — только `publishable`.
- Граница доступа — RLS, не клиент. Запись только через RPC.
- Инвайт-ссылка со сроком 14 дней + ротация (`rotate_invite`).
