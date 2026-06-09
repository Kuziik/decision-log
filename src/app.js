// Decision Log — клиентская IO-оболочка. Безопасность — RLS в БД (не клиент!).
// Вся чистая логика → logic.js (под тестами). Этот файл — только DOM/сеть и состояния,
// поэтому покрыт smoke-тестом (Playwright/headless), а не unit-тестами.
//
// Главный инвариант надёжности: в любой момент видно РОВНО ОДНО состояние —
// login | loading | app | error. Сбои НЕ исчезают молча (как было с тостом-ошибкой,
// дававшим «белый лист»): фатальные → экран error с «Повторить», действия → баннер.
import {
  parseInviteCode, validateDecision, sortDecisions, buildInviteLink, isValidEmail,
  pickWorkspaceId, createDecisionParams, updateDecisionParams, renderDecision,
  filterDecisions, canManageDecision, isAllowedEmailDomain, ALLOWED_DOMAINS,
} from "./logic.js";

const { createClient } = window.supabase || {}, cfg = window.APP_CONFIG || {};
if (!createClient || !cfg.supabaseUrl || !cfg.supabasePublishableKey) {
  document.body.innerHTML =
    '<p style="padding:24px;font-family:sans-serif">Ошибка инициализации: проверьте config.js и vendor/supabase.js.</p>';
  throw new Error("init failed");
}
const sb = createClient(cfg.supabaseUrl, cfg.supabasePublishableKey);
const $ = (id) => document.getElementById(id);
const state = { user: null, roles: {}, wsId: null, decisions: [], profiles: {},
  filter: { query: "", status: "all" }, editingId: null };
const redirectTo = () => location.origin + location.pathname;

// ── Состояния экрана: показываем ровно одно ───────────────────────────────────
const VIEWS = ["loginView", "loadingView", "errorView", "appView"];
function setView(name) {
  VIEWS.forEach((v) => $(v).classList.toggle("hidden", v !== name));
  $("userArea").classList.toggle("hidden", name !== "appView");
}
function fatalError(msg) {
  $("errorText").textContent = msg || "Неизвестная ошибка. Попробуйте обновить страницу.";
  setView("errorView");
}
// Не-фатальная ошибка действия — постоянный баннер (не исчезает сам).
function showError(msg) {
  $("errorBannerText").textContent = msg || "Что-то пошло не так";
  $("errorBanner").classList.remove("hidden");
}
function clearError() { $("errorBanner").classList.add("hidden"); }
function toast(msg) {
  const t = Object.assign(document.createElement("div"), { className: "toast", textContent: msg });
  document.body.appendChild(t); setTimeout(() => t.remove(), 3000);
}

// ── Auth ──────────────────────────────────────────────────────────────────────
$("loginBtn").onclick = async () => {
  const email = ($("loginEmail").value || "").trim();
  if (!isValidEmail(email)) return showError("Введите корректную почту");
  if (!isAllowedEmailDomain(email, ALLOWED_DOMAINS))
    return showError(`Вход только с корпоративной почты @${ALLOWED_DOMAINS[0]}`);
  clearError();
  $("loginBtn").disabled = true;
  try {
    const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: redirectTo() } });
    if (error) return showError(error.message);
    $("loginHint").classList.remove("hidden");
  } catch (e) {
    showError(e.message || "Не удалось отправить ссылку");
  } finally {
    $("loginBtn").disabled = false;
  }
};
$("logoutBtn").onclick = async () => { await sb.auth.signOut(); location.replace(redirectTo()); };
$("retryBtn").onclick = () => bootstrap();
$("errorBannerClose").onclick = () => clearError();

sb.auth.onAuthStateChange((_e, session) => {
  state.user = session?.user || null;
  // ⚠️ КРИТИЧНО: НЕ вызываем sb.from()/sb.rpc() напрямую из этого колбэка.
  // supabase-js держит auth-lock на время выполнения колбэка; вложенный запрос
  // (которому нужен токен) ждёт тот же lock → ДЕДЛОК → «вечная загрузка» / «белый лист»
  // после входа по magic-link. Откладываем работу из-под лока на следующий тик.
  setTimeout(route, 0);
});
sb.auth.getSession()
  .then(({ data }) => { state.user = data.session?.user || null; route(); })
  .catch((e) => fatalError(e.message || "Не удалось проверить сессию"));

