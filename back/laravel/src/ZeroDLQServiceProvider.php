<?php

declare(strict_types=1);

namespace ZeroDLQ\Laravel;

use Illuminate\Contracts\Debug\ExceptionHandler;
use Illuminate\Queue\Events\JobExceptionOccurred;
use Illuminate\Queue\Events\JobProcessing;
use Illuminate\Support\ServiceProvider;
use Throwable;
use ZeroDLQ\ZeroDLQ;

final class ZeroDLQServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->mergeConfigFrom(__DIR__ . '/../config/zerodlq.php', 'zerodlq');

        // Preguiçoso: sem url ou chave a aplicação sobe, e o erro só aparece em quem usar o cliente.
        $this->app->singleton(ZeroDLQ::class, fn ($app) => new ZeroDLQ(
            (string) $app['config']['zerodlq.url'],
            (string) $app['config']['zerodlq.chave'],
            (int) $app['config']['zerodlq.timeout_ms'],
        ));
        $this->app->singleton(Captura::class);

        // Em register(): outros pacotes (Collision, no console) trocam o handler no boot por um sem reportable().
        $this->callAfterResolving(ExceptionHandler::class, function (object $handler): void {
            if (method_exists($handler, 'reportable')) {
                // Sem retorno: o log padrão do Laravel continua.
                $handler->reportable(function (Throwable $e): void {
                    app(Captura::class)->excecao($e);
                });
            }
        });
    }

    public function boot(): void
    {
        $this->publishes([__DIR__ . '/../config/zerodlq.php' => config_path('zerodlq.php')], 'zerodlq-config');

        $captura = $this->app->make(Captura::class);
        $events = $this->app['events'];
        $events->listen(JobProcessing::class, function () use ($captura): void {
            $captura->ouvirJobsFalhos();
        });
        $events->listen(JobExceptionOccurred::class, function (JobExceptionOccurred $evento) use ($captura): void {
            $captura->excecaoDeJob($evento->exception);
        });
    }
}
