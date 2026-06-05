-- ============================================================================
-- Decision Log (Туту) — Supabase schema.
-- Применена через Supabase MCP (apply_migration) 2026-06-05:
--   миграции initial_schema_decision_log + security_hardening_advisors.
-- Скрипт ИДЕМПОТЕНТЕН — можно безопасно прогонять повторно (SQL Editor / MCP).
-- Архетип: статика + Supabase + RLS + RPC. Слабости splitwise исправлены.
-- ⛔ service_role-ключ НИКОГДА не клади во фронт — только publishable.
-- ============================================================================

-- ── Профили (1:1 c auth.users) ──────────────────────────────────────────────
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 80),
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ── Workspace (= команда) ───────────────────────────────────────────────────
create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner','member')),
  joined_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

-- ⚑ ФИКС 1 vs splitwise: инвайт со СРОКОМ ЖИЗНИ и возможностью ОТЗЫВА
create table if not exists public.invites (
  code text primary key default lower(encode(gen_random_bytes(12),'hex')), -- 96 бит
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete restrict,
  expires_at timestamptz not null default (now() + interval '14 days'),
  revoked boolean not null default false,
  created_at timestamptz not null default now()
);

-- ── Решения ──────────────────────────────────────────────────────────────────
create table if not exists public.decisions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 140),
  context text check (char_length(context) <= 4000),  -- почему / фон (необязательно)
  decision text not null check (char_length(decision) between 1 and 4000), -- что решили
  status text not null default 'decided' check (status in ('proposed','decided','superseded')),
  decided_on date not null default current_date,
  created_by uuid not null references auth.users(id) on delete restrict, -- ⚑ аудит автора
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ── updated_at (⚑ search_path задан — advisor lint 0011) ─────────────────────
create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = public as $$
begin new.updated_at = now(); return new; end; $$;
drop trigger if exists workspaces_touch on public.workspaces;
create trigger workspaces_touch before update on public.workspaces
  for each row execute function public.touch_updated_at();
drop trigger if exists decisions_touch on public.decisions;
create trigger decisions_touch before update on public.decisions
  for each row execute function public.touch_updated_at();

-- ── Авто-профиль и авто-owner (⚑ search_path задан) ──────────────────────────
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name, avatar_url)
  values (new.id,
    coalesce(nullif(new.raw_user_meta_data->>'full_name',''),
             nullif(new.raw_user_meta_data->>'name',''),
             split_part(new.email,'@',1), 'Пользователь'),
    new.raw_user_meta_data->>'avatar_url')
  on conflict (id) do nothing;
  return new;
end; $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ⚑ Ограничение регистрации по домену: пускаем только корпоративную почту.
-- ⚙️ Чтобы добавить домены — впиши их в массив allowed.
create or replace function public.enforce_email_domain()
returns trigger language plpgsql security definer set search_path = public as $$
declare allowed text[] := array['tutu.ru','tootravel.com'];
begin
  if new.email is null or split_part(lower(new.email), '@', 2) <> all(allowed) then
    raise exception 'Регистрация доступна только для сотрудников Tutu (корпоративная почта)';
  end if;
  return new;
end; $$;
drop trigger if exists enforce_email_domain on auth.users;
create trigger enforce_email_domain before insert on auth.users
  for each row execute function public.enforce_email_domain();

create or replace function public.handle_new_workspace()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.workspace_members (workspace_id, user_id, role)
  values (new.id, new.created_by, 'owner') on conflict do nothing;
  return new;
end; $$;
drop trigger if exists on_workspace_created on public.workspaces;
create trigger on_workspace_created after insert on public.workspaces
  for each row execute function public.handle_new_workspace();

