// Decision Log — клиентская IO-оболочка. Безопасность — RLS в БД. Логика → logic.js (под тестами).
import { parseInviteCode, validateDecision, sortDecisions, buildInviteLink, isValidEmail,
  pickWorkspaceId, createDecisionParams, renderDecision, isAllowedEmailDomain, ALLOWED_DOMAINS } from "./logic.js";

const { createClient } = window.supabase || {}, cfg = window.APP_CONFIG || {};
if (!createClient || !cfg.supabaseUrl || !cfg.supabasePublishableKey) {
  document.body.innerHTML = '<p style="padding:24px;font-family:sans-serif">Ошибка инициализации: проверьте config.js и vendor/supabase.js.</p>';
  throw new Error("init failed");
}
const sb = createClient(cfg.supabaseUrl, cfg.supabasePublishableKey);
const $ = (id) => document.getElementById(id);
const state = { user: null, roles: {}, wsId: null };
const redirectTo = () => location.origin + location.pathname;

function toast(msg, isErr = false) {
  const t = Object.assign(document.createElement("div"),
    { className: "toast" + (isErr ? " toast--err" : ""), textContent: msg });
  document.body.appendChild(t); setTimeout(() => t.remove(), 3200);
}

$("loginBtn").onclick = async () => {
  const email = ($("loginEmail").value || "").trim();
  if (!isValidEmail(email)) return toast("Введите корректную почту", true);
  if (!isAllowedEmailDomain(email, ALLOWED_DOMAINS)) return toast(`Вход только с корпоративной почты @${ALLOWED_DOMAINS[0]}`, true);
  $("loginBtn").disabled = true;
  const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: redirectTo() } });
  $("loginBtn").disabled = false;
  if (error) return toast(error.message, true);
  $("loginHint").classList.remove("hidden");
};
$("logoutBtn").onclick = async () => { await sb.auth.signOut(); location.replace(redirectTo()); };
sb.auth.onAuthStateChange((_e, session) => render(session));
sb.auth.getSession().then(({ data }) => render(data.session));

async function render(session) {
  state.user = session?.user || null;
  const inApp = !!state.user;
  $("loginView").classList.toggle("hidden", inApp);
  $("appView").classList.toggle("hidden", !inApp);
  $("userArea").classList.toggle("hidden", !inApp);
  if (!inApp) return;

  const meta = state.user.user_metadata || {};
  $("userName").textContent = meta.full_name || meta.name || state.user.email || "Вы";
  if (meta.avatar_url) $("userAvatar").src = meta.avatar_url;

  const code = parseInviteCode(location.search); // вступление по ?join=...
  if (code) {
    const { data: ws, error } = await sb.rpc("join_by_invite", { p_code: code });
    history.replaceState(null, "", redirectTo());
    if (error) toast(error.message, true);
    else { state.wsId = ws; toast("Вы вступили в команду"); }
  }
  await loadWorkspaces();
}

async function loadWorkspaces() {
  const { data: members, error: memErr } = await sb.from("workspace_members").select("workspace_id, role");
  if (memErr) return toast(memErr.message, true);
  state.roles = Object.fromEntries((members || []).map((m) => [m.workspace_id, m.role]));
  const { data: wss, error } = await sb.from("workspaces").select("id, name").order("created_at");
  if (error) return toast(error.message, true);

  const sel = $("wsSelect");
  sel.innerHTML = "";
  (wss || []).forEach((w) => sel.add(new Option(w.name, w.id)));
  if (!wss || !wss.length) {
    sel.classList.add("hidden");
    $("list").innerHTML = '<div class="empty">Нет команд. Создайте первую кнопкой «+ Команда».</div>';
    $("addCard").classList.add("hidden");
    return updateInviteButtons();
  }
  sel.classList.remove("hidden");
  state.wsId = pickWorkspaceId(state.wsId, state.roles, wss);
  sel.value = state.wsId;
  sel.onchange = () => { state.wsId = sel.value; afterWsSelect(); };
  afterWsSelect();
}

function updateInviteButtons() {
  const owner = state.roles[state.wsId] === "owner";
  $("inviteBtn").classList.toggle("hidden", !owner || !state.wsId);
  $("rotateBtn").classList.toggle("hidden", !owner || !state.wsId);
}
async function afterWsSelect() {
  $("addCard").classList.remove("hidden");
  updateInviteButtons();
  await loadDecisions();
}

$("newWsBtn").onclick = async () => {
  const name = prompt("Название команды:");
  if (!name || !name.trim()) return;
  const { data, error } = await sb.rpc("create_workspace", { p_name: name.trim() });
  if (error) return toast(error.message, true);
  const row = Array.isArray(data) ? data[0] : data;
  state.wsId = row.workspace_id;
  await loadWorkspaces();
  copyInvite(row.invite_code, "Команда создана, ссылка скопирована");
};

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
  code ? copyInvite(code) : toast("Активной ссылки нет — нажмите «Сбросить ссылку»", true);
};
$("rotateBtn").onclick = async () => {
  if (!confirm("Старая ссылка перестанет работать. Создать новую?")) return;
  const { data: code, error } = await sb.rpc("rotate_invite", { p_ws: state.wsId });
  if (error) return toast(error.message, true);
  copyInvite(code, "Новая ссылка скопирована, старая отозвана");
};

$("saveBtn").onclick = async () => {
  const payload = { title: $("dTitle").value, context: $("dContext").value,
    decision: $("dDecision").value, status: $("dStatus").value };
  const v = validateDecision(payload);
  if (!v.ok) return toast(v.error, true);
  $("saveBtn").disabled = true;
  try {
    const { error } = await sb.rpc("create_decision", createDecisionParams(state.wsId, payload, $("dDate").value));
    if (error) return toast(error.message, true);
    $("dTitle").value = $("dContext").value = $("dDecision").value = $("dDate").value = "";
    toast("Решение сохранено");
    await loadDecisions();
  } catch (e) {
    toast(e.message || "Ошибка сервера", true);
  } finally {
    $("saveBtn").disabled = false;
  }
};

async function loadDecisions() {
  const { data, error } = await sb.from("decisions")
    .select("id, title, context, decision, status, decided_on, created_at")
    .eq("workspace_id", state.wsId);
  if (error) return toast(error.message, true);
  $("list").innerHTML = !data || !data.length
    ? '<div class="empty">Пока нет решений. Добавьте первое выше.</div>'
    : sortDecisions(data).map(renderDecision).join("");
}
