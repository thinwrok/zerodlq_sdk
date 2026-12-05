# Relay do ZeroDLQ em Cloud Functions for Firebase

Recebe a falha do navegador ([SDK de front](../../front/javascript/)), valida o ID token do Firebase Authentication e a repassa ao ZeroDLQ com o [SDK de servidor](../typescript/). A chave fica no Secret Manager.

```
navegador  --(ID token do Firebase)-->  zerodlqFalhas  --(chave zdlq_)-->  ZeroDLQ
```

| Arquivo | O que tem |
|---|---|
| `functions/src/index.ts` | Entrada: função HTTP de 2ª geração, parâmetros, secret, Auth e App Check. |
| `functions/src/relay.ts` | CORS, tamanho, taxa, campos permitidos e chamada ao ZeroDLQ. |
| `firebase.json` | Codebase `zerodlq`, runtime `nodejs22` e emuladores. |

## Versões

| | Suportado | Testado |
|---|---|---|
| Node.js | 22 (runtime da função) | 22.23.5; os testes também em 26.12.1 |
| `firebase-functions` | 7 | 7.4.0 |
| `firebase-admin` | 14 | 14.5.1 |
| `firebase-tools` (CLI) | 15 | 15.38.1 |

**Executado no emulador** (Functions e Authentication, projeto `demo-zerodlq`, API do ZeroDLQ falsa em `localhost`): *preflight*, origem de fora, sem token, token inválido, `GET`, corpo grande e inclusão aceita.

**Não verificado:** publicação em um projeto real, Secret Manager, ID token assinado de produção (os do emulador não são assinados) e App Check fora dos testes com verificador falso.

## Publicar

Publicar Cloud Functions exige o plano Blaze. A partir da raiz deste repositório:

```sh
cd back/typescript
npm ci
npm run build

cd ../firebase/functions
npm run sdk       # empacota o SDK em zerodlq-0.1.0.tgz, que sobe junto com a função
npm install
```

O pacote `zerodlq` não está publicado no npm: sem o `npm run sdk`, o `npm install` falha. Ao atualizar o SDK, rode os dois comandos de novo.

Copie [exemplos/env.exemplo](exemplos/env.exemplo) para `functions/.env`, ajuste, e então, em `back/firebase`:

```sh
firebase functions:secrets:set ZERODLQ_CHAVE --project SEU-PROJETO
firebase deploy --only functions:zerodlq --project SEU-PROJETO
```

O `codebase` próprio evita que a publicação mexa nas funções que o projeto já tem. Para levar ao seu repositório, copie a pasta `functions/` (com o `.tgz`) para uma pasta própria e acrescente a entrada correspondente na lista `functions` do seu `firebase.json`.

`ORIGENS_PERMITIDAS` aceita várias origens separadas por vírgula, sem barra no final. A função sai na região padrão do Firebase (`us-central1`); mude em `index.ts` se precisar.

## No navegador

```ts
const zerodlq = new ZeroDLQNavegador({
  url: "https://us-central1-SEU-PROJETO.cloudfunctions.net/zerodlqFalhas",
  cabecalhos: async () => ({ Authorization: `Bearer ${await getAuth().currentUser?.getIdToken()}` }),
});
```

Sem usuário logado, a função responde 401 e `enviar` devolve `false`. Com App Check, veja [exemplos/navegador.ts](exemplos/navegador.ts).

## Regras aplicadas

- ID token validado com `verifyIdToken` do Admin SDK. A revogação não é consultada: um token revogado vale até vencer (no máximo 1 hora).
- **Quem consegue um ID token do seu projeto pode registrar falhas.** Com cadastro aberto ou login anônimo ligados, restrinja mais em `verificarToken`, em `index.ts` (por exemplo, recusando `firebase.sign_in_provider === "anonymous"`).
- App Check opcional: com `EXIGIR_APP_CHECK=true`, o cabeçalho `X-Firebase-AppCheck` também é exigido e verificado. Ele atesta o aplicativo, não o usuário; ligue só depois de registrar o App Check no console e de o front enviar o token. Não há proteção contra repetição do mesmo token.
- Corpo de até 16 KB.
- 20 envios por usuário por minuto.
- Só `POST`, só inclusão. Campos copiados: `mensagem`, `erro_mensagem`, `erro_classe`, `stack_trace`, `id_origem`, `correlation_id`, `ocorrido_em`.
- `tipo_origem` é `api` e `origem` é `POST /app-web`, fixos no servidor. Sem `id_origem`, o relay gera um.
- CORS só para as origens listadas. CORS protege o navegador do usuário, não a função: quem chama fora do navegador não passa por ele; a barreira é o token.
- A função é pública (`invoker: "public"`) para o navegador alcançá-la; quem autentica é o código.
- A resposta não repete o erro da API; o log recebe só o status ou o código do erro.

## Limite do limitador

A contagem fica **na memória de cada instância**:

- Com `maxInstances: 3`, um usuário pode chegar a cerca de 60 envios por minuto, não 20.
- A contagem zera quando a instância reinicia, e a janela é o minuto do relógio: na virada cabem duas cotas seguidas.
- Só conta chamada com token válido. Chamada sem token recebe 401, mas continua invocando a função e gerando custo.
- O tamanho é conferido depois de a plataforma já ter recebido o corpo.

Serve para conter laço de erro, não abuso deliberado. Para um teto garantido, conte no Firestore ou em um Redis; contra abuso, use App Check e alertas de orçamento.

## Segurança de transporte

O trecho navegador → função usa o TLS do navegador e do Google; o trecho função → ZeroDLQ, o TLS do Node.js. O relay não fixa versão, cifra nem curva e não desliga a validação do certificado. O uso da troca de chaves híbrida X25519MLKEM768 não foi verificado.

## Dado pessoal

`mensagem`, `erro_mensagem` e `stack_trace` vêm do navegador. Mascare no front antes de enviar. Veja em [openapi.yaml](../../openapi.yaml) o que a API mascara e o que não mascara.

## Desenvolvimento

Em `functions/`, depois do `npm run sdk` e do `npm install`:

```sh
npm test       # sem rede; Node.js 22.18 ou superior
npm run check  # tipos (inclui testes e exemplos)
npm run build
```

Os testes usam o SDK de front a partir do código-fonte ([front/javascript](../../front/javascript/)), então rodam só dentro deste repositório.

Para o emulador, crie `functions/.env.local` (como o `env.exemplo`, com `ZERODLQ_URL=http://localhost:PORTA` de uma API de teste) e `functions/.secret.local` (`ZERODLQ_CHAVE=zdlq_xxxxxxxx`). Em `back/firebase`:

```sh
firebase emulators:start --project demo-zerodlq
```
