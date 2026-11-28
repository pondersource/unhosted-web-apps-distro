<?php

declare(strict_types=1);

return ['routes' => [
    ['name' => 'page#index', 'url' => '/', 'verb' => 'GET'],
    ['name' => 'files#request', 'url' => '/files', 'verb' => 'POST'],
    ['name' => 'storage#request', 'url' => '/storage/{app}', 'verb' => 'POST'],
]];
