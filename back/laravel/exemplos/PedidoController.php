<?php

// app/Http/Controllers/PedidoController.php
// Registro manual com injeção do cliente. Rota: Route::post('/pedidos/{id}', PedidoController::class);

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Support\Str;
use RuntimeException;
use Throwable;
use ZeroDLQ\ZeroDLQ;

class PedidoController
{
    public function __invoke(string $id, ZeroDLQ $zerodlq): JsonResponse
    {
        try {
            throw new RuntimeException('serviço de estoque indisponível');
        } catch (Throwable $erro) {
            // Depois da resposta, para não atrasar quem chamou.
            app()->terminating(function () use ($zerodlq, $erro): void {
                try {
                    $zerodlq->incluirFalha([
                        'tipo_origem' => 'api',
                        'origem' => 'POST /pedidos/{id}',
                        'id_origem' => (string) Str::uuid(),
                        'mensagem' => '{"pedido":"000"}', // mascare dado pessoal antes de enviar
                        'erro_classe' => $erro::class,
                        'erro_mensagem' => $erro->getMessage(),
                    ]);
                } catch (Throwable $falhaNoRegistro) {
                    logger()->warning('ZeroDLQ: ' . $falhaNoRegistro->getMessage());
                }
            });

            return response()->json(['erro' => 'tente de novo'], 503);
        }
    }
}
