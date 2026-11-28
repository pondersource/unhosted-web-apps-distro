<?php

script('unhosted_web_apps', 'launcher');
style('unhosted_web_apps', 'launcher');
?>
<main id="unhosted-web-apps">
    <h1>Ponder Source Unhosted Web Apps Distro</h1>
    <nav aria-label="Ponder Source apps">
        <?php foreach ($_['catalog'] as $app) { ?>
            <button type="button" data-app-id="<?php p($app['id']); ?>"
                data-integrity="<?php p($app['integrity']); ?>"
                data-version="<?php p($app['version']); ?>"
                <?php if (!$app['enabled']) { ?>disabled<?php } ?>><?php p($app['name']); ?></button>
        <?php } ?>
    </nav>
    <p id="unhosted-status" role="status">Choose an app to start.</p>
    <div id="unhosted-frame"></div>
</main>
