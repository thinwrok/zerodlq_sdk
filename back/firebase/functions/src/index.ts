// Cloud Function (2ª geração): relay entre o navegador e o ZeroDLQ.
import { initializeApp } from "firebase-admin/app";
import { getAppCheck } from "firebase-admin/app-check";
import { getAuth } from "firebase-admin/auth";
import { onRequest } from "firebase-functions/https";
import { defineBoolean, defineSecret, defineString } from "firebase-functions/params";
import { ZeroDLQ } from "zerodlq";
import { criarRelay } from "./relay.ts";

const CHAVE = defineSecret("ZERODLQ_CHAVE");
const URL_API = defineString("ZERODLQ_URL");
const ORIGENS = defineString("ORIGENS_PERMITIDAS");
const EXIGIR_APP_CHECK = defineBoolean("EXIGIR_APP_CHECK", { default: false });

initializeApp();

// Os parâmetros só têm valor em execução; o relay é montado na primeira chamada e mantido,
// porque o limitador vive nele.
let relay: ReturnType<typeof criarRelay> | undefined;

function montar() {
  return criarRelay({
    origensPermitidas: ORIGENS.value().split(",").map((o) => o.trim()),
    registrador: new ZeroDLQ({ url: URL_API.value(), chave: CHAVE.value() }),
    verificarToken: (idToken) => getAuth().verifyIdToken(idToken),
    verificarAppCheck: EXIGIR_APP_CHECK.value() ? (token) => getAppCheck().verifyToken(token) : undefined,
    origem: "POST /app-web",
  });
}

export const zerodlqFalhas = onRequest(
  {
    secrets: [CHAVE],
    // Público para o navegador alcançar; quem autentica é o código.
    invoker: "public",
    // O CORS é o do relay, restrito.
    cors: false,
    // Limita o custo e o teto real do limitador de taxa.
    maxInstances: 3,
    timeoutSeconds: 30,
  },
  async (req, res) => {
    relay ??= montar();
    const { status, headers, corpo } = await relay(req);
    res.status(status).set(headers);
    if (corpo) res.json(corpo);
    else res.end();
  },
);
