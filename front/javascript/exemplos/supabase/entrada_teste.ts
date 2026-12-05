// Executa a entrada da Edge Function (index.ts) no Deno, sem o Supabase: ambiente simulado,
// chaves de teste geradas na hora e um ZeroDLQ falso em 127.0.0.1.
// Rode numa cópia da pasta functions/zerodlq-falhas, já com o zerodlq.ts e este arquivo:
//   deno test --allow-env --allow-net --allow-read entrada_teste.ts
import { exportJWK, generateKeyPair, SignJWT } from "npm:jose@6";

const ORIGEM = "https://app.exemplo.invalid";
const CHAVE = "zdlq_xxxxxxxx";
const GUID = "00000000-0000-0000-0000-000000000000";

function conferir(condicao: boolean, detalhe: unknown = ""): void {
  if (!condicao) throw new Error(`falhou: ${JSON.stringify(detalhe)}`);
}

Deno.test("entrada da função: CORS, tamanho, JWT e inclusão", async () => {
  const recebidos: { autorizacao: string | null; corpo: Record<string, unknown> }[] = [];
  const falso = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen() {} }, async (req) => {
    recebidos.push({ autorizacao: req.headers.get("Authorization"), corpo: await req.json() });
    return Response.json(
      { guid: GUID, registrado_em: "2000-01-01T00:00:00Z", status: 1 },
      { status: 201 },
    );
  });

  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "teste", alg: "ES256" };
  Deno.env.set("SUPABASE_URL", "http://127.0.0.1:1");
  Deno.env.set("SUPABASE_PUBLISHABLE_KEYS", '{"default":"sb_publishable_ficticia"}');
  Deno.env.set("SUPABASE_SECRET_KEYS", '{"default":"sb_secret_ficticia"}');
  Deno.env.set("SUPABASE_JWKS", JSON.stringify({ keys: [jwk] }));
  Deno.env.set("ORIGENS_PERMITIDAS", ORIGEM);
  Deno.env.set("ZERODLQ_URL", `http://127.0.0.1:${falso.addr.port}`);
  Deno.env.set("ZERODLQ_CHAVE", CHAVE);
  const { default: funcao } = await import("./index.ts");

  const jwt = (role: string, chave = privateKey) =>
    new SignJWT({ role })
      .setProtectedHeader({ alg: "ES256", kid: "teste" })
      .setSubject("usuario-ficticio")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(chave);

  async function chamar(metodo: string, cabecalhos: Record<string, string>, corpo?: string) {
    const resposta = await funcao.fetch(
      new Request("http://funcao.invalid/zerodlq-falhas", {
        method: metodo,
        headers: { Origin: ORIGEM, ...cabecalhos },
        body: corpo,
      }),
    );
    await resposta.body?.cancel();
    return resposta;
  }

  const falha = JSON.stringify({ mensagem: "pedido 000", erro_mensagem: "exemplo", origem: "x" });
  const bearer = async (role: string, chave = privateKey) => ({
    Authorization: `Bearer ${await jwt(role, chave)}`,
  });

  try {
    const preflight = await chamar("OPTIONS", {});
    conferir(preflight.status === 204, preflight.status);
    conferir(preflight.headers.get("Access-Control-Allow-Origin") === ORIGEM);

    const origemRuim = await chamar("OPTIONS", { Origin: "https://outra.exemplo.invalid" });
    conferir(origemRuim.status === 403, origemRuim.status);

    const grande = await chamar("POST", {}, "x".repeat(16 * 1024 + 1));
    conferir(grande.status === 413, grande.status);

    const semJwt = await chamar("POST", {}, falha);
    conferir(semJwt.status === 401, semJwt.status);

    const outra = await generateKeyPair("ES256");
    const assinaturaRuim = await chamar("POST", await bearer("authenticated", outra.privateKey), falha);
    conferir(assinaturaRuim.status === 401, assinaturaRuim.status);

    const anonimo = await chamar("POST", await bearer("anon"), falha);
    conferir(anonimo.status === 401, anonimo.status);
    conferir(recebidos.length === 0, recebidos);

    const ok = await chamar("POST", await bearer("authenticated"), falha);
    conferir(ok.status === 201, ok.status);
    conferir(recebidos.length === 1, recebidos);
    conferir(recebidos[0].autorizacao === `Bearer ${CHAVE}`);
    conferir(recebidos[0].corpo.origem === "POST /app-web", recebidos[0].corpo);
    conferir(recebidos[0].corpo.tipo_origem === "api", recebidos[0].corpo);
  } finally {
    await falso.shutdown();
  }
});
