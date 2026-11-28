<?php

declare(strict_types=1);

namespace OCA\UnhostedWebApps\AppInfo;

use OCA\UnhostedWebApps\Listener\ClearDeletedAccount;
use OCP\AppFramework\App;
use OCP\AppFramework\Bootstrap\IBootContext;
use OCP\AppFramework\Bootstrap\IBootstrap;
use OCP\AppFramework\Bootstrap\IRegistrationContext;
use OCP\User\Events\UserDeletedEvent;

final class Application extends App implements IBootstrap {
    public function __construct() {
        parent::__construct('unhosted_web_apps');
    }

    public function register(IRegistrationContext $context): void {
        $context->registerEventListener(UserDeletedEvent::class, ClearDeletedAccount::class);
    }

    public function boot(IBootContext $context): void {
    }
}
