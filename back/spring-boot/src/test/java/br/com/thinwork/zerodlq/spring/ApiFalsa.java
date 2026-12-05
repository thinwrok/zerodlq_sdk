package br.com.thinwork.zerodlq.spring;

import br.com.thinwork.zerodlq.ZeroDLQ;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;

/** Servidor falso em 127.0.0.1: guarda o que recebe. */
final class ApiFalsa implements AutoCloseable {
    private final HttpServer servidor;
    private final BlockingQueue<JsonObject> recebidas = new LinkedBlockingQueue<>();
    final ZeroDLQRegistro registro;
    volatile int status = 201;

    ApiFalsa() throws IOException {
        servidor = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        servidor.createContext("/", troca -> {
            String corpo = new String(troca.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            recebidas.add(JsonParser.parseString(corpo).getAsJsonObject());
            byte[] resposta = "{\"guid\":\"00000000-0000-0000-0000-000000000000\"}"
                    .getBytes(StandardCharsets.UTF_8);
            troca.sendResponseHeaders(status, resposta.length);
            troca.getResponseBody().write(resposta);
            troca.close();
        });
        servidor.start();
        registro = new ZeroDLQRegistro(new ZeroDLQ(
                "http://127.0.0.1:" + servidor.getAddress().getPort(), "zdlq_xxxxxxxx"));
    }

    /** Espera a fila esvaziar e devolve a próxima falha recebida, ou nulo. */
    JsonObject recebida() throws InterruptedException {
        registro.destroy();
        return recebidas.poll();
    }

    @Override
    public void close() {
        servidor.stop(0);
    }
}
