"""Roda o exemplo em C já compilado contra o servidor falso de testar_dll.py.

Uso, a partir de back/rust:  python ffi/testes/testar_exemplo_c.py <caminho-do-executavel>
No Linux, aponte LD_LIBRARY_PATH para a pasta da libzerodlq.so.
"""

import json
import os
import subprocess
import sys
import threading

from testar_dll import CHAVE, Falso, ThreadingHTTPServer, conferir, pedidos

servidor = ThreadingHTTPServer(("127.0.0.1", 0), Falso)
threading.Thread(target=servidor.serve_forever, daemon=True).start()
config = {"url": f"http://127.0.0.1:{servidor.server_port}", "chave": CHAVE}
subprocess.run([os.path.abspath(sys.argv[1])], env=os.environ | {"ZERODLQ_CONFIG": json.dumps(config)},
               check=True, timeout=60)
conferir([p[:3] for p in pedidos] == [("POST", "/v1/mensagens", f"Bearer {CHAVE}")], pedidos)
servidor.shutdown()
print("OK: exemplo em C chamou a biblioteca")
