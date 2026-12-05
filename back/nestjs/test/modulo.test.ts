// Aplicação Nest real em localhost, com a API do ZeroDLQ trocada por um fetch falso.
// Os decoradores são aplicados como funções porque o Node não executa a sintaxe `@`.
import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as esperar } from "node:timers/promises";
import {
  BadRequestException,
  Controller,
  Get,
  HttpException,
  Inject,
  Injectable,
  Logger,
  Module,
  Post,
  ServiceUnavailableException,
} from "@nestjs/common";
import { APP_FILTER, NestFactory } from "@nestjs/core";
import { FastifyAdapter } from "@nestjs/platform-fastify";
import { ZeroDLQExceptionFilter, ZeroDLQModule, ZeroDLQService } from "../dist/index.js";

Logger.overrideLogger(false);

class Rotas {
  falhar() {
    throw new TypeError("estoque indisponível\0");
  }
  enorme() {
    throw new Error("é".repeat(5000));
  }
  invalido() {
    throw new BadRequestException("campo faltando");
  }
  fora() {
    throw new ServiceUnavailableException("dependência fora");
  }
  teapot() {
    throw new HttpException("não", 418);
  }
  ok() {
    return { ok: true };
  }
}
Controller("pedidos")(Rotas);
for (const [decorador, nome] of [
  [Post(":id"), "falhar"],
  [Get("enorme"), "enorme"],
  [Get("invalido"), "invalido"],
  [Get("fora"), "fora"],
  [Get("teapot"), "teapot"],
  [Get("ok"), "ok"],
] as const) {
  decorador(Rotas.prototype, nome, Object.getOwnPropertyDescriptor(Rotas.prototype, nome)!);
}

type Envio = { auth: string; corpo: any };

async function subir({ filtro, adaptador, resposta }: { filtro?: any; adaptador?: any; resposta?: () => Promise<Response> } = {}) {
  const enviados: Envio[] = [];
  const falso = (async (_url: string, init: any) => {
    enviados.push({ auth: init.headers.Authorization, corpo: JSON.parse(init.body) });
    return resposta ? resposta() : Response.json({ guid: "g" }, { status: 201 });
  }) as typeof fetch;

  class App {}
  Module({
    imports: [ZeroDLQModule.forRoot({ url: "https://zerodlq.exemplo.invalid", chave: "zdlq_xxxxxxxx", fetch: falso })],
    controllers: [Rotas],
    providers: filtro ? [{ provide: APP_FILTER, useClass: filtro }] : [],
  })(App);

  const app = adaptador
    ? await NestFactory.create(App, adaptador, { logger: false })
    : await NestFactory.create(App, { logger: false });
  await app.listen(0, "127.0.0.1");
  const { port } = app.getHttpServer().address();
  const chamar = async (caminho: string, init?: RequestInit) => {
    const r = await fetch(`http://127.0.0.1:${port}/pedidos/${caminho}`, init);
    return { status: r.status, corpo: await r.text() };
  };
  return { app, chamar, enviados };
}

const comDados = {
  method: "POST",
  headers: { "Content-Type": "application/json", Authorization: "Bearer jwt-ficticio", Cookie: "s=segredo-do-cookie" },
  body: JSON.stringify({ email: "cliente@exemplo.invalid" }),
};

test("forRootAsync injeta o serviço com as dependências pedidas", async () => {
  const urls: string[] = [];
  class Config {
    url = "https://zerodlq.exemplo.invalid";
  }
  Injectable()(Config);
  class ModuloConfig {}
  Module({ providers: [Config], exports: [Config] })(ModuloConfig);

  class Consumidor {
    zerodlq: ZeroDLQService;
    constructor(zerodlq: ZeroDLQService) {
      this.zerodlq = zerodlq;
    }
  }
  Injectable()(Consumidor);
  Inject(ZeroDLQService)(Consumidor, undefined, 0);

  class App {}
  Module({
    imports: [
      ZeroDLQModule.forRootAsync({
        imports: [ModuloConfig],
        inject: [Config],
        useFactory: async (config: Config) => ({
          url: config.url,
          chave: "zdlq_xxxxxxxx",
          fetch: (async (url: string) => {
            urls.push(url);
            return new Response(null, { status: 204 });
          }) as typeof fetch,
        }),
      }),
    ],
    providers: [Consumidor],
  })(App);

  const contexto = await NestFactory.createApplicationContext(App, { logger: false });
  await contexto.get(Consumidor).zerodlq.batimento();
  await contexto.close();
  assert.deepEqual(urls, ["https://zerodlq.exemplo.invalid/v1/batimento"]);
});

