<?php

declare(strict_types=1);

namespace ZeroDLQ\Laravel\Tests;

use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Debug\ExceptionHandler;
use Illuminate\Contracts\Http\Kernel;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Http\Request;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\ServiceProvider;
use Orchestra\Testbench\TestCase;
use RuntimeException;
use ZeroDLQ\Laravel\Facades\ZeroDLQ as ZeroDLQFacade;
use ZeroDLQ\Laravel\ZeroDLQServiceProvider;
use ZeroDLQ\ZeroDLQ;

class JobQueFalha implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable;

    public function __construct(public string $segredo = 'dado-do-payload')
    {
    }

    public function handle(): void
    {
        throw new RuntimeException('falha de exemplo');
    }
}

final class CapturaTest extends TestCase
{
    /** @var list<array> Corpos enviados à API. */
    private array $enviadas = [];

    private ?\Closure $aoEnviar = null;

    protected function getPackageProviders($app): array
    {
        return [ZeroDLQServiceProvider::class];
    }

    protected function defineEnvironment($app): void
    {
        $app['config']->set([
            'zerodlq.url' => 'https://zerodlq.exemplo.invalid',
            'zerodlq.chave' => 'zdlq_xxxxxxxx',
            'app.key' => 'base64:' . base64_encode(str_repeat('x', 32)),
            'logging.default' => 'null',
            'queue.default' => 'sync',
            'database.default' => 'testing',
        ]);
    }

    protected function setUp(): void
    {
        parent::setUp();
        $this->app->instance(ZeroDLQ::class, new ZeroDLQ(
            'https://zerodlq.exemplo.invalid',
            'zdlq_xxxxxxxx',
            transporte: function (array $opcoes): array {
                $this->enviadas[] = json_decode($opcoes[CURLOPT_POSTFIELDS] ?? '{}', true);
                if ($this->aoEnviar !== null) {
                    ($this->aoEnviar)();
                }
                return [201, '{"guid":"00000000-0000-0000-0000-000000000000"}'];
            },
        ));
        Route::post('/pedidos/{id}', fn () => throw new RuntimeException('falha de exemplo'));
        // Corpo em bloco: devolver o PendingDispatch adiaria o disparo para fora da rota.
        Route::get('/job', function (): void {
            JobQueFalha::dispatch();
        });
    }

    private function ligar(bool $excecoes = true, bool $jobs = true): void
    {
        config(['zerodlq.registrar_excecoes' => $excecoes, 'zerodlq.registrar_jobs' => $jobs]);
    }

    private function requisicao()
    {
        return $this->postJson(
            '/pedidos/000.000.000-00?token=segredo-da-query',
            ['email' => 'cliente@exemplo.invalid'],
            ['X-Segredo' => 'valor-do-cabecalho'],
        );
    }

    public function test_capturas_vem_desligadas(): void
    {
        $this->requisicao()->assertStatus(500);
        $this->get('/job')->assertStatus(500);
        report(new RuntimeException('x'));
        $this->assertSame([], $this->enviadas);
    }

    public function test_sem_url_ou_chave_nada_acontece(): void
    {
        $this->ligar();
        config(['zerodlq.url' => null, 'zerodlq.chave' => null]);
        $this->requisicao()->assertStatus(500);
        $this->get('/job')->assertStatus(500);
        $this->assertSame([], $this->enviadas);
    }

