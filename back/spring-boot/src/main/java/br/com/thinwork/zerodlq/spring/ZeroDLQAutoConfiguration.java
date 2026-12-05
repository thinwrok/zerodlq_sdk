package br.com.thinwork.zerodlq.spring;

import br.com.thinwork.zerodlq.ZeroDLQ;
import jakarta.servlet.DispatcherType;
import jakarta.servlet.Filter;
import org.apache.commons.logging.LogFactory;
import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.autoconfigure.condition.ConditionalOnClass;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.Ordered;
import org.springframework.kafka.listener.CommonErrorHandler;
import org.springframework.kafka.listener.ConsumerRecordRecoverer;
import org.springframework.kafka.listener.DefaultErrorHandler;

/** Só age com {@code zerodlq.url} definida. As capturas começam desligadas. */
@AutoConfiguration
@ConditionalOnProperty(prefix = "zerodlq", name = "url")
@EnableConfigurationProperties(ZeroDLQProperties.class)
public class ZeroDLQAutoConfiguration {

    @Bean
    @ConditionalOnMissingBean
    ZeroDLQ zeroDLQ(ZeroDLQProperties p) {
        return new ZeroDLQ(p.getUrl(), p.getChave(), p.getTimeout());
    }

    @Bean
    @ConditionalOnMissingBean
    ZeroDLQRegistro zeroDLQRegistro(ZeroDLQ zerodlq) {
        return new ZeroDLQRegistro(zerodlq);
    }

    @Configuration(proxyBeanMethods = false)
    @ConditionalOnClass({Filter.class, FilterRegistrationBean.class})
    @ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
    @ConditionalOnProperty(prefix = "zerodlq.web", name = "habilitado", havingValue = "true")
    static class Web {
        @Bean
        FilterRegistrationBean<ZeroDLQFiltro> zeroDLQFiltro(ZeroDLQRegistro registro, ZeroDLQProperties p) {
            FilterRegistrationBean<ZeroDLQFiltro> filtro = new FilterRegistrationBean<>(
                    new ZeroDLQFiltro(registro, p.getWeb().getCabecalhoId()));
            // Por fora de todos: só vê o que ninguém tratou.
            filtro.setOrder(Ordered.HIGHEST_PRECEDENCE);
            filtro.setDispatcherTypes(DispatcherType.REQUEST, DispatcherType.ASYNC);
            return filtro;
        }
    }

    @Configuration(proxyBeanMethods = false)
    @ConditionalOnClass(DefaultErrorHandler.class)
    @ConditionalOnProperty(prefix = "zerodlq.kafka", name = "habilitado", havingValue = "true")
    static class Kafka {
        @Bean
        ZeroDLQKafka zeroDLQKafka(ZeroDLQRegistro registro, ZeroDLQProperties p) {
            return new ZeroDLQKafka(registro, p.getKafka().isIncluirPayload());
        }

        /** Tentativas padrão do Spring Kafka; ao esgotar, registra no log e no ZeroDLQ. */
        @Bean
        @ConditionalOnMissingBean(CommonErrorHandler.class)
        DefaultErrorHandler zeroDLQErrorHandler(ZeroDLQKafka kafka) {
            ConsumerRecordRecoverer log = (m, erro) -> LogFactory.getLog(ZeroDLQKafka.class).error(
                    "Tentativas esgotadas para " + m.topic() + "-" + m.partition() + "@" + m.offset(), erro);
            return new DefaultErrorHandler(kafka.registrar(log));
        }
    }
}
