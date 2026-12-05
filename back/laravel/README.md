# ZeroDLQ para Laravel

Integração do [SDK PHP](../php) com o Laravel: cliente pelo contêiner ou pela facade, configuração por `env` e, se você ligar, registro automático de exceções e de jobs que falharam.

> A chave dá acesso aos dados do sistema: ela fica no servidor, nunca em HTML ou JavaScript entregue ao navegador.

## Versões

Suportadas: **Laravel 12 e 13**, com PHP 8.2 ou superior (o Laravel 13 exige PHP 8.3). Extensões `curl`, `json` e `mbstring`.

Testes sem rede, executados no Linux:

| PHP | Laravel 12.75 | Laravel 13.45 |
|---|---|---|
| 8.2 | sim | não se aplica |
| 8.3 | sim | sim |
| 8.4 | sim | sim |
| 8.5 | sim | sim |

Numa aplicação Laravel 13.45 nova, com PHP 8.3 e um servidor de teste local no lugar da API, foram conferidos: instalação, `vendor:publish`, `config:cache`, exceção em rota, em comando Artisan e em job no `queue:work` com fila em banco, e o comportamento com a API fora do ar.

Não testados: Windows, Octane, Horizon, filas em Redis ou SQS e uma instalação real do ZeroDLQ.

## Instalação

Os pacotes ainda não estão publicados no Packagist. Clone este repositório e declare **as duas** pastas no `composer.json` do seu projeto (o Composer só lê `repositories` do projeto principal):

```json
{
    "repositories": [
        { "type": "path", "url": "caminho/para/o/repositorio/back/php" },
        { "type": "path", "url": "caminho/para/o/repositorio/back/laravel" }
    ],
    "require": {
        "zerodlq/zerodlq": "*@dev",
        "zerodlq/laravel": "*@dev"
    }
}
```

Depois `composer update zerodlq/zerodlq zerodlq/laravel`. O service provider é descoberto automaticamente.

## Configuração

No `.env`:

```ini
ZERODLQ_URL=https://zerodlq.exemplo.invalid
ZERODLQ_CHAVE=zdlq_xxxxxxxx

# Opcionais (valores padrão)
ZERODLQ_TIMEOUT_MS=10000
ZERODLQ_REGISTRAR_EXCECOES=false
ZERODLQ_REGISTRAR_JOBS=false
ZERODLQ_ENVIAR_MENSAGEM_ERRO=true
```

Para publicar `config/zerodlq.php`:

```sh
php artisan vendor:publish --tag=zerodlq-config
```

## Usando o cliente

Por injeção:

```php
use ZeroDLQ\ZeroDLQ;

public function __invoke(ZeroDLQ $zerodlq) { /* $zerodlq->incluirFalha([...]) */ }
```

Ou pela facade:

```php
use ZeroDLQ\Laravel\Facades\ZeroDLQ;

ZeroDLQ::batimento();
```

Os métodos, os erros e a paginação são os do [SDK PHP](../php/README.md). No uso manual as exceções chegam até você: trate-as para o registro não derrubar a requisição ou o job.

## Registro automático

Os dois vêm **desligados**. Nunca lançam: se o registro falhar, a resposta e a fila seguem como antes e sai um aviso no log (`ZeroDLQ: a falha não foi registrada`). Não há repetição, então essa falha não chega ao ZeroDLQ. Sem `ZERODLQ_URL` ou `ZERODLQ_CHAVE`, não fazem nada, sem aviso.

### Exceções (`ZERODLQ_REGISTRAR_EXCECOES`)

Entra o que o Laravel **reporta**: exceções não tratadas e as que você passa para `report()`. O que ele não reporta (404, validação, `dontReport` etc.) fica de fora. O log padrão continua igual. Se um `report()` seu usar `->stop()` ou devolver `false`, o registro pode não acontecer.

