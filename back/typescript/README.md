# ZeroDLQ para TypeScript e Node.js

SDK de **servidor** da API v1 do ZeroDLQ. Sem dependências de produção; Node.js 22.18 ou superior.

> Não use no navegador: a chave dá acesso aos dados do sistema e qualquer pessoa conseguiria copiá-la.

## Instalação

O pacote ainda não está publicado no npm. Gere-o a partir deste repositório:

```sh
cd back/typescript
npm install
npm run build
npm pack
```

No seu projeto:

```sh
npm install caminho/para/zerodlq-0.1.0.tgz
```

O pacote é ESM.

## Começando

```ts
import { ZeroDLQ } from "zerodlq";

const zerodlq = new ZeroDLQ({
  url: process.env.ZERODLQ_URL!,     // https://zerodlq.exemplo.invalid
  chave: process.env.ZERODLQ_CHAVE!, // zdlq_xxxxxxxx...
});

const { guid } = await zerodlq.incluirFalha({
  tipo_origem: "job",
  origem: "job-exemplo",
  id_origem: "execucao-000",
  mensagem: "linha 1",
  erro_mensagem: "registro não encontrado",
});
```

Os nomes dos campos são os mesmos do contrato (`openapi.yaml`).

A `url` precisa ser `https://`; `http://` só é aceito para `localhost`, `127.0.0.1` e `[::1]`. Qualquer outra é erro na construção do cliente.

A `chave` com espaço, quebra de linha ou caractere de controle também é recusada na construção, sem aparecer no erro. Confira se a variável de ambiente ou o *secret* não ganhou uma quebra de linha no fim.

| Método | Faz |
|---|---|
| `incluirFalha(falha)` | Registra uma falha. |
| `alterarStatus(guid, mudanca)` | Altera somente o status. |
| `consultar(filtros)` | Uma página do período. |
| `consultarTodas(filtros)` | Percorre todas as páginas. |
| `detalhe(guid)` | Payload, headers, stack trace e histórico. |
| `agrupadas(filtros)` | Causas que mais se repetem. |
| `batimento()` | Avisa que o processo está vivo. |
| `sistemas()` | Último contato de cada sistema. |

## Paginação

```ts
for await (const falha of zerodlq.consultarTodas({ de, ate, status: [1] })) {
  console.log(falha.guid);
}
```

`de` e `ate` são obrigatórios, com janela de até 31 dias.

## Erros

```ts
import { ZeroDLQError } from "zerodlq";

try {
  await zerodlq.incluirFalha(falha);
} catch (erro) {
  if (erro instanceof ZeroDLQError) {
    console.error(erro.status, erro.erro, erro.message, erro.campos);
  } else {
    throw erro; // rede ou timeout: erro nativo do fetch
  }
}
```

Códigos e significados em [docs/erros.md](../../docs/erros.md).

## O que o SDK acrescenta à chamada HTTP

- Autenticação e `Content-Type`.
- Tipos para requisições e respostas.
- Erro da API como `ZeroDLQError`.
- Paginação por cursor.
- Tempo máximo por requisição (`timeoutMs`, padrão 10 s).
- Redirecionamento não é seguido: um 3xx vira `ZeroDLQError`.

Ele **não repete requisições**. A inclusão aceita duplicata: se você reenviar depois de um timeout, podem nascer dois registros.

## Segurança de transporte

O SDK usa o TLS do runtime: não fixa versão, cifra nem curva e não tem opção para desligar a validação do certificado. Não foi verificado a partir de qual versão do Node.js a troca de chaves híbrida X25519MLKEM768 vem ligada por padrão.

## Exemplos

Em [exemplos/](exemplos/), com dados fictícios. Para rodar direto o `.ts`, use Node.js 22.18 ou superior:

```sh
npm install
npm run build
ZERODLQ_URL=https://zerodlq.exemplo.invalid ZERODLQ_CHAVE=zdlq_xxxxxxxx... node exemplos/incluir-falha.ts
```

No PowerShell:

```powershell
$env:ZERODLQ_URL = "https://zerodlq.exemplo.invalid"
$env:ZERODLQ_CHAVE = "zdlq_xxxxxxxx..."
node exemplos/incluir-falha.ts
```

## Desenvolvimento

Os testes rodam o `.ts` direto: use Node.js 22.18 ou superior.

```sh
npm test       # testes, sem rede
npm run check  # tipos (inclui testes e exemplos; rode build antes)
npm run build
```