// route() решает экран по факту авторизации; bootstrap() грузит данные приложения.
// Грузим данные ОДИН раз на пользователя: token-refresh и повторные события не должны
// сбрасывать экран обратно на «загрузку» (иначе мигание/залипание на лоадере).
let loadedUid = null;
function route() {
  const uid = state.user?.id || null;
  if (!uid) { loadedUid = null; return setView("loginView"); }
  if (uid === loadedUid) return; // тот же юзер уже загружен — ничего не перезагружаем
  loadedUid = uid;
  bootstrap();
}
async function bootstrap() {
  setView("loadingView");
  clearError();
  try {
    const meta = state.user.user_metadata || {};
    $("userName").textContent = meta.full_name || meta.name || state.user.email || "Вы";
    if (meta.avatar_url) $("userAvatar").src = meta.avatar_url;

    const code = parseInviteCode(location.search); // вступление по ?join=...
    if (code) {
      const { data: ws, error } = await sb.rpc("join_by_invite", { p_code: code });
      history.replaceState(null, "", redirectTo());
      if (error) showError(error.message);
      else { state.wsId = ws; toast("Вы вступили в команду"); }
    }
    await loadWorkspaces();
    setView("appView");
  } catch (e) {
    fatalError(e.message || "Не удалось загрузить данные. Проверьте интернет и нажмите «Повторить».");
  }
}

// ── Загрузка команд ───────────────────────────────────────────────────────────
async function loadWorkspaces() {
  const { data: members, error: memErr } = await sb.from("workspace_members").select("workspace_id, role");
  if (memErr) throw new Error(memErr.message);
  state.roles = Object.fromEntries((members || []).map((m) => [m.workspace_id, m.role]));
  const { data: wss, error } = await sb.from("workspaces").select("id, name").order("created_at");
  if (error) throw new Error(error.message);

  const sel = $("wsSelect");
  sel.innerHTML = "";
  (wss || []).forEach((w) => sel.add(new Option(w.name, w.id)));
  if (!wss || !wss.length) {                       // онбординг: ни одной команды
    $("onboard").classList.remove("hidden");
    $("workArea").classList.add("hidden");
    sel.classList.add("hidden");
    return updateInviteButtons();
  }
  $("onboard").classList.add("hidden");
  $("workArea").classList.remove("hidden");
  sel.classList.remove("hidden");
  state.wsId = pickWorkspaceId(state.wsId, state.roles, wss);
  sel.value = state.wsId;
  sel.onchange = () => { state.wsId = sel.value; cancelEdit(); afterWsSelect(); };
  await afterWsSelect();
}

function updateInviteButtons() {
  const owner = state.roles[state.wsId] === "owner";
  $("inviteBtn").classList.toggle("hidden", !owner || !state.wsId);
  $("rotateBtn").classList.toggle("hidden", !owner || !state.wsId);
}
async function afterWsSelect() {
  updateInviteButtons();
  await loadProfiles();
  await loadDecisions();
}

// Профили членов команды → карта { user_id: display_name } для подписи автора.
async function loadProfiles() {
  const { data, error } = await sb.from("profiles").select("id, display_name");
  state.profiles = error ? {} : Object.fromEntries((data || []).map((p) => [p.id, p.display_name]));
}

// ── Команды: создать / инвайт / ротация ───────────────────────────────────────
async function createWorkspace() {
  const name = prompt("Название команды:");
  if (!name || !name.trim()) return;
  clearError();
  const { data, error } = await sb.rpc("create_workspace", { p_name: name.trim() });
  if (error) return showError(error.message);
  const row = Array.isArray(data) ? data[0] : data;
  state.wsId = row.workspace_id;
  await loadWorkspaces();
  copyInvite(row.invite_code, "Команда создана, ссылка скопирована");
}
$("newWsBtn").onclick = createWorkspace;
$("onboardCreateBtn").onclick = createWorkspace;

async function activeInviteCode() {
  const { data, error } = await sb.from("invites").select("code")
    .eq("workspace_id", state.wsId).eq("revoked", false)
    .order("created_at", { ascending: false }).limit(1);
  return error || !data || !data.length ? null : data[0].code;
}
function copyInvite(code, msg) {
  const link = buildInviteLink(location.origin, location.pathname, code);
  navigator.clipboard?.writeText(link).then(() => toast(msg || "Ссылка скопирована"), () => toast(link));
}
$("inviteBtn").onclick = async () => {
  const code = await activeInviteCode();
  code ? copyInvite(code) : showError("Активной ссылки нет — нажмите «Сбросить ссылку»");
};
$("rotateBtn").onclick = async () => {
  if (!confirm("Старая ссылка перестанет работать. Создать новую?")) return;
  const { data: code, error } = await sb.rpc("rotate_invite", { p_ws: state.wsId });
  if (error) return showError(error.message);
  copyInvite(code, "Новая ссылка скопирована, старая отозвана");
};

