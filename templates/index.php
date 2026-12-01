<?php

script('unhosted_web_apps', 'launcher');
style('unhosted_web_apps', 'launcher');
?>
<main id="unhosted-web-apps">
    <header class="unhosted-header">
        <h1>Ponder Source apps</h1>
        <button id="unhosted-back" type="button" hidden>All apps</button>
    </header>
    <p id="unhosted-status" role="status">Choose an app to start.</p>
    <nav class="unhosted-apps" aria-label="Ponder Source apps">
        <?php foreach ($_['catalog'] as $app) { ?>
            <button type="button" data-app-id="<?php p($app['id']); ?>"
                data-integrity="<?php p($app['integrity']); ?>"
                data-version="<?php p($app['version']); ?>" aria-pressed="false"
                aria-label="<?php p($app['name']); ?>"
                <?php if (!$app['enabled']) { ?>disabled<?php } ?>>
                <span class="unhosted-app-name"><?php p($app['name']); ?></span>
                <?php if (isset($app['description'])) { ?>
                    <span class="unhosted-app-description"><?php p($app['description']); ?></span>
                <?php } ?>
            </button>
        <?php } ?>
    </nav>
    <div id="unhosted-frame"></div>
</main>
