package br.com.thinwork.zerodlq.spring;

import br.com.thinwork.zerodlq.NovaFalha;
import br.com.thinwork.zerodlq.TipoOrigem;
import jakarta.servlet.Filter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.util.UUID;
import org.springframework.web.servlet.HandlerMapping;

/**
 * Registra a exceção que atravessa a aplicação sem ser tratada e a relança como veio. O que um
 * {@code @ExceptionHandler} (ou o Spring Security) transforma em resposta não passa por aqui.
 *
 * <p>Não lê corpo, parâmetros, usuário nem cabeçalhos (salvo o de id, se configurado).
 */
public class ZeroDLQFiltro implements Filter {
    private final ZeroDLQRegistro registro;
    private final String cabecalhoId;

    public ZeroDLQFiltro(ZeroDLQRegistro registro, String cabecalhoId) {
        this.registro = registro;
        this.cabecalhoId = cabecalhoId;
    }

    @Override
    public void doFilter(ServletRequest pedido, ServletResponse resposta, FilterChain cadeia)
            throws IOException, ServletException {
        try {
            cadeia.doFilter(pedido, resposta);
        } catch (Throwable erro) {
            Throwable causa = erro;
            while (causa instanceof ServletException && causa.getCause() != null) {
                causa = causa.getCause();
            }
            registro.registrar(causa, () -> falha((HttpServletRequest) pedido));
            throw erro;
        }
    }

    private NovaFalha falha(HttpServletRequest pedido) {
        NovaFalha falha = new NovaFalha();
        falha.tipo_origem = TipoOrigem.API;
        // Padrão da rota (/pedidos/{id}), nunca o caminho real, que pode ter dado pessoal.
        Object rota = pedido.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE);
        falha.origem = pedido.getMethod() + " " + (rota != null ? rota : "(rota desconhecida)");
        String id = cabecalhoId == null ? null : pedido.getHeader(cabecalhoId);
        falha.id_origem = id == null || id.isBlank() ? UUID.randomUUID().toString() : id;
        falha.mensagem = "(corpo não coletado)";
        return falha;
    }
}
