package br.com.thinwork.zerodlq.spring;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.google.gson.JsonObject;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import org.apache.kafka.clients.consumer.Consumer;
import org.apache.kafka.clients.consumer.ConsumerGroupMetadata;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.kafka.listener.ConsumerAwareRecordRecoverer;
import org.springframework.kafka.listener.DefaultErrorHandler;
import org.springframework.kafka.listener.ListenerExecutionFailedException;
import org.springframework.kafka.listener.MessageListenerContainer;
import org.springframework.util.backoff.FixedBackOff;

class ZeroDLQKafkaTest {
    final ListenerExecutionFailedException erro =
            new ListenerExecutionFailedException("listener falhou", new IllegalStateException("linha 1"));
    final Consumer<?, ?> consumidor = mock(Consumer.class);
    ApiFalsa api;

    @BeforeEach
    void subir() throws IOException {
        api = new ApiFalsa();
        when(consumidor.groupMetadata()).thenReturn(new ConsumerGroupMetadata("grupo-exemplo"));
    }

    @AfterEach
    void derrubar() {
        api.close();
    }

    private static ConsumerRecord<Object, Object> mensagem(Object valor) {
        return new ConsumerRecord<>("topico-exemplo", 2, 7L, "chave-000", valor);
    }

    private JsonObject registrarComPayload(Object valor) throws InterruptedException {
        new ZeroDLQKafka(api.registro, true).registrar((m, e) -> {}).accept(mensagem(valor), consumidor, erro);
        return api.recebida();
    }

    @Test
    void registraSemPayloadPorPadraoERodaOOriginal() throws Exception {
        List<Object> originais = new ArrayList<>();
        DefaultErrorHandler handler = new DefaultErrorHandler(
                new ZeroDLQKafka(api.registro, false).registrar((m, e) -> originais.add(m)),
                new FixedBackOff(0, 0));
        ConsumerRecord<Object, Object> mensagem = mensagem("payload-sigiloso");
        mensagem.headers().add("autorizacao", "segredo".getBytes());

        assertTrue(handler.handleOne(erro, mensagem, consumidor, mock(MessageListenerContainer.class)));
        assertSame(mensagem, originais.get(0));

        JsonObject falha = api.recebida();
        assertEquals("kafka", falha.get("tipo_origem").getAsString());
        assertEquals("topico-exemplo", falha.get("origem").getAsString());
        assertEquals("grupo-exemplo", falha.get("grupo").getAsString());
        assertEquals(2, falha.get("particao").getAsInt());
        assertEquals(7, falha.get("offset_origem").getAsLong());
        assertEquals("(payload não coletado)", falha.get("mensagem").getAsString());
        assertEquals("linha 1", falha.get("erro_mensagem").getAsString());
        assertNull(falha.get("chave"));
        assertNull(falha.get("headers"));
        assertFalse(falha.toString().contains("sigiloso"));
        assertFalse(falha.toString().contains("segredo"));
    }

    @Test
    void enviaPayloadQuandoLigado() throws Exception {
        JsonObject falha = registrarComPayload("linha 1");
        assertEquals("linha 1", falha.get("mensagem").getAsString());
        assertEquals("chave-000", falha.get("chave").getAsString());
        assertNull(falha.get("mensagem_base64"));
    }

    @Test
    void payloadBinarioVaiEmBase64() throws Exception {
        byte[] bytes = {0, 1, 2};
        JsonObject falha = registrarComPayload(bytes);
        assertArrayEquals(bytes, Base64.getDecoder().decode(falha.get("mensagem").getAsString()));
        assertTrue(falha.get("mensagem_base64").getAsBoolean());
    }

    @Test
    void payloadGrandeNaoECortado() throws Exception {
        assertEquals(
                "(payload acima de 256 KB, não enviado)",
                registrarComPayload("a".repeat(256 * 1024 + 1)).get("mensagem").getAsString());
    }

    @Test
    void excecaoDoOriginalSegueENadaERegistrado() throws Exception {
        RuntimeException doOriginal = new RuntimeException("DLT fora do ar");
        ConsumerAwareRecordRecoverer original = (m, c, e) -> {
            assertSame(consumidor, c);
            throw doOriginal;
        };
        ConsumerAwareRecordRecoverer envolvido = new ZeroDLQKafka(api.registro, false).registrar(original);
        assertSame(doOriginal, assertThrows(RuntimeException.class,
                () -> envolvido.accept(mensagem("x"), consumidor, erro)));
        assertNull(api.recebida());
    }

    @Test
    void semConsumidorNaoLanca() throws Exception {
        new ZeroDLQKafka(api.registro, false).registrar((m, e) -> {}).accept(mensagem("x"), erro);
        assertNull(api.recebida());
    }
}
