package br.com.thinwork.zerodlq.spring;

import br.com.thinwork.zerodlq.NovaFalha;
import br.com.thinwork.zerodlq.TipoOrigem;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import org.apache.kafka.clients.consumer.Consumer;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.springframework.kafka.listener.ConsumerAwareRecordRecoverer;
import org.springframework.kafka.listener.ConsumerRecordRecoverer;
import org.springframework.kafka.listener.ListenerExecutionFailedException;

/** Registra no ZeroDLQ o registro Kafka cujas tentativas se esgotaram. */
public class ZeroDLQKafka {
    private final ZeroDLQRegistro registro;
    private final boolean incluirPayload;

    public ZeroDLQKafka(ZeroDLQRegistro registro, boolean incluirPayload) {
        this.registro = registro;
        this.incluirPayload = incluirPayload;
    }

    /**
     * Envolve um recoverer: primeiro roda o original, como antes; se ele concluir, a falha é
     * registrada. Se ele lançar, a exceção segue e nada é registrado nessa passagem.
     *
     * <pre>{@code new DefaultErrorHandler(zerodlqKafka.registrar(meuRecoverer), meuBackOff)}</pre>
     */
    public ConsumerAwareRecordRecoverer registrar(ConsumerRecordRecoverer original) {
        return (mensagem, consumidor, erro) -> {
            if (original instanceof ConsumerAwareRecordRecoverer comConsumidor) {
                comConsumidor.accept(mensagem, consumidor, erro);
            } else {
                original.accept(mensagem, erro);
            }
            Throwable causa = erro instanceof ListenerExecutionFailedException && erro.getCause() != null
                    ? erro.getCause()
                    : erro;
            registro.registrar(causa, () -> falha(mensagem, consumidor));
        };
    }

    private NovaFalha falha(ConsumerRecord<?, ?> mensagem, Consumer<?, ?> consumidor) {
        NovaFalha falha = new NovaFalha();
        falha.tipo_origem = TipoOrigem.KAFKA;
        falha.origem = mensagem.topic();
        falha.grupo = consumidor.groupMetadata().groupId();
        falha.particao = mensagem.partition();
        falha.offset_origem = mensagem.offset();
        falha.mensagem = "(payload não coletado)";
        if (incluirPayload) {
            payload(falha, mensagem.key(), mensagem.value());
        }
        return falha;
    }

    // Acima do limite não envia: payload cortado enganaria quem for reprocessar.
    private static void payload(NovaFalha falha, Object chave, Object valor) {
        if (chave != null && !(chave instanceof byte[])) {
            String texto = chave.toString();
            if (texto.indexOf('\0') < 0 && texto.getBytes(StandardCharsets.UTF_8).length <= 4 * 1024) {
                falha.chave = texto;
            }
        }
        if (valor == null) {
            return;
        }
        String texto = valor instanceof byte[] ? null : valor.toString();
        byte[] bytes = texto == null ? (byte[]) valor : texto.getBytes(StandardCharsets.UTF_8);
        if (bytes.length > 256 * 1024) {
            falha.mensagem = "(payload acima de 256 KB, não enviado)";
        } else if (bytes.length > 0) {
            if (texto == null || texto.indexOf('\0') >= 0) {
                falha.mensagem = Base64.getEncoder().encodeToString(bytes);
                falha.mensagem_base64 = true;
            } else {
                falha.mensagem = texto;
            }
        }
    }
}
