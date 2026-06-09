// Чистая логика Decision Log — без DOM и сети, чтобы её можно было покрыть тестами.
// Используется и фронтом (app.js), и тестами (tests/logic.test.js).

// Достать invite-код из query-строки (?join=abc). Возвращает код или null.
export function parseInviteCode(search) {
  if (typeof search !== "string") return null;
  const q = search.startsWith("?") ? search.slice(1) : search;
  for (const pair of q.split("&")) {
    const [k, v] = pair.split("=");
    if (k === "join" && v) {
      const code = decodeURIComponent(v).trim().toLowerCase();
      // код — это hex; отсекаем мусор
      return /^[0-9a-f]{8,64}$/.test(code) ? code : null;
    }
  }
  return null;
}

// Простая проверка e-mail (для входа по ссылке на почту).
export function isValidEmail(email) {
  const e = (email || "").trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
}

// Разрешённые домены для входа (синхронно с триггером enforce_email_domain в schema.sql).
// tutu.ru — основной корпоративный домен (показывается в UI), tootravel.com — второй рабочий.
export const ALLOWED_DOMAINS = ["tutu.ru", "tootravel.com"];
export function emailDomain(email) {
  return ((email || "").trim().toLowerCase().split("@")[1]) || "";
}
export function isAllowedEmailDomain(email, domains) {
  return (domains || []).includes(emailDomain(email));
}

// Допустимые статусы решения и их русские подписи.
export const STATUSES = ["proposed", "decided", "superseded"];
export function statusLabel(status) {
  return { proposed: "Предложено", decided: "Принято", superseded: "Заменено" }[status] || status;
}

// Валидация формы решения. Возвращает { ok, error }.
export function validateDecision({ title, decision, status } = {}) {
  const t = (title || "").trim();
  const d = (decision || "").trim();
  if (t.length < 1) return { ok: false, error: "Заголовок обязателен" };
  if (t.length > 140) return { ok: false, error: "Заголовок длиннее 140 символов" };
  if (d.length < 1) return { ok: false, error: "Текст решения обязателен" };
  if (d.length > 4000) return { ok: false, error: "Решение длиннее 4000 символов" };
  if (status && !STATUSES.includes(status)) return { ok: false, error: "Неверный статус" };
  return { ok: true, error: null };
}

// Дата ISO/Date → дд.мм.гггг (ru). Пустое/битое → "".
export function formatDate(value) {
  if (!value) return "";
  const d = value instanceof Date ? value : new Date(value);
  if (isNaN(d.getTime())) return "";
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`;
}

// Сортировка решений: сначала свежие по дате решения, затем по времени создания.
export function sortDecisions(list) {
  return [...(list || [])].sort((a, b) => {
    const byDate = String(b.decided_on || "").localeCompare(String(a.decided_on || ""));
    if (byDate !== 0) return byDate;
    return String(b.created_at || "").localeCompare(String(a.created_at || ""));
  });
}

// Поиск + фильтр по статусу. Поиск — по заголовку, контексту и тексту решения (регистронезависимо).
// status: "all" | один из STATUSES. Возвращает НОВЫЙ массив (не мутирует вход).
export function filterDecisions(list, { query = "", status = "all" } = {}) {
  const q = String(query || "").trim().toLowerCase();
  return (list || []).filter((d) => {
    if (status && status !== "all" && d.status !== status) return false;
    if (!q) return true;
    const hay = [d && d.title, d && d.context, d && d.decision]
      .map((s) => String(s || "").toLowerCase()).join(" ");
    return hay.includes(q);
  });
}

// Кто может редактировать/удалять решение: его автор или владелец команды.
// Совпадает с RLS-политикой dec_del и проверкой прав в RPC update_decision.
export function canManageDecision(decision, userId, role) {
  if (!decision || !userId) return false;
  return decision.created_by === userId || role === "owner";
}

// Экранирование для безопасной вставки в innerHTML (защита от XSS в пользовательском тексте).
export function escapeHtml(str) {
  return String(str == null ? "" : str)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// Собрать ссылку-приглашение из базового URL и кода.
export function buildInviteLink(origin, pathname, code) {
  const base = `${origin || ""}${pathname || ""}`.replace(/[?#].*$/, "");
  return `${base}?join=${encodeURIComponent(code)}`;
}

// Выбрать активный workspace: сохранить прежний, если в нём есть доступ;
// иначе первый, где есть роль; иначе первый из списка; иначе null.
export function pickWorkspaceId(prevId, roles, workspaces) {
  const r = roles || {};
  if (prevId && r[prevId]) return prevId;
  const list = workspaces || [];
  const owned = list.find((w) => r[w.id]);
  return (owned && owned.id) || (list[0] && list[0].id) || null;
}

// Собрать параметры RPC create_decision (имена обязаны совпадать со schema.sql).
export function createDecisionParams(wsId, payload, decidedOn) {
  const p = payload || {};
  return {
    p_ws: wsId,
    p_title: p.title || "",
    p_context: p.context || "",
    p_decision: p.decision || "",
    p_status: p.status || "decided",
    p_decided_on: decidedOn || null,
  };
}

// Собрать параметры RPC update_decision (правка существующего решения, имена — из schema.sql).
export function updateDecisionParams(id, payload, decidedOn) {
  const p = payload || {};
  return {
    p_id: id,
    p_title: p.title || "",
    p_context: p.context || "",
    p_decision: p.decision || "",
    p_status: p.status || "decided",
    p_decided_on: decidedOn || null,
  };
}

// Отрендерить решение в безопасный HTML. Статус белится по enum (не через escape в class).
// opts: { authorName?: string, canManage?: boolean } — автор и кнопки управления (правка/удаление).
export function renderDecision(d, opts = {}) {
  const status = STATUSES.includes(d && d.status) ? d.status : "decided";
  const id = escapeHtml(d && d.id);
  const ctx = d && d.context
    ? `<div class="decision__context">${escapeHtml(d.context)}</div>` : "";
  const author = opts.authorName
    ? `<span class="decision__author">${escapeHtml(opts.authorName)}</span>` : "";
  const actions = opts.canManage
    ? `<div class="decision__actions">
        <button class="icon-btn" type="button" data-edit="${id}" title="Изменить">Изменить</button>
        <button class="icon-btn icon-btn--danger" type="button" data-del="${id}" title="Удалить">Удалить</button>
      </div>` : "";
  return `<article class="decision" data-id="${id}">
    <div class="decision__top">
      <h3 class="decision__title">${escapeHtml(d && d.title)}</h3>
      <span class="chip chip--${status}">${escapeHtml(statusLabel(status))}</span>
    </div>
    ${ctx}
    <div class="decision__body">${escapeHtml(d && d.decision)}</div>
    <div class="decision__meta">
      <span class="decision__date">${formatDate(d && d.decided_on)}</span>
      ${author}
      ${actions}
    </div>
  </article>`;
}
