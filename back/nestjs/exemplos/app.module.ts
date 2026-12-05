// Módulo configurado por variáveis de ambiente, com o filtro opcional ligado.
import { Module } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
import { ZeroDLQExceptionFilter, ZeroDLQModule } from "zerodlq-nestjs";

function variavel(nome: string): string {
  const valor = process.env[nome];
  if (!valor) throw new Error(`defina ${nome}`);
  return valor;
}

@Module({
  imports: [
    // Com @nestjs/config, use `imports: [ConfigModule]` e `inject: [ConfigService]`.
    ZeroDLQModule.forRootAsync({
      useFactory: () => ({
        url: variavel("ZERODLQ_URL"), // https://zerodlq.exemplo.invalid
        chave: variavel("ZERODLQ_CHAVE"), // zdlq_xxxxxxxx...
      }),
    }),
  ],
  providers: [{ provide: APP_FILTER, useClass: ZeroDLQExceptionFilter }],
})
export class AppModule {}