for (const [nome, criar] of [
  ["Express", () => undefined],
  ["Fastify", () => new FastifyAdapter()],
] as const) {
  test(`${nome}: resposta igual à do Nest sem filtro; sem corpo, cabeçalhos nem URL`, async () => {
    const semFiltro = await subir({ adaptador: criar() });
    const comFiltro = await subir({ adaptador: criar(), filtro: ZeroDLQExceptionFilter });
    try {
      for (const caminho of ["123?cpf=000.000.000-00", "invalido", "fora", "teapot", "ok", "nao/existe"]) {
        const init = caminho.startsWith("123") ? comDados : undefined;
        assert.deepEqual(await comFiltro.chamar(caminho, init), await semFiltro.chamar(caminho, init), caminho);
      }
      await esperar(20);

      assert.equal(semFiltro.enviados.length, 0);
      // 400, 404 e 418 não são registrados.
      assert.deepEqual(comFiltro.enviados.map((e) => e.corpo.origem), ["POST /pedidos/:id", "GET /pedidos/fora"]);
      const [{ auth, corpo }] = comFiltro.enviados;
      assert.equal(auth, "Bearer zdlq_xxxxxxxx");
      assert.deepEqual(Object.keys(corpo).sort(), [
        "erro_classe", "erro_mensagem", "id_origem", "mensagem", "ocorrido_em", "origem", "stack_trace", "tipo_origem",
      ]);
      assert.equal(corpo.tipo_origem, "api");
      assert.equal(corpo.mensagem, "POST /pedidos/:id");
      assert.equal(corpo.erro_classe, "TypeError");
      assert.equal(corpo.erro_mensagem, "estoque indisponível");
      assert.doesNotMatch(JSON.stringify(corpo), /exemplo\.invalid|jwt-ficticio|segredo-do-cookie|000\.000|\/123/);
    } finally {
      await semFiltro.app.close();
      await comFiltro.app.close();
    }
  });
}

test("API fora do ar não muda a resposta; campo grande é cortado em bytes", async () => {
  const { app, chamar, enviados } = await subir({
    filtro: ZeroDLQExceptionFilter,
    resposta: () => Promise.reject(new TypeError("sem rede")),
  });
  try {
    assert.equal((await chamar("enorme")).status, 500);
    await esperar(20);
    const { erro_mensagem } = enviados[0].corpo;
    assert.equal(erro_mensagem, "é".repeat(2048));
  } finally {
    await app.close();
  }
});

test("no máximo 10 envios em andamento", async () => {
  const { app, chamar, enviados } = await subir({
    filtro: ZeroDLQExceptionFilter,
    resposta: () => new Promise<Response>(() => {}),
  });
  try {
    for (let i = 0; i < 12; i++) assert.equal((await chamar("fora")).status, 503);
    assert.equal(enviados.length, 10);
  } finally {
    await app.close();
  }
});

test("ajustar altera ou descarta; se ele lançar, a resposta não muda", async () => {
  class Ajustado extends ZeroDLQExceptionFilter {
    protected override ajustar(falha: any) {
      if (falha.origem.endsWith("fora")) return undefined;
      if (falha.origem.endsWith("enorme")) throw new Error("bug no ajuste");
      return { ...falha, erro_mensagem: "***" };
    }
  }
  const { app, chamar, enviados } = await subir({ filtro: Ajustado });
  try {
    assert.equal((await chamar("fora")).status, 503);
    assert.equal((await chamar("enorme")).status, 500);
    assert.equal((await chamar("1", { method: "POST" })).status, 500);
    await esperar(20);
    assert.deepEqual(enviados.map((e) => e.corpo.erro_mensagem), ["***"]);
  } finally {
    await app.close();
  }
});
