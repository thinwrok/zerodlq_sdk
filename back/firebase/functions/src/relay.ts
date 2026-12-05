// Regras do relay, sem nada do Firebase para poderem ser testadas.
import type { NovaFalha } from "zerodlq";

export interface Pedido {
  method: string;
  /** Nomes em minúsculas, como o Node entrega. */
  headers: Record<string, string | string[] | undefined>;
  rawBody?: Uint8Array;
}

export interface Resposta {
  status: number;
  headers: Record<string, string>;
  corpo?: object;
}

export interface Configuracao {
  /** Origens do seu front, como `https://app.exemplo.invalid`. Sem `*`. */
  origensPermitidas: string[];
  /** O SDK de servidor (`ZeroDLQ` atende). */
  registrador: { incluirFalha(falha: NovaFalha): Promise<{ guid: string }> };
  /** Deve rejeitar token inválido ou vencido. */
  verificarToken(idToken: string): Promise<{ uid: string }>;
  /** Informe para exigir App Check. */
  verificarAppCheck?: (token: string) => Promise<unknown>;
  /** Fixado no servidor: o navegador não escolhe onde a falha aparece. */
  origem: string;
  maximoBytes?: number;
  maximoPorMinuto?: number;
}

const OPCIONAIS = ["erro_classe", "stack_trace", "id_origem", "correlation_id", "ocorrido_em"] as const;

export function criarRelay(config: Configuracao) {
  const { registrador, origem, maximoBytes = 16 * 1024, maximoPorMinuto = 20 } = config;

  // Limitador em memória: vale por instância e zera quando ela reinicia (ver o README).
  let janela = 0;
  const contagem = new Map<string, number>();

  function excedeu(usuario: string): boolean {
    const atual = Math.floor(Date.now() / 60_000);
    if (atual !== janela) {
      janela = atual;
      contagem.clear();
    }
    const total = (contagem.get(usuario) ?? 0) + 1;
    contagem.set(usuario, total);
    return total > maximoPorMinuto;
  }

  async function incluir(pedido: Pedido): Promise<Resposta> {
    if (pedido.method !== "POST") return responder(405, "só inclusão (POST)");
    const bytes = pedido.rawBody ?? new Uint8Array();
    if (bytes.byteLength > maximoBytes) return responder(413, "corpo grande demais");

    const idToken = /^Bearer (\S+)$/i.exec(cabecalho(pedido, "authorization"))?.[1];
    if (!idToken) return responder(401, "faça login");
    let uid: string;
    try {
      ({ uid } = await config.verificarToken(idToken));
      if (config.verificarAppCheck) {
        const token = cabecalho(pedido, "x-firebase-appcheck");
        if (!token) return responder(401, "App Check ausente");
        await config.verificarAppCheck(token);
      }
    } catch (erro) {
      // Só o código: a mensagem pode trazer parte do token.
      console.warn("ZeroDLQ: token recusado", (erro as { code?: string }).code ?? (erro as Error).name);
      return responder(401, "faça login");
    }

    if (excedeu(uid)) return responder(429, "limite de envios atingido");

    let entrada: Record<string, unknown> | null;
    try {
      entrada = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      return responder(400, "JSON inválido");
    }
    const { mensagem, erro_mensagem } = entrada ?? {};
    if (typeof mensagem !== "string" || typeof erro_mensagem !== "string") {
      return responder(400, "mensagem e erro_mensagem são obrigatórios");
    }

    // Cópia campo a campo: qualquer outro campo enviado pelo navegador é descartado.
    const permitidos: Partial<Record<(typeof OPCIONAIS)[number], string>> = {};
    for (const campo of OPCIONAIS) {
      const valor = entrada![campo];
      if (typeof valor === "string" && valor) permitidos[campo] = valor;
    }

    try {
      const { guid } = await registrador.incluirFalha({
        ...permitidos,
        tipo_origem: "api",
        origem,
        id_origem: permitidos.id_origem ?? crypto.randomUUID(),
        mensagem,
        erro_mensagem,
      });
      return { status: 201, headers: {}, corpo: { guid } };
    } catch (erro) {
      const status = (erro as { status?: number }).status;
      // Só o status vai para o log; o detalhe não volta para o navegador.
      console.error("ZeroDLQ: inclusão não registrada", status ?? (erro as Error).name);
      if (status === 400 || status === 413) return responder(status, "falha recusada");
      return responder(502, "não foi possível registrar");
    }
  }

  /** CORS por fora, para o navegador também conseguir ler as respostas de erro. */
  return async function atender(pedido: Pedido): Promise<Resposta> {
    const origemWeb = cabecalho(pedido, "origin");
    if (origemWeb && !config.origensPermitidas.includes(origemWeb)) {
      return responder(403, "origem não permitida");
    }
    const resposta: Resposta =
      pedido.method === "OPTIONS"
        ? {
            status: 204,
            headers: {
              "Access-Control-Allow-Methods": "POST",
              "Access-Control-Allow-Headers": "authorization, content-type, x-firebase-appcheck",
              "Access-Control-Max-Age": "600",
            },
          }
        : await incluir(pedido);
    resposta.headers.Vary = "Origin";
    if (origemWeb) resposta.headers["Access-Control-Allow-Origin"] = origemWeb;
    return resposta;
  };
}

function cabecalho(pedido: Pedido, nome: string): string {
  const valor = pedido.headers[nome];
  return typeof valor === "string" ? valor : "";
}

function responder(status: number, mensagem: string): Resposta {
  return { status, headers: {}, corpo: { mensagem } };
}
