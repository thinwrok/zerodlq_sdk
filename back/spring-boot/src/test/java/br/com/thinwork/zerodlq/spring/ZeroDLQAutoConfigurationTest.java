package br.com.thinwork.zerodlq.spring;

import static org.assertj.core.api.Assertions.assertThat;

import br.com.thinwork.zerodlq.ZeroDLQ;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.context.annotation.ImportCandidates;
import org.springframework.boot.test.context.FilteredClassLoader;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.boot.test.context.runner.WebApplicationContextRunner;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.kafka.listener.CommonErrorHandler;
import org.springframework.kafka.listener.DefaultErrorHandler;

class ZeroDLQAutoConfigurationTest {
    private static final String[] BASE = {
        "zerodlq.url=https://zerodlq.exemplo.invalid", "zerodlq.chave=zdlq_xxxxxxxx"
    };
    private final ApplicationContextRunner app = new ApplicationContextRunner()
            .withConfiguration(AutoConfigurations.of(ZeroDLQAutoConfiguration.class));
    private final WebApplicationContextRunner web = new WebApplicationContextRunner()
            .withConfiguration(AutoConfigurations.of(ZeroDLQAutoConfiguration.class));

    @Test
    void estaNaListaDeAutoConfiguracoes() {
        assertThat(ImportCandidates.load(AutoConfiguration.class, getClass().getClassLoader()).getCandidates())
                .contains(ZeroDLQAutoConfiguration.class.getName());
    }

    @Test
    void semUrlNaoCriaNada() {
        app.run(c -> assertThat(c).hasNotFailed().doesNotHaveBean(ZeroDLQ.class));
    }

    @Test
    void capturasComecamDesligadas() {
        web.withPropertyValues(BASE).run(c -> assertThat(c)
                .hasSingleBean(ZeroDLQ.class)
                .hasSingleBean(ZeroDLQRegistro.class)
                .doesNotHaveBean(FilterRegistrationBean.class)
                .doesNotHaveBean(ZeroDLQKafka.class)
                .doesNotHaveBean(CommonErrorHandler.class));
    }

    @Test
    void ligaWebEKafkaPorPropriedade() {
        web.withPropertyValues(BASE)
                .withPropertyValues(
                        "zerodlq.timeout=3s",
                        "zerodlq.web.habilitado=true",
                        "zerodlq.web.cabecalho-id=X-Request-Id",
                        "zerodlq.kafka.habilitado=true",
                        "zerodlq.kafka.incluir-payload=true")
                .run(c -> {
                    assertThat(c)
                            .hasSingleBean(FilterRegistrationBean.class)
                            .hasSingleBean(ZeroDLQKafka.class)
                            .hasSingleBean(DefaultErrorHandler.class);
                    ZeroDLQProperties p = c.getBean(ZeroDLQProperties.class);
                    assertThat(p.getTimeout()).isEqualTo(Duration.ofSeconds(3));
                    assertThat(p.getKafka().isIncluirPayload()).isTrue();
                    assertThat(p.getWeb().getCabecalhoId()).isEqualTo("X-Request-Id");
                });
    }

    @Test
    void naoSubstituiOErrorHandlerDaAplicacao() {
        app.withPropertyValues(BASE)
                .withPropertyValues("zerodlq.kafka.habilitado=true")
                .withBean("meuHandler", DefaultErrorHandler.class, () -> new DefaultErrorHandler())
                .run(c -> assertThat(c).hasSingleBean(CommonErrorHandler.class).hasBean("meuHandler"));
    }

    @Test
    void funcionaSemKafkaESemServletNoClasspath() {
        app.withPropertyValues(BASE)
                .withPropertyValues("zerodlq.kafka.habilitado=true", "zerodlq.web.habilitado=true")
                .withClassLoader(new FilteredClassLoader("org.springframework.kafka", "jakarta.servlet"))
                .run(c -> assertThat(c).hasNotFailed().hasSingleBean(ZeroDLQ.class));
    }

    @Test
    void chaveInvalidaDerrubaASubidaSemAparecerNoErro() {
        app.withPropertyValues(BASE[0], "zerodlq.chave=zdlq_segredo com-espaco").run(c -> {
            assertThat(c).hasFailed();
            StringWriter pilha = new StringWriter();
            c.getStartupFailure().printStackTrace(new PrintWriter(pilha));
            assertThat(pilha.toString()).contains("chave ausente").doesNotContain("segredo");
        });
    }
}
