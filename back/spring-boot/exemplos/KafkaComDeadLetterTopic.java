import br.com.thinwork.zerodlq.spring.ZeroDLQKafka;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.kafka.core.KafkaOperations;
import org.springframework.kafka.listener.DeadLetterPublishingRecoverer;
import org.springframework.kafka.listener.DefaultErrorHandler;
import org.springframework.util.backoff.FixedBackOff;

/** A aplicação já tem o próprio error handler: envolva o recoverer dela. */
@Configuration
public class KafkaComDeadLetterTopic {
    @Bean
    DefaultErrorHandler errorHandler(ZeroDLQKafka zerodlq, KafkaOperations<Object, Object> kafka) {
        return new DefaultErrorHandler(
                zerodlq.registrar(new DeadLetterPublishingRecoverer(kafka)), new FixedBackOff(1000, 2));
    }
}
