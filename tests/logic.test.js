// Тесты чистой логики. Запуск: node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseInviteCode, validateDecision, statusLabel, formatDate,
  sortDecisions, escapeHtml, buildInviteLink, STATUSES,
  pickWorkspaceId, createDecisionParams, updateDecisionParams, renderDecision,
  filterDecisions, canManageDecision, isValidEmail, isAllowedEmailDomain,
} from "../src/logic.js";

test("isAllowedEmailDomain: пускает только корпоративный домен", () => {
  assert.equal(isAllowedEmailDomain("ivanov@tutu.ru", ["tutu.ru", "tootravel.com"]), true);
  assert.equal(isAllowedEmailDomain("kuzminanl@tootravel.com", ["tutu.ru", "tootravel.com"]), true);
  assert.equal(isAllowedEmailDomain("IVANOV@TUTU.RU", ["tutu.ru", "tootravel.com"]), true);
  assert.equal(isAllowedEmailDomain("ZAJTSEV@GMAIL.com", ["tutu.ru", "tootravel.com"]), false);
  assert.equal(isAllowedEmailDomain("no-at-sign", ["tutu.ru", "tootravel.com"]), false);
  assert.equal(isAllowedEmailDomain("a@tutu.ru", []), false);
});

test("isValidEmail: базовые случаи", () => {
  assert.equal(isValidEmail("a@tutu.ru"), true);
  assert.equal(isValidEmail(" name.surname@tootravel.com "), true);
  assert.equal(isValidEmail("без-собаки"), false);
  assert.equal(isValidEmail("a@b"), false);
  assert.equal(isValidEmail(""), false);
});

test("parseInviteCode: достаёт валидный hex-код", () => {
  assert.equal(parseInviteCode("?join=d178d61155076979d7"), "d178d61155076979d7");
  assert.equal(parseInviteCode("join=ABCDEF12"), "abcdef12"); // без ? и в нижний регистр
});

test("parseInviteCode: мусор и отсутствие → null", () => {
  assert.equal(parseInviteCode("?foo=bar"), null);
  assert.equal(parseInviteCode("?join=not-hex!!"), null);
  assert.equal(parseInviteCode("?join="), null);
  assert.equal(parseInviteCode(""), null);
  assert.equal(parseInviteCode(null), null);
});

test("validateDecision: счастливый путь", () => {
  assert.deepEqual(validateDecision({ title: "Перешли на Supabase", decision: "Берём Postgres+RLS" }),
    { ok: true, error: null });
});

test("validateDecision: пустые и слишком длинные поля", () => {
  assert.equal(validateDecision({ title: "", decision: "x" }).ok, false);
  assert.equal(validateDecision({ title: "x", decision: "" }).ok, false);
  assert.equal(validateDecision({ title: "a".repeat(141), decision: "x" }).ok, false);
  assert.equal(validateDecision({ title: "x", decision: "y".repeat(4001) }).ok, false);
});

test("validateDecision: неверный статус", () => {
  assert.equal(validateDecision({ title: "t", decision: "d", status: "wat" }).ok, false);
  assert.equal(validateDecision({ title: "t", decision: "d", status: "decided" }).ok, true);
});

test("statusLabel и STATUSES", () => {
  assert.equal(statusLabel("decided"), "Принято");
  assert.equal(statusLabel("proposed"), "Предложено");
  assert.equal(statusLabel("superseded"), "Заменено");
  assert.deepEqual(STATUSES, ["proposed", "decided", "superseded"]);
});

test("formatDate: ru-формат и устойчивость к мусору", () => {
  assert.equal(formatDate("2026-06-03"), "03.06.2026");
  assert.equal(formatDate(""), "");
  assert.equal(formatDate("не дата"), "");
});

test("sortDecisions: свежие по дате сверху, потом по created_at", () => {
  const list = [
    { id: 1, decided_on: "2026-01-01", created_at: "2026-01-01T10:00:00Z" },
    { id: 2, decided_on: "2026-06-03", created_at: "2026-06-03T09:00:00Z" },
    { id: 3, decided_on: "2026-06-03", created_at: "2026-06-03T12:00:00Z" },
  ];
  assert.deepEqual(sortDecisions(list).map((d) => d.id), [3, 2, 1]);
  assert.deepEqual(sortDecisions([]), []);
});

