<?php

declare(strict_types=1);

use OCP\Files\AppData\IAppDataFactory;
use OCP\Files\NotFoundException;
use OCP\Server;

define('OC_CONSOLE', 1);
require '/var/www/html/lib/base.php';

$fixtures = [
    'focus' => [
        ['Keep a task from the previous bundle', 'focus-task/v1:', [
            'workspace' => 'Personal', 'list' => 'Editorial', 'due' => '', 'notes' => 'Saved with the old bundle.', 'done' => false,
        ]],
    ],
    'webmarks' => [
        ['Bookmark from the earlier launcher', 'webmarks-bookmark/v1:', ['url' => 'https://example.org/older-launcher']],
        ['Older title for the same URL', 'webmarks-bookmark/v1:', ['url' => 'https://example.org/existing-remote-storage']],
    ],
];
$appData = Server::get(IAppDataFactory::class)->get('unhosted_web_apps');
foreach ($fixtures as $app => $records) {
    $key = hash('sha256', "carol\0" . $app);
    try {
        $folder = $appData->getFolder($key);
    } catch (NotFoundException) {
        $folder = $appData->newFolder($key);
    }
    foreach ($records as [$name, $prefix, $record]) {
        if ($app === 'webmarks') {
            $record += ['description' => 'Earlier launcher data', 'tags' => ['reading'], 'createdAt' => '2026-11-30T12:00:00Z'];
        }
        $folder->newFile(bin2hex(random_bytes(16)), json_encode([
            'https://atomicdata.dev/properties/name' => $name,
            'https://atomicdata.dev/properties/description' => $prefix . json_encode($record, JSON_THROW_ON_ERROR),
        ], JSON_THROW_ON_ERROR));
    }
}
