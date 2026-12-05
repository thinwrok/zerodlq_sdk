<?php

declare(strict_types=1);

namespace ZeroDLQ\Laravel\Facades;

use Illuminate\Support\Facades\Facade;

/**
 * @method static array incluirFalha(array $falha)
 * @method static array alterarStatus(string $guid, array $mudanca)
 * @method static array consultar(array $filtros)
 * @method static \Generator consultarTodas(array $filtros)
 * @method static array detalhe(string $guid)
 * @method static array agrupadas(array $filtros)
 * @method static void batimento()
 * @method static array sistemas()
 *
 * @see \ZeroDLQ\ZeroDLQ
 */
final class ZeroDLQ extends Facade
{
    protected static function getFacadeAccessor(): string
    {
        return \ZeroDLQ\ZeroDLQ::class;
    }
}
