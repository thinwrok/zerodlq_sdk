<?php

return [
    // Endereço da instalação, por exemplo https://zerodlq.exemplo.invalid
    'url' => env('ZERODLQ_URL'),

    // Chave zdlq_... do sistema. Só no servidor, nunca em arquivo versionado.
    'chave' => env('ZERODLQ_CHAVE'),

    // Tempo máximo por requisição à API.
    'timeout_ms' => (int) env('ZERODLQ_TIMEOUT_MS', 10000),

    // Capturas automáticas: desligadas até você ligar.
    'registrar_excecoes' => (bool) env('ZERODLQ_REGISTRAR_EXCECOES', false),
    'registrar_jobs' => (bool) env('ZERODLQ_REGISTRAR_JOBS', false),

    // false: a captura automática envia só o nome da classe no lugar da mensagem da exceção.
    'enviar_mensagem_erro' => (bool) env('ZERODLQ_ENVIAR_MENSAGEM_ERRO', true),
];
