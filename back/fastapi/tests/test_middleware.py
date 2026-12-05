import json
import os
import traceback
import unittest
from unittest import mock

from fastapi import APIRouter, BackgroundTasks, FastAPI, HTTPException
from fastapi.responses import PlainTextResponse
from fastapi.testclient import TestClient
from pydantic import BaseModel

from falso import ServidorFalso
from zerodlq import ZeroDLQ
from zerodlq_fastapi import ZeroDLQMiddleware, aguardar, criar_cliente

CHAVE = "zdlq_xxxxxxxx"


class Numero(BaseModel):
    n: int


class ErroTratado(Exception):
    pass


def montar_app(**middleware) -> FastAPI:
    app = FastAPI()
    if middleware:
        app.add_middleware(ZeroDLQMiddleware, **middleware)

    @app.post("/pedidos/{pedido}/")
    def quebrar(pedido: str):
        raise RuntimeError("falha de exemplo")

    @app.get("/assincrona")
    async def quebrar_assincrona():
        raise RuntimeError("falha de exemplo")

    @app.get("/grande")
    def grande():
        raise ValueError("é" * 10_000 + "\x00\udcff")

    @app.get("/ok")
    def ok():
        return {"ok": True}

    @app.get("/http")
    def http():
        raise HTTPException(503, "indisponível")

    @app.get("/numero/{n}")
    def numero(n: int):
        return {"n": n}

    @app.exception_handler(ErroTratado)
    def tratar(request, erro):
        return PlainTextResponse("tratado", 409)

    @app.get("/tratado")
    def tratado():
        raise ErroTratado()

    @app.get("/resposta-invalida", response_model=Numero)
    def resposta_invalida():
        return {"n": "marca-resposta"}

    @app.get("/validacao")
    def validacao():
        Numero(n="marca-valor")

    @app.get("/validacao-encadeada")
    def validacao_encadeada():
        try:
            Numero(n="marca-valor")
        except ValueError as erro:
            raise RuntimeError(f"não deu: {erro}") from erro

    rotas = APIRouter(prefix="/itens")

    @rotas.get("/{item}")
    def item(item: str):
        raise RuntimeError("falha de exemplo")

    app.include_router(rotas, prefix="/api/{versao}")
    sub = FastAPI()
    sub.get("/c/{x}")(item_da_sub)
    app.mount("/m/{y}", sub)
    return app


def item_da_sub(x: str):
    raise RuntimeError("falha de exemplo")


