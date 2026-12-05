import br.com.thinwork.zerodlq.NovaFalha;
import br.com.thinwork.zerodlq.TipoOrigem;
import br.com.thinwork.zerodlq.spring.ZeroDLQRegistro;
import java.util.UUID;
import org.springframework.stereotype.Component;

/** Registro explícito, fora da web e do Kafka. */
@Component
public class RegistrarNoJob {
    private final ZeroDLQRegistro zerodlq;

    public RegistrarNoJob(ZeroDLQRegistro zerodlq) {
        this.zerodlq = zerodlq;
    }

    public void executar() {
        String execucao = UUID.randomUUID().toString();
        try {
            processar();
        } catch (RuntimeException e) {
            zerodlq.registrar(e, () -> {
                NovaFalha falha = new NovaFalha();
                falha.tipo_origem = TipoOrigem.JOB;
                falha.origem = "job-exemplo";
                falha.id_origem = execucao;
                falha.mensagem = "linha 1";
                return falha;
            });
            throw e;
        }
    }

    private void processar() {
        throw new IllegalStateException("registro não encontrado");
    }
}
