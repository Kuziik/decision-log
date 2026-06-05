// Тесты чистой логики. Запуск: node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseInviteCode, validateDecision, statusLabel, formatDate,
  sortDecisions, escapeHtml, buildInviteLink, STATUSES,
  pickWorkspaceId, createDecisionParams, renderDecision, isValidEmail, isAllowedEmailDomain,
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
