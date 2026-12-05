// Registro explícito de uma falha de integração a partir de um serviço.
import { Inject, Injectable } from "@nestjs/common";
import { ZeroDLQService } from "zerodlq-nestjs";

@Injectable()
export class PedidosService {
  constructor(@Inject(ZeroDLQService) private readonly zerodlq: ZeroDLQService) {}

  async enviar(pedido: { numero: string }, entregar: () => Promise<void>): Promise<void> {
    try {
      await entregar();
    } catch (erro) {
      await this.zerodlq.incluirFalha({
        tipo_origem: "api",
        origem: "POST /pedidos",
        id_origem: pedido.numero,
        mensagem: JSON.stringify(pedido), // mascare dado pessoal antes
        erro_mensagem: (erro as Error).message,
      });
      throw erro;
    }
  }
}
