package br.com.thinwork.zerodlq.spring;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/** Propriedades {@code zerodlq.*}. Sem {@code toString}: a chave não pode ir para log. */
@ConfigurationProperties("zerodlq")
public class ZeroDLQProperties {
    /** Endereço da instalação. Sem ele o starter não faz nada. */
    private String url;
    /** Chave {@code zdlq_...} do sistema; leia de variável de ambiente ou cofre. */
    private String chave;
    /** Tempo máximo por requisição. */
    private Duration timeout = Duration.ofSeconds(10);
    private final Web web = new Web();
    private final Kafka kafka = new Kafka();

    public String getUrl() {
        return url;
    }

    public void setUrl(String url) {
        this.url = url;
    }

    public String getChave() {
        return chave;
    }

    public void setChave(String chave) {
        this.chave = chave;
    }

    public Duration getTimeout() {
        return timeout;
    }

    public void setTimeout(Duration timeout) {
        this.timeout = timeout;
    }

    public Web getWeb() {
        return web;
    }

    public Kafka getKafka() {
        return kafka;
    }

    public static class Web {
        /** Registra exceção não tratada de requisição web (servlet). */
        private boolean habilitado;
        /** Cabeçalho de onde tirar o id da requisição. Sem ele, é gerado um UUID. */
        private String cabecalhoId;

        public boolean isHabilitado() {
            return habilitado;
        }

        public void setHabilitado(boolean habilitado) {
            this.habilitado = habilitado;
        }

        public String getCabecalhoId() {
            return cabecalhoId;
        }

        public void setCabecalhoId(String cabecalhoId) {
            this.cabecalhoId = cabecalhoId;
        }
    }

    public static class Kafka {
        /** Registra o registro Kafka cujas tentativas se esgotaram. */
        private boolean habilitado;
        /** Envia o valor e a chave do registro. */
        private boolean incluirPayload;

        public boolean isHabilitado() {
            return habilitado;
        }

        public void setHabilitado(boolean habilitado) {
            this.habilitado = habilitado;
        }

        public boolean isIncluirPayload() {
            return incluirPayload;
        }

        public void setIncluirPayload(boolean incluirPayload) {
            this.incluirPayload = incluirPayload;
        }
    }
}