-- ── Хелперы членства (⚑ SECURITY DEFINER → нет рекурсии RLS) ──────────────────
create or replace function public.is_member(p_ws uuid, p_uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_uid is not null and exists (
    select 1 from public.workspace_members where workspace_id = p_ws and user_id = p_uid);
$$;
create or replace function public.is_owner(p_ws uuid, p_uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_uid is not null and exists (
    select 1 from public.workspace_members
    where workspace_id = p_ws and user_id = p_uid and role = 'owner');
$$;
create or replace function public.shares_ws(p_a uuid, p_b uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_a is not null and p_b is not null and (p_a = p_b or exists (
    select 1 from public.workspace_members a
    join public.workspace_members b on b.workspace_id = a.workspace_id
    where a.user_id = p_a and b.user_id = p_b));
$$;

-- ── RLS: включаем на КАЖДОЙ таблице ──────────────────────────────────────────
alter table public.profiles          enable row level security;
alter table public.workspaces        enable row level security;
alter table public.workspace_members enable row level security;
alter table public.invites           enable row level security;
alter table public.decisions         enable row level security;

drop policy if exists profiles_sel on public.profiles;
create policy profiles_sel on public.profiles for select to authenticated
  using (public.shares_ws((select auth.uid()), id));
drop policy if exists profiles_ins on public.profiles;
create policy profiles_ins on public.profiles for insert to authenticated
  with check (id = (select auth.uid()));
drop policy if exists profiles_upd on public.profiles;
create policy profiles_upd on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

drop policy if exists ws_sel on public.workspaces;
create policy ws_sel on public.workspaces for select to authenticated
  using (created_by = (select auth.uid()) or public.is_member(id,(select auth.uid())));
drop policy if exists ws_ins on public.workspaces;
create policy ws_ins on public.workspaces for insert to authenticated
  with check (created_by = (select auth.uid()));
drop policy if exists ws_upd on public.workspaces;
create policy ws_upd on public.workspaces for update to authenticated
  using (public.is_owner(id,(select auth.uid()))) with check (public.is_owner(id,(select auth.uid())));
drop policy if exists ws_del on public.workspaces;
create policy ws_del on public.workspaces for delete to authenticated
  using (created_by = (select auth.uid()));

drop policy if exists wm_sel on public.workspace_members;
create policy wm_sel on public.workspace_members for select to authenticated
  using (public.is_member(workspace_id,(select auth.uid())));
drop policy if exists wm_del on public.workspace_members;
create policy wm_del on public.workspace_members for delete to authenticated
  using ((user_id = (select auth.uid()) and role = 'member')
         or public.is_owner(workspace_id,(select auth.uid())));
-- INSERT в members нет → вступление только через RPC join_by_invite

drop policy if exists inv_sel on public.invites;
create policy inv_sel on public.invites for select to authenticated
  using (public.is_owner(workspace_id,(select auth.uid())));
drop policy if exists inv_ins on public.invites;
create policy inv_ins on public.invites for insert to authenticated
  with check (public.is_owner(workspace_id,(select auth.uid())) and created_by = (select auth.uid()));
drop policy if exists inv_upd on public.invites;
create policy inv_upd on public.invites for update to authenticated
  using (public.is_owner(workspace_id,(select auth.uid())));

-- decisions: член ЧИТАЕТ. ⚑ ФИКС 2: прямого INSERT/UPDATE нет — только через RPC.
drop policy if exists dec_sel on public.decisions;
create policy dec_sel on public.decisions for select to authenticated
  using (public.is_member(workspace_id,(select auth.uid())));
drop policy if exists dec_del on public.decisions;
create policy dec_del on public.decisions for delete to authenticated
  using (created_by = (select auth.uid()) or public.is_owner(workspace_id,(select auth.uid())));

-- ── RPC: вступление по инвайту (⚑ срок + отзыв) ───────────────────────────────
create or replace function public.join_by_invite(p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_ws uuid;
        v_code text := lower(regexp_replace(trim(coalesce(p_code,'')),'[[:space:]]+','','g'));
begin
  if v_uid is null then raise exception 'Not authenticated'; end if;
  select workspace_id into v_ws from public.invites
    where code = v_code and revoked = false and expires_at > now();
  if v_ws is null then raise exception 'Приглашение недействительно, отозвано или истекло'; end if;
  insert into public.workspace_members (workspace_id, user_id, role)
    values (v_ws, v_uid, 'member') on conflict do nothing;
  return v_ws;
end; $$;

-- ⚑ ротация/отзыв инвайта (закрывает утёкшую ссылку)
create or replace function public.rotate_invite(p_ws uuid)
returns text language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_code text;
begin
  if v_uid is null then raise exception 'Not authenticated'; end if;
  if not public.is_owner(p_ws, v_uid) then raise exception 'Только владелец может ротировать ссылку'; end if;
  update public.invites set revoked = true where workspace_id = p_ws and revoked = false;
  insert into public.invites (workspace_id, created_by) values (p_ws, v_uid) returning code into v_code;
  return v_code;
end; $$;

-- удобный RPC: создать workspace и сразу вернуть инвайт-код
create or replace function public.create_workspace(p_name text)
returns table(workspace_id uuid, invite_code text)
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_ws uuid; v_code text;
begin
  if v_uid is null then raise exception 'Not authenticated'; end if;
  if trim(coalesce(p_name,'')) = '' then raise exception 'Название команды обязательно'; end if;
  insert into public.workspaces (name, created_by) values (trim(p_name), v_uid) returning id into v_ws;
  insert into public.invites (workspace_id, created_by) values (v_ws, v_uid) returning code into v_code;
  return query select v_ws, v_code;
end; $$;

-- ── RPC: создать / обновить решение (серверная валидация) ─────────────────────
create or replace function public.create_decision(
  p_ws uuid, p_title text, p_context text, p_decision text, p_status text, p_decided_on date)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_id uuid; v_status text := coalesce(nullif(trim(p_status),''),'decided');
begin
  if v_uid is null then raise exception 'Not authenticated'; end if;
  if not public.is_member(p_ws, v_uid) then raise exception 'Вы не член этой команды'; end if;
  if trim(coalesce(p_title,'')) = '' then raise exception 'Заголовок обязателен'; end if;
  if trim(coalesce(p_decision,'')) = '' then raise exception 'Текст решения обязателен'; end if;
  if v_status not in ('proposed','decided','superseded') then raise exception 'Неверный статус'; end if;
  insert into public.decisions (workspace_id, title, context, decision, status, decided_on, created_by)
  values (p_ws, trim(p_title), nullif(trim(coalesce(p_context,'')),''), trim(p_decision),
          v_status, coalesce(p_decided_on, current_date), v_uid)
  returning id into v_id;
  return v_id;
end; $$;

-- ⚑ ФИКС 2: правка только через RPC (пере-валидация), не прямым UPDATE
create or replace function public.update_decision(
  p_id uuid, p_title text, p_context text, p_decision text, p_status text, p_decided_on date)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_ws uuid; v_creator uuid;
        v_status text := coalesce(nullif(trim(p_status),''),'decided');
begin
  if v_uid is null then raise exception 'Not authenticated'; end if;
  select workspace_id, created_by into v_ws, v_creator from public.decisions where id = p_id;
  if v_ws is null then raise exception 'Решение не найдено'; end if;
  if not (v_creator = v_uid or public.is_owner(v_ws, v_uid)) then raise exception 'Нет прав'; end if;
  if trim(coalesce(p_title,'')) = '' then raise exception 'Заголовок обязателен'; end if;
  if trim(coalesce(p_decision,'')) = '' then raise exception 'Текст решения обязателен'; end if;
  if v_status not in ('proposed','decided','superseded') then raise exception 'Неверный статус'; end if;
  update public.decisions set
    title = trim(p_title), context = nullif(trim(coalesce(p_context,'')),''),
    decision = trim(p_decision), status = v_status, decided_on = coalesce(p_decided_on, decided_on)
  where id = p_id;
end; $$;

-- ── Права на RPC: отобрать у anon/public, выдать только authenticated ─────────
revoke execute on function public.join_by_invite(text)                       from public, anon;
revoke execute on function public.rotate_invite(uuid)                        from public, anon;
revoke execute on function public.create_workspace(text)                     from public, anon;
revoke execute on function public.create_decision(uuid,text,text,text,text,date) from public, anon;
revoke execute on function public.update_decision(uuid,text,text,text,text,date) from public, anon;
grant  execute on function public.join_by_invite(text)                       to authenticated;
grant  execute on function public.rotate_invite(uuid)                        to authenticated;
grant  execute on function public.create_workspace(text)                     to authenticated;
grant  execute on function public.create_decision(uuid,text,text,text,text,date) to authenticated;
grant  execute on function public.update_decision(uuid,text,text,text,text,date) to authenticated;

-- ── Hardening по security advisors (2026-06-05) ───────────────────────────────
-- Триггерные функции не должны быть вызываемыми через REST вообще
revoke execute on function public.touch_updated_at()     from public, anon, authenticated;
revoke execute on function public.handle_new_user()      from public, anon, authenticated;
revoke execute on function public.enforce_email_domain() from public, anon, authenticated;
revoke execute on function public.handle_new_workspace() from public, anon, authenticated;
-- Хелперы членства: anon им не нужен; authenticated ОСТАВЛЯЕМ —
-- RLS-политики выполняются с правами вызывающего и требуют EXECUTE
revoke execute on function public.is_member(uuid,uuid) from public, anon;
revoke execute on function public.is_owner(uuid,uuid)  from public, anon;
revoke execute on function public.shares_ws(uuid,uuid) from public, anon;
