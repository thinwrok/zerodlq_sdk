// Variação do filtro: mascara números longos e ignora uma rota.
import { Catch, type ArgumentsHost } from "@nestjs/common";
import type { NovaFalha } from "zerodlq";
import { ZeroDLQExceptionFilter } from "zerodlq-nestjs";

@Catch()
export class FiltroMascarado extends ZeroDLQExceptionFilter {
  protected override ajustar(falha: NovaFalha, _excecao: unknown, _host: ArgumentsHost): NovaFalha | undefined {
    if (falha.origem === "GET /saude") return undefined;
    const mascarar = (texto: string) => texto.replace(/\d{6,}/g, "***");
    return {
      ...falha,
      erro_mensagem: mascarar(falha.erro_mensagem),
      stack_trace: falha.stack_trace && mascarar(falha.stack_trace),
    };
  }
}
