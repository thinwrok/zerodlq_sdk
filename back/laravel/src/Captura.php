<?php

declare(strict_types=1);

namespace ZeroDLQ\Laravel;

use Illuminate\Queue\Events\JobFailed;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Throwable;
use ZeroDLQ\ZeroDLQ;

/**
 * Registro automático de exceções e de jobs que falharam.
 * Nunca envia corpo, cabeçalhos, usuário, parâmetros da rota, argumentos nem payload do job,
 * e nunca lança: o que der errado aqui vira um aviso no log.
 *
 * @internal
 */
final class Captura
{
    /** Exceções que passaram por um job da fila. */
    private \WeakMap $deJobs;

    /** Exceções já registradas: a mesma não entra duas vezes pelo handler. */
    private \WeakMap $registradas;

    private bool $ouvindo = false;

    public function __construct()
    {
        $this->deJobs = new \WeakMap();
        $this->registradas = new \WeakMap();
    }

    public function excecao(Throwable $e): void
    {
        $this->semFalhar(function () use ($e): void {
            if (!config('zerodlq.registrar_excecoes') || isset($this->registradas[$e])) {
                return;
            }
            $http = $this->emRequisicao();
            // Exceção de job pertence à captura de jobs; fora do HTTP ela nunca entra por aqui,
            // senão cada nova tentativa do worker viraria um registro.
            if (isset($this->deJobs[$e]) && (!$http || config('zerodlq.registrar_jobs'))) {
                return;
            }
            if ($http) {
                $rota = request()->route();
                // O padrão da rota (/pedidos/{id}), não o caminho: parâmetros podem ter dado pessoal.
                $caminho = $rota === null ? '(sem rota)' : '/' . ltrim($rota->uri(), '/');
                $origem = ['tipo_origem' => 'api', 'origem' => request()->method() . ' ' . $caminho];
            } else {
                $origem = ['tipo_origem' => 'job', 'origem' => $this->comando()];
            }
            $this->registrar($e, $origem + ['id_origem' => (string) Str::uuid()]);
        });
    }

    public function excecaoDeJob(Throwable $e): void
    {
        $this->deJobs[$e] = true;
    }

    /**
     * Chamado quando o primeiro job começa, e não no boot: assim este ouvinte fica depois do que
     * o queue:work usa para gravar em failed_jobs, e uma API lenta não impede essa gravação.
     */
    public function ouvirJobsFalhos(): void
    {
        if (!$this->ouvindo) {
            $this->ouvindo = true;
            app('events')->listen(JobFailed::class, function (JobFailed $evento): void {
                $this->jobFalhou($evento);
            });
        }
    }

    private function jobFalhou(JobFailed $evento): void
    {
        $this->semFalhar(function () use ($evento): void {
            if (!config('zerodlq.registrar_jobs')) {
                return;
            }
            $job = $evento->job;
            $this->registrar($evento->exception, array_filter([
                'tipo_origem' => 'job',
                'origem' => $job->resolveName(),
                'grupo' => $job->getQueue(),
                'id_origem' => (string) ($job->uuid() ?: $job->getJobId() ?: Str::uuid()),
            ]) + ['tentativas' => max(0, (int) $job->attempts())]);
        });
    }

    private function registrar(Throwable $e, array $origem): void
    {
        if (blank(config('zerodlq.url')) || blank(config('zerodlq.chave'))) {
            return;
        }
        $this->registradas[$e] = true;
        $falha = $origem + [
            // O contrato exige mensagem (o payload que falhou); ele não é enviado.
            'mensagem' => '(payload não enviado)',
            'erro_classe' => get_debug_type($e),
            'erro_mensagem' => $this->texto($this->mensagemDe($e), 4096),
            'stack_trace' => $this->texto($this->pilha($e), 65536),
            'ocorrido_em' => now()->toIso8601String(),
        ];
        $falha['erro_classe'] = $this->texto($falha['erro_classe'], 4096);

        $enviar = function () use (&$falha): void {
            // Uma vez só: terminate() pode rodar de novo em processos longos.
            [$pendente, $falha] = [$falha, null];
            if ($pendente !== null) {
                $this->semFalhar(fn () => app(ZeroDLQ::class)->incluirFalha($pendente));
            }
        };
        // Em requisição HTTP, envia depois da resposta, para não atrasá-la.
        $this->emRequisicao() ? app()->terminating($enviar) : $enviar();
    }

    private function emRequisicao(): bool
    {
        return !app()->runningInConsole() || request()->route() !== null;
    }

    private function comando(): string
    {
        $nome = (string) ($_SERVER['argv'][1] ?? '');
        return preg_match('/^\w[\w:.-]*$/D', $nome) === 1 ? $nome : 'artisan';
    }

    private function mensagemDe(Throwable $e): string
    {
        $classe = get_debug_type($e);
        if (!config('zerodlq.enviar_mensagem_erro')) {
            return $classe;
        }
        // As mensagens destas trazem SQL com valores, corpo de resposta ou URL com parâmetros.
        // Olha a cadeia inteira, porque quem embrulha costuma repetir a mensagem original.
        for ($causa = $e; $causa !== null; $causa = $causa->getPrevious()) {
            if (
                $causa instanceof \PDOException
                || $causa instanceof \Illuminate\Http\Client\RequestException
                || $causa instanceof \Illuminate\Http\Client\ConnectionException
                || $causa instanceof \GuzzleHttp\Exception\GuzzleException
            ) {
                return "$classe (código {$causa->getCode()}; mensagem omitida)";
            }
        }
        return $e->getMessage() === '' ? $classe : $e->getMessage();
    }

    // getTraceAsString() pode trazer valores de argumentos; esta pilha não traz.
    private function pilha(Throwable $e): string
    {
        $linhas = [$e->getFile() . ':' . $e->getLine()];
        foreach ($e->getTrace() as $i => $q) {
            $linhas[] = "#$i " . ($q['file'] ?? '[interno]') . ':' . ($q['line'] ?? 0)
                . ' ' . ($q['class'] ?? '') . ($q['type'] ?? '') . $q['function'] . '()';
        }
        return implode("\n", $linhas);
    }

    // UTF-8 válido, sem caractere nulo e dentro do limite em bytes do contrato.
    private function texto(string $texto, int $bytes): string
    {
        return mb_strcut(str_replace("\0", '', mb_scrub($texto, 'UTF-8')), 0, $bytes, 'UTF-8');
    }

    private function semFalhar(\Closure $acao): void
    {
        try {
            $acao();
        } catch (Throwable $falha) {
            try {
                // Log e não report(): report() voltaria para cá.
                Log::warning('ZeroDLQ: a falha não foi registrada. ' . get_debug_type($falha) . ': ' . $falha->getMessage());
            } catch (Throwable) {
            }
        }
    }
}