// ── Создание / редактирование решения ─────────────────────────────────────────
function readForm() {
  return { title: $("dTitle").value, context: $("dContext").value,
    decision: $("dDecision").value, status: $("dStatus").value };
}
function clearForm() {
  $("dTitle").value = $("dContext").value = $("dDecision").value = $("dDate").value = "";
  $("dStatus").value = "decided";
}
function startEdit(d) {
  state.editingId = d.id;
  $("dTitle").value = d.title || "";
  $("dContext").value = d.context || "";
  $("dDecision").value = d.decision || "";
  $("dStatus").value = d.status || "decided";
  $("dDate").value = d.decided_on || "";
  $("formTitle").innerHTML = 'Изменить <span class="accent">решение</span>';
  $("cancelEditBtn").classList.remove("hidden");
  $("addCard").scrollIntoView({ behavior: "smooth", block: "start" });
}
function cancelEdit() {
  state.editingId = null;
  clearForm();
  $("formTitle").innerHTML = 'Новое <span class="accent">решение</span>';
  $("cancelEditBtn").classList.add("hidden");
}
$("cancelEditBtn").onclick = cancelEdit;

$("saveBtn").onclick = async () => {
  const payload = readForm();
  const v = validateDecision(payload);
  if (!v.ok) return showError(v.error);
  clearError();
  $("saveBtn").disabled = true;
  try {
    const editing = state.editingId;
    const { error } = editing
      ? await sb.rpc("update_decision", updateDecisionParams(editing, payload, $("dDate").value))
      : await sb.rpc("create_decision", createDecisionParams(state.wsId, payload, $("dDate").value));
    if (error) return showError(error.message);
    cancelEdit();
    toast(editing ? "Решение обновлено" : "Решение сохранено");
    await loadDecisions();
  } catch (e) {
    showError(e.message || "Ошибка сервера");
  } finally {
    $("saveBtn").disabled = false;
  }
};

async function deleteDecision(id) {
  if (!confirm("Удалить это решение безвозвратно?")) return;
  clearError();
  const { error } = await sb.from("decisions").delete().eq("id", id);
  if (error) return showError(error.message);
  if (state.editingId === id) cancelEdit();
  toast("Решение удалено");
  await loadDecisions();
}

// ── Список решений + поиск/фильтр ──────────────────────────────────────────────
async function loadDecisions() {
  const { data, error } = await sb.from("decisions")
    .select("id, title, context, decision, status, decided_on, created_at, created_by")
    .eq("workspace_id", state.wsId);
  if (error) { showError(error.message); state.decisions = []; }
  else state.decisions = data || [];
  renderList();
}
function renderList() {
  const role = state.roles[state.wsId];
  const uid = state.user?.id;
  const filtered = filterDecisions(sortDecisions(state.decisions), state.filter);
  if (!state.decisions.length) {
    $("list").innerHTML = '<div class="empty">Пока нет решений. Добавьте первое в форме выше ☝️</div>';
  } else if (!filtered.length) {
    $("list").innerHTML = '<div class="empty">Ничего не найдено по вашему запросу.</div>';
  } else {
    $("list").innerHTML = filtered.map((d) => renderDecision(d, {
      authorName: state.profiles[d.created_by],
      canManage: canManageDecision(d, uid, role),
    })).join("");
  }
}
// Делегирование кликов по кнопкам «Изменить» / «Удалить» внутри списка.
$("list").onclick = (e) => {
  const editId = e.target.getAttribute?.("data-edit");
  const delId = e.target.getAttribute?.("data-del");
  if (editId) { const d = state.decisions.find((x) => x.id === editId); if (d) startEdit(d); }
  else if (delId) { deleteDecision(delId); }
};
$("searchInput").oninput = (e) => { state.filter.query = e.target.value; renderList(); };
$("filterChips").onclick = (e) => {
  const status = e.target.getAttribute?.("data-status");
  if (!status) return;
  state.filter.status = status;
  [...$("filterChips").children].forEach((c) =>
    c.setAttribute("aria-pressed", String(c.getAttribute("data-status") === status)));
  renderList();
};