test("escapeHtml: режет XSS-вектор", () => {
  assert.equal(escapeHtml('<img src=x onerror="alert(1)">'),
    "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
  assert.equal(escapeHtml(null), "");
});

test("buildInviteLink: чистая ссылка без старых query", () => {
  assert.equal(buildInviteLink("https://x.github.io", "/decision-log/?join=old", "abc123"),
    "https://x.github.io/decision-log/?join=abc123");
});

test("pickWorkspaceId: держит прежний при наличии доступа", () => {
  const wss = [{ id: "a" }, { id: "b" }];
  assert.equal(pickWorkspaceId("b", { a: "member", b: "owner" }, wss), "b");
});
test("pickWorkspaceId: сбрасывает на доступный, если прежнего доступа нет", () => {
  const wss = [{ id: "a" }, { id: "b" }];
  assert.equal(pickWorkspaceId("zzz", { b: "member" }, wss), "b"); // a без роли пропущен
  assert.equal(pickWorkspaceId(null, {}, wss), "a");               // нет ролей → первый
  assert.equal(pickWorkspaceId(null, {}, []), null);               // пусто → null
});

test("createDecisionParams: имена параметров совпадают со schema.sql", () => {
  const p = createDecisionParams("ws1",
    { title: "T", context: "C", decision: "D", status: "decided" }, "2026-06-03");
  assert.deepEqual(p, {
    p_ws: "ws1", p_title: "T", p_context: "C",
    p_decision: "D", p_status: "decided", p_decided_on: "2026-06-03",
  });
  // пустая дата → null (а не "")
  assert.equal(createDecisionParams("ws1", { title: "T", decision: "D" }, "").p_decided_on, null);
  assert.equal(createDecisionParams("ws1", { title: "T", decision: "D" }, "").p_status, "decided");
});

test("renderDecision: экранирует пользовательский ввод (XSS)", () => {
  const html = renderDecision({
    title: '<script>alert(1)</script>', decision: "ok", status: "decided", decided_on: "2026-06-03",
  });
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(html.includes("03.06.2026"));
});
test("renderDecision: неизвестный статус белится в decided (не уезжает в class)", () => {
  const html = renderDecision({ title: "t", decision: "d", status: "evil onerror=x" });
  assert.ok(html.includes("chip--decided"));
  assert.ok(!html.includes("evil"));
});
test("renderDecision: контекст не выводится, если пустой", () => {
  const html = renderDecision({ title: "t", decision: "d", status: "decided" });
  assert.ok(!html.includes("decision__context"));
});

test("filterDecisions: фильтр по статусу", () => {
  const list = [
    { id: 1, title: "a", status: "decided" },
    { id: 2, title: "b", status: "proposed" },
    { id: 3, title: "c", status: "decided" },
  ];
  assert.deepEqual(filterDecisions(list, { status: "decided" }).map((d) => d.id), [1, 3]);
  assert.deepEqual(filterDecisions(list, { status: "all" }).map((d) => d.id), [1, 2, 3]);
  assert.deepEqual(filterDecisions(list, {}).map((d) => d.id), [1, 2, 3]); // дефолт = all
});

test("filterDecisions: поиск по заголовку/контексту/решению (регистронезависимо)", () => {
  const list = [
    { id: 1, title: "Перешли на Supabase", context: "была проблема", decision: "берём Postgres" },
    { id: 2, title: "Выбрали Vercel", context: "", decision: "next.js деплой" },
  ];
  assert.deepEqual(filterDecisions(list, { query: "supabase" }).map((d) => d.id), [1]);
  assert.deepEqual(filterDecisions(list, { query: "POSTGRES" }).map((d) => d.id), [1]);
  assert.deepEqual(filterDecisions(list, { query: "проблема" }).map((d) => d.id), [1]);
  assert.deepEqual(filterDecisions(list, { query: "next.js" }).map((d) => d.id), [2]);
  assert.deepEqual(filterDecisions(list, { query: "" }).map((d) => d.id), [1, 2]);
  assert.deepEqual(filterDecisions(list, { query: "неттакого" }).map((d) => d.id), []);
});

test("filterDecisions: поиск И статус вместе; не мутирует вход", () => {
  const list = [
    { id: 1, title: "deploy", status: "decided" },
    { id: 2, title: "deploy", status: "proposed" },
  ];
  assert.deepEqual(filterDecisions(list, { query: "deploy", status: "proposed" }).map((d) => d.id), [2]);
  assert.equal(list.length, 2); // оригинал цел
  assert.deepEqual(filterDecisions(null, {}), []);
});

test("canManageDecision: автор или владелец могут управлять", () => {
  const d = { id: "x", created_by: "user-a" };
  assert.equal(canManageDecision(d, "user-a", "member"), true);   // автор
  assert.equal(canManageDecision(d, "user-b", "owner"), true);    // владелец чужого
  assert.equal(canManageDecision(d, "user-b", "member"), false);  // чужой не-владелец
  assert.equal(canManageDecision(d, null, "owner"), false);       // нет юзера
  assert.equal(canManageDecision(null, "user-a", "owner"), false);
});

test("updateDecisionParams: имена параметров совпадают со schema.sql (update_decision)", () => {
  const p = updateDecisionParams("dec-1",
    { title: "T", context: "C", decision: "D", status: "proposed" }, "2026-06-09");
  assert.deepEqual(p, {
    p_id: "dec-1", p_title: "T", p_context: "C",
    p_decision: "D", p_status: "proposed", p_decided_on: "2026-06-09",
  });
  assert.equal(updateDecisionParams("dec-1", { title: "T", decision: "D" }, "").p_decided_on, null);
  assert.equal(updateDecisionParams("dec-1", { title: "T", decision: "D" }, "").p_status, "decided");
});

test("renderDecision: показывает автора и кнопки управления по opts", () => {
  const d = { id: "abc", title: "t", decision: "d", status: "decided", created_by: "u1" };
  const managed = renderDecision(d, { authorName: "Иван Иванов", canManage: true });
  assert.ok(managed.includes("Иван Иванов"));
  assert.ok(managed.includes('data-edit="abc"'));
  assert.ok(managed.includes('data-del="abc"'));
  const plain = renderDecision(d, { authorName: "Иван", canManage: false });
  assert.ok(plain.includes("Иван"));
  assert.ok(!plain.includes("data-edit"));   // нет прав → нет кнопок
  assert.ok(!plain.includes("data-del"));
});

test("renderDecision: автор экранируется (XSS через display_name)", () => {
  const html = renderDecision(
    { id: "1", title: "t", decision: "d", status: "decided" },
    { authorName: '<img src=x onerror=alert(1)>', canManage: false });
  assert.ok(!html.includes("<img"));
  assert.ok(html.includes("&lt;img"));
});
