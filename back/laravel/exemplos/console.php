<?php

// Trechos para routes/console.php.

use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;
use ZeroDLQ\Laravel\Facades\ZeroDLQ;
use ZeroDLQ\Status;

// Avisa que o agendador está vivo.
Schedule::call(fn () => ZeroDLQ::batimento())->everyMinute()->name('zerodlq-batimento');

// Lista as falhas abertas das últimas 24 horas.
Artisan::command('zerodlq:abertas', function (): void {
    $filtros = [
        'de' => now()->subDay()->toIso8601String(),
        'ate' => now()->toIso8601String(),
        'status' => [Status::ABERTO],
    ];
    foreach (ZeroDLQ::consultarTodas($filtros) as $falha) {
        $this->line("{$falha['guid']} {$falha['origem']} {$falha['erro_mensagem']}");
    }
});
