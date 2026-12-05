# ZeroDLQ para NestJS

Módulo sobre o [SDK de servidor TypeScript](../typescript/): um serviço injetável e um filtro de exceção **opcional**.

## Versões

| | Suportado | Testado |
|---|---|---|
| NestJS | 11 e 12 | 11.2.12 e 12.6.3 |
| Node.js | 22.12 ou superior | 22.23.5 (NestJS 11 e 12) e 26.12.1 (NestJS 12) |
| Plataforma HTTP | Express e Fastify | os dois |
| TypeScript | | 5.9.3 |

O pacote é ESM. Aplicação CommonJS foi testada com NestJS 11, Express e `"module": "nodenext"` e `"skipLibCheck": true` no `tsconfig.json`; outras configurações de módulo não foram testadas.

## Instalação

Os pacotes ainda não estão publicados no npm. Gere os dois a partir deste repositório:

```sh
cd back/typescript
npm install
npm run build
npm pack

cd ../nestjs
npm install
npm run build
npm pack
```

No seu projeto, instale os dois **no mesmo comando**, para o npm não procurar `zerodlq` no registro:

```sh
npm install caminho/para/zerodlq-0.1.0.tgz caminho/para/zerodlq-nestjs-0.1.0.tgz
```

## Módulo

```ts
import { ZeroDLQModule } from "zerodlq-nestjs";

@Module({
  imports: [
    ZeroDLQModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        url: config.getOrThrow("ZERODLQ_URL"),     // https://zerodlq.exemplo.invalid
        chave: config.getOrThrow("ZERODLQ_CHAVE"), // zdlq_xxxxxxxx...
      }),
    }),
  ],
})
export class AppModule {}
```

Também há `ZeroDLQModule.forRoot({ url, chave })`. As opções são as do SDK (`url`, `chave`, `timeoutMs`, `fetch`). O módulo é global.

## Serviço

`ZeroDLQService` é o cliente `ZeroDLQ` do SDK, com todos os métodos dele (veja o [README do SDK](../typescript/README.md)):

```ts
constructor(@Inject(ZeroDLQService) private readonly zerodlq: ZeroDLQService) {}
```

## Filtro de exceção (opcional)

Nada é capturado sozinho. Para ligar:

```ts
providers: [{ provide: APP_FILTER, useClass: ZeroDLQExceptionFilter }],
```

Ele responde como o filtro padrão do Nest (mesmo status, mesmo corpo, mesmo log) e, depois de responder, registra as exceções que viram **5xx**. Erros 4xx não são registrados.

O que vai:

| Campo | Valor |
|---|---|
| `tipo_origem` | `api` |
| `origem` | método e **modelo** da rota, como `POST /pedidos/:id` |
| `id_origem` | `req.id`, se existir; senão um UUID. O padrão do Fastify é um contador que recomeça a cada execução (veja `genReqId`) |
| `mensagem` | o mesmo texto de `origem` (o contrato exige o campo) |
| `erro_classe`, `erro_mensagem`, `stack_trace` | da exceção; cortados em 4 KB e 64 KB |
| `ocorrido_em` | instante do registro |

O que **não** vai: corpo, cabeçalhos, URL, parâmetros, *query string* e usuário.

> **`erro_mensagem` e `stack_trace` podem conter dado pessoal ou segredo**, se o seu código ou uma biblioteca os puser no texto do erro, e a API não mascara esses campos. Sobrescreva `ajustar` para mascarar ([exemplo](exemplos/filtro-ajustado.ts)).

`ajustar(falha, excecao, host)` devolve a falha a enviar, ou `undefined` para não registrar. O que você acrescentar ali é por sua conta.

Limites:

- O envio não atrasa nem muda a resposta. Se falhar, sai um aviso no log com o status ou o nome do erro; não há repetição nem fila, e o que estiver em andamento se perde se o processo encerrar.
- No máximo 10 envios em andamento; o excedente é descartado.
- Só HTTP. Em outros contextos (GraphQL, por exemplo) a exceção é relançada sem registro; isso não foi testado.
- Exceção tratada por um filtro mais específico seu não passa por este. Pelas regras do Nest, o filtro que captura tudo deve ser declarado antes dos específicos.
- Já tem um filtro global próprio, com outro formato de resposta? Estenda `ZeroDLQExceptionFilter`, chame `this.registrar(excecao, host)` e responda como antes, em vez de ter dois filtros que capturam tudo.

## Segurança

- `url` só `https://` (`http://` apenas para `localhost`, `127.0.0.1` e `[::1]`); redirecionamento não é seguido; chave inválida é recusada na inicialização, sem aparecer no erro.
- Leia a chave de variável de ambiente ou cofre.
- Para receber falhas do navegador, o seu backend precisa autenticar o usuário (por exemplo, o JWT dele) antes de usar o serviço. A API do ZeroDLQ usa só a chave.

## Segurança de transporte

O SDK usa o TLS do runtime: não fixa versão, cifra nem curva e não tem opção para desligar a validação do certificado. Não foi verificado a partir de qual versão do Node.js a troca de chaves híbrida X25519MLKEM768 vem ligada por padrão.

## Exemplos

Em [exemplos/](exemplos/), com dados fictícios. São trechos para o seu projeto; `npm run check` confere os tipos.

## Desenvolvimento

Compile antes o SDK em [back/typescript](../typescript/). Os testes rodam o `.ts` direto (Node.js 22.18 ou superior) e não usam rede externa: sobem a aplicação em `127.0.0.1` e trocam a API por um `fetch` falso.

```sh
npm install
npm test       # compila e testa
npm run check  # tipos (inclui testes e exemplos; rode depois do build)
```
