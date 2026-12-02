import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { makeRecovery, makeSession } from "../server/auth.mjs";
import { config } from "../server/http.mjs";
import { makeSync } from "../server/sync.mjs";
import { readSurvey, surveyCsv, surveyKml } from "../web/survey.mjs";

const env = {
  APP_ORIGIN: "https://painel.example.test",
  SUPABASE_URL: "https://tfuiwogiwbvqxfqktnwe.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_fixture_for_tests",
  SESSION_SECRET: randomBytes(32).toString("base64url"),
};
const first = "52f025d3-8b56-4edd-bb5f-0ddd6c63cf80";
const second = "731fe0c8-a646-47f7-b5ea-aff287a0280c";
const surveyId = "50bf45bd-e177-46b2-a94d-ad46e43ba3df";
const credential = { email: "pessoa@example.test", password: "SenhaDeTeste123" };
const access = id => `header.${id}.signature`;

function fixture({ pro = true, revoked = false, fail = false } = {}) {
  const calls = [];
  const options = {
    settings: () => config(env),
    fetcher: async (url, request) => {
      const { pathname, searchParams } = url;
      calls.push({ url, request });
      assert.equal(url.origin, env.SUPABASE_URL);
      assert.equal(request.redirect, "error");
      if (fail) throw new Error("internal fixture detail");
      const body = request.body && JSON.parse(request.body);
      if (pathname === "/auth/v1/token" && searchParams.get("grant_type") === "password") {
        if (body.password !== credential.password) return Response.json({ detail: "provider-only" }, { status: 400 });
        const id = body.email === credential.email ? first : second;
        return Response.json({ access_token: access(id), refresh_token: "provider-refresh", expires_in: 3600, user: { id } });
      }
      const id = request.headers.get("Authorization")?.split(".")[1];
      if (pathname === "/auth/v1/user" && request.method === "GET") {
        return revoked ? Response.json({}, { status: 401 }) : Response.json({ id });
      }
      if (pathname === "/rest/v1/rpc/has_active_pro") return Response.json(pro);
      if (pathname === "/rest/v1/survey_revisions") {
        assert.equal(searchParams.get("owner_id"), "eq." + id);
        return Response.json([{ survey_id: surveyId, revision_id: first, snapshot: { projeto: id } }]);
      }
      if (pathname === "/auth/v1/recover") {
        assert.equal(searchParams.get("redirect_to"), env.APP_ORIGIN + "/");
        assert.match(body.code_challenge, /^[\w-]{43}$/);
        assert.equal(body.code_challenge_method, "s256");
        return Response.json({});
      }
      if (pathname === "/auth/v1/token" && searchParams.get("grant_type") === "pkce") {
        assert.match(body.code_verifier, /^[\w-]{64}$/);
        return Response.json({ access_token: access(first), expires_in: 3600 });
      }
      if (pathname === "/auth/v1/user" && request.method === "PUT") return Response.json({ id });
      if (pathname === "/auth/v1/logout") return new Response(null, { status: 204 });
      return new Response(null, { status: 404 });
    },
  };
  return { calls, session: makeSession(options), sync: makeSync(options), recovery: makeRecovery(options) };
}

function request(path, { method = "GET", body, origin = env.APP_ORIGIN, cookie, contentType = "application/json" } = {}) {
  return new Request(env.APP_ORIGIN + path, {
    method,
    headers: { ...(origin && { Origin: origin }), ...(cookie && { Cookie: cookie }),
      ...(body && { "Content-Type": contentType }) },
    body: body ? JSON.stringify(body) : undefined,
  });
}

function readCookie(response, purpose = "session") {
  const cookie = response.headers.getSetCookie().find(value => value.startsWith(`__Host-landgps-${purpose}=`));
  assert.ok(cookie);
  return cookie;
}

async function login(session, body = credential) {
  return session(request("/api/session", { method: "POST", body }));
}

test("sessão em cookie seguro e criptografado, sem credenciais na resposta", async () => {
  const { session } = fixture();
  const response = await login(session);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { signedIn: true });
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  const cookie = readCookie(response);
  for (const attr of ["Path=/", "Secure", "HttpOnly", "SameSite=Strict", "Max-Age=1800"]) assert.ok(cookie.includes(attr));
  assert.ok(!cookie.includes(access(first)) && !cookie.includes("provider-refresh"));
  const status = await session(request("/api/session", { cookie: cookie.split(";")[0] }));
  assert.deepEqual(await status.json(), { signedIn: true });
});

test("rotas privadas exigem sessão, plano e filtro do usuário validado", async () => {
  const { calls, session, sync } = fixture();
  assert.equal((await sync(request("/api/sync"))).status, 401);
  assert.equal(calls.length, 0);
  const a = readCookie(await login(session)).split(";")[0];
  const b = readCookie(await login(session, { ...credential, email: "outra@example.test" })).split(";")[0];
  for (const [cookie, id] of [[a, first], [b, second]]) {
    const response = await sync(request("/api/sync", { cookie }));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).records[0].snapshot.projeto, id);
  }
  const { sync: freeSync, calls: freeCalls } = fixture({ pro: false });
  assert.equal((await freeSync(request("/api/sync", { cookie: a }))).status, 403);
  assert.equal(freeCalls.some(call => call.url.pathname === "/rest/v1/survey_revisions"), false);
  assert.equal((await fixture({ revoked: true }).sync(request("/api/sync", { cookie: a }))).status, 401);
});

