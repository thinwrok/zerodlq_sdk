package br.com.thinwork.zerodlq.spring;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import br.com.thinwork.zerodlq.NovaFalha;
import com.google.gson.JsonObject;
import jakarta.servlet.ServletException;
import java.io.IOException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

class ZeroDLQFiltroTest {
    static final IllegalStateException ERRO = new IllegalStateException("registro não encontrado");

    @RestController
    static class Controlador {
        @PostMapping("/pedidos/{id}")
        String falhar() {
            throw ERRO;
        }

        @PostMapping("/tratada")
        String tratada() {
            throw new UnsupportedOperationException();
        }

        @ExceptionHandler(UnsupportedOperationException.class)
        ResponseEntity<String> tratar() {
            return ResponseEntity.status(422).build();
        }
    }

    ApiFalsa api;

    @BeforeEach
    void subir() throws IOException {
        api = new ApiFalsa();
    }

    @AfterEach
    void derrubar() {
        api.close();
    }

    private MockMvc mvc(String cabecalhoId) {
        return MockMvcBuilders.standaloneSetup(new Controlador())
                .addFilters(new ZeroDLQFiltro(api.registro, cabecalhoId))
                .build();
    }

    private static MockHttpServletRequestBuilder pedido() {
        return post("/pedidos/000?cpf=000.000.000-00")
                .header("Authorization", "Bearer segredo-do-usuario")
                .header("X-Request-Id", "req-000")
                .content("corpo-sigiloso");
    }

    @Test
    void registraSemCorpoCabecalhoNemUsuarioERelancaAMesmaExcecao() throws Exception {
        ServletException lancada = assertThrows(ServletException.class, () -> mvc(null).perform(pedido()));
        assertSame(ERRO, lancada.getCause());

        JsonObject falha = api.recebida();
        assertEquals("api", falha.get("tipo_origem").getAsString());
        assertEquals("POST /pedidos/{id}", falha.get("origem").getAsString());
        assertEquals("(corpo não coletado)", falha.get("mensagem").getAsString());
        assertEquals(IllegalStateException.class.getName(), falha.get("erro_classe").getAsString());
        assertEquals("registro não encontrado", falha.get("erro_mensagem").getAsString());
        assertEquals(36, falha.get("id_origem").getAsString().length());
        String tudo = falha.toString();
        for (String proibido : new String[] {"sigiloso", "segredo-do-usuario", "req-000", "000.000.000-00"}) {
            assertFalse(tudo.contains(proibido), proibido);
        }
    }

    @Test
    void usaOCabecalhoDeIdSoQuandoConfigurado() throws Exception {
        assertThrows(ServletException.class, () -> mvc("X-Request-Id").perform(pedido()));
        assertEquals("req-000", api.recebida().get("id_origem").getAsString());
    }

    @Test
    void excecaoTratadaNaoERegistrada() throws Exception {
        assertEquals(422, mvc(null).perform(post("/tratada")).andReturn().getResponse().getStatus());
        assertNull(api.recebida());
    }

    @Test
    void erroDaApiNaoMudaAExcecao() throws Exception {
        api.status = 500;
        ServletException lancada = assertThrows(ServletException.class, () -> mvc(null).perform(pedido()));
        assertSame(ERRO, lancada.getCause());
        api.recebida();
    }

    @Test
    void cortaMensagemGrandeSemPartirCaractere() throws Exception {
        api.registro.registrar(new IllegalStateException("a" + "é".repeat(5000)), NovaFalha::new);
        assertEquals("a" + "é".repeat(2047), api.recebida().get("erro_mensagem").getAsString());
    }

    @Test
    void falhaAoMontarORegistroNaoLanca() throws Exception {
        api.registro.registrar(ERRO, () -> {
            throw new IllegalArgumentException();
        });
        assertNull(api.recebida());
    }
}