| Onde | `tipo_origem` | `origem` | `id_origem` |
|---|---|---|---|
| Requisição HTTP | `api` | método e padrão da rota: `POST /pedidos/{id}` | UUID gerado |
| Comando Artisan | `job` | nome do comando | UUID gerado |

### Jobs que falharam (`ZERODLQ_REGISTRAR_JOBS`)

Só a falha final (evento `JobFailed`): tentativas intermediárias não geram registro.

| `tipo_origem` | `origem` | `grupo` | `id_origem` | `tentativas` |
|---|---|---|---|---|
| `job` | nome do job | nome da fila | UUID do job | do job |

A mesma exceção não vira dois registros. Exceções de jobs executados pelo worker só entram por esta opção. Com `dispatchSync` (ou fila `sync`) dentro de uma requisição e apenas `ZERODLQ_REGISTRAR_EXCECOES` ligado, a falha entra como a da requisição.

### O que é enviado

`tipo_origem`, `origem`, `id_origem`, `grupo` e `tentativas` (jobs), `erro_classe`, `erro_mensagem`, `stack_trace`, `ocorrido_em` e, em `mensagem`, o texto fixo `(payload não enviado)`.

**Não são enviados:** corpo, cabeçalhos, query string, valores dos parâmetros da rota, usuário, payload do job nem argumentos das funções na pilha. Para mandar algum deles, registre manualmente.

**Atenção a dado pessoal.** A API não mascara `erro_mensagem` nem `stack_trace`.

- A mensagem da exceção vai como está. Quando a exceção (ou uma causa dela) é de banco (`PDOException`, inclusive `QueryException`) ou do cliente HTTP (Laravel ou Guzzle), a mensagem é omitida, porque costuma trazer valores, corpo de resposta ou URL. Outras bibliotecas e as suas próprias mensagens não passam por filtro: se podem conter dado pessoal, use `ZERODLQ_ENVIAR_MENSAGEM_ERRO=false` e vai só o nome da classe.
- A pilha leva os caminhos dos arquivos do servidor.
- O nome do job é o que o Laravel mostra: se o seu job define `displayName()` com dados, eles vão junto.

### Tempo

Em requisição HTTP o envio acontece depois da resposta (`terminate`); no PHP-FPM quem chamou não espera, mas o processo fica ocupado. Em worker e comando o envio é imediato e pode ocupar até `ZERODLQ_TIMEOUT_MS` por falha: se esse tempo pesar, reduza-o. Esse tempo conta no `--timeout` do job; o registro do job é feito depois da gravação do Laravel em `failed_jobs`.

Erro fatal do PHP (por exemplo, memória esgotada) pode não ser registrado.

## Exemplos

Copie para a sua aplicação:

- [exemplos/PedidoController.php](exemplos/PedidoController.php): registro manual numa rota, com injeção.
- [exemplos/ImportarLinha.php](exemplos/ImportarLinha.php): registro manual no `failed()` de um job, com a facade.
- [exemplos/console.php](exemplos/console.php): batimento no agendador e comando que lista as falhas abertas.

## Nos testes da sua aplicação

Sem `ZERODLQ_URL` no ambiente de teste, as capturas não fazem nada. Para conferir o que seria enviado, troque o cliente por um com transporte falso:

```php
$this->app->instance(ZeroDLQ\ZeroDLQ::class, new ZeroDLQ\ZeroDLQ(
    'https://zerodlq.exemplo.invalid',
    'zdlq_xxxxxxxx',
    transporte: fn (array $opcoes): array => [201, '{"guid":"00000000-0000-0000-0000-000000000000"}'],
));
```

## Segurança de transporte

O envio é feito pelo SDK PHP: só `https://` (exceto a própria máquina), sem seguir redirecionamento e com validação do certificado. Detalhes e o que foi verificado sobre TLS em [back/php](../php/README.md#segurança-de-transporte).

## Desenvolvimento

```sh
composer install
composer test
```

## Licença

Apache-2.0. Veja [LICENSE](LICENSE) e [NOTICE](NOTICE).