class Middleware(unittest.TestCase):
    def setUp(self):
        self.falso = ServidorFalso()
        self.addCleanup(self.falso.fechar)
        # Primeiro libera e espera o envio; só depois (ordem inversa) o servidor fecha.
        self.addCleanup(aguardar, 5)
        self.addCleanup(self.falso.liberar.set)

    def http(self, url=None, timeout=5, **extra):
        cliente = ZeroDLQ(url=url or self.falso.url, chave=CHAVE, timeout=timeout)
        return TestClient(montar_app(cliente=cliente, **extra), raise_server_exceptions=False)

    def enviado(self):
        self.assertTrue(aguardar(5))
        self.assertEqual(len(self.falso.pedidos), 1)
        return json.loads(self.falso.pedidos.pop()[3])

    def test_registra_como_api_sem_dados_da_requisicao(self):
        http = self.http()
        self.falso.respostas.append((201, {}))
        http.cookies.set("sessao", "marca-cookie")
        resposta = http.post(
            "/pedidos/marca-caminho/?q=marca-query",
            json={"campo": "marca-corpo"},
            headers={"X-Teste": "marca-cabecalho", "X-Request-ID": "marca-id"},
        )
        self.assertEqual(resposta.status_code, 500)
        self.assertTrue(aguardar(5))
        self.assertNotIn(b"marca-", self.falso.pedidos[0][3])
        falha = self.enviado()
        self.assertEqual(
            set(falha),
            {"tipo_origem", "origem", "id_origem", "mensagem", "erro_classe", "erro_mensagem", "stack_trace", "ocorrido_em"},
        )
        self.assertEqual(falha["tipo_origem"], "api")
        self.assertEqual(falha["origem"], "POST /pedidos/{pedido}/")
        self.assertEqual(falha["erro_classe"], "RuntimeError")
        self.assertEqual(falha["erro_mensagem"], "falha de exemplo")
        self.assertIn("RuntimeError: falha de exemplo", falha["stack_trace"])
        self.assertTrue(falha["id_origem"] and falha["mensagem"] and falha["ocorrido_em"])

    def test_origem_usa_o_modelo_da_rota(self):
        http = self.http()
        casos = {
            "/assincrona": "GET /assincrona",
            "/api/marca-v/itens/marca-i": "GET /api/{versao}/itens/{item}",
            # Sub-app montada: o prefixo do mount (que aqui tem valor preenchido) não entra.
            "/m/marca-m/c/marca-x": "GET /c/{x}",
        }
        for caminho, origem in casos.items():
            with self.subTest(caminho):
                self.falso.respostas.append((201, {}))
                self.assertEqual(http.get(caminho).status_code, 500)
                falha = self.enviado()
                self.assertEqual(falha["origem"], origem)
                self.assertNotIn("marca-", json.dumps(falha))

    def test_excecao_fora_de_rota(self):
        async def quebrar(scope, receive, send):
            raise RuntimeError("falha de exemplo")

        cliente = ZeroDLQ(url=self.falso.url, chave=CHAVE)
        http = TestClient(ZeroDLQMiddleware(quebrar, cliente=cliente), raise_server_exceptions=False)
        self.falso.respostas.append((201, {}))
        http.get("/marca-caminho")
        self.assertEqual(self.enviado()["origem"], "GET (rota desconhecida)")

    def test_estrutura_interna_do_fastapi_diferente_nao_impede_o_registro(self):
        async def quebrar(scope, receive, send):
            scope["fastapi"] = object()
            raise RuntimeError("falha de exemplo")

        cliente = ZeroDLQ(url=self.falso.url, chave=CHAVE)
        http = TestClient(ZeroDLQMiddleware(quebrar, cliente=cliente), raise_server_exceptions=False)
        self.falso.respostas.append((201, {}))
        with self.assertNoLogs("zerodlq"):
            http.get("/x")
            self.assertEqual(self.enviado()["origem"], "GET (rota desconhecida)")

    def test_erro_de_validacao_nao_leva_os_valores(self):
        http = self.http()
        casos = {
            "/resposta-invalida": "ResponseValidationError",
            "/validacao": "ValidationError",
            "/validacao-encadeada": "RuntimeError",
        }
        for caminho, classe in casos.items():
            with self.subTest(caminho):
                self.falso.respostas.append((201, {}))
                self.assertEqual(http.get(caminho).status_code, 500)
                falha = self.enviado()
                self.assertEqual(falha["erro_classe"], classe)
                self.assertIn("validação", falha["erro_mensagem"])
                # O stack_trace traz só os quadros, sem mensagem (o código do teste cita "marca-").
                self.assertNotIn("input", falha["stack_trace"])
                self.assertNotIn("não deu:", falha["erro_mensagem"])
                if caminho == "/resposta-invalida":
                    self.assertNotIn("marca-", json.dumps(falha))
                    self.assertIn("int_parsing", falha["erro_mensagem"])

    def test_nao_registra_o_que_vira_resposta_tratada(self):
        http = self.http()
        with mock.patch.object(ZeroDLQMiddleware, "_registrar") as registrar:
            codigos = [http.get(c).status_code for c in ("/ok", "/http", "/numero/x", "/tratado", "/nao-existe")]
        self.assertEqual(codigos, [200, 503, 422, 409, 404])
        registrar.assert_not_called()

    def test_registra_com_handler_generico_e_em_tarefa_de_fundo(self):
        app = montar_app(cliente=ZeroDLQ(url=self.falso.url, chave=CHAVE))

        @app.exception_handler(Exception)
        def generico(request, erro):
            return PlainTextResponse("erro", 500)

        @app.get("/fundo")
        def fundo(tarefas: BackgroundTasks):
            tarefas.add_task(item_da_sub, "x")
            return {"ok": True}

        http = TestClient(app, raise_server_exceptions=False)
        for caminho, status in (("/assincrona", 500), ("/fundo", 200)):
            with self.subTest(caminho):
                self.falso.respostas.append((201, {}))
                self.assertEqual(http.get(caminho).status_code, status)
                self.assertEqual(self.enviado()["origem"], f"GET {caminho}")

    def test_corta_nos_limites_e_tira_caracteres_invalidos(self):
        http = self.http()
        self.falso.respostas.append((201, {}))
        http.get("/grande")
        falha = self.enviado()
        self.assertEqual(len(falha["erro_mensagem"].encode()), 4096)
        self.assertLessEqual(len(falha["stack_trace"].encode()), 64 * 1024)
        self.assertNotIn("\x00", falha["stack_trace"])

    def test_nao_bloqueia_a_resposta(self):
        http = self.http()
        self.falso.respostas.append((201, {}))
        self.falso.liberar.clear()
        with http:  # um só loop de eventos para as duas requisições
            self.assertEqual(http.get("/assincrona").status_code, 500)
            self.assertEqual(http.get("/ok").status_code, 200)
            # A API ainda não respondeu: as respostas acima não esperaram por ela.
            self.assertFalse(aguardar(0.2))
        self.falso.liberar.set()
        self.assertTrue(aguardar(5))

    def test_fila_cheia_descarta_com_aviso(self):
        http = self.http()
        self.falso.respostas += [(201, {})] * 110
        self.falso.liberar.clear()
        with self.assertLogs("zerodlq", "WARNING") as log:
            for _ in range(105):
                self.assertEqual(http.get("/assincrona").status_code, 500)
        self.assertIn("fila cheia", "".join(log.output))
        self.falso.liberar.set()
        self.assertTrue(aguardar(10))
        self.assertLess(len(self.falso.pedidos), 105)

    def test_resposta_nao_muda_quando_o_registro_falha(self):
        def explodir(falha, request):
            raise KeyError("segredo-do-hook")

        esperado = TestClient(montar_app(), raise_server_exceptions=False).get("/assincrona")
        casos = {
            "erro 500 da API": {},
            "API fora do ar": {"url": "http://127.0.0.1:1", "timeout": 0.5},
            "hook com erro": {"antes_de_enviar": explodir},
        }
        for nome, extra in casos.items():
            with self.subTest(nome):
                http = self.http(**extra)
                self.falso.respostas.append((500, "<html>"))
                with self.assertLogs("zerodlq", "WARNING") as log:
                    resposta = http.get("/assincrona")
                    self.assertTrue(aguardar(5))
                self.assertEqual(
                    (resposta.status_code, resposta.content, resposta.headers),
                    (500, esperado.content, esperado.headers),
                )
                self.assertNotIn(CHAVE, "".join(log.output))
                self.assertNotIn("segredo-do-hook", "".join(log.output))

    def test_a_excecao_original_continua_subindo(self):
        cliente = ZeroDLQ(url=self.falso.url, chave=CHAVE)
        self.falso.respostas.append((201, {}))
        http = TestClient(montar_app(cliente=cliente))
        with self.assertRaisesRegex(RuntimeError, "falha de exemplo"):
            http.get("/assincrona")

    def test_antes_de_enviar_altera_ou_descarta(self):
        def marcar(falha, request):
            falha["responsavel"] = request.method
            return falha

        self.falso.respostas.append((201, {}))
        self.http(antes_de_enviar=marcar).get("/assincrona")
        self.assertEqual(self.enviado()["responsavel"], "GET")
        self.http(antes_de_enviar=lambda falha, request: None).get("/assincrona")
        self.assertTrue(aguardar(5))
        self.assertEqual(self.falso.pedidos, [])