    public function test_excecao_em_rota_vira_api_sem_dados_da_requisicao(): void
    {
        $this->ligar();
        $this->requisicao()->assertStatus(500);

        $this->assertCount(1, $this->enviadas);
        $falha = $this->enviadas[0];
        $this->assertSame('api', $falha['tipo_origem']);
        $this->assertSame('POST /pedidos/{id}', $falha['origem']);
        $this->assertSame(RuntimeException::class, $falha['erro_classe']);
        $this->assertSame('falha de exemplo', $falha['erro_mensagem']);
        $this->assertNotEmpty($falha['id_origem']);
        $this->assertEqualsCanonicalizing(
            ['tipo_origem', 'origem', 'id_origem', 'mensagem', 'erro_classe', 'erro_mensagem', 'stack_trace', 'ocorrido_em'],
            array_keys($falha),
        );
        $json = json_encode($falha);
        foreach (['000.000.000-00', 'segredo-da-query', 'cliente@exemplo', 'valor-do-cabecalho'] as $proibido) {
            $this->assertStringNotContainsString($proibido, $json);
        }
    }

    public function test_envio_acontece_depois_da_resposta(): void
    {
        $this->ligar();
        $kernel = $this->app->make(Kernel::class);
        $request = Request::create('/pedidos/1', 'POST');
        $response = $kernel->handle($request);
        $this->assertSame([], $this->enviadas);
        $kernel->terminate($request, $response);
        $kernel->terminate($request, $response);
        $this->assertCount(1, $this->enviadas);
    }

    public function test_falha_no_registro_nao_muda_a_resposta(): void
    {
        $esperada = $this->requisicao();
        $this->ligar();
        $this->aoEnviar = fn () => throw new RuntimeException('API fora do ar');
        $obtida = $this->requisicao();

        $this->assertCount(1, $this->enviadas);
        $this->assertSame($esperada->getStatusCode(), $obtida->getStatusCode());
        $this->assertSame($esperada->getContent(), $obtida->getContent());
    }

    public function test_excecoes_que_o_laravel_nao_reporta_nao_entram(): void
    {
        $this->ligar();
        $this->get('/nao-existe')->assertNotFound();
        $this->assertSame([], $this->enviadas);
    }

    public function test_fora_do_http_a_excecao_vira_job(): void
    {
        $this->ligar();
        report(new RuntimeException(''));
        $this->assertSame('job', $this->enviadas[0]['tipo_origem']);
        $this->assertSame(RuntimeException::class, $this->enviadas[0]['erro_mensagem']);
        $this->assertNotEmpty($this->enviadas[0]['id_origem']);
    }

    public function test_job_que_falha_vira_um_unico_registro_sem_payload(): void
    {
        $this->ligar();
        $this->get('/job')->assertStatus(500);

        $this->assertCount(1, $this->enviadas);
        $falha = $this->enviadas[0];
        $this->assertSame('job', $falha['tipo_origem']);
        $this->assertSame(JobQueFalha::class, $falha['origem']);
        $this->assertNotEmpty($falha['id_origem']);
        $this->assertArrayNotHasKey('particao', $falha);
        $this->assertStringNotContainsString('dado-do-payload', json_encode($falha));
    }

    public function test_so_com_excecoes_o_job_sincrono_conta_como_a_requisicao(): void
    {
        $this->ligar(jobs: false);
        $this->get('/job')->assertStatus(500);
        $this->assertCount(1, $this->enviadas);
        $this->assertSame('GET /job', $this->enviadas[0]['origem']);
    }

    public function test_worker_registra_so_a_falha_final_e_depois_de_failed_jobs(): void
    {
        $this->criarTabelasDaFila();
        $this->ligar();
        $linhas = [];
        $this->aoEnviar = function () use (&$linhas): void {
            $linhas[] = DB::table('failed_jobs')->count();
            throw new RuntimeException('API fora do ar');
        };
        JobQueFalha::dispatch()->onConnection('database')->onQueue('fila-exemplo');

        $this->artisan('queue:work', ['connection' => 'database', '--once' => true, '--queue' => 'fila-exemplo', '--tries' => 2]);
        $this->assertSame([], $this->enviadas);
        $this->artisan('queue:work', ['connection' => 'database', '--once' => true, '--queue' => 'fila-exemplo', '--tries' => 2]);

        $this->assertCount(1, $this->enviadas);
        $this->assertSame(2, $this->enviadas[0]['tentativas']);
        $this->assertSame('fila-exemplo', $this->enviadas[0]['grupo']);
        $this->assertSame([1], $linhas);
        $this->assertSame(0, DB::table('jobs')->count());
        $this->assertSame(1, DB::table('failed_jobs')->count());
    }

