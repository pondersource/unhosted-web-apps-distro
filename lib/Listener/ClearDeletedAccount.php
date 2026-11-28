<?php

declare(strict_types=1);

namespace OCA\UnhostedWebApps\Listener;

use OCP\EventDispatcher\Event;
use OCP\EventDispatcher\IEventListener;
use OCP\Files\IAppData;
use OCP\Files\NotFoundException;
use OCP\User\Events\UserDeletedEvent;

final class ClearDeletedAccount implements IEventListener {
    public function __construct(private IAppData $appData) {
    }

    public function handle(Event $event): void {
        if (!$event instanceof UserDeletedEvent) {
            return;
        }
        $catalog = json_decode(file_get_contents(__DIR__ . '/../../appinfo/catalog.json'), true, 512, JSON_THROW_ON_ERROR);
        foreach ($catalog as $entry) {
            try {
                $folder = hash('sha256', $event->getUid() . "\0" . $entry['id']);
                $this->appData->getFolder($folder)->delete();
            } catch (NotFoundException) {
                // This account never used the app.
            }
        }
    }
}
