# ZeroDLQ para Spring Boot

Auto-configuração do [SDK Java](../java) para aplicações **Spring Boot**: cria o cliente a partir de propriedades `zerodlq.*` e, se você ligar, registra a exceção não tratada na web e o registro Kafka cujas tentativas se esgotaram.

> Para uso no **servidor**. Não coloque a chave em aplicativo distribuído ao usuário.

## Versões

| Spring Boot | Java | Situação |
|---|---|---|
| 4.2.0 | 17 | Compilado, testado e experimentado com Tomcat. |
| 3.5.16 | 17 | Recompilado com `-Dspring-boot.version=3.5.16`, testado e experimentado com Tomcat. |

- Java 17 é o mínimo do Spring Boot [4.2](https://docs.spring.io/spring-boot/system-requirements.html) e [3.5](https://docs.spring.io/spring-boot/3.5/system-requirements.html).
- O jar gerado sem essa opção é compilado contra o 4.2.0 e **não** foi rodado numa aplicação 3.5: para 3.5, instale com ela.
- Só rodamos no JDK 17. Outras versões de Java e de Spring Boot não foram testadas.
- Segundo a [API de gerações da Spring](https://api.spring.io/projects/spring-boot/generations), o suporte de código aberto da linha 3.5 terminou em 30/06/2026.
- Web: somente servlet (Spring MVC). WebFlux não é coberto.

## Instalação

Os pacotes ainda não estão no Maven Central. Instale a partir deste repositório, o SDK Java primeiro:

```sh
mvn -f back/java/pom.xml install
mvn -f back/spring-boot/pom.xml install
```

No seu projeto:

```xml
<dependency>
  <groupId>br.com.thinwork</groupId>
  <artifactId>zerodlq-spring-boot-starter</artifactId>
  <version>0.1.0</version>
</dependency>
```

O starter traz só o SDK Java (e o Gson, na versão que o Spring Boot gerenciar: 2.14.0 com o 4.2.0). Spring Boot, Spring MVC e Spring Kafka são os da sua aplicação.

## Configuração

```properties
zerodlq.url=${ZERODLQ_URL}
zerodlq.chave=${ZERODLQ_CHAVE}
```

| Propriedade | Padrão | Para quê |
|---|---|---|
| `zerodlq.url` | nenhum | `https://...` da instalação. **Sem ela o starter não faz nada.** |
| `zerodlq.chave` | nenhum | Chave `zdlq_xxxxxxxx...`. Obrigatória quando há `url`. |
| `zerodlq.timeout` | `10s` | Tempo máximo por requisição. |
| `zerodlq.web.habilitado` | `false` | Registra exceção não tratada na web. |
| `zerodlq.web.cabecalho-id` | nenhum | Cabeçalho usado como `id_origem` (por exemplo `X-Request-Id`). Sem ele, um UUID novo. |
| `zerodlq.kafka.habilitado` | `false` | Registra o registro Kafka com tentativas esgotadas. |
| `zerodlq.kafka.incluir-payload` | `false` | Envia o valor e a chave do registro. |

Para desligar (em desenvolvimento, por exemplo), deixe `zerodlq.url` **ausente**: vazia, ela ainda ativa o starter e a aplicação não sobe.

Com `url` definida e chave ausente ou inválida, a aplicação não sobe. A chave não aparece na mensagem de erro.

## Cliente

```java
@Service
class Falhas {
    private final ZeroDLQ zerodlq;

    Falhas(ZeroDLQ zerodlq) {
        this.zerodlq = zerodlq;
    }
}
```

As operações e os erros são os do [SDK Java](../java/README.md). Um bean `ZeroDLQ` seu substitui o do starter (a `zerodlq.url` continua necessária para o starter agir).

Para registrar de outro ponto sem se preocupar com erro do registro, injete `ZeroDLQRegistro` ([exemplo](exemplos/RegistrarNoJob.java)).

## O que é registrado

| Campo | Web (`api`) | Kafka (`kafka`) |
|---|---|---|
| `origem` | método e **padrão** da rota (`GET /pedidos/{id}`) | tópico |
| `id_origem` | UUID, ou o cabeçalho configurado | não enviado |
| `grupo`, `particao`, `offset_origem` | não se aplicam | do registro e do consumidor |
| `mensagem` | `(corpo não coletado)` | `(payload não coletado)`, ou o valor se ligado |
| `erro_classe`, `erro_mensagem`, `stack_trace`, `ocorrido_em` | da exceção | da exceção do listener |

Nunca são coletados: corpo, parâmetros e caminho real da requisição, cabeçalhos HTTP ou Kafka (salvo o de id, se você configurar) e usuário.

> **`erro_mensagem` e `stack_trace` vão como a exceção os produziu e a API não os mascara.** Não coloque dado pessoal nem segredo em mensagem de exceção.

`erro_mensagem` é cortada em 4 KB e `stack_trace` em 64 KB, os limites do contrato.

### Envio

- Em segundo plano: a resposta e o listener não esperam a API.
- Erro do registro vira um aviso no log. A exceção original segue como era.
- Não há repetição. A fila é de memória (100 itens): o que exceder, ou estiver pendente quando o processo cair, se perde. No encerramento normal, espera até 5 s.

## Web

Com `zerodlq.web.habilitado=true`, um filtro por fora de todos registra a exceção que **atravessa a aplicação sem ser tratada** e a relança.

Não é registrado o que um `@ExceptionHandler`, o próprio Spring MVC ou o Spring Security já transformam em resposta, nem um 500 devolvido sem exceção. Se você tem um `@ExceptionHandler(Exception.class)`, chame o `ZeroDLQRegistro` dentro dele.

## Kafka

Com `zerodlq.kafka.habilitado=true` e **sem** um `CommonErrorHandler` seu, o starter cria um `DefaultErrorHandler` com as tentativas padrão do Spring Kafka. Ao esgotá-las, escreve no log e registra a falha. A fábrica de listeners do Spring Boot usa esse bean.

Se você **já tem** um error handler, o starter não o substitui, e **nada é registrado** até você envolver o seu recoverer ([exemplo](exemplos/KafkaComDeadLetterTopic.java)):

```java
new DefaultErrorHandler(zerodlqKafka.registrar(meuRecoverer), meuBackOff);
```

O seu recoverer roda primeiro, como antes. Se ele lançar, nada é registrado naquela passagem. Fábrica de listeners criada à mão precisa receber o error handler por você.

Com `incluir-payload=true`:

- `byte[]` vai em base64 (`mensagem_base64`); outros valores vão como `toString()`, o que só é útil para texto ou tipos que se escrevem de forma legível;
- a chave do registro vai junto, salvo se for `byte[]` ou passar de 4 KB;
- payload acima de 256 KB não é enviado (nem cortado).

## Não testado

- Contra uma API real ou um broker Kafka real.
- Requisições assíncronas, listeners em lote, `@RetryableTopic` (que tem o próprio tratamento de erro) e transações Kafka.

## Segurança de transporte

O SDK usa o TLS do próprio Java. Ele não escolhe versão, cifras nem grupos de troca de chaves, e não tem opção para desligar a validação do certificado. Só aceita `https://` (ou `http://` para `localhost`, `127.0.0.1` e `[::1]`) e não segue redirecionamento.

Sobre a troca de chaves híbrida pós-quântica X25519MLKEM768, veja a seção de mesmo nome no [SDK Java](../java/README.md#segurança-de-transporte): o que vale depende da versão do Java e do servidor. Não verificamos nada além do que está lá.

## Desenvolvimento

Depois de instalar o SDK Java:

```sh
mvn -f back/spring-boot/pom.xml verify                                  # Spring Boot 4.2.0
mvn -f back/spring-boot/pom.xml clean verify -Dspring-boot.version=3.5.16
```

Os testes não usam rede externa (servidor falso em `127.0.0.1`).

## Licença

Apache-2.0. Veja [LICENSE](LICENSE) e [NOTICE](NOTICE).
