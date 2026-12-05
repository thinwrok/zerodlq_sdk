// Navegador (front/javascript) -> relay -> SDK de servidor -> API falsa, tudo em memória.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ZeroDLQ } from "zerodlq";
import { ZeroDLQNavegador } from "../../../../front/javascript/src/index.ts";
import { criarRelay, type Configuracao, type Pedido } from "../src/relay.ts";

console.warn = console.error = () => {};

const ORIGEM_WEB = "https://app.exemplo.invalid";

function montar(config: Partial<Configuracao> = {}, respostaApi: [number, object] = [201, { guid: "g" }]) {
  const naApi: { auth: string; corpo: any }[] = [];
  const registrador = new ZeroDLQ({
    url: "https://zerodlq.exemplo.invalid",
    chave: "zdlq_xxxxxxxx",
    fetch: (async (_url: string, init: any) => {
      naApi.push({ auth: init.headers.Authorization, corpo: JSON.parse(init.body) });
      return Response.json(respostaApi[1], { status: respostaApi[0] });
    }) as typeof fetch,
  });
  const relay = criarRelay({
    origensPermitidas: [ORIGEM_WEB],
    registrador,
    origem: "POST /app-web",
    verificarToken: async (token) => {
      if (!token.startsWith("id-ficticio-")) throw Object.assign(new Error("x"), { code: "auth/argument-error" });
      return { uid: token };
    },
    ...config,
  });
  const chamar = (pedido: { method?: string; headers?: Record<string, string | undefined>; corpo?: string } = {}) =>
    relay({
      method: pedido.method ?? "POST",
      headers: { origin: ORIGEM_WEB, authorization: "Bearer id-ficticio-1", ...pedido.headers },
      rawBody: new TextEncoder().encode(pedido.corpo ?? corpo()),
    });
  return { relay, chamar, naApi };
}

const corpo = (extra: object = {}) => JSON.stringify({ mensagem: "m", erro_mensagem: "e", ...extra });

test("do navegador até a API: só campos permitidos, origem fixa, chave só no servidor", async () => {
  const { relay, naApi } = montar();
  const navegador = new ZeroDLQNavegador({
    url: "https://relay.exemplo.invalid/zerodlqFalhas",
    cabecalhos: () => ({ Authorization: "Bearer id-ficticio-1" }),
    fetch: (async (_url: string, init: any) => {
      const headers: Pedido["headers"] = { origin: ORIGEM_WEB };
      for (const [nome, valor] of Object.entries(init.headers)) headers[nome.toLowerCase()] = valor as string;
      const r = await relay({ method: init.method, headers, rawBody: new TextEncoder().encode(init.body) });
      return Response.json(r.corpo, { status: r.status });
    }) as typeof fetch,
  });

  const enviou = await navegador.enviar({
    mensagem: "m",
    erro_mensagem: "e",
    correlation_id: "c-000",
    // Campos que o navegador não pode escolher:
    ...({ tipo_origem: "kafka", origem: "outra", responsavel: "x", headers: { a: "b" }, chave: "k" } as object),
  });

  assert.equal(enviou, true);
  const [{ auth, corpo: enviado }] = naApi;
  assert.equal(auth, "Bearer zdlq_xxxxxxxx");
  const { id_origem, ...resto } = enviado;
  assert.match(id_origem, /^[0-9a-f-]{36}$/);
  assert.deepEqual(resto, {
    tipo_origem: "api",
    origem: "POST /app-web",
    mensagem: "m",
    erro_mensagem: "e",
    correlation_id: "c-000",
  });
});

test("CORS restrito: preflight e inclusão só da origem permitida", async () => {
  const { chamar, naApi } = montar();
  const preflight = await chamar({ method: "OPTIONS", headers: { authorization: undefined } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers["Access-Control-Allow-Origin"], ORIGEM_WEB);
  assert.match(preflight.headers["Access-Control-Allow-Headers"], /x-firebase-appcheck/);

  for (const method of ["OPTIONS", "POST"]) {
    const fora = await chamar({ method, headers: { origin: "https://outro.exemplo.invalid" } });
    assert.equal(fora.status, 403);
    assert.equal(fora.headers["Access-Control-Allow-Origin"], undefined);
  }
  assert.equal(naApi.length, 0);
});

test("sem ID token válido, outro método ou corpo grande: nada chega à API", async () => {
  const { chamar, naApi } = montar();
  assert.equal((await chamar({ headers: { authorization: undefined } })).status, 401);
  assert.equal((await chamar({ headers: { authorization: "Bearer vencido" } })).status, 401);
  assert.equal((await chamar({ headers: { authorization: "id-ficticio-1" } })).status, 401);
  for (const method of ["GET", "PATCH", "DELETE"]) assert.equal((await chamar({ method })).status, 405);
  const grande = await chamar({ corpo: corpo({ stack_trace: "x".repeat(16 * 1024) }) });
  assert.equal(grande.status, 413);
  assert.equal(grande.headers["Access-Control-Allow-Origin"], ORIGEM_WEB);
  assert.equal(naApi.length, 0);
});

test("App Check, quando exigido", async () => {
  const { chamar, naApi } = montar({
    verificarAppCheck: async (token) => {
      if (token !== "app-ficticio") throw new Error("recusado");
    },
  });
  assert.equal((await chamar()).status, 401);
  assert.equal((await chamar({ headers: { "x-firebase-appcheck": "outro" } })).status, 401);
  assert.equal((await chamar({ headers: { "x-firebase-appcheck": "app-ficticio" } })).status, 201);
  assert.equal(naApi.length, 1);
});

test("limite por usuário, zerado a cada minuto", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 0 });
  const { chamar } = montar({ maximoPorMinuto: 2 });
  const status = async (usuario = "1") =>
    (await chamar({ headers: { authorization: `Bearer id-ficticio-${usuario}` } })).status;
  assert.deepEqual([await status(), await status(), await status(), await status("2")], [201, 201, 429, 201]);
  t.mock.timers.setTime(60_000);
  assert.equal(await status(), 201);
});

test("entrada inválida e erro da API não vazam detalhe", async () => {
  const { chamar } = montar();
  for (const ruim of ["{", "null", "[]", '{"mensagem":"m"}', '{"mensagem":1,"erro_mensagem":"e"}']) {
    assert.equal((await chamar({ corpo: ruim })).status, 400, ruim);
  }
  for (const [daApi, doRelay] of [[400, 400], [413, 413], [401, 502], [503, 502]]) {
    const r = await montar({}, [daApi, { erro: "interno", mensagem: "detalhe interno" }]).chamar();
    assert.equal(r.status, doRelay);
    assert.doesNotMatch(JSON.stringify(r), /detalhe interno|zdlq_/);
  }
});