class Configuracao(unittest.TestCase):
    def test_ambiente_e_argumentos(self):
        ambiente = {"ZERODLQ_URL": "https://zerodlq.exemplo.invalid", "ZERODLQ_CHAVE": CHAVE, "ZERODLQ_TIMEOUT": "2"}
        with mock.patch.dict(os.environ, ambiente), mock.patch("zerodlq_fastapi.ZeroDLQ") as construtor:
            criar_cliente()
            construtor.assert_called_with(url=ambiente["ZERODLQ_URL"], chave=CHAVE, timeout=2.0)
            criar_cliente(url="https://outra.exemplo.invalid", timeout=3)
            construtor.assert_called_with(url="https://outra.exemplo.invalid", chave=CHAVE, timeout=3)
        with mock.patch.dict(os.environ, {}, clear=True), mock.patch("zerodlq_fastapi.ZeroDLQ") as construtor:
            criar_cliente()
            construtor.assert_called_with(url="", chave="", timeout=10.0)

    def test_ausente_ou_invalida_falha_na_construcao_sem_mostrar_a_chave(self):
        casos = [
            {},
            {"ZERODLQ_URL": "http://zerodlq.exemplo.invalid", "ZERODLQ_CHAVE": CHAVE},
            {"ZERODLQ_URL": "https://zerodlq.exemplo.invalid", "ZERODLQ_CHAVE": CHAVE + "\r\n"},
        ]
        for ambiente in casos:
            with self.subTest(ambiente), mock.patch.dict(os.environ, ambiente, clear=True):
                with self.assertRaises(ValueError) as captura:
                    criar_cliente()
                self.assertNotIn(CHAVE, "".join(traceback.format_exception(captura.exception)))


if __name__ == "__main__":
    unittest.main()
