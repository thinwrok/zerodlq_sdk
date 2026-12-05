"""Aplicação de exemplo com o middleware do ZeroDLQ.

Defina ZERODLQ_URL (https://zerodlq.exemplo.invalid) e ZERODLQ_CHAVE (zdlq_xxxxxxxx...) e rode,
dentro de back/fastapi, com um servidor ASGI instalado:

    uvicorn app:app --app-dir exemplos
"""

import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI

from zerodlq_fastapi import ZeroDLQMiddleware, aguardar, criar_cliente


def mascarar(falha, request):
    """Opcional: a mensagem da exceção pode citar dado pessoal. Devolva None para não registrar."""
    falha["erro_mensagem"] = "(omitida)"
    falha.pop("stack_trace", None)  # o stack trace repete a mensagem
    return falha


@asynccontextmanager
async def ciclo(app):
    yield
    await asyncio.to_thread(aguardar, 5)  # dá tempo aos envios pendentes antes de encerrar


app = FastAPI(lifespan=ciclo)
# Adicione por último: assim ele fica por fora dos outros middlewares seus.
app.add_middleware(ZeroDLQMiddleware, cliente=criar_cliente(), antes_de_enviar=mascarar)


@app.get("/pedidos/{pedido}")
def consultar_pedido(pedido: str):
    raise RuntimeError("registro de exemplo não encontrado")  # vira a falha "GET /pedidos/{pedido}"
