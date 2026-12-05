// Módulo NestJS sobre o SDK de servidor do ZeroDLQ (back/typescript).
import { randomUUID } from "node:crypto";
import {
  Catch,
  HttpException,
  Inject,
  Injectable,
  Logger,
  Module,
  type ArgumentsHost,
  type DynamicModule,
  type FactoryProvider,
  type ModuleMetadata,
} from "@nestjs/common";
import { BaseExceptionFilter } from "@nestjs/core";
import { ZeroDLQ, type NovaFalha, type Opcoes } from "zerodlq";

/** O cliente do SDK de servidor, injetável. Todos os métodos são os de `ZeroDLQ`. */
@Injectable()
export class ZeroDLQService extends ZeroDLQ {}

export interface OpcoesAssincronas {
  imports?: ModuleMetadata["imports"];
  inject?: FactoryProvider["inject"];
  useFactory: (...dependencias: any[]) => Opcoes | Promise<Opcoes>;
}

@Module({})
export class ZeroDLQModule {
  static forRoot(opcoes: Opcoes): DynamicModule {
    return ZeroDLQModule.forRootAsync({ useFactory: () => opcoes });
  }

  static forRootAsync({ imports, inject, useFactory }: OpcoesAssincronas): DynamicModule {
    return {
      module: ZeroDLQModule,
      global: true,
      imports,
      // As opções, com a chave, não viram um provider próprio.
      providers: [
        {
          provide: ZeroDLQService,
          inject,
          useFactory: async (...dependencias: any[]) => new ZeroDLQService(await useFactory(...dependencias)),
        },
      ],
      exports: [ZeroDLQService],
    };
  }
}

// Um erro em laço não pode virar milhares de requisições simultâneas.
const MAXIMO_EM_VOO = 10;

/**
 * Filtro global opcional: responde como o filtro padrão do Nest e registra no ZeroDLQ as
 * exceções que viram 5xx. Registre com `{ provide: APP_FILTER, useClass: ZeroDLQExceptionFilter }`.
 */
@Catch()
export class ZeroDLQExceptionFilter extends BaseExceptionFilter {
  @Inject(ZeroDLQService)
  protected readonly zerodlq!: ZeroDLQService;
  readonly #log = new Logger("ZeroDLQ");
  #emVoo = 0;

  override catch(excecao: unknown, host: ArgumentsHost): void {
    // GraphQL, microserviços e WebSocket respondem de outro jeito: repassa sem registrar.
    if (host.getType() !== "http") throw excecao;
    super.catch(excecao, host);
    this.registrar(excecao, host);
  }

  /** Não espera o envio nem lança: a resposta já saiu e não pode mudar. */
  protected registrar(excecao: unknown, host: ArgumentsHost): void {
    try {
      // Mesmo critério de status do filtro padrão; 4xx é erro de quem chamou.
      const status =
        excecao instanceof HttpException
          ? excecao.getStatus()
          : this.isHttpError(excecao)
            ? excecao.statusCode
            : 500;
      if (status < 500) return;
      if (this.#emVoo >= MAXIMO_EM_VOO) {
        this.#log.warn("envios demais em andamento; falha descartada");
        return;
      }

      const req = host.switchToHttp().getRequest();
      // Sempre o modelo da rota (`/pedidos/:id`), nunca a URL: ela pode levar dado pessoal.
      const rota: unknown = req.routeOptions?.url ?? req.route?.path;
      const origem = `${req.method} ${typeof rota === "string" ? (req.baseUrl ?? "") + rota : "(rota desconhecida)"}`;
      const erro = excecao instanceof Error ? excecao : undefined;
      const falha = this.ajustar(
        {
          tipo_origem: "api",
          origem,
          id_origem: String(req.id ?? randomUUID()),
          // O contrato exige o payload; o corpo da requisição não é enviado.
          mensagem: origem,
          erro_mensagem: cortar(erro?.message || String(excecao), 4 * 1024) || "erro sem mensagem",
          erro_classe: erro?.constructor.name,
          stack_trace: erro?.stack && cortar(erro.stack, 64 * 1024),
          ocorrido_em: new Date().toISOString(),
        },
        excecao,
        host,
      );
      if (!falha) return;

      this.#emVoo++;
      this.zerodlq
        .incluirFalha(falha)
        .catch((motivo) => this.#avisar(motivo))
        .finally(() => this.#emVoo--);
    } catch (motivo) {
      this.#avisar(motivo);
    }
  }

  /**
   * Sobrescreva para mascarar, acrescentar campos (por conta e risco: corpo, cabeçalhos e
   * usuário podem ter dado pessoal ou segredo) ou devolver `undefined` e não registrar.
   */
  protected ajustar(falha: NovaFalha, _excecao: unknown, _host: ArgumentsHost): NovaFalha | undefined {
    return falha;
  }

  // Só o status ou o nome do erro vai para o log.
  #avisar(motivo: unknown): void {
    const { status, name } = (motivo ?? {}) as { status?: number; name?: string };
    this.#log.warn(`inclusão não registrada: ${status ?? name ?? "erro"}`);
  }
}

// A API recusa (não trunca) campo acima do limite, em bytes, e o caractere nulo.
function cortar(texto: string, maximoBytes: number): string {
  const bytes = Buffer.from(String(texto).replaceAll("\0", ""));
  // `stream: true` descarta o caractere cortado ao meio em vez de trocá-lo por outro maior.
  return new TextDecoder().decode(bytes.subarray(0, maximoBytes), { stream: bytes.length > maximoBytes });
}
