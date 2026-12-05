"""Servidor falso em 127.0.0.1: guarda o que recebeu e devolve as respostas programadas."""

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class ServidorFalso:
    def __init__(self):
        self.pedidos = []  # (método, caminho, cabeçalhos, corpo)
        self.respostas = []  # (status, corpo) ou (status, corpo, cabeçalhos)
        self.liberar = threading.Event()  # clear() segura as respostas
        self.liberar.set()
        falso = self

        class Handler(BaseHTTPRequestHandler):
            def atender(self):
                corpo = self.rfile.read(int(self.headers.get("Content-Length", 0)))
                falso.pedidos.append((self.command, self.path, self.headers, corpo))
                status, resposta, *extra = falso.respostas.pop(0)
                falso.liberar.wait(5)
                if resposta is None:
                    bruto = b""
                elif isinstance(resposta, str):
                    bruto = resposta.encode()
                else:
                    bruto = json.dumps(resposta).encode()
                self.send_response(status)
                for nome, valor in (extra[0] if extra else {}).items():
                    self.send_header(nome, valor)
                self.send_header("Content-Length", str(len(bruto)))
                self.end_headers()
                self.wfile.write(bruto)

            do_GET = do_POST = do_PATCH = atender

            def log_message(self, *args):
                pass

        self._servidor = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self._servidor.server_port}"
        threading.Thread(target=self._servidor.serve_forever, args=(0.05,), daemon=True).start()

    def fechar(self):
        self._servidor.shutdown()
        self._servidor.server_close()