test("histórico aceita somente ID e paginação validados", async () => {
  const { calls, session, sync } = fixture();
  const cookie = readCookie(await login(session)).split(";")[0];
  const history = await sync(request("/api/sync?mode=history&survey=" + surveyId + "&offset=3", { cookie }));
  assert.equal(history.status, 200);
  assert.equal(calls.at(-1).url.searchParams.get("survey_id"), "eq." + surveyId);
  assert.equal(calls.at(-1).url.searchParams.get("offset"), "3");
  for (const path of ["/api/sync?offset=-1", "/api/sync?offset=0&offset=3",
    "/api/sync?mode=history&survey=desconhecido", "/api/sync?owner_id=" + second]) {
    assert.equal((await sync(request(path, { cookie }))).status, 400);
  }
});

test("origem, tipo e tamanho são checados antes de chamar o provedor", async () => {
  const { calls, session } = fixture();
  const make = options => request("/api/session", { method: "POST", body: credential, ...options });
  assert.equal((await session(make({ origin: null }))).status, 403);
  assert.equal((await session(make({ origin: "https://outra.example.test" }))).status, 403);
  assert.equal((await session(make({ contentType: "text/plain" }))).status, 415);
  assert.equal((await session(make({ body: { ...credential, password: "a".repeat(4100) } }))).status, 413);
  assert.equal((await session(make({ body: { email: "sem-formato", password: "password" } }))).status, 400);
  assert.equal(calls.length, 0);
});

test("logout limpa os cookies e falhas não retornam detalhes internos", async () => {
  const { session } = fixture();
  const rejected = await login(session, { ...credential, password: "outro" });
  assert.equal(rejected.status, 401);
  assert.doesNotMatch(await rejected.text(), /provider-only/);
  const offline = await login(fixture({ fail: true }).session);
  assert.equal(offline.status, 503);
  assert.doesNotMatch(await offline.text(), /fixture detail/);
  const cookie = readCookie(await login(session)).split(";")[0];
  const logout = await session(request("/api/session", { method: "DELETE", cookie }));
  assert.equal(logout.status, 200);
  assert.match(readCookie(logout), /Max-Age=0/);
});

test("recuperação mantém verificador e credencial fora do JavaScript", async () => {
  const { recovery, sync } = fixture();
  const start = await recovery(request("/api/recovery?step=start", { method: "POST", body: { email: credential.email } }));
  assert.equal(start.status, 200);
  const verifier = readCookie(start, "verifier").split(";")[0];
  const exchange = await recovery(request("/api/recovery?step=exchange", { method: "POST", cookie: verifier, body: { code: first } }));
  assert.equal(exchange.status, 200);
  assert.deepEqual(await exchange.json(), { ok: true });
  const cookie = readCookie(exchange, "recovery").split(";")[0];
  assert.equal((await sync(request("/api/sync", { cookie }))).status, 401);
  const finish = await recovery(request("/api/recovery?step=finish", { method: "POST", cookie, body: { password: credential.password } }));
  assert.equal(finish.status, 200);
  assert.match(readCookie(finish, "recovery"), /Max-Age=0/);
});

test("configuração rejeita origens inseguras e destinos fora do Supabase", () => {
  assert.throws(() => config({ ...env, APP_ORIGIN: "http://painel.example.test" }), { status: 503 });
  assert.throws(() => config({ ...env, SUPABASE_URL: "https://servico.example.test" }), { status: 503 });
  assert.throws(() => config({ ...env, SESSION_SECRET: "" }), { status: 503 });
  assert.throws(() => config({ ...env, SUPABASE_PUBLISHABLE_KEY: "sb_secret_fixture" }), { status: 503 });
});

test("coordenadas e tipos são validados e exportações escapam dados textuais", () => {
  assert.equal(readSurvey({ pontos: [{ lat: 91, lng: 0 }] }), null);
  const survey = readSurvey({ projeto: "A & B", pontos: [{ lat: -7, lng: -38, nome: "=nota" }] });
  assert.ok(survey);
  assert.match(surveyCsv(survey), /'=nota/);
  assert.match(surveyKml(survey), /A &amp; B/);
  const compatible = readSurvey({ projeto: { toString: null }, pontos: [{ lat: -7, lng: -38 }] });
  assert.equal(compatible.projeto, "Levantamento");
});

test("Vercel inclui CSP restritivas e políticas de transporte", async () => {
  const manifest = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url)));
  const headers = Object.fromEntries(manifest.headers[0].headers.map(({ key, value }) => [key, value]));
  assert.match(headers["Content-Security-Policy"], /connect-src 'self'/);
  assert.match(headers["Content-Security-Policy"], /frame-ancestors 'none'/);
  assert.doesNotMatch(headers["Content-Security-Policy"], /unsafe-inline|unsafe-eval/);
  assert.equal(headers["X-Content-Type-Options"], "nosniff");
  assert.match(headers["Strict-Transport-Security"], /max-age=/);
});