    private function criarTabelasDaFila(): void
    {
        config(['queue.failed' => ['driver' => 'database-uuids', 'database' => 'testing', 'table' => 'failed_jobs']]);
        Schema::create('jobs', function ($t): void {
            $t->id();
            $t->string('queue');
            $t->longText('payload');
            $t->unsignedTinyInteger('attempts');
            $t->unsignedInteger('reserved_at')->nullable();
            $t->unsignedInteger('available_at');
            $t->unsignedInteger('created_at');
        });
        Schema::create('failed_jobs', function ($t): void {
            $t->id();
            $t->string('uuid')->unique();
            $t->text('connection');
            $t->text('queue');
            $t->longText('payload');
            $t->longText('exception');
            $t->timestamp('failed_at')->useCurrent();
        });
    }

    public function test_mensagem_com_sql_e_omitida_inclusive_quando_embrulhada(): void
    {
        $this->ligar();
        $sql = new QueryException('testing', 'select ?', ['cliente@exemplo.invalid'], new \PDOException('erro'));
        report($sql);
        report(new RuntimeException($sql->getMessage(), 0, $sql));
        foreach ($this->enviadas as $falha) {
            $this->assertStringContainsString('mensagem omitida', $falha['erro_mensagem']);
            $this->assertStringNotContainsString('cliente@exemplo', json_encode($falha));
        }
        $this->assertCount(2, $this->enviadas);
    }

    public function test_mensagem_pode_ser_desligada(): void
    {
        $this->ligar();
        config(['zerodlq.enviar_mensagem_erro' => false]);
        report(new RuntimeException('dado sensível'));
        $this->assertSame(RuntimeException::class, $this->enviadas[0]['erro_mensagem']);
    }

    public function test_textos_respeitam_o_contrato(): void
    {
        $this->ligar();
        report(new RuntimeException("\0\xFF" . str_repeat('é', 5000)));
        $this->assertLessThanOrEqual(4096, strlen($this->enviadas[0]['erro_mensagem']));
        $this->assertStringNotContainsString("\0", $this->enviadas[0]['erro_mensagem']);
        report(new class ('x') extends RuntimeException {
        });
        $this->assertSame('RuntimeException@anonymous', $this->enviadas[1]['erro_classe']);
    }

    public function test_o_log_padrao_continua(): void
    {
        $this->ligar();
        $registradas = [];
        $this->app['events']->listen(\Illuminate\Log\Events\MessageLogged::class, function ($e) use (&$registradas): void {
            $registradas[] = $e->message;
        });
        $this->app->make(ExceptionHandler::class)->report(new RuntimeException('falha de exemplo'));
        $this->assertContains('falha de exemplo', $registradas);
    }

    // Numa aplicação real o Laravel resolve o handler pelo contrato e pela classe, e o reportable() entra duas vezes.
    public function test_reportable_registrado_duas_vezes_gera_um_registro(): void
    {
        $this->ligar();
        $this->app->make(ExceptionHandler::class)->reportable(function (\Throwable $e): void {
            app(\ZeroDLQ\Laravel\Captura::class)->excecao($e);
        });
        report(new RuntimeException('falha de exemplo'));
        $this->assertCount(1, $this->enviadas);
    }

    public function test_facade_injecao_e_config_publicavel(): void
    {
        $this->assertSame(app(ZeroDLQ::class), ZeroDLQFacade::getFacadeRoot());
        ZeroDLQFacade::batimento();
        $this->assertCount(1, $this->enviadas);
        $this->assertNotEmpty(ServiceProvider::pathsToPublish(ZeroDLQServiceProvider::class, 'zerodlq-config'));
    }
}
