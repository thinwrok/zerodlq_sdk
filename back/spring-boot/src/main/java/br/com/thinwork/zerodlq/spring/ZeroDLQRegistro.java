package br.com.thinwork.zerodlq.spring;

import br.com.thinwork.zerodlq.NovaFalha;
import br.com.thinwork.zerodlq.ZeroDLQ;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;
import org.apache.commons.logging.Log;
import org.apache.commons.logging.LogFactory;
import org.springframework.beans.factory.DisposableBean;

/**
 * Registra uma exceção em segundo plano. Nunca lança: o tratamento original da exceção não muda.
 * Pode ser injetado para registrar de outros pontos (por exemplo, um job).
 */
public class ZeroDLQRegistro implements DisposableBean {
    private static final Log LOG = LogFactory.getLog(ZeroDLQRegistro.class);

    private final ZeroDLQ zerodlq;
    // shortcut: fila em memória, 1 thread, 100 itens; o que exceder ou estiver pendente numa queda
    // se perde. Trocar por fila durável se o registro não puder ser perdido.
    private final ThreadPoolExecutor fila = new ThreadPoolExecutor(
            1, 1, 0, TimeUnit.SECONDS, new ArrayBlockingQueue<>(100), tarefa -> {
                Thread thread = new Thread(tarefa, "zerodlq-registro");
                thread.setDaemon(true);
                return thread;
            });

    public ZeroDLQRegistro(ZeroDLQ zerodlq) {
        this.zerodlq = zerodlq;
    }

    /**
     * @param erro de onde saem {@code erro_classe}, {@code erro_mensagem} e {@code stack_trace}
     * @param origem monta os demais campos; é chamado na thread atual
     */
    public void registrar(Throwable erro, Supplier<NovaFalha> origem) {
        try {
            NovaFalha falha = origem.get();
            falha.erro_classe = erro.getClass().getName();
            String mensagem = erro.getMessage();
            // Limites do contrato: a API recusa o que excede, não corta.
            falha.erro_mensagem =
                    cortar(mensagem == null || mensagem.isEmpty() ? falha.erro_classe : mensagem, 4 * 1024);
            StringWriter pilha = new StringWriter();
            erro.printStackTrace(new PrintWriter(pilha));
            falha.stack_trace = cortar(pilha.toString(), 64 * 1024);
            falha.ocorrido_em = Instant.now().toString();
            fila.execute(() -> enviar(falha));
        } catch (Throwable e) { // nada daqui pode substituir a exceção original
            LOG.warn("ZeroDLQ: falha não registrada: " + e.getClass().getName());
        }
    }

    private void enviar(NovaFalha falha) {
        try {
            zerodlq.incluirFalha(falha);
        } catch (RuntimeException e) {
            LOG.warn("ZeroDLQ: falha não registrada: " + e);
        }
    }

    /** Corta em bytes UTF-8, sem partir caractere, e troca o nulo, que a API recusa. */
    private static String cortar(String texto, int limite) {
        String limpo = texto.replace('\0', ' ');
        byte[] bytes = limpo.getBytes(StandardCharsets.UTF_8);
        if (bytes.length <= limite) {
            return limpo;
        }
        int fim = limite;
        while ((bytes[fim] & 0xC0) == 0x80) {
            fim--;
        }
        return new String(bytes, 0, fim, StandardCharsets.UTF_8);
    }

    /** Espera até 5 s pelo que está na fila. */
    @Override
    public void destroy() throws InterruptedException {
        fila.shutdown();
        if (!fila.awaitTermination(5, TimeUnit.SECONDS)) {
            LOG.warn("ZeroDLQ: encerrando com falhas ainda não registradas");
        }
    }
}
