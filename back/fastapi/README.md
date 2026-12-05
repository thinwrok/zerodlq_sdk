# ZeroDLQ para FastAPI

Middleware ASGI que registra no ZeroDLQ a exceção não tratada de uma requisição, como `tipo_origem` `"api"`. O envio é feito em segundo plano, fora do loop de eventos, usando o [SDK Python](../python/).

> A chave dá acesso aos dados do sistema: use só no servidor, lida de variável de ambiente ou cofre.

## Instalação

Nem `zerodlq` nem `zerodlq-fastapi` estão publicados no PyPI. Instale os dois a partir deste repositório, **no mesmo comando**:

```sh
pip install ./back/python ./back/fastapi
```

Não instale esses nomes a partir de um índice de pacotes: um pacote com o mesmo nome lá não é deste projeto.

## Começando

```python
from fastapi import FastAPI
from zerodlq_fastapi import ZeroDLQMiddleware, criar_cliente

app = FastAPI()
# ... os seus outros middlewares ...
app.add_middleware(ZeroDLQMiddleware, cliente=criar_cliente())  # por último
```

`criar_cliente()` lê o ambiente; os argumentos `url`, `chave` e `timeout` têm prioridade. Configuração ausente ou URL inválida lança `ValueError` ao subir a aplicação.

| Variável | Conteúdo |
|---|---|
| `ZERODLQ_URL` | `https://zerodlq.exemplo.invalid` |
| `ZERODLQ_CHAVE` | `zdlq_xxxxxxxx...` |
| `ZERODLQ_TIMEOUT` | Segundos; padrão 10. |

O retorno é o cliente do SDK Python, que serve também fora do middleware (`incluir_falha`, `batimento`...). Ele é síncrono: em função `async`, chame com `await asyncio.to_thread(cliente.batimento)`.

## O que é enviado

| Campo | Conteúdo |
|---|---|
| `tipo_origem` | `"api"`. |
| `origem` | Método e modelo da rota (`GET /pedidos/{pedido}`), não o caminho preenchido. |
| `id_origem` | UUID gerado pelo SDK. |
| `mensagem` | Texto fixo com método e rota. |
| `erro_classe`, `erro_mensagem`, `stack_trace` | Da exceção, cortados nos limites do contrato. |
| `ocorrido_em` | Hora do registro, em UTC. |

Por padrão **não são enviados** corpo, cabeçalhos, query string nem usuário.

> **Atenção a dado pessoal:** a mensagem da exceção e o stack trace vão como estão e a API não os mascara. Uma mensagem de erro pode citar valores da requisição ou do banco. Mascare em `antes_de_enviar`.

Exceção: erro de validação (`ValidationError` do Pydantic e os do FastAPI, como `ResponseValidationError`), cuja mensagem repete os valores validados: nesse caso vão só os tipos de erro e os quadros do stack trace. Se ele aparece apenas na cadeia de causas, a mensagem inteira é omitida.

`antes_de_enviar` recebe `(falha, request)` e devolve a falha, alterada ou não, ou `None` para não registrar. Se a função lançar erro, nada é enviado. Ela roda **no loop de eventos**: não faça E/S nela. O corpo da requisição não está disponível ali.

```python
def mascarar(falha, request):
    falha["erro_mensagem"] = "(omitida)"
    falha.pop("stack_trace", None)
    return falha

app.add_middleware(ZeroDLQMiddleware, cliente=criar_cliente(), antes_de_enviar=mascarar)
```

Sobre `origem`:

- Em sub-aplicação montada (`app.mount`), o prefixo da montagem não entra: ele pode conter valores preenchidos.
- Quando não há modelo de rota (erro em outro middleware antes do roteamento, rota Starlette pura), fica `GET (rota desconhecida)`.

## O que é registrado

Registra a exceção que chega ao middleware sem tratamento, inclusive a de tarefa em `BackgroundTasks` e a que um handler de `Exception` transforma em 500.

Não registra: `HTTPException`, o 422 de validação da requisição, exceção com handler próprio (`@app.exception_handler(MinhaExcecao)`), a que outro middleware mais interno converte em resposta, desconexão do cliente (`ClientDisconnect`) e WebSocket.

## Entrega

- A resposta não espera pelo envio e não muda: a exceção continua subindo normalmente.
- Há uma thread de envio por processo e fila de até 100 falhas. Fila cheia: a falha é descartada.
- Falha no envio ou descarte vira aviso no logger `zerodlq`. **Não há reenvio.**
- A fila fica em memória: o que estiver pendente quando o processo encerrar se perde. Para esperar no desligamento, chame `aguardar` no `lifespan` (veja [exemplos/app.py](exemplos/app.py)).

## Segurança de transporte

As regras são as do [SDK Python](../python/README.md#segurança-de-transporte), que faz o envio: só `https://` (`http://` apenas para `localhost`, `127.0.0.1` e `[::1]`), sem seguir redirecionamento, com o TLS do runtime. Lá está também o que foi verificado sobre a troca de chaves híbrida por versão de Python e OpenSSL.

## Versões

Suportado: Python 3.11 ou superior e FastAPI 0.115 ou superior, com Pydantic 2.

Testado em 05/12/2026, no Windows, com o `TestClient`:

| Python | FastAPI | Starlette | Pydantic |
|---|---|---|---|
| 3.11.9 | 0.115.0 | 0.38.6 | 2.14.4 |
| 3.14.10 | 0.165.1 | 1.10.0 | 2.14.4 |

Também: uma requisição real com uvicorn 0.55.0 (Python 3.14), enviando a um servidor falso local.

Não testado: Linux, macOS, Python 3.12 e 3.13, versões intermediárias do FastAPI, Pydantic 1, gunicorn ou vários workers, proxy e uma API real.

## Desenvolvimento

Dentro de `back/fastapi`, com um ambiente virtual ativo:

```sh
pip install ../python ".[teste]"
python -m unittest discover -s tests
```

Os testes usam um servidor falso em `127.0.0.1`, sem rede externa. Com FastAPI 0.115, o `TestClient` pede `httpx<0.28` no lugar do `httpx2`.
