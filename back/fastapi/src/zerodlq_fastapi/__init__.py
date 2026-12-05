"""Integração do ZeroDLQ com FastAPI (middleware ASGI).

    app.add_middleware(ZeroDLQMiddleware, cliente=criar_cliente())
"""

import logging
import os
import queue
import threading
import traceback
import uuid
from collections.abc import Callable
from datetime import datetime, timezone

from fastapi.exceptions import ValidationException
from pydantic import ValidationError
from starlette.requests import ClientDisconnect, Request
from zerodlq import NovaFalha, ZeroDLQ

__all__ = ["ZeroDLQMiddleware", "aguardar", "criar_cliente"]

logger = logging.getLogger("zerodlq")

AntesDeEnviar = Callable[[NovaFalha, Request], NovaFalha | None]

# O str() destas repete os valores validados, que podem ser o corpo da requisição ou da resposta.
_VALIDACAO = (ValidationException, ValidationError)


def criar_cliente(url: str | None = None, chave: str | None = None, timeout: float | None = None) -> ZeroDLQ:
    """Cliente pelos argumentos ou por `ZERODLQ_URL`, `ZERODLQ_CHAVE` e `ZERODLQ_TIMEOUT` (segundos).

    Configuração ausente ou inválida lança `ValueError` aqui, ao subir a aplicação.
    """
    return ZeroDLQ(
        url=url if url is not None else os.environ.get("ZERODLQ_URL", ""),
        chave=chave if chave is not None else os.environ.get("ZERODLQ_CHAVE", ""),
        timeout=timeout if timeout is not None else float(os.environ.get("ZERODLQ_TIMEOUT") or 10.0),
    )


# Uma thread própria, e não o pool do anyio: ele é o mesmo dos endpoints síncronos do FastAPI, e um
# ZeroDLQ lento prenderia as threads da aplicação.
# shortcut: um envio por vez e até 100 na fila; aumentar se houver descarte com a API saudável.
_fila: queue.Queue = queue.Queue(maxsize=100)
_trava = threading.Lock()
_remetente: threading.Thread | None = None


def aguardar(timeout: float | None = None) -> bool:
    """Espera os envios pendentes e diz se terminaram. Bloqueia: no loop, use `asyncio.to_thread`."""
    with _fila.all_tasks_done:
        return _fila.all_tasks_done.wait_for(lambda: not _fila.unfinished_tasks, timeout)


def _enfileirar(cliente: ZeroDLQ, falha: NovaFalha) -> None:
    global _remetente
    with _trava:
        # Criada no primeiro uso: uma thread aberta antes de um fork não existe no processo filho.
        if _remetente is None or not _remetente.is_alive():
            _remetente = threading.Thread(target=_enviar, name="zerodlq", daemon=True)
            _remetente.start()
    try:
        _fila.put_nowait((cliente, falha))
    except queue.Full:
        logger.warning("ZeroDLQ: falha não registrada (fila cheia)")


def _enviar() -> None:
    while True:
        cliente, falha = _fila.get()
        try:
            cliente.incluir_falha(falha)
        except Exception as erro:
            _avisar(erro)
        finally:
            _fila.task_done()


def _avisar(erro: Exception) -> None:
    # Só o tipo e o código: a mensagem de um erro qualquer pode trazer dado da requisição.
    logger.warning(
        "ZeroDLQ: falha não registrada (%s %s %s)",
        type(erro).__name__,
        getattr(erro, "status", ""),
        getattr(erro, "erro", ""),
    )


class ZeroDLQMiddleware:
    """Registra exceção não tratada de requisição HTTP como `tipo_origem` "api", em segundo plano.

    Não envia corpo, cabeçalhos, query string, caminho preenchido nem usuário. Envia a mensagem
    e o stack trace da exceção (menos em erro de validação). Nunca muda a resposta: a exceção
    continua subindo.
    """

    def __init__(self, app, *, cliente: ZeroDLQ, antes_de_enviar: AntesDeEnviar | None = None):
        self.app = app
        self._cliente = cliente
        self._antes_de_enviar = antes_de_enviar

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        try:
            await self.app(scope, receive, send)
        except ClientDisconnect:  # o cliente desistiu: não é falha da aplicação
            raise
        except Exception as excecao:
            self._registrar(scope, excecao)
            raise

    def _registrar(self, scope, excecao: Exception) -> None:
        try:
            falha = _montar_falha(scope, excecao)
            if self._antes_de_enviar:
                falha = self._antes_de_enviar(falha, Request(scope))
            if falha is not None:
                _enfileirar(self._cliente, falha)
        except Exception as erro:
            _avisar(erro)


def _rota(scope) -> str:
    """O modelo da rota (`/pedidos/{id}`), nunca o caminho preenchido: ele pode ter dado pessoal."""
    # FastAPI recente: em router incluído, só o contexto efetivo traz o modelo com o prefixo.
    # Estrutura privada: se mudar de forma, cai em scope["route"] sem deixar de registrar.
    interno = scope.get("fastapi")
    contexto = interno.get("effective_route_context") if isinstance(interno, dict) else None
    for objeto in (contexto, scope.get("route")):
        modelo = getattr(objeto, "path_format", None) or getattr(objeto, "path", None)
        if modelo:
            return modelo
    return "(rota desconhecida)"


def _tem_validacao(excecao: BaseException) -> bool:
    """Procura erro de validação na exceção, nas causas e nos grupos."""
    pendentes, vistas = [excecao], set()
    while pendentes:
        atual = pendentes.pop()
        if atual is None or id(atual) in vistas:
            continue
        if isinstance(atual, _VALIDACAO):
            return True
        vistas.add(id(atual))
        pendentes += [atual.__cause__, atual.__context__, *getattr(atual, "exceptions", ())]
    return False


def _montar_falha(scope, excecao: Exception) -> NovaFalha:
    origem = f"{scope['method']} {_rota(scope)}"
    classe = type(excecao).__qualname__
    if isinstance(excecao, _VALIDACAO):
        erros = excecao.errors()
        tipos = ", ".join(sorted({str(e.get("type")) for e in erros}))
        mensagem = f"{len(erros)} erro(s) de validação: {tipos} (valores omitidos)"
        pilha = "".join(traceback.format_tb(excecao.__traceback__)) + classe
    elif _tem_validacao(excecao):
        mensagem = "(omitida: há erro de validação na cadeia de causas)"
        pilha = "".join(traceback.format_tb(excecao.__traceback__)) + classe
    else:
        mensagem = str(excecao) or classe
        pilha = "".join(traceback.format_exception(excecao))
    return {
        "tipo_origem": "api",
        "origem": origem,
        "id_origem": str(uuid.uuid4()),
        "mensagem": f"Exceção não tratada em {origem}",
        "erro_classe": classe,
        # Limites do contrato: acima deles a API recusa o registro inteiro.
        "erro_mensagem": _cortar(mensagem, 4 * 1024),
        "stack_trace": _cortar(pilha, 64 * 1024, fim=True),
        "ocorrido_em": datetime.now(timezone.utc).isoformat(),
    }


def _cortar(texto: str, limite: int, fim: bool = False) -> str:
    """Corta em bytes UTF-8, tira o caractere nulo e, com `fim`, preserva o final."""
    bruto = texto.replace("\x00", "").encode("utf-8", "replace")
    bruto = bruto[-limite:] if fim else bruto[:limite]
    return bruto.decode("utf-8", "ignore")
