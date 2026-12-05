<?php

// app/Jobs/ImportarLinha.php
// Registro manual pela facade, para escolher o que vai no registro. Use isto OU
// ZERODLQ_REGISTRAR_JOBS=true: com os dois, cada falha vira dois registros.

namespace App\Jobs;

use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use RuntimeException;
use Throwable;
use ZeroDLQ\Laravel\Facades\ZeroDLQ;

class ImportarLinha implements ShouldQueue
{
    use Queueable;

    public int $tries = 3;

    public function __construct(public int $linha = 1)
    {
    }

    public function handle(): void
    {
        throw new RuntimeException("registro não encontrado na linha {$this->linha}");
    }

    // Chamado pelo Laravel só na falha final.
    public function failed(?Throwable $erro): void
    {
        try {
            ZeroDLQ::incluirFalha([
                'tipo_origem' => 'job',
                'origem' => self::class,
                'id_origem' => (string) ($this->job?->uuid() ?? 'execucao-000'),
                'mensagem' => "linha {$this->linha}",
                'erro_classe' => $erro === null ? 'desconhecida' : $erro::class,
                'erro_mensagem' => $erro?->getMessage() ?: 'sem mensagem',
            ]);
        } catch (Throwable $falhaNoRegistro) {
            logger()->warning('ZeroDLQ: ' . $falhaNoRegistro->getMessage());
        }
    }
}
